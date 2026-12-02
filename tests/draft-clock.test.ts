import { describe, expect, it } from "vitest";
import {
  advanceClock, applyPick, ClockError, clockView, createClock, pauseClock, resumeClock, turnDeadline,
  type ClockErrorCode, type DraftClock,
} from "@/lib/draftClock";

function start(picksPerPlayer = 2, order = [41, 12, 33], bankMs: number | null = 100) {
  return createClock({ order, picksPerPlayer, now: 0, config: { bankMs, overtimeShotMs: 30, graceMs: 5 } });
}

function pick(clock: DraftClock, receivedAt: number, now = receivedAt) {
  const { playerId, seq } = clock.turn!;
  return applyPick(clock, { playerId, seq, receivedAt, now });
}

function rejects(operation: () => unknown, code: ClockErrorCode) {
  expect(operation).toThrowError(ClockError);
  expect(operation).toThrowError(expect.objectContaining({ code }));
}

describe("draft time bank", () => {
  it("snakes in seat order, even for consecutive turns by the same seat", () => {
    let clock = start(3);
    const turns = [41, 12, 33, 33, 12, 41, 41, 12, 33];
    for (const [slot, playerId] of turns.entries()) {
      expect(clock.turn?.playerId).toBe(playerId);
      expect(clock.slot).toBe(slot);
      clock = pick(clock, slot + 1);
    }
    expect(clock.phase).toBe("done");
    expect(clock.turn).toBeNull();
    expect(clock.picksMade).toEqual({ 41: 3, 12: 3, 33: 3 });
    expect(clock.bankMs).toEqual({ 41: 97, 12: 97, 33: 97 });
    expect(turnDeadline(clock)).toBeNull();
    rejects(() => applyPick(clock, { playerId: 33, seq: clock.seq, receivedAt: 10, now: 10 }), "done");
  });

  it("drops without consuming a pick and skips the player's other snake slots", () => {
    const initial = start();
    const clock = advanceClock(initial, 105);
    expect(initial.bankMs[41]).toBe(100);
    expect(clock.bankMs[41]).toBe(0);
    expect(clock.dropNumber).toEqual({ 41: 1 });
    expect(clock.picksMade[41]).toBe(0);
    expect(clockView(clock, 105).overtimeQueue).toEqual([41]);
    let current = clock;
    for (const [index, playerId] of [12, 33, 33, 12].entries()) {
      expect(current.turn?.playerId).toBe(playerId);
      current = pick(current, 105 + index);
    }
    expect(current.phase).toBe("overtime");
    current = pick(current, 120);
    expect(current.turn?.playerId).toBe(41);
    expect(pick(current, 125).phase).toBe("done");
  });

  it("accepts at the deadline despite a commit after grace, but not one millisecond late", () => {
    const clock = start();
    rejects(() => pick(clock, 101), "expired");
    expect(advanceClock(clock, 104)).toBe(clock);
    const next = pick(clock, 100, 120);
    expect(next.bankMs[41]).toBe(0);
    expect(next.dropNumber).toEqual({});
    expect(next.turn?.startedAt).toBe(120);
    expect(turnDeadline(next)).toBe(220);
  });

  it("rejects the wrong player and a stale sequence after either kind of turn change", () => {
    const clock = start(2, [41]);
    const input = { playerId: 41, seq: clock.seq, receivedAt: 2, now: 2 };
    rejects(() => applyPick(clock, { ...input, playerId: 12 }), "not_your_turn");
    rejects(() => applyPick(pick(clock, 1), input), "stale_turn");
    rejects(() => applyPick(advanceClock(clock, 105), input), "stale_turn");
  });

  it("chains deadlines rather than observation times when everyone drops in round one", () => {
    const initial = start();
    const overtime = advanceClock(initial, 305);
    expect(overtime.phase).toBe("overtime");
    expect(overtime.turn).toEqual({ playerId: 33, startedAt: 300, seq: initial.seq + 3 });
    expect(overtime.dropNumber).toEqual({ 41: 1, 12: 2, 33: 3 });
    const next = advanceClock(initial, 365);
    expect(next.turn).toEqual({ playerId: 41, startedAt: 360, seq: initial.seq + 5 });
    expect(next.overtimeMs).toEqual({ 33: 30, 12: 30, 41: 0 });
    expect(next.picksMade).toEqual(initial.picksMade);
    expect(advanceClock(next, 365)).toBe(next);
  });

  it("projects live overtime without preempting the picker; completed players leave the queue", () => {
    let clock = advanceClock(start(2, [41, 12]), 205);
    const view = clockView(clock, 208);
    expect(view.currentPlayerId).toBe(12);
    expect(view.players.find(player => player.playerId === 12)?.overtimeMs).toBe(8);
    expect(view.overtimeQueue).toEqual([41, 12]);
    expect(advanceClock(clock, 225)).toBe(clock);
    clock = pick(clock, 225);
    expect(clock.turn?.playerId).toBe(41);
    clock = pick(clock, 230);
    expect(clock.turn?.playerId).toBe(41);
    clock = pick(clock, 235);
    expect(clockView(clock, 235).overtimeQueue).toEqual([12]);
    expect(pick(clock, 255).phase).toBe("done");
  });

  it("uses seat order as the final tiebreaker, rather than numeric player id", () => {
    const clock = advanceClock(start(), 305);
    const tied = { ...clock, dropNumber: { 41: 2, 12: 2, 33: 1 } };
    expect(clockView(tied, 300).overtimeQueue).toEqual([41, 12, 33]);
    expect(pick(tied, 301).turn?.playerId).toBe(41);
  });

  it("charges the full shot on a timeout and gives a lone player a fresh turn", () => {
    const clock = advanceClock(start(1, [41]), 105);
    const cap = turnDeadline(clock)!;
    expect(clockView(clock, cap + 3).players[0].overtimeMs).toBe(30);
    expect(advanceClock(clock, cap + 4)).toBe(clock);
    const next = advanceClock(clock, cap + 5);
    expect(next.turn).toEqual({ playerId: 41, startedAt: cap, seq: clock.seq + 1 });
    expect(next.overtimeMs[41]).toBe(30);
    expect(pick(next, cap + 12).overtimeMs[41]).toBe(42);
  });

  it("untimed drafts never charge, time out, or enter overtime", () => {
    let clock = start(2, [41, 12], null);
    for (const [slot, playerId] of [41, 12, 12, 41].entries()) {
      const now = (slot + 1) * 1e9;
      expect(advanceClock(clock, now)).toBe(clock);
      expect(turnDeadline(clock)).toBeNull();
      expect(clockView(clock, now).players.every(player => player.bankMs === null)).toBe(true);
      expect(clock.turn?.playerId).toBe(playerId);
      clock = pick(clock, now);
    }
    expect(clock.phase).toBe("done");
    expect(clock.dropNumber).toEqual({});
  });

  it("freezes the live balance while paused and shifts the same turn on resume", () => {
    const clock = start();
    const paused = pauseClock(clock, 30);
    expect(turnDeadline(paused)).toBeNull();
    expect(clockView(paused, 1200).players[0].bankMs).toBe(70);
    expect(clockView(paused, 1200).paused).toBe(true);
    expect(advanceClock(paused, 1200)).toBe(paused);
    expect(pauseClock(paused, 900)).toBe(paused);
    rejects(() => pick(paused, 900), "paused");
    const resumed = resumeClock(paused, 1230);
    expect(resumed.turn).toEqual({ ...clock.turn, startedAt: 1200 });
    expect(turnDeadline(resumed)).toBe(1300);
    expect(resumeClock(resumed, 1250)).toBe(resumed);
    expect(pick(resumed, 1290).bankMs[41]).toBe(10);
  });

  it("conserves active time and terminates with exactly the pick quota in mixed drafts", () => {
    for (let variant = 1; variant <= 30; variant++) {
      let clock = start(4), now = 0, pausedTime = 0, resolutionTime = 0;
      for (let step = 0; clock.turn && step < 200; step++) {
        const before = clock;
        if (step % 5 === 0) {
          clock = resumeClock(pauseClock(clock, now), now + variant);
          now += variant;
          pausedTime += variant;
        }
        now += (variant * 7 + step * 23) % (clock.phase === "main" ? 120 : 25);
        if (now > turnDeadline(clock)!) {
          now = Math.max(now, turnDeadline(clock)! + clock.config.graceMs);
          clock = advanceClock(clock, now);
        } else {
          clock = pick(clock, now, now + 2);
          now += 2;
          resolutionTime += 2;
        }
        for (const id of clock.order) {
          expect(clock.bankMs[id]).toBeGreaterThanOrEqual(0);
          expect(clock.bankMs[id]).toBeLessThanOrEqual(before.bankMs[id]);
          expect(clock.picksMade[id]).toBeLessThanOrEqual(4);
        }
      }
      expect(clock.phase).toBe("done");
      expect(clock.picksMade).toEqual({ 41: 4, 12: 4, 33: 4 });
      const spent = clock.order.reduce((sum, id) => sum + 100 - clock.bankMs[id] + clock.overtimeMs[id], 0);
      expect(spent).toBe(now - pausedTime - resolutionTime);
    }
  });
});
