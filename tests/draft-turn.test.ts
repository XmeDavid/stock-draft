import { describe, expect, it } from "vitest";
import { nextPlayerId, takenPick } from "@/lib/draftTurn";
import { advanceClock, applyPick, clockView, createClock, type DraftClock } from "@/lib/draftClock";
import type { DraftPick } from "@/components/DraftBoard";

const pickAt = (clock: DraftClock, now: number) => applyPick(clock, { ...clock.turn!, receivedAt: now, now });
const next = (clock: DraftClock, now: number) => nextPlayerId({
  clock: clockView(clock, now), order: clock.order, currentPlayerId: clock.turn?.playerId ?? null,
  picksPerPlayer: clock.picksPerPlayer, currentPickIndex: 0,
});

describe("who picks next", () => {
  it.each([null, 60_000])("names the player the server really hands the turn to, on every pick (bank %s)", bankMs => {
    let clock = createClock({ order: [3, 1, 2], picksPerPlayer: 3, now: 0, config: { bankMs, overtimeShotMs: 1000 } });
    for (let now = 10; clock.turn; now += 10) {
      const expected = next(clock, now);
      clock = pickAt(clock, now);
      expect(expected).toBe(clock.turn?.playerId ?? null);
    }
  });

  it("follows the server through timeouts, skipped seats and the overtime queue", () => {
    let clock = createClock({ order: [1, 2, 3], picksPerPlayer: 3, now: 0, config: { bankMs: 1000, overtimeShotMs: 500, graceMs: 0 } });
    let timeouts = 0;
    for (let now = 0, turn = 0; clock.turn; turn++) {
      now += 100;
      // Seat 2 never answers on its main time, and every fourth turn runs out as well.
      if (turn < 25 && ((clock.phase === "main" && clock.turn.playerId === 2) || turn % 4 === 3)) {
        clock = advanceClock(clock, now += 1000);
        timeouts++;
        continue;
      }
      const expected = next(clock, now);
      clock = pickAt(clock, now);
      expect(expected).toBe(clock.turn?.playerId ?? null);
    }
    expect(timeouts).toBeGreaterThan(2);
  });

  it("follows the snake order when a draft has no stored clock", () => {
    const at = (currentPickIndex: number, currentPlayerId: number) =>
      nextPlayerId({ clock: null, order: [1, 2], picksPerPlayer: 2, currentPickIndex, currentPlayerId });
    expect([at(0, 1), at(1, 2), at(2, 2), at(3, 1)]).toEqual([2, 2, 1, null]);
  });
});

describe("companies that are already drafted", () => {
  const pick = (symbol: string, name: string, type = "equity"): DraftPick =>
    ({ id: 1, pickIndex: 0, playerId: 1, symbol, name, type, logoUrl: "", isMvp: false });
  const picks = [pick("GOOGL", "Alphabet Inc."), pick("SPY", "SPDR S&P 500", "etf")];

  it("matches another share class, a renamed listing with the same symbol, and any listing of the group", () => {
    expect(takenPick([{ symbol: "GOOG", name: "Alphabet Inc. Class C", type: "equity" }], picks)?.symbol).toBe("GOOGL");
    expect(takenPick([{ symbol: "googl", name: "Google", type: "" }], picks)?.symbol).toBe("GOOGL");
    expect(takenPick([{ symbol: "ABEA.DE", name: "Google", type: "equity" }, { symbol: "GOOGL", name: "Google", type: "equity" }], picks)?.symbol).toBe("GOOGL");
  });

  it("keeps different funds apart", () => {
    expect(takenPick([{ symbol: "IVV", name: "SPDR S&P 500", type: "etf" }], picks)).toBeUndefined();
  });
});
