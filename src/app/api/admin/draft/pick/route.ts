import { NextResponse } from "next/server";
import { makePick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";

export async function POST(req: Request) {
  const receivedAt = Date.now();
  try {
    const { symbol, turnSeq } = (await req.json().catch(() => null) ?? {}) as { symbol?: unknown; turnSeq?: unknown };
    if (typeof symbol !== "string" || !symbol.trim())
      return NextResponse.json({ error: "symbol required" }, { status: 400 });
    if (typeof turnSeq !== "number" || !Number.isSafeInteger(turnSeq) || turnSeq < 1)
      return NextResponse.json({ error: "A positive integer turnSeq is required" }, { status: 400 });
    const result = await makePick({ actorPlayerId: "admin", symbol: symbol.trim(), turnSeq, receivedAt });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ClockError) return NextResponse.json({ error: e.message, code: e.code }, {
      status: e.code === "not_your_turn" ? 403 : 409,
    });
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
