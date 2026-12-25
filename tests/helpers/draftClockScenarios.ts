import type { Action, Draft, Rejection } from "./draftClockOracle";

type Receipt = { receivedAt?: number; stale?: true };
export const pick = (playerId: number, at: number, options: Receipt = {}): Action =>
  ({ type: "pick", playerId, at, ...options });
export const reserve = (playerId: number, at: number, holdMs: number, options: Receipt = {}): Action =>
  ({ type: "reserve", playerId, at, holdMs, ...options });
export const release = (at: number, stale?: true): Action => ({ type: "release", at, stale });
export const poll = (at: number): Action => ({ type: "advance", at });
export const pause = (at: number): Action => ({ type: "pause", at });
export const resume = (at: number): Action => ({ type: "resume", at });
export const undo = (at: number): Action => ({ type: "undo", at });

export function draft(order: number[], picksPerPlayer: number, bankMs: number | null,
  overtimeShotMs: number, graceMs = 1000, now = 0): Draft {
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
    banks: [0, 0, 6], overtime: [4, 5, 0], drops: [2, 1, null],
  },
  {
    name: "drops everyone in round one, locks the nominated player and charges a full shot on timeout",
    draft: draft([50, 2, 30], 1, 10, 8, 2),
    actions: [poll(32), poll(44), poll(56), pick(30, 62), poll(72), pick(50, 75), pick(2, 77)],
    picks: [[30, 62], [50, 75], [2, 77]], banks: [0, 0, 0], overtime: [3, 10, 6], drops: [1, 2, 3],
  },
  {
    name: "renews a lone player's shot three times without a pick and rejects their old sequence",
    draft: draft([17, 3], 1, 4, 5, 1),
    actions: [pick(17, 1), poll(6), poll(12), poll(18), poll(24), pick(3, 24, { stale: true }), pick(3, 26)],
    rejected: [[5, "stale_turn"]], picks: [[17, 1], [3, 26]],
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
    actions: [pause(103), poll(1000), pick(17, 1002), resume(1103), pick(17, 1112, { receivedAt: 1109 }),
      pause(1113), resume(1118), pick(8, 1122)],
    rejected: [[2, "paused"]], picks: [[17, 1109], [8, 1122]],
    banks: [1, 5], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "rejects a late receipt inside grace but accepts the in-flight pick received exactly on time",
    draft: draft([42, 5], 1, 5, 10, 3),
    actions: [pick(42, 6), poll(7), pick(42, 7, { receivedAt: 5 }), pick(5, 10)],
    rejected: [[0, "expired"]], picks: [[42, 5], [5, 10]],
    banks: [0, 2], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "fires at deadline plus grace and starts the successor's bank at the poll",
    draft: draft([42, 5], 1, 5, 10, 3),
    actions: [poll(7), poll(8), pick(5, 9), pick(42, 11)],
    picks: [[5, 9], [42, 11]], banks: [0, 4], overtime: [2, 0], drops: [1, null],
  },
  {
    name: "allows a zero-time pick on a later zero-bank slot before it is timed out",
    draft: draft([41, 2], 2, 5, 5, 2),
    actions: [pick(41, 5), pick(2, 6), pick(2, 7), poll(8), pick(41, 8, { receivedAt: 7 })],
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
    actions: [poll(3), poll(6), pause(7), poll(20), resume(23), pick(1, 26), pick(70, 27)],
    picks: [[1, 26], [70, 27]], banks: [0, 0], overtime: [1, 4], drops: [1, 2],
  },
  {
    name: "holds past grace, rejects a second lookup, ignores stale release and charges only to receipt",
    draft: draft([41, 2], 1, 5, 8, 3),
    actions: [poll(7), reserve(41, 7, 45, { receivedAt: 5 }), reserve(41, 8, 200, { receivedAt: 4 }),
      release(9, true), poll(51), pick(41, 51, { receivedAt: 5 }), pick(2, 54)],
    rejected: [[2, "pick_pending"]], picks: [[41, 5], [2, 54]],
    banks: [0, 2], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "releases a failed lookup: retry before deadline or time out on the next poll",
    draft: draft([19, 8], 1, 8, 5, 2),
    actions: [reserve(19, 1, 100), release(3), release(3), reserve(19, 4, 100), pick(19, 6, { receivedAt: 4 }),
      reserve(8, 8, 100), poll(20), release(21), poll(22), pick(8, 24)],
    picks: [[19, 4], [8, 24]], banks: [4, 0], overtime: [0, 2], drops: [null, 1],
  },
  {
    name: "expires at equality; neither the late lookup nor its cleanup owns the new turn of the same player",
    draft: draft([47], 1, 5, 6, 2),
    actions: [reserve(47, 4, 20), poll(23), poll(24), reserve(47, 24, 50), release(25, true),
      pick(47, 26, { receivedAt: 4, stale: true }), poll(60), pick(47, 61, { receivedAt: 24 })],
    rejected: [[5, "stale_turn"]], picks: [[47, 24]], banks: [0], overtime: [0], drops: [1],
  },
  {
    name: "replaces an expired hold without a poll, judging the retry at receipt even past grace",
    draft: draft([63], 1, 10, 5, 3),
    actions: [reserve(63, 2, 11), reserve(63, 12, 20, { receivedAt: 8 }), reserve(63, 13, 20, { receivedAt: 11 }),
      reserve(63, 13, 20, { receivedAt: 10 }), poll(24), pick(63, 25, { receivedAt: 10 })],
    rejected: [[1, "pick_pending"], [2, "expired"]], picks: [[63, 10]], banks: [0], overtime: [0], drops: [null],
  },
  {
    name: "hold expiry alone does not time out an active bank, and an overdue receipt cannot reserve",
    draft: draft([63], 1, 9, 5, 3),
    actions: [reserve(63, 2, 3), poll(5), release(6), reserve(63, 10, 100), poll(11), poll(12), pick(63, 14)],
    rejected: [[3, "expired"]], picks: [[63, 14]], banks: [0], overtime: [2], drops: [1],
  },
  {
    name: "charges through receipt only, across multiple pauses; a paused handoff starts a new open pause",
    draft: draft([17, 8], 1, 10, 5, 2, 100),
    actions: [pause(102), resume(107), pause(111), resume(115), pause(118),
      reserve(17, 120, 100, { receivedAt: 109 }), pick(17, 135, { receivedAt: 109 }),
      poll(200), resume(205), pick(8, 208)],
    picks: [[17, 109], [8, 208]], banks: [6, 7], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "judges a backdated receipt against issuance and half-open pauses, not the processing time",
    draft: draft([6, 12], 1, 10, 6, 1),
    actions: [pick(6, 3), pause(5), resume(15), pick(12, 15, { receivedAt: 2 }),
      reserve(12, 16, 40, { receivedAt: 2 }), reserve(12, 17, 40, { receivedAt: 5 }),
      pick(12, 18, { receivedAt: 14 }), pick(12, 19, { receivedAt: 15 })],
    rejected: [[3, "stale_turn"], [4, "stale_turn"], [5, "paused"], [6, "paused"]],
    picks: [[6, 3], [12, 15]], banks: [7, 8], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "a later pause cannot rescue a late receipt or move its budget boundary",
    draft: draft([12], 1, 5, 4, 3),
    actions: [pause(7), resume(100), pick(12, 100, { receivedAt: 6 }), reserve(12, 101, 10, { receivedAt: 5 }),
      pick(12, 102, { receivedAt: 5 })],
    rejected: [[2, "expired"]], picks: [[12, 5]], banks: [0], overtime: [0], drops: [null],
  },
  {
    name: "a zero-grace poll also settles an immediately due zero-bank successor",
    draft: draft([19, 8], 2, 5, 5, 0),
    actions: [pick(19, 5), poll(50), pick(19, 51), pick(8, 52), pick(8, 53)],
    picks: [[19, 5], [19, 51], [8, 52], [8, 53]], banks: [0, 0], overtime: [1, 2], drops: [2, 1],
  },
  {
    name: "a pause after deadline plus grace settles the timeout and issues the next turn paused",
    draft: draft([12, 7], 1, 5, 4, 2),
    actions: [pause(8), pick(12, 9, { receivedAt: 8 }), pick(7, 10, { receivedAt: 9 }), resume(20), pick(7, 21),
      pick(12, 22)],
    rejected: [[1, "not_your_turn"], [2, "paused"]], picks: [[7, 21], [12, 22]], banks: [0, 4], overtime: [1, 0], drops: [1, null],
  },
  {
    name: "undoes a wrong pick: its player resumes with the used time spent, and late picks for either old turn are stale",
    draft: draft([31, 7], 1, 10, 8, 2),
    actions: [pick(31, 4), pick(7, 6, { stale: true }), undo(6), pause(7), undo(9), pick(31, 9),
      resume(20), pick(31, 21, { stale: true }), pick(31, 23), pick(7, 25)],
    rejected: [[1, "stale_turn"], [2, "not_paused"], [5, "paused"], [7, "stale_turn"]],
    picks: [[31, 23], [7, 25]], banks: [3, 8], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "undoes the timeout and drop that followed a pick, giving the dropped player their bank back",
    draft: draft([31, 7, 22], 1, 10, 8, 2),
    actions: [pick(31, 3), poll(15), pause(16), undo(17), resume(20), pick(31, 21), pick(7, 24), pick(22, 25)],
    picks: [[31, 21], [7, 24], [22, 25]], banks: [6, 7, 9], overtime: [0, 0, 0], drops: [null, null, null],
  },
  {
    name: "undoes back from overtime into the main phase, across the last on-time pick",
    draft: draft([31, 7], 1, 10, 8, 2),
    actions: [poll(12), pick(7, 15), pick(31, 20), undo(22), undo(23), undo(24), resume(30), pick(7, 31), pick(31, 33)],
    rejected: [[5, "no_history"]],
    picks: [[7, 31], [31, 33]], banks: [0, 6], overtime: [2, 0], drops: [1, null],
  },
  {
    name: "undoes an overtime pick and the shot-clock timeout after it, keeping the earlier drops",
    draft: draft([31, 7], 1, 5, 8, 0),
    actions: [poll(5), poll(10), pick(7, 13), poll(21), pause(22), undo(23), resume(30), pick(7, 31), pick(31, 33)],
    picks: [[7, 31], [31, 33]], banks: [0, 0], overtime: [2, 4], drops: [1, 2],
  },
  {
    name: "refuses to undo while a reservation is held, then undoes once it expires",
    draft: draft([31, 7], 1, 10, 8, 2),
    actions: [pick(31, 1), reserve(7, 2, 20), pause(3), undo(21), undo(22), pick(7, 23, { receivedAt: 2, stale: true }),
      resume(30), pick(31, 30), pick(7, 31)],
    rejected: [[3, "pick_pending"], [5, "stale_turn"]],
    picks: [[31, 30], [7, 31]], banks: [9, 9], overtime: [0, 0], drops: [null, null],
  },
  {
    name: "undoes an untimed draft from its last pick to its first",
    draft: draft([37, 4], 1, null, 1, 1, 100),
    actions: [undo(100), pause(100), undo(100), resume(100), pick(37, 5000), pick(4, 9000), undo(9100), undo(9200), undo(9300),
      resume(9400), pick(37, 9500), pick(4, 9600)],
    rejected: [[0, "not_paused"], [2, "no_history"], [8, "no_history"]],
    picks: [[37, 9500], [4, 9600]], banks: [null, null], overtime: [0, 0], drops: [null, null],
  },
];
