import { expect, it, vi } from "vitest";
import { makePick } from "@/lib/draft";

const getDb = vi.fn(() => { throw new Error("database must not be touched"); });
vi.mock("@/lib/db", () => ({ getDb: () => getDb() }));

it.each(["CASH", " cash ", "__corp_actions__"])("rejects the reserved symbol %j before reserving the turn", async symbol => {
  const resolve = vi.fn();
  await expect(makePick({ actorPlayerId: 1, symbol, receivedAt: 0, turnSeq: 1 }, { resolve }))
    .rejects.toMatchObject({ status: 400 });
  expect(resolve).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
});
