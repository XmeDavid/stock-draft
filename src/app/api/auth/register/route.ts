import { NextResponse } from "next/server";
import { players } from "@db/schema";
import { getDb } from "@/lib/db";
import { assertPhase, lockRegistration } from "@/lib/race";
import { hashPassword } from "@/lib/password";
import { passwordProblem } from "@/lib/passwordRules";
import { signToken } from "@/lib/session";
import { PLAYER_COOKIE } from "@/lib/playerSession";
import { nextPlayerColor } from "@/lib/palette";

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;

export async function POST(req: Request) {
  try {
    const race = await assertPhase("registration");
    const { inviteCode, username, password, name } = await req.json() as {
      inviteCode?: unknown;
      username?: unknown;
      password?: unknown;
      name?: unknown;
    };

    if (!race.inviteCode || inviteCode !== race.inviteCode) {
      return NextResponse.json({ error: "Invalid invite code" }, { status: 403 });
    }

    const user = typeof username === "string" ? username.trim() : "";
    if (!USERNAME_RE.test(user)) {
      return NextResponse.json(
        { error: "Username must be 3-20 characters (letters, digits, _ . -)" },
        { status: 400 }
      );
    }
    const problem = passwordProblem(typeof password === "string" ? password : "");
    if (typeof password !== "string" || problem) {
      return NextResponse.json({ error: problem }, { status: 400 });
    }

    const displayName = typeof name === "string" && name.trim() ? name.trim() : user;
    const passwordHash = hashPassword(password);
    const [player] = await getDb().transaction(async tx => {
      const locked = await lockRegistration(tx);
      if (!locked.inviteCode || inviteCode !== locked.inviteCode) throw Object.assign(new Error("Invalid invite code"), { status: 403 });
      const taken = await tx.select({ color: players.color }).from(players);
      return tx.insert(players).values({ name: displayName, username: user, passwordHash,
        color: nextPlayerColor(taken.map((row) => row.color)) }).returning();
    });
    if (!player) throw new Error("Player could not be created");

    const res = NextResponse.json(
      { id: player.id, username: player.username, name: player.name },
      { status: 201 }
    );
    res.cookies.set(PLAYER_COOKIE, signToken({ playerId: player.id }, process.env.SESSION_SECRET ?? ""), {
      httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (e) {
    const databaseCode = (e as { cause?: { code?: string } }).cause?.code;
    if (databaseCode === "23505") {
      return NextResponse.json({ error: "Username already taken" }, { status: 409 });
    }
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
