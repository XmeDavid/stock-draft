import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getPrices, sourceKey, type PriceAsset } from "@/lib/prices";

const stock = (sourceId: string, quoteCurrency = "EUR"): PriceAsset =>
  ({ priceSource: "yahoo", sourceId, quoteCurrency, type: "equity" });

let inFlight = 0;
let peak = 0;
let requested: string[] = [];
let answer: (ticker: string) => { status?: number; meta?: Record<string, unknown> };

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
    const { status = 200, meta } = answer(ticker);
    return { ok: status === 200, status, json: async () => ({ chart: { result: [{ meta }] } }) };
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
