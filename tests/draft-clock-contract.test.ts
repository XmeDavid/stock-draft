import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { createClock, advanceClock, applyPick, pauseClock, resumeClock, turnDeadline, clockView, ClockError } from "@/lib/draftClock";
import { DraftTimeline, overtimeOrder, type Action, type Draft, type Rejection } from "./helpers/draftClockOracle";
import { draft, pause, pick, poll, resume, scenarios } from "./helpers/draftClockScenarios";
import { scriptedDraft } from "./helpers/draftClockFuzz";

type Clock = ReturnType<typeof createClock>;

function checkFrame(clock: Clock, model: DraftTimeline, now: number) {
  const saved = JSON.stringify(clock);
  expect(JSON.parse(saved)).toEqual(clock);
  assert.equal(clock.version, 1);
  assert.deepEqual(clock.order, model.draft.order);
  assert.deepEqual(clock.config, model.draft.config);
  assert.equal(clock.picksPerPlayer, model.draft.picksPerPlayer);
  assert.equal(clock.phase, model.turn?.phase ?? "done");
  assert.equal(clock.pausedAt, model.pausedAt);
  assert.equal(turnDeadline(clock), model.deadline());
  assert.ok(Number.isSafeInteger(clock.seq));
  if (model.turn) {
    assert.ok(clock.turn);
    assert.equal(clock.turn.playerId, model.turn.playerId);
    assert.equal(clock.turn.startedAt, model.turn.startedAt);
    assert.equal(clock.turn.seq, clock.seq);
    if (model.turn.phase === "main") assert.equal(clock.slot, model.turn.slot);
  } else {
    assert.equal(clock.turn, null);
  }

  const view = clockView(clock, now);
  assert.equal(view.phase, clock.phase);
  assert.equal(view.paused, model.pausedAt !== null);
  assert.equal(view.serverNow, now);
  assert.equal(view.turnSeq, clock.turn?.seq ?? null);
  assert.equal(view.currentPlayerId, model.turn?.playerId ?? null);
  assert.equal(view.turnStartedAt, model.turn?.startedAt ?? null);
  assert.equal(view.deadline, model.deadline());
  assert.equal(view.bankMs, model.draft.config.bankMs);
  assert.equal(view.overtimeShotMs, model.draft.config.overtimeShotMs);
  const live = model.liveAccounts(now);
  assert.equal(view.players.length, live.length);
  for (const [index, account] of model.accounts.entries()) {
    const id = account.playerId;
    assert.ok(clock.bankMs[id] >= 0);
    if (account.bankMs !== null) assert.equal(clock.bankMs[id], account.bankMs);
    assert.equal(clock.picksMade[id], account.picksMade);
    assert.equal(clock.overtimeMs[id], account.overtimeMs);
    assert.equal(clock.dropNumber[id], account.dropNumber ?? undefined);
    const player = view.players.find((player) => player.playerId === id);
    assert.ok(player);
    assert.equal(player.bankMs, live[index].bankMs);
    assert.equal(player.overtimeMs, live[index].overtimeMs);
    assert.equal(player.picksMade, account.picksMade);
    assert.equal(player.dropNumber, account.dropNumber);
  }
  if (clock.phase !== "overtime" || now === model.turn?.startedAt) {
    assert.deepEqual(view.overtimeQueue, overtimeOrder(model.accounts, model.draft.picksPerPlayer));
  }
  assert.equal(JSON.stringify(clock), saved, "reading the deadline or view mutated the persisted clock");
}

function replay(input: Draft, actions: Action[]) {
  const model = new DraftTimeline(input);
  let clock = createClock(structuredClone(input));
  let previousSeq: number | undefined;
  let lastMainSlot = -1;
  let pausedMs = 0;
  let lookupMs = 0;
  let lastCommit = input.now;
  const picks: [number, number][] = [];
  const rejected: [number, Rejection][] = [];
  checkFrame(clock, model, input.now);

  for (const [index, action] of actions.entries()) {
    const issuedBefore = model.issued;
    const expected = model.act(action);
    const saved = JSON.stringify(clock);
    const now = action.type === "pick" ? action.commitAt ?? action.at : action.at;
    let next = clock;
    let rejection: Rejection | null = null;
    try {
      try {
        switch (action.type) {
          case "pick":
            next = applyPick(clock, { playerId: action.playerId, receivedAt: action.at, now,
              seq: action.stale ? previousSeq ?? clock.seq - 1 : clock.seq });
            break;
          case "advance": next = advanceClock(clock, now); break;
          case "pause": next = pauseClock(clock, now); break;
          case "resume": next = resumeClock(clock, now); break;
        }
      } catch (error) {
        if (!(error instanceof ClockError)) throw error;
        rejection = error.code;
      }
      assert.equal(rejection, expected);
      assert.equal(JSON.stringify(clock), saved, "transition mutated its input");
      if (rejection !== null) rejected.push([index, rejection]);
      if (action.type === "pick" && rejection === null) {
        assert.equal(next.picksMade[action.playerId], clock.picksMade[action.playerId] + 1);
        if (clock.phase === "main") {
          const seat = input.order.indexOf(action.playerId);
          const round = clock.picksMade[action.playerId];
          const slot = round * input.order.length + (round % 2 === 0 ? seat : input.order.length - 1 - seat);
          assert.equal(clock.slot, slot);
          assert.ok(slot > lastMainSlot, "main picks must be a subsequence of the complete snake");
          lastMainSlot = slot;
        }
        picks.push([action.playerId, action.at]);
        lastCommit = now;
        lookupMs += now - action.at;
      }
      if (action.type === "resume" && clock.pausedAt !== null) pausedMs += now - clock.pausedAt;
      for (const id of input.order) assert.ok(next.bankMs[id] <= clock.bankMs[id], `bank increased for ${id}`);
      const newTurns = model.issued - issuedBefore;
      if (newTurns === 0) assert.equal(next.seq, clock.seq);
      else {
        assert.ok(next.seq >= clock.seq + newTurns, "each new turn needs a fresh sequence, even without a pick");
        previousSeq = clock.seq;
      }
      if (action.type === "advance") {
        const beforeSecondPoll = JSON.stringify(next);
        assert.deepEqual(advanceClock(next, now), JSON.parse(beforeSecondPoll), "identical poll must be idempotent");
        assert.equal(JSON.stringify(next), beforeSecondPoll);
      }
      checkFrame(next, model, now);
      clock = JSON.parse(JSON.stringify(next));
    } catch (cause) {
      throw new Error(`Action ${index} ${JSON.stringify(action)}; previous state ${saved}`, { cause });
    }
  }

  assert.equal(clock.phase, "done", "the bounded script must terminate");
  assert.equal(picks.length, input.order.length * input.picksPerPlayer);
  for (const id of input.order) assert.equal(clock.picksMade[id], input.picksPerPlayer);
  assert.deepEqual(picks, model.pickLog());
  const initialBank = input.config.bankMs;
  if (initialBank !== null) {
    const charged = input.order.reduce((sum, id) => sum + initialBank - clock.bankMs[id] + clock.overtimeMs[id], 0);
    assert.equal(charged, lastCommit - input.now - pausedMs - lookupMs, "active wall time must be conserved");
  }
  return { clock, picks, rejected };
}

describe("draft clock public contract", () => {
  it.each(scenarios)("$name", (scenario) => {
    const { clock, picks, rejected } = replay(scenario.draft, scenario.actions);
    expect(picks).toEqual(scenario.picks);
    expect(rejected).toEqual(scenario.rejected ?? []);
    expect(clock.order.map((id) => clock.dropNumber[id] ?? null)).toEqual(scenario.drops);
    expect(clock.order.map((id) => clock.overtimeMs[id])).toEqual(scenario.overtime);
    expect(clock.order.map((id) => clock.config.bankMs === null ? null : clock.bankMs[id])).toEqual(scenario.banks);
  });

  it("honors a pick before the zero-grace poll and rejects a previous sequence on the same player's next snake turn", () => {
    const { rejected } = replay(draft([9, 2], 2, 5, 6, 0), [
      pause(0), poll(50), resume(50), pick(9, 55), pick(2, 56), pick(2, 56, { stale: true }), pick(2, 57), pick(9, 57),
    ]);
    expect(rejected).toEqual([[5, "stale_turn"]]);
  });

  it("uses original seat as the final fallback on a synthetic equal-drop tie", () => {
    const clock = advanceClock(createClock(draft([81, 2, 37], 1, 5, 12, 2)), 17);
    assert.equal(clock.turn?.playerId, 37);
    const tied = { ...clock, dropNumber: { ...clock.dropNumber, "81": 1, "2": 1 } };
    const after = applyPick(tied, { playerId: 37, seq: clock.seq, receivedAt: 18, now: 18 });
    expect(after.turn?.playerId).toBe(81);
  });

  it.each(Array.from({ length: 500 }, (_, index) => 20_271_202 + index))("matches the event ledger for seed %i", (seed) => {
    const { input, actions } = scriptedDraft(seed);
    replay(input, actions);
  });
});
