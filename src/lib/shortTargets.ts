import { findBreakdownRow, historicalAssetIds } from "@/lib/corporateActions";

type BookPosition = { id: number; playerId: number; assetId: number; side?: string; pickIndex: number | null };

type OpeningRow = { assetId: number; positionId?: number; side?: string; symbol?: string; draftedSymbol?: string; draftedAssetId?: number };

export function openingRow(breakdown: unknown, position: BookPosition, lineage?: number[]): OpeningRow | undefined {
  if (!Array.isArray(breakdown)) return undefined;
  return findBreakdownRow<OpeningRow>(
    breakdown, historicalAssetIds(position.assetId, lineage), position.id, position.side,
  );
}

export function openingSymbol(breakdown: unknown, position: BookPosition, lineage?: number[]): string | undefined {
  const row = openingRow(breakdown, position, lineage);
  return row?.draftedSymbol ?? row?.symbol;
}

export function shortTargets(book: BookPosition[], lineage?: Record<string, number[]>, openings?: ReadonlyMap<number, unknown>) {
  const shorts = book.filter(position => position.side === "short");
  if (!shorts.length) return [];
  const hasRecordedMoves = lineage && Object.keys(lineage).length > 0;
  const draftedAsset = (position: BookPosition) => {
    const row = openingRow(openings?.get(position.playerId), position, lineage?.[position.id]);
    return lineage?.[position.id]?.[0] ?? row?.draftedAssetId ?? row?.assetId ?? (hasRecordedMoves ? position.assetId : undefined);
  };
  const longs = book.filter(position => position.side !== "short" && position.pickIndex !== null)
    .map(position => ({ position, original: draftedAsset(position) }));
  return shorts.map(short => {
    const original = draftedAsset(short);
    const rivals = longs.filter(({ position }) => position.playerId !== short.playerId);
    const matches = rivals.filter(candidate => original === undefined
      ? candidate.position.assetId === short.assetId
      : (candidate.original ?? candidate.position.assetId) === original);
    return { short, target: matches.length === 1 ? matches[0].position : null };
  });
}
