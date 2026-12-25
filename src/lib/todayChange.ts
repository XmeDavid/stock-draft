import type { AppliedSplit, ResolvedQuote } from "@/lib/corporateActions";

/**
 * Today's change is the value now minus the value at the previous close, with both sides
 * scored by `valuePosition`: the MVP counts double and stops at zero, a short is capped
 * both ways, cash does not move. This module only decides which price the day started at.
 */

/** When the quote last traded, and how far its exchange is from UTC. Absent on feeds that do not say. */
export type QuoteSession = { marketTime?: number; gmtOffset?: number };

/** Calendar day at the exchange, as YYYY-MM-DD. */
export function sessionDay(unixSec: number, gmtOffset = 0): string {
  return new Date((unixSec + gmtOffset) * 1000).toISOString().slice(0, 10);
}

const SPLIT_WINDOW_SEC = 36 * 60 * 60;
/** Below this, a feed that forgot to restate the close looks the same as an ordinary move. */
const CLEAR_SPLIT = 1.5;

/**
 * The price a holding's day started from, in today's share units, or undefined when unknown.
 *
 * - The race's first session starts at the start price. The previous close is then from
 *   before the race, and that stays true over a weekend, so the test is the day of the
 *   quoted session at its exchange, not the day on the wall clock.
 * - On a split day the share count is already new. Feeds normally restate the previous
 *   close too; when this one has not, the close is divided by the split ratio.
 * - A holding without a live price has no known day.
 */
export function dayStartPrice({ quote, session, startPrice, startedAt, splits = [], now }: {
  quote: ResolvedQuote;
  session: QuoteSession;
  startPrice: number;
  startedAt: Date | null;
  splits?: AppliedSplit[];
  now: Date;
}): number | undefined {
  if (quote.priceBasis === "cash") return quote.price;
  if (quote.pricingStatus !== "live") return undefined;
  const marketTime = session.marketTime ?? now.getTime() / 1000;
  const day = (unixSec: number) => sessionDay(unixSec, session.gmtOffset);
  if (startedAt && day(startedAt.getTime() / 1000) >= day(marketTime)) return startPrice > 0 ? startPrice : undefined;

  const close = quote.previousClose;
  if (close === undefined || !Number.isFinite(close) || close <= 0) return undefined;
  const ratio = splits
    .filter((split) => split.date > marketTime - SPLIT_WINDOW_SEC)
    .reduce((product, split) => product * split.ratio, 1);
  if (Math.max(ratio, 1 / ratio) < CLEAR_SPLIT || !(quote.price > 0)) return close;
  const move = (from: number) => Math.abs(Math.log(quote.price / from));
  return move(close / ratio) < move(close) ? close / ratio : close;
}

/**
 * One player's change. A single holding with an unknown day makes the whole number unknown:
 * a sum over the rest would look complete and be wrong.
 */
export function playerToday(holdings: { value: number; dayStartValue: number | null }[]): {
  todayChange: number | null;
  todayPct: number | null;
} {
  let change = 0;
  let base = 0;
  for (const { value, dayStartValue } of holdings) {
    if (dayStartValue === null) return { todayChange: null, todayPct: null };
    change += value - dayStartValue;
    base += dayStartValue;
  }
  if (holdings.length === 0) return { todayChange: null, todayPct: null };
  return { todayChange: change, todayPct: base > 0 ? change / base * 100 : null };
}

/**
 * The day the numbers are really about when no market has opened yet today (a weekend, a
 * holiday, early morning), or null when they are today's. Crypto never closes, so it does
 * not turn a Saturday into a trading day.
 */
export function lastSessionDay(holdings: ({ type: string } & QuoteSession)[], now: Date): string | null {
  let latest: string | null = null;
  for (const { type, marketTime, gmtOffset } of holdings) {
    if (type === "crypto" || marketTime === undefined) continue;
    const day = sessionDay(marketTime, gmtOffset);
    if (day >= sessionDay(now.getTime() / 1000, gmtOffset)) return null;
    if (latest === null || day > latest) latest = day;
  }
  return latest;
}
