import { describe, expect, it } from "vitest";
import { buildWeeklyMatchups, daysLed, matchupThrough, matchupWeek, pairingsForWeek, personalityFor, ranksForValues, withLiveValues } from "@/lib/gamification";

describe("gamification", () => {
  it("calculates ranks and credits tied daily leaders", () => {
    expect(ranksForValues([
      { playerId: 1, value: 9000 },
      { playerId: 2, value: 11000 },
    ]).get(2)).toBe(1);
    // Level players share a place, and the places they fill are skipped.
    expect([...ranksForValues([{ playerId: 1, value: 9000 }, { playerId: 2, value: 9000 }, { playerId: 3, value: 8000 }])])
      .toEqual([[1, 1], [2, 1], [3, 3]]);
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

describe("weekly returns across week boundaries", () => {
  const ana = { id: 1, name: "Ana" };
  const bo = { id: 2, name: "Bo" };
  const startedAt = new Date("2026-08-03T13:30:00Z");
  const series = (playerId: number, values: [string, number][]) =>
    values.map(([date, totalValue]) => ({ playerId, date: new Date(date), totalValue }));
  const steady = (dates: string[]) => series(bo.id, dates.map((date) => [date, 10000]));
  const weeks = (points: ReturnType<typeof series>, through: string) =>
    buildWeeklyMatchups([ana, bo], points, startedAt, new Date(through));
  /** Total growth factor from a player's weekly returns, skipping weeks without one. */
  const compounded = (returns: (number | null)[]) =>
    returns.reduce<number>((total, value) => total * (1 + (value ?? 0) / 100), 1);

  it("counts the move from the previous week's last snapshot, which can decide the week", () => {
    const [first, second, third] = weeks([
      ...series(1, [["2026-08-03", 10000], ["2026-08-07", 10000], ["2026-08-10", 12000], ["2026-08-14", 12000], ["2026-08-17", 9000], ["2026-08-21", 9900]]),
      ...series(2, [["2026-08-03", 10000], ["2026-08-07", 10100], ["2026-08-10", 10100], ["2026-08-14", 10605], ["2026-08-17", 10605], ["2026-08-21", 10605]]),
    ], "2026-08-24T00:00:00Z");

    expect(first.returnA).toBeCloseTo(0);
    expect(first.returnB).toBeCloseTo(1);
    expect(first.winnerId).toBe(bo.id);
    // Inside week 2 alone Bo leads 5% to 0%; Ana's weekend jump wins it.
    expect(second.returnA).toBeCloseTo(20);
    expect(second.returnB).toBeCloseTo(5);
    expect(second.winnerId).toBe(ana.id);
    // Inside week 3 alone Ana leads 10% to 0%; the weekend drop loses it.
    expect(third.returnA).toBeCloseTo(-17.5);
    expect(third.returnB).toBeCloseTo(0);
    expect(third.winnerId).toBe(bo.id);
  });

  it("needs only one snapshot inside a week that has an earlier one", () => {
    const [first, second] = weeks([
      ...series(1, [["2026-08-03", 10000], ["2026-08-12", 10300]]),
      ...steady(["2026-08-03", "2026-08-07", "2026-08-12"]),
    ], "2026-08-17T00:00:00Z");
    // A lone first snapshot has nothing to be compared with.
    expect(first).toMatchObject({ returnA: null, returnB: 0, winnerId: null });
    expect(second.returnA).toBeCloseTo(3);
    expect(second.winnerId).toBe(ana.id);
  });

  it("gives an empty week no result and its move to the next week with a snapshot", () => {
    const [, second, third] = weeks([
      ...series(1, [["2026-08-03", 10000], ["2026-08-07", 11000], ["2026-08-19", 12100]]),
      ...steady(["2026-08-03", "2026-08-07", "2026-08-19"]),
    ], "2026-08-24T00:00:00Z");
    expect(second).toMatchObject({ returnA: null, returnB: null, winnerId: null, complete: true });
    expect(third.returnA).toBeCloseTo(10);
    expect(third.winnerId).toBe(ana.id);
  });

  it("compounds to the first-to-last return with gaps, duplicates, unsorted input and unequal coverage", () => {
    const matchups = weeks([
      ...series(1, [
        ["2026-08-26", 9300], ["2026-08-03T18:00:00Z", 10400], ["2026-08-10", 9900], ["2026-08-03T08:00:00Z", 10000],
        ["2026-08-31", 12500], ["2026-08-09", 10700], ["2026-08-26", 9300], ["2026-08-16T23:59:59Z", 10900],
      ]),
      // Joins in week 2 with the same snapshot listed twice, and misses week 4.
      ...series(2, [["2026-09-02", 9000], ["2026-08-12", 8000], ["2026-08-12", 8000], ["2026-08-17", 8800]]),
    ], "2026-09-06T23:00:00Z");
    const returnsA = matchups.map((matchup) => matchup.returnA);
    const returnsB = matchups.map((matchup) => matchup.returnB);

    expect(returnsA.map((value) => value === null)).toEqual([false, false, true, false, false]);
    expect(returnsB.map((value) => value === null)).toEqual([true, true, false, true, false]);
    expect(compounded(returnsA)).toBeCloseTo(12500 / 10000, 10);
    expect(compounded(returnsB)).toBeCloseTo(9000 / 8000, 10);
  });
});

describe("the open week", () => {
  const startedAt = new Date("2027-01-04T15:30:00Z");
  const players = [{ id: 1, name: "Ana" }, { id: 2, name: "Bo" }];
  const saved = (dates: string[]) => dates.flatMap((date) => players.map(({ id }) => ({ playerId: id, date: new Date(date), totalValue: 10000 })));
  const live = [{ playerId: 1, value: 10500 }, { playerId: 2, value: 9900 }];
  const weeks = (points: ReturnType<typeof saved>, now: Date) => buildWeeklyMatchups(players, points, startedAt, now, true, 10000);

  it("follows the live values and leaves the weeks before it alone", () => {
    const now = new Date("2027-01-13T10:00:00Z");
    const points = saved(["2027-01-04", "2027-01-10", "2027-01-12"]);
    const [first, second] = weeks(withLiveValues(points, live, startedAt, { savedAt: new Date("2027-01-12T18:01:00Z"), finalHour: 18, now }), now);
    expect(first).toEqual(weeks(points, now)[0]);
    expect(second).toMatchObject({ winnerId: 1, complete: false });
    expect(second.returnA).toBeCloseTo(5);
    expect(second.returnB).toBeCloseTo(-1);
  });

  it("stops at the final save of its last day, which is its result", () => {
    const points = saved(["2027-01-04", "2027-01-10"]);
    const at = (savedAt: string, now: string) =>
      withLiveValues(points, live, startedAt, { savedAt: new Date(savedAt), finalHour: 22, now: new Date(now) });
    // Saved at 18:00 and 22:00: only the second one ends the week.
    expect(at("2027-01-10T18:01:00Z", "2027-01-10T21:00:00Z")).toHaveLength(points.length + 2);
    expect(at("2027-01-10T22:01:00Z", "2027-01-10T23:00:00Z")).toBe(points);
    expect(at("2027-01-10T22:01:00Z", "2027-01-11T00:00:00Z")).toHaveLength(points.length + 2);
  });
});

describe("week 1 of a race with shorts", () => {
  const players = [{ id: 1, name: "Ana" }, { id: 2, name: "Bo" }];
  const startedAt = new Date("2027-01-04T15:30:00Z");
  // The daily snapshot replaced the opening one, so the first row already holds the first day's move.
  const points = [
    [1, "2027-01-04", 10500], [1, "2027-01-08", 10500], [1, "2027-01-15", 10710],
    [2, "2027-01-04", 9900], [2, "2027-01-08", 10098], [2, "2027-01-15", 10098],
  ].map(([playerId, date, totalValue]) => ({ playerId: Number(playerId), date: new Date(date), totalValue: Number(totalValue) }));
  const weeks = (hasShorts: boolean, capital?: number, rows = points) =>
    buildWeeklyMatchups(players, rows, startedAt, new Date("2027-01-18T00:00:00Z"), hasShorts, capital);

  it("counts the first day's move from the starting capital, which can decide the week", () => {
    const [first, second] = weeks(true, 10000);
    expect(first.returnA).toBeCloseTo(5);
    expect(first.returnB).toBeCloseTo(0.98);
    expect(first.winnerId).toBe(1);
    // Later weeks still start from the last snapshot before them.
    expect(second.returnA).toBeCloseTo(2);
    expect(second.returnB).toBeCloseTo(0);
  });

  it("has a result from the first day's snapshot alone", () => {
    const [first] = weeks(true, 10000, points.filter(({ date }) => date.getUTCDate() === 4));
    expect(first).toMatchObject({ winnerId: 1 });
    expect(first.returnA).toBeCloseTo(5);
    expect(first.returnB).toBeCloseTo(-1);
  });

  it("leaves a race without shorts exactly as it was, capital or not", () => {
    expect(weeks(false, 10000)).toEqual(weeks(false));
    expect(weeks(false, 10000)[0]).toMatchObject({ returnA: 0, winnerId: 2 });
    const lone = points.filter(({ date }) => date.getUTCDate() === 4);
    expect(weeks(false, 10000, lone)[0]).toMatchObject({ returnA: null, returnB: null });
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
