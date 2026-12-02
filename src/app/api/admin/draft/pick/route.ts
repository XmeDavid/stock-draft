import { NextResponse } from "next/server";
import { makePick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";

export async function POST(req: Request) {
  const receivedAt = Date.now();
  try {
    const { symbol, turnSeq, playerId } = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
    if (typeof symbol !== "string" || !symbol.trim())
      return NextResponse.json({ error: "symbol required" }, { status: 400 });
    if (typeof turnSeq !== "number" || !Number.isSafeInteger(turnSeq) || turnSeq < 1)
      return NextResponse.json({ error: "A positive integer turnSeq is required" }, { status: 400 });
    if (typeof playerId !== "number" || !Number.isSafeInteger(playerId) || playerId < 1)
      return NextResponse.json({ error: "A positive integer playerId is required" }, { status: 400 });
    const result = await makePick({ actorPlayerId: playerId, symbol: symbol.trim(), turnSeq, receivedAt });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ClockError) return NextResponse.json({ error: e.message, code: e.code }, { status: 409 });
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
