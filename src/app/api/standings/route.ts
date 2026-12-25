import { NextResponse, type NextRequest } from "next/server";
import { privateResponseHeaders } from "@/lib/privateResponse";
import { lockedRosterIds, mvpRevealed, selectionVisibility } from "@/lib/mvpReveal";
import { shortTargets } from "@/lib/shortTargets";
import { getSnapshotsWithPlayers } from "@/lib/data";
import { getRace } from "@/lib/race";
import { advanceRaceClock, daysRemaining, snapshotHours } from "@/lib/raceClock";
import { sourceKey, type PriceAsset } from "@/lib/prices";
import { percentGain } from "@/lib/valuation";
import { logoUrlForSymbol } from "@/lib/logos";
import { dayStartPrice, endedSession, lastSessionDay, playerToday, tradingDay, type QuoteSession } from "@/lib/todayChange";
import {
  findBreakdownRow,
  historicalAssetIds,
  lastKnownPriceFor,
  mappingHint,
  resolvePositionQuote,
  unpricedHint,
  valuePosition,
  type PriceBasis,
  type SnapshotHistory,
} from "@/lib/corporateActions";
import { mergerMappings } from "@/lib/mergerMap";
import { loadPricedBook } from "@/lib/standingsPrices";
import { joinNames, placesFor } from "@/lib/places";
import { withPortfolioBaseline } from "@/lib/profileHistory";
import {
  buildWeeklyMatchups,
  matchupThrough,
  daysLed,
  personalityFor,
  ranksForValues,
  withLiveValues,
  type SnapshotPoint,
} from "@/lib/gamification";

export const dynamic = "force-dynamic";

type BreakdownRow = {
  positionId?: number;
  assetId: number;
  price: number;
  value: number;
  quantity?: number;
  allocation?: number;
  isMvp?: boolean;
  side?: string;
  pricingStatus?: "live" | "unpriced";
  possibleCorporateAction?: boolean;
};

type Award = { title: string; player: string; detail: string };

function formatPct(value: number): string {
  const clean = Math.abs(value) < 0.005 ? 0 : value;
  return `${clean >= 0 ? "+" : ""}${clean.toFixed(2)}%`;
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

export async function GET(req: NextRequest) {
  await advanceRaceClock();
  const opened = await getRace();
  const query = new URL(req.url).searchParams;
  const [priced, loadedSnapshots] = await Promise.all([
    loadPricedBook(opened, query.get("refresh") === "1" ? "fresh" : query.get("wait") === "1" ? "settled" : "saved"),
    getSnapshotsWithPlayers(),
  ]);
  const { race, players, actionLog, prices, pricesAsOf } = priced;
  // It waited for quotes: a daily snapshot, or the final one, may have landed meanwhile.
  const snapshotRows = race === opened ? loadedSnapshots : await getSnapshotsWithPlayers();

  // Same reveal rule as /api/draft. Until then the public response carries no
  // MVP flag and no leveraged value from which the pick could be inferred.
  const book = players.flatMap((player) => player.positions);
  const hasShorts = book.some(position => position.side === "short");
  const canSee = selectionVisibility(req, mvpRevealed(race.status, players.map((player) => player.id), book));
  const showLeagueHistory = players.length > 0 && players.every((player) => canSee(player.id));
  const snapshots = snapshotRows.map(({ snapshot }) => snapshot).filter((snapshot) => canSee(snapshot.playerId));
  const snapshotHistory: SnapshotHistory[] = snapshots.map((snapshot) => ({
    playerId: snapshot.playerId,
    capturedAt: snapshot.capturedAt,
    breakdown: (snapshot.breakdown ?? []) as SnapshotHistory["breakdown"],
  }));
  const openings = new Map<number, unknown>();
  if (hasShorts) for (const snapshot of snapshots) {
    if (!openings.has(snapshot.playerId)) openings.set(snapshot.playerId, snapshot.breakdown);
  }
  const targets = shortTargets(book, actionLog?.lineageByPosition, openings);
  const playerNames = new Map(players.map((player) => [player.id, player.name]));

  const latestSnapshotByPlayer = new Map<number, (typeof snapshots)[number]>();
  for (const snapshot of snapshots) latestSnapshotByPlayer.set(snapshot.playerId, snapshot);
  const capital = Number(race.startingCapital);

  const now = new Date();
  // Saved quotes can be from last evening: their day is not the day of this request.
  const quotedAt = pricesAsOf ?? now;
  const unsortedRows = players.map((player) => {
    const showMvp = canSee(player.id);
    const latestSnapshot = latestSnapshotByPlayer.get(player.id);
    let stale = race.status === "finished" && Boolean(latestSnapshot?.stale);
    const finalBreakdown = (latestSnapshot?.breakdown ?? []) as unknown as BreakdownRow[];
    const orderedPositions = player.positions.filter((position) => showMvp || position.side !== "short").sort(
      (a, b) => (a.pickIndex ?? Number.MAX_SAFE_INTEGER) - (b.pickIndex ?? Number.MAX_SAFE_INTEGER)
    );
    // Scores at both ends of the day, for `todayChange`. The start is null when a holding's is unknown.
    const dayStart: (number | null)[] = [];
    const dayEnd: number[] = [];
    const sessions: ({ type: string } & QuoteSession)[] = [];
    const positions = orderedPositions.map((position) => {
        const key = String(position.id);
        const assetIds = historicalAssetIds(position.assetId, actionLog?.lineageByPosition[key]);
        const live = prices.get(sourceKey(position.asset as PriceAsset));
        const final = findBreakdownRow(finalBreakdown, assetIds, hasShorts ? position.id : undefined, position.side);
        const startPrice = Number(position.startPrice ?? 0);
        let currentPrice = startPrice;
        let pricingStatus: "live" | "unpriced" = "live";
        let possibleCorporateAction = false;
        let priceBasis: PriceBasis = "start";
        let previousClose: number | undefined;
        let sessionClose: number | undefined;
        let hint: string | null = null;
        let lastSession: string | null = null;
        if (race.status === "running") {
          const quote = resolvePositionQuote({
            live,
            lastSnapshotPrice: lastKnownPriceFor(snapshotHistory, {
              playerId: player.id,
              positionId: position.id,
              side: position.side,
              assetIds,
              quantity: Number(position.quantity ?? 0),
              effectiveAt: actionLog?.effectiveAtByPosition[key],
            }),
            startPrice,
            priceSource: position.asset.priceSource,
            corporateActionSignal: mappingHint(position.asset.symbol, mergerMappings) !== null,
          });
          currentPrice = quote.price;
          pricingStatus = quote.pricingStatus;
          possibleCorporateAction = quote.possibleCorporateAction;
          priceBasis = quote.priceBasis;
          const session: QuoteSession = live && "price" in live ? live : {};
          sessions.push({ type: position.asset.type, marketTime: session.marketTime, gmtOffset: session.gmtOffset });
          previousClose = dayStartPrice({
            quote, session, startPrice, startedAt: race.startedAt, now: quotedAt,
            splits: actionLog?.appliedSplitsByPosition[key],
          });
          if (priceBasis === "live") {
            lastSession = endedSession(session, quotedAt, now);
            sessionClose = live && "price" in live ? live.sessionClose : undefined;
          }
          if (pricingStatus === "unpriced") {
            stale = true;
            // Successful quotes always match the ticker; a redirect arrives as a failure carrying the other symbol.
            const quotedSymbol = live && "error" in live ? live.quotedSymbol : undefined;
            hint = unpricedHint(position.asset.symbol, mergerMappings, quotedSymbol, possibleCorporateAction);
          }
        } else if (race.status === "finished" && final) {
          currentPrice = final.price;
          possibleCorporateAction = Boolean(final.possibleCorporateAction);
          pricingStatus = final.pricingStatus ?? (possibleCorporateAction ? "unpriced" : "live");
          priceBasis = pricingStatus === "unpriced" ? "last-snapshot" : "live";
          if (pricingStatus === "unpriced") {
            stale = true;
            hint = unpricedHint(position.asset.symbol, mergerMappings, undefined, possibleCorporateAction);
          }
        }

        const quantity = Number(position.quantity ?? 0);
        const allocation = Number(position.allocation);
        const isMvp = showMvp && position.isMvp;
        const holding = { quantity, allocation, isMvp, startPrice, type: position.asset.type, side: position.side };
        const scored = { price: currentPrice, previousClose, pricingStatus, possibleCorporateAction, priceBasis };
        const valued = valuePosition(holding, scored);
        const day = valuePosition(holding, { ...scored, price: sessionClose ?? currentPrice });
        dayStart.push(previousClose === undefined ? null : valuePosition(holding, { ...scored, price: previousClose }).value);
        dayEnd.push(day.value);
        return {
          positionId: position.id,
          assetId: position.assetId,
          ...(hasShorts ? {
            side: position.side ?? "long",
            pickIndex: position.pickIndex,
            shortedBy: targets.filter(({ short, target }) => target?.id === position.id && canSee(short.playerId))
              .map(({ short }) => playerNames.get(short.playerId)!),
          } : {}),
          symbol: position.asset.symbol,
          name: position.asset.name,
          type: position.asset.type,
          logoUrl: logoUrlForSymbol(position.asset.symbol),
          quantity,
          allocation,
          startPrice,
          currentPrice,
          value: valued.value,
          todayGainPct: day.todayGainPct,
          ...(showMvp && lastSession ? { lastSession } : {}),
          marketGainPct: valued.marketGainPct,
          gainPct: valued.gainPct,
          ...(showMvp ? { isMvp } : {}),
          pricingStatus,
          possibleCorporateAction,
          priceBasis,
          hint,
        };
    });
    const currentValue = positions.reduce((sum, position) => sum + position.value, 0);
    return {
      id: player.id,
      name: player.name,
      strategy: player.strategy,
      color: player.color,
      currentValue,
      gainPct: capital > 0 ? percentGain(currentValue, capital) : 0,
      // A change that carries the doubled MVP or the short would give them away before the reveal.
      ...(race.status === "running" && showMvp
        ? { ...playerToday(dayEnd.map((value, index) => ({ value, dayStartValue: dayStart[index], day: tradingDay(sessions[index]) }))), lastSession: lastSessionDay(sessions, now, quotedAt) }
        : { todayChange: null, todayPct: null, lastSession: null }),
      ...(showMvp ? { stale } : {}),
      positions,
    };
  });

  const playerRows = unsortedRows.sort((a, b) => b.currentValue - a.currentValue);
  const liveValues = playerRows.map((player) => ({ playerId: player.id, value: player.currentValue }));
  const currentRanks = ranksForValues(liveValues);
  const points: SnapshotPoint[] = snapshots.map((snapshot) => ({
    playerId: snapshot.playerId,
    date: snapshot.date,
    totalValue: Number(snapshot.totalValue),
  }));
  const leaderDays = daysLed(points);

  const today = new Date().toISOString().slice(0, 10);
  const historicalDates = [...new Set(snapshots.map((snapshot) => snapshot.date.toISOString().slice(0, 10)))];
  const finalSnapshotDate = historicalDates.at(-1);
  const priorDate = race.status === "finished" && finalSnapshotDate
    ? historicalDates.filter((date) => date < finalSnapshotDate).at(-1)
    : historicalDates.filter((date) => date < today).at(-1) ?? finalSnapshotDate;
  const priorRanks = priorDate
    ? ranksForValues(snapshots
        .filter((snapshot) => snapshot.date.toISOString().slice(0, 10) === priorDate)
        .map((snapshot) => ({ playerId: snapshot.playerId, value: Number(snapshot.totalValue) })))
    : new Map<number, number>();

  const enrichedPlayers = playerRows.map((player) => {
    const rank = currentRanks.get(player.id)!;
    const priorRank = priorRanks.get(player.id) ?? rank;
    const rankMovement = priorRank - rank;
    const draftedPicks = player.positions.filter((position) => hasShorts
      ? position.side !== "short" && position.pickIndex !== null : position.type !== "cash");
    const achievementPicks = hasShorts ? draftedPicks : player.positions;
    const sortedPicks = [...draftedPicks].sort((a, b) => b.gainPct - a.gainPct);
    const achievements: string[] = [];
    if (rank === 1) achievements.push("Current Leader");
    if (player.gainPct >= 10) achievements.push("10% Club");
    if (achievementPicks.length > 0 && achievementPicks.every((position) => position.gainPct >= 0)) achievements.push("Green Screen");
    if (achievementPicks.some((position) => position.marketGainPct >= 100)) achievements.push("Moonshot");
    if ((leaderDays.get(player.id) ?? 0) >= 10) achievements.push("Front Runner");
    if (rankMovement >= 2) achievements.push("Big Climber");
    if (player.positions.some((position) => position.isMvp && position.gainPct >= 25)) achievements.push("Captain's Call");
    return {
      ...player,
      rank,
      rankMovement,
      daysLed: leaderDays.get(player.id) ?? 0,
      personality: personalityFor(draftedPicks.map((position) => position.type)),
      achievements,
      bestPick: sortedPicks[0] ?? null,
      worstPick: sortedPicks.at(-1) ?? null,
    };
  });

  const through = matchupThrough(race.finishedAt, race.endAt);
  const weeklyMatchups = race.startedAt
    ? buildWeeklyMatchups(
        enrichedPlayers.map(({ id, name }) => ({ id, name })),
        race.status === "running" && hasShorts ? withLiveValues(points, liveValues, race.startedAt, {
          savedAt: snapshots.at(-1)?.capturedAt, finalHour: snapshotHours().at(-1)!,
        }) : points,
        race.startedAt,
        through, hasShorts, capital
      )
    : [];
  const matchupTable = enrichedPlayers.map((player) => {
    let wins = 0;
    let draws = 0;
    let losses = 0;
    for (const matchup of weeklyMatchups.filter((row) =>
      row.complete && (row.playerA.id === player.id || row.playerB.id === player.id)
    )) {
      if (matchup.returnA === null || matchup.returnB === null) continue;
      if (matchup.winnerId === player.id) wins++;
      else if (matchup.winnerId === null) draws++;
      else losses++;
    }
    return { playerId: player.id, name: player.name, wins, draws, losses, points: wins * 3 + draws };
  }).sort((a, b) => b.points - a.points || b.wins - a.wins);

  const awards: Award[] = [];
  if (race.status === "finished" && enrichedPlayers.length > 0) {
    // Level results share an award; nobody is put first by their place in a list.
    const names = (rows: { id: number; name: string }[]) =>
      joinNames([...new Map(rows.map((player) => [player.id, player.name])).values()]);
    const champions = placesFor(enrichedPlayers, (player) => player.currentValue)[0].rows;
    awards.push({ title: "Portfolio Champion", player: names(champions), detail: formatPct(champions[0].gainPct) });
    const everyPosition = enrichedPlayers.flatMap((player) => player.positions.map((position) => ({ player, position })));
    const everyPick = everyPosition.filter(({ position }) => !hasShorts || (position.side !== "short" && position.pickIndex !== null));
    const awardFor = (title: string, rows: typeof everyPosition, note = "") => {
      const symbols = [...new Set(rows.map(({ position }) => position.symbol.split("~")[0]))].join(", ");
      awards.push({ title, player: names(rows.map(({ player }) => player)), detail: `${note}${symbols} · ${formatPct(rows[0].position.gainPct)}` });
    };
    const best = placesFor(everyPick, ({ position }) => position.gainPct)[0];
    const worst = placesFor(everyPick, ({ position }) => -position.gainPct)[0];
    if (best) awardFor("Best Pick", best.rows);
    if (worst) awardFor("Wooden Spoon", worst.rows);
    const bestShort = placesFor(everyPosition.filter(({ position }) => position.side === "short"), ({ position }) => position.gainPct)[0];
    if (bestShort) awardFor("Best Short", bestShort.rows, bestShort.rows[0].position.gainPct <= -0.005 ? "Lost the least: " : "");

    const returnsByPlayer = new Map<number, number[]>();
    for (const player of enrichedPlayers) {
      const values = snapshots.filter((snapshot) => snapshot.playerId === player.id).map((snapshot) => Number(snapshot.totalValue));
      const returns = values.slice(1).flatMap((value, index) => !hasShorts || values[index] > 0 ? [percentGain(value, values[index])] : []);
      returnsByPlayer.set(player.id, returns);
    }
    const steadiest = placesFor(
      enrichedPlayers.filter((player) => (returnsByPlayer.get(player.id)?.length ?? 0) > 0),
      (player) => -standardDeviation(returnsByPlayer.get(player.id) ?? []), 1e-9,
    )[0];
    if (steadiest) awards.push({ title: "Steadiest Hands", player: names(steadiest.rows), detail: "Lowest day-to-day volatility" });

    const matchupWinners = placesFor(
      matchupTable.filter((row) => row.wins + row.draws + row.losses > 0), (row) => row.points * 1000 + row.wins,
    )[0];
    if (matchupWinners) awards.push({
      title: "Head-to-Head Champion",
      player: joinNames(matchupWinners.rows.map((row) => row.name)),
      detail: `${matchupWinners.rows[0].points} points`,
    });
  }

  // History series are keyed by player id: display names are not unique.
  const byDate = new Map<string, Record<string, number | string>>();
  for (const snapshot of snapshots) {
    const date = snapshot.date.toISOString().slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, { date });
    byDate.get(date)![String(snapshot.playerId)] = Number(snapshot.totalValue);
  }
  if (race.status === "running") {
    const live: Record<string, number | string> = { date: "Live" };
    for (const player of enrichedPlayers) live[String(player.id)] = player.currentValue;
    byDate.set("Live", live);
  }


  return NextResponse.json({
    ...(hasShorts ? { shortLockedCount: lockedRosterIds(players, targets.map(({ short }) => short.playerId)).length } : {}),
    race: {
      name: race.name,
      currency: race.currency,
      startingCapital: capital,
      status: race.status,
      startedAt: race.startedAt?.toISOString() ?? null,
      endAt: race.endAt?.toISOString() ?? null,
      finishedAt: race.finishedAt?.toISOString() ?? null,
      daysRemaining: daysRemaining(race.endAt),
      pricesAsOf: pricesAsOf?.toISOString() ?? race.finishedAt?.toISOString() ?? null,
      priceRefreshSeconds: 300,
      // Newer quotes are on their way; `?wait=1` answers once they are in.
      ...(priced.refreshing ? { pricesRefreshing: true } : {}),
    },
    players: enrichedPlayers,
    history: showLeagueHistory ? withPortfolioBaseline(
      [...byDate.values()],
      enrichedPlayers.map((player) => String(player.id)),
      capital
    ) : [],
    weekly: {
      matchups: weeklyMatchups,
      table: matchupTable,
      currentWeek: weeklyMatchups.at(-1)?.week ?? 0,
    },
    awards,
  }, { headers: privateResponseHeaders });
}
