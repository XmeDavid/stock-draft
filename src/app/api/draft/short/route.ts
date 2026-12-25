import { type NextRequest, NextResponse } from "next/server";
import { chooseShort } from "@/lib/short";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";

export async function POST(req: NextRequest) {
  try {
    const playerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
    if (playerId === null) {
      return NextResponse.json({ error: "Log in to choose your short" }, { status: 401 });
    }
    const body = await req.json().catch(() => null) as { symbol?: unknown; playerId?: unknown } | null;
    if (typeof body?.symbol !== "string") {
      return NextResponse.json({ error: "symbol must be a string" }, { status: 400 });
    }
    // The cookie decides whose short it is. The page says who chose it, because a short cannot be undone
    // and another tab may have logged someone else in since.
    if (body.playerId !== undefined && body.playerId !== playerId) {
      return NextResponse.json({ error: "Someone else is logged in here now. Nothing was locked." }, { status: 409 });
    }
    return NextResponse.json(await chooseShort({ playerId, symbol: body.symbol }));
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
