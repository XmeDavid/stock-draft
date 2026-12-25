import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@db/schema";
import { GET } from "@/app/api/draft/route";
import type { AppDb } from "@/lib/db";
import { makePick, setDraftPaused, startDraft, undoLastPick } from "@/lib/draft";
import type { DraftClock } from "@/lib/draftClock";
import { chooseMvp } from "@/lib/mvp";
import { chooseShort } from "@/lib/short";

let db: AppDb;
vi.mock("@/lib/db", () => ({ getDb: () => db }));
vi.mock("@/lib/raceClock", async original => ({ ...await original<typeof import("@/lib/raceClock")>(), advanceRaceClock: vi.fn() }));

const quote = (symbol: string) => ({ symbol, name: `${symbol} Corp`, type: "equity", currency: "USD", price: 20, exchange: "NYSE" });

describe.skipIf(!process.env.TEST_POSTGRES_SOCKET)("undoing a pick on PostgreSQL", () => {
  const database = `undo_${randomUUID().replaceAll("-", "")}`;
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
    await sql`TRUNCATE races, snapshots, positions, assets, players RESTART IDENTITY`;
    await db.insert(schema.races).values({ id: 1, picksPerPlayer: 2 });
    await db.insert(schema.players).values(["Ada", "Grace"].map(name => ({ name, username: name, passwordHash: "unused" })));
    await startDraft({ shuffle: ids => ids });
  });

  async function read() {
    const [race] = await db.select().from(schema.races);
    const book = await sql<{ symbol: string; pick_index: number | null }[]>`
      SELECT symbol, pick_index FROM positions JOIN assets ON assets.id = asset_id ORDER BY positions.id`;
    return { race, clock: race.draftClock as DraftClock, picks: book.map(row => [row.symbol, row.pick_index]) };
  }
  async function pick(symbol: string, resolve = async (raw: string) => quote(raw)) {
    const { turn } = (await read()).clock;
    return makePick({ actorPlayerId: turn!.playerId, turnSeq: turn!.seq, symbol, receivedAt: Date.now() }, { resolve });
  }

  async function idOf(pickIndex: number) {
    const [row] = await sql<{ id: number }[]>`SELECT id FROM positions WHERE pick_index = ${pickIndex}`;
    return row?.id ?? 0;
  }
  const undoPick = async (pickIndex: number) => undoLastPick(pickIndex, await idOf(pickIndex));

  it("never takes back the pick that replaced the one a late request was about", async () => {
    await pick("RED");
    const late = await idOf(0);
    await setDraftPaused(true);
    await undoLastPick(0, late);
    await setDraftPaused(false);
    await pick("RED");
    await setDraftPaused(true);
    const before = await read();
    await expect(undoLastPick(0, late)).rejects.toMatchObject({ status: 409 });
    expect(await read()).toEqual(before);
    expect(before.picks).toEqual([["RED", 0]]);
  });

  it("walks a finished draft back to its first pick and plays it again, reusing the freed assets", async () => {
    for (const symbol of ["RED", "BLUE", "GREEN", "GOLD"]) await pick(symbol);
    expect((await read()).race.status).toBe("drafted");
    for (const pickIndex of [3, 2, 1, 0]) {
      await undoPick(pickIndex);
      const { race, clock, picks } = await read();
      expect(race).toMatchObject({ status: "drafting", currentPickIndex: pickIndex });
      expect(picks.map(([, index]) => index)).toEqual([0, 1, 2, 3].slice(0, pickIndex));
      expect(clock.pausedAt).not.toBeNull();
    }
    await expect(undoPick(0)).rejects.toMatchObject({ status: 409 });
    await setDraftPaused(false);
    for (const symbol of ["GOLD", "GREEN", "BLUE", "RED"]) await pick(symbol);
    const { race, clock, picks } = await read();
    expect(race.status).toBe("drafted");
    expect(picks).toEqual([["GOLD", 0], ["GREEN", 1], ["BLUE", 2], ["RED", 3]]);
    expect(clock.picksMade).toEqual({ 1: 2, 2: 2 });
  });

  it("lets one of two simultaneous undos through, and removes one pick", async () => {
    await pick("RED");
    await pick("BLUE");
    await setDraftPaused(true);
    const id = await idOf(1);
    const results = await Promise.allSettled([undoLastPick(1, id), undoLastPick(1, id)]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { status: 409 } });
    expect((await read()).picks).toEqual([["RED", 0]]);
  });

  it("never undoes under a pick that is being checked, whichever transaction gets the lock first", async () => {
    await pick("RED");
    const checking = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const racing = pick("BLUE", async raw => { checking.resolve(); await answer.promise; return quote(raw); });
    await checking.promise;
    await setDraftPaused(true);
    const id = await idOf(0);
    await expect(undoLastPick(0, id)).rejects.toMatchObject({ code: "pick_pending" });
    answer.resolve();
    const [picked, undone] = await Promise.allSettled([racing, undoLastPick(0, id)]);
    expect(picked).toMatchObject({ status: "fulfilled", value: { pickIndex: 1 } });
    expect(undone.status).toBe("rejected");
    const { race, picks } = await read();
    expect(race.currentPickIndex).toBe(2);
    expect(picks).toEqual([["RED", 0], ["BLUE", 1]]);
  });

  it("rejects the lookup of a turn that was undone after its hold expired", async () => {
    await pick("RED");
    const checking = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const late = pick("BLUE", async raw => { checking.resolve(); await answer.promise; return quote(raw); });
    await checking.promise;
    await setDraftPaused(true);
    await sql`UPDATE races SET draft_clock = jsonb_set(draft_clock, '{pending,expiresAt}', '1')`;
    await undoPick(0);
    const before = await read();
    answer.resolve();
    await expect(late).rejects.toMatchObject({ code: "stale_turn" });
    expect(await read()).toEqual(before);
    expect(before.picks).toEqual([]);
  });

  it("closes once an MVP or a short is locked, and leaves both alone", async () => {
    for (const symbol of ["RED", "BLUE", "GREEN", "GOLD"]) await pick(symbol);
    await chooseShort({ playerId: 1, symbol: "BLUE" });
    await expect(undoPick(3)).rejects.toMatchObject({ status: 409 });
    await sql`DELETE FROM positions WHERE side = 'short'`;
    await chooseMvp({ playerId: 2, symbol: "BLUE" });
    await expect(undoPick(3)).rejects.toMatchObject({ status: 409 });
    expect((await read()).picks).toHaveLength(4);
  });

  it("serves the earlier board without sending the stored history", async () => {
    await pick("RED");
    await pick("BLUE");
    const poll = async () => (await GET(new NextRequest("http://localhost/api/draft"))).json();
    const before = await poll();
    await setDraftPaused(true);
    await undoPick(1);
    const after = await poll();
    expect(after.snapshotAt).toBeGreaterThan(before.snapshotAt);
    expect(after.clock.turnSeq).toBeGreaterThan(before.clock.turnSeq);
    expect(after).toMatchObject({ currentPickIndex: 1, currentPlayerId: 2, picks: [{ symbol: "RED" }] });
    expect(JSON.stringify(after)).not.toMatch(/history|usedMs/);
  });
});
