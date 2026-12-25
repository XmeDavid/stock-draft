import { splitsFromChart, tickerKey, type YahooSplit } from "@/lib/corporateActions";
import { issuerKey } from "@/lib/issuer";
import { sessionDay, type QuoteSession } from "@/lib/todayChange";

export type PriceAsset = {
  priceSource: string;
  sourceId: string;
  quoteCurrency: string;
  type: string;
};
export type PriceSuccess = {
  price: number;
  /** The close before the quoted session, at the exchange rate of that day. */
  previousClose?: number;
  /** The same price at the exchange rate its session ended with. Set when that session is over and the rate has moved on. */
  sessionClose?: number;
  /** Set when Yahoo's meta names the instrument. Compared with the drafted ticker. */
  quotedSymbol?: string;
  /** Splits embedded in the quote response (usually only those inside the requested range). */
  splits?: YahooSplit[];
  /** Unix seconds of the last trade and the exchange's UTC offset, to tell which session the price is from. */
  marketTime?: number;
  gmtOffset?: number;
};
/** `quotedSymbol` is set when Yahoo answered for a different instrument than requested. */
export type PriceResult = PriceSuccess | { error: string; quotedSymbol?: string };

/** Yahoo redirected the ticker to another instrument (often the acquirer). Not a price for the original. */
export class QuotedSymbolMismatchError extends Error {
  constructor(readonly requested: string, readonly quotedSymbol: string) {
    super(`yahoo ${requested}: quote returned for ${quotedSymbol}`);
  }
}

// Built per request: the abort timer starts the moment the signal is created.
const requestHeaders = { "User-Agent": "Mozilla/5.0 (race-to-1-mil)" };

export const fetchOptions = (): RequestInit => ({
  headers: requestHeaders,
  signal: AbortSignal.timeout(8000),
});

export function sourceKey(a: PriceAsset): string {
  return `${a.priceSource}:${a.sourceId}`;
}

type YahooChartResult = {
  meta?: Record<string, unknown>;
  timestamp?: number[];
  indicators?: { quote?: { close?: (number | null)[] }[] };
  events?: { splits?: Record<string, unknown> };
};

export class InvalidTickerError extends Error {}

function yahooChartPath(ticker: string): string {
  // Tickers contain "=" ("GC=F", "EURUSD=X"), which is legal in a URL path
  // segment — keep it literal while escaping anything else unsafe.
  return encodeURIComponent(ticker).replace(/%3D/g, "=");
}

async function readYahooError(res: Response): Promise<string> {
  if (typeof res.json !== "function") return "";
  const body = await res.json().catch(() => null) as { chart?: { error?: { description?: unknown } } } | null;
  const description = body?.chart?.error?.description;
  return typeof description === "string" && description ? `: ${description}` : "";
}

async function yahooChart(ticker: string, query: string): Promise<YahooChartResult> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooChartPath(ticker)}?${query}`;
  const res = await fetch(url, fetchOptions());
  if (!res.ok) {
    const message = `yahoo ${ticker}: HTTP ${res.status}${await readYahooError(res)}`;
    if ([400, 404, 422].includes(res.status)) throw new InvalidTickerError(message);
    throw new Error(message);
  }
  const data = await res.json() as { chart?: { result?: YahooChartResult[] } };
  return data?.chart?.result?.[0] ?? {};
}

async function yahooChartMeta(ticker: string): Promise<Record<string, unknown>> {
  const result = await yahooChart(ticker, "interval=1d&range=1d&events=split");
  return result.meta ?? {};
}

/** Split history since the race can outlive a 1-day quote window. Used by the daily sync. */
export async function fetchYahooSplitEvents(ticker: string): Promise<YahooSplit[]> {
  const result = await yahooChart(ticker, "interval=1d&range=5y&events=split");
  return splitsFromChart({ chart: { result: [result] } });
}

async function yahooPricePoint(ticker: string): Promise<PriceSuccess> {
  const result = await yahooChart(ticker, "interval=1d&range=1d&events=split");
  const meta = result.meta ?? {};
  const price = meta.regularMarketPrice;
  if (typeof price !== "number") throw new Error(`yahoo ${ticker}: no price in response`);
  const previous = typeof meta.chartPreviousClose === "number"
    ? meta.chartPreviousClose
    : typeof meta.previousClose === "number"
      ? meta.previousClose
      : undefined;
  const quotedSymbol = typeof meta.symbol === "string" && meta.symbol.trim()
    ? meta.symbol.trim().toUpperCase()
    : undefined;
  // BRK.B vs BRK-B is the same listing; anything else is a successor, not this ticker's price.
  if (quotedSymbol && tickerKey(quotedSymbol) !== tickerKey(ticker)) {
    throw new QuotedSymbolMismatchError(ticker, quotedSymbol);
  }
  const splits = splitsFromChart({ chart: { result: [result] } });
  return {
    price,
    ...(previous === undefined ? {} : { previousClose: previous }),
    ...(quotedSymbol ? { quotedSymbol } : {}),
    ...(splits.length > 0 ? { splits } : {}),
    ...(typeof meta.regularMarketTime === "number" ? { marketTime: meta.regularMarketTime } : {}),
    ...(typeof meta.gmtoffset === "number" ? { gmtOffset: meta.gmtoffset } : {}),
  };
}

export type ResolvedTicker = {
  symbol: string;
  price: number;
  currency: string;
  name: string;
  type: string;
  exchange: string;
  /** The symbol Yahoo actually quoted, when it says; a different instrument means a redirect (often to an acquirer). */
  quotedSymbol?: string;
};

export type TickerSearchResult = {
  symbol: string;
  name: string;
  type: string;
  exchange: string;
  alternatives: TickerListing[];
};

export type TickerListing = Omit<TickerSearchResult, "alternatives">;

function mapInstrumentType(instrumentType: unknown): string {
  switch (String(instrumentType ?? "").toUpperCase()) {
    case "CRYPTOCURRENCY":
      return "crypto";
    case "ETF":
      return "etf";
    case "FUTURE":
      return "future";
    case "EQUITY":
      return "equity";
    default:
      return String(instrumentType ?? "asset").toLowerCase();
  }
}

export function groupTickerListings(listings: TickerListing[], query: string): TickerSearchResult[] {
  const exactSymbol = query.trim().toUpperCase();
  const groups = new Map<string, TickerListing[]>();

  for (const listing of listings) {
    const key = issuerKey(listing);
    const group = groups.get(key);
    if (group) group.push(listing);
    else groups.set(key, [listing]);
  }

  return [...groups.values()].map((group) => {
    const preferredIndex = group.findIndex((listing) => listing.symbol === exactSymbol);
    const primaryIndex = preferredIndex >= 0 ? preferredIndex : 0;
    const primary = group[primaryIndex];
    return {
      ...primary,
      alternatives: group.filter((_, index) => index !== primaryIndex),
    };
  });
}

export async function resolveTicker(ticker: string): Promise<ResolvedTicker> {
  const symbol = ticker.trim().toUpperCase();
  const meta = await yahooChartMeta(symbol);
  const price = meta.regularMarketPrice;
  if (typeof price !== "number") throw new Error(`yahoo ${symbol}: no price in response`);
  const currency = meta.currency;
  if (typeof currency !== "string" || !currency) {
    throw new Error(`yahoo ${symbol}: no currency in response`);
  }
  const name = (typeof meta.longName === "string" && meta.longName)
    || (typeof meta.shortName === "string" && meta.shortName)
    || symbol;
  const exchange = (typeof meta.fullExchangeName === "string" && meta.fullExchangeName)
    || (typeof meta.exchangeName === "string" && meta.exchangeName)
    || "";
  const quotedSymbol = typeof meta.symbol === "string" && meta.symbol.trim() ? meta.symbol.trim().toUpperCase() : undefined;
  return { symbol, price, currency, name, type: mapInstrumentType(meta.instrumentType), exchange,
    ...(quotedSymbol ? { quotedSymbol } : {}) };
}

export async function searchTickers(query: string): Promise<TickerSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = new URL("https://query1.finance.yahoo.com/v1/finance/search");
  url.searchParams.set("q", q);
  url.searchParams.set("quotesCount", "8");
  url.searchParams.set("newsCount", "0");
  url.searchParams.set("enableFuzzyQuery", "false");

  const res = await fetch(url, { headers: requestHeaders, signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`Yahoo search: HTTP ${res.status}`);
  const data = await res.json() as { quotes?: Record<string, unknown>[] };
  const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
  const listings = quotes.flatMap((quote: Record<string, unknown>) => {
    const symbol = typeof quote.symbol === "string" ? quote.symbol.trim().toUpperCase() : "";
    if (!symbol) return [];
    const name = (typeof quote.longname === "string" && quote.longname)
      || (typeof quote.shortname === "string" && quote.shortname)
      || symbol;
    const exchange = (typeof quote.exchDisp === "string" && quote.exchDisp)
      || (typeof quote.exchange === "string" && quote.exchange)
      || "";
    return [{
      symbol,
      name,
      type: mapInstrumentType(quote.quoteType),
      exchange,
    }];
  });
  return groupTickerListings(listings, q);
}

/** What one unit of a currency is worth in the race currency: now, and at both ends of a trading day. */
type Rate = { now: number; during: (session: QuoteSession) => { from: number; to: number } };

async function fxRate(from: string, to: string): Promise<Rate> {
  if (from === to) return { now: 1, during: () => ({ from: 1, to: 1 }) };
  // Yahoo FX ticker "EURUSD=X" = how many USD per 1 EUR. Five days reach back past a weekend and a holiday.
  const ticker = `${to}${from}=X`;
  const { meta = {}, timestamp = [], indicators } = await yahooChart(ticker, "interval=1d&range=5d");
  const price = meta.regularMarketPrice;
  if (typeof price !== "number") throw new Error(`yahoo ${ticker}: no price in response`);
  const offset = typeof meta.gmtoffset === "number" ? meta.gmtoffset : 0;
  const closes = timestamp.map((time, index) => ({ day: sessionDay(time, offset), close: indicators?.quote?.[0]?.close?.[index] }));
  return {
    now: 1 / price,
    during: ({ marketTime, gmtOffset }) => {
      if (marketTime === undefined) return { from: 1 / price, to: 1 / price };
      const day = sessionDay(marketTime, gmtOffset);
      const closeOf = (included: (row: { day: string }) => boolean) => closes.findLast((row) => included(row) && row.close)?.close;
      // The newest row is still moving, so a session as new as that ends at the price of now.
      const end = day >= (closes.at(-1)?.day ?? "") ? price : closeOf((row) => row.day <= day) ?? price;
      // Without an earlier close the rate counts as unchanged.
      return { from: 1 / (closeOf((row) => row.day < day) ?? end), to: 1 / end };
    },
  };
}

async function coingeckoQuote(id: string, currency: string): Promise<number> {
  const cur = currency.toLowerCase();
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=${cur}`;
  const res = await fetch(url, fetchOptions());
  if (!res.ok) throw new Error(`coingecko ${id}: HTTP ${res.status}`);
  const data = await res.json() as Record<string, Record<string, number> | undefined>;
  const price = data?.[id]?.[cur];
  if (typeof price !== "number") throw new Error(`coingecko ${id}: no price`);
  return price;
}

export async function getPrice(asset: PriceAsset, raceCurrency: string): Promise<number> {
  return (await getPricePoint(asset, raceCurrency)).price;
}

async function getPricePoint(
  asset: PriceAsset,
  raceCurrency: string,
  rateFrom = (currency: string) => fxRate(currency, raceCurrency),
): Promise<PriceSuccess> {
  if (asset.priceSource === "none") return { price: 1, previousClose: 1 }; // cash: 1 unit = 1 currency unit
  if (asset.priceSource === "coingecko") {
    return { price: await coingeckoQuote(asset.sourceId, raceCurrency) };
  }
  const raw = await yahooPricePoint(asset.sourceId);
  const rate = await rateFrom(asset.quoteCurrency);
  const { from, to } = rate.during(raw);
  return {
    price: raw.price * rate.now,
    // A day's change runs between that day's own rates. On a Monday morning the day is still Friday,
    // so Monday's rate move is part of the price and not of the change. The rate's move on a day the
    // exchange was closed is in no day's change: the quote does not say when the session before was.
    ...(raw.previousClose === undefined ? {} : { previousClose: raw.previousClose * from }),
    ...(to === rate.now ? {} : { sessionClose: raw.price * to }),
    ...(raw.quotedSymbol ? { quotedSymbol: raw.quotedSymbol } : {}),
    ...(raw.splits ? { splits: raw.splits } : {}),
    ...(raw.marketTime === undefined ? {} : { marketTime: raw.marketTime }),
    ...(raw.gmtOffset === undefined ? {} : { gmtOffset: raw.gmtOffset }),
  };
}

/**
 * Quote requests one batch keeps in flight. A full book is about 45 requests, at most
 * once every five minutes however many people watch, which is far less than one request
 * after another for every visitor used to add up to. If Yahoo does answer 429, those
 * assets come back as errors: a snapshot or the standings fall back to the last known
 * price, the standings keep the previous batch when most of it is lost, and nobody
 * asks again for a minute.
 */
const MAX_PARALLEL_REQUESTS = 8;

/** Runs `work` for every item, at most eight at a time. */
export async function eachInParallel<T>(items: Iterable<T>, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items].values();
  await Promise.all(Array.from({ length: MAX_PARALLEL_REQUESTS }, async () => {
    for (const item of queue) await work(item);
  }));
}

export async function getPrices(
  assets: PriceAsset[],
  raceCurrency: string
): Promise<Map<string, PriceResult>> {
  const unique = new Map<string, PriceAsset>();
  for (const asset of assets) if (!unique.has(sourceKey(asset))) unique.set(sourceKey(asset), asset);

  // One request per currency. Whoever needs a rate first asks for it; the rest wait for the same answer.
  const rates = new Map<string, Promise<Rate>>();
  const rateFrom = (currency: string) => {
    const known = rates.get(currency);
    if (known) return known;
    const rate = fxRate(currency, raceCurrency);
    rates.set(currency, rate);
    return rate;
  };

  const results = new Map<string, PriceResult>();
  await eachInParallel(unique, async ([key, asset]) => {
    try {
      results.set(key, await getPricePoint(asset, raceCurrency, rateFrom));
    } catch (e) {
      results.set(key, {
        error: e instanceof Error ? e.message : String(e),
        ...(e instanceof QuotedSymbolMismatchError ? { quotedSymbol: e.quotedSymbol } : {}),
      });
    }
  });
  return new Map([...unique.keys()].map((key) => [key, results.get(key)!]));
}
