import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST as playerPost } from "@/app/api/draft/mvp/route";
import { POST as adminPost } from "@/app/api/admin/draft/mvp/route";
import { PLAYER_COOKIE } from "@/lib/playerSession";
import { signToken } from "@/lib/session";
import { chooseMvp } from "@/lib/mvp";

vi.mock("@/lib/mvp", () => ({ chooseMvp: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.mocked(chooseMvp).mockReset(); });

it.each(["null", "{", ""])('rejects invalid player and admin MVP request body %j with 400', async (body) => {
  vi.stubEnv("SESSION_SECRET", "test-key");
  const cookie = `${PLAYER_COOKIE}=${signToken({ playerId: 7 }, "test-key")}`;
  for (const [path, handler] of [["/api/draft/mvp", playerPost], ["/api/admin/draft/mvp", adminPost]] as const) {
    const result = await handler(new NextRequest(`http://localhost${path}`, { method: "POST", headers: { cookie }, body }));
    expect(result.status).toBe(400);
  }
  expect(chooseMvp).not.toHaveBeenCalled();
});

it("locks an MVP only for the player who chose it, also after another login in the same browser", async () => {
  vi.stubEnv("SESSION_SECRET", "test-key");
  vi.mocked(chooseMvp).mockResolvedValue({ symbol: "AAA" });
  const choose = (body: object) => playerPost(new NextRequest("http://localhost/api/draft/mvp", {
    method: "POST", headers: { cookie: `${PLAYER_COOKIE}=${signToken({ playerId: 7 }, "test-key")}` }, body: JSON.stringify(body),
  }));
  expect((await choose({ symbol: "AAA", playerId: 3 })).status).toBe(409);
  // A page opened before this check does not say who chose.
  const old = await choose({ symbol: "AAA" });
  expect([old.status, (await old.json()).error]).toEqual([409, "This page is out of date. Reload it and choose again."]);
  expect(chooseMvp).not.toHaveBeenCalled();
  expect((await choose({ symbol: "AAA", playerId: 7 })).status).toBe(200);
  expect(chooseMvp).toHaveBeenCalledWith({ playerId: 7, symbol: "AAA" });
});
