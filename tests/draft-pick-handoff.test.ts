import { afterEach, expect, it, vi } from "vitest";
import { players, positions, races } from "@db/schema";
import { advanceDraft, makePick } from "@/lib/draft";
import { getRace } from "@/lib/race";
import { clockView, createClock, type DraftClock } from "@/lib/draftClock";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb }));
afterEach(() => vi.restoreAllMocks());

function openDraft(bankMs: number, insertDelay = 0) {
  let now = 100;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const clock = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs, overtimeShotMs: 1000 } });
  const race = { status: "drafting", currentPickIndex: 0, draftClock: clock, perPickAmount: 1000 };
  const inserts: unknown[] = [];
  const lockRace = vi.fn(() => [{ ...race }]);
  const tx = {
    select: () => ({ from: (table: unknown) => table === races
      ? { where: () => ({ for: lockRace, limit: () => [{ ...race }] }) }
      : table === players ? { orderBy: () => [] } : { innerJoin: () => ({ where: () => [], orderBy: () => [] }) } }),
    update: () => ({ set: (patch: Partial<typeof race>) => ({ where: () => Object.assign(race, patch) }) }),
    insert: (table: unknown) => ({ values: (row: unknown) => {
      if (table === races) return { onConflictDoNothing: () => {} };
      if (table === positions) { now += insertDelay; inserts.push(row); return; }
      return { onConflictDoUpdate: () => ({ returning: () => [{ id: 41 }] }) };
    } }),
  };
  const transaction = vi.fn((work: (transaction: typeof tx) => unknown) => work(tx));
  const insert = vi.fn(tx.insert);
  getDb.mockReturnValue({ ...tx, insert, transaction });
  return { race, inserts, insert, lockRace, transaction, setTime: (time: number) => { now = time; } };
}

const quote = (symbol: string) => ({ symbol, name: symbol, type: "equity", currency: "USD", price: 20, exchange: "NYSE" });
const input = (symbol: string) => ({ actorPlayerId: 1, symbol, receivedAt: Date.now(), turnSeq: 1 });

it("orders consecutive race reads even in the same clock millisecond", async () => {
  openDraft(1000);
  const first = await advanceDraft();
  const second = await advanceDraft();
  expect(second.now).toBe(first.now);
  expect(second.snapshotAt).toBeGreaterThan(first.snapshotAt);
});

it("reads a running race without taking the race lock", async () => {
  const { race, insert, lockRace, transaction } = openDraft(1000);
  race.status = "running";
  expect((await getRace()).status).toBe("running");
  const { race: read } = await advanceDraft();
  expect(read.status).toBe("running");
  expect(insert).not.toHaveBeenCalled();
  expect(lockRace).not.toHaveBeenCalled();
  expect(transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
});

it("hands off the full successor bank after a slow position insert", async () => {
  openDraft(1000, 2400);
  await makePick(input("ABC"), { resolve: async symbol => quote(symbol) });
  const { race, now } = await advanceDraft();
  const view = clockView(race.draftClock as DraftClock, now);
  expect(view.currentPlayerId).toBe(2);
  expect(view.players.map(player => [player.bankMs, player.dropNumber])).toEqual([[900, null], [1000, null]]);
});

it.each([100, 15_100])("only the replacement can commit or release after a no-poll retry (retry received at %i)", async receivedAt => {
  const { setTime, race, inserts } = openDraft(60_000);
  const firstLookup = Promise.withResolvers<void>();
  const retryLookup = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  const finishRetry = Promise.withResolvers<void>();
  const first = makePick(input("OLD"), { resolve: async symbol => {
    firstLookup.resolve(); await finishFirst.promise; return quote(symbol);
  } });
  await firstLookup.promise;
  setTime(15_100);
  const retry = makePick({ ...input("NEW"), receivedAt }, { resolve: async symbol => {
    retryLookup.resolve(); await finishRetry.promise; return quote(symbol);
  } });
  await Promise.race([retryLookup.promise, retry]);
  finishFirst.resolve();
  await expect(first).rejects.toMatchObject({ code: "stale_turn" });
  expect(race.draftClock.pending).toMatchObject({ receivedAt, expiresAt: 30_100 });
  expect(inserts).toHaveLength(0);
  finishRetry.resolve();
  await expect(retry).resolves.toMatchObject({ symbol: "NEW", pickIndex: 0 });
  expect(inserts).toHaveLength(1);
});

it("refuses a pick whose check outlived its hold, and frees the turn", async () => {
  const { setTime, race, inserts } = openDraft(60_000);
  // The lookup is quick; it is the database that is slow to let the pick in.
  const pick = makePick(input("ABC"), { resolve: async symbol => { setTime(15_100); return quote(symbol); } });
  await expect(pick).rejects.toMatchObject({ status: 409, message: expect.stringContaining("took too long") });
  expect(inserts).toHaveLength(0);
  expect(race).toMatchObject({ currentPickIndex: 0, draftClock: { pending: null } });
  await expect(makePick(input("NEW"), { resolve: async symbol => quote(symbol) })).resolves.toMatchObject({ symbol: "NEW", pickIndex: 0 });
});
