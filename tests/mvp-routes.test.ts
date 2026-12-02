import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST as playerPost } from "@/app/api/draft/mvp/route";
import { POST as adminPost } from "@/app/api/admin/draft/mvp/route";
import { PLAYER_COOKIE } from "@/lib/playerSession";
import { signToken } from "@/lib/session";
import { chooseMvp } from "@/lib/mvp";

vi.mock("@/lib/mvp", () => ({ chooseMvp: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());

it.each(["null", "{", ""])('rejects invalid player and admin MVP request body %j with 400', async (body) => {
  vi.stubEnv("SESSION_SECRET", "test-key");
  const cookie = `${PLAYER_COOKIE}=${signToken({ playerId: 7 }, "test-key")}`;
  for (const [path, handler] of [["/api/draft/mvp", playerPost], ["/api/admin/draft/mvp", adminPost]] as const) {
    const result = await handler(new NextRequest(`http://localhost${path}`, { method: "POST", headers: { cookie }, body }));
    expect(result.status).toBe(400);
  }
  expect(chooseMvp).not.toHaveBeenCalled();
});
