import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { positions, races } from "@db/schema";
import { PLAYER_COOKIE } from "@/lib/playerSession";
import { signToken } from "@/lib/session";
import { chooseShort } from "@/lib/short";
import { POST as playerPost } from "@/app/api/draft/short/route";
import { POST as adminPost } from "@/app/api/admin/draft/short/route";

type Position = Pick<typeof positions.$inferSelect, "playerId" | "assetId" | "pickIndex" | "side" | "isMvp" | "allocation">;
const symbols = ["OWN", "RIVAL", "THIRD", "CASH", "UNPICKED"];
const book: Position[] = [];
let status: string;
let nextLock: Promise<void>;
vi.mock("@/lib/db", () => ({ getDb: () => ({ transaction: async (run: (tx: unknown) => Promise<unknown>) => {
  let unlock: (() => void) | undefined;
  const tx = {
    select: () => ({ from: (table: unknown) => table === races ? { where: () => ({ for: async (mode: string) => {
      expect(mode).toBe("update");
      const previous = nextLock;
      nextLock = new Promise<void>((resolve) => { unlock = resolve; });
      await previous;
      return [{ status, perPickAmount: 1000, draftOrder: [1, 2, 3] }];
    } }) } : { innerJoin: async () => book.map((position) => ({ position, symbol: symbols[position.assetId] })) } }),
    insert: (table: unknown) => ({ values: async (row: Position) => { expect(table).toBe(positions); book.push(row); } }),
  };
  try { return await run(tx); } finally { unlock?.(); }
} }) }));

beforeEach(() => {
  nextLock = Promise.resolve(); status = "drafted";
  process.env.SESSION_SECRET = "test-short-cookie";
  book.splice(0, book.length, ...[1, 2, 3, 2].map((playerId, index) => ({ playerId, assetId: index,
    allocation: 1000, pickIndex: index === 3 ? null : index, side: "long", isMvp: false })));
});

it.each(["OWN", "CASH", "UNPICKED", " ", "UNKNOWN"]) ("rejects ineligible symbol %s without locking", async (symbol) => {
  book.push({ playerId: 2, side: "short", pickIndex: null, assetId: 4, isMvp: false, allocation: 1000 });
  await expect(chooseShort({ playerId: 1, symbol })).rejects.toMatchObject({ status: 400 });
  expect(book.filter((row) => row.playerId === 1)).toHaveLength(1);
});

it.each(["registration", "drafting", "running", "finished"]) ("cannot choose while %s", async (phase) => {
  status = phase;
  await expect(chooseShort({ playerId: 1, symbol: "RIVAL" })).rejects.toMatchObject({ status: 409 });
});

it("allows multiple opponents to short one asset, with no other changes to their books", async () => {
  await chooseShort({ playerId: 1, symbol: "  rival " });
  await chooseShort({ playerId: 3, symbol: "RIVAL" });
  expect(book.slice(4)).toEqual([1, 3].map((playerId) => ({ assetId: 1, playerId, side: "short", allocation: 1000, isMvp: false, pickIndex: null })));
  await expect(chooseShort({ playerId: 99, symbol: "RIVAL" })).rejects.toMatchObject({ status: 400 });
});

it("commits exactly one of two concurrent choices on different assets", async () => {
  const results = await Promise.allSettled(["RIVAL", "THIRD"].map((symbol) => chooseShort({ playerId: 1, symbol })));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { status: 409, message: "Your short is already locked" } });
  expect(book.filter((row) => row.side === "short")).toHaveLength(1);
});

it("uses only the player cookie for self-service and allows the admin to select a participant", async () => {
  const request = (playerId: number, cookie = "") => new NextRequest("http://localhost/api/draft/short", {
    method: "POST", headers: { cookie }, body: JSON.stringify({ playerId, symbol: "RIVAL" }),
  });
  expect((await playerPost(request(3))).status).toBe(401);
  const cookie = `${PLAYER_COOKIE}=${signToken({ playerId: 1 }, "test-short-cookie")}`;
  // Chosen by player 3 in a tab where player 1 has logged in since: it is neither's short.
  expect((await playerPost(request(3, cookie))).status).toBe(409);
  expect(book).toHaveLength(4);
  expect((await playerPost(request(1, cookie))).status).toBe(200);
  expect((await adminPost(request(3))).status).toBe(200);
  expect(book.slice(4).map((row) => row.playerId)).toEqual([1, 3]);
});
