"use client";
import SecretChoice from "@/components/SecretChoice";
import { ReplayButton, RevealedList } from "@/components/SecretsReveal";
import ShortPanel, { type LockShort } from "@/components/ShortPanel";
import type { DraftState } from "@/components/DraftBoard";
import { formatEuropeanDateTime } from "@/lib/dateFormat";
import { buildReveal } from "@/lib/secretReveal";

type LockMvpFor = (playerId: number, symbol: string) => void | Promise<void>;

/** Everything between the last pick and the race start: lock an MVP and a short, then the reveal. */
export default function DraftedPanel({ draft, onChooseMvp, onChooseMvpForPlayer, onChooseShort, mvpError, admin = false }: {
  draft: DraftState;
  onChooseMvp?: (symbol: string) => void | Promise<void>;
  onChooseMvpForPlayer?: LockMvpFor;
  onChooseShort?: LockShort;
  mvpError?: string;
  /** Admin variant: show unresolved players and allow on-behalf locks. */
  admin?: boolean;
}) {
  const me = admin ? undefined : draft.roster.find((player) => player.id === draft.yourPlayerId);
  const mvp = draft.picks.find((pick) => pick.playerId === me?.id && pick.symbol === draft.yourMvpSymbol);
  return (
    <>
      <Progress draft={draft} admin={admin} playing={me !== undefined} />
      {!draft.mvpRevealed && me && (
        <SecretChoice
          tone="mvp"
          title={mvp ? "Your MVP" : "Choose your MVP"}
          explain="The pick you believe in most: its profit or loss counts double, and its value never goes below zero."
          groups={[{ id: me.id, color: me.color, picks: draft.picks.filter((pick) => pick.playerId === me.id) }]}
          sealed={mvp ? { ...mvp, label: mvp.symbol } : null}
          sealedLabel="Your MVP is sealed"
          question={(pick) => `Make ${pick.symbol} your MVP?`}
          onLock={onChooseMvp}
          error={mvpError}
        />
      )}
      {!draft.mvpRevealed && admin && onChooseMvpForPlayer && <AdminMvps draft={draft} onLock={onChooseMvpForPlayer} error={mvpError} />}
      {!draft.mvpRevealed && <ShortPanel draft={draft} onLock={onChooseShort} admin={admin} />}
    </>
  );
}

/** What is left to do and how far the group is. To players it only ever gives counts, never who is missing. */
function Progress({ draft, admin, playing }: { draft: DraftState; admin: boolean; playing: boolean }) {
  const scenes = buildReveal(draft);
  const mvpDone = draft.yourMvpSymbol !== null;
  const shortDone = draft.yourShortSymbol !== null;
  const left = Number(!mvpDone) + Number(!shortDone);
  const title = draft.mvpRevealed ? "The secrets are out"
    : !playing ? "Two secrets each"
    : ["Your secrets are sealed", "One secret to go", "Two secrets to go"][left];
  const text = draft.mvpRevealed ? "Everyone’s MVP and short are on the table. Next up: the race."
    : playing && left === 0 ? "Nothing left to do. The reveal plays here as soon as the last secret is locked."
    : "Every player locks one MVP and one short. When the last one is in, all of them are revealed at once.";
  const seat = new Map(draft.order.map((id, index) => [id, index]));
  return (
    <section aria-label="Draft complete" className="rounded-2xl bg-gradient-to-br from-gray-950 via-indigo-950 to-violet-950 p-5 text-white shadow-xl shadow-indigo-950/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-indigo-300">Draft complete</p>
          <h2 className="mt-1 text-2xl font-black">{title}</h2>
        </div>
        {scenes && !admin && <ReplayButton />}
      </div>
      <p className="mt-1 text-sm text-indigo-200">{text}</p>
      {draft.scheduledStartAt && (
        <p className="mt-1 text-sm text-indigo-200">
          The race starts {formatEuropeanDateTime(draft.scheduledStartAt)}{draft.mvpRevealed ? "." : ", once everyone has locked."}
        </p>
      )}
      {draft.mvpRevealed ? scenes && (
        <div className="mt-4"><RevealedList scenes={[...scenes].sort((a, b) => (seat.get(a.playerId) ?? 0) - (seat.get(b.playerId) ?? 0))} /></div>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Tally glyph="★" label="MVP" plural="MVPs" done={playing ? mvpDone : null} count={draft.mvpLockedCount} total={draft.roster.length} />
          <Tally glyph="▼" label="short" plural="Shorts" done={playing ? shortDone : null} count={draft.shortLockedCount} total={draft.roster.length} />
        </div>
      )}
      {!draft.mvpRevealed && !playing && !admin && (
        <p className="mt-4 text-sm">Playing? <a className="font-semibold underline" href="/login">Log in</a> to lock yours.</p>
      )}
    </section>
  );
}

function Tally({ glyph, label, plural, done, count, total }: {
  glyph: string; label: string; plural: string;
  /** The viewer's own choice; null for someone who is not playing. */
  done: boolean | null; count: number; total: number;
}) {
  return (
    <div className={`rounded-xl border p-3 text-sm ${done === false ? "border-amber-300/70 bg-amber-300/10" : "border-white/15 bg-white/5"}`}>
      <p className="flex items-center justify-between gap-2 font-semibold">
        <span><span aria-hidden="true">{glyph} </span>{done === null ? plural : `Your ${label}`}</span>
        {done === true && <span className="text-emerald-300">✓ Locked</span>}
        {done === false && <a href={`#secret-${label.toLowerCase()}`} className="text-amber-200 underline">Choose</a>}
      </p>
      <div className="mt-2 flex items-center gap-2 text-xs text-indigo-200">
        <span className="flex flex-1 gap-1" aria-hidden="true">
          {Array.from({ length: total }, (_, index) => <span key={index} className={`h-1.5 flex-1 rounded-full ${index < count ? "bg-indigo-300" : "bg-white/15"}`} />)}
        </span>
        <span className="tabular-nums">{count} of {total} players locked</span>
      </div>
    </div>
  );
}

function AdminMvps({ draft, onLock, error }: { draft: DraftState; onLock: LockMvpFor; error?: string }) {
  return (
    <section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
      <h3 className="font-semibold">MVPs</h3>
      {draft.roster.map((player) => {
        const locked = draft.mvpPlayerIds.includes(player.id);
        return (
          <div key={player.id} className="rounded-lg bg-white p-3 dark:bg-gray-900">
            <div className="flex items-center gap-2">
              <strong className="min-w-0 wrap-anywhere">{player.name}</strong>
              <span className={`ml-auto text-xs ${locked ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-300"}`}>
                {locked ? "Locked" : "Waiting"}
              </span>
            </div>
            {!locked && (
              <div className="mt-2 flex flex-wrap gap-2">
                {draft.picks.filter((pick) => pick.playerId === player.id).map((pick) => (
                  <button
                    key={pick.symbol}
                    type="button"
                    className="rounded border px-2 py-1 font-mono text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
                    onClick={() => {
                      if (confirm(`Lock ${pick.symbol} as ${player.name}'s MVP? This cannot be changed.`)) void onLock(player.id, pick.symbol);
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
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  );
}
