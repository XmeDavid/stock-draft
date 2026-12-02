import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DraftBoard, { receiveDraft, type DraftState } from "@/components/DraftBoard";
import { clockView, createClock, pauseClock, reservePick, resumeClock } from "@/lib/draftClock";

const clock = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 2000, graceMs: 1000, overtimeShotMs: 1000 } });
const draft: DraftState = {
  raceName: "Draft", currency: "USD", status: "drafting", order: clock.order,
  roster: clock.order.map(id => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" })),
  clock: clockView(clock, 0), currentPickIndex: 0, currentPlayerId: 1, yourPlayerId: 1, yourTurn: true,
  picksPerPlayer: 1, perPickAmount: 1000, scheduledStartAt: null, endAt: null, daysRemaining: null,
  matchupWeek: null, mvpLockedCount: 0, mvpPlayerIds: [], mvpRevealed: false, yourMvpSymbol: null, picks: [],
  shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
};

describe("draft board clock", () => {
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
