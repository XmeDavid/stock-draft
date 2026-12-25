"use client";
import AssetLogo from "@/components/AssetLogo";
import type { DraftState } from "@/components/DraftBoard";
import { fmt, signed, tone, type Player, type Position } from "@/components/Leaderboard";

const whole = (n: number) => fmt(n, 0);

function summary(values: number[], live: boolean) {
  const winning = values.filter((value) => value >= 0.005).length;
  if (winning === 0) return live ? "Nobody is making money yet." : "Nobody made money.";
  if (winning === values.length) return live ? "All of them are making money." : "All of them made money.";
  return live ? `${winning} of ${values.length} making money.` : `${winning} of ${values.length} made money.`;
}

/** How far the result is from the most a short can win or lose. */
function limitLabel(value: number, cap: number) {
  if (Math.abs(value) < 0.005) return null;
  const side = value > 0 ? "max win" : "max loss";
  const left = cap - Math.abs(value);
  return left < 0.005 ? `At ${side}` : `${fmt(left)} from ${side}`;
}

function PlayerName({ player }: { player: Player | undefined }) {
  return (
    <span className="wrap-anywhere">
      <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-full ring-1 ring-black/15 dark:ring-white/20" style={{ background: player?.color }} />
      <strong className="font-semibold">{player?.name ?? "A player"}</strong>
    </span>
  );
}

/** Where the quoted price came from, or null when it is an ordinary live quote. */
function priceNote(position: Position) {
  if (position.pricingStatus !== "unpriced") return null;
  return `${position.possibleCorporateAction ? "Possible corporate action" : "Quote unavailable"}${
    position.priceBasis === "last-snapshot" ? " — last snapshot" : position.priceBasis === "start" ? " — no prior price" : ""}`;
}

/** Who shorted whom, and what it has earned or cost so far. Nothing for a race without shorts. */
export default function ShortResults({ shorts, players, cap, currency, live }: {
  shorts: DraftState["shorts"];
  players: Player[];
  /** The most one short can win or lose. */
  cap: number;
  currency: string;
  live: boolean;
}) {
  if (shorts.length === 0) return null;
  const byId = new Map(players.map((player) => [player.id, player]));
  const rows = shorts
    .map((short) => ({
      short,
      owner: byId.get(short.playerId),
      target: short.targetPlayerId === null ? undefined : byId.get(short.targetPlayerId),
      position: byId.get(short.playerId)?.positions.find((position) => position.side === "short"),
    }))
    .sort((a, b) => (b.position?.value ?? -Infinity) - (a.position?.value ?? -Infinity));
  const values = rows.flatMap(({ position }) => position ? [position.value] : []);

  return (
    <section className="rounded-xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900 dark:bg-rose-950/30">
      <h2 className="text-lg font-bold">Shorts</h2>
      <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">
        {values.length > 0 && `${summary(values, live)} `}Each can win or lose up to {whole(cap)} {currency}.
      </p>
      <ul className="grid gap-2 md:grid-cols-2">
        {rows.map(({ short, owner, target, position }) => {
          const value = position?.value ?? 0;
          const settled = position?.type === "cash";
          // From the same answer as the price: the draft can still hold the ticker from before a rename.
          const symbol = position && !settled ? position.symbol.split("~")[0] : short.currentSymbol ?? short.symbol;
          const note = position && priceNote(position);
          const share = cap > 0 ? Math.min(1, Math.abs(value) / cap) * 50 : 0;
          return (
            <li key={short.playerId} className="min-w-0 rounded-lg bg-white p-3 text-sm tabular-nums dark:bg-gray-900">
              <p>
                <PlayerName player={owner} /> shorted {target ? <PlayerName player={target} /> : "a rival"}’s pick
              </p>
              <div className="mt-2 flex items-center gap-3">
                <AssetLogo key={position?.logoUrl} src={position?.logoUrl ?? ""} symbol={symbol} name={position?.name ?? short.symbol} size={34} color={owner?.color} />
                <span className="min-w-0 flex-1">
                  <strong className="block font-mono wrap-anywhere">
                    {short.symbol}
                    {symbol !== short.symbol && <span className="font-sans text-xs font-normal text-gray-500 dark:text-gray-400"> now {symbol}</span>}
                  </strong>
                  {/* A buyout turns the holding into cash, so its prices per share no longer mean anything. */}
                  {position && (
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {settled ? "Settled by a cash buyout" : <>
                        <span className="sr-only">Start </span>{fmt(position.startPrice)} <span aria-hidden>→</span><span className="sr-only">now</span> {fmt(position.currentPrice)}
                      </>}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-right font-mono">
                  <span className={`block font-bold ${tone(value)}`}>{position ? signed(value, "") : "—"}</span>
                  {position && <span className={`block text-xs ${tone(value)}`}>{signed(position.gainPct)}</span>}
                </span>
              </div>
              {position && (
                <>
                  <div aria-hidden className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <span className={`absolute inset-y-0 ${value < 0 ? "right-1/2 bg-red-700 dark:bg-red-400" : "left-1/2 bg-green-700 dark:bg-green-500"}`} style={{ width: `${share}%` }} />
                    <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-gray-500 dark:bg-gray-300" />
                  </div>
                  <p className={`mt-1 text-xs text-gray-500 dark:text-gray-400 ${value > 0 ? "text-right" : ""}`}>{limitLabel(value, cap) ?? "Level with the start"}</p>
                </>
              )}
              {note && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-500">{note}</p>}
              {note && position?.hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{position.hint}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
