"use client";
import type { Ref } from "react";
import type { DraftState } from "@/components/DraftBoard";
import type Leaderboard from "@/components/Leaderboard";
import SeasonPanels from "@/components/SeasonPanels";
import ShortPanel from "@/components/ShortPanel";
import StandingsSection from "@/components/StandingsSection";
import { formatEuropeanDateTime, formatEuropeanTime } from "@/lib/dateFormat";

export type Standings = {
  race: {
    name: string;
    currency: string;
    startingCapital: number;
    status: string;
    startedAt: string | null;
    endAt: string | null;
    finishedAt: string | null;
    daysRemaining: number | null;
    pricesAsOf: string | null;
    priceRefreshSeconds: number;
    pricesRefreshing?: boolean;
  };
  players: Parameters<typeof Leaderboard>[0]["players"];
  history: Record<string, number | string>[];
  weekly: Parameters<typeof SeasonPanels>[0]["weekly"];
  awards: Parameters<typeof SeasonPanels>[0]["awards"];
};

/** The running or finished race: banner, chart, leaderboard, and the season panels. */
export default function SeasonView({ standings, draft, refreshing, onRefresh, rootRef }: {
  standings: Standings;
  draft: DraftState;
  refreshing: boolean;
  onRefresh: () => void;
  /** Mounted with the banner; the page uses it to start and stop its season poll. */
  rootRef?: Ref<HTMLElement>;
}) {
  return (
    <>
      <section ref={rootRef} className="grid gap-3 rounded-2xl bg-gray-900 p-5 text-white tabular-nums shadow-xl sm:grid-cols-[1fr_auto] sm:items-center">
        <div>
          <p className="text-sm uppercase tracking-widest text-gray-400">
            {standings.race.status === "finished" ? "Final standings" : "Race to year-end"}
          </p>
          <p className="mt-1 text-2xl font-black">
            {standings.race.status === "finished"
              ? "The market has closed on this race."
              : `${standings.race.daysRemaining ?? "—"} days remaining`}
          </p>
        </div>
        <div className="text-left sm:text-right">
          {standings.race.endAt && <time className="block font-mono text-sm text-gray-300">Ends {formatEuropeanDateTime(standings.race.endAt)}</time>}
          {standings.race.status === "running" && (
            <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
              <span className="text-xs text-gray-400">
                Quotes {standings.race.pricesAsOf
                  ? `updated ${formatEuropeanTime(standings.race.pricesAsOf)}`
                  : "unavailable"}
                {" · "}auto every {Math.round(standings.race.priceRefreshSeconds / 60)} min
              </span>
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                className="cursor-pointer rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold transition hover:bg-white/20 disabled:opacity-50"
              >
                {refreshing ? "Refreshing…" : "Refresh prices"}
              </button>
            </div>
          )}
        </div>
      </section>
      <StandingsSection
        history={standings.history}
        players={standings.players}
        startingCapital={standings.race.startingCapital}
        currency={standings.race.currency}
        raceStatus={standings.race.status}
      />
      <SeasonPanels weekly={standings.weekly} awards={standings.awards} />
      <ShortPanel draft={draft} />
    </>
  );
}
