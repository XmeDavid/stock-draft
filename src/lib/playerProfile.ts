import {
  buildSnapshotRow,
  findBreakdownRow,
  historicalAssetIds,
  lastKnownPriceFor,
  mappingHint,
  type ActionLog,
  type SnapshotHistory,
  type SnapshotValuationRow,
} from "@/lib/corporateActions";
import type { getSnapshotsWithPlayers, PlayerWithPositions } from "@/lib/data";
import { mergerMappings } from "@/lib/mergerMap";
import { sourceKey, type PriceResult } from "@/lib/prices";
import { profileSeriesKey, withReturnBaseline, type ProfileHistoryPoint } from "@/lib/profileHistory";
import { percentGain, positionGainPct } from "@/lib/valuation";

/**
 * One player's percentage return over time, in total and per holding: a zero
 * "Start" row, one row per daily snapshot, and a "Live" row while the race runs.
 * The Live row uses the same valuation rules as /api/standings.
 */
export function buildPlayerProfile({ race, player, hasShorts, actionLog, prices, snapshots }: {
  race: { status: string; startingCapital: number };
  player: PlayerWithPositions;
  /** Whether anyone in the race holds a short; long-only books from 2026 match rows by asset alone. */
  hasShorts: boolean;
  actionLog: ActionLog | null;
  prices: Map<string, PriceResult>;
  snapshots: Awaited<ReturnType<typeof getSnapshotsWithPlayers>>[number]["snapshot"][];
}): ProfileHistoryPoint[] {
  const capital = Number(race.startingCapital);
  const totalReturn = (value: number) => capital > 0 ? percentGain(value, capital) : 0;
  const own = snapshots.filter((snapshot) => snapshot.playerId === player.id);
  const holdings = player.positions.map((position) => ({
    position,
    key: profileSeriesKey({ symbol: position.asset.symbol, side: position.side }),
    assetIds: historicalAssetIds(position.assetId, actionLog?.lineageByPosition[String(position.id)]),
    allocation: Number(position.allocation),
  }));

  const daily = own.map((snapshot) => {
    const row: ProfileHistoryPoint = {
      date: snapshot.date.toISOString().slice(0, 10),
      Total: totalReturn(Number(snapshot.totalValue)),
    };
    const breakdown = (snapshot.breakdown ?? []) as unknown as SnapshotValuationRow[];
    for (const { position, key, assetIds, allocation } of holdings) {
      const point = findBreakdownRow(breakdown, assetIds, hasShorts ? position.id : undefined, position.side);
      const base = position.side === "short" ? point?.allocation ?? allocation : allocation;
      row[key] = point ? positionGainPct(point.value, base, position.side) : 0;
    }
    return row;
  });
  const history = withReturnBaseline(daily, ["Total", ...holdings.map(({ key }) => key)]);
  if (race.status !== "running") return history;

  const marks: SnapshotHistory[] = own.map((snapshot) => ({
    playerId: snapshot.playerId,
    capturedAt: snapshot.capturedAt,
    breakdown: (snapshot.breakdown ?? []) as SnapshotHistory["breakdown"],
  }));
  const rows = holdings.map(({ position, assetIds, allocation }) => {
    const quantity = Number(position.quantity ?? 0);
    return buildSnapshotRow({
      assetId: position.assetId,
      symbol: position.asset.symbol,
      quantity,
      allocation,
      side: position.side,
      isMvp: position.isMvp,
      startPrice: Number(position.startPrice ?? 0),
      priceSource: position.asset.priceSource,
      type: position.asset.type,
      live: prices.get(sourceKey(position.asset)),
      lastSnapshotPrice: lastKnownPriceFor(marks, {
        playerId: player.id,
        positionId: position.id,
        side: position.side,
        assetIds,
        quantity,
        effectiveAt: actionLog?.effectiveAtByPosition[String(position.id)],
      }),
      corporateActionSignal: mappingHint(position.asset.symbol, mergerMappings) !== null,
    });
  });
  const live: ProfileHistoryPoint = { date: "Live", Total: totalReturn(rows.reduce((sum, { value }) => sum + value, 0)) };
  rows.forEach(({ value, allocation, side }, index) => {
    live[holdings[index].key] = positionGainPct(value, allocation, side);
  });
  return [...history, live];
}
