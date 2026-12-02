import { type NextRequest, NextResponse } from "next/server";
import { makePick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";

export async function POST(req: NextRequest) {
  const receivedAt = Date.now();
  const playerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
  if (playerId === null) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  try {
    const { symbol, turnSeq } = (await req.json().catch(() => null) ?? {}) as { symbol?: unknown; turnSeq?: unknown };
    if (typeof symbol !== "string" || !symbol.trim())
      return NextResponse.json({ error: "symbol required" }, { status: 400 });
    if (typeof turnSeq !== "number" || !Number.isSafeInteger(turnSeq) || turnSeq < 1)
      return NextResponse.json({ error: "A positive integer turnSeq is required" }, { status: 400 });
    const result = await makePick({ actorPlayerId: playerId, symbol: symbol.trim(), turnSeq, receivedAt });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ClockError) return NextResponse.json({ error: e.message, code: e.code }, {
      status: e.code === "not_your_turn" ? 403 : 409,
    });
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
