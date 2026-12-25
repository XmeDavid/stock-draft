import {
  applyConfiguredMappings,
  applySplitsFromQuotes,
  readActionLogOrReport,
  recoverPunctuation,
} from "@/lib/applyCorporateActions";
import type { ActionLog } from "@/lib/corporateActions";
import { getPlayersWithPositions, type PlayerWithPositions } from "@/lib/data";
import { getPrices, sourceKey, type PriceAsset, type PriceResult } from "@/lib/prices";
import { flightFor, readQuoteCache, shareFlight, writeQuoteCache } from "@/lib/quoteCache";
import { getRace } from "@/lib/race";

/**
 * The book and the quotes that value it.
 *
 * The one rule: quotes and holdings returned together belong to the same
 * corporate-action revision. A pre-split price must never meet post-split
 * shares. Every batch therefore carries the revision it was reconciled to, and
 * whoever uses it compares that with the book they loaded themselves.
 */

/** Older saved quotes are still shown, while a new batch is fetched behind them. */
const FRESH_MS = 5 * 60_000;
/**
 * Saved quotes older than this are not shown at all. Twelve hours covers "last
 * evening to this morning", and the page prints only a clock time, which past
 * half a day could be taken for a more recent one.
 */
const MAX_AGE_MS = 12 * 60 * 60_000;
/** After a failed refresh, page views wait this long before asking Yahoo again. */
const RETRY_MS = 60_000;
const MAX_ATTEMPTS = 3;

type Race = Awaited<ReturnType<typeof getRace>>;
type Prices = Map<string, PriceResult>;
type Book = { players: PlayerWithPositions[]; actionLog: ActionLog | null };
/** `asOf` is null when not one market quote succeeded: there is no quote time to show. */
type Quotes = { prices: Prices; asOf: number | null };
type Batch = Quotes & { revision: number | null };

/**
 * - `saved`: saved quotes at once if there are any, refreshed in the background when old.
 * - `settled`: the same, after any refresh already in flight. Never starts one just to wait for it.
 * - `fresh`: waits for new quotes, joining a refresh already in flight.
 */
export type PriceMode = "saved" | "settled" | "fresh";

export type PricedBook = Book & {
  /** Re-read when this call waited for quotes: the race may have finished or been reset meanwhile. */
  race: Race;
  prices: Prices;
  pricesAsOf: Date | null;
  /** Newer quotes are on their way; ask again with `settled` to get them. */
  refreshing: boolean;
};

const priceGlobal = globalThis as typeof globalThis & { quoteRefreshFailedAt?: Map<string, number> };
const failedAt = priceGlobal.quoteRefreshFailedAt ??= new Map<string, number>();

/** A reset or a currency change starts a new key, so its quotes are never mixed up with the old race's. */
const cacheKey = (race: Race) => `standings:prices:${race.startedAt?.getTime()}:${race.currency}`;
const revisionOf = (log: ActionLog | null) => log?.revision ?? null;
const isMarket = (key: string) => !key.startsWith("none:");

const readSaved = (key: string, revision: number | null) =>
  readQuoteCache<Quotes>(key, revision ?? -1, MAX_AGE_MS);

/** Holdings together with the action log that describes exactly them. */
async function loadBook(): Promise<Book> {
  let actionLog = await readActionLogOrReport("standings");
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const players = await getPlayersWithPositions();
    // An unreadable log blocks every corporate-action write, so nothing can have changed.
    if (actionLog === null) return { players, actionLog };
    const after = await readActionLogOrReport("standings");
    if (revisionOf(after) === actionLog.revision) return { players, actionLog };
    actionLog = after;
  }
  throw new Error("Corporate actions kept changing while the standings were loaded");
}

function failedYahooAssets(players: PlayerWithPositions[], prices: Prices): { symbol: string; sourceId: string }[] {
  const failed = new Map<string, { symbol: string; sourceId: string }>();
  for (const { asset } of players.flatMap((player) => player.positions)) {
    if (asset.priceSource !== "yahoo" || failed.has(asset.symbol)) continue;
    const quote = prices.get(sourceKey(asset));
    if (quote && "price" in quote) continue;
    failed.set(asset.symbol, { symbol: asset.symbol, sourceId: asset.sourceId });
  }
  return [...failed.values()];
}

/**
 * True when a batch lost at least half the quotes we already had: a rate limit
 * or an outage, not a few delisted tickers. The saved batch is then worth more.
 */
function lostMostQuotes(saved: Prices, next: Prices): boolean {
  let had = 0;
  let lost = 0;
  for (const [key, quote] of saved) {
    if (!isMarket(key) || !("price" in quote)) continue;
    had++;
    const now = next.get(key);
    // A redirect to another symbol is an answer about this ticker, not an outage.
    if (now && "error" in now && !now.quotedSymbol) lost++;
  }
  return had > 0 && lost * 2 >= had;
}

function quoteTime(prices: Prices): number | null {
  const market = [...prices].filter(([key]) => isMarket(key));
  return market.length === 0 || market.some(([, quote]) => "price" in quote) ? Date.now() : null;
}

/** A split that is not in the book yet: its new price must not meet the old share count. */
function withholdSplitQuotes(prices: Prices): Prices {
  return new Map([...prices].map(([key, quote]) => [
    key,
    "price" in quote && quote.splits?.length ? { error: `${key}: split reported but not applied yet` } : quote,
  ]));
}

/** One batch: fetch, apply what it reveals, and save it if the book did not move underneath it. */
async function fetchQuotes(race: Race): Promise<Batch> {
  const key = cacheKey(race);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // The revision is read before the quotes, so an action committing while they are in flight is noticed below.
    const { players, actionLog } = await loadBook();
    let expected = revisionOf(actionLog);
    const prices = await getPrices(
      players.flatMap((player) => player.positions.map((position) => position.asset as PriceAsset)),
      race.currency,
    );
    const before = readSaved(key, expected);
    const outage = before !== null && lostMostQuotes(before.value.prices, prices);

    // Only a batch that talked to Yahoo writes a split or a punctuation rename, never a cached read.
    let reconciled = true;
    try {
      if (await applySplitsFromQuotes(prices) && expected !== null) expected += 1;
      // During an outage the failures say nothing about the tickers, and probing adds more requests.
      if (!outage && await recoverPunctuation(failedYahooAssets(players, prices))) continue;
    } catch (error) {
      reconciled = false;
      console.error("corporate action quote reconcile failed", error);
    }

    const revision = revisionOf(await readActionLogOrReport("standings"));
    if (reconciled && revision === expected) {
      // Still at the same revision, so the saved batch is still valid for this book.
      const saved = outage ? readSaved(key, revision) : null;
      if (saved) {
        failedAt.set(key, Date.now());
        return { ...saved.value, revision };
      }
      const quotes = { prices, asOf: quoteTime(prices) };
      writeQuoteCache(key, revision ?? -1, quotes);
      failedAt.delete(key);
      return { ...quotes, revision };
    }
    if (!reconciled && attempt > 1 && revision === expected) {
      // Never saved, so the next refresh retries the reconcile.
      failedAt.set(key, Date.now());
      const saved = readSaved(key, revision);
      if (saved) return { ...saved.value, revision };
      const usable = withholdSplitQuotes(prices);
      return { prices: usable, asOf: quoteTime(usable), revision };
    }
    // An action committed while these quotes were in flight: they may predate it, so start over.
  }
  throw new Error("Corporate actions kept changing while prices were loaded");
}

/** Everyone who needs new quotes at the same time shares one batch. */
function refreshQuotes(race: Race): Promise<Batch> {
  const key = cacheKey(race);
  return shareFlight(key, async () => {
    try {
      return await fetchQuotes(race);
    } catch (error) {
      failedAt.set(key, Date.now());
      throw error;
    }
  });
}

function refreshInBackground(race: Race): void {
  if (Date.now() - (failedAt.get(cacheKey(race)) ?? 0) < RETRY_MS) return;
  refreshQuotes(race).catch((error) => console.error("background quote refresh failed", error));
}

export async function loadPricedBook(race: Race, mode: PriceMode = "saved"): Promise<PricedBook> {
  if (race.status !== "running") {
    return { race, ...await loadBook(), prices: new Map(), pricesAsOf: null, refreshing: false };
  }
  const key = cacheKey(race);
  const flight = mode === "settled" ? flightFor(key) : undefined;
  if (flight) {
    await flight.catch(() => {});
    return loadPricedBook(await getRace(), "saved");
  }
  try {
    await applyConfiguredMappings();
  } catch (error) {
    console.error("corporate action mappings failed", error);
  }
  const priced = (book: Book, quotes: Quotes, refreshing: boolean): PricedBook => ({
    race, ...book, prices: quotes.prices, pricesAsOf: quotes.asOf === null ? null : new Date(quotes.asOf), refreshing,
  });

  if (mode !== "fresh") {
    const book = await loadBook();
    const saved = readSaved(key, revisionOf(book.actionLog));
    if (saved) {
      const freshFor = saved.value.asOf === null ? RETRY_MS : FRESH_MS;
      if (Date.now() - saved.at >= freshFor) refreshInBackground(race);
      return priced(book, saved.value, flightFor(key) !== undefined);
    }
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const batch = await refreshQuotes(race);
    const current = await getRace();
    if (current.status !== "running" || cacheKey(current) !== key) return loadPricedBook(current, "saved");
    race = current;
    const book = await loadBook();
    // The batch may have started, or finished, before an action this book already contains.
    if (revisionOf(book.actionLog) === batch.revision) return priced(book, batch, false);
  }
  throw new Error("Corporate actions kept changing while prices were loaded");
}
