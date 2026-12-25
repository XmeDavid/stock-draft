import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { createClock, advanceClock, applyPick, pauseClock, resumeClock, reservePick, releasePick, undoPick,
  turnDeadline, clockView, ClockError } from "@/lib/draftClock";
import { DraftTimeline, overtimeOrder, type Action, type Draft, type Rejection } from "./helpers/draftClockOracle";
import { draft, pause, pick, poll, reserve, resume, scenarios } from "./helpers/draftClockScenarios";
import { draftSeeds, scriptedDraft } from "./helpers/draftClockFuzz";

type Clock = ReturnType<typeof createClock>;

/**
 * The clock with only its two newest history entries, which are all a transition can add or remove.
 * Every action is serialized several times; the whole history is checked once, at the end of a replay.
 */
function recent(clock: Clock): Clock {
  return clock.history ? { ...clock, history: clock.history.slice(-2) } : clock;
}

function checkFrame(clock: Clock, model: DraftTimeline, now: number) {
  const saved = JSON.stringify(recent(clock));
  assert.deepEqual(JSON.parse(saved), recent(clock));
  assert.equal(clock.version, 1);
  assert.deepEqual(clock.order, model.draft.order);
  assert.deepEqual(clock.config, model.draft.config);
  assert.equal(clock.picksPerPlayer, model.draft.picksPerPlayer);
  assert.equal(clock.phase, model.turn?.phase ?? "done");
  assert.equal(clock.pausedAt, model.pausedAt);
  assert.equal(turnDeadline(clock), model.deadline());
  assert.ok(Number.isSafeInteger(clock.seq));
  if (!model.pending) assert.equal(clock.pending, null);
  else if (model.holdsTurn(now) || clock.pending !== null) {
    assert.deepEqual(clock.pending, { ...model.pending, seq: clock.seq });
  }
  if (model.turn) {
    assert.ok(clock.turn);
    assert.equal(clock.turn.playerId, model.turn.playerId);
    assert.equal(clock.turn.issuedAt, model.turn.issuedAt);
    assert.equal(clock.turn.startedAt, model.startedAt);
    assert.deepEqual(clock.turn.pauses, model.turn.pauses);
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
  assert.equal(view.turnStartedAt, model.startedAt);
  assert.equal(view.turnIssuedAt, model.turn?.issuedAt ?? null);
  assert.equal(view.pending, model.holdsTurn(now));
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
  if (clock.phase !== "overtime" || now === model.turn?.issuedAt) {
    assert.deepEqual(view.overtimeQueue, overtimeOrder(model.accounts, model.draft.picksPerPlayer));
  }
  assert.equal(JSON.stringify(recent(clock)), saved, "reading the deadline or view mutated the persisted clock");
}

function replay(input: Draft, actions: Action[], clockInput: Parameters<typeof createClock>[0] = input) {
  const model = new DraftTimeline(input);
  let clock = createClock(structuredClone(clockInput));
  let previousSeq: number | undefined;
  let highestSeq = clock.seq;
  let lastMainSlot = -1;
  let activeMs = 0;
  let wall = input.now;
  let paused = false;
  const picks: [number, number][] = [];
  const rejected: [number, Rejection][] = [];
  checkFrame(clock, model, input.now);

  for (const [index, action] of actions.entries()) {
    const issuedBefore = model.issued;
    const now = action.at;
    assert.ok(now >= wall, "actions must be ordered by processing time, not receipt time");
    if (model.turn && !paused) activeMs += now - wall;
    wall = now;
    if (action.type === "pause" && model.turn) paused = true;
    if (action.type === "resume") paused = false;
    const expected = model.act(action);
    const saved = JSON.stringify(recent(clock));
    let next = clock;
    let rejection: Rejection | null = null;
    try {
      try {
        switch (action.type) {
          case "reserve":
          case "pick": {
            const request = { playerId: action.playerId, receivedAt: action.receivedAt ?? now, now,
              seq: action.stale ? previousSeq ?? clock.seq - 1 : clock.seq };
            next = action.type === "reserve" ? reservePick(clock, { ...request, holdMs: action.holdMs }) : applyPick(clock, request);
            break;
          }
          case "release":
            next = releasePick(clock, action.stale ? previousSeq ?? clock.seq - 1 : clock.seq);
            break;
          case "advance": next = advanceClock(clock, now); break;
          case "pause": next = pauseClock(clock, now); break;
          case "resume": next = resumeClock(clock, now); break;
          case "undo": next = undoPick(clock, now); break;
        }
      } catch (error) {
        if (!(error instanceof ClockError)) throw error;
        rejection = error.code;
      }
      assert.equal(rejection, expected);
      assert.equal(JSON.stringify(recent(clock)), saved, "transition mutated its input");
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
        picks.push([action.playerId, action.receivedAt ?? now]);
      }
      if (action.type === "undo" && rejection === null) {
        paused = true;
        picks.pop();
        if (next.phase === "main") lastMainSlot = next.slot - 1;
      }
      for (const id of input.order) {
        const most = action.type === "undo" ? input.config.bankMs ?? 0 : clock.bankMs[id];
        assert.ok(next.bankMs[id] <= most, `bank increased for ${id}`);
      }
      const initialBank = input.config.bankMs;
      if (initialBank !== null) {
        const charged = input.order.reduce((sum, id) => sum + initialBank - next.bankMs[id] + next.overtimeMs[id], 0);
        assert.ok(charged <= activeMs, `charged ${charged} ms for only ${activeMs} ms of active wall time`);
      }
      const newTurns = model.issued - issuedBefore;
      if (newTurns === 0) assert.equal(next.seq, clock.seq);
      else {
        assert.ok(next.seq >= highestSeq + newTurns, "each new turn needs a fresh sequence, even without a pick");
        previousSeq = clock.seq;
        highestSeq = next.seq;
      }
      if (action.type === "advance") {
        const beforeSecondPoll = JSON.stringify(recent(next));
        assert.deepEqual(recent(advanceClock(next, now)), JSON.parse(beforeSecondPoll), "identical poll must be idempotent");
        assert.equal(JSON.stringify(recent(next)), beforeSecondPoll);
      }
      checkFrame(next, model, now);
      assert.equal(next.history?.length ?? 0, picks.length);
      clock = { ...JSON.parse(JSON.stringify(recent(next))), ...(next.history && { history: next.history }) };
    } catch (cause) {
      throw new Error(`Action ${index} ${JSON.stringify(action)}; previous state ${saved}`, { cause });
    }
  }

  assert.equal(clock.phase, "done", "the bounded script must terminate");
  assert.equal(picks.length, input.order.length * input.picksPerPlayer);
  for (const id of input.order) assert.equal(clock.picksMade[id], input.picksPerPlayer);
  assert.deepEqual(picks, model.pickLog());
  assert.deepEqual(clock.history?.map(({ playerId }) => playerId), picks.map(([playerId]) => playerId));
  assert.deepEqual(JSON.parse(JSON.stringify(clock.history)), clock.history);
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
    const clock = [7, 14, 21].reduce((state, at) => advanceClock(state, at), createClock(draft([81, 2, 37], 1, 5, 12, 2)));
    assert.equal(clock.turn?.playerId, 37);
    const tied = { ...clock, dropNumber: { ...clock.dropNumber, "81": 1, "2": 1 } };
    const after = applyPick(tied, { playerId: 37, seq: clock.seq, receivedAt: 22, now: 22 });
    expect(after.turn?.playerId).toBe(81);
  });

  it("defaults omitted grace to 1000 ms at runtime, with an inclusive timeout boundary", () => {
    // The published ClockConfig type requires graceMs; exercise the documented default as a JS caller.
    const input = { order: [9, 2], picksPerPlayer: 1, config: { bankMs: 50, overtimeShotMs: 5 }, now: 100 };
    const clock: Clock = Reflect.apply(createClock, undefined, [input]);
    expect(clock.config.graceMs).toBe(1000);
    expect(advanceClock(clock, 1149).turn?.playerId).toBe(9);
    expect(advanceClock(clock, 1150).turn).toMatchObject({ playerId: 2, issuedAt: 1150 });
  });

  it("validates the reservation owner, sequence and terminal state without starting another lookup", () => {
    const { rejected } = replay(draft([9, 2], 1, 8, 4, 2), [reserve(2, 0, 10), pick(9, 1),
      reserve(2, 1, 10, { stale: true }), reserve(2, 2, 10), pick(2, 4, { receivedAt: 2 }), reserve(2, 5, 10)]);
    expect(rejected).toEqual([[0, "not_your_turn"], [2, "stale_turn"], [5, "done"]]);
  });

  it.each(draftSeeds)("matches the event ledger for seed %i", (seed) => {
    const { input, clockInput, actions } = scriptedDraft(seed);
    replay(input, actions, clockInput);
  });

  it.each(draftSeeds)("matches the event ledger with undos for seed %i", (seed) => {
    const { input, clockInput, actions } = scriptedDraft(seed, { undos: true });
    replay(input, actions, clockInput);
  });
});
