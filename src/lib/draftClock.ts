import { turnFor } from "@/lib/draftOrder";

export type ClockConfig = {
  bankMs: number | null;
  overtimeShotMs: number;
  graceMs: number;
};

export type DraftClock = {
  version: 1;
  config: ClockConfig;
  order: number[];
  picksPerPlayer: number;
  picksMade: Record<string, number>;
  bankMs: Record<string, number>;
  overtimeMs: Record<string, number>;
  dropNumber: Record<string, number>;
  phase: "main" | "overtime" | "done";
  slot: number;
  turn: { playerId: number; seq: number; issuedAt: number; startedAt: number; pauses: { from: number; to: number }[] } | null;
  pending: { seq: number; playerId: number; receivedAt: number; expiresAt: number } | null;
  seq: number;
  pausedAt: number | null;
  /** One entry per pick, newest last, for undo. Absent on clocks stored before undo existed. */
  history?: PickMoment[];
};

/** What the clock looked like when a pick was made. It holds no timestamps: undo reopens the turn at its own `now`. */
export type PickMoment = Pick<DraftClock, "phase" | "slot" | "bankMs" | "overtimeMs" | "dropNumber"> & {
  playerId: number;
  /** Turn time the player had used when the pick arrived. */
  usedMs: number;
};

export type ClockErrorCode = "not_your_turn" | "stale_turn" | "expired" | "paused" | "done" | "pick_pending" | "not_paused" | "no_history";

const messages: Record<ClockErrorCode, string> = {
  not_your_turn: "Not your turn",
  stale_turn: "The turn has changed. Refresh and try again.",
  expired: "The turn has expired",
  paused: "The draft is paused",
  done: "The draft is complete",
  pick_pending: "A pick is already being checked for this turn",
  not_paused: "Pause the draft before undoing a pick",
  no_history: "This pick cannot be undone: the draft kept no record of the turn before it",
};

export class ClockError extends Error {
  constructor(public readonly code: ClockErrorCode) {
    super(messages[code]);
    this.name = "ClockError";
  }
}

export type ClockView = {
  phase: DraftClock["phase"];
  paused: boolean;
  serverNow: number;
  turnSeq: number | null;
  currentPlayerId: number | null;
  turnStartedAt: number | null;
  turnIssuedAt: number | null;
  pending: boolean;
  /** When the pick being checked arrived. If it is accepted, its player's time stopped there. */
  pendingSince: number | null;
  deadline: number | null;
  bankMs: number | null;
  overtimeShotMs: number;
  players: {
    playerId: number;
    bankMs: number | null;
    overtimeMs: number;
    dropNumber: number | null;
    picksMade: number;
  }[];
  overtimeQueue: number[];
};

function overtimeQueue(clock: DraftClock, usage = clock.overtimeMs): number[] {
  return clock.order
    .filter(id => clock.dropNumber[id] !== undefined && clock.picksMade[id] < clock.picksPerPlayer)
    .sort((left, right) => usage[left] - usage[right] || clock.dropNumber[right] - clock.dropNumber[left]);
}

function issueTurn(clock: DraftClock, slot: number, now: number): DraftClock {
  const slots = clock.order.length * clock.picksPerPlayer;
  let playerId: number | undefined;
  while (slot < slots) {
    const candidate = turnFor(clock.order, slot);
    if (clock.dropNumber[candidate] === undefined) {
      playerId = candidate;
      break;
    }
    slot++;
  }
  const phase = playerId === undefined ? "overtime" : "main";
  playerId ??= overtimeQueue(clock)[0];
  if (playerId === undefined) return { ...clock, slot, phase: "done", turn: null, pending: null, pausedAt: null };
  const seq = clock.seq + 1;
  return { ...clock, slot, phase, seq, pending: null, pausedAt: clock.pausedAt === null ? null : now,
    turn: { playerId, seq, issuedAt: now, startedAt: now, pauses: [] } };
}

export const DEFAULT_GRACE_MS = 1000;

export function createClock({ order, picksPerPlayer, config: input, now }: {
  order: number[]; picksPerPlayer: number; config: Omit<ClockConfig, "graceMs"> & { graceMs?: number }; now: number;
}): DraftClock {
  const config: ClockConfig = { ...input, graceMs: input.graceMs ?? DEFAULT_GRACE_MS };
  if (!(config.overtimeShotMs > 0) || config.graceMs < 0 || (config.bankMs !== null && config.bankMs < 0)) {
    throw new RangeError("Invalid draft clock duration");
  }
  const amounts = (amount: number) => Object.fromEntries(order.map(id => [id, amount]));
  return issueTurn({
    version: 1, config, order: [...order], picksPerPlayer,
    picksMade: amounts(0), bankMs: amounts(config.bankMs ?? 0), overtimeMs: amounts(0), dropNumber: {},
    phase: "main", slot: 0, turn: null, seq: 0, pausedAt: null, pending: null,
  }, 0, now);
}

export function turnDeadline(clock: DraftClock): number | null {
  if (!clock.turn || clock.pausedAt !== null || clock.config.bankMs === null) return null;
  const duration = clock.phase === "main" ? clock.bankMs[clock.turn.playerId] : clock.config.overtimeShotMs;
  return clock.turn.startedAt + duration;
}

function elapsed(clock: DraftClock, now: number): number {
  if (!clock.turn) return 0;
  const until = Math.min(now, clock.pausedAt ?? now);
  const paused = clock.turn.pauses.reduce((total, { from, to }) => total + Math.max(0, Math.min(to, until) - from), 0);
  return Math.max(0, until - clock.turn.issuedAt - paused);
}

function holdsTurn(clock: DraftClock, now: number): boolean {
  return !!clock.pending && clock.pending.seq === clock.turn?.seq && now < clock.pending.expiresAt;
}

/** Applies every timeout due by `now`, in order. A successor issued at `now` can itself be due (zero bank, zero grace). */
export function advanceClock(clock: DraftClock, now: number): DraftClock {
  for (;;) {
    if (holdsTurn(clock, now)) return clock;
    const deadline = turnDeadline(clock);
    if (!clock.turn || deadline === null || now < deadline + clock.config.graceMs) {
      return clock.pending ? releasePick(clock, clock.pending.seq) : clock;
    }
    clock = timeOut(clock, clock.turn.playerId, now);
  }
}

function timeOut(clock: DraftClock, playerId: number, now: number): DraftClock {
  if (clock.phase === "main") {
    return issueTurn({ ...clock, bankMs: { ...clock.bankMs, [playerId]: 0 },
      dropNumber: { ...clock.dropNumber, [playerId]: Object.keys(clock.dropNumber).length + 1 },
    }, clock.slot + 1, now);
  }
  const usage = clock.overtimeMs[playerId] + clock.config.overtimeShotMs;
  return issueTurn({ ...clock, overtimeMs: { ...clock.overtimeMs, [playerId]: usage } }, clock.slot, now);
}

type PickReceipt = { playerId: number; seq: number; receivedAt: number; now: number };

function eligibleTime(clock: DraftClock, { playerId, seq, receivedAt }: PickReceipt): number {
  if (!clock.turn) throw new ClockError("done");
  if (seq !== clock.turn.seq || receivedAt < clock.turn.issuedAt) throw new ClockError("stale_turn");
  if (playerId !== clock.turn.playerId) throw new ClockError("not_your_turn");
  if ((clock.pausedAt !== null && receivedAt >= clock.pausedAt) ||
      clock.turn.pauses.some(({ from, to }) => from <= receivedAt && receivedAt < to)) throw new ClockError("paused");
  const used = elapsed(clock, receivedAt);
  if (clock.config.bankMs !== null && used > (clock.phase === "main" ? clock.bankMs[playerId] : clock.config.overtimeShotMs)) {
    throw new ClockError("expired");
  }
  return used;
}

export function reservePick(clock: DraftClock, input: PickReceipt & { holdMs: number }): DraftClock {
  eligibleTime(clock, input);
  const { seq, playerId, receivedAt, now, holdMs } = input;
  if (clock.pending?.seq === seq && now < clock.pending.expiresAt) throw new ClockError("pick_pending");
  return { ...clock, pending: { seq, playerId, receivedAt, expiresAt: now + holdMs } };
}

export function releasePick(clock: DraftClock, seq: number): DraftClock {
  return clock.pending?.seq === seq ? { ...clock, pending: null } : clock;
}

export function applyPick(clock: DraftClock, input: PickReceipt): DraftClock {
  const { playerId } = input;
  const used = eligibleTime(clock, input);
  const { phase, slot, bankMs, overtimeMs, dropNumber } = clock;
  const next = { ...clock, picksMade: { ...clock.picksMade, [playerId]: clock.picksMade[playerId] + 1 },
    history: [...(clock.history ?? []), { playerId, usedMs: used, phase, slot, bankMs, overtimeMs, dropNumber }] };
  if (clock.phase === "overtime") {
    next.overtimeMs = { ...clock.overtimeMs, [playerId]: clock.overtimeMs[playerId] + used };
  } else if (clock.config.bankMs !== null) {
    next.bankMs = { ...clock.bankMs, [playerId]: Math.max(0, clock.bankMs[playerId] - used) };
  }
  return issueTurn(next, clock.phase === "main" ? clock.slot + 1 : clock.slot, input.now);
}

/**
 * Takes back the last pick and every timeout since. Its turn reopens paused, with the time already
 * used on it still spent, under a `seq` no earlier turn ever had.
 */
export function undoPick(clock: DraftClock, now: number): DraftClock {
  if (clock.turn && clock.pausedAt === null) throw new ClockError("not_paused");
  if (holdsTurn(clock, now)) throw new ClockError("pick_pending");
  const history = [...(clock.history ?? [])];
  const moment = history.pop();
  if (!moment) throw new ClockError("no_history");
  const { playerId, usedMs, ...before } = moment;
  const seq = clock.seq + 1;
  const startedAt = now - usedMs;
  return { ...clock, ...before, history, seq, pending: null, pausedAt: now,
    picksMade: { ...clock.picksMade, [playerId]: clock.picksMade[playerId] - 1 },
    turn: { playerId, seq, issuedAt: startedAt, startedAt, pauses: [] } };
}

export function pauseClock(clock: DraftClock, now: number): DraftClock {
  if (!clock.turn || clock.pausedAt !== null) return clock;
  // Settle timeouts already due at `now` first, so a pause never revives an overdue turn.
  const settled = advanceClock(clock, now);
  return settled.turn ? { ...settled, pausedAt: now } : settled;
}

export function resumeClock(clock: DraftClock, now: number): DraftClock {
  if (!clock.turn || clock.pausedAt === null) return clock;
  const startedAt = clock.turn.startedAt + Math.max(0, now - clock.pausedAt);
  const pauses = [...clock.turn.pauses, { from: clock.pausedAt, to: now }];
  return { ...clock, turn: { ...clock.turn, startedAt, pauses }, pausedAt: null };
}

export function clockView(clock: DraftClock, now: number): ClockView {
  const current = clock.turn?.playerId ?? null;
  const pendingSince = holdsTurn(clock, now) ? clock.pending!.receivedAt : null;
  // A pick being checked costs the time until it arrived, as `applyPick` will charge it.
  const used = elapsed(clock, pendingSince ?? now);
  const usage = { ...clock.overtimeMs };
  if (current !== null && clock.phase === "overtime") usage[current] += Math.min(clock.config.overtimeShotMs, used);
  return {
    phase: clock.phase, paused: clock.pausedAt !== null, serverNow: now,
    pending: pendingSince !== null, pendingSince,
    turnIssuedAt: clock.turn?.issuedAt ?? null,
    turnSeq: clock.turn?.seq ?? null, currentPlayerId: current, turnStartedAt: clock.turn?.startedAt ?? null,
    deadline: turnDeadline(clock), bankMs: clock.config.bankMs, overtimeShotMs: clock.config.overtimeShotMs,
    players: clock.order.map(playerId => ({
      playerId,
      bankMs: clock.config.bankMs === null ? null : Math.max(0, clock.bankMs[playerId] - (playerId === current && clock.phase === "main" ? used : 0)),
      overtimeMs: usage[playerId], dropNumber: clock.dropNumber[playerId] ?? null, picksMade: clock.picksMade[playerId],
    })),
    overtimeQueue: overtimeQueue(clock, usage),
  };
}
