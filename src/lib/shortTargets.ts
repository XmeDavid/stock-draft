type BookPosition = { id: number; playerId: number; assetId: number; side?: string; pickIndex: number | null };

export function shortTargets(book: BookPosition[], lineage: Record<string, number[]> = {}) {
  const draftedAsset = (position: BookPosition) => lineage[position.id]?.[0] ?? position.assetId;
  const owners = new Map(book.filter((position) => position.side !== "short" && position.pickIndex !== null)
    .map((position) => [draftedAsset(position), position]));
  return book.filter((position) => position.side === "short").map((short) => ({
    short, target: owners.get(draftedAsset(short)),
  }));
}
