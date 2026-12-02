import { beforeEach, describe, expect, it, vi } from "vitest";
import { CorruptActionLogError, emptyActionLog, type ActionLog } from "@/lib/corporateActions";
import type { PriceResult } from "@/lib/prices";

const mocks = vi.hoisted(() => ({
  quantities: [] as number[],
  revisions: [] as number[],
  writeResults: [] as boolean[],
  history: [] as unknown[],
  inserted: [] as { playerId: number; breakdown: Record<string, unknown>[]; stale: boolean; totalValue: number }[],
  onConflict: vi.fn(),
  applySplitsFromQuotes: vi.fn(async () => false),
  writeAtActionRevision: vi.fn(),
  readLogErrors: [] as (Error | undefined)[],
  raceStatus: "running",
  short: false,
}));

vi.mock("@/lib/race", () => ({ getRace: async () => ({ status: "running", currency: "USD" }) }));
vi.mock("@/lib/mergerMap", () => ({ mergerMappings: [] }));
vi.mock("@/lib/data", () => ({
  getPlayersWithPositions: async () => {
    const quantity = mocks.quantities.length > 1 ? mocks.quantities.shift()! : mocks.quantities[0];
    return [{
      id: 10,
      name: "Ada",
      positions: [{
        id: 1,
        playerId: 10,
        assetId: 5,
        allocation: 1000,
        quantity,
        startPrice: 1000 / quantity,
        pickIndex: mocks.short ? null : 0,
        side: mocks.short ? "short" : "long",
        isMvp: false,
        asset: { id: 5, symbol: "ACME", name: "Acme", type: "equity", priceSource: "yahoo", sourceId: "ACME", quoteCurrency: "USD" },
      }],
    }];
  },
}));
vi.mock("@/lib/applyCorporateActions", () => ({
  reconcileBeforeSnapshot: async () => undefined,
  readActionLogOrReport: async (): Promise<ActionLog> => ({ ...emptyActionLog(), revision: 0 }),
  readActionLog: async (): Promise<ActionLog> => {
    const error = mocks.readLogErrors.shift();
    if (error) throw error;
    return {
    ...emptyActionLog(),
    revision: mocks.revisions.length > 1 ? mocks.revisions.shift()! : mocks.revisions[0],
    };
  },
  applySplitsFromQuotes: mocks.applySplitsFromQuotes,
  writeAtActionRevision: mocks.writeAtActionRevision,
}));

const insertDb = {
  select: () => ({ from: () => ({ where: () => ({ limit: () => ({ for: async () => [{ status: mocks.raceStatus }] }) }) }) }),
  update: () => ({
    set: (value: { status: string }) => ({
      where: async () => {
        mocks.raceStatus = value.status;
      },
    }),
  }),
  insert: () => ({
    values: (value: (typeof mocks.inserted)[number]) => ({
      onConflictDoUpdate: async (update: unknown) => {
        mocks.onConflict(update);
        mocks.inserted.push(value);
      },
    }),
  }),
};
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    ...insertDb,
    transaction: async (run: (db: typeof insertDb) => Promise<void>) => run(insertDb),
    select: () => ({ from: () => ({ orderBy: async () => mocks.history }) }),
  }),
}));

const { runSnapshot } = await import("@/lib/snapshot");

function prices(price: number | { error: string }) {
  return vi.fn(async (): Promise<Map<string, PriceResult>> =>
    new Map([["yahoo:ACME", typeof price === "number" ? { price } : price]])
  );
}

beforeEach(() => {
  mocks.inserted.length = 0;
  mocks.onConflict.mockClear();
  mocks.history.length = 0;
  mocks.applySplitsFromQuotes.mockClear();
  mocks.writeAtActionRevision.mockReset();
  mocks.writeAtActionRevision.mockImplementation(async (_revision: number, write: (db: typeof insertDb) => Promise<void>) => {
    if (mocks.writeResults.shift() === false) return false;
    await write(insertDb);
    return true;
  });
  mocks.writeResults = [];
  mocks.readLogErrors = [];
  mocks.raceStatus = "running";
  mocks.short = false;
});

it("serializes the same-day long-only snapshot replacement byte-for-byte like master", async () => {
  mocks.quantities = [10]; mocks.revisions = [0];
  const now = new Date("2026-12-02T18:00:00Z");
  mocks.history.push({ playerId: 10, capturedAt: now, breakdown: [{ assetId: 5, price: 100, quantity: 10 }] });
  await runSnapshot({ fetchPrices: prices(125), now });
  expect(JSON.stringify(mocks.onConflict.mock.calls[0][0].set.breakdown)).toBe(
    '[{"positionId":1,"assetId":5,"symbol":"ACME","quantity":10,"price":125,"value":1250,"allocation":1000,"isMvp":false,"pricingStatus":"live","possibleCorporateAction":false,"priceBasis":"live"}]',
  );
});

it("writes the capped overlay, not the underlying asset value, on the final snapshot", async () => {
  mocks.short = true;
  mocks.quantities = [10]; mocks.revisions = [0];
  await runSnapshot({ fetchPrices: prices(250), finish: true });
  expect(mocks.raceStatus).toBe("finished");
  expect(mocks.inserted[0]).toMatchObject({ totalValue: -1000, breakdown: [{ side: "short", price: 250, value: -1000 }] });
});

it("preserves the drafted short ticker when the opening day's snapshot is replaced", async () => {
  mocks.short = true;
  mocks.quantities = [10]; mocks.revisions = [0];
  const now = new Date("2027-02-01T18:00:00Z");
  mocks.history.push({ playerId: 10, capturedAt: now,
    breakdown: [{ positionId: 1, assetId: 5, side: "short", price: 100, quantity: 10, symbol: "OLD" }] });
  await runSnapshot({ fetchPrices: prices(100), now });
  expect(mocks.inserted[0].breakdown[0]).toMatchObject({ symbol: "ACME", draftedSymbol: "OLD" });
});

describe("fix 5: snapshots never mix old quantities with new prices", () => {
  it("reloads holdings after another request applied a split during the quote fetch", async () => {
    // Loaded at 10 shares; a concurrent standings request then split ACME 2-for-1 (revision 0 → 1).
    mocks.quantities = [10, 20];
    mocks.revisions = [0, 1];
    const fetchPrices = prices(50);

    await runSnapshot({ fetchPrices, now: new Date("2026-08-01T18:00:00Z") });

    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].breakdown[0]).toMatchObject({ positionId: 1, quantity: 20, price: 50, value: 1000 });
    expect(mocks.inserted[0].totalValue).toBe(1000);
    // Quotes are refetched because they were taken at an older revision.
    expect(fetchPrices).toHaveBeenCalledTimes(2);
  });

  it("applies a split first reported by the refetched quotes before valuing", async () => {
    // An unrelated action moved the revision (0 → 1), so quotes are refetched. That
    // batch is the first to carry a 2-for-1 split, which takes the book to revision 2.
    mocks.quantities = [10, 10, 20];
    mocks.revisions = [0, 1, 2];
    mocks.applySplitsFromQuotes.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const fetchPrices = prices(50);

    await runSnapshot({ fetchPrices, now: new Date("2026-08-01T18:00:00Z") });

    expect(mocks.applySplitsFromQuotes).toHaveBeenCalledTimes(2);
    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].breakdown[0]).toMatchObject({ quantity: 20, price: 50, value: 1000 });
    expect(mocks.writeAtActionRevision.mock.calls.map(([revision]) => revision)).toEqual([2]);
  });

  it("writes nothing when a quoted split cannot be applied", async () => {
    // The quote is post-split but the split transaction failed, so the book still holds 10 shares.
    mocks.quantities = [10];
    mocks.revisions = [0];
    mocks.applySplitsFromQuotes.mockRejectedValueOnce(new Error("deadlock detected"));
    const fetchPrices = vi.fn(async (): Promise<Map<string, PriceResult>> =>
      new Map([["yahoo:ACME", { price: 50, splits: [{ id: "s1", date: 1785000000, numerator: 2, denominator: 1 }] }]])
    );

    await expect(runSnapshot({ fetchPrices, now: new Date("2026-08-01T18:00:00Z") }))
      .rejects.toThrow("A quoted split could not be applied");
    expect(mocks.inserted).toHaveLength(0);
  });

  it("still writes when split reconciliation fails but no quote reports a split", async () => {
    mocks.quantities = [10];
    mocks.revisions = [0];
    mocks.applySplitsFromQuotes.mockRejectedValueOnce(new Error("deadlock detected"));

    await runSnapshot({ fetchPrices: prices(100), now: new Date("2026-08-01T18:00:00Z") });

    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].totalValue).toBe(1000);
  });

  it("retries when an action commits between valuing and writing", async () => {
    mocks.quantities = [10];
    mocks.revisions = [0, 0, 1];
    mocks.writeResults = [false, true];

    await runSnapshot({ fetchPrices: prices(100), now: new Date("2026-08-01T18:00:00Z") });

    expect(mocks.writeAtActionRevision).toHaveBeenCalledTimes(2);
    expect(mocks.writeAtActionRevision.mock.calls.map(([revision]) => revision)).toEqual([0, 1]);
    expect(mocks.inserted).toHaveLength(1);
  });
});

describe("fix 1 in snapshots: fallback scaled per position", () => {
  it("restates the last snapshot price after a conversion halved the share count", async () => {
    mocks.quantities = [5];
    mocks.revisions = [0];
    mocks.history.push({
      playerId: 10,
      capturedAt: new Date("2026-07-31T18:00:00Z"),
      breakdown: [{ positionId: 1, assetId: 5, quantity: 10, price: 120 }],
    });

    await runSnapshot({ fetchPrices: prices({ error: "yahoo ACME: HTTP 429" }), now: new Date("2026-08-01T18:00:00Z") });

    expect(mocks.inserted[0].breakdown[0]).toMatchObject({
      quantity: 5,
      price: 240,
      value: 1200,
      pricingStatus: "unpriced",
      priceBasis: "last-snapshot",
      // A 429 is an outage, not a corporate action (fix 13).
      possibleCorporateAction: false,
    });
    expect(mocks.inserted[0].stale).toBe(true);
  });
});

describe("snapshot revision checks and the final snapshot", () => {
  const now = new Date("2026-08-01T18:00:00Z");

  it("aborts instead of skipping the revision check when a log read fails", async () => {
    mocks.quantities = [10];
    mocks.revisions = [0];
    mocks.readLogErrors = [undefined, new Error("connection reset")];

    await expect(runSnapshot({ fetchPrices: prices(100), now })).rejects.toThrow("connection reset");
    expect(mocks.inserted).toHaveLength(0);
  });

  it("still snapshots when the log is corrupt, since no action can commit", async () => {
    mocks.quantities = [10];
    mocks.revisions = [0];
    mocks.readLogErrors = [new CorruptActionLogError("bad"), new CorruptActionLogError("bad")];

    await runSnapshot({ fetchPrices: prices(100), now });

    expect(mocks.writeAtActionRevision).not.toHaveBeenCalled();
    expect(mocks.inserted).toHaveLength(1);
  });

  it("applies a split reported by a quote fetched for a missing listing", async () => {
    mocks.quantities = [10, 10, 20];
    mocks.revisions = [0, 0, 1];
    mocks.applySplitsFromQuotes.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const fetchPrices = vi.fn()
      .mockResolvedValueOnce(new Map())
      .mockResolvedValue(new Map([["yahoo:ACME", { price: 50, splits: [{ id: "s1", date: 1785000000, numerator: 2, denominator: 1 }] }]]));

    await runSnapshot({ fetchPrices, now });

    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].breakdown[0]).toMatchObject({ quantity: 20, price: 50, value: 1000 });
    expect(mocks.writeAtActionRevision.mock.calls.map(([revision]) => revision)).toEqual([1]);
  });

  it("finishes the race with its final snapshot, and a later finisher writes nothing", async () => {
    mocks.quantities = [10];
    mocks.revisions = [0];

    expect(await runSnapshot({ fetchPrices: prices(100), now, finish: true })).toMatchObject({ finished: true });
    expect(mocks.raceStatus).toBe("finished");
    expect(mocks.inserted).toHaveLength(1);

    // A slower request that started while the race was running must not rewrite the final score.
    expect(await runSnapshot({ fetchPrices: prices(90), now, finish: true })).toEqual({ skipped: "race is no longer running" });
    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0].totalValue).toBe(1000);
  });
});
