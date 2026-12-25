"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import AssetLogo from "@/components/AssetLogo";
import StockPicker from "@/components/StockPicker";
import DraftedPanel from "@/components/DraftedPanel";
import type { LockShort } from "@/components/ShortPanel";
import { useSoundSetting, useTurnAlerts, WARNING_MS } from "@/components/useTurnAlerts";
import type { ClockView } from "@/lib/draftClock";
import { nextPlayerId, takenPick } from "@/lib/draftTurn";
import type { IssuerAsset } from "@/lib/issuer";

export type DraftPlayer = { id: number; name: string; username: string; strategy: string; color: string };
export type DraftPick = {
  /** The pick itself: undoing it and picking again gives the same `pickIndex` another id. */
  id: number;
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
  /** Both null in an untimed draft. */
  draftBankSeconds?: number | null;
  overtimeShotSeconds?: number | null;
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

/** The same draft without a pick being checked. Its time banks are from when that pick arrived, so that is their time. */
function withoutCheck(draft: DraftState): DraftState {
  const { clock } = draft;
  return clock?.pending
    ? { ...draft, clock: { ...clock, pending: false, pendingSince: null, serverNow: clock.pendingSince ?? clock.serverNow } } : draft;
}

export function useDraftFeed() {
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [pickError, setPickError] = useState("");
  const feed = useRef({
    issued: 0, newestViewerRequest: 0, viewerRequestFloor: 0, revision: 0, generation: 0, previous: null as DraftState | null,
    /** Polls up to this one were sent before the last pick was refused. */
    refusedAfter: 0,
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
      state.refusedAfter = 0;
      setPickError("");
    }
    state.previous = next;
    // A slow poll can still show the check that has just ended.
    setDraft(request <= state.refusedAfter ? withoutCheck(next) : next);
    return { previous, next, revision: ++state.revision };
  }, []);
  const beginPick = useCallback(() => {
    const generation = feed.current.generation;
    setPickError("");
    return (message: string) => {
      if (generation !== feed.current.generation) return;
      setPickError(message);
      // The check is over: the player can try again without waiting for the next poll to say so.
      feed.current.refusedAfter = feed.current.issued;
      setDraft(held => held && withoutCheck(held));
    };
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

function SoundSwitch() {
  const [on, setOn] = useSoundSetting();
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Turn sounds" title={on ? "Mute turn sounds" : "Turn sounds on"}
      onClick={() => setOn(!on)}
      className="relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/25 bg-white/10 hover:bg-white/20">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" className="fill-current" />
        {on ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="m16 9.5 5 5m0-5-5 5" />}
      </svg>
    </button>
  );
}

/** Pins the clock to the top of what is visible: a phone keyboard can push the page up behind the browser's back. */
function followVisibleTop(node: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const follow = () => {
    const zoomed = viewport.scale > 1.05;
    node.style.top = `${8 + (zoomed ? 0 : Math.max(0, viewport.offsetTop))}px`;
    // With a phone keyboard open, every line the clock gives up is a search result.
    node.toggleAttribute("data-compact", !zoomed && viewport.height < 430);
    node.parentElement?.style.setProperty("--clock-room", `${node.offsetHeight + 16}px`);
  };
  follow();
  viewport.addEventListener("resize", follow);
  viewport.addEventListener("scroll", follow);
  return () => {
    viewport.removeEventListener("resize", follow);
    viewport.removeEventListener("scroll", follow);
  };
}

function ClockBar({ draft, currentPick, remaining, yourTurn, warning, sound, onFindPicker }: {
  draft: DraftState; currentPick: number; remaining: number | null; yourTurn: boolean; warning: boolean; sound: boolean;
  /** Set while the search box is scrolled out of view. */
  onFindPicker?: () => void;
}) {
  const { clock, roster, currentPlayerId, yourPlayerId } = draft;
  const nameOf = (id: number | null) => roster.find(player => player.id === id)?.name;
  const next = nextPlayerId(draft);
  const youAreNext = sound && next !== null && next === yourPlayerId;
  return (
    <section ref={followVisibleTop} aria-label="Draft clock" className={`group sticky top-2 z-40 rounded-2xl bg-gradient-to-br px-4 py-3 text-white data-compact:py-2 shadow-xl transition-colors sm:px-5 sm:py-4 ${
      warning ? "from-red-700 to-rose-600 shadow-red-950/20"
        : yourTurn ? "from-indigo-600 to-fuchsia-700 shadow-indigo-950/20"
        : "from-gray-950 via-indigo-950 to-violet-950 shadow-indigo-950/10"}`}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className={`text-[10px] font-bold uppercase tracking-[0.2em] group-data-compact:hidden sm:text-xs ${yourTurn ? "text-white" : "text-indigo-300"}`}>
            {clock?.paused ? "Draft paused" : warning ? "Hurry up" : "On the clock"}
          </p>
          <p className="truncate text-2xl font-black leading-tight max-[359px]:text-xl sm:text-3xl">{yourTurn ? "Your turn" : nameOf(currentPlayerId) ?? "Draft complete"}</p>
        </div>
        <p className="text-3xl font-black tabular-nums max-[359px]:text-2xl sm:text-4xl" role="timer" aria-label="Current turn time remaining">
          {clock?.paused ? "Paused" : remaining === null ? "Untimed" : duration(remaining)}
        </p>
        {sound && <SoundSwitch />}
      </div>
      <div className={`mt-1 flex min-h-6 items-center justify-between gap-3 text-xs sm:text-sm ${
        clock?.pending || remaining === 0 || onFindPicker ? "" : "group-data-compact:hidden"} ${yourTurn ? "text-white" : "text-indigo-200"}`}>
        {clock?.pending ? <p role="status">Checking ticker…</p>
          : remaining === 0 ? <p role="status">Time&apos;s up</p>
          : onFindPicker ? (
            // The whole bar is the target; only the sound switch sits above it.
            <button type="button" onClick={onFindPicker} className="font-bold underline underline-offset-2 after:absolute after:inset-0 after:rounded-2xl">
              Go to search ↑
            </button>
          ) : <p className="shrink-0 tabular-nums">Pick {currentPick}/{draft.picksPerPlayer} · {draft.perPickAmount.toLocaleString()} {draft.currency}</p>}
        {next !== null && (youAreNext && !yourTurn
          ? <p className="shrink-0 rounded-full bg-amber-300 px-2.5 py-0.5 font-bold text-gray-950">You&apos;re next</p>
          : <p className="min-w-0 truncate">{youAreNext ? "Then you again" : `Next: ${nameOf(next) ?? "—"}${next === currentPlayerId ? " again" : ""}`}</p>)}
      </div>
    </section>
  );
}

function TimeBanks({ draft, columns, remaining }: { draft: DraftState; columns: DraftPlayer[]; remaining: number | null }) {
  const { clock, currentPlayerId } = draft;
  const turnRemaining = clock?.deadline == null ? null : Math.max(0, clock.deadline - clock.serverNow);
  const elapsed = turnRemaining === null || remaining === null ? 0 : Math.max(0, turnRemaining - remaining);
  const playerById = new Map(columns.map(player => [player.id, player]));
  const banks = new Map(clock?.players.map(player => [player.playerId, player]));
  const queue = clock?.overtimeQueue ?? [];
  // The server's queue is the projected order for the *next* turn; whoever is on the clock now goes first.
  const overtimeOrder = clock?.phase === "overtime" && currentPlayerId !== null && queue.includes(currentPlayerId)
    ? [currentPlayerId, ...queue.filter(id => id !== currentPlayerId)] : queue;
  const inMain = columns.filter(player => banks.get(player.id)?.dropNumber == null);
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
      <li key={playerId} className={`flex max-w-full items-center gap-2 rounded-3xl border px-3 py-1 text-sm ${active
        ? "border-white bg-white font-semibold text-gray-950" : "border-white/15 bg-white/5 text-gray-200"}`}>
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: player.color }} />
        <span className="wrap-anywhere">{player.name}{playerId === draft.yourPlayerId ? " (you)" : ""}</span>
        {display && <span className="font-mono tabular-nums">{display}</span>}
      </li>
    );
  }

  return (
    <section aria-label="Time banks" className="rounded-2xl bg-gradient-to-br from-gray-950 via-indigo-950 to-violet-950 p-4 text-white shadow-xl shadow-indigo-950/10 sm:px-5">
      {inMain.length > 0 && <ul aria-label="Main time banks" className="flex flex-wrap gap-2">{inMain.map(player => badge(player.id))}</ul>}
      {(queue.length > 0 || finished.length > 0) && <div className={inMain.length > 0 ? "mt-4 border-t border-white/15 pt-3" : ""}>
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
  // While a pick is being checked the clock stands at the moment it arrived.
  const remaining = draft.clock?.deadline == null ? null : Math.max(0,
    draft.clock.pendingSince !== null ? draft.clock.deadline - draft.clock.pendingSince
      : draft.localDeadline === undefined ? draft.clock.deadline - draft.clock.serverNow
      : draft.localDeadline - Math.max(sampled, draft.clockReceivedAt ?? sampled));

  const byId = new Map(roster.map((p) => [p.id, p]));
  const currentPlayer = draft.currentPlayerId === null ? undefined : byId.get(draft.currentPlayerId);
  const paused = !!draft.clock?.paused;
  // The picker stays through a pause, so a search or a pick that was ready to lock is still there on resume.
  const showPicker = status === "drafting" && currentPlayer !== undefined
    && (adminPick || draft.yourTurn || (paused && draft.yourPlayerId === currentPlayer.id));
  const columns = order.map((id) => byId.get(id)).filter((p): p is DraftPlayer => p !== undefined);
  const byPlayer = new Map(columns.map(player => [player.id, [] as DraftPick[]]));
  for (const pick of [...picks].sort((left, right) => left.pickIndex - right.pickIndex)) byPlayer.get(pick.playerId)?.push(pick);
  const turnSeq = draft.clock?.turnSeq ?? draft.currentPickIndex + 1;

  // An admin may also be a player in this browser, but the admin page only acts for others.
  const playing = !adminPick && status === "drafting" && draft.yourPlayerId !== null && order.includes(draft.yourPlayerId);
  const yourTurn = playing && draft.yourTurn;
  const warning = yourTurn && remaining !== null && remaining <= WARNING_MS;
  useTurnAlerts({ listening: playing, yourTurn, turnSeq, warning, pending: !!draft.clock?.pending || remaining === 0 });

  // Until the reveal a player's own MVP is sealed too: someone may be looking over their shoulder.
  const showMvps = draft.mvpRevealed || adminPick || adminMvp;

  const picker = useRef<HTMLFieldSetElement | null>(null);
  const [pickerHidden, setPickerHidden] = useState(false);
  const attachPicker = useCallback((node: HTMLFieldSetElement) => {
    picker.current = node;
    const watcher = typeof IntersectionObserver === "undefined" ? null
      : new IntersectionObserver(entries => setPickerHidden(!entries.at(-1)!.isIntersecting), { rootMargin: "-110px 0px 0px" });
    watcher?.observe(node);
    return () => { watcher?.disconnect(); picker.current = null; setPickerHidden(false); };
  }, []);
  // A pause takes the focus out of the picker. Hand it back on resume, unless the player is busy elsewhere.
  useEffect(() => {
    if (paused || !yourTurn || document.activeElement !== document.body) return;
    (picker.current?.querySelector<HTMLElement>("[data-lock]") ?? picker.current?.querySelector("input"))?.focus({ preventScroll: true });
  }, [paused, yourTurn]);
  function findPicker() {
    picker.current?.querySelector("input")?.focus({ preventScroll: true });
    picker.current?.scrollIntoView({ block: "start" });
  }
  function takenBy(listings: IssuerAsset[]) {
    const taken = takenPick(listings, picks);
    if (!taken) return null;
    return playing && taken.playerId === draft.yourPlayerId ? "you" : byId.get(taken.playerId)?.name ?? "another player";
  }

  return (
    <div className="space-y-5 [--clock-room:7rem]">
      {status === "drafted" && (
        // Another account in this browser starts with its own secrets sealed and nothing chosen.
        <DraftedPanel key={draft.yourPlayerId} draft={draft} onChooseMvp={onChooseMvp} onChooseMvpForPlayer={onChooseMvpForPlayer}
          onChooseShort={onChooseShort} mvpError={mvpError} admin={adminMvp} />
      )}

      {status === "drafting" && (
        <ClockBar draft={draft} remaining={remaining} currentPick={(byPlayer.get(draft.currentPlayerId ?? -1)?.length ?? 0) + 1}
          yourTurn={yourTurn} warning={warning} sound={playing} onFindPicker={showPicker && !paused && pickerHidden ? findPicker : undefined} />
      )}

      {showPicker && (
        <fieldset disabled={paused || draft.clock?.pending || remaining === 0} ref={attachPicker} className="min-w-0 scroll-mt-(--clock-room) disabled:opacity-60">
          <StockPicker key={turnSeq}
            label={adminPick ? `Pick for ${currentPlayer.name}` : "Your pick — find an asset"}
            onConfirm={symbol => onPick(symbol, turnSeq, currentPlayer.id)} error={pickError} takenBy={takenBy} />
        </fieldset>
      )}
      {!showPicker && pickError && <p className="text-sm text-red-700 dark:text-red-400">{pickError}</p>}

      {status === "drafting" && <TimeBanks draft={draft} columns={columns} remaining={remaining} />}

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
                              {showMvps && pick.isMvp && <span className="mr-1 text-amber-500" title="MVP pick">★</span>}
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
    </div>
  );
}
