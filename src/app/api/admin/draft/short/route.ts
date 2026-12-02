import { NextResponse } from "next/server";
import { chooseShort } from "@/lib/short";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null) as { playerId?: unknown; symbol?: unknown } | null;
    const { playerId, symbol } = body ?? {};
    if (typeof playerId !== "number" || !Number.isSafeInteger(playerId) || playerId < 1 || typeof symbol !== "string") {
      return NextResponse.json({ error: "playerId and symbol are required" }, { status: 400 });
    }
    return NextResponse.json(await chooseShort({ playerId, symbol }));
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
