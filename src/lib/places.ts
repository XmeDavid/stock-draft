/** Scores closer than this are level, as in the leaderboard's gaps and `daysLed`. */
const LEVEL = 0.005;

/**
 * Places, best first. Level rows share one and the places they fill are skipped (1, 1, 3),
 * so a tie is never given an order. `value` is the score: higher is better.
 */
export function placesFor<T>(rows: T[], value: (row: T) => number, level = LEVEL): { place: number; rows: T[] }[] {
  const places: { place: number; rows: T[] }[] = [];
  [...rows].sort((a, b) => value(b) - value(a)).forEach((row, index) => {
    const last = places.at(-1);
    if (last && value(last.rows[0]) - value(row) < level) last.rows.push(row);
    else places.push({ place: index + 1, rows: [row] });
  });
  return places;
}

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** "Ana", "Ana and Bo", "Ana, Bo and Cy". */
export const joinNames = (names: string[]) => list.format(names);
