import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { players, positions, races } from "@db/schema";
import { GET } from "@/app/api/draft/route";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb }));
vi.mock("@/lib/raceClock", async original => ({ ...await original<typeof import("@/lib/raceClock")>(), advanceRaceClock: vi.fn() }));

function draftReads(holdAt: "book" | "race") {
  const firstHeld = Promise.withResolvers<void>();
  const resumeFirst = Promise.withResolvers<void>();
  const race = { status: "drafted", draftOrder: [1, 2], perPickAmount: 1000 };
  const short = { position: { id: 3, assetId: 4, side: "short", pickIndex: null, playerId: 1 }, asset: { symbol: "BLUE" } };
  let locked = false;
  let first = true;
  async function maybeHold(at: typeof holdAt) {
    if (at !== holdAt || !first) return;
    first = false;
    firstHeld.resolve();
    await resumeFirst.promise;
  }
  function reader(repeatable = false) {
    let snapshot: boolean | undefined;
    return {
      insert: () => ({ values: () => ({ onConflictDoNothing: () => {} }) }),
      select: () => ({ from: (table: unknown) => {
        if (table === races) return { where: () => ({ limit: async () => {
          if (repeatable) snapshot = locked;
          await maybeHold("race");
          return [race];
        } }) };
        if (table === players) return { orderBy: () => [{ id: 1 }, { id: 2 }] };
        if (table !== positions) throw new Error("Unexpected table");
        return { innerJoin: () => ({ orderBy: async () => {
          await maybeHold("book");
          return (snapshot ?? locked) ? [short] : [];
        } }) };
      } }),
    };
  }
  getDb.mockReturnValue({ ...reader(), transaction: (work: (tx: ReturnType<typeof reader>) => unknown,
    options?: { isolationLevel?: string }) => work(reader(options?.isolationLevel === "repeatable read")) });
  const poll = async () => (await GET(new NextRequest("http://localhost/api/draft"))).json();
  return { poll, firstHeld, resumeFirst, lockShort: () => { locked = true; } };
}

it("never gives the older short lock count the newer poll stamp", async () => {
  const { poll, firstHeld, resumeFirst, lockShort } = draftReads("book");
  const earlier = poll();
  await firstHeld.promise;
  const later = await poll();
  lockShort();
  resumeFirst.resolve();
  const delayed = await earlier;
  const fresh = await poll();
  const counts = [delayed, later, fresh].sort((left, right) => left.snapshotAt - right.snapshotAt).map(view => view.shortLockedCount);
  expect(counts).toEqual([0, 0, 1]);
});

it("orders poll stamps by snapshot acquisition, not when a delayed race read returns", async () => {
  const { poll, firstHeld, resumeFirst, lockShort } = draftReads("race");
  const before = poll();
  await firstHeld.promise;
  lockShort();
  const after = poll();
  await new Promise<void>(resolve => setImmediate(resolve));
  resumeFirst.resolve();
  const [older, newer] = await Promise.all([before, after]);
  expect([older.shortLockedCount, newer.shortLockedCount]).toEqual([0, 1]);
  expect(older.snapshotAt).toBeLessThan(newer.snapshotAt);
});

it("lets later polls wait without a connection, and proceed after a stalled poll's bounded turn", async () => {
  const { SNAPSHOT_GATE_MS } = await import("@/lib/draft");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { poll, firstHeld, resumeFirst } = draftReads("race");
    const db = getDb();
    const transaction = vi.spyOn(db, "transaction");
    const stalled = poll();
    await firstHeld.promise;
    const waiting = [poll(), poll(), poll()];
    await vi.advanceTimersByTimeAsync(SNAPSHOT_GATE_MS - 1);
    expect(transaction).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const later = await Promise.all(waiting);
    expect(transaction).toHaveBeenCalledTimes(4);
    resumeFirst.resolve();
    const late = await stalled;
    for (const view of later) expect(late.snapshotAt).toBeLessThan(view.snapshotAt);
  } finally {
    vi.useRealTimers();
  }
});
