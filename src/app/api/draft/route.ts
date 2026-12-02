import { type NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { assets, players, positions } from "@db/schema";
import { getDb } from "@/lib/db";
import { getOpeningBreakdowns } from "@/lib/data";
import { getRace } from "@/lib/race";
import { advanceRaceClock, daysRemaining } from "@/lib/raceClock";
import { turnFor } from "@/lib/draftOrder";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";
import { isAdminRequest, isDraftedMvp, lockedRosterIds, mvpRevealed } from "@/lib/mvpReveal";
import { privateResponseHeaders } from "@/lib/privateResponse";
import { logoUrlForSymbol } from "@/lib/logos";
import { matchupThrough, matchupWeek } from "@/lib/gamification";
import { openingSymbol, shortTargets } from "@/lib/shortTargets";
import { readActionLogOrReport } from "@/lib/applyCorporateActions";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await advanceRaceClock();
  const race = await getRace();
  const db = getDb();
  const playerRows = await db
    .select({
      id: players.id,
      name: players.name,
      username: players.username,
      strategy: players.strategy,
      color: players.color,
    })
    .from(players)
    .orderBy(asc(players.id));

  const raw = Array.isArray(race.draftOrder) ? race.draftOrder : [];
  const order = raw.map(Number).filter((id) => Number.isFinite(id));

  const currentPlayerId =
    race.status === "drafting" && order.length > 0
      ? turnFor(order, race.currentPickIndex)
      : null;

  const cookiePlayerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
  const yourPlayerId = cookiePlayerId !== null && playerRows.some((player) => player.id === cookiePlayerId)
    ? cookiePlayerId
    : null;
  const isAdmin = isAdminRequest(req);

  const positionRows = await db
    .select({ position: positions, asset: assets })
    .from(positions)
    .innerJoin(assets, eq(positions.assetId, assets.id))
    .orderBy(asc(positions.pickIndex));
  const picks = positionRows.filter(({ position }) => position.pickIndex !== null && position.side !== "short");
  const book = positionRows.map(({ position }) => position);
  const mvpPositions = picks.filter(({ position }) => isDraftedMvp(position));
  const mvpPlayerIds = lockedRosterIds(playerRows, mvpPositions.map(({ position }) => position.playerId));
  const revealed = mvpRevealed(race.status, playerRows.map((player) => player.id), book);
  const startedWithShorts = (race.status === "running" || race.status === "finished") && book.some((row) => row.side === "short");
  const [actionLog, openings] = startedWithShorts ? await Promise.all([readActionLogOrReport("draft"), getOpeningBreakdowns()]) : [null, []];
  const lineage = actionLog?.lineageByPosition;
  const openingByPlayer = new Map(openings.map(({ playerId, breakdown }) => [playerId, breakdown]));
  const shorts = shortTargets(book, lineage);
  const shortPlayerIds = lockedRosterIds(playerRows, shorts.map(({ short }) => short.playerId));
  const symbols = new Map(positionRows.map(({ position, asset }) => [position.id,
    asset.priceSource === "yahoo" && asset.symbol.includes("~") ? asset.sourceId : asset.symbol]));
  const yourMvp = mvpPositions.find((row) => row.position.playerId === yourPlayerId);

  return NextResponse.json({
    raceName: race.name,
    currency: race.currency,
    status: race.status,
    roster: playerRows,
    order,
    currentPickIndex: race.currentPickIndex,
    currentPlayerId,
    yourPlayerId,
    yourTurn: yourPlayerId !== null && yourPlayerId === currentPlayerId,
    picksPerPlayer: race.picksPerPlayer,
    perPickAmount: Number(race.perPickAmount),
    scheduledStartAt: race.scheduledStartAt?.toISOString() ?? null,
    endAt: race.endAt?.toISOString() ?? null,
    daysRemaining: daysRemaining(race.endAt),
    matchupWeek: race.startedAt ? matchupWeek(race.startedAt, matchupThrough(race.finishedAt, race.endAt)) : null,
    mvpLockedCount: mvpPlayerIds.length,
    mvpPlayerIds: isAdmin ? mvpPlayerIds : [],
    mvpRevealed: revealed,
    yourMvpSymbol: yourMvp?.asset.symbol ?? null,
    shortLockedCount: shortPlayerIds.length,
    shortPlayerIds: isAdmin ? shortPlayerIds : [],
    yourShortSymbol: positionRows.find(({ position }) => position.side === "short" && position.playerId === yourPlayerId)?.asset.symbol ?? null,
    shorts: shorts.filter(({ short }) => revealed || isAdmin || short.playerId === yourPlayerId)
      .map(({ short, target }) => {
        const current = symbols.get(target?.id ?? short.id)!;
        const symbol = openingSymbol(openingByPlayer.get(short.playerId), short, lineage?.[short.id])
          ?? (target && openingSymbol(openingByPlayer.get(target.playerId), target, lineage?.[target.id])) ?? current;
        return { playerId: short.playerId, targetPlayerId: target?.playerId ?? null, symbol,
          ...(current === symbol ? {} : { currentSymbol: current }) };
      }),
    picks: picks.map(({ position, asset }) => ({
      pickIndex: position.pickIndex as number,
      playerId: position.playerId,
      symbol: asset.symbol,
      name: asset.name,
      type: asset.type,
      logoUrl: logoUrlForSymbol(asset.symbol),
      isMvp: (revealed || isAdmin || position.playerId === yourPlayerId) && position.isMvp,
    })),
  }, { headers: privateResponseHeaders });
}
