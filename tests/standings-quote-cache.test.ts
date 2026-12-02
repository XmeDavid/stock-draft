import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyActionLog } from "@/lib/corporateActions";
import { clearQuoteCaches } from "@/lib/quoteCache";

// One shared book. `getPrices` can simulate another request splitting ACME 2-for-1 while its quotes are in flight.
const state = vi.hoisted(() => ({ quantity: 10, revision: 0, price: 100, splitDuringFetch: false, fetches: 0,
  startedAt: "2026-07-01T09:00:00Z", currency: "USD" }));

vi.mock("@/lib/raceClock", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/raceClock")>(),
  advanceRaceClock: async () => undefined,
}));
vi.mock("@/lib/race", () => ({
  getRace: async () => ({
    name: "Race",
    currency: state.currency,
    startingCapital: 1000,
    status: "running",
    startedAt: new Date(state.startedAt),
    endAt: new Date("2026-12-31T00:00:00Z"),
    finishedAt: null,
  }),
}));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/applyCorporateActions", () => ({
  applyConfiguredMappings: async () => [],
  applySplitsFromQuotes: async () => false,
  recoverPunctuation: async () => false,
  readActionLogOrReport: async () => ({ ...emptyActionLog(), revision: state.revision }),
}));
vi.mock("@/lib/prices", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/prices")>(),
  getPrices: async () => {
    state.fetches += 1;
    const quote = { price: state.price };
    if (state.splitDuringFetch) {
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

async function acme(): Promise<{ quantity: number; currentPrice: number; value: number }> {
  const response = await GET(new NextRequest("http://localhost/api/standings"));
  const body = await response.json() as { players: { positions: { quantity: number; currentPrice: number; value: number }[] }[] };
  return body.players[0].positions[0];
}

beforeEach(() => {
  clearQuoteCaches();
  Object.assign(state, { quantity: 10, revision: 0, price: 100, splitDuringFetch: false, fetches: 0,
    startedAt: "2026-07-01T09:00:00Z", currency: "USD" });
});

describe("standings quote cache across a concurrent split", () => {
  it.each(["startedAt", "currency"] as const)("does not reuse a prior race quote after %s changes", async (field) => {
    expect((await acme()).currentPrice).toBe(100);
    state[field] = field === "startedAt" ? "2027-07-01T09:00:00Z" : "EUR";
    state.price = 75;
    expect((await acme()).currentPrice).toBe(75);
    expect((await acme()).currentPrice).toBe(75);
    expect(state.fetches).toBe(2);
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
