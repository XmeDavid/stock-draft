"use client";
import { useState } from "react";
import type { DraftPlayer, DraftState } from "@/components/DraftBoard";
import SecretChoice from "@/components/SecretChoice";
import { logoUrlForSymbol } from "@/lib/logos";
import { displayNames } from "@/lib/secretReveal";

export type LockShort = (playerId: number, symbol: string) => Promise<void>;

/** The admin's on-behalf lock: one compact list per player who is still missing. */
function ShortForm({ player, draft, onLock, pending, setPending }: {
  player: DraftPlayer; draft: DraftState; onLock: LockShort;
  pending: boolean; setPending: (pending: boolean) => void;
}) {
  const [error, setError] = useState("");
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
      event.preventDefault();
      const symbol = String(new FormData(event.currentTarget).get("symbol"));
      if (!confirm(`Lock ${symbol} as ${player.name}’s short? This cannot be changed.`)) return;
      setError(""); setPending(true);
      try { await onLock(player.id, symbol); } catch (cause) { setError((cause as Error).message); }
      finally { setPending(false); }
    }}>
      <label className="grid min-w-0 max-w-full gap-1 text-sm font-semibold wrap-anywhere">{`Target for ${player.name}`}
        <select name="symbol" required defaultValue="" disabled={pending} className="w-full min-w-0 rounded border bg-white p-2 dark:bg-gray-900">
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

/** A player's own secret short: choose it, then keep it sealed until everyone has locked. */
function OwnShort({ draft, playerId, onLock }: { draft: DraftState; playerId: number; onLock?: LockShort }) {
  const names = displayNames(draft.roster);
  const own = draft.shorts.find((short) => short.playerId === playerId);
  const target = own && draft.picks.find((pick) => pick.playerId === own.targetPlayerId && pick.symbol === own.symbol);
  const symbol = draft.yourShortSymbol;
  const owner = target && names.get(target.playerId);
  return (
    <SecretChoice
      tone="short"
      title={symbol ? "Your short" : "Choose your short"}
      explain={`A bet against a rival’s pick: you gain when it falls and lose when it rises, up to ${draft.perPickAmount.toLocaleString()} ${draft.currency} either way.`}
      groups={draft.roster.filter((rival) => rival.id !== playerId).map((rival) => ({
        id: rival.id, name: names.get(rival.id), color: rival.color, picks: draft.picks.filter((pick) => pick.playerId === rival.id),
      }))}
      sealed={symbol ? { symbol, label: owner ? `${owner}’s ${symbol}` : symbol, name: target?.name ?? symbol, logoUrl: target?.logoUrl ?? logoUrlForSymbol(symbol) } : null}
      sealedLabel="Your short is sealed"
      question={(pick) => `Short ${names.get(pick.playerId)}’s ${pick.symbol}?`}
      onLock={onLock && ((chosen) => onLock(playerId, chosen))}
    />
  );
}

export default function ShortPanel({ draft, onLock, admin = false }: { draft: DraftState; onLock?: LockShort; admin?: boolean }) {
  const [pending, setPending] = useState(false);
  const names = new Map(draft.roster.map((player) => [player.id, player.name]));
  const choosing = draft.status === "drafted" && !draft.mvpRevealed;
  if (choosing && !admin) return draft.yourPlayerId === null ? null : <OwnShort draft={draft} playerId={draft.yourPlayerId} onLock={onLock} />;
  if (!choosing && !draft.shorts.length) return null;
  const pickers = choosing ? draft.roster.filter((player) => !draft.shortPlayerIds.includes(player.id)) : [];

  return (
    <section className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900 dark:bg-rose-950/30">
      <h3 className="font-semibold">{choosing ? "Shorts" : "Shorts revealed"}</h3>
      {onLock && pickers.map((player) => (
        <ShortForm key={player.id} player={player} draft={draft} onLock={onLock} pending={pending} setPending={setPending} />
      ))}
      {draft.shorts.map((short) => (
        <p key={short.playerId} className="rounded-lg bg-white p-3 text-sm dark:bg-gray-900">
          <strong>{names.get(short.playerId)}</strong> shorted {short.targetPlayerId !== null && `${names.get(short.targetPlayerId)}’s `}<strong>{short.symbol}</strong>{short.currentSymbol && ` (now ${short.currentSymbol})`}
        </p>
      ))}
    </section>
  );
}
