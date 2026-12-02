import { asc, eq } from "drizzle-orm";
import { races, snapshots } from "@db/schema";
import { getDb } from "@/lib/db";
import { getPlayersWithPositions, type PlayerWithPositions } from "@/lib/data";
import { getRace } from "@/lib/race";
import { getPrices, sourceKey, type PriceAsset, type PriceResult } from "@/lib/prices";
import { portfolioValue } from "@/lib/valuation";
import { openingRow } from "@/lib/shortTargets";
import {
  CorruptActionLogError,
  buildSnapshotRow,
  historicalAssetIds,
  lastKnownPriceFor,
  mappingHint,
  type ActionLog,
  type SnapshotHistory,
  type SnapshotValuationRow,
} from "@/lib/corporateActions";
import { mergerMappings } from "@/lib/mergerMap";
import {
  applySplitsFromQuotes,
  readActionLog,
  reconcileBeforeSnapshot,
  writeAtActionRevision,
} from "@/lib/applyCorporateActions";

type Executor = Parameters<Parameters<typeof writeAtActionRevision>[1]>[0];

/** The race is a single row. */
const RACE_ID = 1;

/**
 * Null only when the log is corrupt: every corporate-action writer fails closed
 * then, so no action can commit mid-snapshot. Any other read failure aborts the
 * snapshot (it is retried) rather than skipping the revision check.
 */
async function readLogForSnapshot(): Promise<ActionLog | null> {
  try {
    return await readActionLog();
  } catch (error) {
    if (!(error instanceof CorruptActionLogError)) throw error;
    console.error("corporate action log is corrupt; snapshot taken without revision checks", error);
    return null;
  }
}

function revisionOf(log: ActionLog | null): number | null {
  return log?.revision ?? null;
}

function nextRevision(revision: number | null): number | null {
  return revision === null ? null : revision + 1;
}

/** Attempts before giving up when corporate actions keep landing mid-snapshot. */
const MAX_ATTEMPTS = 3;

function priceAssetsOf(playerRows: PlayerWithPositions[]): PriceAsset[] {
  return playerRows.flatMap((player) => player.positions.map((position) => position.asset as PriceAsset));
}

function buildRows(
  playerRows: PlayerWithPositions[],
  prices: Map<string, PriceResult>,
  history: SnapshotHistory[],
  log: ActionLog | null,
) {
  const hasShorts = playerRows.some(player => player.positions.some(position => position.side === "short"));
  return playerRows.map((player) => {
    const opening = history.find((snapshot) => snapshot.playerId === player.id);
    const rows: SnapshotValuationRow[] = player.positions.map((position) => {
      const key = String(position.id);
      const quantity = position.quantity ?? 0;
      const row = buildSnapshotRow({
        positionId: position.id,
        assetId: position.assetId,
        symbol: position.asset.symbol,
        quantity,
        allocation: position.allocation,
        isMvp: position.isMvp,
        side: position.side,
        startPrice: position.startPrice ?? 0,
        priceSource: position.asset.priceSource,
        type: position.asset.type,
        live: prices.get(sourceKey(position.asset as PriceAsset)),
        lastSnapshotPrice: lastKnownPriceFor(history, {
          playerId: player.id,
          positionId: position.id,
          side: position.side,
          assetIds: historicalAssetIds(position.assetId, log?.lineageByPosition[key]),
          quantity,
          effectiveAt: log?.effectiveAtByPosition[key],
        }),
        corporateActionSignal: mappingHint(position.asset.symbol, mergerMappings) !== null,
      });
      if (!hasShorts) return row;
      const lineage = log?.lineageByPosition[key];
      const first = openingRow(opening?.breakdown, position, lineage);
      const draftedAssetId = lineage?.[0] ?? first?.draftedAssetId ?? first?.assetId;
      const draftedSymbol = position.side === "short" && (first?.draftedSymbol ?? first?.symbol);
      return { ...row,
        ...(draftedAssetId !== undefined && draftedAssetId !== row.assetId ? { draftedAssetId } : {}),
        ...(draftedSymbol && draftedSymbol !== row.symbol ? { draftedSymbol } : {}),
      };
    });
    return {
      playerId: player.id,
      rows,
      stale: rows.some((row) => row.pricingStatus === "unpriced"),
      totalValue: portfolioValue(rows),
    };
  });
}

/**
 * Applies splits carried by a quote batch. If that fails while the batch does
 * report a split, the snapshot is abandoned (the cron retries it): those
 * quotes may be post-split while the share counts are not, and a snapshot is
 * what the race is scored on.
 */
async function reconcileQuotedSplits(prices: Map<string, PriceResult>): Promise<boolean> {
  try {
    return await applySplitsFromQuotes(prices);
  } catch (error) {
    const reportsSplit = [...prices.values()].some((quote) => "splits" in quote && (quote.splits?.length ?? 0) > 0);
    if (reportsSplit) {
      throw new Error("A quoted split could not be applied; the snapshot will be retried", { cause: error });
    }
    console.error("split apply failed", error);
    return false;
  }
}

export async function runSnapshot(
  { fetchPrices = getPrices, now = new Date(), finish = false }: {
    fetchPrices?: typeof getPrices;
    now?: Date;
    /** Write the final snapshot and mark the race finished in one transaction. */
    finish?: boolean;
  } = {}
) {
  const race = await getRace();
  if (race.status !== "running") return { skipped: `race status is ${race.status}` };

  try {
    await reconcileBeforeSnapshot();
  } catch (error) {
    console.error("corporate action sync failed", error);
  }

  const before = await readLogForSnapshot();
  let prices = await fetchPrices(priceAssetsOf(await getPlayersWithPositions()), race.currency);
  // Quotes are only trusted against the revision they were fetched at (plus the split they triggered).
  let pricedAt = revisionOf(before);
  if (await reconcileQuotedSplits(prices)) pricedAt = nextRevision(pricedAt);

  const history: SnapshotHistory[] = (await getDb()
    .select({ playerId: snapshots.playerId, capturedAt: snapshots.capturedAt, breakdown: snapshots.breakdown })
    .from(snapshots)
    .orderBy(asc(snapshots.date)))
    .map((row) => ({ ...row, breakdown: (row.breakdown ?? []) as SnapshotHistory["breakdown"] }));
  const day = new Date(now.toISOString().slice(0, 10));
  const giveUp = () => new Error("Corporate actions kept changing while the snapshot was taken; it will be retried");

  for (let attempt = 1; ; attempt++) {
    // Always reload holdings: another request may have applied a split or deal
    // while the quotes were in flight, and its quantities must meet matching prices.
    const log = await readLogForSnapshot();
    const playerRows = await getPlayersWithPositions();
    if (revisionOf(log) !== pricedAt) {
      prices = await fetchPrices(priceAssetsOf(playerRows), race.currency);
      pricedAt = revisionOf(log);
      // This batch may be the first to report a split. Apply it and value the
      // post-split book, or its new price would meet the old share count.
      if (await reconcileQuotedSplits(prices)) {
        pricedAt = nextRevision(pricedAt);
        if (attempt >= MAX_ATTEMPTS) throw giveUp();
        continue;
      }
    } else {
      const missing = priceAssetsOf(playerRows).filter((asset) => !prices.has(sourceKey(asset)));
      if (missing.length > 0) {
        const extra = await fetchPrices(missing, race.currency);
        prices = new Map([...prices, ...extra]);
        if (await reconcileQuotedSplits(extra)) {
          pricedAt = nextRevision(pricedAt);
          if (attempt >= MAX_ATTEMPTS) throw giveUp();
          continue;
        }
      }
    }
    const built = buildRows(playerRows, prices, history, log);
    const write = async (db: Executor): Promise<boolean> => {
      // Lock the race row: once a race is finished its final snapshot is never rewritten,
      // and finishing writes the last snapshot and the status change together.
      const [current] = await db.select({ status: races.status }).from(races)
        .where(eq(races.id, RACE_ID)).limit(1).for("update");
      if (current?.status !== "running") return false;
      for (const { playerId, rows, stale, totalValue } of built) {
        await db.insert(snapshots).values({
          playerId,
          date: day,
          capturedAt: now,
          totalValue,
          breakdown: rows,
          stale,
        }).onConflictDoUpdate({
          target: [snapshots.playerId, snapshots.date],
          set: { capturedAt: now, totalValue, breakdown: rows, stale },
        });
      }
      if (finish) {
        await db.update(races).set({ status: "finished", finishedAt: now }).where(eq(races.id, RACE_ID));
      }
      return true;
    };
    let raceRunning = true;
    const guarded = async (db: Executor) => {
      raceRunning = await write(db);
    };
    // With a corrupt log no action can commit (writers fail closed), so there is nothing to race.
    const written = log
      ? await writeAtActionRevision(log.revision, guarded)
      : (await getDb().transaction(guarded), true);
    if (!raceRunning) return { skipped: "race is no longer running" };
    if (written) {
      return { recorded: built.length, stale: built.some((player) => player.stale), finished: finish };
    }
    if (attempt >= MAX_ATTEMPTS) throw giveUp();
  }
}
