"use client";
import { useRef, useState } from "react";
import type { DraftState } from "@/components/DraftBoard";

/** Admin control that takes back the last pick, one at a time. Renders nothing before the first pick. */
export default function UndoPick({ draft, busy, onUndo }: {
  draft: DraftState; busy: boolean; onUndo: (pickIndex: number, label: string) => void;
}) {
  // Holds the pick being confirmed, so a poll that brings another last pick cancels the question.
  const [asked, setAsked] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pick = draft.picks.find(({ pickIndex }) => pickIndex === draft.currentPickIndex - 1);
  if (!pick) return null;

  const name = draft.roster.find(({ id }) => id === pick.playerId)?.name ?? "Unknown player";
  const label = `pick ${pick.pickIndex + 1}: ${name}, ${pick.symbol}`;
  const drafted = draft.status === "drafted";
  const blocked = drafted
    ? draft.mvpLockedCount + draft.shortLockedCount > 0 && "Picks are final now that someone has locked an MVP or a short."
    : draft.clock?.pending ? "A pick is being checked. Wait a moment."
    : !draft.clock?.paused && "Pause the draft first to undo a pick.";
  const id = `${pick.pickIndex}:${pick.playerId}:${pick.symbol}`;
  const confirming = !blocked && asked === id;

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button ref={trigger} type="button" disabled={busy || !!blocked} aria-expanded={confirming}
          aria-describedby={blocked ? "undo-blocked" : undefined} onClick={() => setAsked(confirming ? null : id)}
          className="min-w-0 max-w-full break-words rounded border px-3 py-2 text-left hover:bg-gray-50 disabled:opacity-50 dark:hover:bg-gray-800">
          Undo {label}
        </button>
        {blocked && <p id="undo-blocked" className="text-gray-600 dark:text-gray-400">{blocked}</p>}
      </div>
      {confirming && (
        <div role="group" aria-label={`Confirm undo of ${label}`}
          className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
          <p className="break-words">
            <strong>{pick.symbol}</strong> becomes free again and <strong>{name}</strong> is back on the clock. The time already
            used on that turn stays spent. {drafted ? "The draft reopens, paused." : "Any timeouts since then are undone too. The draft stays paused."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => { setAsked(null); onUndo(pick.pickIndex, label); }}
              className="rounded bg-red-600 px-3 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-50">
              Undo this pick
            </button>
            <button type="button" autoFocus onClick={() => { setAsked(null); trigger.current?.focus(); }}
              className="rounded border px-3 py-2 hover:bg-white dark:hover:bg-gray-800">
              Keep it
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
