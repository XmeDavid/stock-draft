"use client";
import type { Ref } from "react";
import type { DraftState } from "@/components/DraftBoard";
import type Leaderboard from "@/components/Leaderboard";
import FinishBanner from "@/components/FinishBanner";
import SeasonPanels, { SeasonAwards, type Award } from "@/components/SeasonPanels";
import ShortResults from "@/components/ShortResults";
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
  awards: Award[];
};

/**
 * Running: banner, chart, leaderboard, shorts, head-to-head.
 * Finished: result and podium, awards, final standings, shorts, head-to-head, chart.
 */
export default function SeasonView({ standings, draft, refreshing, onRefresh, rootRef }: {
  standings: Standings;
  draft: DraftState;
  refreshing: boolean;
  onRefresh: () => void;
  /** Mounted with the banner; the page uses it to start and stop its season poll. */
  rootRef?: Ref<HTMLElement>;
}) {
  const { race, players } = standings;
  const finished = race.status === "finished";
  return (
    <>
      {finished ? (
        <>
          <FinishBanner players={players} currency={race.currency} endedAt={race.finishedAt ?? race.endAt} rootRef={rootRef} />
          <SeasonAwards awards={standings.awards} />
          <h2 className="mb-2 text-lg font-bold">Final standings</h2>
        </>
      ) : (
        <section ref={rootRef} className="grid gap-3 rounded-2xl bg-gray-900 p-5 text-white tabular-nums shadow-xl sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <p className="text-sm uppercase tracking-widest text-gray-400">Race to year-end</p>
            <p className="mt-1 text-2xl font-black">{race.daysRemaining ?? "—"} {race.daysRemaining === 1 ? "day" : "days"} remaining</p>
          </div>
          <div className="text-left sm:text-right">
            {race.endAt && <time className="block font-mono text-sm text-gray-300">Ends {formatEuropeanDateTime(race.endAt)}</time>}
            {race.status === "running" && (
              <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
                <span className="text-xs text-gray-400">
                  Quotes {race.pricesAsOf ? `updated ${formatEuropeanTime(race.pricesAsOf)}` : "unavailable"}
                  {" · "}auto every {Math.round(race.priceRefreshSeconds / 60)} min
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
      )}
      <StandingsSection
        history={standings.history}
        players={players}
        startingCapital={race.startingCapital}
        currency={race.currency}
        raceStatus={race.status}
      >
        <ShortResults shorts={draft.shorts} players={players} cap={draft.perPickAmount} currency={race.currency} live={!finished} />
        <SeasonPanels weekly={standings.weekly} startedAt={race.startedAt} finished={finished} />
      </StandingsSection>
    </>
  );
}
