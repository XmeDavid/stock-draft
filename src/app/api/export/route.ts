import { getPlayersWithPositions, getSnapshotsWithPlayers } from "@/lib/data";
import { getRace } from "@/lib/race";
import { percentGain } from "@/lib/valuation";
import { buildWorkbook } from "@/lib/export";
import { mvpRevealed, publicSnapshot, selectionVisibility } from "@/lib/mvpReveal";
import type { NextRequest } from "next/server";
import { privateResponseHeaders } from "@/lib/privateResponse";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const race = await getRace();
  const [players, snapshotRows] = await Promise.all([
    getPlayersWithPositions(),
    getSnapshotsWithPlayers(),
  ]);
  const capital = Number(race.startingCapital);
  // Public download: same reveal rule as /api/draft and the standings.
  const canSee = selectionVisibility(req, mvpRevealed(race.status, players.map((player) => player.id), players.flatMap((player) => player.positions)));
  const visibleHistory = snapshotRows.map(({ snapshot, player }) => ({ player,
    snapshot: canSee(player.id) ? snapshot : publicSnapshot(snapshot) }));

  const latestByPlayer = new Map<number, number>();
  for (const { snapshot } of visibleHistory) latestByPlayer.set(snapshot.playerId, snapshot.totalValue);

  const buf = buildWorkbook({
    currency: race.currency,
    startingCapital: capital,
    players: players
      .map((p) => {
        const v = latestByPlayer.get(p.id) ?? capital;
        return { name: p.name, strategy: p.strategy, currentValue: v, gainPct: percentGain(v, capital) };
      })
      .sort((a, b) => b.currentValue - a.currentValue),
    history: visibleHistory.map(({ snapshot, player }) => ({
      date: snapshot.date.toISOString().slice(0, 10), playerName: player.name,
      totalValue: snapshot.totalValue, stale: snapshot.stale,
    })),
    positions: players.flatMap((p) => p.positions.filter((pos) => canSee(p.id) || pos.side !== "short").map((pos) => ({
      playerName: p.name, symbol: pos.asset.symbol, assetName: pos.asset.name,
      allocation: Number(pos.allocation), quantity: Number(pos.quantity ?? 0), startPrice: Number(pos.startPrice ?? 0),
      isMvp: canSee(p.id) && pos.isMvp, side: pos.side,
    }))),
  });

  return new Response(new Uint8Array(buf), {
    headers: {
      ...privateResponseHeaders,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="race-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
