import { type NextRequest, NextResponse } from "next/server";
import type { DraftSelection } from "@/lib/draftSelection";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";

/** The route with which a player locks their own secret MVP or short. */
export function lockOwnRoute(kind: "MVP" | "short", lock: (selection: DraftSelection) => Promise<{ symbol: string }>) {
  return async function POST(req: NextRequest) {
    try {
      const playerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
      if (playerId === null) {
        return NextResponse.json({ error: `Log in to choose your ${kind}` }, { status: 401 });
      }
      const body = await req.json().catch(() => null) as { symbol?: unknown; playerId?: unknown } | null;
      if (typeof body?.symbol !== "string") {
        return NextResponse.json({ error: "symbol must be a string" }, { status: 400 });
      }
      // The cookie decides whose choice it is. The page says who made it, because the lock is final
      // and another tab may have logged someone else in since.
      if (body.playerId === undefined) {
        return NextResponse.json({ error: "This page is out of date. Reload it and choose again." }, { status: 409 });
      }
      if (body.playerId !== playerId) {
        return NextResponse.json({ error: "Someone else is logged in here now. Nothing was locked." }, { status: 409 });
      }
      return NextResponse.json(await lock({ playerId, symbol: body.symbol }));
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500;
      return NextResponse.json({ error: (e as Error).message }, { status });
    }
  };
}
