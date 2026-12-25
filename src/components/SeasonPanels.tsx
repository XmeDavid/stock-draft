"use client";
import { useState } from "react";
import { signed } from "@/components/Leaderboard";
import { formatEuropeanDate } from "@/lib/dateFormat";
import { placesFor } from "@/lib/places";

type Matchup = {
  week: number;
  playerA: { id: number; name: string };
  playerB: { id: number; name: string };
  returnA: number | null;
  returnB: number | null;
  winnerId: number | null;
  complete: boolean;
};
type TableRow = { playerId: number; name: string; wins: number; draws: number; losses: number; points: number };
export type Award = { title: string; player: string; detail: string };

const DAY_MS = 86_400_000;

/** "04/01 – 10/01": weeks run from the UTC date the race started, as in `matchupWeek`. */
function weekDates(startedAt: string, week: number) {
  const start = Date.parse(`${new Date(startedAt).toISOString().slice(0, 10)}T00:00:00Z`) + (week - 1) * 7 * DAY_MS;
  const day = (at: number) => formatEuropeanDate(new Date(at).toISOString().slice(0, 10)).slice(0, 5);
  return `${day(start)} – ${day(start + 6 * DAY_MS)}`;
}

function Side({ name, value, badge, right = false }: { name: string; value: number | null; badge: string | null; right?: boolean }) {
  return (
    <span className={`min-w-0 wrap-anywhere ${right ? "text-right" : ""} ${badge ? "font-bold" : ""}`}>
      {name}
      <small className="block font-normal text-gray-500 dark:text-gray-400">
        <span className="font-mono">{value === null ? "—" : signed(value)}</span>
        {badge && <span className="font-bold text-indigo-700 dark:text-indigo-300"> {badge}</span>}
      </small>
    </span>
  );
}

const stepButton = "grid h-9 w-9 cursor-pointer place-items-center rounded-lg border border-gray-200 text-lg leading-none hover:bg-gray-50 aria-disabled:cursor-default aria-disabled:opacity-30 dark:border-gray-700 dark:hover:bg-gray-800";

export default function SeasonPanels({ weekly, startedAt, finished }: {
  weekly: { matchups: Matchup[]; table: TableRow[]; currentWeek: number };
  startedAt: string | null;
  finished: boolean;
}) {
  // Null follows the current week, so an open page moves on when a new one starts.
  const [picked, setPicked] = useState<number | null>(null);
  const latest = weekly.currentWeek;
  const week = Math.min(picked ?? latest, latest);
  const show = (next: number) => {
    if (next >= 1 && next <= latest) setPicked(next === latest ? null : next);
  };
  const matchups = weekly.matchups.filter((matchup) => matchup.week === week);
  const playing = new Set(matchups.flatMap(({ playerA, playerB }) => [playerA.id, playerB.id]));
  const byes = matchups.length > 0 ? weekly.table.filter((row) => !playing.has(row.playerId)) : [];
  const complete = matchups.length > 0 && matchups.every((matchup) => matchup.complete);
  const state = complete ? "Finished" : finished ? "Race ended mid-week, no points" : "Still being played";
  const places = placesFor(weekly.table, (row) => row.points * 1000 + row.wins);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="min-w-0 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Weekly head-to-head</h2>
          {latest > 1 && (
            <div className="flex items-center gap-1 text-sm">
              <button type="button" aria-label="Previous week" aria-disabled={week <= 1} onClick={() => show(week - 1)} className={stepButton}>‹</button>
              <select aria-label="Week" value={week} onChange={(event) => show(Number(event.target.value))}
                className="h-9 cursor-pointer rounded-lg border border-gray-200 bg-white px-2 font-semibold tabular-nums dark:border-gray-700 dark:bg-gray-900">
                {Array.from({ length: latest }, (_, index) => latest - index).map((value) => (
                  <option key={value} value={value}>Week {value}</option>
                ))}
              </select>
              <button type="button" aria-label="Next week" aria-disabled={week >= latest} onClick={() => show(week + 1)} className={stepButton}>›</button>
            </div>
          )}
        </div>
        <p className="mt-1 mb-3 text-sm text-gray-500 tabular-nums dark:text-gray-400" aria-live="polite">
          {matchups.length === 0 ? "3 points for a win, 1 for a draw" : (
            <><span className={latest > 1 ? "sr-only" : ""}>Week {week} · </span>{startedAt && `${weekDates(startedAt, week)} · `}<span className={complete ? "" : "font-semibold text-gray-900 dark:text-gray-100"}>{state}</span></>
          )}
        </p>
        <div className="space-y-2">
          {matchups.length === 0 && <p className="text-sm text-gray-500">{startedAt ? "A head-to-head needs at least two players." : "Fixtures appear after the race starts."}</p>}
          {matchups.map((matchup) => {
            const unknown = matchup.returnA === null || matchup.returnB === null;
            const badge = (id: number) => matchup.winnerId !== id ? null : complete ? "Won" : "Ahead";
            return (
              <div key={`${matchup.week}-${matchup.playerA.id}-${matchup.playerB.id}`} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm tabular-nums dark:bg-gray-900">
                <Side name={matchup.playerA.name} value={matchup.returnA} badge={badge(matchup.playerA.id)} />
                <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                  {complete && unknown ? "No result" : complete && matchup.winnerId === null ? "Draw" : "VS"}
                </span>
                <Side name={matchup.playerB.name} value={matchup.returnB} badge={badge(matchup.playerB.id)} right />
              </div>
            );
          })}
          {byes.map((row) => (
            <p key={row.playerId} className="rounded-lg border border-dashed border-gray-200 px-3 py-2 text-sm text-gray-500 wrap-anywhere dark:border-gray-700 dark:text-gray-400">
              <strong className="font-semibold text-gray-900 dark:text-gray-100">{row.name}</strong> has no opponent this week
            </p>
          ))}
        </div>
      </section>

      <section className="min-w-0 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
        <h2 className="text-lg font-bold">Match points</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">3 for a win, 1 for a draw, full weeks only</p>
        <div className="mt-3 space-y-2 text-sm tabular-nums">
          {places.flatMap(({ place, rows }) => rows.map((row) => (
            <div key={row.playerId} className="flex items-center gap-3">
              <span className="w-5 font-bold">{place}</span>
              <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{row.name}</span>
              <span className="shrink-0 text-gray-500 dark:text-gray-400">{row.wins}W {row.draws}D {row.losses}L</span>
              <span className="w-8 text-right font-mono font-bold">{row.points}</span>
            </div>
          )))}
        </div>
      </section>
    </div>
  );
}

export function SeasonAwards({ awards }: { awards: Award[] }) {
  if (awards.length === 0) return null;
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
      <h2 className="text-xl font-black">Season awards</h2>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
        {awards.map((award) => (
          <div key={award.title} className="rounded-lg bg-white p-3 text-center shadow-sm wrap-anywhere sm:p-4 dark:bg-gray-900">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">{award.title}</h3>
            <p className="mt-1 text-lg font-black leading-tight">{award.player}</p>
            <p className="mt-1 text-xs text-gray-500 tabular-nums dark:text-gray-400">{award.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
