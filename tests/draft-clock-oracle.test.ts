import { describe, expect, it } from "vitest";
import { DraftTimeline, overtimeOrder, type Rejection } from "./helpers/draftClockOracle";
import { draft, pause, pick, poll, resume, scenarios } from "./helpers/draftClockScenarios";

describe("independent draft timeline", () => {
  it.each(scenarios)("$name", (scenario) => {
    const timeline = new DraftTimeline(scenario.draft);
    const rejected: [number, Rejection][] = [];
    scenario.actions.forEach((action, index) => {
      const reason = timeline.act(action);
      if (reason !== null) rejected.push([index, reason]);
    });
    expect(rejected).toEqual(scenario.rejected ?? []);
    expect(timeline.pickLog()).toEqual(scenario.picks);
    expect(timeline.accounts.map((account) => account.bankMs)).toEqual(scenario.banks);
    expect(timeline.accounts.map((account) => account.overtimeMs)).toEqual(scenario.overtime);
    expect(timeline.accounts.map((account) => account.dropNumber)).toEqual(scenario.drops);
    expect(timeline.turn).toBeNull();
    expect(timeline.accounts.every((account) => account.picksMade === scenario.draft.picksPerPlayer)).toBe(true);
  });

  it("assigns no pick to a timeout and dates each missed turn independently of polling cadence", () => {
    const input = draft([13, 4], 1, 5, 4, 2);
    const late = new DraftTimeline(input);
    late.act(poll(25));
    const frequent = new DraftTimeline(input);
    for (let now = 0; now <= 25; now++) frequent.act(poll(now));
    expect(late.ledger).toEqual(frequent.ledger);
    expect(late.ledger.map(({ turn, endedAt, chargedMs }) => [turn.playerId, endedAt, chargedMs]))
      .toEqual([[13, 5, 5], [4, 10, 5], [4, 14, 4], [13, 18, 4], [4, 22, 4]]);
    expect(late.pickLog()).toEqual([]);
    expect(late.turn).toEqual({ phase: "overtime", playerId: 13, startedAt: 22 });
  });

  it("ranks by overtime, descending drop, then original seat, excluding finished and on-time players", () => {
    const account = (playerId: number, seat: number, overtimeMs: number, dropNumber: number | null, picksMade = 0) =>
      ({ playerId, seat, overtimeMs, dropNumber, picksMade, bankMs: 0 });
    expect(overtimeOrder([
      account(10, 3, 4, 3), account(2, 1, 4, 2), account(99, 0, 4, 2),
      account(11, 2, 1, 1), account(8, 4, 0, null), account(5, 5, 0, 4, 2),
    ], 2)).toEqual([11, 10, 99, 2]);
  });

  it("keeps the nominated overtime turn even once another player's live total is lower", () => {
    const timeline = new DraftTimeline(draft([99, 2], 1, 4, 9, 2));
    timeline.act(poll(10));
    expect(overtimeOrder(timeline.liveAccounts(11), 1)).toEqual([99, 2]);
    expect(timeline.turn).toEqual({ phase: "overtime", playerId: 2, startedAt: 8 });
    expect(timeline.act(pick(99, 11))).toBe("not_your_turn");
    expect(timeline.act(pick(2, 11))).toBeNull();
    expect(timeline.turn?.playerId).toBe(99);
  });

  it("recognizes a pause at the epoch as paused, not as a missing timestamp", () => {
    const timeline = new DraftTimeline(draft([13, 4], 1, 5, 4, 2));
    timeline.act(pause(0));
    timeline.act(poll(100));
    expect(timeline.deadline()).toBeNull();
    expect(timeline.liveAccounts(100)[0].bankMs).toBe(5);
    timeline.act(resume(100));
    expect(timeline.deadline()).toBe(105);
    expect(timeline.issued).toBe(1);
  });
});
