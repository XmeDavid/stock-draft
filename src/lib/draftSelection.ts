import { eq } from "drizzle-orm";
import { assets, positions, races } from "@db/schema";
import { getDb } from "@/lib/db";

export type DraftSelection = { playerId: number; symbol: string };

function reject(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

export async function lockSelection(kind: "MVP" | "short", input: DraftSelection) {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol) reject("Choose a drafted ticker", 400);

  return getDb().transaction(async (tx) => {
    const [race] = await tx.select().from(races).where(eq(races.id, 1)).for("update");
    if (race?.status !== "drafted") reject(`${kind} selection is closed`, 409);
    if (!race.draftOrder.includes(input.playerId)) reject("Player is not in the draft", 400);

    const book = await tx.select({ position: positions, symbol: assets.symbol }).from(positions)
      .innerJoin(assets, eq(positions.assetId, assets.id));
    const existing = book.find(({ position }) => position.playerId === input.playerId &&
      (kind === "short" ? position.side === "short" : position.isMvp));
    // Without naming it: the choice is secret, and it need not be its owner who asks.
    if (existing) reject(`Your ${kind} is already locked`, 409);

    const target = book.find((row) => row.symbol === symbol && row.position.side === "long" &&
      row.position.pickIndex !== null && (kind === "short"
        ? row.position.playerId !== input.playerId : row.position.playerId === input.playerId));
    if (!target) reject(kind === "short" ? "Choose another player's drafted pick" : "Choose one of your drafted picks", 400);

    if (kind === "short") {
      await tx.insert(positions).values({ playerId: input.playerId, assetId: target.position.assetId,
        side: "short", pickIndex: null, isMvp: false, allocation: race.perPickAmount });
    } else {
      await tx.update(positions).set({ isMvp: true }).where(eq(positions.id, target.position.id));
    }
    return { symbol };
  });
}
