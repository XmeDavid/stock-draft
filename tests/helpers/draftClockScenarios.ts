import type { Action, Draft, Rejection } from "./draftClockOracle";

export const pick = (playerId: number, at: number, options: { commitAt?: number; stale?: true } = {}): Action =>
  ({ type: "pick", playerId, at, ...options });
export const poll = (at: number): Action => ({ type: "advance", at });
export const pause = (at: number): Action => ({ type: "pause", at });
export const resume = (at: number): Action => ({ type: "resume", at });

export function draft(order: number[], picksPerPlayer: number, bankMs: number | null,
  overtimeShotMs: number, graceMs: number, now = 0): Draft {
  return { order, picksPerPlayer, config: { bankMs, overtimeShotMs, graceMs }, now };
}

type Scenario = {
  name: string;
  draft: Draft;
  actions: Action[];
  rejected?: [number, Rejection][];
  picks: [number, number][];
  banks: (number | null)[];
  overtime: number[];
  drops: (number | null)[];
};

export const scenarios: Scenario[] = [
  {
    name: "snakes across three rounds, with back-to-back end seats and an instant pick",
    draft: draft([40, 3, 20], 3, 30, 7, 2),
    actions: [pick(3, 0), pick(40, 1), pick(3, 3), pick(20, 6), pick(20, 10), pick(3, 10),
      pick(40, 15), pick(40, 16), pick(3, 18), pick(20, 20), pick(20, 21)],
    rejected: [[0, "not_your_turn"], [10, "done"]],
    picks: [[40, 1], [3, 3], [20, 6], [20, 10], [3, 10], [40, 15], [40, 16], [3, 18], [20, 20]],
    banks: [23, 26, 21], overtime: [0, 0, 0], drops: [null, null, null],
  },
  {
    name: "skips dropped snake slots, then uses least overtime ahead of drop priority",
    draft: draft([31, 7, 22], 3, 10, 8, 2),
    actions: [pick(31, 3), poll(15), pick(22, 16), pick(22, 18), poll(27), pick(22, 28),
      pick(31, 30), pick(7, 31), pick(7, 34), pick(31, 36), pick(7, 37)],
    picks: [[31, 3], [22, 16], [22, 18], [22, 28], [31, 30], [7, 31], [7, 34], [31, 36], [7, 37]],
    banks: [0, 0, 2], overtime: [4, 5, 0], drops: [2, 1, null],
  },
  {
    name: "drops everyone in round one, locks the nominated player and charges a full shot on timeout",
    draft: draft([50, 2, 30], 1, 10, 8, 2),
    actions: [poll(32), poll(33), pick(30, 36), poll(46), pick(50, 47), pick(2, 49)],
    picks: [[30, 36], [50, 47], [2, 49]], banks: [0, 0, 0], overtime: [3, 10, 6], drops: [1, 2, 3],
  },
  {
    name: "renews a lone player's shot three times without a pick and rejects their old sequence",
    draft: draft([17, 3], 1, 4, 5, 1),
    actions: [pick(17, 1), poll(6), poll(21), pick(3, 21, { stale: true }), pick(3, 22)],
    rejected: [[3, "stale_turn"]], picks: [[17, 1], [3, 22]],
    banks: [3, 0], overtime: [0, 17], drops: [null, 1],
  },
  {
    name: "keeps an untimed draft in the snake regardless of wall time",
    draft: draft([37, 4], 2, null, 1, 1, 100),
    actions: [poll(1_000_000), pick(37, 1_000_000), pick(4, 2_000_000), pick(4, 2_000_000), pick(37, 1e9)],
    picks: [[37, 1_000_000], [4, 2_000_000], [4, 2_000_000], [37, 1e9]],
    banks: [null, null], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "freezes the clock and rejects paused picks, then excludes both pauses and lookup latency",
    draft: draft([17, 8], 1, 10, 7, 5, 100),
    actions: [pause(103), poll(1000), pick(17, 1002), resume(1103), pick(17, 1109, { commitAt: 1112 }),
      pause(1113), resume(1118), pick(8, 1122)],
    rejected: [[2, "paused"]], picks: [[17, 1109], [8, 1122]],
    banks: [1, 5], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "rejects a late receipt inside grace but accepts the in-flight pick received exactly on time",
    draft: draft([42, 5], 1, 5, 10, 3),
    actions: [pick(42, 6), poll(7), pick(42, 5, { commitAt: 7 }), pick(5, 10)],
    rejected: [[0, "expired"]], picks: [[42, 5], [5, 10]],
    banks: [0, 2], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "fires at deadline plus grace, but charges from the deadline, not the poll",
    draft: draft([42, 5], 1, 5, 10, 3),
    actions: [poll(7), poll(8), pick(5, 9), pick(42, 11)],
    picks: [[5, 9], [42, 11]], banks: [0, 1], overtime: [2, 0], drops: [1, null],
  },
  {
    name: "allows a zero-time pick on a later zero-bank slot before it is timed out",
    draft: draft([41, 2], 2, 5, 5, 2),
    actions: [pick(41, 5), pick(2, 6), pick(2, 7), poll(8), pick(41, 7, { commitAt: 8 })],
    picks: [[41, 5], [2, 6], [2, 7], [41, 7]], banks: [0, 3], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "orders a zero-grace poll before a pick at the same timestamp",
    draft: draft([19, 2], 1, 5, 4, 0),
    actions: [poll(5), pick(2, 5), pick(19, 5)],
    picks: [[2, 5], [19, 5]], banks: [0, 5], overtime: [0, 0], drops: [1, null],
  },
  {
    name: "pauses overtime without restarting the shot or charging the pause",
    draft: draft([70, 1], 1, 2, 6, 1),
    actions: [poll(5), pause(6), poll(20), resume(22), pick(1, 24), pick(70, 25)],
    picks: [[1, 24], [70, 25]], banks: [0, 0], overtime: [1, 4], drops: [1, 2],
  },
];
