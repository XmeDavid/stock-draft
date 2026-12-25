import { desc } from "drizzle-orm";
import { snapshots } from "@db/schema";
import { getDb } from "@/lib/db";
import { finishRace } from "@/lib/finishRace";
import { getRace } from "@/lib/race";
import { runSnapshot } from "@/lib/snapshot";
import { startRace } from "@/lib/startRace";

/** Whole days left until the race ends, never negative; null without an end date. */
export function daysRemaining(endAt: Date | null, now = Date.now()): number | null {
  return endAt ? Math.max(0, Math.ceil((endAt.getTime() - now) / 86_400_000)) : null;
}

/** UTC hours (0-23) at which a daily snapshot is due; last one of the day is canonical. */
export function parseSnapshotHours(raw: string | undefined): number[] {
  const hours = [...new Set(
    (raw ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value !== "")
      .map(Number)
      .filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)
  )].sort((a, b) => a - b);
  return hours.length > 0 ? hours : [18];
}

/** The hours this deployment saves at. */
export const snapshotHours = () => parseSnapshotHours(process.env.SNAPSHOT_HOURS ?? process.env.SNAPSHOT_HOUR);

/** The most recent snapshot deadline at or before `now` (yesterday's last hour if none has passed today). */
export function latestSnapshotCutoff(now: Date, hours: number[]): Date {
  const at = (dayOffset: number, hour: number) => {
    const cutoff = new Date(now);
    cutoff.setUTCDate(cutoff.getUTCDate() + dayOffset);
    cutoff.setUTCHours(hour, 0, 0, 0);
    return cutoff;
  };
  const passedToday = hours.map((hour) => at(0, hour)).filter((cutoff) => cutoff <= now);
  return passedToday.at(-1) ?? at(-1, hours.at(-1)!);
}

const tickerGlobal = globalThis as typeof globalThis & {
  raceClockTicker?: ReturnType<typeof setInterval>;
};

/** Keeps race events on schedule with zero traffic; per-request triggering stays as a fallback. */
export function startRaceClockTicker(intervalMs = 10 * 60_000) {
  if (tickerGlobal.raceClockTicker) return;
  const timer = setInterval(() => {
    advanceRaceClock().catch((error) => console.error("race clock tick failed:", error));
  }, intervalMs);
  timer.unref?.();
  tickerGlobal.raceClockTicker = timer;
}

/**
 * The first visitor after a scheduled boundary advances the clock and records
 * any due daily snapshot, so deployment restarts cannot lose a race event.
 */
export async function advanceRaceClock(now = new Date()) {
  let race = await getRace();
  if (race.status === "drafted" && race.scheduledStartAt && now >= race.scheduledStartAt) {
    try {
      await startRace({ now });
    } catch (error) {
      const status = (error as Error & { status?: number }).status;
      // A scheduled start can arrive before every MVP is locked, or while a
      // quote provider is temporarily unavailable. Keep the site usable and
      // retry on the next request once the race is ready.
      if (status === 409 || status === 502) return;
      throw error;
    }
    race = await getRace();
  }
  if (race.status !== "running") return;
  if (race.endAt && now >= race.endAt) {
    await keepSiteUp("finish", () => finishRace({ now }));
    return;
  }

  const cutoff = latestSnapshotCutoff(now, snapshotHours());
  const [latest] = await getDb()
    .select({ capturedAt: snapshots.capturedAt })
    .from(snapshots)
    .orderBy(desc(snapshots.capturedAt))
    .limit(1);
  if (!latest || latest.capturedAt < cutoff) await keepSiteUp("snapshot", () => runSnapshot({ now }));
}

/**
 * A snapshot can refuse to write (actions kept changing, or a quoted split
 * could not be applied). The race then stays as it was and a later request
 * retries; page views must not fail with it.
 */
async function keepSiteUp(step: string, run: () => Promise<unknown>): Promise<void> {
  const state = clockGlobal.raceStepState ??= { inFlight: new Map(), failedAt: new Map() };
  // Concurrent page views share one attempt, and a failure is not retried for a while.
  const running = state.inFlight.get(step);
  if (running) return running;
  if (Date.now() - (state.failedAt.get(step) ?? 0) < STEP_RETRY_BACKOFF_MS) return;
  const attempt = run().then(
    () => { state.failedAt.delete(step); },
    (error) => {
      state.failedAt.set(step, Date.now());
      console.error(`race ${step} failed; it will be retried on a later request`, error);
    },
  ).finally(() => state.inFlight.delete(step));
  state.inFlight.set(step, attempt);
  return attempt;
}

const STEP_RETRY_BACKOFF_MS = 60_000;
const clockGlobal = globalThis as typeof globalThis & {
  raceStepState?: { inFlight: Map<string, Promise<void>>; failedAt: Map<string, number> };
};
