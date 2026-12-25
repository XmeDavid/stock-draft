import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyActionLog } from "@/lib/corporateActions";

type Final = { long: number; long2: number; short?: number };
const state = vi.hoisted(() => ({ finals: [] as { long: number; long2: number; short?: number }[], symbols: ["AAA", "BBB", "CCC"] }));

vi.mock("@/lib/raceClock", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/raceClock")>(), advanceRaceClock: async () => undefined,
}));
vi.mock("@/lib/race", () => ({
  getRace: async () => ({ name: "Race", currency: "USD", startingCapital: 2000, status: "finished",
    startedAt: new Date("2027-01-04T15:00:00Z"), endAt: new Date("2027-01-12T00:00:00Z"), finishedAt: new Date("2027-01-12T00:00:00Z") }),
}));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/applyCorporateActions", () => ({
  applyConfiguredMappings: async () => [], applySplitsFromQuotes: async () => false, recoverPunctuation: async () => false,
  readActionLogOrReport: async () => emptyActionLog(),
}));
vi.mock("@/lib/data", () => {
  const position = (playerId: number, slot: number, price: number, side = "long") => {
    const target = side === "short" ? playerId % state.finals.length + 1 : playerId;
    const symbol = `${state.symbols[target - 1]}${slot}`;
    return { id: playerId * 10 + slot + (side === "short" ? 5 : 0), playerId, assetId: target * 10 + slot, allocation: 1000, quantity: 10, startPrice: 100, price,
      pickIndex: side === "short" ? null : playerId * 10 + slot, side, isMvp: false,
      asset: { id: target * 10 + slot, symbol, name: symbol, type: "equity", priceSource: "yahoo", sourceId: symbol, quoteCurrency: "USD" } };
  };
  const book = () => state.finals.map((final, index) => ({ id: index + 1, name: "Same Name", strategy: "", color: "#000000", positions: [
    position(index + 1, 1, final.long), position(index + 1, 2, final.long2),
    ...(final.short === undefined ? [] : [position(index + 1, 1, final.short, "short")]),
  ] }));
  const value = (row: { side: string; price: number }) => row.side === "short" ? 1000 - row.price * 10 : row.price * 10;
  return {
    getPlayersWithPositions: async () => book(),
    getSnapshotsWithPlayers: async () => ["2027-01-04", "2027-01-11"].flatMap((date) => book().map((player) => ({ player, snapshot: {
      playerId: player.id, date: new Date(date), capturedAt: new Date(date), stale: false,
      totalValue: player.positions.reduce((sum, row) => sum + value(row), 0),
      breakdown: player.positions.map((row) => ({ positionId: row.id, assetId: row.assetId, symbol: row.asset.symbol, side: row.side,
        quantity: 10, price: row.price, value: value(row), allocation: 1000, isMvp: false })),
    } }))),
  };
});

const { GET } = await import("@/app/api/standings/route");
async function standings(finals: Final[]) {
  state.finals = finals;
  const body = await (await GET(new NextRequest("http://localhost/api/standings"))).json() as {
    awards: { title: string; player: string; detail: string }[];
    weekly: { matchups: { returnA: number; returnB: number; winnerId: number }[] };
  };
  return { ...body, award: (title: string) => body.awards.find((award) => award.title === title) };
}
beforeEach(() => { state.symbols = ["AAA", "BBB", "CCC"]; });

it("gives Best Short to the short with the most profit and keeps shorts out of the pick awards", async () => {
  const { award } = await standings([{ long: 110, long2: 100, short: 40 }, { long: 90, long2: 100, short: 95 }]);
  expect(award("Best Short")?.detail).toBe("BBB1 · +60.00%");
  expect(award("Best Pick")?.detail).toBe("AAA1 · +10.00%");
  expect(award("Wooden Spoon")?.detail).toBe("BBB1 · -10.00%");
});

it("says so when the best short still lost money, and has no such award without shorts", async () => {
  expect((await standings([{ long: 110, long2: 100, short: 130 }, { long: 90, long2: 100, short: 107 }])).award("Best Short")?.detail)
    .toBe("Lost the least: AAA1 · -7.00%");
  expect((await standings([{ long: 110, long2: 100 }, { long: 90, long2: 100 }])).award("Best Short")).toBeUndefined();
});

it("shares an award between level players, also when they have the same name, and hides internal ticker suffixes", async () => {
  state.symbols = ["AAA", "BBB", "BBB~CC"];
  const { award } = await standings([{ long: 120, long2: 100, short: 90 }, { long: 100, long2: 120, short: 90 }, { long: 80, long2: 90, short: 95 }]);
  expect(award("Portfolio Champion")).toMatchObject({ player: "Same Name and Same Name", detail: "+15.00%" });
  expect(award("Best Pick")).toMatchObject({ player: "Same Name and Same Name", detail: "AAA1, BBB2 · +20.00%" });
  expect(award("Best Short")).toMatchObject({ player: "Same Name and Same Name", detail: "BBB1, BBB · +10.00%" });
});

it("measures week 1 from the starting capital only when the race has shorts", async () => {
  // Both days are worth the same, so only the capital can show the first day's move.
  const shorts = await standings([{ long: 120, long2: 100, short: 100 }, { long: 100, long2: 100, short: 100 }]);
  expect(shorts.weekly.matchups[0]).toMatchObject({ returnA: 10, returnB: 0, winnerId: 1 });
  expect(shorts.award("Head-to-Head Champion")?.detail).toBe("3 points");
  const longs = await standings([{ long: 120, long2: 100 }, { long: 100, long2: 100 }]);
  expect(longs.weekly.matchups[0]).toMatchObject({ returnA: null, returnB: null, winnerId: null });
});
