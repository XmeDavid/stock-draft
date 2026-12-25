"use client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Player } from "@/components/Leaderboard";
import ProfileChart from "@/components/ProfileChart";
import { profileSeriesKey, type ProfileHistoryPoint } from "@/lib/profileHistory";

/** A new daily point appears at most a few times a day; the Live point comes from the standings instead. */
const RELOAD_AFTER_MS = 10 * 60_000;

type Entry = { history: ProfileHistoryPoint[] | null; loadedAt: number; failed: boolean };

// Outside the component, so closing and reopening a row does not load it again.
const entries = new Map<string, Entry>();
const loading = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setEntry(key: string, entry: Entry | undefined) {
  if (entry) entries.set(key, entry);
  else entries.delete(key);
  for (const listener of listeners) listener();
}

async function loadHistory(key: string, playerId: number) {
  const known = entries.get(key);
  if (loading.has(key) || (known?.history && Date.now() - known.loadedAt < RELOAD_AFTER_MS)) return;
  loading.add(key);
  try {
    const response = await fetch(`/api/standings/profile?playerId=${playerId}`, {
      cache: "no-store", signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { profileHistory } = await response.json() as { profileHistory: ProfileHistoryPoint[] };
    setEntry(key, { history: profileHistory, loadedAt: Date.now(), failed: false });
  } catch {
    // An older history stays on screen; its Live point is still current.
    setEntry(key, { history: known?.history ?? null, loadedAt: known?.loadedAt ?? 0, failed: true });
  } finally {
    loading.delete(key);
  }
}

/** One player's return history, per holding, inside their expanded leaderboard row. */
export default function PlayerHistory({ player, live: running }: { player: Player; live: boolean }) {
  const symbols = player.positions
    .filter((position) => position.pickIndex === undefined ? position.symbol !== "CASH" : position.pickIndex !== null || position.side === "short")
    .map(profileSeriesKey);
  // A renamed or converted holding is a new series, so it needs a new history. So does the finish, which adds the final day.
  const key = [player.id, running ? "live" : "final", ...player.positions.map(profileSeriesKey)].join("|");
  const entry = useSyncExternalStore(subscribe, () => entries.get(key), () => undefined);

  // Runs on opening and again with every standings update, which also retries a failed load.
  useEffect(() => { void loadHistory(key, player.id); }, [key, player]);

  const live = useMemo(() => {
    const point: ProfileHistoryPoint = { date: "Live", Total: player.gainPct };
    for (const position of player.positions) point[profileSeriesKey(position)] = position.gainPct;
    return point;
  }, [player]);
  const history = useMemo(
    () => entry?.history?.map((point) => point.date === "Live" ? live : point),
    [entry?.history, live],
  );
  if (history) return <ProfileChart history={history} symbols={symbols} playerColor={player.color} />;

  // An invisible chart holds the exact height, so nothing below moves when the real one arrives.
  return (
    <div className="relative">
      <div className="invisible" aria-hidden>
        <ProfileChart history={[live]} symbols={symbols} playerColor={player.color} />
      </div>
      {entry?.failed ? (
        <div role="alert" className="absolute inset-0 flex flex-col items-center gap-3 border-t border-gray-200 px-4 py-10 text-center text-sm dark:border-gray-800">
          <p className="text-gray-500">Could not load the pick history.</p>
          <button
            type="button"
            onClick={() => { setEntry(key, undefined); void loadHistory(key, player.id); }}
            className="cursor-pointer rounded border border-gray-300 px-3 py-2 font-semibold hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
          >
            Try again
          </button>
        </div>
      ) : (
        <div role="status" className="absolute inset-0 border-t border-gray-200 p-3 dark:border-gray-800">
          <span className="sr-only">Loading pick history</span>
          <div className="h-full rounded-xl bg-gray-200/80 motion-safe:animate-pulse dark:bg-gray-800/70" />
        </div>
      )}
    </div>
  );
}
