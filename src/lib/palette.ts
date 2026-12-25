/**
 * Colours for players and for the holdings inside one player's chart.
 *
 * Chosen by search, not by eye. Every colour has at least 3:1 contrast on white and on
 * the dark surfaces, and none sits in the green or red used for gains and losses. For any
 * two of them the OKLab distance (x100) is at least 11 in full colour vision and 6 under
 * simulated protanopia and deuteranopia; neighbours in the list, and any two of the first
 * four, reach 15 and 8. `tests/palette.test.ts` checks this. The order matters: the
 * earliest colours are the easiest to tell apart, so do not sort the list.
 */
export const PALETTE = [
  "#9d8d26", "#e44fdd", "#2a7195", "#1795fa", "#9b5763", "#9a43ce",
  "#3d9e98", "#3f55f7", "#857db9", "#796823", "#c37d71", "#c22990",
] as const;

/** A second and third way to draw the same colour, for charts with more lines than colours. */
const DASHES = [undefined, "7 4", "2 4"] as const;

export type SeriesStyle = { color: string; dash?: string };

/** The first colour nobody has. Past the end of the palette, the least used one. */
export function nextPlayerColor(taken: string[]): string {
  const uses = (color: string) => taken.filter((item) => item.toLowerCase() === color).length;
  return PALETTE.reduce((best, color) => uses(color) < uses(best) ? color : best, PALETTE[0] as string);
}

function oklab(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/**
 * Styles for one player's holdings, by draft position, next to a "Total" line in the
 * player's own colour. The palette colour nearest to it is left out, so eleven holdings
 * plus the total never repeat; after that the same colours come back dashed. A style
 * depends only on the holding's index, never on what is highlighted or hidden.
 */
export function holdingStyles(count: number, playerColor: string): SeriesStyle[] {
  const valid = /^#[0-9a-f]{6}$/i.test(playerColor);
  const nearest = valid
    ? PALETTE.reduce((best, color) => distance(color, playerColor) < distance(best, playerColor) ? color : best)
    : PALETTE[PALETTE.length - 1];
  const colors = PALETTE.filter((color) => color !== nearest);
  return Array.from({ length: count }, (_, index) => ({
    color: colors[index % colors.length],
    dash: DASHES[Math.floor(index / colors.length) % DASHES.length],
  }));
}

/** Dash per player id, so two players who were stored with the same colour stay apart. */
export function playerDashes(players: { id: number; color: string }[]): Map<number, string | undefined> {
  const seen = new Map<string, number>();
  return new Map([...players].sort((a, b) => a.id - b.id).map((player) => {
    const color = player.color.toLowerCase();
    const repeat = seen.get(color) ?? 0;
    seen.set(color, repeat + 1);
    return [player.id, DASHES[repeat % DASHES.length]];
  }));
}

/** Legend swatch: filled for a solid line, hollow for a dashed one. The ring keeps old pale colours visible on white. */
export function swatchStyle({ color, dash }: SeriesStyle) {
  return dash ? { boxShadow: `inset 0 0 0 2px ${color}` } : { background: color };
}
