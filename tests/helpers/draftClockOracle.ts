/**
 * Interpretations of Feature A: the contract's inclusive `deadline + grace <= now`
 * controls polling; a receipt exactly at the deadline succeeds if its turn is still
 * current. That pick is not a drop, even if a future slot has zero bank. At zero
 * grace a poll and a pick at the same instant are ordered by the script. A poll
 * notices a timeout but does not move its timestamp. Lookup time after a successful
 * receipt belongs to neither player; literal wall-time conservation therefore needs
 * zero lookup latency (and a timed draft). Null, not zero, is the API's untimed config.
 * Drop numbers are unique in real drafts, so the final seat tiebreak needs a synthetic
 * ranking fixture. Sequence numbers are opaque; scripts name the current or an old
 * turn, not an absolute initial number. Error scenarios isolate one invalid condition.
 */
export type Draft = {
  order: number[];
  picksPerPlayer: number;
  config: { bankMs: number | null; overtimeShotMs: number; graceMs: number };
  now: number;
};

export type Action =
  | { type: "pick"; playerId: number; at: number; commitAt?: number; stale?: boolean }
  | { type: "advance" | "pause" | "resume"; at: number };

export type Rejection = "done" | "paused" | "stale_turn" | "not_your_turn" | "expired";

type Account = {
  playerId: number;
  seat: number;
  picksMade: number;
  bankMs: number | null;
  overtimeMs: number;
  dropNumber: number | null;
};

type Turn = { playerId: number; startedAt: number } & (
  | { phase: "main"; slot: number }
  | { phase: "overtime" }
);

type Entry = {
  turn: Turn;
  outcome: { type: "timeout" } | { type: "pick"; receivedAt: number };
  endedAt: number;
  chargedMs: number;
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

  private issueTurn(startedAt: number): Turn | null {
    const byId = new Map(this.accounts.map((account) => [account.playerId, account]));
    const slot = this.calendar.findIndex(({ playerId, round }) => {
      const account = byId.get(playerId)!;
      return account.dropNumber === null && account.picksMade === round;
    });
    if (slot >= 0) {
      this.issued++;
      return { phase: "main", startedAt, playerId: this.calendar[slot].playerId, slot };
    }
    const [playerId] = overtimeOrder(this.accounts, this.draft.picksPerPlayer);
    if (playerId === undefined) return null;
    this.issued++;
    return { phase: "overtime", startedAt, playerId };
  }

  deadline(): number | null {
    if (this.pausedAt !== null || this.turn === null || this.draft.config.bankMs === null) return null;
    const account = this.accounts.find((account) => account.playerId === this.turn!.playerId)!;
    return this.turn.startedAt + (this.turn.phase === "main" ? account.bankMs! : this.draft.config.overtimeShotMs);
  }

  liveAccounts(now: number): Account[] {
    const turn = this.turn;
    const elapsed = turn ? (this.pausedAt ?? now) - turn.startedAt : 0;
    return this.accounts.map((account) => {
      if (account.playerId !== turn?.playerId || account.bankMs === null) return account;
      return turn.phase === "main"
        ? { ...account, bankMs: Math.max(0, account.bankMs - elapsed) }
        : { ...account, overtimeMs: account.overtimeMs + Math.min(elapsed, this.draft.config.overtimeShotMs) };
    });
  }

  private record(outcome: Entry["outcome"], endedAt: number) {
    const until = outcome.type === "pick" ? outcome.receivedAt : endedAt;
    const turn = this.turn!;
    const chargedMs = this.draft.config.bankMs === null ? 0 : until - turn.startedAt;
    this.ledger.push({ turn, outcome, chargedMs, endedAt });
    this.accounts = this.balanceSheet();
    this.turn = this.issueTurn(endedAt);
  }

  act(action: Action): Rejection | null {
    switch (action.type) {
      case "advance": {
        for (let end = this.deadline(); end !== null && end + this.draft.config.graceMs <= action.at; end = this.deadline()) {
          this.record({ type: "timeout" }, end);
        }
        break;
      }
      case "pause":
        if (this.turn && this.pausedAt === null) this.pausedAt = action.at;
        break;
      case "resume":
        if (this.turn && this.pausedAt !== null) {
          this.turn = { ...this.turn, startedAt: this.turn.startedAt + action.at - this.pausedAt };
          this.pausedAt = null;
        }
        break;
      case "pick": {
        if (!this.turn) return "done";
        if (this.pausedAt !== null) return "paused";
        if (action.stale) return "stale_turn";
        if (action.playerId !== this.turn.playerId) return "not_your_turn";
        const end = this.deadline();
        if (end !== null && action.at > end) return "expired";
        this.record({ type: "pick", receivedAt: action.at }, action.commitAt ?? action.at);
        break;
      }
    }
    return null;
  }

  pickLog(): [number, number][] {
    return this.ledger.flatMap(({ turn, outcome }) => outcome.type === "pick" ? [[turn.playerId, outcome.receivedAt]] : []);
  }
}
