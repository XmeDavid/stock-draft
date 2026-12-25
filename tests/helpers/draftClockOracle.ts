/**
 * Boundary conventions: pauses are [from, to); a pre-issue receipt is stale even
 * with the right sequence. A receipt at the deadline is eligible until the turn
 * changes; events with equal processing times run in script order. A zero-budget
 * successor with zero grace is also due at issue (polling must be idempotent).
 * Sequence values are opaque: the oracle numbers issues, scripts target current or
 * previous. An expired hold no longer protects the turn; scripts don't depend on
 * when an expired record is garbage-collected before the turn changes. The live
 * view uses server time; only settled balances exclude lookup latency. Done has no
 * open pause. Drop numbers are unique, so seat-order fallback needs a synthetic tie.
 */
export type Draft = {
  order: number[];
  picksPerPlayer: number;
  config: { bankMs: number | null; overtimeShotMs: number; graceMs: number };
  now: number;
};

type Request = { playerId: number; at: number; receivedAt?: number; stale?: boolean };
export type Action =
  | ({ type: "pick" } & Request)
  | ({ type: "reserve"; holdMs: number } & Request)
  | { type: "release"; at: number; stale?: boolean }
  | { type: "advance" | "pause" | "resume" | "undo"; at: number };

export type Rejection = "done" | "paused" | "stale_turn" | "not_your_turn" | "expired" | "pick_pending"
  | "not_paused" | "no_history";

type Account = {
  playerId: number;
  seat: number;
  picksMade: number;
  bankMs: number | null;
  overtimeMs: number;
  dropNumber: number | null;
};

type Turn = { playerId: number; seq: number; issuedAt: number; pauses: { from: number; to: number }[] } & (
  | { phase: "main"; slot: number }
  | { phase: "overtime" }
);

type Entry = {
  turn: Turn;
  outcome: { type: "timeout" } | { type: "pick"; receivedAt: number };
  endedAt: number;
  chargedMs: number;
  /** Turn time used, which an untimed turn records without charging it. */
  usedMs: number;
};

export function overtimeOrder(accounts: Account[], quota: number): number[] {
  return accounts
    .filter((account) => account.dropNumber !== null && account.picksMade < quota)
    .sort((left, right) => left.overtimeMs - right.overtimeMs
      || right.dropNumber! - left.dropNumber! || left.seat - right.seat)
    .map((account) => account.playerId);
}

export class DraftTimeline {
  readonly ledger: Entry[] = [];
  readonly calendar: { playerId: number; round: number }[];
  accounts: Account[];
  turn: Turn | null;
  issued = 0;
  pausedAt: number | null = null;
  pending: { seq: number; playerId: number; receivedAt: number; expiresAt: number } | null = null;

  constructor(readonly draft: Draft) {
    const { order, picksPerPlayer, now } = draft;
    this.calendar = Array.from({ length: picksPerPlayer }, (_, round) =>
      (round % 2 === 0 ? order : [...order].reverse()).map((playerId) => ({ playerId, round })),
    ).flat();
    this.accounts = this.balanceSheet();
    this.turn = this.issueTurn(now);
  }

  private balanceSheet(): Account[] {
    const drops = this.ledger.filter((entry) => entry.turn.phase === "main" && entry.outcome.type === "timeout");
    return this.draft.order.map((playerId, seat) => {
      const entries = this.ledger.filter((entry) => entry.turn.playerId === playerId);
      const spent = (phase: Turn["phase"]) => entries.reduce(
        (total, entry) => total + (entry.turn.phase === phase ? entry.chargedMs : 0), 0,
      );
      const drop = drops.findIndex((entry) => entry.turn.playerId === playerId);
      const initial = this.draft.config.bankMs;
      return {
        playerId, seat, picksMade: entries.filter((entry) => entry.outcome.type === "pick").length,
        bankMs: initial === null ? null : initial - spent("main"), overtimeMs: spent("overtime"),
        dropNumber: drop < 0 ? null : drop + 1,
      };
    });
  }

  private issueTurn(issuedAt: number): Turn | null {
    const byId = new Map(this.accounts.map((account) => [account.playerId, account]));
    const slot = this.calendar.findIndex(({ playerId, round }) => {
      const account = byId.get(playerId)!;
      return account.dropNumber === null && account.picksMade === round;
    });
    if (slot >= 0) {
      return { phase: "main", issuedAt, seq: ++this.issued, pauses: [], playerId: this.calendar[slot].playerId, slot };
    }
    const [playerId] = overtimeOrder(this.accounts, this.draft.picksPerPlayer);
    if (playerId === undefined) return null;
    return { phase: "overtime", issuedAt, seq: ++this.issued, pauses: [], playerId };
  }

  get startedAt(): number | null {
    if (!this.turn) return null;
    return this.turn.pauses.reduce((start, { from, to }) => start + (to - from), this.turn.issuedAt);
  }

  private budget(turn: Turn): number | null {
    if (turn.phase === "overtime") return this.draft.config.overtimeShotMs;
    return this.accounts.find((account) => account.playerId === turn.playerId)!.bankMs;
  }

  private elapsedAt(turn: Turn, at: number): number {
    const until = Math.min(at, this.pausedAt ?? at);
    const paused = turn.pauses.reduce((total, { from, to }) => total + Math.max(0, Math.min(until, to) - from), 0);
    return until - turn.issuedAt - paused;
  }

  deadline(): number | null {
    if (!this.turn || this.pausedAt !== null) return null;
    const budget = this.budget(this.turn);
    return budget === null ? null : this.startedAt! + budget;
  }

  holdsTurn(now: number): boolean {
    return this.pending !== null && this.pending.seq === this.turn?.seq && now < this.pending.expiresAt;
  }

  liveAccounts(now: number): Account[] {
    const turn = this.turn;
    // A pick being checked shows what `record` will charge for it: the time until it arrived.
    const elapsed = turn ? this.elapsedAt(turn, this.holdsTurn(now) ? this.pending!.receivedAt : now) : 0;
    return this.accounts.map((account) => {
      if (account.playerId !== turn?.playerId || account.bankMs === null) return account;
      return turn.phase === "main"
        ? { ...account, bankMs: Math.max(0, account.bankMs - elapsed) }
        : { ...account, overtimeMs: account.overtimeMs + Math.min(elapsed, this.draft.config.overtimeShotMs) };
    });
  }

  private record(outcome: Entry["outcome"], endedAt: number) {
    const turn = this.turn!;
    const budget = this.budget(turn);
    const chargedMs = budget === null ? 0 : outcome.type === "timeout" ? budget : this.elapsedAt(turn, outcome.receivedAt);
    const usedMs = outcome.type === "timeout" ? chargedMs : this.elapsedAt(turn, outcome.receivedAt);
    this.ledger.push({ turn, outcome, chargedMs, usedMs, endedAt });
    this.accounts = this.balanceSheet();
    this.turn = this.issueTurn(endedAt);
    this.pending = null;
    this.pausedAt = this.turn && this.pausedAt !== null ? endedAt : null;
  }

  act(action: Action): Rejection | null {
    switch (action.type) {
      case "advance":
      case "pause": {
        // Amendment 2: a pause first settles every timeout already due at its instant.
        for (let end = this.deadline(); end !== null && end + this.draft.config.graceMs <= action.at; end = this.deadline()) {
          if (this.holdsTurn(action.at)) break;
          this.record({ type: "timeout" }, action.at);
        }
        if (action.type === "pause" && this.turn && this.pausedAt === null) this.pausedAt = action.at;
        break;
      }
      case "resume":
        if (this.turn && this.pausedAt !== null) {
          this.turn = { ...this.turn, pauses: [...this.turn.pauses, { from: this.pausedAt, to: action.at }] };
          this.pausedAt = null;
        }
        break;
      case "undo": {
        if (this.turn && this.pausedAt === null) return "not_paused";
        if (this.holdsTurn(action.at)) return "pick_pending";
        const last = this.ledger.findLastIndex((entry) => entry.outcome.type === "pick");
        if (last < 0) return "no_history";
        // Everything from that pick on never happened: balances follow from the shorter ledger.
        const [{ turn, usedMs }] = this.ledger.splice(last);
        this.accounts = this.balanceSheet();
        this.turn = { ...turn, seq: ++this.issued, issuedAt: action.at - usedMs, pauses: [] };
        this.pausedAt = action.at;
        this.pending = null;
        break;
      }
      case "release":
        if (!action.stale) this.pending = null;
        break;
      case "reserve":
      case "pick": {
        if (!this.turn) return "done";
        const receivedAt = action.receivedAt ?? action.at;
        if (action.stale || receivedAt < this.turn.issuedAt) return "stale_turn";
        if (action.playerId !== this.turn.playerId) return "not_your_turn";
        if ((this.pausedAt !== null && receivedAt >= this.pausedAt)
          || this.turn.pauses.some(({ from, to }) => from <= receivedAt && receivedAt < to)) return "paused";
        const budget = this.budget(this.turn);
        if (budget !== null && this.elapsedAt(this.turn, receivedAt) > budget) return "expired";
        if (action.type === "reserve") {
          if (this.holdsTurn(action.at)) return "pick_pending";
          this.pending = { seq: this.turn.seq, playerId: action.playerId, receivedAt, expiresAt: action.at + action.holdMs };
        } else {
          this.record({ type: "pick", receivedAt }, action.at);
        }
        break;
      }
    }
    return null;
  }

  pickLog(): [number, number][] {
    return this.ledger.flatMap(({ turn, outcome }) => outcome.type === "pick" ? [[turn.playerId, outcome.receivedAt]] : []);
  }
}
