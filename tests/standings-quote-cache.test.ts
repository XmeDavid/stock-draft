import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyActionLog } from "@/lib/corporateActions";
import { clearQuoteCaches } from "@/lib/quoteCache";

// One shared book. `getPrices` can simulate another request splitting ACME 2-for-1 while its quotes are in flight.
const state = vi.hoisted(() => ({ quantity: 10, revision: 0, price: 100, splitDuringFetch: false, splitDuringFetchNumber: 0, fetches: 0,
  startedAt: "2026-07-01T09:00:00Z", currency: "USD", status: "running",
  hold: null as Promise<void> | null, error: "", splits: false, reconcileFails: false }));

vi.mock("@/lib/raceClock", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/raceClock")>(),
  advanceRaceClock: async () => undefined,
}));
vi.mock("@/lib/race", () => ({
  getRace: async () => ({
    name: "Race",
    currency: state.currency,
    startingCapital: 1000,
    status: state.status,
    startedAt: new Date(state.startedAt),
    endAt: new Date("2026-12-31T00:00:00Z"),
    finishedAt: null,
  }),
}));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/applyCorporateActions", () => ({
  applyConfiguredMappings: async () => [],
  applySplitsFromQuotes: async () => {
    if (state.reconcileFails) throw new Error("database is busy");
    return false;
  },
  recoverPunctuation: async () => false,
  readActionLogOrReport: async () => ({ ...emptyActionLog(), revision: state.revision }),
}));
vi.mock("@/lib/prices", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/prices")>(),
  getPrices: async () => {
    state.fetches += 1;
    const quote = state.error ? { error: state.error }
      : { price: state.price, ...(state.splits ? { splits: [{ id: "s", date: 1, numerator: 2, denominator: 1 }] } : {}) };
    await state.hold;
    if (state.splitDuringFetch || state.fetches === state.splitDuringFetchNumber) {
      state.splitDuringFetch = false;
      state.quantity = 20;
      state.price = 50;
      state.revision += 1;
    }
    return new Map([["yahoo:ACME", quote]]);
  },
}));
vi.mock("@/lib/data", () => ({
  getPlayersWithPositions: async () => [{
    id: 1,
    name: "Ada",
    strategy: "",
    color: "#000",
    positions: [{
      id: 1,
      playerId: 1,
      assetId: 5,
      allocation: 1000,
      quantity: state.quantity,
      startPrice: 1000 / state.quantity,
      pickIndex: 0,
      isMvp: true,
      asset: { id: 5, symbol: "ACME", name: "Acme", type: "equity", priceSource: "yahoo", sourceId: "ACME", quoteCurrency: "USD" },
    }],
  }],
  getSnapshotsWithPlayers: async () => [],
}));

const { GET } = await import("@/app/api/standings/route");

type Holding = { quantity: number; currentPrice: number; value: number; pricingStatus: string };
type Body = { race: { status: string; pricesAsOf: string | null; pricesRefreshing?: boolean }; players: { positions: Holding[] }[] };

async function standings(query = ""): Promise<Body["race"] & Holding> {
  const response = await GET(new NextRequest(`http://localhost/api/standings${query}`));
  const body = await response.json() as Body;
  return { ...body.race, ...body.players[0].positions[0] };
}
const acme = () => standings();

beforeEach(() => {
  clearQuoteCaches();
  // A new race each time: the pause after a failed refresh belongs to one race.
  raceDay += 1;
  Object.assign(state, { quantity: 10, revision: 0, price: 100, splitDuringFetch: false, splitDuringFetchNumber: 0, fetches: 0,
    startedAt: new Date(Date.UTC(2026, 6, raceDay, 9)).toISOString(), currency: "USD", status: "running",
    hold: null, error: "", splits: false, reconcileFails: false });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
let raceDay = 0;

describe("standings quote cache across a concurrent split", () => {
  it.each(["startedAt", "currency"] as const)("does not reuse a prior race quote after %s changes", async (field) => {
    expect((await acme()).currentPrice).toBe(100);
    state[field] = field === "startedAt" ? "2027-07-01T09:00:00Z" : "EUR";
    state.price = 75;
    expect((await acme()).currentPrice).toBe(75);
    expect((await acme()).currentPrice).toBe(75);
    expect(state.fetches).toBe(2);
  });
  it("starts over when the split commits while its own reconcile keeps failing", async () => {
    // Neither the first try nor the second can write the split; another request writes it during the second.
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(state, { reconcileFails: true, splitDuringFetchNumber: 2 });
    expect(await acme()).toMatchObject({ quantity: 20, currentPrice: 50, value: 1000 });
    expect(state.fetches).toBe(3);
  });
  it("never values or caches pre-split quotes against the post-split share count", async () => {
    state.splitDuringFetch = true;

    expect(await acme()).toMatchObject({ quantity: 20, currentPrice: 50, value: 1000 });
    // The next view must not be served the pre-split quote from the cache.
    expect(await acme()).toMatchObject({ quantity: 20, currentPrice: 50, value: 1000 });
  });

  it("caches quotes when nothing changed while they were fetched", async () => {
    await acme();
    await acme();
    expect(state.fetches).toBe(1);
  });
});

const at = (minutes: number) => new Date(Date.UTC(2026, 9, 1, 12, minutes));

describe("saved quotes are shown at once and refreshed behind the page", () => {
  /** Quotes of 100 saved at 12:00; the market is at 110 by the time the clock says `minutes` later. */
  async function savedThen(minutes: number) {
    vi.useFakeTimers({ toFake: ["Date"], now: at(0) });
    await acme();
    state.price = 110;
    vi.setSystemTime(at(minutes));
  }
  function holdQuotes() {
    const { promise, resolve } = Promise.withResolvers<void>();
    state.hold = promise;
    return () => { state.hold = null; resolve(); };
  }

  it("serves old quotes with their true time, shares one refresh, and hands over the new ones", async () => {
    await savedThen(30);
    const release = holdQuotes();
    const views = await Promise.all([acme(), acme(), acme()]);
    for (const view of views) {
      expect(view).toMatchObject({ currentPrice: 100, pricesAsOf: at(0).toISOString(), pricesRefreshing: true });
    }
    // Neither the page's follow-up nor the button starts a second batch while one is in flight.
    const waiting = [standings("?wait=1"), standings("?refresh=1")];
    await new Promise((resolve) => setImmediate(resolve));
    release();
    for (const view of await Promise.all(waiting)) {
      expect(view).toMatchObject({ currentPrice: 110, pricesAsOf: at(30).toISOString() });
      expect(view.pricesRefreshing).toBeUndefined();
    }
    expect(state.fetches).toBe(2);
  });

  it("shares one batch between visitors when nothing is saved", async () => {
    const release = holdQuotes();
    const views = [acme(), acme(), acme(), acme(), acme()];
    await new Promise((resolve) => setImmediate(resolve));
    release();
    for (const view of await Promise.all(views)) expect(view.currentPrice).toBe(100);
    expect(state.fetches).toBe(1);
  });

  it("only waits, and never fetches, when asked to wait with fresh quotes saved", async () => {
    await savedThen(1);
    expect(await standings("?wait=1")).toMatchObject({ currentPrice: 100 });
    expect(state.fetches).toBe(1);
    expect(await standings("?refresh=1")).toMatchObject({ currentPrice: 110, pricesAsOf: at(1).toISOString() });
  });

  it("does not show quotes older than half a day", async () => {
    await savedThen(12 * 60);
    expect(await acme()).toMatchObject({ currentPrice: 110, pricesAsOf: at(12 * 60).toISOString() });
  });

  it("never serves saved quotes from another action revision, however fresh", async () => {
    await savedThen(1);
    Object.assign(state, { revision: 1, quantity: 20, price: 50 });
    expect(await acme()).toMatchObject({ quantity: 20, currentPrice: 50, value: 1000 });
  });

  it("does not hand a refresh that began before a split to the visitors waiting for it", async () => {
    await savedThen(30);
    const release = holdQuotes();
    await acme();
    const waiting = [standings("?refresh=1"), standings("?wait=1")];
    // The batch in flight already read 110. The split lands before it returns.
    Object.assign(state, { revision: 1, quantity: 20, price: 55 });
    release();
    for (const view of await Promise.all(waiting)) expect(view).toMatchObject({ quantity: 20, currentPrice: 55, value: 1200 });
  });

  it("keeps the saved quotes and their time through an outage, and pauses before asking again", async () => {
    await savedThen(30);
    state.error = "yahoo ACME: HTTP 429";
    expect(await standings("?refresh=1")).toMatchObject({ currentPrice: 100, pricingStatus: "live", pricesAsOf: at(0).toISOString() });
    expect(await acme()).toMatchObject({ currentPrice: 100 });
    expect((await acme()).pricesRefreshing).toBeUndefined();
    expect(state.fetches).toBe(2);
    vi.setSystemTime(at(32));
    state.error = "";
    expect(await acme()).toMatchObject({ currentPrice: 100, pricesRefreshing: true });
    expect(await standings("?wait=1")).toMatchObject({ currentPrice: 110, pricesAsOf: at(32).toISOString() });
  });

  it("shows no quote time when no quote has ever arrived", async () => {
    state.error = "yahoo ACME: HTTP 429";
    expect(await acme()).toMatchObject({ pricingStatus: "unpriced", pricesAsOf: null });
  });

  it("does not save quotes whose split could not be applied, nor value old shares with them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(state, { price: 50, splits: true, reconcileFails: true });
    expect(await acme()).toMatchObject({ quantity: 10, currentPrice: 100, pricingStatus: "unpriced" });
    Object.assign(state, { reconcileFails: false, revision: 1, quantity: 20 });
    expect(await acme()).toMatchObject({ quantity: 20, currentPrice: 50, pricingStatus: "live" });
  });

  it("drops the quotes when the race finishes while someone waits for them", async () => {
    const release = holdQuotes();
    const waiting = acme();
    await new Promise((resolve) => setImmediate(resolve));
    state.status = "finished";
    release();
    expect(await waiting).toMatchObject({ status: "finished", pricesAsOf: null });
  });
});
