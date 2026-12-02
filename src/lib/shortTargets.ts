import { findBreakdownRow, historicalAssetIds } from "@/lib/corporateActions";

type BookPosition = { id: number; playerId: number; assetId: number; side?: string; pickIndex: number | null };

export function openingSymbol(breakdown: unknown, position: BookPosition, lineage?: number[]): string | undefined {
  if (!Array.isArray(breakdown)) return undefined;
  const row = findBreakdownRow<{ assetId: number; positionId?: number; side?: string; symbol?: string; draftedSymbol?: string }>(
    breakdown, historicalAssetIds(position.assetId, lineage), position.id, position.side,
  );
  return row?.draftedSymbol ?? row?.symbol;
}

export function shortTargets(book: BookPosition[], lineage: Record<string, number[]> = {}) {
  const draftedAsset = (position: BookPosition) => lineage[position.id]?.[0] ?? position.assetId;
  const owners = new Map(book.filter((position) => position.side !== "short" && position.pickIndex !== null)
    .map((position) => [draftedAsset(position), position]));
  return book.filter((position) => position.side === "short").map((short) => ({
    short, target: owners.get(draftedAsset(short)),
  }));
}
