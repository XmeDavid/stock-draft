import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyActionLog, type AppliedSplit } from "@/lib/corporateActions";
import { clearQuoteCaches } from "@/lib/quoteCache";
import type { PriceResult } from "@/lib/prices";
import { dayPrices, endToday, lastSessionDay, playerToday, tradingDay } from "@/lib/todayChange";

const sec = (iso: string) => Date.parse(iso) / 1000;
const NEW_YORK = -5 * 3600;

const state = vi.hoisted(() => ({
  status: "running", startedAt: "2026-07-01T09:00:00Z", quotes: {} as Record<string, unknown>,
  splits: {} as Record<string, unknown>, quantity: 10, startPrice: 100, extra: false, type: "equity",
  pending: null as Promise<void> | null,
}));

vi.mock("@/lib/raceClock", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/raceClock")>(),
  advanceRaceClock: async () => undefined,
}));
vi.mock("@/lib/race", () => ({
  getRace: async () => ({ name: "Race", currency: "USD", startingCapital: 3000, status: state.status,
    startedAt: new Date(state.startedAt), endAt: new Date("2026-12-31T00:00:00Z"), finishedAt: null }),
}));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/applyCorporateActions", () => ({
  applyConfiguredMappings: async () => [], applySplitsFromQuotes: async () => false, recoverPunctuation: async () => false,
  readActionLogOrReport: async () => ({ ...emptyActionLog(), appliedSplitsByPosition: state.splits }),
}));
vi.mock("@/lib/prices", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/prices")>(),
  getPrices: async () => (await state.pending, new Map(Object.entries(state.quotes).map(([symbol, quote]) => [`yahoo:${symbol}`, quote]))),
}));
vi.mock("@/lib/data", () => {
  const row = (id: number, symbol: string, extra: object) => ({ id, playerId: 1, assetId: id, allocation: 1000, quantity: 10, startPrice: 100,
    pickIndex: id, side: "long", isMvp: false, asset: { id, symbol, name: symbol, type: state.type, priceSource: "yahoo", sourceId: symbol, quoteCurrency: "USD" }, ...extra });
  return {
    getPlayersWithPositions: async () => [{ id: 1, name: "Ada", strategy: "", color: "#000", positions: [
      row(1, "MVP", { isMvp: true, quantity: state.quantity, startPrice: state.startPrice }),
      row(2, "LONG", {}),
      row(3, "SHRT", { side: "short", pickIndex: null }),
      row(4, "CASH", { pickIndex: null, quantity: 1000, startPrice: 1, asset: { id: 4, symbol: "CASH", name: "Cash", type: "cash", priceSource: "none", sourceId: "", quoteCurrency: "USD" } }),
    ] }],
    getSnapshotsWithPlayers: async () => [],
  };
});

const { GET } = await import("@/app/api/standings/route");
type Row = { todayChange: number | null; todayPct: number | null; lastSession: string | null; currentValue: number;
  positions: { symbol: string; todayGainPct: number | null; lastSession?: string }[] };
async function ada(): Promise<Row> {
  const response = await GET(new NextRequest("http://localhost/api/standings"));
  return (await response.json() as { players: Row[] }).players[0];
}
const quote = (price: number, previousClose?: number, marketTime = Date.now() / 1000): PriceResult =>
  ({ price, ...(previousClose === undefined ? {} : { previousClose }), marketTime, gmtOffset: 0 });

beforeEach(() => {
  clearQuoteCaches();
  Object.assign(state, { status: "running", startedAt: "2026-07-01T09:00:00Z", splits: {}, quantity: 10, startPrice: 100, type: "equity", pending: null,
    quotes: { MVP: quote(120, 110), LONG: quote(90, 100), SHRT: quote(130, 120) } });
});

describe("standings todayChange", () => {
  it("scores both ends of the day like the leaderboard does: MVP twice, short inverted, cash still", async () => {
    // MVP 1200 -> 1400, long 1000 -> 900, short -200 -> -300, cash 1000 -> 1000.
    const row = await ada();
    expect(row.currentValue).toBe(3000);
    expect(row.todayChange).toBeCloseTo(0);
    state.quotes.LONG = quote(100, 100);
    clearQuoteCaches();
    const flat = await ada();
    expect(flat.todayChange).toBeCloseTo(100);
    expect(flat.todayPct).toBeCloseTo(100 / 3000 * 100);
  });

  it("does not move for prices beyond the MVP floor and the short cap", async () => {
    state.quotes = { MVP: quote(20, 45), LONG: quote(100, 100), SHRT: quote(300, 210) };
    expect((await ada()).todayChange).toBe(0);
  });

  it("scores a day that is over at that day's own exchange rate, not at the rate of now", async () => {
    const friday = Date.now() / 1000 - 3 * 24 * 3600;
    const over = (price: number, previousClose: number, sessionClose: number) => ({ ...quote(price, previousClose, friday), sessionClose });
    // Friday took the MVP from 55 to 52. Monday's rate makes that 48, below the floor, and the long's flat 100 a 96.
    state.quotes = { MVP: over(48, 55, 52), LONG: over(96, 100, 100), SHRT: over(100, 100, 100) };
    const row = await ada();
    expect(row.currentValue).toBe(0 + 960 + 0 + 1000);
    expect(row.todayChange).toBeCloseTo(-60);
    expect(row.positions.find((position) => position.symbol === "MVP")!.todayGainPct).toBeCloseTo((52 / 55 - 1) * 100);
    expect(row.positions.find((position) => position.symbol === "LONG")!.todayGainPct).toBeCloseTo(0);
  });

  it("has no change yet from a session before the race began", async () => {
    // Started this morning, entered at the last session's close and the rate of now. That session ended at a higher rate.
    state.startedAt = new Date().toISOString();
    const before = { ...quote(100, 95, Date.now() / 1000 - 4 * 24 * 3600), sessionClose: 105 };
    state.quotes = { MVP: before, LONG: before, SHRT: before };
    const row = await ada();
    expect(row).toMatchObject({ currentValue: 3000, todayChange: 0, todayPct: 0 });
    expect(row.positions[0].todayGainPct).toBe(0);
  });

  it.each([["no previous close", quote(90)], ["no quote", { error: "timeout" }], ["a junk close", quote(90, 0)]])(
    "is unknown, not partial, when one holding has %s", async (_, broken) => {
      state.quotes.LONG = broken;
      expect(await ada()).toMatchObject({ todayChange: null, todayPct: null });
    });

  it("starts the first day at the start price for the total and for each holding", async () => {
    state.startedAt = new Date().toISOString();
    state.quotes = { MVP: quote(101, 80), LONG: quote(100), SHRT: quote(99, 150) };
    const row = await ada();
    expect(row.todayChange).toBeCloseTo(20 + 0 + 10);
    expect(row.todayChange).toBeCloseTo(row.currentValue - 3000);
    expect(row.positions.find((position) => position.symbol === "MVP")!.todayGainPct).toBeCloseTo(1);
  });

  it("does not show a split as a crash when the feed still quotes the old close", async () => {
    Object.assign(state, { quantity: 100, startPrice: 10, splits: { 1: [{ id: "s", date: Date.now() / 1000 - 3600, ratio: 10 }] } });
    state.quotes = { MVP: quote(12, 110), LONG: quote(100, 100), SHRT: quote(120, 120) };
    const row = await ada();
    expect(row.todayChange).toBeCloseTo(200);
    expect(row.positions.find((position) => position.symbol === "MVP")!.todayGainPct).toBeCloseTo((12 / 11 - 1) * 100);
  });

  it.each(["finished", "drafted"])("says nothing when the race is %s", async (status) => {
    state.status = status;
    expect(await ada()).toMatchObject({ todayChange: null, todayPct: null, lastSession: null });
  });

  it("names the session when no market has opened yet today", async () => {
    const day = 24 * 3600, old = Date.now() / 1000 - 3 * day;
    state.quotes = { MVP: quote(120, 110, old), LONG: quote(90, 100, old - day), SHRT: quote(130, 120, old - day) };
    expect((await ada()).lastSession).toBe(new Date(old * 1000).toISOString().slice(0, 10));
  });
});

describe("dayPrices", () => {
  const dayStartPrice = (input: Parameters<typeof dayPrices>[0]) => dayPrices(input).start;
  const base = { startPrice: 100, startedAt: new Date("2026-07-03T15:00:00Z"), session: { marketTime: sec("2026-07-03T20:00:00Z"), gmtOffset: NEW_YORK },
    quote: { price: 104, previousClose: 90, pricingStatus: "live", possibleCorporateAction: false, priceBasis: "live" } as const };

  it("keeps the start price over the weekend after a Friday start, then uses Friday's close", () => {
    expect(dayStartPrice({ ...base, now: new Date("2026-07-05T12:00:00Z") })).toBe(100);
    const monday = { ...base, session: { marketTime: sec("2026-07-06T14:00:00Z"), gmtOffset: NEW_YORK }, quote: { ...base.quote, previousClose: 104 } };
    expect(dayStartPrice({ ...monday, now: new Date("2026-07-06T14:00:00Z") })).toBe(104);
  });

  it("has no change yet when the race began after that day's close", () => {
    const evening = { ...base, startedAt: new Date("2026-07-03T21:00:00Z"), session: { ...base.session, sessionClose: 106 } };
    expect(dayPrices({ ...evening, now: new Date("2026-07-04T08:00:00Z") })).toEqual({ start: 104, end: 104 });
    expect(dayPrices({ ...evening, startedAt: base.startedAt, now: new Date("2026-07-04T08:00:00Z") })).toEqual({ start: 100, end: 106 });
  });

  it("uses the exchange's calendar, not UTC's", () => {
    // 00:30 UTC on the 4th is still the evening of the 3rd in New York.
    const late = { ...base, session: { marketTime: sec("2026-07-04T00:30:00Z"), gmtOffset: NEW_YORK } };
    expect(dayStartPrice({ ...late, now: new Date("2026-07-04T00:30:00Z") })).toBe(100);
  });

  it("restates an old close for a split or a reverse split, and leaves a restated one alone", () => {
    const now = new Date("2026-08-03T20:00:00Z");
    const session = { marketTime: now.getTime() / 1000, gmtOffset: NEW_YORK };
    const at = (price: number, previousClose: number, splits: AppliedSplit[]) =>
      dayStartPrice({ ...base, now, session, splits, quote: { ...base.quote, price, previousClose } });
    const split = (ratio: number, date = "2026-08-03T13:30:00Z"): AppliedSplit => ({ id: "x", date: sec(date), ratio });
    expect(at(51, 100, [split(2)])).toBe(50);
    expect(at(51, 50, [split(2)])).toBe(50);
    expect(at(980, 100, [split(0.1)])).toBe(1000);
    expect(at(51, 100, [split(2, "2026-07-20T13:30:00Z")])).toBe(100);
  });
});

it("reports the money but no percentage when the day started at nothing", () => {
  expect(playerToday([{ value: 50, dayStartValue: 0 }])).toEqual({ todayChange: 50, todayPct: null });
  expect(playerToday([])).toEqual({ todayChange: null, todayPct: null });
});

it("counts a holding that has not traded yet on the latest trading day as unchanged", () => {
  const monday = tradingDay({ type: "equity", marketTime: sec("2026-07-06T09:00:00Z"), gmtOffset: 3600 });
  const friday = tradingDay({ type: "equity", marketTime: sec("2026-07-03T20:00:00Z"), gmtOffset: NEW_YORK });
  // Tokyo's Monday is over by the time New York opens on that same Monday.
  const tokyo = tradingDay({ type: "equity", marketTime: sec("2026-07-06T06:00:00Z"), gmtOffset: 9 * 3600 });
  const crypto = tradingDay({ type: "crypto", marketTime: sec("2026-07-06T09:00:00Z") });
  expect([monday, friday, tokyo, crypto]).toEqual(["2026-07-06", "2026-07-03", "2026-07-06", "2026-07-06"]);
  const europe = { value: 1010, dayStartValue: 1000, day: monday }, newYork = { value: 1100, dayStartValue: 1000, day: friday };
  expect(playerToday([europe, newYork])).toEqual({ todayChange: 10, todayPct: 10 / 2100 * 100 });
  expect(playerToday([newYork])).toMatchObject({ todayChange: 100 });
  expect(playerToday([europe, { value: 1020, dayStartValue: 1000, day: tokyo }, { value: 1005, dayStartValue: 1000, day: crypto }])).toMatchObject({ todayChange: 35 });
  expect(playerToday([europe, { ...newYork, dayStartValue: null }])).toMatchObject({ todayChange: null });
});

it("gives a Saturday to crypto alone: Friday's move in the shares is not added to it", () => {
  const now = new Date("2026-07-04T12:00:00Z");
  const friday = { type: "equity", marketTime: sec("2026-07-03T20:00:00Z"), gmtOffset: NEW_YORK };
  const crypto = { type: "crypto", marketTime: sec("2026-07-04T11:59:00Z"), gmtOffset: 0 };
  expect(lastSessionDay([friday, crypto], now)).toBeNull();
  expect(playerToday([
    { value: 1100, dayStartValue: 1000, day: tradingDay(friday) },
    { value: 1005, dayStartValue: 1000, day: tradingDay(crypto) },
  ])).toMatchObject({ todayChange: 5 });
  expect(lastSessionDay([crypto], now)).toBeNull();
  expect(lastSessionDay([friday], now)).toBe("2026-07-03");
  expect(lastSessionDay([friday], new Date("2026-07-03T22:00:00Z"))).toBeNull();
});

describe("saved quotes from an earlier session, while the refresh is running", () => {
  // Thursday evening, after New York closed, and Friday morning before anything traded.
  const evening = new Date("2026-07-09T21:30:00Z"), morning = new Date("2026-07-10T08:30:00Z");
  const trade = (price: number, previousClose: number, at?: Date): PriceResult =>
    ({ price, previousClose, ...(at ? { marketTime: at.getTime() / 1000, gmtOffset: 0 } : {}) });
  const book = (at?: Date) => ({ MVP: trade(120, 110, at), LONG: trade(100, 100, at), SHRT: trade(130, 130, at) });
  let refresh = Promise.withResolvers<void>();
  const saveThenOpenNextMorning = async (saved: Record<string, PriceResult>) => {
    state.quotes = saved;
    expect((await ada()).lastSession).toBeNull();
    // The refresh started by the next visitor does not answer until the test lets it.
    state.pending = refresh.promise;
    vi.setSystemTime(morning);
    const response = await (await GET(new NextRequest("http://localhost/api/standings"))).json() as { race: { pricesRefreshing?: boolean }; players: Row[] };
    expect(response.race.pricesRefreshing).toBe(true);
    return response.players[0];
  };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(evening); refresh = Promise.withResolvers(); });
  afterEach(async () => {
    // Let the refresh end, or the next test would join it.
    refresh.resolve();
    await GET(new NextRequest("http://localhost/api/standings?wait=1"));
    vi.useRealTimers();
  });

  it.each([
    ["stocks", "equity", evening],
    ["only crypto", "crypto", evening],
    ["a feed without trade times", "equity", undefined],
  ])("names yesterday for %s", async (_, type, at) => {
    state.type = type;
    const row = await saveThenOpenNextMorning(book(at));
    expect(row).toMatchObject({ lastSession: "2026-07-09" });
    expect(row.todayChange).toBeCloseTo(200);
    expect(row.positions[0].lastSession).toBe("2026-07-09");
  });

  it("still starts the race's first day at the start price when the feed has no trade times", async () => {
    state.startedAt = "2026-07-09T09:00:00Z";
    const row = await saveThenOpenNextMorning(book());
    expect(row.todayChange).toBeCloseTo(row.currentValue - 3000);
  });

  it("says today again once the new quotes are in", async () => {
    await saveThenOpenNextMorning(book(evening));
    state.quotes = book(morning);
    refresh.resolve();
    const response = await GET(new NextRequest("http://localhost/api/standings?wait=1"));
    const row = (await response.json() as { players: Row[] }).players[0];
    expect(row.lastSession).toBeNull();
    expect(row.positions[0]).not.toHaveProperty("lastSession");
  });
});

it("does not date the day by cash, and dates crypto by its own quote", () => {
  const sunday = new Date("2026-07-05T08:00:00Z"), saturday = new Date("2026-07-04T22:00:00Z");
  const friday = { type: "equity", marketTime: sec("2026-07-03T20:00:00Z"), gmtOffset: NEW_YORK };
  const crypto = { type: "crypto", marketTime: saturday.getTime() / 1000, gmtOffset: 0 };
  expect(lastSessionDay([friday, { type: "cash" }], sunday, saturday)).toBe("2026-07-03");
  expect(lastSessionDay([friday, crypto, { type: "cash" }], sunday, saturday)).toBe("2026-07-04");
  expect(lastSessionDay([crypto, { type: "cash" }], sunday, saturday)).toBe("2026-07-04");
  expect(lastSessionDay([{ type: "cash" }], sunday, saturday)).toBeNull();
});

it("dates standings held since an earlier day, and keeps the days they already name", () => {
  const [today, thursday] = endToday([
    { lastSession: null, positions: [{}] },
    { lastSession: "2026-07-02", positions: [{ lastSession: "2026-07-01" }, {}] },
  ], "2026-07-03");
  expect(today).toEqual({ lastSession: "2026-07-03", positions: [{ lastSession: "2026-07-03" }] });
  expect(thursday).toEqual({ lastSession: "2026-07-02", positions: [{ lastSession: "2026-07-01" }, { lastSession: "2026-07-02" }] });
});
