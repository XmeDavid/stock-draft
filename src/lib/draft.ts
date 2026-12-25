import { randomInt } from "node:crypto";
import { and, asc, eq, isNotNull, or } from "drizzle-orm";
import { assets, players, positions, races } from "@db/schema";
import { getDb, type AppDb } from "@/lib/db";
import {
  advanceClock, applyPick, ClockError, createClock, pauseClock, releasePick, reservePick, resumeClock, undoPick, type DraftClock,
} from "@/lib/draftClock";
import { ACTION_LOG_SYMBOL, tickerKey } from "@/lib/corporateActions";
import { findDraftedIssuer } from "@/lib/issuer";
import { InvalidTickerError, resolveTicker } from "@/lib/prices";
import { getRace } from "@/lib/race";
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
    overtimeShotMs: race.overtimeShotSeconds * 1000, graceMs: 1000,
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

/** Symbols that name internal assets (the cash reserve, the corporate-action log), never a draftable listing. */
const RESERVED_SYMBOLS = new Set(["CASH", ACTION_LOG_SYMBOL]);

function assertDraftableSymbol(raw: string): string {
  const symbol = raw.trim().toUpperCase();
  if (RESERVED_SYMBOLS.has(symbol)) throw httpError(`${symbol} is reserved and cannot be drafted`, 400);
  return symbol;
}

export async function makePick(
  input: { actorPlayerId: number; symbol: string; receivedAt: number; turnSeq: number },
  { resolve = resolveTicker }: { resolve?: typeof resolveTicker } = {}
): Promise<{ pickIndex: number; symbol: string; playerId: number; done: boolean }> {
  assertDraftableSymbol(input.symbol);
  const receipt = { playerId: input.actorPlayerId, seq: input.turnSeq, receivedAt: input.receivedAt };
  const db = getDb();
  const reservation = await db.transaction(async tx => {
    const race = await lockRace(tx);
    const clock = pickingClock(race, input.receivedAt);
    const draftClock = reservePick(clock, { ...receipt, now: Date.now(), holdMs: 15_000 });
    await tx.update(races).set({ draftClock }).where(eq(races.id, 1));
    return draftClock.pending!;
  });

  function ownsReservation(clock: DraftClock) {
    return clock.pending?.seq === reservation.seq && clock.pending.playerId === reservation.playerId &&
      clock.pending.receivedAt === reservation.receivedAt && clock.pending.expiresAt === reservation.expiresAt;
  }

  try {
    const resolved = await resolve(input.symbol).catch((error: unknown) => {
      throw httpError(error instanceof Error ? error.message : "Ticker lookup failed", error instanceof InvalidTickerError ? 400 : 502);
    });
    // Yahoo can answer a retired ticker with its successor's quote; BRK.B vs BRK-B is the same listing.
    const quoted = resolved.quotedSymbol;
    if (quoted && tickerKey(quoted) !== tickerKey(resolved.symbol)) {
      throw httpError(`Yahoo quotes ${quoted} for ${resolved.symbol.trim().toUpperCase()}. Pick ${quoted} or another ticker.`, 400);
    }
    return await db.transaction(async tx => {
      const race = await lockRace(tx);
      const clock = pickingClock(race, input.receivedAt);
      if (!ownsReservation(clock)) throw new ClockError("stale_turn");
      // By now the page is about to say that the server did not answer, and the player may choose another ticker.
      if (Date.now() >= reservation.expiresAt) throw httpError("Checking the ticker took too long. Lock it again.", 409);
      const draftedAssets = await tx.select({ symbol: assets.symbol, name: assets.name, type: assets.type })
        .from(positions).innerJoin(assets, eq(positions.assetId, assets.id)).where(isNotNull(positions.pickIndex));
      const symbol = assertDraftableSymbol(resolved.symbol);
      if (draftedAssets.some(asset => asset.symbol.trim().toUpperCase() === symbol)) throw httpError(`${symbol} already drafted`, 409);
      const taken = findDraftedIssuer(resolved, draftedAssets);
      if (taken) throw httpError(`${resolved.name} already drafted as ${taken.symbol}`, 409);
      const { name, type, currency: quoteCurrency } = resolved;
      const [asset] = await tx.insert(assets).values({ symbol, name, type, priceSource: "yahoo", sourceId: symbol, quoteCurrency })
        .onConflictDoUpdate({ target: assets.symbol, set: { name, type, quoteCurrency } }).returning({ id: assets.id });
      const pickIndex = race.currentPickIndex;
      const playerId = receipt.playerId;
      await tx.insert(positions).values({ playerId, assetId: asset.id, allocation: race.perPickAmount, pickIndex });
      const draftClock = applyPick(clock, { ...receipt, now: Date.now() });
      const done = draftClock.phase === "done";
      await tx.update(races).set({ currentPickIndex: pickIndex + 1, draftClock, status: done ? "drafted" : "drafting" })
        .where(eq(races.id, 1));
      return { pickIndex, symbol, playerId, done };
    });
  } catch (error) {
    await db.transaction(async tx => {
      const race = await lockRace(tx);
      const clock = race.draftClock as DraftClock | null;
      if (clock && ownsReservation(clock)) {
        await tx.update(races).set({ draftClock: releasePick(clock, receipt.seq) }).where(eq(races.id, 1));
      }
    });
    throw error;
  }
}

/** How long one draft poll may hold the snapshot queue before the next poll proceeds anyway. */
export const SNAPSHOT_GATE_MS = 2_000;
let snapshotQueue: Promise<void> = Promise.resolve();
const highResNow = () => performance.timeOrigin + performance.now();

/**
 * Polls take turns establishing their database snapshot so `snapshotAt` order matches data order.
 * A poll joins the queue *before* borrowing a connection, so waiting polls hold no connections,
 * and a stalled head releases the queue after SNAPSHOT_GATE_MS. A poll whose turn expired is
 * stamped with the moment its turn began, so it never outranks the polls that went after it.
 */
async function snapshotTurn() {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const turn = snapshotQueue;
  let expired = false;
  snapshotQueue = turn.then(() => new Promise<void>(resolve => {
    const timer = setTimeout(() => { expired = true; resolve(); }, SNAPSHOT_GATE_MS);
    void released.then(() => { clearTimeout(timer); resolve(); });
  }));
  await turn;
  const startedAt = highResNow();
  return {
    release,
    /** Call right after the snapshot-establishing read; releases the queue. */
    stamp: () => {
      const stamped = { now: Date.now(), snapshotAt: expired ? startedAt : highResNow() };
      release();
      return stamped;
    },
  };
}

async function readDraftRows(tx: Transaction) {
  const playerRows = await tx.select({
    id: players.id, name: players.name, username: players.username, strategy: players.strategy, color: players.color,
  }).from(players).orderBy(asc(players.id));
  const positionRows = await tx.select({ position: positions, asset: assets }).from(positions)
    .innerJoin(assets, eq(positions.assetId, assets.id)).orderBy(asc(positions.pickIndex));
  return { playerRows, positionRows };
}

export async function advanceDraft() {
  const db = getDb();
  for (;;) {
    const readTurn = await snapshotTurn();
    const view = await db.transaction(async tx => {
      const [race] = await tx.select().from(races).where(eq(races.id, 1)).limit(1);
      const { now, snapshotAt } = readTurn.stamp();
      if (!race) return "missing";
      if (race.status === "drafting") return "drafting";
      return { race, now, snapshotAt, ...await readDraftRows(tx) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" }).finally(readTurn.release);
    if (view === "missing") { await getRace(); continue; }
    if (view !== "drafting") return view;

    const lockTurn = await snapshotTurn();
    const active = await db.transaction(async tx => {
      const [locked] = await tx.select().from(races).where(and(eq(races.id, 1), eq(races.status, "drafting"))).for("update");
      const { now, snapshotAt } = lockTurn.stamp();
      if (!locked) return null;
      const draftClock = advanceClock(pickingClock(locked, now), now);
      if (draftClock !== locked.draftClock) await tx.update(races).set({ draftClock }).where(eq(races.id, 1));
      return { race: { ...locked, draftClock }, now, snapshotAt, ...await readDraftRows(tx) };
    }).finally(lockTurn.release);
    if (active) return active;
  }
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

/**
 * Takes back pick `pickIndex` while it is still the last one, and leaves the draft paused at the moment it was made.
 * `pickId` is the pick's own row, so a late or repeated request never takes back the pick that replaced it.
 */
export async function undoLastPick(pickIndex: number, pickId: number): Promise<{ pickIndex: number; playerId: number }> {
  return getDb().transaction(async tx => {
    const race = await lockRace(tx);
    if (race.status !== "drafting" && race.status !== "drafted") {
      throw httpError(`Picks cannot be undone now (status: ${race.status})`, 409);
    }
    const replaced = () => httpError("That is no longer the last pick. Check the board and try again.", 409);
    if (race.currentPickIndex !== pickIndex + 1) throw replaced();
    const [locked] = await tx.select({ id: positions.id }).from(positions)
      .where(or(eq(positions.isMvp, true), eq(positions.side, "short"))).limit(1);
    if (locked) throw httpError("Picks are final once anyone has locked an MVP or a short", 409);

    const now = Date.now();
    const clock = race.status === "drafting" ? pickingClock(race, now) : race.draftClock as DraftClock | null;
    if (!clock) throw new ClockError("no_history");
    const draftClock = undoPick(clock, now);
    const { playerId } = draftClock.turn!;
    const removed = await tx.delete(positions)
      .where(and(eq(positions.id, pickId), eq(positions.pickIndex, pickIndex), eq(positions.side, "long"), eq(positions.playerId, playerId)))
      .returning({ id: positions.id });
    if (removed.length !== 1) throw replaced();
    await tx.update(races).set({ status: "drafting", currentPickIndex: pickIndex, draftClock }).where(eq(races.id, 1));
    return { pickIndex, playerId };
  });
}
