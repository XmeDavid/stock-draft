// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DraftBoard, { receiveDraft, type DraftState } from "@/components/DraftBoard";
import { clockView, createClock, pauseClock } from "@/lib/draftClock";

const clock = createClock({ order: [1, 2], picksPerPlayer: 2, now: 0, config: { bankMs: 40_000, overtimeShotMs: 90_000 } });
const draft: DraftState = {
  snapshotAt: 0, raceName: "Draft", currency: "USD", status: "drafting", order: clock.order,
  roster: clock.order.map(id => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" })),
  clock: clockView(clock, 0), currentPickIndex: 0, currentPlayerId: 1, yourPlayerId: 1, yourTurn: true,
  picksPerPlayer: 2, perPickAmount: 1000, scheduledStartAt: null, endAt: null, daysRemaining: null,
  matchupWeek: null, mvpLockedCount: 0, mvpPlayerIds: [], mvpRevealed: false, yourMvpSymbol: null, picks: [],
  shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
};

/** One entry per sound; the first note tells which one it was. */
const sounds: number[] = [];
let gesture: Promise<void> = Promise.resolve();
let root: ReturnType<typeof createRoot>;
let container: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.title = "League";
  sounds.length = 0;
  gesture = Promise.resolve();
  const node = { connect: (next: unknown) => next };
  vi.stubGlobal("AudioContext", class {
    currentTime = 0;
    destination = node;
    resume = () => gesture;
    createGain = () => ({ ...node, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } });
    createOscillator = () => {
      const frequency = { value: 0 };
      return { ...node, frequency, stop() {}, start: (at: number) => { if (at === 0) sounds.push(frequency.value); } };
    };
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (state: DraftState, adminPick = false) =>
  act(async () => root.render(createElement(DraftBoard, { draft: state, onPick: () => {}, adminPick })));

it("plays one sound for the turn and one at 30 seconds, through re-renders and polls", { timeout: 20_000 }, async () => {
  const at = (now: number, previous: DraftState | null) => receiveDraft({ ...draft, clock: clockView(clock, now) }, previous);
  const first = at(8500, null);
  await show(first);
  expect(document.title).toContain("Your turn");
  expect(container.textContent).toContain("Your turn");
  await act(() => vi.advanceTimersByTimeAsync(500));
  const polled = at(9000, first);
  await show(polled);
  expect(sounds).toHaveLength(1);
  expect(container.textContent).not.toContain("Hurry up");
  await act(() => vi.advanceTimersByTimeAsync(1200));
  expect(container.textContent).toContain("Hurry up");
  await show(at(10_200, polled));
  await act(() => vi.advanceTimersByTimeAsync(600));
  expect(sounds).toHaveLength(2);
  expect(sounds[0]).not.toBe(sounds[1]);
  await show({ ...draft, yourTurn: false, currentPlayerId: 2 });
  expect(document.title).toBe("League");
});

it("stays quiet for the admin, for a waiting player and while paused, and restores the title on unmount", { timeout: 20_000 }, async () => {
  await show(receiveDraft({ ...draft, clock: clockView(clock, 39_000) }), true);
  await show(receiveDraft({ ...draft, clock: clockView(clock, 39_000), yourPlayerId: 2, yourTurn: false }));
  expect(container.textContent).toContain("You're next");
  await show({ ...draft, clock: clockView(pauseClock(clock, 39_000), 39_000), yourTurn: false });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(sounds).toEqual([]);
  expect(document.title).toBe("League");
  // Coming back to an own turn with one second left is one sound, not two.
  await show(receiveDraft({ ...draft, clock: clockView(clock, 39_000) }));
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(sounds).toHaveLength(1);
  await act(() => root.render(null));
  expect(document.title).toBe("League");
});

it("drops a sound the browser held back until a much later click", async () => {
  const click = Promise.withResolvers<void>();
  gesture = click.promise;
  await show(receiveDraft(draft));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await act(async () => click.resolve());
  expect(sounds).toEqual([]);
});

it("remembers the mute switch", async () => {
  const toggle = () => act(async () => container.querySelector<HTMLElement>("[role=switch]")!.click());
  await show({ ...draft, yourTurn: false });
  await toggle();
  expect(localStorage.getItem("draft-sound")).toBe("off");
  await show(receiveDraft(draft));
  expect(sounds).toEqual([]);
  await toggle();
  expect(localStorage.getItem("draft-sound")).toBe("on");
});
