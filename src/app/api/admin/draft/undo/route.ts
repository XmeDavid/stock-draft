import { NextResponse } from "next/server";
import { undoLastPick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";

export async function POST(req: Request) {
  try {
    const { pickIndex } = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
    if (typeof pickIndex !== "number" || !Number.isSafeInteger(pickIndex) || pickIndex < 0)
      return NextResponse.json({ error: "The pickIndex of the last pick is required" }, { status: 400 });
    return NextResponse.json(await undoLastPick(pickIndex));
  } catch (e) {
    if (e instanceof ClockError) return NextResponse.json({ error: e.message, code: e.code }, { status: 409 });
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
