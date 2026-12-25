import type { DraftPick, DraftState } from "@/components/DraftBoard";
import { turnFor } from "@/lib/draftOrder";
import { findDraftedIssuer, type IssuerAsset } from "@/lib/issuer";

/** Who picks after the current pick is made; null on the last pick or when nobody is on the clock. */
export function nextPlayerId(
  draft: Pick<DraftState, "clock" | "order" | "currentPlayerId" | "currentPickIndex" | "picksPerPlayer">,
): number | null {
  const { clock, order, currentPlayerId, picksPerPlayer } = draft;
  if (currentPlayerId === null || order.length === 0) return null;
  const slots = order.length * picksPerPlayer;
  if (!clock) return draft.currentPickIndex + 1 < slots ? turnFor(order, draft.currentPickIndex + 1) : null;

  const seats = new Map(clock.players.map(player => [player.playerId, player]));
  if (clock.phase === "overtime") {
    // The queue is already projected past this turn, but still holds a player making their last pick.
    const done = (seats.get(currentPlayerId)?.picksMade ?? 0) + 1 >= picksPerPlayer;
    return clock.overtimeQueue.find(id => !done || id !== currentPlayerId) ?? null;
  }
  // Someone still on their main time has picked once in every earlier round, so their pick count is the round.
  const round = seats.get(currentPlayerId)?.picksMade ?? 0;
  const seat = order.indexOf(currentPlayerId);
  const slot = round * order.length + (round % 2 === 0 ? seat : order.length - 1 - seat);
  for (let next = slot + 1; next < slots; next++) {
    const candidate = turnFor(order, next);
    if (seats.get(candidate)?.dropNumber == null) return candidate;
  }
  return clock.overtimeQueue[0] ?? null;
}

/**
 * The pick that already took this company, by the server's own rule: the same symbol or the same issuer.
 * Pass every known listing of one company; if any of them is drafted, the company is taken.
 */
export function takenPick(listings: IssuerAsset[], picks: DraftPick[]): DraftPick | undefined {
  for (const listing of listings) {
    const symbol = listing.symbol.trim().toUpperCase();
    const taken = picks.find(pick => pick.symbol.trim().toUpperCase() === symbol) ?? findDraftedIssuer(listing, picks);
    if (taken) return taken;
  }
  return undefined;
}
