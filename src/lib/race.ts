import { eq } from "drizzle-orm";
import { races } from "@db/schema";
import { getDb, type AppDb } from "@/lib/db";

export async function getRace() {
  const db = getDb();
  const read = () => db.select().from(races).where(eq(races.id, 1)).limit(1);
  const [existing] = await read();
  if (existing) return existing;
  await db.insert(races).values({ id: 1 }).onConflictDoNothing();
  const [race] = await read();
  if (!race) throw new Error("Race could not be initialized");
  return race;
}

export async function assertPhase(...phases: string[]) {
  const race = await getRace();
  if (!phases.includes(race.status)) {
    const err = new Error(
      `Not allowed in phase "${race.status}" (requires ${phases.join(" or ")})`
    );
    (err as Error & { status?: number }).status = 409;
    throw err;
  }
  return race;
}

export async function lockRegistration(tx: Parameters<Parameters<AppDb["transaction"]>[0]>[0]) {
  await tx.insert(races).values({ id: 1 }).onConflictDoNothing();
  const [race] = await tx.select().from(races).where(eq(races.id, 1)).for("update");
  if (race?.status !== "registration") throw Object.assign(new Error("Registration is closed"), { status: 409 });
  return race;
}
