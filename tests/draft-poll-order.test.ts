import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { players, positions, races } from "@db/schema";
import { GET } from "@/app/api/draft/route";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb }));
vi.mock("@/lib/raceClock", async original => ({ ...await original<typeof import("@/lib/raceClock")>(), advanceRaceClock: vi.fn() }));

it("never gives the older short lock count the newer poll stamp", async () => {
  const firstAtBook = Promise.withResolvers<void>();
  const resumeFirst = Promise.withResolvers<void>();
  const race = { status: "drafted", draftOrder: [1, 2], perPickAmount: 1000 };
  const short = { position: { id: 3, assetId: 4, side: "short", pickIndex: null, playerId: 1 }, asset: { symbol: "BLUE" } };
  let locked = false;
  let first = true;
  function reader(isLocked: () => boolean) {
    return {
      insert: () => ({ values: () => ({ onConflictDoNothing: () => {} }) }),
      select: () => ({ from: (table: unknown) => {
        if (table === races) return { where: () => ({ limit: () => [race] }) };
        if (table === players) return { orderBy: () => [{ id: 1 }, { id: 2 }] };
        if (table !== positions) throw new Error("Unexpected table");
        return { innerJoin: () => ({ orderBy: async () => {
          if (first) {
            first = false;
            firstAtBook.resolve();
            await resumeFirst.promise;
          }
          return isLocked() ? [short] : [];
        } }) };
      } }),
    };
  }
  getDb.mockReturnValue({ ...reader(() => locked), transaction: (work: (tx: ReturnType<typeof reader>) => unknown,
    options?: { isolationLevel?: string }) => {
    const atStart = locked;
    return work(reader(() => options?.isolationLevel === "repeatable read" ? atStart : locked));
  } });
  const poll = async () => (await GET(new NextRequest("http://localhost/api/draft"))).json();
  const earlier = poll();
  await firstAtBook.promise;
  const later = poll();
  await new Promise<void>(resolve => setImmediate(resolve));
  locked = true;
  resumeFirst.resolve();
  const results = await Promise.all([earlier, later]);
  const fresh = await poll();
  expect(fresh.shortLockedCount).toBe(1);
  const counts = [...results, fresh].sort((left, right) => left.snapshotAt - right.snapshotAt).map(view => view.shortLockedCount);
  expect(counts).toEqual([...counts].sort());
});
