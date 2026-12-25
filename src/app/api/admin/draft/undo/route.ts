import { NextResponse } from "next/server";
import { undoLastPick } from "@/lib/draft";
import { ClockError } from "@/lib/draftClock";

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export async function POST(req: Request) {
  try {
    const { pickIndex, pickId } = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
    if (!isCount(pickIndex) || !isCount(pickId))
      return NextResponse.json({ error: "The pickIndex and pickId of the last pick are required" }, { status: 400 });
    return NextResponse.json(await undoLastPick(pickIndex, pickId));
  } catch (e) {
    if (e instanceof ClockError) return NextResponse.json({ error: e.message, code: e.code }, { status: 409 });
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
