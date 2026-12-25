import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { draftSeeds, scriptedDraft } from "./helpers/draftClockFuzz";
import { DraftTimeline, overtimeOrder, type Rejection } from "./helpers/draftClockOracle";
import { draft, pause, pick, poll, reserve, resume, scenarios } from "./helpers/draftClockScenarios";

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

  it("assigns no pick to a timeout and never bills the successor for a late poll", () => {
    const input = draft([13, 4], 1, 5, 4, 2);
    const late = new DraftTimeline(input);
    late.act(poll(25));
    late.act(poll(25));
    expect(late.ledger.map(({ turn, endedAt, chargedMs }) => [turn.playerId, endedAt, chargedMs]))
      .toEqual([[13, 25, 5]]);
    expect(late.pickLog()).toEqual([]);
    expect(late.turn).toMatchObject({ phase: "main", playerId: 4, issuedAt: 25, pauses: [] });
    expect(late.deadline()).toBe(30);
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
    timeline.act(poll(6));
    timeline.act(poll(12));
    expect(overtimeOrder(timeline.liveAccounts(15), 1)).toEqual([99, 2]);
    expect(timeline.turn).toMatchObject({ phase: "overtime", playerId: 2, issuedAt: 12 });
    expect(timeline.act(pick(99, 15))).toBe("not_your_turn");
    expect(timeline.act(pick(2, 15))).toBeNull();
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

  it("keeps the reservation's receipt and lock times distinct across a paused handoff", () => {
    const model = new DraftTimeline(draft([13, 4], 1, 10, 4));
    model.act(pause(2));
    model.act(resume(7));
    model.act(pause(12));
    expect(model.turn).toMatchObject({ issuedAt: 0, pauses: [{ from: 2, to: 7 }] });
    expect(model.startedAt).toBe(5);
    expect(model.act(reserve(13, 20, 15_000, { receivedAt: 10 }))).toBeNull();
    expect(model.pending).toEqual({ playerId: 13, seq: model.turn?.seq, receivedAt: 10, expiresAt: 15_020 });
    expect(model.holdsTurn(15_019)).toBe(true);
    expect(model.holdsTurn(15_020)).toBe(false);
    model.act(pick(13, 300, { receivedAt: 10 }));
    expect(model.ledger[0].chargedMs).toBe(5);
    expect(model.pending).toBeNull();
    expect(model.turn).toMatchObject({ issuedAt: 300, pauses: [] });
    expect(model.pausedAt).toBe(300);
    expect(model.startedAt).toBe(300);
    expect(model.deadline()).toBeNull();
    model.act(resume(307));
    expect(model.deadline()).toBe(317);
  });

  it.each([false, true].flatMap((undos) => draftSeeds.map((seed) => ({ seed, undos }))))("preserves independent accounting and snake invariants for seed $seed (undos: $undos)", ({ seed, undos }) => {
    const { input, actions } = scriptedDraft(seed, { undos });
    const model = new DraftTimeline(input);
    let wall = input.now;
    let activeMs = 0;
    let paused = false;
    let lastSlot = -1;
    const initialBank = input.config.bankMs;
    for (const action of actions) {
      const before = model.accounts;
      const turn = model.turn;
      assert.ok(action.at >= wall);
      if (turn && !paused) activeMs += action.at - wall;
      wall = action.at;
      if (action.type === "pause" && turn) paused = true;
      if (action.type === "resume") paused = false;
      const rejection = model.act(action);
      if (action.type === "pick" && rejection === null && turn?.phase === "main") {
        const seat = input.order.indexOf(action.playerId);
        const round = before[seat].picksMade;
        const slot = input.order.length * round + (round % 2 === 0 ? seat : input.order.length - 1 - seat);
        assert.equal(turn.slot, slot);
        assert.ok(slot > lastSlot);
        lastSlot = slot;
      }
      if (action.type === "undo" && rejection === null) {
        paused = true;
        lastSlot = model.turn?.phase === "main" ? model.turn.slot - 1 : lastSlot;
      }
      if (action.type === "advance") {
        const frame = () => [model.turn, model.issued, model.accounts, model.pending, model.ledger.length, model.pausedAt];
        const saved = JSON.parse(JSON.stringify(frame()));
        model.act(action);
        assert.deepEqual(frame(), saved, "reapplying a poll changed the timeline");
      }
      if (initialBank !== null) {
        let charged = 0;
        for (const [seat, account] of model.accounts.entries()) {
          assert.ok(account.bankMs! >= 0 && account.bankMs! <= (action.type === "undo" ? initialBank : before[seat].bankMs!));
          charged += initialBank - account.bankMs! + account.overtimeMs;
        }
        assert.ok(charged <= activeMs, `charged ${charged} ms for only ${activeMs} ms of active wall time`);
      }
    }
    assert.equal(model.turn, null);
    assert.equal(model.pending, null);
    assert.equal(model.pickLog().length, input.order.length * input.picksPerPlayer);
    for (const account of model.accounts) assert.equal(account.picksMade, input.picksPerPlayer);
  });

  it("reaches each clock edge in multiple distinct generated drafts", () => {
    const counts = new Map<string, number>();
    for (const seed of draftSeeds.slice(0, 100)) {
      const { input, clockInput, actions } = scriptedDraft(seed);
      const model = new DraftTimeline(input);
      const seen = new Set<string>();
      const { bankMs, graceMs } = input.config;
      if (input.order.length <= 2) seen.add(`seats ${input.order.length}`);
      if (bankMs === null || bankMs === 0) seen.add(`bank ${bankMs}`);
      if (!("graceMs" in clockInput.config)) seen.add("default grace");
      if (graceMs === 0) seen.add("zero grace");
      if (graceMs > 0 && graceMs < 10) seen.add("small grace");
      for (const action of actions) {
        const deadline = model.deadline();
        if (deadline !== null && (action.type === "advance" || action.type === "pause")) {
          const offset = action.at - (deadline + graceMs);
          if (offset === -1 || offset === 0) seen.add(`${action.type} ${offset}`);
          if (offset >= 1000) seen.add(`${action.type} long after`);
        }
        if (action.type === "pause" && model.pending) {
          seen.add(model.holdsTurn(action.at) ? "pause held" : "pause expired");
        }
        const paused = model.pausedAt !== null;
        const issued = model.issued;
        const rejection = model.act(action);
        if (paused && action.type === "pick" && rejection === null) seen.add("commit while paused");
        if (action.type === "advance" && model.issued - issued > 1) seen.add("chained poll");
        if (bankMs !== null && bankMs > 0 && model.issued > issued && model.turn?.phase === "main"
          && model.deadline() === model.turn.issuedAt) seen.add("depleted bank reissued");
      }
      for (const edge of seen) counts.set(edge, (counts.get(edge) ?? 0) + 1);
    }
    for (const edge of ["seats 1", "seats 2", "bank null", "bank 0", "default grace", "zero grace", "small grace",
      "advance -1", "advance 0", "advance long after", "pause -1", "pause 0", "pause long after",
      "pause held", "pause expired", "commit while paused", "chained poll", "depleted bank reissued"]) {
      expect(counts.get(edge) ?? 0, edge).toBeGreaterThanOrEqual(5);
    }
  });
});
