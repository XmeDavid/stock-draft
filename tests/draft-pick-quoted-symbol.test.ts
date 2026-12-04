import { afterEach, expect, it, vi } from "vitest";
import { positions, races } from "@db/schema";
import { makePick } from "@/lib/draft";
import { createClock } from "@/lib/draftClock";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb }));
afterEach(() => vi.restoreAllMocks());

function openDraft() {
  vi.spyOn(Date, "now").mockReturnValue(100);
  const race = { status: "drafting", currentPickIndex: 0, perPickAmount: 1000,
    draftClock: createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 60_000, overtimeShotMs: 1000 } }) };
  const inserts: unknown[] = [];
  const tx = {
    select: () => ({ from: (table: unknown) => table === races
      ? { where: () => ({ for: () => [{ ...race }], limit: () => [{ ...race }] }) }
      : { innerJoin: () => ({ where: () => [] }) } }),
    update: () => ({ set: (patch: Partial<typeof race>) => ({ where: () => Object.assign(race, patch) }) }),
    insert: (table: unknown) => ({ values: (row: unknown) => {
      if (table === positions) { inserts.push(row); return; }
      return { onConflictDoNothing: () => {}, onConflictDoUpdate: () => ({ returning: () => [{ id: 41 }] }) };
    } }),
  };
  getDb.mockReturnValue({ ...tx, transaction: (work: (t: typeof tx) => unknown) => work(tx) });
  return { race, inserts };
}

const quote = (symbol: string, quotedSymbol: string) =>
  ({ symbol, quotedSymbol, name: `${quotedSymbol} Inc`, type: "equity", currency: "USD", price: 20, exchange: "NYSE" });

it("refuses a ticker that Yahoo answers with another instrument, and frees the turn", async () => {
  const { race, inserts } = openDraft();
  await expect(makePick({ actorPlayerId: 1, symbol: "target", receivedAt: 100, turnSeq: 1 },
    { resolve: async symbol => quote(symbol.trim().toUpperCase(), "BUYER") }))
    .rejects.toMatchObject({ status: 400, message: expect.stringContaining("BUYER") });
  expect(inserts).toEqual([]);
  expect(race.currentPickIndex).toBe(0);
  expect((race.draftClock as { pending: unknown }).pending).toBeNull();
});

it("accepts a punctuation variant of the same listing", async () => {
  const { inserts } = openDraft();
  await makePick({ actorPlayerId: 1, symbol: "BRK.B", receivedAt: 100, turnSeq: 1 },
    { resolve: async symbol => quote(symbol, "BRK-B") });
  expect(inserts).toHaveLength(1);
});
