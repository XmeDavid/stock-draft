"use client";
import { useState } from "react";
import type { DraftPlayer, DraftState } from "@/components/DraftBoard";

export type LockShort = (playerId: number, symbol: string) => Promise<void>;

function ShortForm({ player, draft, admin, onLock, pending, setPending }: {
  player: DraftPlayer; draft: DraftState; admin: boolean; onLock: LockShort;
  pending: boolean; setPending: (pending: boolean) => void;
}) {
  const [error, setError] = useState("");
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
      event.preventDefault();
      const symbol = String(new FormData(event.currentTarget).get("symbol"));
      if (!confirm(`Lock ${symbol} as ${admin ? `${player.name}’s` : "your"} short? This cannot be changed.`)) return;
      setError(""); setPending(true);
      try { await onLock(player.id, symbol); } catch (cause) { setError((cause as Error).message); }
      finally { setPending(false); }
    }}>
      <label className="grid gap-1 text-sm font-semibold">{admin ? `Target for ${player.name}` : "Target"}
        <select name="symbol" required defaultValue="" disabled={pending} className="rounded border bg-white p-2 dark:bg-gray-900">
          <option value="" disabled>Select another player’s pick</option>
          {draft.roster.filter((owner) => owner.id !== player.id).map((owner) => (
            <optgroup key={owner.id} label={owner.name}>
              {draft.picks.filter((pick) => pick.playerId === owner.id).map((pick) => (
                <option key={pick.pickIndex} value={pick.symbol}>{pick.symbol} · {pick.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <button disabled={pending} className="rounded bg-rose-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Lock short</button>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

export default function ShortPanel({ draft, onLock, admin = false }: { draft: DraftState; onLock?: LockShort; admin?: boolean }) {
  const [pending, setPending] = useState(false);
  const names = new Map(draft.roster.map((player) => [player.id, player.name]));
  const choosing = draft.status === "drafted" && !draft.mvpRevealed;
  const pickers = choosing ? draft.roster.filter((player) => admin
    ? !draft.shortPlayerIds.includes(player.id) : player.id === draft.yourPlayerId && !draft.yourShortSymbol) : [];
  if (!choosing && !draft.shorts.length) return null;

  return (
    <section className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900 dark:bg-rose-950/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{choosing ? "Choose your short" : "Shorts revealed"}</h3>
        {choosing && <span className="rounded-full bg-white px-3 py-1 text-sm dark:bg-gray-900">{draft.shortLockedCount}/{draft.roster.length} locked</span>}
      </div>
      {choosing && <p className="text-sm">Choose a rival’s pick. You gain when it falls and lose when it rises, up to {draft.perPickAmount.toLocaleString()} {draft.currency} either way. Both secrets reveal together.</p>}
      {choosing && !admin && draft.yourPlayerId === null && <a className="text-sm underline" href="/login">Log in to lock your short.</a>}
      {onLock && pickers.map((player) => (
        <ShortForm key={player.id} player={player} draft={draft} admin={admin} onLock={onLock} pending={pending} setPending={setPending} />
      ))}
      {draft.shorts.map((short) => (
        <p key={short.playerId} className="rounded-lg bg-white p-3 text-sm dark:bg-gray-900">
          <strong>{names.get(short.playerId)}</strong> shorted {short.targetPlayerId !== null && `${names.get(short.targetPlayerId)}’s `}<strong>{short.symbol}</strong>{short.currentSymbol && ` (now ${short.currentSymbol})`}
        </p>
      ))}
    </section>
  );
}
