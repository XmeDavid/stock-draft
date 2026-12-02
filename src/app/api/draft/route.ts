import { type NextRequest, NextResponse } from "next/server";
import { and, asc, eq, isNotNull, lt } from "drizzle-orm";
import { assets, players, positions } from "@db/schema";
import { getDb } from "@/lib/db";
import { advanceDraft } from "@/lib/draft";
import { clockView, type DraftClock } from "@/lib/draftClock";
import { advanceRaceClock, daysRemaining } from "@/lib/raceClock";
import { turnFor } from "@/lib/draftOrder";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";
import { isAdminRequest, mvpRevealed } from "@/lib/mvpReveal";
import { logoUrlForSymbol } from "@/lib/logos";
import { matchupThrough, matchupWeek } from "@/lib/gamification";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await advanceRaceClock();
  const race = await advanceDraft(Date.now());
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

  const cookiePlayerId = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
  const yourPlayerId = cookiePlayerId !== null && playerRows.some((player) => player.id === cookiePlayerId)
    ? cookiePlayerId
    : null;
  const isAdmin = isAdminRequest(req);

  const positionRows = await db
    .select({ position: positions, asset: assets })
    .from(positions)
    .innerJoin(assets, eq(positions.assetId, assets.id))
    .where(and(isNotNull(positions.pickIndex), race.status === "drafting" ? lt(positions.pickIndex, race.currentPickIndex) : undefined))
    .orderBy(asc(positions.pickIndex));
  const mvpPositions = positionRows.filter((row) => row.position.isMvp);
  const revealed = mvpRevealed(playerRows.length, positionRows.map((row) => row.position));
  const yourMvp = mvpPositions.find((row) => row.position.playerId === yourPlayerId);
  const clock = race.draftClock ? clockView(race.draftClock as DraftClock, Date.now()) : null;
  const currentPlayerId = race.status !== "drafting" ? null
    : clock ? clock.currentPlayerId : order.length ? turnFor(order, race.currentPickIndex) : null;

  return NextResponse.json({
    raceName: race.name,
    currency: race.currency,
    status: race.status,
    roster: playerRows,
    order,
    clock,
    currentPickIndex: race.currentPickIndex,
    currentPlayerId,
    yourPlayerId,
    yourTurn: !clock?.paused && yourPlayerId !== null && yourPlayerId === currentPlayerId,
    picksPerPlayer: race.picksPerPlayer,
    perPickAmount: Number(race.perPickAmount),
    scheduledStartAt: race.scheduledStartAt?.toISOString() ?? null,
    endAt: race.endAt?.toISOString() ?? null,
    daysRemaining: daysRemaining(race.endAt),
    matchupWeek: race.startedAt ? matchupWeek(race.startedAt, matchupThrough(race.finishedAt, race.endAt)) : null,
    mvpLockedCount: mvpPositions.length,
    mvpPlayerIds: isAdmin ? mvpPositions.map((row) => row.position.playerId) : [],
    mvpRevealed: revealed,
    yourMvpSymbol: yourMvp?.asset.symbol ?? null,
    picks: positionRows.map(({ position, asset }) => ({
      pickIndex: position.pickIndex as number,
      playerId: position.playerId,
      symbol: asset.symbol,
      name: asset.name,
      type: asset.type,
      logoUrl: logoUrlForSymbol(asset.symbol),
      isMvp: revealed ? position.isMvp : position.playerId === yourPlayerId && position.isMvp,
    })),
  });
}
