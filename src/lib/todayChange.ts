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

/** The exchange day of a holding's price, or null when it has none: cash, crypto, or a feed that does not say. */
export function tradingDay({ type, marketTime, gmtOffset }: { type: string } & QuoteSession): string | null {
  return type === "cash" || type === "crypto" || marketTime === undefined ? null : sessionDay(marketTime, gmtOffset);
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
 *
 * `now` is when the quote was taken, for a feed that does not say when it last traded.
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
 *
 * The number is about the latest trading day among the holdings. On a Monday morning in Europe
 * a New York price is still Friday's, so that holding counts as unchanged until it trades.
 */
export function playerToday(holdings: { value: number; dayStartValue: number | null; day?: string | null }[]): {
  todayChange: number | null;
  todayPct: number | null;
} {
  let change = 0;
  let base = 0;
  const latest = holdings.reduce<string>((max, { day }) => day && day > max ? day : max, "");
  for (const { value, dayStartValue, day } of holdings) {
    if (dayStartValue === null) return { todayChange: null, todayPct: null };
    const from = day && day < latest ? value : dayStartValue;
    change += value - from;
    base += from;
  }
  if (holdings.length === 0) return { todayChange: null, todayPct: null };
  return { todayChange: change, todayPct: base > 0 ? change / base * 100 : null };
}

/**
 * The day a quote is about when that day is over at its exchange, else null. A feed that
 * gives no trade time is dated by when the quote was taken: saved quotes can be hours old.
 */
export function endedSession({ marketTime, gmtOffset }: QuoteSession, quotedAt: Date, now: Date): string | null {
  const day = sessionDay(marketTime ?? quotedAt.getTime() / 1000, gmtOffset);
  return day < sessionDay(now.getTime() / 1000, gmtOffset) ? day : null;
}

/**
 * The day the numbers are really about when no holding has a price from today (a weekend, a
 * holiday, early morning, or saved quotes from last evening), or null when they are today's.
 * Crypto never closes, so it does not turn a Saturday into a trading day; it only decides
 * for a player who holds nothing with a trading day.
 */
export function lastSessionDay(holdings: ({ type: string } & QuoteSession)[], now: Date, quotedAt = now): string | null {
  const market = holdings.filter(({ type }) => type !== "cash");
  const exchange = market.filter((holding) => tradingDay(holding) !== null);
  let latest: string | null = null;
  for (const holding of exchange.length > 0 ? exchange : market) {
    const day = endedSession(holding, quotedAt, now);
    if (day === null) return null;
    if (latest === null || day > latest) latest = day;
  }
  return latest;
}

type Dated = { lastSession?: string | null; positions: { lastSession?: string | null }[] };

/** Standings received on an earlier day: what was "today" then is called by its date. */
export function endToday<T extends Dated>(players: T[], day: string): T[] {
  return players.map((player) => ({
    ...player,
    lastSession: player.lastSession ?? day,
    positions: player.positions.map((position) => ({ ...position, lastSession: position.lastSession ?? player.lastSession ?? day })),
  }));
}
