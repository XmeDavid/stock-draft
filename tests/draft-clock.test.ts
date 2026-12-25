import { describe, expect, it } from "vitest";
import {
  advanceClock, applyPick, ClockError, clockView, createClock, pauseClock, releasePick, reservePick, resumeClock, turnDeadline,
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

function reserve(clock: DraftClock, receivedAt: number, now = receivedAt, holdMs = 15_000) {
  return reservePick(clock, { ...clock.turn!, receivedAt, now, holdMs });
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

  it("issues the next turn at timeout application, even after a long gap without polls", () => {
    const initial = start();
    const next = advanceClock(initial, 305);
    expect(next.turn).toEqual({ playerId: 12, issuedAt: 305, startedAt: 305, seq: initial.seq + 1, pauses: [] });
    expect(next.bankMs).toEqual({ 41: 0, 12: 100, 33: 100 });
    expect(advanceClock(next, 305)).toBe(next);
    const overtime = advanceClock(advanceClock(next, 500), 900);
    expect(overtime.dropNumber).toEqual({ 41: 1, 12: 2, 33: 3 });
    expect(overtime.phase).toBe("overtime");
    expect(overtime.picksMade).toEqual(initial.picksMade);
  });

  it("projects live overtime without preempting the picker; completed players leave the queue", () => {
    let clock = advanceClock(advanceClock(start(2, [41, 12]), 105), 210);
    const view = clockView(clock, 218);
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
    const clock = [105, 210, 315].reduce(advanceClock, start());
    const tied = { ...clock, dropNumber: { 41: 2, 12: 2, 33: 1 } };
    expect(clockView(tied, 315).overtimeQueue).toEqual([41, 12, 33]);
    expect(pick(tied, 316).turn?.playerId).toBe(41);
  });

  it("charges the full shot on a timeout and gives a lone player a fresh turn", () => {
    const clock = advanceClock(start(1, [41]), 105);
    const cap = turnDeadline(clock)!;
    expect(clockView(clock, cap + 3).players[0].overtimeMs).toBe(30);
    expect(advanceClock(clock, cap + 4)).toBe(clock);
    const next = advanceClock(clock, cap + 5);
    expect(next.turn).toMatchObject({ playerId: 41, issuedAt: cap + 5, startedAt: cap + 5, seq: clock.seq + 1 });
    expect(next.overtimeMs[41]).toBe(30);
    expect(pick(next, cap + 12).overtimeMs[41]).toBe(37);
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
    expect(resumed.turn).toEqual({ ...clock.turn, startedAt: 1200, pauses: [{ from: 30, to: 1230 }] });
    expect(turnDeadline(resumed)).toBe(1300);
    expect(resumeClock(resumed, 1250)).toBe(resumed);
    expect(pick(resumed, 1290).bankMs[41]).toBe(10);
  });

  it("holds an on-time pick through a slow lookup and polls past grace", () => {
    const initial = start();
    expect(initial.pending).toBeNull();
    let clock = reserve(initial, 99, 101);
    expect(clock.pending).toEqual({ playerId: 41, seq: initial.seq, receivedAt: 99, expiresAt: 15101 });
    for (const now of [2000, 4000, 6000]) {
      clock = advanceClock(clock, now);
      expect(clockView(clock, now)).toMatchObject({ pending: true, turnIssuedAt: 0, currentPlayerId: 41 });
    }
    const next = pick(clock, 99, 6100);
    expect(next.bankMs[41]).toBe(1);
    expect(next.pending).toBeNull();
    expect(clockView(next, 6100)).toMatchObject({ pending: false, turnIssuedAt: 6100 });
  });

  it("charges a pick being checked only the time until it arrived", () => {
    const seat = (clock: DraftClock, now: number) => clockView(clock, now).players.find(({ playerId }) => playerId === clock.turn!.playerId)!;
    expect(seat(reserve(start(), 30), 90).bankMs).toBe(70);
    const overtime = advanceClock(advanceClock(start(2, [41, 12]), 105), 210);
    expect(seat(reserve(overtime, 218), 235).overtimeMs).toBe(8);
    // An expired hold no longer stops the time.
    expect(seat(reserve(overtime, 218, 218, 5), 224).overtimeMs).toBe(14);
  });

  it("rejects double reservation and releases only the named turn", () => {
    const clock = reserve(start(), 90);
    rejects(() => reserve(clock, 91), "pick_pending");
    expect(releasePick(clock, clock.seq + 1)).toBe(clock);
    const released = releasePick(clock, clock.seq);
    expect(released.pending).toBeNull();
    expect(reserve(released, 95).pending?.receivedAt).toBe(95);
    expect(advanceClock(released, 105).seq).toBe(clock.seq + 1);
  });

  it("allows a timeout exactly when the reservation expires", () => {
    const clock = reserve(start(), 99, 100, 50);
    expect(advanceClock(clock, 149)).toBe(clock);
    const next = advanceClock(clock, 150);
    expect(next.pending).toBeNull();
    expect(next.turn?.issuedAt).toBe(150);
    expect(next.bankMs[41]).toBe(0);
    expect(() => applyPick(next, { ...clock.turn!, receivedAt: 99, now: 151 })).toThrowError(expect.objectContaining({ code: "stale_turn" }));
  });

  it("rejects a receipt before issue or inside a pause, including after resume", () => {
    const clock = resumeClock(pauseClock(pick(start(), 10), 15), 45);
    for (const operation of [pick, reserve]) {
      rejects(() => operation(clock, 9, 50), "stale_turn");
      rejects(() => operation(clock, 15, 50), "paused");
      rejects(() => operation(clock, 44, 50), "paused");
      rejects(() => operation(pauseClock(clock, 48), 49, 50), "paused");
      rejects(() => operation(clock, 141, 150), "expired");
    }
    expect(pick(clock, 45, 50).bankMs[12]).toBe(95);
  });

  it("charges only pauses before receipt and issues the next turn paused at commit", () => {
    let clock = resumeClock(pauseClock(start(), 10), 30);
    clock = resumeClock(pauseClock(clock, 60), 90);
    clock = pauseClock(clock, 95);
    const held = reserve(clock, 50, 100);
    const next = pick(held, 50, 115);
    expect(next.bankMs[41]).toBe(70);
    expect(next.pausedAt).toBe(115);
    expect(next.turn).toMatchObject({ issuedAt: 115, startedAt: 115, pauses: [] });
    expect(turnDeadline(resumeClock(next, 150))).toBe(250);
    expect(pick(held, 50, 115).pending).toBeNull();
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
      expect(spent).toBeLessThanOrEqual(now - pausedTime - resolutionTime);
    }
  });
});
