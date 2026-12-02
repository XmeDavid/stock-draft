import { randomInt } from "node:crypto";
import { eq, isNotNull } from "drizzle-orm";
import { assets, players, positions, races } from "@db/schema";
import { getDb, type AppDb } from "@/lib/db";
import {
  advanceClock, applyPick, ClockError, createClock, pauseClock, resumeClock, type DraftClock,
} from "@/lib/draftClock";
import { getRace } from "@/lib/race";
import { findDraftedIssuer } from "@/lib/issuer";
import { resolveTicker } from "@/lib/prices";
export { turnFor } from "@/lib/draftOrder";

type Race = typeof races.$inferSelect;
type Transaction = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

async function lockRace(tx: Transaction) {
  const [race] = await tx.select().from(races).where(eq(races.id, 1)).for("update");
  if (!race) throw httpError("Race was not found", 409);
  return race;
}

function httpError(message: string, status: number): Error {
  const error = new Error(message);
  (error as Error & { status?: number }).status = status;
  return error;
}

function cryptoShuffle(ids: number[]): number[] {
  const result = [...ids];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = randomInt(index + 1);
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function newClock(race: Race, order: number[], bankSeconds: number, now: number) {
  return createClock({ order, picksPerPlayer: race.picksPerPlayer, now, config: {
    bankMs: bankSeconds ? bankSeconds * 1000 : null,
    overtimeShotMs: race.overtimeShotSeconds * 1000, graceMs: 5000,
  } });
}

function pickingClock(race: Race, now: number): DraftClock {
  if (race.status === "drafted") throw new ClockError("done");
  if (race.status !== "drafting") throw httpError(`Draft is not open (status: ${race.status})`, 409);
  if (race.draftClock) return race.draftClock as DraftClock;
  let clock = newClock(race, race.draftOrder, 0, now);
  for (let index = 0; index < race.currentPickIndex && clock.turn; index++) {
    clock = applyPick(clock, { ...clock.turn, receivedAt: now, now });
  }
  return clock;
}

export async function startDraft(
  { shuffle = cryptoShuffle }: { shuffle?: (ids: number[]) => number[] } = {}
): Promise<{ order: number[] }> {
  return getDb().transaction(async tx => {
    await tx.insert(races).values({ id: 1 }).onConflictDoNothing();
    const race = await lockRace(tx);
    if (race.status !== "registration") throw httpError(`Draft cannot start (status: ${race.status})`, 409);
    const playerRows = await tx.select({ id: players.id }).from(players);
    if (playerRows.length < 2) throw httpError("At least 2 players are needed to draft", 409);
    const order = shuffle(playerRows.map(player => player.id));
    const draftClock = newClock(race, order, race.draftBankSeconds, Date.now());
    await tx.update(races).set({ status: "drafting", draftOrder: order, currentPickIndex: 0, draftClock })
      .where(eq(races.id, 1));
    return { order };
  });
}

export async function makePick(
  input: { actorPlayerId: number | "admin"; symbol: string; receivedAt: number; turnSeq: number },
  { resolve = resolveTicker }: { resolve?: typeof resolveTicker } = {}
): Promise<{ pickIndex: number; symbol: string; playerId: number; done: boolean }> {
  function recordPick(clock: DraftClock, receivedAt: number, now: number) {
    if (!clock.turn) throw new ClockError("done");
    const playerId = input.actorPlayerId === "admin" ? clock.turn.playerId : input.actorPlayerId;
    return applyPick(clock, { playerId, seq: input.turnSeq, receivedAt, now });
  }
  const arrivalClock = pickingClock(await getRace(), input.receivedAt);
  recordPick(arrivalClock, input.receivedAt, input.receivedAt);

  let resolved;
  try {
    resolved = await resolve(input.symbol);
  } catch (error) {
    throw httpError(error instanceof Error ? error.message : String(error), 400);
  }

  return getDb().transaction(async tx => {
    const race = await lockRace(tx);
    const clock = pickingClock(race, input.receivedAt);
    const draftedAssets = await tx.select({ symbol: assets.symbol, name: assets.name, type: assets.type })
      .from(positions).innerJoin(assets, eq(positions.assetId, assets.id)).where(isNotNull(positions.pickIndex));
    const shiftedStart = (clock.turn?.startedAt ?? 0) - (arrivalClock.turn?.startedAt ?? 0);
    const nextClock = recordPick(clock, input.receivedAt + shiftedStart, Date.now());
    const taken = findDraftedIssuer(resolved, draftedAssets);
    if (taken) {
      throw httpError(taken.symbol === resolved.symbol ? `${resolved.symbol} already drafted`
        : `${resolved.name} already drafted as ${taken.symbol}`, 409);
    }
    const { symbol, name, type, currency: quoteCurrency } = resolved;
    const [asset] = await tx.insert(assets).values({ symbol, name, type, priceSource: "yahoo", sourceId: symbol, quoteCurrency })
      .onConflictDoUpdate({ target: assets.symbol, set: { name, type, quoteCurrency } }).returning({ id: assets.id });
    const pickIndex = race.currentPickIndex;
    const playerId = clock.turn!.playerId;
    await tx.insert(positions).values({ playerId, assetId: asset.id, allocation: race.perPickAmount, pickIndex });
    const done = nextClock.phase === "done";
    const draftClock = nextClock.turn ? { ...nextClock, turn: { ...nextClock.turn, startedAt: Date.now() } } : nextClock;
    await tx.update(races).set({ currentPickIndex: pickIndex + 1, draftClock, status: done ? "drafted" : "drafting" })
      .where(eq(races.id, 1));
    return { pickIndex, symbol, playerId, done };
  });
}

export async function advanceDraft(now: number): Promise<Race> {
  const race = await getRace();
  if (race.status !== "drafting" || !race.draftClock) return race;
  return getDb().transaction(async tx => {
    const locked = await lockRace(tx);
    if (locked.status !== "drafting" || !locked.draftClock) return locked;
    const draftClock = advanceClock(locked.draftClock as DraftClock, now);
    if (draftClock !== locked.draftClock) await tx.update(races).set({ draftClock }).where(eq(races.id, 1));
    return { ...locked, draftClock };
  });
}

export async function setDraftPaused(paused: boolean) {
  return getDb().transaction(async tx => {
    const race = await lockRace(tx);
    if (race.status !== "drafting") throw httpError(`Draft is not open (status: ${race.status})`, 409);
    const now = Date.now();
    const clock = pickingClock(race, now);
    const draftClock = paused ? pauseClock(clock, now) : resumeClock(clock, now);
    if (draftClock !== race.draftClock) await tx.update(races).set({ draftClock }).where(eq(races.id, 1));
    return { paused: draftClock.pausedAt !== null };
  });
}
