"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import GameRules, { formatDuration, type RaceRules } from "@/components/GameRules";

/** The rules with the numbers in `rules`; whatever is missing from it is described in general terms. */
export function RulesDetails({ rules }: { rules: RaceRules }) {
  const { currency, picksPerPlayer, perPickAmount, draftBankSeconds, overtimeShotSeconds } = rules;
  const timed = draftBankSeconds !== null;
  return (
    <>
      <GameRules {...{ currency, picksPerPlayer, perPickAmount, draftBankSeconds, overtimeShotSeconds }} open onOpenChange={() => {}} />
      {timed && (
        <section className="rounded-xl border border-indigo-200 p-4 text-sm dark:border-indigo-900">
          <h2 className="font-bold">How overtime works</h2>
          <p className="mt-2">{draftBankSeconds === undefined && "Only a timed draft has overtime. "}The player who has used the least overtime picks next. Ties favor whoever ran out of bank last. Once your turn starts, it is yours until you pick or hit the shot clock.</p>
          <p className="mt-2">{overtimeShotSeconds == null ? "The shot clock limits each overtime turn." : `The shot clock is ${formatDuration(overtimeShotSeconds)} per overtime turn.`} If it expires, you make no pick and the full shot counts toward your overtime. If only you remain, you get another turn.</p>
        </section>
      )}
      <section className="rounded-xl border border-indigo-200 p-4 text-sm dark:border-indigo-900">
        <h2 className="font-bold">What the admin can do</h2>
        <p className="mt-2">Before the draft, the admin can change its settings. During the draft, they can pause it{timed && ", which stops the clock,"} or pick for whoever’s turn it is.</p>
        <p className="mt-2">The admin can also take back the last pick, while the draft is paused or once it is complete. {timed && "Time already used on that turn stays used. "}Picks are final as soon as anyone locks an MVP or a short.</p>
      </section>
    </>
  );
}

export default function RulesPageContent() {
  const [config, setConfig] = useState<RaceRules | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/draft", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<RaceRules>;
      })
      .then((next) => {
        if (!cancelled) setConfig(next);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-8">
      <nav aria-label="Rules navigation">
        <Link href="/" className="text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">
          ← Back to the race
        </Link>
      </nav>
      <h1 className="text-2xl font-bold">Race rules: the draft and your MVP</h1>
      <p>New in 2027: each player also chooses one secret short.</p>

      {failed && (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Could not load this race’s own numbers, so these are the general rules. Reload the page to try again.
        </p>
      )}
      <RulesDetails rules={config ?? {}} />
    </main>
  );
}
