import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { races } from "@db/schema";
import { emptyActionLog } from "@/lib/corporateActions";
import { mvpRevealed } from "@/lib/mvpReveal";
import { SESSION_COOKIE, signSession, signToken } from "@/lib/session";
import { PLAYER_COOKIE } from "@/lib/playerSession";
import * as XLSX from "xlsx";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ShortPanel from "@/components/ShortPanel";
import { clearQuoteCaches } from "@/lib/quoteCache";

const mocks = vi.hoisted(() => ({ status: "drafted", graceLockedMvp: false, shorts: 1, scheduled: false,
  snapshotAllocation: 1000 as number | undefined, duplicateLocks: false }));

vi.mock("@/lib/raceClock", async (importOriginal) => {
  const clock = await importOriginal<typeof import("@/lib/raceClock")>();
  return { ...clock, advanceRaceClock: async () => mocks.scheduled && clock.advanceRaceClock(new Date("2026-07-01")) };
});
vi.mock("@/lib/race", () => ({
  getRace: async () => ({
    name: "Race",
    currency: "USD",
    perPickAmount: 1000,
    startingCapital: mocks.shorts === 0 ? 10000 : 2000,
    status: mocks.status,
    scheduledStartAt: mocks.scheduled ? new Date("2026-06-30") : null,
    startedAt: new Date("2026-07-01T09:00:00Z"),
    endAt: new Date("2026-12-31T00:00:00Z"),
    finishedAt: null,
  }),
}));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/applyCorporateActions", () => ({
  applyConfiguredMappings: async () => [],
  applySplitsFromQuotes: async () => false,
  recoverPunctuation: async () => false,
  readActionLogOrReport: async () => emptyActionLog(),
}));
vi.mock("@/lib/prices", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/prices")>(),
  getPrices: async () => new Map([["yahoo:ACME", { price: 120 }], ["yahoo:ZETA", { price: 100 }],
    ...(mocks.scheduled ? [["yahoo:RIVAL", { price: 0 }] as const] : [])]),
}));

function pick(id: number, playerId: number, symbol: string, isMvp: boolean) {
  return {
    id,
    playerId,
    assetId: id + 50,
    allocation: 1000,
    quantity: 10,
    startPrice: 100,
    pickIndex: id,
    side: "long",
    isMvp,
    asset: { id: id + 50, symbol, name: symbol, type: "equity", priceSource: "yahoo", sourceId: symbol, quoteCurrency: "USD" },
  };
}

function roster() {
  const short = (id: number, playerId: number, target: ReturnType<typeof pick>) => ({
    ...target, id, playerId, side: "short", isMvp: false, pickIndex: null,
  });
  const ada = pick(1, 1, "ACME", true);
  const grace = pick(3, 2, "RIVAL", mocks.graceLockedMvp);
  const cash = (playerId: number, allocation: number) => ({ ...pick(10 + playerId, playerId, "CASH", false),
    assetId: 99, allocation, quantity: allocation, startPrice: 1, pickIndex: null,
    asset: { ...ada.asset, id: 99, symbol: "CASH", type: "cash", priceSource: "none", sourceId: "" } });
  return [
    { id: 1, name: "Ada", strategy: "", color: "#000", positions: [ada, pick(2, 1, "ZETA", false), ...(mocks.shorts >= 1 ? [short(5, 1, grace)] : [cash(1, 8000)]),
      ...(mocks.duplicateLocks ? [pick(30, 1, "DG", true), pick(31, 99, "OUT", true), short(32, 1, grace), short(33, 99, grace)] : [])] },
    { id: 2, name: "Grace", strategy: "", color: "#111", positions: [grace, ...(mocks.shorts === 2 ? [short(6, 2, ada)] : mocks.shorts === 0 ? [cash(2, 9000)] : [])] },
  ];
}

vi.mock("@/lib/db", () => {
  const reader = { select: () => ({ from: (table: unknown) => table === races
    ? { where: () => ({ limit: async () => [await (await import("@/lib/race")).getRace()] }) }
    : { orderBy: () => roster().map(({ id, name }) => ({ id, name })),
      innerJoin: () => ({ orderBy: () => roster().flatMap((player) => player.positions.map((position) => ({ position, asset: position.asset }))) }) } }) };
  return { getDb: () => ({ ...reader, transaction: (work: (tx: typeof reader) => unknown) => work(reader) }) };
});
vi.mock("@/lib/data", () => ({
  getPlayersWithPositions: async () => roster(),
  getOpeningBreakdowns: vi.fn(async (): Promise<{ playerId: number; breakdown: unknown }[]> => []),
  getSnapshotsWithPlayers: async () => [{
    player: { id: 1, name: "Ada" },
    snapshot: {
      playerId: 1,
      date: new Date("2026-07-31T00:00:00Z"),
      capturedAt: new Date("2026-07-31T18:00:00Z"),
      // 10 ACME at 130 with MVP leverage is 1600; at market it is 1300.
      totalValue: mocks.shorts ? 2750 : 10600,
      stale: mocks.status === "drafted",
      breakdown: [
        { ...(mocks.shorts ? { positionId: 1 } : {}), assetId: 51, symbol: "ACME", ...(mocks.status === "drafted" ? {} : { quantity: 10 }), price: 130, value: 1600, allocation: 1000, isMvp: true },
        { ...(mocks.shorts ? { positionId: 2 } : {}), assetId: 52, symbol: "ZETA", quantity: 10, price: 100, value: 1000, allocation: 1000, isMvp: false },
        ...(mocks.shorts ? [{ positionId: 5, assetId: 53, symbol: "RIVAL", side: "short", quantity: 10, price: 85, value: 150, allocation: mocks.snapshotAllocation }]
          : [{ assetId: 99, symbol: "CASH", quantity: 8000, price: 1, value: 8000, allocation: 8000 }]),
      ],
    },
  }],
}));

const { GET } = await import("@/app/api/standings/route");
const { GET: getProfile } = await import("@/app/api/standings/profile/route");
const { GET: getDraft } = await import("@/app/api/draft/route");
const { GET: getExport } = await import("@/app/api/export/route");
const { GET: getIntraday } = await import("@/app/api/standings/intraday/route");

it.each([
  ["/api/draft", getDraft], ["/api/export", getExport], ["/api/standings", GET],
  ["/api/standings?refresh=1", GET], ["/api/standings/intraday?range=1d", getIntraday],
  ["/api/standings/intraday?range=1w", getIntraday], ["/api/standings/intraday", getIntraday],
  ["/api/standings/profile?playerId=1", getProfile], ["/api/standings/profile?playerId=9", getProfile],
  ["/api/standings/profile", getProfile],
] as const)("disables shared and private storage on %s", async (path, handler) => {
  const response = await handler(new NextRequest(`http://localhost${path}`));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
});

type Body = {
  players: {
    id: number;
    currentValue: number;
    gainPct: number;
    achievements: string[];
    positions: { symbol: string; isMvp?: boolean; side: string; shortedBy: string[]; value: number; gainPct: number; marketGainPct: number }[];
  }[];
  history: Record<string, number | string>[];
};

async function standings(cookie?: string): Promise<{ raw: string; body: Body }> {
  const response = await GET(new NextRequest("http://localhost/api/standings", cookie ? { headers: { cookie } } : undefined));
  const raw = await response.text();
  return { raw, body: JSON.parse(raw) as Body };
}

async function profile(playerId: number | string, cookie?: string): Promise<Record<string, number | string>[]> {
  const response = await getProfile(new NextRequest(`http://localhost/api/standings/profile?playerId=${playerId}`, cookie ? { headers: { cookie } } : undefined));
  expect(response.status).toBe(200);
  return (await response.json() as { profileHistory: Record<string, number | string>[] }).profileHistory;
}

beforeEach(() => {
  clearQuoteCaches();
  process.env.SESSION_SECRET = "test-secret";
  Object.assign(mocks, { graceLockedMvp: false, status: "drafted", shorts: 1, scheduled: false, snapshotAllocation: 1000, duplicateLocks: false });
});

it("serves the drafted race when a scheduled start receives a zero entry quote", async () => {
  Object.assign(mocks, { graceLockedMvp: true, shorts: 2, scheduled: true });
  const response = await getDraft(new NextRequest("http://localhost/api/draft"));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: "drafted", mvpRevealed: true });
});

describe("fix 14: public standings hide MVP picks until the reveal", () => {
  it("contains no MVP flag or leveraged value before every player has locked one", async () => {
    const { raw, body } = await standings();

    expect(raw).not.toMatch(/isMvp/i);
    const ada = body.players.find((player) => player.id === 1)!;
    const acme = ada.positions.find((position) => position.symbol === "ACME")!;
    // No live quotes before the start. Both secret flags and snapshot P&L are still protected.
    expect(acme.value).toBe(1000);
    expect(acme.gainPct).toBeCloseTo(acme.marketGainPct);
    expect(ada.currentValue).toBe(2000);
    expect(ada.positions).toHaveLength(2);
    expect(ada.achievements).not.toContain("Captain's Call");
    expect(body.history).toEqual([]);
    expect(await profile(1)).toEqual([]);
    expect(ada).not.toHaveProperty("stale");
    expect(raw).not.toContain("2600");
    expect(raw).not.toContain("1600");
  });

  it("preserves 2026 running live and historical totals byte-for-byte without short rows", async () => {
    mocks.graceLockedMvp = true;
    mocks.status = "running";
    mocks.shorts = 0;
    const { body } = await standings();

    const ada = body.players.find((player) => player.id === 1)!;
    const acme = ada.positions.find((position) => position.symbol === "ACME")!;
    expect(acme.isMvp).toBe(true);
    expect(acme.value).toBe(1400);
    expect(ada.positions.find((position) => position.symbol === "ZETA")?.isMvp).toBe(false);
    expect(JSON.stringify(body.players.map((player) => player.currentValue))).toBe("[10400,10000]");
    expect(JSON.stringify(body.history.map((row) => row["1"]))).toBe("[10000,10600,10400]");
    expect((await profile(1)).map((point) => [point.Total, point.ACME, point.ZETA, point.CASH]))
      .toEqual([[0, 0, 0, 0], [6, 60, 0, 0], [4, 40, 0, 0]]);
  });

  it("returns master's exact running standings JSON including history when forced to refresh a long-only book", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-02T18:00:00Z"));
      Object.assign(mocks, { status: "running", shorts: 0, graceLockedMvp: true });
      const body = await (await GET(new NextRequest("http://localhost/api/standings?refresh=1"))).json() as Body;
      // Each player's history moved to its own endpoint; put back, every byte must be the same.
      const response = JSON.stringify({ ...body, players: await Promise.all(body.players.map(async (player) =>
        ({ ...player, profileHistory: await profile(player.id) }))) });
      // The day's change came later than master; everything else must still match it byte for byte.
      const raw = response.replace(/"todayChange":null,"todayPct":null,"lastSession":null,/g, "");
      expect(raw).not.toBe(response);
      expect(createHash("sha256").update(raw).digest("hex")).toBe("56c970b168231dac1790407fd9690d6ae2f7b968a3acae7aeb076dbccbc3be7a");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([[500, 30], [undefined, 15]])("uses the archived short allocation %s for historical returns", async (allocation, gain) => {
    mocks.status = "running";
    mocks.snapshotAllocation = allocation;
    expect((await profile(1))[1]["SHORT RIVAL"]).toBe(gain);
  });

  it("always shows MVP picks to an admin session", async () => {
    const { body } = await standings(`${SESSION_COOKIE}=${signSession("test-secret")}`);
    const acme = body.players.find((player) => player.id === 1)!.positions.find((position) => position.symbol === "ACME")!;
    expect(acme.isMvp).toBe(true);
    expect(body.players.find((player) => player.id === 1)!.positions.find((row) => row.side === "short")?.symbol).toBe("RIVAL");
  });

  it("includes the short in live and finished scores but never in best or worst drafted picks", async () => {
    mocks.status = "running";
    mocks.shorts = 2;
    const live = (await standings()).body.players.find((player) => player.id === 2)!;
    expect(live.positions.find((row) => row.side === "short")).toMatchObject({ value: -200, gainPct: -20 });
    expect(live.currentValue).toBe(800);
    expect((await profile(2)).at(-1)).toEqual({ date: "Live", Total: live.gainPct, RIVAL: live.positions[0].gainPct, "SHORT ACME": -20 });
    expect(live).toMatchObject({ bestPick: { symbol: "RIVAL" }, worstPick: { symbol: "RIVAL" } });
    mocks.status = "finished";
    const ada = (await standings()).body.players.find((player) => player.id === 1)!;
    expect(ada.positions.find((row) => row.side === "short")).toMatchObject({ value: 150, gainPct: 15 });
    expect(ada.currentValue).toBe(2750);
  });

  it("has no Live row in a player's history once the race is finished", async () => {
    mocks.status = "finished";
    expect((await profile(1)).map((point) => point.date)).toEqual(["Start", "2026-07-31"]);
  });

  it.each([["", 400], ["abc", 400], ["-1", 400], ["1.5", 400], ["1 or 1", 400], ["99999999999", 400], ["9", 404]])(
    "answers playerId=%j with %i", async (playerId, status) => {
      const query = new URLSearchParams({ playerId: String(playerId) });
      expect((await getProfile(new NextRequest(`http://localhost/api/standings/profile?${query}`))).status).toBe(status);
    });

  it("ignores a forged admin cookie", async () => {
    const { raw } = await standings(`${SESSION_COOKIE}=${signSession("wrong-secret")}`);
    expect(raw).not.toMatch(/isMvp/i);
  });
});

describe("shared reveal rule", () => {
  it("shows the drafted and current tickers on a renamed short reveal card", async () => {
    mocks.status = "running";
    const { getOpeningBreakdowns } = await import("@/lib/data");
    vi.mocked(getOpeningBreakdowns).mockResolvedValueOnce([
      { playerId: 1, breakdown: [{ positionId: 5, assetId: 88, side: "short", symbol: "OLD" }] },
      { playerId: 2, breakdown: [{ positionId: 3, assetId: 88, symbol: "OLD" }] },
    ]);
    const draft = await (await getDraft(new NextRequest("http://localhost/api/draft"))).json();
    expect(draft.shorts[0]).toEqual({ playerId: 1, targetPlayerId: 2, symbol: "OLD", currentSymbol: "RIVAL" });
    expect(renderToStaticMarkup(createElement(ShortPanel, { draft })).replace(/<[^>]+>/g, ""))
      .toContain("Ada shorted Grace’s OLD (now RIVAL)");
  });
  it("counts only unique roster players in draft and standings lock progress", async () => {
    mocks.duplicateLocks = true;
    const cookie = `${SESSION_COOKIE}=${signSession("test-secret")}`;
    const draft = await (await getDraft(new NextRequest("http://localhost/api/draft", { headers: { cookie } }))).json();
    expect(draft).toMatchObject({ shortLockedCount: 1, mvpLockedCount: 1, mvpRevealed: false,
      shortPlayerIds: [1], mvpPlayerIds: [1] });
    expect((await standings()).body).toMatchObject({ shortLockedCount: 1 });
  });
  it("counts distinct participants, not rows, and never hides a running or finished race", () => {
    const book = () => roster().flatMap((player) => player.positions);
    expect(mvpRevealed("drafted", [], [])).toBe(false);
    mocks.graceLockedMvp = true;
    expect(mvpRevealed("drafted", [1, 2], [...book(), book()[2]])).toBe(false);
    mocks.shorts = 2;
    expect(mvpRevealed("drafted", [1, 2], book())).toBe(true);
    expect(mvpRevealed("drafted", [1, 2], book().map((row) => row.isMvp ? { ...row, side: "unknown" } : row))).toBe(false);
    expect(mvpRevealed("running", [1, 2], [])).toBe(true);
    expect(mvpRevealed("finished", [1, 2], [])).toBe(true);
  });

  it.each(["public", "opponent", "owner", "admin", "revealed"]) ("applies %s visibility to draft, holdings, history and workbook", async (viewer) => {
    mocks.graceLockedMvp = true;
    if (viewer === "revealed") mocks.shorts = 2;
    const cookie = viewer === "admin" ? `${SESSION_COOKIE}=${signSession("test-secret")}` :
      `${PLAYER_COOKIE}=${signToken({ playerId: viewer === "owner" ? 1 : viewer === "opponent" ? 2 : 99 }, "test-secret")}`;
    const visible = ["owner", "admin", "revealed"].includes(viewer);
    const req = new NextRequest("http://localhost/api/draft", { headers: { cookie } });
    const draft = await (await getDraft(req)).json();
    expect(draft).toMatchObject({ mvpRevealed: viewer === "revealed", shortLockedCount: mocks.shorts,
      shortPlayerIds: viewer === "admin" ? [1] : [], yourShortSymbol: viewer === "owner" ? "RIVAL" : null });
    expect(draft.shorts.length).toBe(visible ? mocks.shorts : 0);
    if (visible) expect(draft.shorts[0]).toEqual({ playerId: 1, targetPlayerId: 2, symbol: "RIVAL" });
    expect(draft.picks).toHaveLength(3);
    const { body } = await standings(cookie);
    const ada = body.players.find((player) => player.id === 1)!;
    expect(ada.positions.some((row) => row.side === "short")).toBe(visible);
    const target = body.players.find((player) => player.id === 2)!.positions.find((row) => row.symbol === "RIVAL")!;
    expect(target.shortedBy).toEqual(visible ? ["Ada"] : []);
    const adaHistory = await profile(1, cookie);
    if (visible) expect(adaHistory[1]["SHORT RIVAL"]).toBe(15);
    else expect(adaHistory).toEqual([]);
    if (viewer !== "admin" && viewer !== "revealed") expect(body.history).toEqual([]);
    const workbook = XLSX.read(await (await getExport(req)).arrayBuffer());
    const positions = XLSX.utils.sheet_to_json<{ Player: string; Side: string }>(workbook.Sheets.Positions);
    expect(positions.some((row) => row.Player === "Ada" && row.Side === "short")).toBe(visible);
    const history = XLSX.utils.sheet_to_json<Record<string, number>>(workbook.Sheets.History);
    if (visible) expect(history[0]).toMatchObject({ Player: "Ada", "Value (USD)": 2750, Stale: "yes" });
    else expect(history).toEqual([]);
  });

  it("renders eligible picks grouped by owner, admin locks, revealed cards, and no legacy short panel", async () => {
    const render = async (cookie: string, admin = false) => {
      const draft = await (await getDraft(new NextRequest("http://localhost/api/draft", { headers: { cookie } }))).json();
      return renderToStaticMarkup(createElement(ShortPanel, { draft, onLock: async () => {}, admin }));
    };
    const opponent = `${PLAYER_COOKIE}=${signToken({ playerId: 2 }, "test-secret")}`;
    const playerForm = await render(opponent);
    expect(playerForm).toContain('<optgroup label="Ada">');
    expect(playerForm).not.toMatch(/<optgroup label="Grace">|shorted/);
    const adminForm = await render(`${SESSION_COOKIE}=${signSession("test-secret")}`, true);
    expect(adminForm).toContain("Target for Grace");
    expect(adminForm).not.toContain("Target for Ada");
    mocks.status = "running";
    expect(await render("")).toMatch(/Ada<\/strong> shorted Grace’s <strong>RIVAL/);
    mocks.shorts = 0;
    expect(await render("")).toBe("");
  });
});
