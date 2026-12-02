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
  turn: { playerId: number; startedAt: number; seq: number } | null;
  seq: number;
  pausedAt: number | null;
};

export type ClockErrorCode = "not_your_turn" | "stale_turn" | "expired" | "paused" | "done";

const messages: Record<ClockErrorCode, string> = {
  not_your_turn: "Not your turn",
  stale_turn: "The turn has changed. Refresh and try again.",
  expired: "The turn has expired",
  paused: "The draft is paused",
  done: "The draft is complete",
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
  if (playerId === undefined) return { ...clock, slot, phase: "done", turn: null };
  const seq = clock.seq + 1;
  return { ...clock, slot, phase, seq, turn: { playerId, startedAt: now, seq } };
}

export function createClock({ order, picksPerPlayer, config, now }: {
  order: number[]; picksPerPlayer: number; config: ClockConfig; now: number;
}): DraftClock {
  if (!(config.overtimeShotMs > 0) || config.graceMs < 0 || (config.bankMs !== null && config.bankMs < 0)) {
    throw new RangeError("Invalid draft clock duration");
  }
  const amounts = (amount: number) => Object.fromEntries(order.map(id => [id, amount]));
  return issueTurn({
    version: 1, config: { ...config }, order: [...order], picksPerPlayer,
    picksMade: amounts(0), bankMs: amounts(config.bankMs ?? 0), overtimeMs: amounts(0), dropNumber: {},
    phase: "main", slot: 0, turn: null, seq: 0, pausedAt: null,
  }, 0, now);
}

export function turnDeadline(clock: DraftClock): number | null {
  if (!clock.turn || clock.pausedAt !== null || clock.config.bankMs === null) return null;
  const duration = clock.phase === "main" ? clock.bankMs[clock.turn.playerId] : clock.config.overtimeShotMs;
  return clock.turn.startedAt + duration;
}

function elapsed(clock: DraftClock, now: number): number {
  if (!clock.turn) return 0;
  return Math.max(0, (clock.pausedAt ?? now) - clock.turn.startedAt);
}

export function advanceClock(clock: DraftClock, now: number): DraftClock {
  let deadline = turnDeadline(clock);
  while (clock.turn && deadline !== null && deadline + clock.config.graceMs <= now) {
    const { playerId } = clock.turn;
    if (clock.phase === "main") {
      clock = issueTurn({
        ...clock,
        bankMs: { ...clock.bankMs, [playerId]: 0 },
        dropNumber: { ...clock.dropNumber, [playerId]: Object.keys(clock.dropNumber).length + 1 },
      }, clock.slot + 1, deadline);
    } else {
      const usage = clock.overtimeMs[playerId] + clock.config.overtimeShotMs;
      clock = issueTurn({ ...clock, overtimeMs: { ...clock.overtimeMs, [playerId]: usage } }, clock.slot, deadline);
    }
    deadline = turnDeadline(clock);
  }
  return clock;
}

export function applyPick(clock: DraftClock, input: {
  playerId: number; seq: number; receivedAt: number; now: number;
}): DraftClock {
  if (!clock.turn) throw new ClockError("done");
  if (clock.pausedAt !== null) throw new ClockError("paused");
  if (input.seq !== clock.turn.seq) throw new ClockError("stale_turn");
  const { playerId } = clock.turn;
  if (input.playerId !== playerId) throw new ClockError("not_your_turn");
  const deadline = turnDeadline(clock);
  if (deadline !== null && input.receivedAt > deadline) throw new ClockError("expired");

  const used = elapsed(clock, input.receivedAt);
  const next = { ...clock, picksMade: { ...clock.picksMade, [playerId]: clock.picksMade[playerId] + 1 } };
  if (clock.phase === "overtime") {
    next.overtimeMs = { ...clock.overtimeMs, [playerId]: clock.overtimeMs[playerId] + used };
  } else if (clock.config.bankMs !== null) {
    next.bankMs = { ...clock.bankMs, [playerId]: Math.max(0, clock.bankMs[playerId] - used) };
  }
  return issueTurn(next, clock.phase === "main" ? clock.slot + 1 : clock.slot, input.now);
}

export function pauseClock(clock: DraftClock, now: number): DraftClock {
  if (!clock.turn || clock.pausedAt !== null) return clock;
  return { ...advanceClock(clock, now), pausedAt: now };
}

export function resumeClock(clock: DraftClock, now: number): DraftClock {
  if (!clock.turn || clock.pausedAt === null) return clock;
  const startedAt = clock.turn.startedAt + Math.max(0, now - clock.pausedAt);
  return { ...clock, turn: { ...clock.turn, startedAt }, pausedAt: null };
}

export function clockView(clock: DraftClock, now: number): ClockView {
  const current = clock.turn?.playerId ?? null;
  const used = elapsed(clock, now);
  const usage = { ...clock.overtimeMs };
  if (current !== null && clock.phase === "overtime") usage[current] += Math.min(clock.config.overtimeShotMs, used);
  return {
    phase: clock.phase, paused: clock.pausedAt !== null, serverNow: now,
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
