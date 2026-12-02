import { SESSION_COOKIE, verifySession } from "@/lib/session";
import { PLAYER_COOKIE, playerIdFromCookie } from "@/lib/playerSession";

type RequestCookies = { cookies: { get(name: string): { value: string } | undefined } };

export function isDraftedMvp(position: { isMvp: boolean; pickIndex: number | null; side?: string }) {
  return position.side === "long" && position.pickIndex !== null && position.isMvp;
}

export function mvpRevealed(
  status: string,
  playerIds: number[],
  positions: { playerId: number; isMvp: boolean; pickIndex: number | null; side?: string }[],
): boolean {
  if (status === "running" || status === "finished") return true;
  return playerIds.length > 0 && playerIds.every((id) => {
    const own = positions.filter((position) => position.playerId === id);
    return own.filter(isDraftedMvp).length === 1
      && own.filter((position) => position.side === "short").length === 1;
  });
}

/** True when the request carries a valid admin session cookie. Admins always see MVP picks. */
export function isAdminRequest(req: RequestCookies): boolean {
  return verifySession(req.cookies.get(SESSION_COOKIE)?.value, process.env.SESSION_SECRET ?? "");
}

export function selectionVisibility(req: RequestCookies, revealed: boolean) {
  const showAll = revealed || isAdminRequest(req);
  const viewer = playerIdFromCookie(req.cookies.get(PLAYER_COOKIE)?.value);
  return (playerId: number) => showAll || playerId === viewer;
}

export function publicSnapshot<T extends { totalValue: number; breakdown: unknown }>(snapshot: T): T {
  type Row = { isMvp?: boolean; side?: string; quantity?: number; price: number; value: number };
  const breakdown = ((snapshot.breakdown ?? []) as Row[]).filter((row) => row.side !== "short").map((item) => {
    const { isMvp, ...row } = item;
    void isMvp;
    return { ...row, value: typeof row.quantity === "number" ? row.quantity * row.price : row.value };
  });
  return { ...snapshot, totalValue: breakdown.reduce((sum, row) => sum + row.value, 0), breakdown };
}
