import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getPrices, sourceKey, type PriceAsset } from "@/lib/prices";

const stock = (sourceId: string, quoteCurrency = "EUR"): PriceAsset =>
  ({ priceSource: "yahoo", sourceId, quoteCurrency, type: "equity" });

let inFlight = 0;
let peak = 0;
let requested: string[] = [];
let answer: (ticker: string) => { status?: number; meta?: Record<string, unknown>; timestamp?: number[]; indicators?: object };

beforeEach(() => {
  inFlight = peak = 0;
  requested = [];
  answer = () => ({ meta: { regularMarketPrice: 10 } });
  vi.stubGlobal("fetch", async (url: string) => {
    const ticker = decodeURIComponent(new URL(url).pathname.split("/").at(-1)!);
    requested.push(ticker);
    peak = Math.max(peak, ++inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight--;
    const { status = 200, ...result } = answer(ticker);
    return { ok: status === 200, status, json: async () => ({ chart: { result: [result] } }) };
  });
});
afterEach(() => vi.unstubAllGlobals());

it("runs at most eight requests at a time, exchange rates included, and asks for each thing once", async () => {
  const assets = Array.from({ length: 30 }, (_, index) => stock(`S${index}`, ["EUR", "USD", "GBP"][index % 3]));
  const prices = await getPrices([...assets, ...assets], "EUR");
  expect(peak).toBe(8);
  expect(requested).toHaveLength(32);
  expect(requested.filter((ticker) => ticker.endsWith("=X")).sort()).toEqual(["EURGBP=X", "EURUSD=X"]);
  expect([...prices.keys()]).toEqual(assets.map(sourceKey));
});

it("fails only the assets that need a missing exchange rate, and keeps each asset's own error", async () => {
  answer = (ticker) => ticker === "EURUSD=X" ? { status: 500 }
    : ticker === "GONE" ? { status: 404 }
    : ticker === "TARGET" ? { meta: { regularMarketPrice: 5, symbol: "BUYER" } }
    : { meta: { regularMarketPrice: ticker === "EURGBP=X" ? 0.8 : 10 } };
  const prices = await getPrices(
    [stock("LOCAL"), stock("US1", "USD"), stock("GONE", "USD"), stock("UK", "GBP"), stock("US2", "USD"), stock("TARGET", "USD")], "EUR");
  expect(Object.fromEntries(prices)).toEqual({
    "yahoo:LOCAL": { price: 10 },
    "yahoo:US1": { error: "yahoo EURUSD=X: HTTP 500" },
    "yahoo:US2": { error: "yahoo EURUSD=X: HTTP 500" },
    "yahoo:GONE": { error: "yahoo GONE: HTTP 404" },
    "yahoo:UK": { price: 12.5 },
    "yahoo:TARGET": { error: "yahoo TARGET: quote returned for BUYER", quotedSymbol: "BUYER" },
  });
  expect(requested.filter((ticker) => ticker === "EURUSD=X")).toHaveLength(1);
});

it("counts only the exchange rate's move during the holding's own session", async () => {
  const sec = (iso: string) => Date.parse(iso) / 1000;
  const NEW_YORK = -5 * 3600;
  let marketTime: number | undefined = sec("2027-01-11T20:00:00Z");
  let closes: (number | null)[] = [1.25, 1.6, 2];
  answer = (ticker) => ticker === "EURUSD=X"
    // Thursday, Friday, and Monday so far.
    ? { meta: { regularMarketPrice: 2, gmtoffset: 0 }, timestamp: ["07", "08", "11"].map((day) => sec(`2027-01-${day}T00:00:00Z`)), indicators: { quote: [{ close: closes }] } }
    : { meta: { regularMarketPrice: 100, chartPreviousClose: 80, gmtoffset: NEW_YORK, ...(marketTime ? { regularMarketTime: marketTime } : {}) } };
  const point = async () => (await getPrices([stock("US", "USD")], "EUR")).get("yahoo:US");
  // Monday's session starts at Friday's rate and is still running.
  expect(await point()).toMatchObject({ price: 50, previousClose: 50 });
  expect(await point()).not.toHaveProperty("sessionClose");
  // Friday's went from 80 at 1.25 to 100 at 1.6, whatever the rate has done on Monday.
  marketTime = sec("2027-01-08T20:00:00Z");
  expect(await point()).toMatchObject({ price: 50, previousClose: 64, sessionClose: 62.5 });
  // A missing close falls back to the day before it; no earlier day or no trade time leaves the rate unchanged.
  closes = [1.25, null, 2];
  marketTime = sec("2027-01-11T20:00:00Z");
  expect(await point()).toMatchObject({ previousClose: 64 });
  marketTime = sec("2027-01-07T20:00:00Z");
  expect(await point()).toMatchObject({ previousClose: 64, sessionClose: 80 });
  marketTime = undefined;
  expect(await point()).toMatchObject({ previousClose: 40 });
  expect(await point()).not.toHaveProperty("sessionClose");
  // Today has no close yet, and crypto trades on days the rate does not: both end at the rate of now.
  closes = [1.25, 1.6, null];
  marketTime = sec("2027-01-11T20:00:00Z");
  expect(await point()).toMatchObject({ previousClose: 50 });
  marketTime = sec("2027-01-16T20:00:00Z");
  closes = [1.25, 1.6, 2];
  expect(await point()).toMatchObject({ previousClose: 40 });
});
