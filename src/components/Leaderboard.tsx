"use client";
import { useState } from "react";
import type { ReactNode } from "react";
import AssetLogo from "@/components/AssetLogo";
import PlayerHistory from "@/components/PlayerHistory";
import { placesFor } from "@/lib/places";

export type Position = {
  positionId: number;
  assetId: number;
  side?: string;
  pickIndex?: number | null;
  shortedBy?: string[];
  symbol: string;
  name: string;
  type?: string;
  logoUrl: string;
  startPrice: number;
  currentPrice: number;
  value: number;
  todayGainPct: number | null;
  /** YYYY-MM-DD of the session `todayGainPct` is about; absent when it is today's. */
  lastSession?: string | null;
  gainPct: number;
  marketGainPct: number;
  /** Absent from the public standings until every MVP is revealed. */
  isMvp?: boolean;
  pricingStatus?: "live" | "unpriced";
  possibleCorporateAction?: boolean;
  priceBasis?: "live" | "last-snapshot" | "start" | "cash";
  hint?: string | null;
};
export type Player = {
  id: number;
  name: string;
  strategy: string;
  color: string;
  currentValue: number;
  gainPct: number;
  /** Value now against value at the previous close. Null when unknown, and once the race is over. */
  todayChange?: number | null;
  todayPct?: number | null;
  /** YYYY-MM-DD of the session `todayChange` is about when no price is from today, else null. */
  lastSession?: string | null;
  stale?: boolean;
  rankMovement: number;
  daysLed: number;
  personality: string;
  achievements: string[];
  bestPick: Position | null;
  worstPick: Position | null;
  positions: Position[];
};

const clean = (n: number) => Math.abs(n) < 0.005 ? 0 : n;
export const fmt = (n: number, d = 2) => clean(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
export const signed = (n: number, unit = "%") => `${clean(n) >= 0 ? "+" : ""}${fmt(n)}${unit}`;
export const tone = (n: number) => clean(n) > 0
  ? "text-green-700 dark:text-green-500"
  : clean(n) < 0 ? "text-red-700 dark:text-red-400" : "text-gray-500 dark:text-gray-400";

/** Whole units, unless the players are only a few apart. */
const shortMoney = (n: number) => fmt(n, n < 10 ? 2 : 0);

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

function staleWarning(p: Player) {
  if (!p.stale) return null;
  return p.positions.some((position) => position.possibleCorporateAction)
    ? { label: "corporate action", detail: "A holding stopped pricing. The value is the last snapshot, not the starting price, until an admin records the corporate action." }
    : { label: "stale", detail: "Some prices unavailable — showing last known" };
}

/** Distance to first place; first place gets its lead over second. Null for a player alone. */
function gapLabel(players: Player[], index: number): string | null {
  if (players.length < 2) return null;
  const gap = index === 0
    ? players[0].currentValue - players[1].currentValue
    : players[0].currentValue - players[index].currentValue;
  if (gap < 0.005) return "level";
  return `${shortMoney(gap)} ${index === 0 ? "ahead" : "behind"}`;
}

const UNKNOWN_TODAY = "Unknown: a price is missing";

/**
 * Header and rows share these columns. Below `md` the numbers stack in one column, in the
 * order value, return, today; Skeletons.tsx mirrors both layouts.
 */
const columns = (live: boolean) => `grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-3 ${live
  ? "md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_6rem_9rem_5.5rem]"
  : "md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_9rem_5.5rem]"}`;

type SortKey = "symbol" | "startPrice" | "currentPrice" | "value" | "todayGainPct" | "gainPct";

/** Ticker, name, and every note a holding can carry. Shared by the table and the phone list. */
function HoldingName({ pos, color, children }: { pos: Position; color: string; children?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-start gap-2 md:items-center">
      <AssetLogo src={pos.logoUrl} symbol={pos.symbol} name={pos.name} size={34} color={color} />
      <span className="min-w-0">
        <strong className="font-mono wrap-anywhere">{pos.isMvp && <span className="mr-1 text-amber-500" title="MVP — profit and loss count 2×">★<span className="sr-only">MVP </span></span>}{pos.symbol}</strong>
        {pos.side === "short" && <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-xs font-bold text-rose-900">SHORT</span>}
        <span className="block max-w-56 truncate text-xs text-gray-500">{pos.name}</span>
        {children}
        {!!pos.shortedBy?.length && <span className="block text-xs text-rose-700 wrap-anywhere dark:text-rose-300">Shorted by {pos.shortedBy.join(", ")}</span>}
        {pos.pricingStatus === "unpriced" && (
          <span className="block max-w-56 text-xs font-semibold text-amber-700 dark:text-amber-500">
            {pos.possibleCorporateAction ? "Possible corporate action" : "Quote unavailable"}
            {pos.priceBasis === "last-snapshot" ? " — last snapshot" : pos.priceBasis === "start" ? " — no prior price" : ""}
          </span>
        )}
      </span>
    </span>
  );
}

function Holdings({ player: p, live }: { player: Player; live: boolean }) {
  const [sort, setSort] = useState<{ key: SortKey; direction: 1 | -1 }>({ key: "gainPct", direction: -1 });
  const today = p.lastSession ? weekday(p.lastSession) : "Today";
  const dayOf = (pos: Position) => {
    const day = pos.lastSession ?? (pos.type === "crypto" ? null : p.lastSession);
    return day ? weekday(day) : "today";
  };

  function sortBy(key: SortKey) {
    setSort((current) => current.key === key
      ? { key, direction: current.direction === 1 ? -1 : 1 }
      : { key, direction: key === "symbol" ? 1 : -1 });
  }
  const arrow = (key: SortKey) => sort.key === key ? (sort.direction === 1 ? " ↑" : " ↓") : "";

  function heading(label: string, key: SortKey, align = "text-right") {
    return (
      <th aria-sort={sort.key !== key ? undefined : sort.direction === 1 ? "ascending" : "descending"}>
        <button type="button" onClick={() => sortBy(key)} className={`w-full cursor-pointer px-2 py-3 lg:px-3 ${align} font-semibold hover:text-indigo-600`}>
          {label}{arrow(key)}
        </button>
      </th>
    );
  }

  const rows = [...p.positions].sort((a, b) => {
    const left = a[sort.key] ?? Number.NEGATIVE_INFINITY;
    const right = b[sort.key] ?? Number.NEGATIVE_INFINITY;
    return typeof left === "string" && typeof right === "string"
      ? left.localeCompare(right) * sort.direction
      : (Number(left) - Number(right)) * sort.direction;
  });
  const phoneSorts: [string, SortKey][] = [["Name", "symbol"], ["Value", "value"], ["Overall", "gainPct"], ...(live ? [[today, "todayGainPct"] as [string, SortKey]] : [])];
  const mvpRow = "bg-amber-50 dark:bg-amber-950/30";
  const unpricedMark = <span className="text-amber-600"> *</span>;

  return (
    <div className="border-t border-gray-200 dark:border-gray-800">
      {/* Phones: the row's own shape again, so nothing needs sideways scrolling. */}
      <div className="md:hidden">
        <div role="group" aria-label="Sort holdings" className="flex items-center gap-1 px-3 pt-2 text-xs text-gray-500 dark:text-gray-400">
          <span className="mr-1 hidden min-[360px]:inline">Sort</span>
          {phoneSorts.map(([label, key]) => (
            <button key={key} type="button" aria-pressed={sort.key === key} onClick={() => sortBy(key)}
              className={`cursor-pointer rounded-full px-2.5 py-2 font-semibold whitespace-nowrap ${sort.key === key ? "bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white" : ""}`}>
              {label}{arrow(key)}
            </button>
          ))}
        </div>
        <ul>
          {rows.map((pos) => (
            <li key={pos.positionId} className={`px-3 py-2.5 text-sm ${pos.isMvp ? mvpRow : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <HoldingName pos={pos} color={p.color}>
                  <span className="block text-xs text-gray-500 tabular-nums dark:text-gray-400">
                    <span className="sr-only">Start </span>{fmt(pos.startPrice)} <span aria-hidden>→</span><span className="sr-only">now</span> {fmt(pos.currentPrice)}
                    {pos.pricingStatus === "unpriced" && unpricedMark}
                  </span>
                </HoldingName>
                <span className="shrink-0 text-right font-mono">
                  <span className="block">{fmt(pos.value)}</span>
                  <span className={`block font-bold ${tone(pos.gainPct)}`}>{signed(pos.gainPct)}</span>
                  {pos.isMvp && <span className="block text-[10px] text-gray-500 dark:text-gray-400">market {signed(pos.marketGainPct)}</span>}
                  {live && (
                    <span className={`block text-xs ${tone(pos.todayGainPct ?? 0)}`}>
                      {pos.todayGainPct === null ? "—" : signed(pos.todayGainPct)}{" "}
                      <span className="font-sans text-gray-500 dark:text-gray-400">{dayOf(pos)}</span>
                    </span>
                  )}
                </span>
              </div>
              {pos.pricingStatus === "unpriced" && pos.hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">* {pos.hint}</p>}
            </li>
          ))}
        </ul>
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-max text-sm">
          <thead><tr className="text-left text-gray-500">
            {heading("Asset", "symbol", "text-left")}
            {heading("Start", "startPrice")}
            {heading("Now", "currentPrice")}
            {heading("Value", "value")}
            {live && heading(today, "todayGainPct")}
            {heading("Overall", "gainPct")}
          </tr></thead>
          <tbody>
            {rows.map((pos) => (
              <tr key={pos.positionId} className={pos.isMvp ? mvpRow : ""}>
                <td className="px-2 py-3 lg:px-3"><HoldingName pos={pos} color={p.color} /></td>
                <td className="px-2 py-3 text-right lg:px-3 font-mono">{fmt(pos.startPrice)}</td>
                <td className="px-2 py-3 text-right lg:px-3 font-mono" title={pos.hint ?? undefined}>
                  {fmt(pos.currentPrice)}
                  {pos.pricingStatus === "unpriced" && unpricedMark}
                </td>
                <td className="px-2 py-3 text-right lg:px-3 font-mono">{fmt(pos.value)}</td>
                {live && (
                  <td className={`px-2 py-3 text-right lg:px-3 font-mono ${tone(pos.todayGainPct ?? 0)}`}>
                    {pos.todayGainPct === null ? "—" : signed(pos.todayGainPct)}
                  </td>
                )}
                <td className={`px-2 py-3 text-right lg:px-3 font-mono ${tone(pos.gainPct)}`}>
                  {signed(pos.gainPct)}
                  {pos.isMvp && <span className="block text-[10px] text-gray-500">market {signed(pos.marketGainPct)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Leaderboard({ players, currency, live = true, onOpenChange }: {
  players: Player[];
  currency: string;
  /** False once the race is over: there is no today any more. */
  live?: boolean;
  onOpenChange?: (id: number | null) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  // One weekday for the column when everyone's numbers are from the same past session.
  const sharedSession = players.length > 0 && players.every((p) => p.lastSession === players[0].lastSession) ? players[0].lastSession : null;

  // A final table gives level players the same place; a running one keeps counting rows.
  const finalPlace = new Map(live ? [] : placesFor(players, (p) => p.currentValue).flatMap(({ place, rows }) => rows.map((p) => [p.id, place])));

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-950/70">
      <div className={`${columns(live)} border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs font-bold uppercase tracking-wider text-gray-500 dark:border-gray-800 dark:bg-gray-900`}>
        <span><span aria-hidden className="md:hidden">#</span><span className="sr-only md:not-sr-only">Rank</span></span>
        <span>Player</span>
        <span className="hidden text-right md:block">Gap</span>
        {live && <span className="hidden text-right md:block">{sharedSession ? weekday(sharedSession) : "Today"}</span>}
        <span className="hidden text-right md:block">Value</span>
        <span className="text-right">Return</span>
      </div>
      {players.map((p, i) => {
        const warning = staleWarning(p);
        const gap = gapLabel(players, i);
        const day = p.lastSession ? weekday(p.lastSession) : "today";
        const change = p.todayChange ?? null;
        const pct = p.todayPct ?? null;
        // The percentage is unknown when the day started at nothing; the money still is known.
        const todayText = change === null ? "—" : pct === null ? signed(change, "") : signed(pct);
        const todayTitle = change === null ? UNKNOWN_TODAY : p.lastSession ? "There is no price from today yet. This is the last session's change." : "Change since the previous close";
        return (
        <div key={p.id} className="border-b border-gray-200 last:border-b-0 dark:border-gray-800">
          <button
            type="button"
            aria-expanded={open === p.id}
            aria-controls={open === p.id ? `player-details-${p.id}` : undefined}
            className={`${columns(live)} min-h-20 w-full cursor-pointer items-center px-4 py-3 text-left tabular-nums md:min-h-16 transition hover:bg-indigo-50/70 dark:hover:bg-indigo-950/20`}
            onClick={() => {
              const next = open === p.id ? null : p.id;
              setOpen(next);
              onOpenChange?.(next);
            }}
          >
            <span className="leading-tight">
              <span className="block text-lg font-black leading-6">{finalPlace.get(p.id) ?? i + 1}</span>
              {live && p.rankMovement !== 0 && (
                <span className={`block text-xs font-bold ${tone(p.rankMovement)}`} title="Places moved since the previous day">
                  <span aria-hidden>{p.rankMovement > 0 ? "↑" : "↓"}{Math.abs(p.rankMovement)}</span>
                  <span className="sr-only">{p.rankMovement > 0 ? "up" : "down"} {Math.abs(p.rankMovement)}</span>
                </span>
              )}
            </span>
            <span className="flex min-w-0 items-center gap-3">
              <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/15 dark:ring-white/20" style={{ background: p.color }} />
              <span className="min-w-0">
                {/* Names and strategies truncate, the warning never does; all are in full when expanded. */}
                <span className="flex min-w-0">
                  <span className="truncate font-semibold">{p.name}</span>
                  {warning && (
                    <span className="ml-2 shrink-0 text-xs font-semibold leading-6 text-amber-600 dark:text-amber-500" title={warning.detail}>
                      ⚠<span className="sr-only md:not-sr-only"> {warning.label}</span>
                    </span>
                  )}
                </span>
                {gap && <span className="block truncate text-xs font-semibold text-gray-600 md:hidden dark:text-gray-300">{gap}</span>}
                {p.strategy && <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{p.strategy}</span>}
              </span>
            </span>
            {/* md:contents turns the phone's stack into the table's last columns, reordered. */}
            <span className="flex flex-col items-end text-right md:contents">
              <span className="hidden text-sm text-gray-600 md:block dark:text-gray-300">{gap}</span>
              {live && (
                <span className="order-3 text-xs md:order-none md:text-sm" title={todayTitle}>
                  <span className={`font-mono font-semibold ${tone(change ?? 0)}`}>{todayText}</span>
                  <span className="text-gray-500 md:hidden dark:text-gray-400"> {day}</span>
                  {change !== null && (
                    <span className="hidden text-xs text-gray-500 md:block dark:text-gray-400">
                      {pct !== null && signed(change, "")}{p.lastSession && !sharedSession ? ` ${day}` : ""}
                    </span>
                  )}
                </span>
              )}
              <span className="font-mono text-xs font-semibold md:text-sm">{fmt(p.currentValue)} {currency}</span>
              <span className={`font-mono font-bold ${tone(p.gainPct)}`}>{signed(p.gainPct)}</span>
            </span>
          </button>
          {open === p.id && (
            <div id={`player-details-${p.id}`} className="border-t border-gray-200 dark:border-gray-700">
              <div className={`grid grid-cols-2 gap-3 bg-gray-50 p-3 text-sm dark:bg-gray-900/50 ${live ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}>
                {warning && (
                  <p className="col-span-full text-amber-700 dark:text-amber-400">⚠ {warning.detail}</p>
                )}
                {p.strategy && (
                  <div className="col-span-full wrap-anywhere"><span className="block text-xs text-gray-500">Strategy</span>{p.strategy}</div>
                )}
                {live && (
                  <div>
                    <span className="block text-xs text-gray-500">{p.lastSession ? `Last session (${day})` : "Today"}</span>
                    {change === null
                      ? <span className="text-xs text-gray-500 dark:text-gray-400">{UNKNOWN_TODAY}</span>
                      : <strong className={`font-mono ${tone(change)}`}>{signed(change, "")} <span className="font-sans text-xs font-normal">{currency}</span></strong>}
                  </div>
                )}
                <div><span className="block text-xs text-gray-500">Portfolio personality</span><strong>{p.personality}</strong></div>
                <div><span className="block text-xs text-gray-500">Days in first</span><strong>{p.daysLed}</strong></div>
                <div><span className="block text-xs text-gray-500">Best pick</span><strong className="font-mono">{p.bestPick?.symbol ?? "—"}</strong>{p.bestPick && <small className={`ml-1 ${tone(p.bestPick.gainPct)}`}>{signed(p.bestPick.gainPct)}</small>}</div>
                <div><span className="block text-xs text-gray-500">Worst pick</span><strong className="font-mono">{p.worstPick?.symbol ?? "—"}</strong>{p.worstPick && <small className={`ml-1 ${tone(p.worstPick.gainPct)}`}>{signed(p.worstPick.gainPct)}</small>}</div>
                <div>
                  <span className="block text-xs text-gray-500">Achievements</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {p.achievements.length > 0
                      ? p.achievements.map((achievement) => <span key={achievement} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100">{achievement}</span>)
                      : <span className="text-gray-400">None earned yet</span>}
                  </div>
                </div>
              </div>
              <PlayerHistory player={p} />
              <Holdings player={p} live={live} />
            </div>
          )}
        </div>
        );
      })}
    </section>
  );
}
