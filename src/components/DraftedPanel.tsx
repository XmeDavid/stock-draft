"use client";
import ShortPanel, { type LockShort } from "@/components/ShortPanel";
import type { DraftState } from "@/components/DraftBoard";
import { formatEuropeanDateTime } from "@/lib/dateFormat";

/** Everything between the last pick and the race start: lock an MVP and a short, then the reveal. */
export default function DraftedPanel({ draft, onChooseMvp, onChooseMvpForPlayer, onChooseShort, mvpError, admin = false }: {
  draft: DraftState;
  onChooseMvp?: (symbol: string) => void | Promise<void>;
  onChooseMvpForPlayer?: (playerId: number, symbol: string) => void | Promise<void>;
  onChooseShort?: LockShort;
  mvpError?: string;
  /** Admin variant: show unresolved players and allow on-behalf locks. */
  admin?: boolean;
}) {
  const { roster, picks } = draft;
  return (
    <>
      <div className="rounded-2xl border border-emerald-300 bg-emerald-50/90 p-4 text-sm shadow-sm dark:border-emerald-800 dark:bg-emerald-950/50">
        <span className="font-bold text-emerald-900 dark:text-emerald-100">✓ Draft complete — waiting for start</span>
        {draft.scheduledStartAt && (
          <span className="ml-2 text-gray-600 dark:text-gray-400">
            scheduled for {formatEuropeanDateTime(draft.scheduledStartAt)}
          </span>
        )}
      </div>

      <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold">{draft.mvpRevealed ? "MVPs" : "Choose your MVP"}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Its profit or loss counts 2×, with its value floored at zero.
            </p>
          </div>
          <span className="rounded-full bg-white px-3 py-1 text-sm dark:bg-gray-900">
            {draft.mvpLockedCount}/{roster.length} locked
          </span>
        </div>

        {admin && onChooseMvpForPlayer ? (
          <div className="mt-3 space-y-3">
            {roster.map((player) => {
              const locked = draft.mvpPlayerIds.includes(player.id);
              const playerPicks = picks.filter((pick) => pick.playerId === player.id);
              return (
                <div key={player.id} className="rounded-lg bg-white p-3 dark:bg-gray-900">
                  <div className="flex items-center gap-2">
                    <strong>{player.name}</strong>
                    <span className={`ml-auto text-xs ${locked ? "text-green-600" : "text-amber-700 dark:text-amber-300"}`}>
                      {locked ? "Locked" : "Waiting"}
                    </span>
                  </div>
                  {!locked && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {playerPicks.map((pick) => (
                        <button
                          key={pick.symbol}
                          type="button"
                          className="rounded border px-2 py-1 font-mono text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
                          onClick={() => {
                            if (confirm(`Lock ${pick.symbol} as ${player.name}'s MVP? This cannot be changed.`)) {
                              void onChooseMvpForPlayer(player.id, pick.symbol);
                            }
                          }}
                        >
                          {pick.symbol}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : draft.yourPlayerId === null ? (
          <p className="mt-3 text-sm"><a className="underline" href="/login">Log in</a> to lock your MVP.</p>
        ) : draft.yourMvpSymbol ? (
          <p className="mt-3 font-semibold">
            Your MVP is locked{draft.mvpRevealed ? `: ★ ${draft.yourMvpSymbol}` : " — waiting for the reveal…"}
          </p>
        ) : onChooseMvp ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {picks.filter((pick) => pick.playerId === draft.yourPlayerId).map((pick) => (
              <button
                key={pick.symbol}
                type="button"
                className="rounded-lg border border-amber-300 bg-white p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md dark:border-amber-700 dark:bg-gray-900"
                onClick={() => {
                  if (confirm(`Lock ${pick.symbol} as your MVP? This cannot be changed.`)) {
                    void onChooseMvp(pick.symbol);
                  }
                }}
              >
                <span className="block font-mono font-bold">{pick.symbol}</span>
                <span className="block truncate text-xs text-gray-500">{pick.name}</span>
              </button>
            ))}
          </div>
        ) : null}
        {mvpError && <p className="mt-2 text-sm text-red-600">{mvpError}</p>}

        {draft.mvpRevealed && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {roster.map((player) => {
              const mvp = picks.find((pick) => pick.playerId === player.id && pick.isMvp);
              return (
                <div key={player.id} className="flex items-center gap-3 rounded-lg bg-white p-3 dark:bg-gray-900">
                  <span className="text-xl">★</span>
                  <span className="font-semibold">{player.name}</span>
                  <span className="ml-auto font-mono font-bold">{mvp?.symbol}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ShortPanel draft={draft} onLock={onChooseShort} admin={admin} />
    </>
  );
}
