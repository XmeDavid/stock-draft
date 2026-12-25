import { NextRequest } from "next/server";
import { hashSync } from "bcryptjs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Row = { id: number; username: string; name: string; password_hash: string };
type Match = (row: Row) => boolean;
const state = vi.hoisted(() => ({ rows: [] as unknown[], fail: false, beforeUpdate: null as null | (() => void) }));

// A players table small enough to read: conditions become predicates over the rows.
vi.mock("drizzle-orm", async (original) => ({
  ...await original<typeof import("drizzle-orm")>(),
  eq: (column: { name: keyof Row }, value: unknown): Match => (row) => row[column.name] === value,
  and: (...all: Match[]): Match => (row) => all.every((match) => match(row)),
}));
// The real cost of 12 takes seconds per hash on a busy machine. Nothing here depends on it.
vi.mock("bcryptjs", async (original) => {
  const real = await original<typeof import("bcryptjs")>();
  return { ...real, hashSync: (password: string) => real.hashSync(password, 4) };
});
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: (match: Match) => ({ limit: async () =>
      (state.rows as Row[]).filter(match).map((row) => ({ ...row, hash: row.password_hash, passwordHash: row.password_hash })) }) }) }),
    update: () => ({ set: ({ passwordHash }: { passwordHash: string }) => ({ where: (match: Match) => ({ returning: async () => {
      if (state.fail) throw new Error(`Failed query: update players params: ${passwordHash}`);
      state.beforeUpdate?.();
      const hit = (state.rows as Row[]).filter(match);
      for (const row of hit) row.password_hash = passwordHash;
      return hit.map(({ id }) => ({ id }));
    } }) }) }),
  }),
}));

import { POST as reset } from "@/app/api/admin/players/[id]/password/route";
import { POST as login } from "@/app/api/auth/login/route";
import { PUT as change } from "@/app/api/player/password/route";
import { temporaryPassword } from "@/lib/password";
import { signSession, signToken } from "@/lib/session";
import { config, proxy } from "@/proxy";

const SECRET = "test-secret";
const rows = () => state.rows as Row[];
const output: string[] = [];
let nextId = 1; // The guess count lives in the route module, so every test gets its own player.
let id = 0;

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  id = nextId++;
  state.rows = [{ id, username: "ana", name: "Ana", password_hash: hashSync("old-password", 4) },
    { id: id + 1000, username: "rui", name: "Rui", password_hash: hashSync("rui-password", 4) }];
  state.fail = false;
  state.beforeUpdate = null;
  output.length = 0;
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => { output.push(args.map(String).join(" ")); });
  }
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

const playerCookie = (playerId: number) => `race_player=${signToken({ playerId }, SECRET)}`;
const adminCookie = () => `race_admin=${signSession(SECRET)}`;
const changeAs = (cookie: string, body: unknown) => change(new NextRequest("http://localhost/api/player/password", {
  method: "PUT", headers: { cookie }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const resetAs = (cookie: string, playerId: string) => reset(
  new NextRequest(`http://localhost/api/admin/players/${playerId}/password`, { method: "POST", headers: { cookie } }),
  { params: Promise.resolve({ id: playerId }) });
const loginStatus = async (username: string, password: string) => (await login(new Request("http://localhost/api/auth/login", {
  method: "POST", headers: { "x-forwarded-for": `10.0.0.${id}` }, body: JSON.stringify({ username, password }) }))).status;

it("changes the password without touching the session, another player or the logs", async () => {
  const response = await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "new-password" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.json()).toEqual({ ok: true });
  expect(await loginStatus("ana", "old-password")).toBe(401);
  expect(await loginStatus("ana", "new-password")).toBe(200);
  expect(await loginStatus("rui", "rui-password")).toBe(200);
  expect(output).toEqual([]);
});

it("refuses a visitor, a forged cookie and an admin cookie without a player", async () => {
  const body = { currentPassword: "old-password", newPassword: "new-password" };
  for (const cookie of ["", `race_player=${signToken({ playerId: id }, "other")}`, adminCookie()]) {
    expect((await changeAs(cookie, body)).status).toBe(401);
  }
  expect(await loginStatus("ana", "old-password")).toBe(200);
});

it("answers a wrong password and a removed player alike", async () => {
  const body = { currentPassword: "not-it-at-all", newPassword: "new-password" };
  const [wrong, unknown] = [await changeAs(playerCookie(id), body), await changeAs(playerCookie(999_999), body)];
  expect([wrong.status, unknown.status]).toEqual([403, 403]);
  expect(await wrong.json()).toEqual(await unknown.json());
  expect(await loginStatus("ana", "old-password")).toBe(200);
});

it("refuses a short, unchanged or malformed new password, and never quotes the body back", async () => {
  const short = await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "12345" });
  expect([short.status, (await short.json()).error]).toEqual([400, "Password must be at least 6 characters"]);
  // bcrypt reads 72 bytes, so the end of a longer password would never be checked. An é takes two.
  const long = await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "é".repeat(37) });
  expect([long.status, (await long.json()).error]).toEqual([400, "Password is too long: at most 72 characters, fewer with accents or emoji"]);
  expect((await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "old-password" })).status).toBe(400);
  const broken = await changeAs(playerCookie(id), "hunter2-secret");
  expect(broken.status).toBe(400);
  expect(await broken.text()).not.toContain("hunter2");
  expect(await loginStatus("ana", "old-password")).toBe(200);
});

it("stops guessing after ten wrong tries, even in parallel, for that player only and not at login", async () => {
  const guess = () => changeAs(playerCookie(id), { currentPassword: "wrong-guess", newPassword: "new-password" });
  const right = () => changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "new-password" });
  const statuses = (await Promise.all(Array.from({ length: 14 }, guess))).map((response) => response.status);
  expect(statuses.filter((status) => status === 403)).toHaveLength(10);
  expect(statuses.filter((status) => status === 429)).toHaveLength(4);
  expect((await right()).status).toBe(429);
  expect(await loginStatus("ana", "old-password")).toBe(200);
  expect((await changeAs(playerCookie(id + 1000), { currentPassword: "rui-password", newPassword: "new-password" })).status).toBe(200);
  vi.useFakeTimers({ now: Date.now() + 15 * 60_000 + 1, toFake: ["Date"] });
  expect((await right()).status).toBe(200);
});

it("lets a locked-out player use the temporary password straight away", async () => {
  for (let i = 0; i < 10; i++) await changeAs(playerCookie(id), { currentPassword: "wrong-guess", newPassword: "new-password" });
  const { temporaryPassword: given } = await (await resetAs(adminCookie(), String(id))).json();
  expect((await changeAs(playerCookie(id), { currentPassword: given, newPassword: "new-password" })).status).toBe(200);
});

it("does not overwrite a reset that lands during a change", async () => {
  const fromAdmin = hashSync("from-the-admin", 4);
  state.beforeUpdate = () => { rows()[0].password_hash = fromAdmin; };
  expect((await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "new-password" })).status).toBe(403);
  expect(rows()[0].password_hash).toBe(fromAdmin);
});

it("resets to a temporary password that appears once, uncached, and is stored only as a hash", async () => {
  const response = await resetAs(adminCookie(), String(id));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const body = await response.json();
  expect(Object.keys(body)).toEqual(["temporaryPassword"]);
  expect(JSON.stringify(rows())).not.toContain(body.temporaryPassword);
  expect(output.join()).not.toContain(body.temporaryPassword);
  expect(await loginStatus("ana", "old-password")).toBe(401);
  expect(await loginStatus("ana", body.temporaryPassword)).toBe(200);
  expect(await loginStatus("rui", "rui-password")).toBe(200);
});

it("refuses a reset without the admin cookie, in the route and in the proxy", async () => {
  for (const cookie of ["", playerCookie(id)]) {
    expect((await resetAs(cookie, String(id))).status).toBe(401);
    const url = `http://localhost/api/admin/players/${id}/password`;
    expect((await proxy(new NextRequest(url, { method: "POST", headers: { cookie } }))).status).toBe(401);
  }
  expect(config.matcher).toContain("/api/admin/:path*");
  expect(await loginStatus("ana", "old-password")).toBe(200);
});

it("answers 404 for an unknown or malformed player id", async () => {
  for (const unknown of ["999999", "abc", "1e3", "-1", "99999999999999"]) {
    const response = await resetAs(adminCookie(), unknown);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Player was not found" });
  }
});

it("keeps the hash out of the response and the logs when the database fails", async () => {
  state.fail = true;
  for (const response of [await resetAs(adminCookie(), String(id)),
    await changeAs(playerCookie(id), { currentPassword: "old-password", newPassword: "new-password" })]) {
    expect(response.status).toBe(500);
    expect(await response.text() + output.join()).not.toMatch(/\$2[aby]\$|new-password|Failed query/);
  }
});

it("makes temporary passwords of 60 bits or more without look-alike characters", () => {
  const made = Array.from({ length: 2000 }, temporaryPassword);
  const alphabet = new Set(made.join(""));
  expect(new Set(made).size).toBe(made.length);
  expect(made.every((password) => password.length * Math.log2(alphabet.size) >= 60)).toBe(true);
  expect([...alphabet].join("")).not.toMatch(/[^a-z]|[ilouv]/);
});
