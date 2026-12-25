// @vitest-environment jsdom
import { act, createElement, createRef, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import DraftBoard, { receiveDraft, useDraftFeed, type DraftState } from "@/components/DraftBoard";
import { advanceClock, applyPick, clockView, createClock, pauseClock, releasePick, reservePick, resumeClock } from "@/lib/draftClock";

const clock = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 2000, graceMs: 1000, overtimeShotMs: 1000 } });
const draft: DraftState = {
  snapshotAt: 0, raceName: "Draft", currency: "USD", status: "drafting", order: clock.order,
  roster: clock.order.map(id => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" })),
  clock: clockView(clock, 0), currentPickIndex: 0, currentPlayerId: 1, yourPlayerId: 1, yourTurn: true,
  picksPerPlayer: 1, perPickAmount: 1000, scheduledStartAt: null, endAt: null, daysRemaining: null,
  matchupWeek: null, mvpLockedCount: 0, mvpPlayerIds: [], mvpRevealed: false, yourMvpSymbol: null, picks: [],
  shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
};

afterEach(() => vi.unstubAllGlobals());

async function withFeed(run: (read: () => ReturnType<typeof useDraftFeed>) => Promise<void>) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const ref = createRef<ReturnType<typeof useDraftFeed>>();
  function Probe() {
    const feed = useDraftFeed();
    useImperativeHandle(ref, () => feed);
    return null;
  }
  try {
    await act(() => root.render(createElement(Probe)));
    await run(() => ref.current!);
  } finally { await act(() => root.unmount()); }
}

describe("draft board clock", () => {
  it.each([false, true])("locks a search result before its preview or the deadline (admin: %s)", async adminPick => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const quote = Promise.withResolvers<Response>();
    const result = { symbol: "BLUE", name: "Blue Corp", exchange: "NYSE", type: "equity", logoUrl: "/logo.png", alternatives: [] };
    const fetchAsset = vi.fn((url: string) => url.includes("/search?") ? Promise.resolve(Response.json({ results: [result] })) : quote.promise);
    vi.stubGlobal("fetch", fetchAsset);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onPick = vi.fn();
    try {
      const state = receiveDraft({ ...draft, yourTurn: !adminPick });
      await act(() => root.render(createElement(DraftBoard, { draft: state, adminPick, onPick })));
      const input = container.querySelector("input")!;
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, result.name);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => vi.advanceTimersByTimeAsync(300));
      await act(() => Array.from(container.querySelectorAll("button")).find(button => button.textContent?.includes(result.name))!.click());
      expect(fetchAsset.mock.calls.flat()).toContain("/api/assets/preview?symbol=BLUE");
      expect(onPick).not.toHaveBeenCalled();
      const lock = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Lock BLUE");
      expect(lock).toBeDefined();
      expect(lock!.matches(":disabled")).toBe(false);
      await act(() => lock!.click());
      expect(onPick).toHaveBeenCalledExactlyOnceWith("BLUE", 1, 1);
      await act(() => vi.advanceTimersByTimeAsync(2100));
      expect(container.querySelector("fieldset")!.disabled).toBe(true);
      await act(() => quote.resolve(Response.json({ ...result, price: 123, currency: "USD" })));
      expect(onPick).toHaveBeenCalledTimes(1);
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.useRealTimers();
    }
  });

  it("keeps a pick that was ready to lock through a pause, and only for the same turn", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const result = { symbol: "BLUE", name: "Blue Corp", exchange: "NYSE", type: "equity", logoUrl: "/logo.png", alternatives: [] };
    vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("/search?") ? { results: [result] } : { ...result, price: 1, currency: "USD" }));
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const show = (state: DraftState) => act(() => root.render(createElement(DraftBoard, { draft: receiveDraft(state), onPick: () => {} })));
    const lock = () => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Lock BLUE");
    try {
      await show({ ...draft, yourTurn: true });
      const input = container.querySelector("input")!;
      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "blue");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => vi.advanceTimersByTimeAsync(300));
      await act(async () => input.form!.requestSubmit());
      expect(lock()).toBeDefined();
      const paused = pauseClock(clock, 1200);
      await show({ ...draft, clock: clockView(paused, 1300), yourTurn: false });
      expect(lock()!.matches(":disabled")).toBe(true);
      await act(() => (document.activeElement as HTMLElement).blur()); // A browser does this when the button is disabled.
      await show({ ...draft, clock: clockView(resumeClock(paused, 1400), 1400), yourTurn: true });
      expect(lock()!.matches(":disabled")).toBe(false);
      expect(document.activeElement).toBe(lock());
      const next = applyPick(clock, { ...clock.turn!, receivedAt: 900, now: 1000 });
      await show({ ...draft, clock: clockView(pauseClock(next, 1100), 1100), currentPlayerId: 2, yourTurn: false });
      expect(container.querySelector("fieldset")).toBeNull();
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.useRealTimers();
    }
  });

  it("starts the secrets over for another account in the same browser", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const asset = (id: number, playerId: number, symbol: string) => ({ id, pickIndex: id - 1, playerId, symbol, name: `${symbol} Corp`, type: "equity", logoUrl: "/logo.png", isMvp: false });
    const drafted = { ...draft, status: "drafted", clock: null, currentPlayerId: null, yourTurn: false, picks: [asset(1, 1, "AAA"), asset(2, 2, "BBB")] };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const show = (state: DraftState) => act(() => root.render(createElement(DraftBoard, { draft: state, onPick: () => {}, onChooseMvp: () => {}, onChooseShort: async () => {} })));
    try {
      await show({ ...drafted, yourPlayerId: 1, yourMvpSymbol: "AAA" });
      await act(() => Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Peek")!.click());
      expect(container.querySelector("#secret-mvp")!.textContent).toContain("AAA");
      await show({ ...drafted, yourPlayerId: 2, yourMvpSymbol: "BBB" });
      expect(container.querySelector("#secret-mvp")!.textContent).not.toContain("BBB");
    } finally {
      await act(() => root.unmount());
      container.remove();
    }
  });

  it("keeps the lower local deadline across delayed polls, but resets after a pause", () => {
    const first = receiveDraft(draft, null, 100);
    const delayed = receiveDraft({ ...draft, clock: clockView(clock, 1000) }, first, 1600);
    expect(delayed.localDeadline).toBe(2100);
    const pausedClock = pauseClock(clock, 1200);
    const paused = receiveDraft({ ...draft, clock: clockView(pausedClock, 2000) }, delayed, 2300);
    expect(paused.localDeadline).toBeUndefined();
    const resumed = receiveDraft({ ...draft, clock: clockView(resumeClock(pausedClock, 2500), 2500) }, paused, 2600);
    expect(resumed.localDeadline).toBe(3400);
  });

  it("keeps the picker available when the tab misses a pause and resume", () => {
    const tenSeconds = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 10_000, overtimeShotMs: 1000 } });
    const first = receiveDraft({ ...draft, clock: clockView(tenSeconds, 0) }, null, 0);
    const resumed = resumeClock(pauseClock(tenSeconds, 1000), 6000);
    const next = receiveDraft({ ...draft, clock: clockView(resumed, 10_000) }, first, 10_000);
    expect(next.localDeadline! - next.clockReceivedAt!).toBe(5000);
    expect(renderToStaticMarkup(createElement(DraftBoard, { draft: next, onPick: () => {} }))).not.toContain("<fieldset disabled");
  });

  it("disables the picker at local zero and distinguishes a pending lookup", () => {
    const render = (state: DraftState) => renderToStaticMarkup(createElement(DraftBoard, { draft: state, onPick: () => {} }));
    const first = receiveDraft(draft, null, 100);
    expect(render(first)).not.toContain("<fieldset disabled");
    const late = receiveDraft({ ...draft, clock: clockView(clock, 1900) }, first, 2200);
    expect(render(late)).toContain("<fieldset disabled");
    expect(render(late)).toContain("Time&#x27;s up");
    const held = reservePick(clock, { ...clock.turn!, receivedAt: 1900, now: 1950, holdMs: 15_000 });
    const pending = render(receiveDraft({ ...draft, clock: clockView(held, 2400) }, late, 2500));
    expect(pending).toContain("Checking ticker…");
    expect(pending).toContain("<fieldset disabled");
    expect(pending).not.toContain("Time&#x27;s up");
  });
});

it("stands still at the moment a pick arrived while it is checked, in the clock and in the time bank", () => {
  const minute = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 60_000, overtimeShotMs: 1000 } });
  const held = reservePick(minute, { ...minute.turn!, receivedAt: 10_000, now: 10_100, holdMs: 15_000 });
  const running = receiveDraft({ ...draft, clock: clockView(minute, 9_000) }, null, 9_000);
  const checking = receiveDraft({ ...draft, clock: clockView(held, 14_000) }, running, 14_000);
  const times = (state: DraftState) => renderToStaticMarkup(createElement(DraftBoard, { draft: state, onPick: () => {} })).match(/\d\d:\d\d/g)!.slice(0, 2);
  expect(times(checking)).toEqual(["00:50", "00:50"]);
  // Refused: the check cost time after all.
  const refused = receiveDraft({ ...draft, clock: clockView(releasePick(held, held.seq), 15_000) }, checking, 15_000);
  expect(times(refused)).toEqual(["00:45", "00:45"]);
});

describe("draft feed ordering", () => {
  const successor = applyPick(clock, { ...clock.turn!, receivedAt: 900, now: 1000 });
  function snapshot(at: number, state = clock, yourPlayerId: number | null = 1) {
    return { ...draft, snapshotAt: at, clock: clockView(state, Math.floor(at)), currentPlayerId: state.turn?.playerId ?? null,
      currentPickIndex: Object.values(state.picksMade).reduce((total, count) => total + count, 0), yourPlayerId };
  }

  it.each([true, false])("orders overlapping polls by the locked snapshot, not issuance or arrival (new turn arrives first: %s)", async newestFirst => {
    await withFeed(async read => {
      const first = Promise.withResolvers<DraftState>();
      const second = Promise.withResolvers<DraftState>();
      const polls = [read().poll(() => first.promise), read().poll(() => second.promise)];
      const showNew = () => act(async () => { first.resolve(snapshot(1200, successor)); await polls[0]; });
      const showOld = () => act(async () => { second.resolve(snapshot(850)); await polls[1]; });
      if (newestFirst) { await showNew(); await showOld(); } else { await showOld(); await showNew(); }
      expect(read().draft?.clock?.turnSeq).toBe(2);
      expect(read().draft?.currentPlayerId).toBe(2);
    });
  });

  it("orders same-millisecond pause snapshots and accepts a later reset to registration", async () => {
    await withFeed(async read => {
      const paused = snapshot(100.8, pauseClock(clock, 100));
      await act(async () => { await read().poll(async () => paused); });
      await act(async () => { await read().poll(async () => snapshot(100.1)); });
      expect(read().draft?.clock?.paused).toBe(true);
      const reset = { ...draft, snapshotAt: 101, clock: null, status: "registration" };
      await act(async () => { await read().poll(async () => reset); });
      await act(async () => { await read().poll(async () => paused); });
      expect(read().draft?.status).toBe("registration");
    });
  });

  it("resets on an account change without restoring the previous viewer or their late pick error", async () => {
    await withFeed(async read => {
      await act(async () => { await read().poll(async () => snapshot(101)); });
      const oldPoll = Promise.withResolvers<DraftState>();
      const inFlight = read().poll(() => oldPoll.promise);
      let report!: (message: string) => void;
      await act(() => { report = read().beginPick(); report("old account"); });
      await act(async () => { await read().poll(async () => snapshot(100, clock, null)); });
      await act(async () => { oldPoll.resolve(snapshot(102)); await inFlight; report("late error"); });
      expect(read().draft?.yourPlayerId).toBeNull();
      expect(read().pickError).toBe("");
    });
  });

  it("accepts the fresher of two requests both sent by the new viewer", async () => {
    await withFeed(async read => {
      await act(async () => { await read().poll(async () => snapshot(101)); });
      const delayed = Promise.withResolvers<DraftState>();
      const inFlight = read().poll(() => delayed.promise);
      await act(async () => { await read().poll(async () => snapshot(102, clock, null)); });
      await act(async () => { delayed.resolve(snapshot(1200, successor, null)); await inFlight; });
      expect(read().draft?.clock?.turnSeq).toBe(2);
      expect(read().draft?.yourPlayerId).toBeNull();
    });
  });
});

describe("draft board labels", () => {
  const render = (state: DraftState) => renderToStaticMarkup(createElement(DraftBoard, { draft: state, onPick: () => {} }));

  it("lists the player on the overtime clock first, ahead of the projected queue", () => {
    const base = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 1000, graceMs: 0, overtimeShotMs: 1000 } });
    const overtime = advanceClock(advanceClock(base, 2000), 3500);
    expect(overtime.phase).toBe("overtime");
    const view = clockView(overtime, 4000);
    expect(view.currentPlayerId).toBe(2);
    expect(view.overtimeQueue).toEqual([1, 2]);
    const html = render({ ...draft, clock: view, currentPlayerId: 2, yourPlayerId: null, yourTurn: false });
    const section = html.slice(html.indexOf("Overtime · turn order"));
    expect(section.indexOf("Seat 2")).toBeLessThan(section.indexOf("Seat 1"));
    // Every main bank is spent, so nothing stands above the overtime order.
    expect(html).not.toContain("Main time banks");
  });

  it("keeps a player's own locked MVP off the board until the reveal, but not from the admin", () => {
    const pick = { id: 1, pickIndex: 0, playerId: 1, symbol: "BLUE", name: "Blue Corp", type: "equity", logoUrl: "/logo.png", isMvp: true };
    const drafted = { ...draft, status: "drafted", clock: null, currentPlayerId: null, yourTurn: false, picks: [pick] };
    const board = (state: DraftState, adminMvp = false) => {
      const html = renderToStaticMarkup(createElement(DraftBoard, { draft: state, onPick: () => {}, adminMvp }));
      return html.slice(html.indexOf("<table"));
    };
    // Identical markup, so no star, colour, title or label can give it away.
    expect(board(drafted)).toBe(board({ ...drafted, picks: [{ ...pick, isMvp: false }] }));
    expect(board(drafted, true)).toContain("★");
    expect(board({ ...drafted, mvpRevealed: true })).toContain("★");
  });

  it("stops asking for an MVP once the choices are revealed", () => {
    const drafted = { ...draft, status: "drafted", clock: null, currentPlayerId: null, yourTurn: false };
    expect(render(drafted)).toContain("Choose your MVP");
    expect(render({ ...drafted, mvpRevealed: true })).not.toContain("Choose your MVP");
  });
});
