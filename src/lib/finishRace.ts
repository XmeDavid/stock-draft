import { getRace } from "@/lib/race";
import { runSnapshot } from "@/lib/snapshot";

export async function finishRace(
  { snapshot = runSnapshot, now = new Date() }: { snapshot?: typeof runSnapshot; now?: Date } = {}
) {
  const race = await getRace();
  if (race.status !== "running") return { skipped: `race status is ${race.status}` };
  if (!race.endAt || now < race.endAt) return { skipped: "race has not reached its end date" };

  // The final snapshot and the status change commit together, and a slower
  // concurrent finisher finds the race finished and writes nothing.
  const result = await snapshot({ now, finish: true });
  return "finished" in result && result.finished ? { finished: true } : { skipped: "race was already finished" };
}
