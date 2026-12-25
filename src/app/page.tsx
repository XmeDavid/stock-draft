"use client";
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { PageSkeleton, Placeholder, SeasonSkeleton } from "@/components/Skeletons";
import DraftBoard, { useDraftFeed, type DraftState } from "@/components/DraftBoard";
import GameRules from "@/components/GameRules";
import PickReveal from "@/components/PickReveal";
import ProfilePanel from "@/components/ProfilePanel";
import SecretsReveal from "@/components/SecretsReveal";
import SeasonView, { type Standings } from "@/components/SeasonView";
import { formatEuropeanDate, formatEuropeanDateTime } from "@/lib/dateFormat";
import { pollEvery, retryUntilDone } from "@/lib/polling";
import { endToday, sessionDay } from "@/lib/todayChange";

async function getJson<T>(url: string): Promise<T> {
  // A request that never answers counts as failed, so the next try can start.
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

/** A minute poll that runs just past midnight is not a tab left open overnight. */
const HELD_MS = 60 * 60_000;
const localDay = (time: number) => sessionDay(time / 1000, -new Date(time).getTimezoneOffset() * 60);

export default function Home() {
  const { draft, poll, pickError, beginPick } = useDraftFeed();
  const [standings, setStandings] = useState<Standings | null>(null);
  const standingsFeed = useRef({ issued: 0, applied: 0, receivedAt: 0, loading: null as Promise<void> | null });
  const [loadFailed, setLoadFailed] = useState(false);
  const [mvpError, setMvpError] = useState("");
  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [revealPick, setRevealPick] = useState<DraftState["picks"][number] | null>(null);
  const dismissReveal = useCallback(() => setRevealPick(null), []);

  /** Shows the answer unless a later request was already shown. */
  const getStandings = useCallback(async (query = "") => {
    const feed = standingsFeed.current;
    const request = ++feed.issued;
    const next = await getJson<Standings>(`/api/standings${query}`);
    if (request > feed.applied) {
      feed.applied = request;
      feed.receivedAt = Date.now();
      setStandings(next);
    }
    return next;
  }, []);

  // The server answers with its saved quotes at once. When it is fetching newer ones behind
  // them, a second request waits for those, so they appear the moment they are in.
  const loadStandings = useCallback(() => {
    const feed = standingsFeed.current;
    // A tab left open overnight must not call yesterday's change "today" while it waits.
    const heldFrom = localDay(feed.receivedAt);
    if (feed.receivedAt > 0 && Date.now() - feed.receivedAt > HELD_MS && heldFrom < localDay(Date.now())) {
      setStandings((held) => held && { ...held, players: endToday(held.players, heldFrom) });
    }
    feed.loading ??= (async () => {
      const { race } = await getStandings();
      if (!race.pricesRefreshing) return;
      setRefreshingPrices(true);
      try {
        await getStandings("?wait=1");
      } catch {
        // The saved quotes stay on screen; the minute poll tries again.
      } finally {
        setRefreshingPrices(false);
      }
    })().finally(() => { feed.loading = null; });
    return feed.loading;
  }, [getStandings]);

  // The draft payload is committed immediately so the page shell paints fast;
  // the season area shows skeletons until the slower standings fetch lands.
  const loadDraft = useCallback(async () => {
    const accepted = await poll(() => getJson<DraftState>("/api/draft"));
    if (!accepted) return;
    const { next, previous } = accepted;
    if (!previous) setMvpError(""); // It was said to the account that was here before.
    // Drop an unseen reveal on your turn, or it would pop up late when your turn is paused or times out.
    if (next.yourTurn) setRevealPick(null);
    else if (previous && next.picks.length > previous.picks.length && next.status === "drafting") {
      setRevealPick(next.picks.at(-1) ?? null);
    }
    if (next.status === "running" || next.status === "finished") await loadStandings();
    else setStandings(null); // A reset race must not start again with the old standings on screen.
  }, [loadStandings, poll]);

  const loadOnMount = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    return retryUntilDone(loadDraft, () => setLoadFailed(true));
  }, [loadDraft]);

  const watchRulesHash = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const syncRulesHash = () => {
      if (window.location.hash === "#rules") setRulesOpen(true);
    };
    const timer = window.setTimeout(syncRulesHash, 0);
    window.addEventListener("hashchange", syncRulesHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", syncRulesHash);
    };
  }, []);

  const hasStandings = standings !== null;
  const watchDraft = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const needsPoll =
      draft?.status === "registration" ||
      draft?.status === "drafting" ||
      draft?.status === "drafted" ||
      ((draft?.status === "running" || draft?.status === "finished") && !hasStandings);
    if (!needsPoll) {
      // Who is logged in may have changed in another tab. Do not leave that to the season's minute poll.
      const onReturn = () => { if (!document.hidden) void loadDraft().catch(() => {}); };
      document.addEventListener("visibilitychange", onReturn);
      return () => document.removeEventListener("visibilitychange", onReturn);
    }
    // Until the race runs, a hidden tab must keep polling: the draft can start, or an undone pick
    // can reopen it, and it may be this player's turn.
    return pollEvery(() => loadDraft().catch(() => {}), draft?.status === "registration" ? 3000 : 2000,
      { whileHidden: draft?.status !== "running" && draft?.status !== "finished" });
  }, [draft?.status, hasStandings, loadDraft]);

  // The quote endpoint caches prices for five minutes, but a lightweight
  // minute poll keeps snapshots, countdowns, and a newly finished season from
  // requiring a manual reload.
  const standingsStatus = standings?.race.status;
  const watchSeason = useCallback((node: HTMLElement | null) => {
    if (!node || draft?.status !== "running") return;
    // Transient errors keep the last good standings visible. Standings that are no longer
    // running are ahead of the draft state, so that is what needs loading soon. The draft state
    // also says who is logged in, which another tab may have changed.
    return pollEvery(() => loadDraft().catch(() => {}), standingsStatus === "running" ? 60_000 : 3000);
  }, [draft?.status, standingsStatus, loadDraft]);

  async function refreshPrices() {
    setRefreshingPrices(true);
    try {
      await getStandings("?refresh=1");
    } catch {
      // The quotes on screen keep their own time, which shows they are not new.
    } finally {
      setRefreshingPrices(false);
    }
  }

  const onPick = useCallback(async (symbol: string, turnSeq: number) => {
    const reportError = beginPick();
    const reload = () => loadDraft().catch(() => {});
    try {
      const response = await fetch("/api/draft/pick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, turnSeq }),
        // The server refuses a pick whose check took over 15 seconds, so by now an answer is not coming.
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return await reload();
      reportError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `Pick failed (HTTP ${response.status})`);
    } catch {
      reportError("The server did not answer. If your pick does not show up, check your connection and lock it again.");
    }
    // Not awaited: the turn's clock is running, and a slow reload must not keep the lock from the player.
    void reload();
  }, [beginPick, loadDraft]);

  const viewer = draft?.yourPlayerId;
  const onChooseMvp = useCallback(async (symbol: string) => {
    setMvpError("");
    try {
      const response = await fetch("/api/draft/mvp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, playerId: viewer }),
      });
      if (!response.ok) {
        setMvpError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `MVP selection failed (HTTP ${response.status})`);
      }
    } catch (cause) {
      setMvpError(String(cause));
    }
    await loadDraft().catch(() => {});
  }, [loadDraft, viewer]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    await loadDraft().catch(() => {});
  }

  async function onChooseShort(playerId: number, symbol: string) {
    const response = await fetch("/api/draft/short", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol, playerId }) });
    if (!response.ok) throw new Error((await response.json()).error ?? "Could not lock your short");
    await loadDraft();
  }

  if (!draft) {
    return (
      <div className="contents" ref={loadOnMount}>
        {loadFailed ? (
          <main role="alert" className="mx-auto flex w-full max-w-md flex-col items-center gap-2 p-8 pt-24 text-center">
            <h1 className="text-2xl font-bold">Can’t reach the league</h1>
            <p className="text-sm text-gray-500">Still trying. This page will open by itself as soon as it answers.</p>
          </main>
        ) : <PageSkeleton />}
      </div>
    );
  }

  const loggedIn = draft.yourPlayerId !== null;
  const me = loggedIn ? draft.roster.find((player) => player.id === draft.yourPlayerId) : undefined;
  const inSeason = draft.status === "running" || draft.status === "finished";
  const showInlineRules = !loggedIn && draft.status === "registration";

  return (
    // `body` is a flex column: w-full stops content from setting this width, min-w-0 lets it shrink.
    <main ref={watchDraft} className="mx-auto w-full min-w-0 max-w-5xl space-y-6 p-4 sm:p-8">
      <header ref={watchRulesHash} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/70 bg-white/75 p-4 shadow-sm backdrop-blur dark:border-white/10 dark:bg-gray-950/65 sm:p-5">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.22em] text-indigo-600 dark:text-indigo-400">Office stock league</p>
          <h1 className="text-2xl font-bold">{standings?.race.name ?? draft.raceName}</h1>
          {/* Tabular digits keep the date the same width as its loading placeholder. */}
          <p className="text-sm text-gray-500 tabular-nums">
            {inSeason && !standings
              ? <Placeholder>{`Started 00/00/0000 · ${(draft.picksPerPlayer * draft.perPickAmount).toLocaleString()} ${draft.currency} each`}</Placeholder>
              : inSeason && standings?.race.startedAt
              ? `Started ${formatEuropeanDate(standings.race.startedAt)} · ${standings.race.startingCapital.toLocaleString()} ${standings.race.currency} each`
              : draft.status === "registration"
                ? "Race is forming"
                : draft.status === "drafting"
                  ? "Draft in progress"
                  : "Draft complete"}
          </p>
        </div>
        {/* One line on most phones; the smallest wrap whole buttons, not their words. */}
        <div className="flex flex-wrap items-center gap-2 text-sm whitespace-nowrap sm:gap-3">
          {showInlineRules ? (
            <button
              type="button"
              onClick={() => {
                setRulesOpen(true);
                window.requestAnimationFrame(() => {
                  document.getElementById("rules")?.scrollIntoView({ behavior: "smooth", block: "start" });
                });
              }}
              className="cursor-pointer rounded border px-2 py-2 font-semibold hover:bg-gray-50 dark:hover:bg-gray-800 sm:px-3"
            >
              How to play
            </button>
          ) : (
            <Link href="/rules" className="text-xs font-semibold text-gray-500 underline hover:text-gray-900 dark:hover:text-gray-100">
              Rules
            </Link>
          )}
          {loggedIn ? (
            <>
              <span className="hidden max-w-60 truncate text-gray-500 sm:inline-block">logged in as {me?.name ?? me?.username ?? "player"}</span>
              <button
                type="button"
                onClick={() => setProfileOpen((open) => !open)}
                className="rounded border px-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 sm:px-3"
              >
                Profile
              </button>
              <button onClick={logout} className="rounded border px-2 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 sm:px-3">Log out</button>
            </>
          ) : draft.status === "registration" ? (
            <a href="/register" className="rounded bg-gray-800 px-2 py-2 text-white hover:bg-gray-700 sm:px-3">Register</a>
          ) : (
            <a href="/login" className="rounded bg-gray-800 px-2 py-2 text-white hover:bg-gray-700 sm:px-3">Log in</a>
          )}
          {inSeason && (
            <a href="/api/export" className="rounded bg-gray-800 px-2 py-2 text-white hover:bg-gray-700 sm:px-3">Export .xlsx</a>
          )}
        </div>
      </header>

      {/* Another account in this browser must not find what the last one typed here. */}
      {me && profileOpen && <ProfilePanel key={me.id} initialStrategy={me.strategy} onSaved={loadDraft} />}

      {showInlineRules && (
        <GameRules
          currency={draft.currency}
          picksPerPlayer={draft.picksPerPlayer}
          perPickAmount={draft.perPickAmount}
          draftBankSeconds={draft.draftBankSeconds}
          overtimeShotSeconds={draft.overtimeShotSeconds}
          open={rulesOpen}
          onOpenChange={setRulesOpen}
        />
      )}

      {(draft.status === "registration" || draft.status === "drafting") && draft.scheduledStartAt && (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
          <div>
            <p className="font-bold text-emerald-900 dark:text-emerald-100">
              Automatic start planned for {formatEuropeanDateTime(draft.scheduledStartAt)}
            </p>
            <p className="text-emerald-800/80 dark:text-emerald-200/70">
              The race starts once the draft is complete and everyone has locked an MVP and a short.
            </p>
          </div>
        </section>
      )}

      {inSeason && !standings ? (
        <SeasonSkeleton draft={draft} />
      ) : inSeason && standings ? (
        <SeasonView standings={standings} draft={draft} refreshing={refreshingPrices} onRefresh={() => void refreshPrices()} rootRef={watchSeason} />
      ) : draft.status === "registration" ? (
        <section className="space-y-3">
          <p className="text-gray-600 dark:text-gray-300">
            Race is forming {!loggedIn && <>— <a href="/register" className="underline">register to join</a></>}
          </p>
          <h2 className="text-lg font-semibold">Players ({draft.roster.length})</h2>
          {draft.roster.length === 0 ? (
            <p className="text-sm text-gray-500">Nobody has joined yet.</p>
          ) : (
            <ul className="space-y-2">
              {draft.roster.map((player) => (
                <li key={player.id} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: player.color }} />
                  <span className="font-semibold wrap-anywhere">{player.name}</span>
                  <span className="text-sm text-gray-500">@{player.username}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <DraftBoard draft={draft} onPick={onPick} onChooseMvp={onChooseMvp} onChooseShort={onChooseShort} pickError={pickError} mvpError={mvpError} />
      )}

      {/* The celebration covers the page; never let it cover the controls of the player now on the clock. */}
      {revealPick && !draft.yourTurn && (
        <PickReveal
          key={revealPick.pickIndex}
          pick={revealPick}
          player={draft.roster.find((player) => player.id === revealPick.playerId)}
          onDone={dismissReveal}
        />
      )}
      <SecretsReveal draft={draft} />
    </main>
  );
}
