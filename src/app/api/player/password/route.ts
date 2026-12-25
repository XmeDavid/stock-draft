import { type NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { players } from "@db/schema";
import { getDb } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT } from "@/lib/passwordRules";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";
import { privateResponseHeaders } from "@/lib/privateResponse";

const MAX_WRONG = 10;
const WINDOW_MS = 15 * 60_000;

// Counted per signed-in player, never per address or username, so only someone already holding this
// player's login can use up the attempts. A new hash (an admin reset, say) starts a new count.
const wrongAttempts = new Map<number, { hash: string; count: number; since: number }>();

function reply(status: number, body: object) {
  return NextResponse.json(body, { status, headers: privateResponseHeaders });
}

export async function PUT(req: NextRequest) {
  const playerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
  if (playerId === null) return reply(401, { error: "Not signed in" });

  // A JSON parse error quotes the body, so its message must not reach the response.
  const { currentPassword, newPassword } = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
  if (typeof currentPassword !== "string" || typeof newPassword !== "string") {
    return reply(400, { error: "Current and new password are required" });
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) return reply(400, { error: PASSWORD_TOO_SHORT });

  const wrong = () => reply(403, { error: "Current password is wrong" });
  try {
    const db = getDb();
    const [player] = await db.select({ hash: players.passwordHash }).from(players).where(eq(players.id, playerId)).limit(1);
    if (!player) return wrong();

    // No await from here to the count, so parallel guesses cannot slip past the limit.
    const saved = wrongAttempts.get(playerId);
    const attempts = saved && saved.hash === player.hash && Date.now() - saved.since < WINDOW_MS
      ? saved : { hash: player.hash, count: 0, since: Date.now() };
    if (attempts.count >= MAX_WRONG) return reply(429, { error: "Too many attempts. Try again in 15 minutes." });
    if (!verifyPassword(currentPassword, player.hash)) {
      attempts.count++;
      wrongAttempts.set(playerId, attempts);
      return wrong();
    }
    if (newPassword === currentPassword) return reply(400, { error: "Choose a password you are not using now" });

    // Matching the old hash keeps a reset that landed in between from being overwritten.
    const changed = await db.update(players).set({ passwordHash: hashPassword(newPassword) })
      .where(and(eq(players.id, playerId), eq(players.passwordHash, player.hash))).returning({ id: players.id });
    if (!changed.length) return wrong();
    wrongAttempts.delete(playerId);
    return reply(200, { ok: true });
  } catch {
    // A database error lists its query parameters, including the hash.
    console.error("password change failed");
    return reply(500, { error: "Could not change the password. Try again." });
  }
}
