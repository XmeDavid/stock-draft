import { type NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { players } from "@db/schema";
import { getDb } from "@/lib/db";
import { hashPassword, temporaryPassword } from "@/lib/password";
import { privateResponseHeaders } from "@/lib/privateResponse";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

function reply(status: number, body: object) {
  return NextResponse.json(body, { status, headers: privateResponseHeaders });
}

/** Gives a player a random temporary password, in any phase. This response is the only place it ever appears. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // The proxy guards this path too. This route hands out a login, so it does not rely on that alone.
  if (!verifySession(req.cookies.get(SESSION_COOKIE)?.value, process.env.SESSION_SECRET)) {
    return reply(401, { error: "Unauthorized" });
  }

  const { id } = await params;
  const playerId = /^\d{1,9}$/.test(id) ? Number(id) : null;
  if (playerId === null) return reply(404, { error: "Player was not found" });

  try {
    const password = temporaryPassword();
    const [player] = await getDb().update(players).set({ passwordHash: hashPassword(password) })
      .where(eq(players.id, playerId)).returning({ id: players.id });
    if (!player) return reply(404, { error: "Player was not found" });
    return reply(200, { temporaryPassword: password });
  } catch {
    // A database error lists its query parameters, including the hash.
    console.error("password reset failed");
    return reply(500, { error: "Could not reset the password. Try again." });
  }
}
