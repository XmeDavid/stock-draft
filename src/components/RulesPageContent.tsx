"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import GameRules from "@/components/GameRules";

type RulesConfig = {
  currency: string;
  picksPerPlayer: number;
  perPickAmount: number;
};

export default function RulesPageContent() {
  const [config, setConfig] = useState<RulesConfig | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/draft", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<RulesConfig>;
      })
      .then((next) => {
        if (!cancelled) setConfig(next);
      })
      .catch((cause) => {
        if (!cancelled) setError(String(cause));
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

      {error ? (
        <p className="rounded border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          Could not load the current race rules: {error}
        </p>
      ) : config ? (
        <>
          <GameRules {...config} open onOpenChange={() => {}} />
          <section className="rounded-xl border border-indigo-200 p-4 text-sm dark:border-indigo-900">
            <h2 className="font-bold">How overtime works</h2>
            <p className="mt-2">The player who has used the least overtime picks next. Ties favor whoever ran out of bank last, then seat order. Once your turn starts, it is yours until you pick or hit the shot clock.</p>
            <p className="mt-2">The default shot clock is 90 seconds. If it expires, you make no pick and the full shot counts toward your overtime. If only you remain, you get another turn. The admin can change the time limits before the draft, pause it, or pick for you.</p>
          </section>
        </>
      ) : (
        <p className="p-8 text-center text-gray-500">Loading the rules…</p>
      )}
    </main>
  );
}
