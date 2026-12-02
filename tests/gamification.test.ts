import { describe, expect, it } from "vitest";
import { buildWeeklyMatchups, daysLed, matchupThrough, matchupWeek, pairingsForWeek, personalityFor, ranksForValues } from "@/lib/gamification";

describe("gamification", () => {
  it("calculates ranks and credits tied daily leaders", () => {
    expect(ranksForValues([
      { playerId: 1, value: 9000 },
      { playerId: 2, value: 11000 },
    ]).get(2)).toBe(1);
    const led = daysLed([
      { playerId: 1, date: new Date("2026-08-01"), totalValue: 11000 },
      { playerId: 2, date: new Date("2026-08-01"), totalValue: 11000 },
      { playerId: 1, date: new Date("2026-08-02"), totalValue: 10000 },
      { playerId: 2, date: new Date("2026-08-02"), totalValue: 12000 },
    ]);
    expect(led.get(1)).toBe(1);
    expect(led.get(2)).toBe(2);
  });

  it("rotates weekly opponents without duplicating players", () => {
    const players = [1, 2, 3, 4].map((id) => ({ id, name: `P${id}` }));
    expect(pairingsForWeek(players, 1)).toHaveLength(2);
    const weekTwo = pairingsForWeek(players, 2).flat().map((player) => player.id);
    expect(new Set(weekTwo).size).toBe(4);
  });

  it("assigns a portfolio personality", () => {
    expect(personalityFor(["crypto", "crypto", "crypto", "crypto", "equity"])).toBe("Crypto Maximalist");
    expect(personalityFor(["equity", "etf", "crypto"])).toBe("Chaos Diversifier");
  });

  it("includes the race-start day in the first weekly return", () => {
    const players = [{ id: 1, name: "Ana" }, { id: 2, name: "Bo" }];
    const points = [
      { playerId: 1, date: new Date("2026-08-03T00:00:00Z"), totalValue: 10000 },
      { playerId: 1, date: new Date("2026-08-09T00:00:00Z"), totalValue: 11000 },
      { playerId: 2, date: new Date("2026-08-03T00:00:00Z"), totalValue: 10000 },
      { playerId: 2, date: new Date("2026-08-09T00:00:00Z"), totalValue: 9000 },
    ];
    const [matchup] = buildWeeklyMatchups(
      players,
      points,
      new Date("2026-08-03T15:30:00Z"),
      new Date("2026-08-10T15:30:00Z")
    );
    expect(matchup.returnA).toBeCloseTo(10);
    expect(matchup.returnB).toBeCloseTo(-10);
    expect(matchup.winnerId).toBe(1);
  });

  it.each([0, -500])("does not award a matchup from a non-positive opening value of %i", (opening) => {
    const start = new Date("2027-01-04Z");
    const end = new Date("2027-01-10Z");
    const [matchup] = buildWeeklyMatchups([{ id: 1, name: "Ada" }, { id: 2, name: "Grace" }], [
      { playerId: 1, date: start, totalValue: opening }, { playerId: 1, date: end, totalValue: 50 },
      { playerId: 2, date: start, totalValue: 10000 }, { playerId: 2, date: end, totalValue: 9000 },
    ], start, end);
    expect(matchup).toMatchObject({ returnA: null, returnB: -10, winnerId: null });
  });
});

describe("matchup schedule helpers", () => {
  it("counts weeks from the start date's UTC midnight", () => {
    const startedAt = new Date("2026-09-01T08:00:00Z");
    expect(matchupWeek(startedAt, new Date("2026-09-01T07:59:00Z"))).toBe(1);
    expect(matchupWeek(startedAt, new Date("2026-09-07T23:59:59Z"))).toBe(1);
    expect(matchupWeek(startedAt, new Date("2026-09-08T00:00:00Z"))).toBe(2);
  });

  it("stops the schedule at the finish, else at a passed end, else now", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const finishedAt = new Date("2026-11-20T00:00:00Z");
    const pastEnd = new Date("2026-11-30T00:00:00Z");
    const futureEnd = new Date("2026-12-31T00:00:00Z");
    expect(matchupThrough(finishedAt, pastEnd, now)).toEqual(finishedAt);
    expect(matchupThrough(null, pastEnd, now)).toEqual(pastEnd);
    expect(matchupThrough(null, futureEnd, now)).toEqual(now);
    expect(matchupThrough(null, null, now)).toEqual(now);
  });
});
