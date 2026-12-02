import { afterEach, describe, it, expect, vi } from "vitest";
import { createHmac } from "crypto";
import { SESSION_COOKIE, signSession, verifySession, signToken, verifyToken } from "@/lib/session";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";
import { isAdminRequest, selectionVisibility } from "@/lib/mvpReveal";

vi.mock("crypto", { spy: true });
afterEach(() => vi.unstubAllEnvs());

describe("session tokens", () => {
  it.each(["", undefined])("denies admin and owner visibility without a configured secret (%s)", (missing) => {
    const admin = signSession("configured-test-key");
    const player = signToken({ playerId: 7 }, "configured-test-key");
    const cookies = new Map([[SESSION_COOKIE, { value: admin }], [PLAYER_COOKIE, { value: player }]]);
    vi.stubEnv("SESSION_SECRET", missing);
    vi.mocked(createHmac).mockClear();
    expect(isAdminRequest({ cookies })).toBe(false);
    expect(playerIdFromCookie(player)).toBeNull();
    expect(selectionVisibility({ cookies }, false)(7)).toBe(false);
    expect(createHmac).not.toHaveBeenCalled();
  });
  it("round-trips a valid token", () => {
    const t = signSession("secret1");
    expect(verifySession(t, "secret1")).toBe(true);
  });
  it("rejects wrong secret", () => {
    const t = signSession("secret1");
    expect(verifySession(t, "other")).toBe(false);
  });
  it("rejects tampered/garbage/undefined", () => {
    expect(verifySession("garbage", "s")).toBe(false);
    expect(verifySession(undefined, "s")).toBe(false);
    const t = signSession("s");
    expect(verifySession(t + "x", "s")).toBe(false);
  });
});

describe("generic tokens", () => {
  it("round-trips a payload", () => {
    const t = signToken({ playerId: 7 }, "s");
    expect(verifyToken<{ playerId: number }>(t, "s")).toEqual({ playerId: 7 });
  });
  it("rejects wrong secret", () => {
    const t = signToken({ playerId: 7 }, "s");
    expect(verifyToken(t, "other")).toBeNull();
  });
  it("rejects tampered/garbage/undefined", () => {
    const t = signToken({ playerId: 7 }, "s");
    expect(verifyToken(t + "x", "s")).toBeNull();
    expect(verifyToken("garbage", "s")).toBeNull();
    expect(verifyToken(undefined, "s")).toBeNull();
  });
  it("rejects a payload swapped under a valid-looking token", () => {
    const forged = Buffer.from(JSON.stringify({ playerId: 99 })).toString("base64url");
    const t = signToken({ playerId: 7 }, "s");
    expect(verifyToken(`${forged}.${t.split(".")[1]}`, "s")).toBeNull();
  });
});
