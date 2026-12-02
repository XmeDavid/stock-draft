import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@db/schema";
import { POST } from "@/app/api/admin/corporate-actions/route";
import { GET } from "@/app/api/standings/route";
import { readActionLog } from "@/lib/applyCorporateActions";
import type { MergerMapping } from "@/lib/corporateActions";
import type { AppDb } from "@/lib/db";
import { runSnapshot } from "@/lib/snapshot";

let db: AppDb;
const mappings: MergerMapping[] = [];
vi.mock("@/lib/db", () => ({ getDb: () => db }));
vi.mock("@/lib/mergerMap", () => ({ get mergerMappings() { return mappings; } }));
vi.mock("@/lib/raceClock", async original => ({ ...await original<typeof import("@/lib/raceClock")>(), advanceRaceClock: vi.fn() }));
vi.mock("@/lib/prices", async original => ({
  ...await original<typeof import("@/lib/prices")>(),
  fetchYahooSplitEvents: async () => [],
  getPrices: async () => new Map(Object.entries({ "yahoo:PURPLE": { price: 70 }, "yahoo:REUSED": { price: 1.5 },
    "yahoo:BLUE": { error: "retired" }, "none:": { price: 1 } })),
}));

function action(body: object) {
  return POST(new Request("http://localhost/api/admin/corporate-actions", { method: "POST", body: JSON.stringify(body) }));
}

async function refreshAndSnapshot(playerId: number, positionId: number) {
  const response = await GET(new NextRequest("http://localhost/api/standings?refresh=1"));
  expect(response.status).toBe(200);
  const { players } = await response.json();
  const refreshed = players.find((player: { id: number }) => player.id === playerId).positions
    .find((position: { positionId: number }) => position.positionId === positionId);
  expect(await runSnapshot({ now: new Date("2027-02-15T18:00:00Z") })).toMatchObject({ recorded: 2 });
  const snapshot = (await db.select().from(schema.snapshots)).find(row => row.playerId === playerId)!;
  const saved = (snapshot.breakdown as { positionId: number }[]).find(row => row.positionId === positionId);
  return [refreshed, saved];
}

describe.skipIf(!process.env.TEST_POSTGRES_SOCKET)("short corporate actions on PostgreSQL", () => {
  const database = `corp_${randomUUID().replaceAll("-", "")}`;
  let admin: postgres.Sql;
  let sql: postgres.Sql;
  beforeAll(async () => {
    const options = { host: process.env.TEST_POSTGRES_SOCKET, user: "postgres" };
    admin = postgres({ ...options, database: "postgres" });
    await admin`CREATE DATABASE ${admin(database)}`;
    sql = postgres({ ...options, database });
    db = drizzle(sql, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  afterAll(async () => {
    await sql?.end();
    await admin`DROP DATABASE IF EXISTS ${admin(database)}`;
    await admin.end();
  });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-14T18:00:00Z") });
    mappings.length = 0;
    await sql`TRUNCATE races, snapshots, positions, assets, players RESTART IDENTITY`;
    await db.insert(schema.races).values({ id: 1, status: "running", startedAt: new Date("2026-01-01"), endAt: new Date("2027-12-31") });
    await db.insert(schema.players).values(["Ada", "Grace"].map(name => ({ name, username: name, passwordHash: "unused" })));
  });
  afterEach(() => { vi.useRealTimers(); });

  async function seed(symbols: string[], quantity: number, startPrice: number) {
    await db.insert(schema.assets).values(symbols.map(symbol => ({ symbol, name: symbol, priceSource: "yahoo", sourceId: symbol, type: "equity" })));
    const base = { quantity, startPrice, allocation: 1000 };
    await db.insert(schema.positions).values([
      { ...base, playerId: 1, assetId: 1, pickIndex: 0 },
      { ...base, playerId: 2, assetId: 1, side: "short", pickIndex: null },
      ...(symbols.length > 1 ? [{ ...base, quantity: 5, startPrice: 200, playerId: 2, assetId: 2, pickIndex: 1, isMvp: true },
        { ...base, quantity: 5, startPrice: 200, playerId: 1, assetId: 2, side: "short", pickIndex: null }] : []),
      ...(symbols.length > 2 ? [{ ...base, quantity: 4, startPrice: 250, playerId: 2, assetId: 3, pickIndex: 2 }] : []),
    ]);
  }

  it.each([false, true])("converts the synthetic short on refresh and in the next snapshot (existing acquirer: %s)", async existing => {
    await seed(existing ? ["AMBER", "BLUE", "PURPLE"] : ["AMBER", "BLUE"], 10, 100);
    expect((await action({ kind: "stock", symbol: "AMBER", acquirerSymbol: "BLUE", ratio: 1 })).status).toBe(200);
    const [synthetic] = await sql`SELECT assets.id FROM assets JOIN positions ON positions.asset_id = assets.id
      WHERE positions.id = 2 AND assets.symbol = 'BLUE~AMBER'`;
    expect(synthetic).toBeDefined();
    mappings.push({ kind: "stock", from: "BLUE", acquirer: "PURPLE", ratio: 2 });
    for (const row of await refreshAndSnapshot(2, 2)) {
      expect(row).toMatchObject({ positionId: 2, side: "short", quantity: 20, allocation: 1000, priceBasis: "live", value: -400 });
    }
    const positions = await sql`SELECT p.id, p.player_id, p.pick_index, p.is_mvp, p.side, p.quantity, p.start_price,
        p.allocation, a.source_id FROM positions p JOIN assets a ON a.id = p.asset_id ORDER BY p.id`;
    expect(positions.map(row => [row.id, row.player_id, row.pick_index, row.is_mvp, row.side, row.quantity, row.start_price])).toEqual([
      [1, 1, 0, false, "long", 20, 50], [2, 2, null, false, "short", 20, 50],
      [3, 2, 1, true, "long", 10, 100], [4, 1, null, false, "short", 10, 100],
      ...(existing ? [[5, 2, 2, false, "long", 4, 250]] : []),
    ]);
    for (const row of positions) expect(row).toMatchObject({ source_id: "PURPLE", allocation: 1000 });
    expect((await readActionLog()).lineageByPosition[2]).toEqual([1, synthetic.id]);
  });

  it("renames every held quote sibling when no listing displays the retiring ticker", async () => {
    await seed(["BLUE~AMBER", "BLUE~GOLD"], 10, 100);
    await sql`UPDATE assets SET source_id = 'BLUE'`;
    expect((await action({ kind: "rename", symbol: "BLUE", toSymbol: "PURPLE" })).status).toBe(200);
    for (const row of await refreshAndSnapshot(2, 2)) {
      expect(row).toMatchObject({ positionId: 2, side: "short", quantity: 10, priceBasis: "live", value: 300 });
    }
    const holdings = await sql`SELECT a.source_id FROM positions p JOIN assets a ON a.id = p.asset_id`;
    expect(holdings.map(row => row.source_id)).toEqual(["PURPLE", "PURPLE", "PURPLE", "PURPLE"]);
  });

  it.each(["rename", "stock"] as const)("keeps the buyout fixed after a later %s", async kind => {
    await seed(["PURPLE"], 20, 50);
    expect((await action({ kind: "cash", symbol: "PURPLE", cashPerShare: 70 })).status).toBe(200);
    const revision = (await readActionLog()).revision;
    const attempted = await action({ kind, symbol: "PURPLE", toSymbol: "REUSED", acquirerSymbol: "REUSED", ratio: 2 });
    expect(attempted.status).toBe(400);
    expect(await attempted.json()).toMatchObject({ error: expect.stringMatching(/cash/i) });
    mappings.push(kind === "rename" ? { kind, from: "PURPLE", to: "REUSED" }
      : { kind, from: "PURPLE", acquirer: "REUSED", ratio: 2 });
    for (const row of await refreshAndSnapshot(2, 2)) {
      expect(row).toMatchObject({ positionId: 2, side: "short", quantity: 1400, allocation: 1000, priceBasis: "cash", value: -400 });
    }
    expect((await readActionLog()).revision).toBe(revision);
  });
});
