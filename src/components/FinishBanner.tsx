"use client";
import { useEffect, useState, type CSSProperties, type Ref } from "react";
import { fmt, signed, type Player } from "@/components/Leaderboard";
import { formatEuropeanDateTime } from "@/lib/dateFormat";
import { joinNames, placesFor } from "@/lib/places";

const ORDINALS = ["1st", "2nd", "3rd"];
/** Classic podium: second on the left, the winner in the middle. The markup stays in finishing order. */
const STEPS = [
  { order: "order-2", block: "h-24 bg-amber-400 text-amber-950" },
  { order: "order-1", block: "h-16 bg-gray-300 text-gray-900" },
  { order: "order-3", block: "h-11 bg-[#9a6238] text-white" },
];

/** True on this browser's first look at this result; it then stays as it was until the page is left. */
function useFirstLook(finishedAt: string | null) {
  const key = `season-finish-seen:${finishedAt}`;
  const [first] = useState(() => {
    try { return window.localStorage.getItem(key) === null; } catch { return false; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(key, "1"); } catch { /* storage blocked: no celebration either */ }
  }, [key]);
  return first;
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden className="mr-2 inline-block h-[0.5em] w-[0.5em] rounded-full align-middle ring-1 ring-white/30" style={{ background: color }} />;
}

/** The result of a finished race: the winner, by how much, and the podium. */
export default function FinishBanner({ players, currency, endedAt, rootRef }: {
  players: Player[];
  currency: string;
  endedAt: string | null;
  rootRef?: Ref<HTMLElement>;
}) {
  const celebrate = useFirstLook(endedAt);
  const places = placesFor(players, (player) => player.currentValue);
  const winners = places[0]?.rows ?? [];
  const chasers = places[1]?.rows ?? [];
  const podium = places.filter(({ place }) => place <= 3);
  const names = (rows: Player[]) => joinNames(rows.map((player) => player.name));
  const lead = winners.length > 0 && chasers.length > 0 ? winners[0].currentValue - chasers[0].currentValue : null;

  return (
    <section ref={rootRef} className="relative overflow-hidden rounded-2xl bg-gray-900 bg-[radial-gradient(circle_at_50%_0%,rgb(251_191_36/0.22),transparent_60%)] p-5 text-white tabular-nums shadow-xl sm:p-8">
      {celebrate && (
        <div className="confetti pointer-events-none motion-reduce:hidden" aria-hidden="true">
          {Array.from({ length: 24 }, (_, index) => (
            <i key={index} style={{
              "--i": index, left: `${(index + 1) * 4}%`, animationDelay: `${(index % 7) * 0.07}s`,
              background: players[index % players.length]?.color,
            } as CSSProperties} />
          ))}
        </div>
      )}
      <div className="relative flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-gray-400">
        <p className="uppercase tracking-widest">Final result</p>
        {endedAt && <time dateTime={endedAt} className="font-mono text-gray-300">Ended {formatEuropeanDateTime(endedAt)}</time>}
      </div>
      <div className={`relative mt-4 grid gap-6 ${podium.length > 1 ? "md:grid-cols-2 md:items-end" : ""}`}>
        <div className="min-w-0 md:self-center">
          {winners.length > 0 && (
            <>
              <h2 className="text-3xl font-black wrap-anywhere text-balance sm:text-4xl">
                {winners.length === 1 && <Dot color={winners[0].color} />}
                {names(winners)} {winners.length === 1 ? "wins" : "share the win"}
              </h2>
              <p className="mt-2 text-lg">
                <strong className="font-mono text-amber-300">{signed(winners[0].gainPct)}</strong>
                <span className="font-mono text-gray-300"> · {fmt(winners[0].currentValue)} {currency}</span>
              </p>
            </>
          )}
          {lead !== null && (
            <p className="mt-1 text-gray-300 wrap-anywhere">
              {fmt(lead)} {currency} ahead of {names(chasers)}
            </p>
          )}
          {winners.length === 1 && winners[0].daysLed > 0 && (
            <p className="mt-1 text-sm text-gray-400">{winners[0].daysLed} {winners[0].daysLed === 1 ? "day" : "days"} in first</p>
          )}
        </div>
        {podium.length > 1 && (
          <ol className="flex items-end justify-center gap-2" aria-label="Podium">
            {podium.map(({ place, rows }) => (
              <li key={place} className={`min-w-0 max-w-44 flex-1 text-center ${STEPS[place - 1].order}`}>
                <div className="space-y-2 pb-2">
                  {rows.map((player) => (
                    <div key={player.id}>
                      <span className="block text-sm font-bold leading-tight wrap-anywhere">{player.name}</span>
                      <span className="block font-mono text-xs text-gray-300">{signed(player.gainPct)}</span>
                    </div>
                  ))}
                </div>
                <span className={`grid place-items-center rounded-t-lg text-xl font-black ${STEPS[place - 1].block}`}>{ORDINALS[place - 1]}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
