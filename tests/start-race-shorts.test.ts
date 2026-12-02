import { beforeEach, expect, it, vi } from "vitest";
import { assets, positions, races, snapshots } from "@db/schema";
import { startRace } from "@/lib/startRace";

const now = new Date("2027-01-04T19:00:00Z");
const book = () => [1, 2].map((id) => ({ id, positions: ["long", "short"].map((side, index) => {
  const assetId = index ? 3 - id : id;
  return { id: id * 10 + index, assetId, side, allocation: 1000, pickIndex: index ? null : id,
    isMvp: !index, asset: { symbol: `S${assetId}`, priceSource: "yahoo", sourceId: `S${assetId}`, quoteCurrency: "USD" } };
}) }));
let players = book();
const inserts = vi.fn();
const updates = vi.fn();
const fetchPrices = vi.fn(async () => new Map([["yahoo:S1", { price: 40 }], ["yahoo:S2", { price: 100 }]]));
vi.mock("@/lib/race", () => ({ getRace: async () => ({ status: "drafted", currency: "USD", startingCapital: 10000, endAt: new Date("2028-01-01") }) }));
vi.mock("@/lib/data", () => ({ getPlayersWithPositions: async () => players }));
vi.mock("@/lib/db", () => ({ getDb: () => ({ transaction: (run: (db: unknown) => Promise<void>) => run({
  select: () => ({ from: (table: unknown) => ({ where: () => ({
    for: () => [{ status: "drafted" }], limit: () => table === assets ? [{ id: 3 }] : [],
  }) }) }),
  insert: (table: unknown) => ({ values: (row: unknown) => ({
    onConflictDoUpdate: () => inserts(table, row), onConflictDoNothing: () => inserts(table, row),
  }) }),
  update: (table: unknown) => ({ set: (row: unknown) => ({ where: () => updates(table, row) }) }),
}) }) }));
beforeEach(() => { players = book(); vi.clearAllMocks(); });

it.each(["no MVP", "non-long MVP", "two MVPs", "no short", "two shorts"]) ("rejects %s before quotes or writes", async (invalid) => {
  const [pick, short] = players[1].positions;
  if (invalid === "no MVP") pick.isMvp = false;
  if (invalid === "non-long MVP") pick.side = "unknown";
  if (invalid === "two MVPs") players[1].positions.push({ ...pick, id: 99 });
  if (invalid === "no short") players[1].positions.pop();
  if (invalid === "two shorts") players[1].positions.push({ ...short, id: 99 });
  await expect(startRace({ now, fetchPrices })).rejects.toMatchObject({ status: 409 });
  expect(fetchPrices).not.toHaveBeenCalled();
  expect(inserts).not.toHaveBeenCalled();
});

it.each([0, -2, NaN, Infinity])("rejects entry price %s as retryable before the transaction", async (price) => {
  fetchPrices.mockResolvedValueOnce(new Map([["yahoo:S1", { price }], ["yahoo:S2", { price: 100 }]]));
  await expect(startRace({ now, fetchPrices })).rejects.toMatchObject({ status: 502 });
  expect(inserts).not.toHaveBeenCalled();
  expect(updates).not.toHaveBeenCalled();
});

it("locks both sides at the quote, keeps the $9,000 remainder and starts the short at zero", async () => {
  await startRace({ now, fetchPrices });
  for (const id of [1, 2]) {
    expect(inserts).toHaveBeenCalledWith(positions, expect.objectContaining({ playerId: id, quantity: 9000, allocation: 9000 }));
    expect(inserts).toHaveBeenCalledWith(snapshots, expect.objectContaining({ playerId: id, totalValue: 10000,
      breakdown: expect.arrayContaining([expect.objectContaining({ side: "short", value: 0, allocation: 1000,
        price: id === 1 ? 100 : 40, quantity: id === 1 ? 10 : 25 })]) }));
  }
  expect(updates.mock.calls.filter(([table]) => table === positions).map(([, row]) => row)).toEqual([
    { quantity: 25, startPrice: 40 }, { quantity: 10, startPrice: 100 },
    { quantity: 10, startPrice: 100 }, { quantity: 25, startPrice: 40 },
  ]);
  expect(updates).toHaveBeenCalledWith(races, expect.objectContaining({ status: "running" }));
});
