import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST as adminPick } from "@/app/api/admin/draft/pick/route";
import { POST as playerPick } from "@/app/api/draft/pick/route";
import { makePick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";

vi.mock("@/lib/draft", () => ({ makePick: vi.fn() }));
vi.mock("@/lib/playerSession", () => ({ PLAYER_COOKIE: "test-player", playerIdFromCookie: () => 7 }));
const request = (body: object) => new NextRequest("http://localhost/api/draft/pick", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.mocked(makePick).mockReset(); });

it("requires both the displayed player and turn on admin picks", async () => {
  for (const body of [{ symbol: "ABC", turnSeq: 3 }, { symbol: "ABC", playerId: 2 }]) {
    expect((await adminPick(request(body))).status).toBe(400);
  }
  expect(makePick).not.toHaveBeenCalled();
  vi.mocked(makePick).mockRejectedValue(new ClockError("not_your_turn"));
  expect((await adminPick(request({ symbol: "ABC", playerId: 2, turnSeq: 3 }))).status).toBe(409);
  expect(makePick).toHaveBeenCalledWith({ symbol: "ABC", actorPlayerId: 2, turnSeq: 3, receivedAt: expect.any(Number) });
});

it("uses the signed-in player and the submitted turn for player picks", async () => {
  vi.mocked(makePick).mockResolvedValue({ symbol: "ABC", playerId: 7, pickIndex: 2, done: false });
  expect((await playerPick(request({ symbol: "ABC", playerId: 2, turnSeq: 3 }))).status).toBe(200);
  expect(makePick).toHaveBeenCalledWith({ symbol: "ABC", actorPlayerId: 7, turnSeq: 3, receivedAt: expect.any(Number) });
});
