import type { DraftPick, DraftPlayer, DraftState } from "@/components/DraftBoard";
import { logoUrlForSymbol } from "@/lib/logos";

export type RevealAsset = { symbol: string; name: string; logoUrl: string };
export type RevealScene = {
  playerId: number;
  name: string;
  color: string;
  mvp: RevealAsset;
  /** Said when the MVP turns over: who, among the players already shown, shorted it. */
  mvpTwists: string[];
  short: RevealAsset & { ownerName: string | null };
  /** Said when the short turns over; only ever about cards that are already on the table. */
  shortTwists: string[];
  /** For the summary, where everything is known. */
  tags: string[];
};

/** "Ana", "Ana and Rui", "Ana, Rui and Eva". */
function list(names: string[]) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Names are free text; two players called the same are told apart by username. */
export function displayNames(roster: DraftPlayer[]): Map<number, string> {
  const uses = new Map<string, number>();
  for (const { name } of roster) uses.set(name, (uses.get(name) ?? 0) + 1);
  return new Map(roster.map((player) => [player.id, uses.get(player.name)! > 1 ? `${player.name} (@${player.username})` : player.name]));
}

/**
 * The show, or null unless every player's MVP and short are public.
 *
 * Order: quietest first. A player scores for shorting an MVP, for having their own MVP shorted, for a
 * short that is returned, and for sharing a target; the highest score goes last. Both halves of a twist
 * raise the score, so the card that completes one tends to fall late. Ties follow the draft order.
 */
export function buildReveal(draft: DraftState): RevealScene[] | null {
  const { roster, picks, shorts } = draft;
  if (!draft.mvpRevealed || !roster.length) return null;
  const mvps = new Map<number, DraftPick>();
  for (const pick of picks) if (pick.isMvp) mvps.set(pick.playerId, pick);
  const shortBy = new Map(shorts.map((short) => [short.playerId, short]));
  if (!roster.every(({ id }) => mvps.has(id) && shortBy.has(id))) return null;

  const names = displayNames(roster);
  const entries = roster.map((player) => {
    const short = shortBy.get(player.id)!;
    const target = picks.find((pick) => pick.playerId === short.targetPlayerId
      && (pick.symbol === short.symbol || pick.symbol === short.currentSymbol));
    return { player, mvp: mvps.get(player.id)!, short, target, ownerId: short.targetPlayerId };
  });
  type Entry = (typeof entries)[number];
  const hitsMvp = (by: Entry, of: Entry) => by.ownerId === of.player.id && by.target?.pickIndex === of.mvp.pickIndex;
  const sameTarget = (a: Entry, b: Entry) => a !== b && a.target !== undefined && a.target.pickIndex === b.target?.pickIndex;
  // With two players each can only short the other, so that says nothing.
  const duel = (a: Entry, b: Entry) => roster.length > 2 && a.ownerId === b.player.id && b.ownerId === a.player.id;
  const heat = (entry: Entry) => entries.reduce((sum, other) => sum
    + (hitsMvp(entry, other) ? 3 : 0) + (hitsMvp(other, entry) ? 2 : 0)
    + (duel(entry, other) ? 2 : 0) + (sameTarget(entry, other) ? 1 : 0), 0);
  const seat = new Map(draft.order.map((id, index) => [id, index]));
  const place = (entry: Entry) => seat.get(entry.player.id) ?? roster.length + roster.indexOf(entry.player);
  const running = [...entries].sort((a, b) => heat(a) - heat(b) || place(a) - place(b));

  return running.map((entry, index) => {
    const { player, mvp, short, target } = entry;
    const name = names.get(player.id)!;
    const ownerName = entry.ownerId === null ? null : names.get(entry.ownerId) ?? null;
    const shown = running.slice(0, index);
    const label = (matches: Entry[]) => list(matches.map((other) => names.get(other.player.id)!));
    const earlierShorters = shown.filter((other) => hitsMvp(other, entry));
    const pileOn = shown.filter((other) => sameTarget(other, entry));
    const shortsAnMvp = entries.some((other) => hitsMvp(entry, other));
    const shortTwists: string[] = [];
    if (shown.some((other) => hitsMvp(entry, other))) shortTwists.push(`That’s ${ownerName}’s MVP!`);
    if (pileOn.length) shortTwists.push(`${label(pileOn)} shorted it too.`);
    if (shown.some((other) => duel(entry, other))) shortTwists.push(`${ownerName} shorted ${name} as well. It’s a duel!`);
    return {
      playerId: player.id, name, color: player.color,
      mvp: { symbol: mvp.symbol, name: mvp.name, logoUrl: mvp.logoUrl },
      mvpTwists: earlierShorters.length ? [`${label(earlierShorters)} shorted this one!`] : [],
      short: { symbol: short.symbol, name: target?.name ?? short.symbol, logoUrl: target?.logoUrl ?? logoUrlForSymbol(short.symbol), ownerName },
      shortTwists,
      tags: [
        ...(shortsAnMvp ? ["Shorted an MVP"] : []),
        ...(entries.some((other) => hitsMvp(other, entry)) ? ["MVP got shorted"] : []),
        ...(entries.some((other) => sameTarget(entry, other)) ? ["Same target"] : []),
        ...(entries.some((other) => duel(entry, other)) ? ["Duel"] : []),
      ],
    };
  });
}

/** Who drafted what: a reset or a new race always changes it, a restart of the page never does. */
export function raceKey({ roster, picks }: DraftState) {
  return `${roster.map(({ id }) => id).join(",")}|${picks.map(({ pickIndex, symbol }) => `${pickIndex}:${symbol}`).join(",")}`;
}

/** How long a page that was left open before the reveal may still owe it once the race has started. */
export const REVEAL_FRESH_MS = 3 * 86_400_000;

/** The last time this page saw the race before it started, and who was playing. */
export type RevealWatch = { playerIds: number[]; at: number };

export function watchDraft(watch: RevealWatch | null, draft: DraftState, now: number): RevealWatch | null {
  return draft.status === "running" || draft.status === "finished" ? watch
    : { playerIds: draft.roster.map(({ id }) => id), at: now };
}

/** While `drafted`, any page may play it. Once running, only a page that was recently open beforehand. */
export function revealDue(draft: DraftState, watch: RevealWatch | null, now: number) {
  if (!draft.mvpRevealed || !draft.shorts.length) return false;
  if (draft.status === "drafted") return true;
  if (draft.status !== "running" || !watch || now - watch.at > REVEAL_FRESH_MS) return false;
  return watch.playerIds.every((id) => draft.roster.some((player) => player.id === id));
}

const STORAGE_KEY = "stock-draft:reveal-seen";
/** Backs up localStorage, which private windows and strict settings can refuse. */
let seenHere: string | null = null;

/** True exactly once per browser and race: whoever gets it plays the reveal. */
export function claimReveal(key: string): boolean {
  let stored: string | null = null;
  try { stored = window.localStorage.getItem(STORAGE_KEY); } catch { /* Fall back to this page's memory. */ }
  if (stored === key || seenHere === key) return false;
  seenHere = key;
  try { window.localStorage.setItem(STORAGE_KEY, key); } catch { /* Remembered until the page closes. */ }
  return true;
}
