import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyActionLog } from "@/lib/corporateActions";
import { getIntradayHistory } from "@/lib/intraday";
import { clearQuoteCaches } from "@/lib/quoteCache";

/** ACME splits 2-for-1 while the first chart is being built: its price series is old, the shares may be new. */
const state = vi.hoisted(() => ({ revision: 0, quantity: 10, price: 100, splitsAtFetch: [] as number[], fetches: 0 }));
vi.mock("@/lib/race", () => ({ getRace: async () => ({ status: "running", currency: "USD", startedAt: new Date(0) }) }));
vi.mock("@/lib/applyCorporateActions", () => ({ readActionLogOrReport: async () => ({ ...emptyActionLog(), revision: state.revision }) }));
vi.mock("@/lib/data", () => ({
  getPlayersWithPositions: async () => [{ id: 1, positions: [{ id: 1, side: "long", assetId: 7, isMvp: false, allocation: 1000,
    quantity: state.quantity, startPrice: 100, asset: { priceSource: "yahoo", sourceId: "ACME", quoteCurrency: "USD" } }] }],
  getSnapshotsWithPlayers: async () => [],
}));

beforeEach(() => {
  clearQuoteCaches();
  Object.assign(state, { revision: 0, quantity: 10, price: 100, splitsAtFetch: [], fetches: 0 });
  vi.stubGlobal("fetch", async () => {
    state.fetches += 1;
    const price = state.price;
    if (state.splitsAtFetch.includes(state.fetches)) Object.assign(state, { revision: state.revision + 1, quantity: state.quantity * 2, price: price / 2 });
    return { ok: true, json: async () => ({ chart: { result: [{ timestamp: [Date.now() / 1000 - 3600], indicators: { quote: [{ close: [price] }] } }] } }) };
  });
});
afterEach(() => vi.unstubAllGlobals());

const values = async () => new Set((await getIntradayHistory("1d")).history.map((row) => row[1]));

it("starts over when a split commits while the chart is loading, and saves only the new chart", async () => {
  state.splitsAtFetch = [1];
  const { history } = await getIntradayHistory("1d");
  expect(new Set(history.map((row) => row[1]))).toEqual(new Set([1000]));
  expect(state).toMatchObject({ fetches: 2, quantity: 20 });
  expect(await values()).toEqual(new Set([1000]));
  expect(state.fetches).toBe(2);
});

it("gives up rather than draw a chart that never matches the holdings", async () => {
  state.splitsAtFetch = [1, 2, 3];
  await expect(getIntradayHistory("1d")).rejects.toThrow("kept changing");
});
