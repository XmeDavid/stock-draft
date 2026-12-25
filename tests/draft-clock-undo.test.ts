import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
  advanceClock, applyPick, ClockError, clockView, createClock, pauseClock, releasePick, reservePick, resumeClock, undoPick, type DraftClock,
} from "@/lib/draftClock";
import { draftSeeds, scriptedDraft } from "./helpers/draftClockFuzz";
import type { Action } from "./helpers/draftClockOracle";

function step(clock: DraftClock, action: Action): DraftClock {
  const { at: now } = action;
  switch (action.type) {
    case "advance": return advanceClock(clock, now);
    case "pause": return pauseClock(clock, now);
    case "resume": return resumeClock(clock, now);
    case "undo": return undoPick(clock, now);
    case "release": return action.stale ? clock : releasePick(clock, clock.seq);
    default: {
      const request = { playerId: action.playerId, seq: action.stale ? -1 : clock.seq, receivedAt: action.receivedAt ?? now, now };
      return action.type === "reserve" ? reservePick(clock, { ...request, holdMs: action.holdMs }) : applyPick(clock, request);
    }
  }
}

/** Everything but the sequence, the reservation and wall-clock times. */
const settled = (clock: DraftClock) =>
  ({ ...clock, history: clock.history ?? [], turn: clock.turn?.playerId ?? null, seq: 0, pending: null, pausedAt: null });

const batches = Array.from({ length: 10 }, (_, batch) => ({ batch, seeds: draftSeeds.slice(batch * 10, batch * 10 + 10) }));

describe("undoing a pick", () => {
  const seen = new Set<string>();
  it.each(batches)("leaves no trace when the same pick is made again at the same turn time (batch $batch)", ({ seeds }) => {
    for (const seed of seeds) {
      const { clockInput, actions } = scriptedDraft(seed);
      let clock = createClock(clockInput);
      for (const action of actions) {
        let next: DraftClock;
        try { next = step(clock, action); } catch (error) {
          if (!(error instanceof ClockError)) throw error;
          continue;
        }
        if (action.type === "pick") {
          const { at } = action;
          const undone = undoPick(pauseClock(next, at), at + 7);
          assert.ok(undone.seq > next.seq);
          assert.equal(undone.pending, null);
          assert.deepEqual(settled(undone), settled(clock));
          assert.equal(at + 7 - undone.turn!.issuedAt, next.history!.at(-1)!.usedMs);
          assert.deepEqual(clockView(undone, at + 5000), { ...clockView(undone, at + 7), serverNow: at + 5000 });
          const resumed = resumeClock(undone, at + 9000);
          const again = applyPick(resumed, { ...resumed.turn!, receivedAt: at + 9000, now: at + 9000 });
          assert.deepEqual(settled(again), settled(next));
          seen.add(`${clock.phase} to ${next.phase}`);
          if (clock.config.bankMs === null) seen.add("untimed");
        }
        clock = next;
      }
    }
  });

  it("tried that on every kind of turn change", () => {
    expect([...seen].sort()).toEqual(["main to done", "main to main", "main to overtime", "overtime to done", "overtime to overtime", "untimed"]);
  });

  it.each(batches)("walks back from a finished draft to its first pick, keeping only the seq (batch $batch)", ({ seeds }) => {
    for (const seed of seeds) {
      const { input, clockInput, actions } = scriptedDraft(seed);
      const first = createClock(clockInput);
      let clock = first;
      for (const action of actions) {
        try { clock = step(clock, action); } catch (error) { if (!(error instanceof ClockError)) throw error; }
      }
      assert.equal(clock.phase, "done");
      const [firstMoment] = clock.history!;
      for (let left = input.order.length * input.picksPerPlayer; left > 0; left--) {
        const { seq } = clock;
        clock = undoPick(clock, 2e12);
        assert.ok(clock.seq > seq);
      }
      assert.deepEqual(clock.picksMade, first.picksMade);
      assert.deepEqual(clock.dropNumber, firstMoment.dropNumber);
      assert.deepEqual(clock.history, []);
      assert.throws(() => undoPick(clock, 2e12), { code: "no_history" });
    }
  });

  it("plays on from a clock stored before undo existed, and undoes only the picks it saw", () => {
    const pickNow = (clock: DraftClock, now: number) => applyPick(clock, { ...clock.turn!, receivedAt: now, now });
    const stored = pickNow(createClock({ order: [4, 9], picksPerPlayer: 2, now: 0,
      config: { bankMs: 100, overtimeShotMs: 30 } }), 10);
    delete stored.history;
    expect(() => undoPick(pauseClock(stored, 20), 20)).toThrowError(expect.objectContaining({ code: "no_history" }));
    const undone = undoPick(pauseClock(pickNow(stored, 25), 30), 40);
    expect(undone.turn).toMatchObject({ playerId: 9 });
    expect(undone.bankMs).toEqual(stored.bankMs);
    expect(() => undoPick(undone, 50)).toThrowError(expect.objectContaining({ code: "no_history" }));
    const rest = [60, 70, 80].reduce(pickNow, resumeClock(undone, 55));
    expect(rest.phase).toBe("done");
  });

  it("keeps the history out of the view the API sends", () => {
    let clock = createClock({ order: [4, 9], picksPerPlayer: 5, now: 0, config: { bankMs: 100, overtimeShotMs: 30 } });
    const keys = Object.keys(clockView(clock, 0));
    for (let now = 1; now < 9; now++) clock = applyPick(clock, { ...clock.turn!, receivedAt: now, now });
    expect(clock.history).toHaveLength(8);
    expect(Object.keys(clockView(clock, 9))).toEqual(keys);
    expect(JSON.stringify(clockView(clock, 9))).not.toMatch(/history|usedMs/);
  });
});
