"use client";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import AssetLogo from "@/components/AssetLogo";
import StockPicker from "@/components/StockPicker";
import ShortPanel, { type LockShort } from "@/components/ShortPanel";
import { formatEuropeanDateTime } from "@/lib/dateFormat";
import type { ClockView } from "@/lib/draftClock";

export type DraftPlayer = { id: number; name: string; username: string; strategy: string; color: string };
export type DraftPick = {
  pickIndex: number;
  playerId: number;
  symbol: string;
  name: string;
  type: string;
  logoUrl: string;
  isMvp: boolean;
};

export type DraftState = {
  snapshotAt: number;
  raceName: string;
  currency: string;
  status: string;
  roster: DraftPlayer[];
  order: number[];
  clock: ClockView | null;
  localDeadline?: number;
  clockReceivedAt?: number;
  currentPickIndex: number;
  currentPlayerId: number | null;
  yourPlayerId: number | null;
  yourTurn: boolean;
  picksPerPlayer: number;
  perPickAmount: number;
  scheduledStartAt: string | null;
  endAt: string | null;
  /** Server-computed whole days until the race ends; null without an end date. */
  daysRemaining: number | null;
  /** Server-computed current matchup week; null before the race starts. */
  matchupWeek: number | null;
  mvpLockedCount: number;
  mvpPlayerIds: number[];
  mvpRevealed: boolean;
  yourMvpSymbol: string | null;
  shortLockedCount: number;
  shortPlayerIds: number[];
  yourShortSymbol: string | null;
  shorts: { playerId: number; targetPlayerId: number | null; symbol: string; currentSymbol?: string }[];
  picks: DraftPick[];
};

function sameTurn(previous: DraftState | null, next: DraftState) {
  return previous?.status === next.status && previous.yourPlayerId === next.yourPlayerId &&
    previous.clock?.turnSeq === next.clock?.turnSeq && previous.clock?.paused === next.clock?.paused &&
    previous.clock?.turnStartedAt === next.clock?.turnStartedAt;
}

export function receiveDraft(draft: DraftState, previous: DraftState | null = null, receivedAt = performance.now()): DraftState {
  if (draft.clock?.deadline == null) return draft;
  const estimate = receivedAt + Math.max(0, draft.clock.deadline - draft.clock.serverNow);
  const prior = sameTurn(previous, draft) ? previous?.localDeadline : undefined;
  return { ...draft, clockReceivedAt: receivedAt, localDeadline: Math.min(estimate, prior ?? Infinity) };
}

export function useDraftFeed() {
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [pickError, setPickError] = useState("");
  const feed = useRef({
    issued: 0, newestViewerRequest: 0, viewerRequestFloor: 0, revision: 0, generation: 0, previous: null as DraftState | null,
  });
  const poll = useCallback(async (fetchDraft: () => Promise<DraftState>) => {
    const state = feed.current;
    const request = ++state.issued;
    const incoming = await fetchDraft();
    if (request < state.viewerRequestFloor) return null;
    const changedViewer = state.previous !== null && state.previous.yourPlayerId !== incoming.yourPlayerId;
    if (changedViewer) {
      if (request < state.newestViewerRequest) return null;
      state.viewerRequestFloor = state.newestViewerRequest + 1;
    }
    state.newestViewerRequest = Math.max(state.newestViewerRequest, request);
    const previous = changedViewer ? null : state.previous;
    if (previous && incoming.snapshotAt <= previous.snapshotAt) return null;
    const next = receiveDraft(incoming, previous);
    if (!sameTurn(previous, next)) {
      state.generation++;
      setPickError("");
    }
    state.previous = next;
    setDraft(next);
    return { previous, next, revision: ++state.revision };
  }, []);
  const beginPick = useCallback(() => {
    const generation = feed.current.generation;
    setPickError("");
    return (message: string) => { if (generation === feed.current.generation) setPickError(message); };
  }, []);
  return { draft, poll, pickError, beginPick };
}

let sampledAt = 0;
function subscribeTime(notify: () => void) {
  const tick = () => { sampledAt = performance.now(); notify(); };
  tick();
  const timer = window.setInterval(tick, 200);
  return () => window.clearInterval(timer);
}
const readTime = () => sampledAt;
const initialTime = () => 0;
const noTimer = () => () => {};

function duration(ms: number, used = false) {
  const seconds = used ? Math.floor(ms / 1000) : Math.ceil(Math.max(0, ms) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function ClockBar({ draft, columns, currentPick, remaining }: {
  draft: DraftState; columns: DraftPlayer[]; currentPick: number; remaining: number | null;
}) {
  const { clock, currentPlayerId } = draft;
  const turnRemaining = clock?.deadline == null ? null : Math.max(0, clock.deadline - clock.serverNow);
  const elapsed = turnRemaining === null || remaining === null ? 0 : Math.max(0, turnRemaining - remaining);
  const playerById = new Map(columns.map(player => [player.id, player]));
  const banks = new Map(clock?.players.map(player => [player.playerId, player]));
  const queue = clock?.overtimeQueue ?? [];
  // The server's queue is the projected order for the *next* turn; whoever is on the clock now goes first.
  const overtimeOrder = clock?.phase === "overtime" && currentPlayerId !== null && queue.includes(currentPlayerId)
    ? [currentPlayerId, ...queue.filter(id => id !== currentPlayerId)] : queue;
  const finished = clock?.players.filter(player => player.dropNumber !== null && player.picksMade === draft.picksPerPlayer) ?? [];

  function badge(playerId: number) {
    const player = playerById.get(playerId);
    if (!player) return null;
    const balance = banks.get(playerId);
    const active = playerId === currentPlayerId;
    let display: string | null = null;
    if (balance?.dropNumber != null) {
      const live = active && turnRemaining !== null ? Math.min(elapsed, turnRemaining) : 0;
      display = `-${duration(balance.overtimeMs + live, true)}`;
    } else if (balance?.bankMs != null) display = duration(balance.bankMs - (active ? elapsed : 0));
    return (
      <li key={playerId} className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${active
        ? "border-white bg-white font-semibold text-gray-950" : "border-white/15 bg-white/5 text-gray-200"}`}>
        <span className="h-2 w-2 rounded-full" style={{ background: player.color }} />
        {player.name}{playerId === draft.yourPlayerId ? " (you)" : ""}
        {display && <span className="font-mono tabular-nums">{display}</span>}
      </li>
    );
  }

  return (
    <section aria-label="Draft clock" className="rounded-2xl bg-gradient-to-br from-gray-950 via-indigo-950 to-violet-950 p-5 text-white shadow-xl shadow-indigo-950/10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-indigo-300">{clock?.paused ? "Draft paused" : "On the clock"}</p>
          <p className="mt-1 text-2xl font-black">{playerById.get(currentPlayerId ?? -1)?.name ?? "Draft complete"}</p>
          <p className="mt-1 text-sm text-indigo-200">Pick {currentPick}/{draft.picksPerPlayer} · {draft.perPickAmount.toLocaleString()} {draft.currency}</p>
          {clock?.pending ? <p role="status">Checking ticker…</p> : remaining === 0 && <p role="status">Time&apos;s up</p>}
        </div>
        <p className="text-3xl font-black tabular-nums sm:text-4xl" role="timer" aria-label="Current turn time remaining">
          {clock?.paused ? "Paused" : remaining === null ? "Untimed" : duration(remaining)}
        </p>
      </div>
      <ul aria-label="Main time banks" className="mt-4 flex flex-wrap gap-2">
        {columns.filter(player => banks.get(player.id)?.dropNumber == null).map(player => badge(player.id))}
      </ul>
      {(queue.length > 0 || finished.length > 0) && <div className="mt-4 border-t border-white/15 pt-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">Overtime · turn order</h3>
        <p className="mt-1 text-xs text-indigo-200">Times show overtime used. Least used picks next.</p>
        <ol className="mt-2 flex flex-wrap gap-2">{overtimeOrder.map(badge)}</ol>
        {finished.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-indigo-200">
          Finished <ul className="flex flex-wrap gap-2">{finished.map(player => badge(player.playerId))}</ul>
        </div>}
      </div>}
    </section>
  );
}

export default function DraftBoard({
  draft, onPick, onChooseMvp, onChooseMvpForPlayer, onChooseShort, pickError, mvpError, adminPick = false, adminMvp = false,
}: {
  draft: DraftState;
  onChooseShort?: LockShort;
  onPick: (symbol: string, turnSeq: number, playerId: number) => void | Promise<void>;
  onChooseMvp?: (symbol: string) => void | Promise<void>;
  onChooseMvpForPlayer?: (playerId: number, symbol: string) => void | Promise<void>;
  pickError?: string;
  mvpError?: string;
  /** Admin variant: the pick form stays visible for whoever is on the clock. */
  adminPick?: boolean;
  /** Admin variant: show unresolved players and allow an on-behalf MVP lock. */
  adminMvp?: boolean;
}) {
  const { order, roster, picks, picksPerPlayer, status } = draft;
  const sampled = useSyncExternalStore(draft.localDeadline === undefined ? noTimer : subscribeTime, readTime, initialTime);
  const remaining = draft.clock?.deadline == null ? null : Math.max(0, draft.localDeadline === undefined
    ? draft.clock.deadline - draft.clock.serverNow : draft.localDeadline - Math.max(sampled, draft.clockReceivedAt ?? sampled));

  const byId = new Map(roster.map((p) => [p.id, p]));
  const currentPlayer = draft.currentPlayerId === null ? undefined : byId.get(draft.currentPlayerId);
  const canPick = !draft.clock?.paused && (adminPick ? status === "drafting" && currentPlayer !== undefined : draft.yourTurn);
  const columns = order.map((id) => byId.get(id)).filter((p): p is DraftPlayer => p !== undefined);
  const byPlayer = new Map(columns.map(player => [player.id, [] as DraftPick[]]));
  for (const pick of [...picks].sort((left, right) => left.pickIndex - right.pickIndex)) byPlayer.get(pick.playerId)?.push(pick);
  const turnSeq = draft.clock?.turnSeq ?? draft.currentPickIndex + 1;

  return (
    <div className="space-y-5">
      {status === "drafted" && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50/90 p-4 text-sm shadow-sm dark:border-emerald-800 dark:bg-emerald-950/50">
          <span className="font-bold text-emerald-900 dark:text-emerald-100">✓ Draft complete — waiting for start</span>
          {draft.scheduledStartAt && (
            <span className="ml-2 text-gray-600 dark:text-gray-400">
              scheduled for {formatEuropeanDateTime(draft.scheduledStartAt)}
            </span>
          )}
        </div>
      )}

      {status === "drafting" && (
        <ClockBar draft={draft} columns={columns} remaining={remaining} currentPick={(byPlayer.get(draft.currentPlayerId ?? -1)?.length ?? 0) + 1} />
      )}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900/80">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr>
              <th className="border-b border-gray-200 p-2 text-left font-normal text-gray-500 dark:border-gray-700">
                Pick
              </th>
              {columns.map((p) => (
                <th key={p.id}
                  className="border-b border-gray-200 p-3 text-left font-semibold dark:border-gray-700">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: picksPerPlayer }, (_, r) => (
              <tr key={r}>
                <td className="border-b border-gray-100 p-2 text-gray-500 dark:border-gray-800">{r + 1}</td>
                {columns.map((p) => {
                  const playerPicks = byPlayer.get(p.id)!;
                  const pick = playerPicks[r];
                  const isCurrent = status === "drafting" && p.id === draft.currentPlayerId && r === playerPicks.length;
                  return (
                    <td key={p.id}
                      className={`border-b border-gray-100 p-3 dark:border-gray-800 ${
                        isCurrent ? "bg-indigo-50 ring-2 ring-inset ring-indigo-400 dark:bg-indigo-950/40" : ""
                      }`}>
                      {pick ? (
                        <div className="flex items-center gap-2.5">
                          <AssetLogo src={pick.logoUrl} symbol={pick.symbol} name={pick.name} size={36} color={p.color} />
                          <span className="min-w-0">
                            <span className="block font-mono font-semibold">
                              {pick.isMvp && <span className="mr-1 text-amber-500" title="MVP pick">★</span>}
                              {pick.symbol}
                            </span>
                            <span className="block max-w-36 truncate text-xs text-gray-500">{pick.name}</span>
                          </span>
                        </div>
                      ) : (
                        <span className="text-gray-300 dark:text-gray-600">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canPick && currentPlayer && (
        <fieldset disabled={draft.clock?.pending || remaining === 0} className="min-w-0 disabled:opacity-60">
          <StockPicker key={turnSeq}
            label={adminPick ? `Pick for ${currentPlayer?.name}` : "Your pick — find an asset"}
            onConfirm={symbol => onPick(symbol, turnSeq, currentPlayer.id)} error={pickError} />
        </fieldset>
      )}
      {!canPick && pickError && <p className="text-sm text-red-600">{pickError}</p>}

      {status === "drafted" && (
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

          {adminMvp && onChooseMvpForPlayer ? (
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
      )}
      {status === "drafted" && <ShortPanel draft={draft} onLock={onChooseShort} admin={adminMvp} />}
    </div>
  );
}
