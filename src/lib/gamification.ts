import { placesFor } from "@/lib/places";

export type SnapshotPoint = {
  playerId: number;
  date: Date;
  totalValue: number;
};

// Rankings, portfolio achievements and matchups include short P&L in totalValue.
// Pick awards, pick achievements and draft personality judge only drafted longs, not shorts or spare cash.
// Best Short judges only shorts, by their own profit or loss.
// An interval starting at zero or below has no meaningful percentage return for matchups or volatility.

export type MatchupPlayer = { id: number; name: string };

export type WeeklyMatchup = {
  week: number;
  playerA: MatchupPlayer;
  playerB: MatchupPlayer;
  returnA: number | null;
  returnB: number | null;
  winnerId: number | null;
  complete: boolean;
};

/** Level players share a place. */
export function ranksForValues(values: { playerId: number; value: number }[]): Map<number, number> {
  return new Map(placesFor(values, (row) => row.value).flatMap(({ place, rows }) => rows.map((row) => [row.playerId, place])));
}

export function daysLed(points: SnapshotPoint[]): Map<number, number> {
  const dates = new Map<string, SnapshotPoint[]>();
  for (const point of points) {
    const key = point.date.toISOString().slice(0, 10);
    const rows = dates.get(key) ?? [];
    rows.push(point);
    dates.set(key, rows);
  }

  const result = new Map<number, number>();
  for (const rows of dates.values()) {
    const best = Math.max(...rows.map((row) => row.totalValue));
    for (const row of rows) {
      if (Math.abs(row.totalValue - best) < 0.005) {
        result.set(row.playerId, (result.get(row.playerId) ?? 0) + 1);
      }
    }
  }
  return result;
}

/** Circle-method round-robin pairings. An odd roster receives one bye. */
export function pairingsForWeek(players: MatchupPlayer[], week: number): [MatchupPlayer, MatchupPlayer][] {
  if (players.length < 2) return [];
  const roster: (MatchupPlayer | null)[] = [...players].sort((a, b) => a.id - b.id);
  if (roster.length % 2 === 1) roster.push(null);

  const fixed = roster[0];
  const rotating = roster.slice(1);
  const rounds = roster.length - 1;
  const rotation = ((week - 1) % rounds + rounds) % rounds;
  const shifted = rotation === 0
    ? rotating
    : [...rotating.slice(-rotation), ...rotating.slice(0, -rotation)];
  const arranged = [fixed, ...shifted];
  const pairs: [MatchupPlayer, MatchupPlayer][] = [];
  for (let i = 0; i < arranged.length / 2; i++) {
    const a = arranged[i];
    const b = arranged[arranged.length - 1 - i];
    if (a && b) pairs.push([a, b]);
  }
  return pairs;
}

/** The last instant that counts for weekly matchups: the finish, the scheduled end once passed, or now. */
export function matchupThrough(finishedAt: Date | null, endAt: Date | null, now = new Date()): Date {
  return finishedAt ?? (endAt && endAt < now ? endAt : now);
}

/** 1-based matchup week containing `through`, counting from the start date's UTC midnight. */
export function matchupWeek(startedAt: Date, through: Date): number {
  const seasonStart = new Date(`${startedAt.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const elapsed = Math.max(0, through.getTime() - seasonStart.getTime());
  return Math.floor(elapsed / (7 * 86_400_000)) + 1;
}

/**
 * Adds the live values, so the open week moves with the rest of the page. Its result is the final save
 * of its last day, taken from `finalHour` UTC on; later moves belong to the next week.
 */
export function withLiveValues(points: SnapshotPoint[], live: { playerId: number; value: number }[], startedAt: Date,
  { savedAt, finalHour, now = new Date() }: { savedAt?: Date; finalHour: number; now?: Date }): SnapshotPoint[] {
  const lastDay = Date.parse(startedAt.toISOString().slice(0, 10)) + (matchupWeek(startedAt, now) * 7 - 1) * 86_400_000;
  if (savedAt && savedAt.getTime() >= lastDay + finalHour * 3_600_000) return points;
  return [...points, ...live.map(({ playerId, value }) => ({ playerId, date: now, totalValue: value }))];
}

export function buildWeeklyMatchups(
  players: MatchupPlayer[],
  points: SnapshotPoint[],
  startedAt: Date,
  through: Date,
  hasShorts = true,
  startingCapital?: number,
): WeeklyMatchup[] {
  const seasonStart = new Date(`${startedAt.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const currentWeek = matchupWeek(startedAt, through);
  const byPlayer = new Map<number, SnapshotPoint[]>();
  for (const point of points) {
    const rows = byPlayer.get(point.playerId) ?? [];
    rows.push(point);
    byPlayer.set(point.playerId, rows);
  }
  for (const rows of byPlayer.values()) rows.sort((a, b) => a.date.getTime() - b.date.getTime());

  const matchups: WeeklyMatchup[] = [];
  for (let week = 1; week <= currentWeek; week++) {
    const start = seasonStart.getTime() + (week - 1) * 7 * 86_400_000;
    const end = start + 7 * 86_400_000;
    const complete = through.getTime() >= end;
    for (const [playerA, playerB] of pairingsForWeek(players, week)) {
      const returnFor = (playerId: number) => {
        const rows = (byPlayer.get(playerId) ?? []).filter((point) => point.date.getTime() < end);
        const last = rows.at(-1);
        if (!last || last.date.getTime() < start) return null;
        // Measure from the last snapshot before the week, so the move into its first snapshot counts.
        // Week 1 has none. Everyone starts at the starting capital, but the first day's snapshot replaces
        // the opening one, so races with shorts measure from the capital itself. The 2026 race, without
        // shorts, keeps its rule: the first snapshot is the base and needs a later one to compare with.
        const before = rows.findLast((point) => point.date.getTime() < start);
        const opening = hasShorts ? startingCapital : undefined;
        const base = before?.totalValue ?? opening ?? rows[0].totalValue;
        const onlyBase = !before && opening === undefined && rows[0].date.getTime() === last.date.getTime();
        if (onlyBase || (hasShorts && base <= 0)) return null;
        return ((last.totalValue - base) / base) * 100;
      };
      const returnA = returnFor(playerA.id);
      const returnB = returnFor(playerB.id);
      const winnerId =
        returnA === null || returnB === null || Math.abs(returnA - returnB) < 0.0001
          ? null
          : returnA > returnB ? playerA.id : playerB.id;
      matchups.push({ week, playerA, playerB, returnA, returnB, winnerId, complete });
    }
  }
  return matchups;
}

export function personalityFor(types: string[]): string {
  const count = (type: string) => types.filter((value) => value === type).length;
  if (count("crypto") >= 4) return "Crypto Maximalist";
  if (count("etf") >= 5) return "ETF Strategist";
  if (count("equity") >= 7) return "Stock Picker";
  if (new Set(types).size >= 3) return "Chaos Diversifier";
  return "High-Conviction Investor";
}
