import { NextResponse, type NextRequest } from "next/server";
import { getSnapshotsWithPlayers } from "@/lib/data";
import { mvpRevealed, selectionVisibility } from "@/lib/mvpReveal";
import { buildPlayerProfile } from "@/lib/playerProfile";
import { privateResponseHeaders } from "@/lib/privateResponse";
import { getRace } from "@/lib/race";
import { loadPricedBook } from "@/lib/standingsPrices";

export const dynamic = "force-dynamic";

/** One player's return history for their opened leaderboard row, under the same reveal rule as /api/standings. */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("playerId") ?? "";
  if (!/^[1-9]\d{0,8}$/.test(raw)) {
    return NextResponse.json({ error: "playerId must be a positive whole number" }, { status: 400, headers: privateResponseHeaders });
  }
  const { race, players, actionLog, prices } = await loadPricedBook(await getRace());
  const player = players.find(({ id }) => id === Number(raw));
  if (!player) return NextResponse.json({ error: "Unknown player" }, { status: 404, headers: privateResponseHeaders });

  const book = players.flatMap(({ positions }) => positions);
  const canSee = selectionVisibility(req, mvpRevealed(race.status, players.map(({ id }) => id), book));
  const profileHistory = canSee(player.id)
    ? buildPlayerProfile({
        race, player, actionLog, prices,
        hasShorts: book.some(({ side }) => side === "short"),
        snapshots: (await getSnapshotsWithPlayers()).map(({ snapshot }) => snapshot),
      })
    : [];
  return NextResponse.json({ profileHistory }, { headers: privateResponseHeaders });
}
