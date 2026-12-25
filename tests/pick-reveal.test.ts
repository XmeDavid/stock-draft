// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import Home from "@/app/page";
import type { DraftState } from "@/components/DraftBoard";
import { applyPick, clockView, createClock, pauseClock } from "@/lib/draftClock";

const clock = createClock({ order: [1, 2, 3], picksPerPlayer: 2, now: 0, config: { bankMs: 600_000, overtimeShotMs: 90_000 } });
const picked = applyPick(clock, { ...clock.turn!, receivedAt: 1000, now: 1000 });
const pick = { id: 1, pickIndex: 0, playerId: 1, symbol: "BLUE", name: "Blue Corp", type: "equity", logoUrl: "/logo.png", isMvp: false };

it("never shows a reveal on your turn, nor a stale one when that turn is paused, and leaves a typing player's focus alone", { timeout: 20_000 }, async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  let snapshotAt = 0;
  let current: DraftState;
  const answer = (yourPlayerId: number, state: typeof clock, picks: DraftState["picks"]) => {
    const view = clockView(state, 1000);
    current = {
      snapshotAt: ++snapshotAt, raceName: "Draft", currency: "USD", status: "drafting", order: clock.order,
      roster: clock.order.map(id => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" })),
      clock: view, currentPickIndex: picks.length, currentPlayerId: view.currentPlayerId, yourPlayerId,
      yourTurn: !view.paused && view.currentPlayerId === yourPlayerId, picksPerPlayer: 2, perPickAmount: 1000,
      scheduledStartAt: null, endAt: null, daysRemaining: null, matchupWeek: null, mvpLockedCount: 0, mvpPlayerIds: [],
      mvpRevealed: false, yourMvpSymbol: null, picks, shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
    };
  };
  const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(2100));
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => current })));
  const container = document.body.appendChild(document.createElement("div"));
  const dialog = () => container.querySelector("[role=dialog]");
  let root = createRoot(container);
  const mount = () => act(async () => root.render(createElement(Home)));
  try {
    answer(2, clock, []);
    await mount();
    answer(2, picked, [pick]);
    await nextPoll();
    expect(container.textContent).toContain("Your turn");
    expect(dialog()).toBeNull();
    answer(2, pauseClock(picked, 1000), [pick]);
    await nextPoll();
    expect(container.textContent).toContain("Draft paused");
    expect(dialog()).toBeNull();

    await act(() => root.unmount());
    root = createRoot(container);
    answer(3, clock, []);
    await mount();
    const field = document.body.appendChild(document.createElement("textarea"));
    field.focus();
    answer(3, picked, [pick]);
    await nextPoll();
    expect(dialog()?.textContent).toContain("BLUE");
    expect(document.activeElement).toBe(field);
    field.remove();
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
