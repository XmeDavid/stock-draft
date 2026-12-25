// @vitest-environment jsdom
import { act, createElement, createRef, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDraftFeed, type DraftState } from "@/components/DraftBoard";
import UndoPick from "@/components/UndoPick";
import { applyPick, clockView, createClock, pauseClock, resumeClock, undoPick, type DraftClock } from "@/lib/draftClock";

const pickAt = (clock: DraftClock, now: number) => applyPick(clock, { ...clock.turn!, receivedAt: now, now });
const start = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 9000, overtimeShotMs: 1000 } });
const roster = [1, 2].map(id => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" }));
const symbols = ["BLUE", "TSLA"];

function state(clock: DraftClock, now: number, patch: Partial<DraftState> = {}): DraftState {
  const made = Object.values(clock.picksMade).reduce((sum, count) => sum + count, 0);
  return {
    snapshotAt: now, raceName: "Draft", currency: "USD", status: clock.phase === "done" ? "drafted" : "drafting", order: [1, 2], roster,
    clock: clockView(clock, now), currentPickIndex: made, currentPlayerId: clock.turn?.playerId ?? null, yourPlayerId: null, yourTurn: false,
    picksPerPlayer: 1, perPickAmount: 1000, scheduledStartAt: null, endAt: null, daysRemaining: null, matchupWeek: null,
    mvpLockedCount: 0, mvpPlayerIds: [], mvpRevealed: false, yourMvpSymbol: null,
    shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
    picks: symbols.slice(0, made).map((symbol, pickIndex) => ({ id: pickIndex + 1, pickIndex, playerId: pickIndex + 1, symbol, name: symbol,
      type: "equity", logoUrl: "", isMvp: false })),
    ...patch,
  };
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const button = (text: string) => [...container.querySelectorAll("button")].find(item => item.textContent!.includes(text));
const onUndo = vi.fn();
const show = (draft: DraftState) => act(() => root.render(createElement(UndoPick, { draft, busy: false, onUndo })));

it("accepts a draft that goes back a pick and gives the reopened turn its own deadline", async () => {
  const ref = createRef<ReturnType<typeof useDraftFeed>>();
  function Probe() {
    const feed = useDraftFeed();
    useImperativeHandle(ref, () => feed);
    return null;
  }
  await act(() => root.render(createElement(Probe)));
  const receive = (draft: DraftState) => act(async () => { await ref.current!.poll(async () => draft); });
  const done = pickAt(pickAt(start, 1000), 3000);
  await receive(state(done, 3000));
  expect(ref.current!.draft).toMatchObject({ status: "drafted", currentPickIndex: 2 });
  const undone = undoPick(done, 5000);
  await receive(state(undone, 5000));
  expect(ref.current!.draft).toMatchObject({ status: "drafting", currentPickIndex: 1, currentPlayerId: 2 });
  await receive(state(done, 3001));
  expect(ref.current!.draft!.currentPickIndex).toBe(1);
  await receive(state(resumeClock(undone, 6000), 6000));
  const { localDeadline, clockReceivedAt } = ref.current!.draft!;
  expect(localDeadline! - clockReceivedAt!).toBeCloseTo(7000, 3);
});

it("names the pick, asks first, and drops the question when another pick becomes the last", async () => {
  const one = pickAt(start, 1000);
  await show(state(one, 1100));
  expect(button("Undo pick 1: Seat 1, BLUE")!.disabled).toBe(true);
  expect(container.textContent).toContain("Pause the draft first");

  await show(state(pauseClock(one, 1200), 1300));
  await act(() => button("Undo pick 1")!.click());
  expect(onUndo).not.toHaveBeenCalled();
  expect(button("Undo this pick")).toBeDefined();
  await show(state(pickAt(one, 1400), 1400));
  expect(button("Undo this pick")).toBeUndefined();

  await act(() => button("Undo pick 2: Seat 2, TSLA")!.click());
  await act(() => button("Undo this pick")!.click());
  expect(onUndo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 2, pickIndex: 1 }), "pick 2: Seat 2, TSLA");
});

it("drops the question when the same company was undone and picked again", async () => {
  const last = state(pauseClock(pickAt(start, 1000), 1200), 1300);
  await show(last);
  await act(() => button("Undo pick 1")!.click());
  expect(button("Undo this pick")).toBeDefined();
  await show({ ...last, picks: [{ ...last.picks[0], id: 9 }] });
  expect(button("Undo this pick")).toBeUndefined();
});

it("offers nothing before the first pick and no undo once a choice is locked", async () => {
  await show(state(start, 0));
  expect(container.textContent).toBe("");
  await show(state(pickAt(pickAt(start, 10), 20), 30, { shortLockedCount: 1 }));
  expect(button("Undo pick 2")!.disabled).toBe(true);
  expect(container.textContent).toContain("Picks are final");
});
