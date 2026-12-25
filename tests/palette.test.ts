import { describe, expect, it } from "vitest";
import { PALETTE, holdingStyles, nextPlayerColor, playerDashes } from "@/lib/palette";

type Rgb = [number, number, number];
const linear = (hex: string): Rgb => [1, 3, 5].map((at) => {
  const c = parseInt(hex.slice(at, at + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}) as Rgb;
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(linear(a)), luminance(linear(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// Machado, Oliveira and Fernandes (2009), full severity.
const VISION = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
function oklab(hex: string, vision: keyof typeof VISION) {
  const rgb = linear(hex);
  const [r, g, b] = VISION[vision].map((row) => Math.max(0, Math.min(1, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const apart = (a: string, b: string, vision: keyof typeof VISION) => {
  const [x, y] = [oklab(a, vision), oklab(b, vision)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
const pairs = PALETTE.flatMap((a, i) => PALETTE.slice(i + 1).map((b, k) => ({ a, b, i, j: i + 1 + k })));

const OLD = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6", "#bcf60c", "#fabebe", "#008080"];

describe("palette", () => {
  // Page and tooltip backgrounds: neutral near-black, gray-950 and gray-900.
  it.each(["#ffffff", "#0a0a0a", "#030712", "#111827"])("has at least 3:1 contrast on %s", (surface) => {
    for (const color of PALETTE) expect(contrast(color, surface), color).toBeGreaterThanOrEqual(3);
  });

  it("keeps every pair apart, also for red-green colour blindness", () => {
    expect(PALETTE.length).toBeGreaterThanOrEqual(10);
    for (const { a, b, i, j } of pairs) {
      const strong = j - i === 1 || j < 4;
      expect(apart(a, b, "normal"), `${a} ${b}`).toBeGreaterThanOrEqual(strong ? 15 : 11);
      for (const vision of ["protan", "deutan"] as const) expect(apart(a, b, vision), `${a} ${b} ${vision}`).toBeGreaterThanOrEqual(strong ? 8 : 6);
    }
  });

  it("contains nothing that reads as the gain green or the loss red", () => {
    for (const color of PALETTE) for (const meaning of ["#16a34a", "#22c55e", "#15803d", "#dc2626", "#ef4444", "#b91c1c"]) {
      expect(apart(color, meaning, "normal"), `${color} ${meaning}`).toBeGreaterThanOrEqual(11);
    }
  });
});

describe("handing out colours", () => {
  it("gives a new player the first free colour, also after someone was deleted", () => {
    const taken: string[] = [];
    for (let i = 0; i < PALETTE.length; i++) taken.push(nextPlayerColor(taken));
    expect(new Set(taken).size).toBe(PALETTE.length);
    expect(nextPlayerColor(taken.filter((_, i) => i !== 1))).toBe(PALETTE[1]);
    expect(nextPlayerColor([...taken, PALETTE[0]])).toBe(PALETTE[1]);
  });

  it("draws twelve lines, the total included, without repeating a colour", () => {
    for (const player of [...PALETTE, ...OLD, "#000"]) {
      const styles = holdingStyles(11, player);
      expect(new Set([player, ...styles.map((style) => style.color)]).size, player).toBe(12);
      expect(styles.every((style) => style.dash === undefined)).toBe(true);
    }
  });

  it("tells further lines apart by dash and never restyles the earlier ones", () => {
    const many = holdingStyles(30, PALETTE[3]);
    expect(new Set(many.map((style) => `${style.color} ${style.dash}`)).size).toBe(30);
    expect(many.slice(0, 5)).toEqual(holdingStyles(5, PALETTE[3]));
  });

  it("dashes the second of two players stored with one colour, whatever their rank", () => {
    const dashes = playerDashes([{ id: 9, color: "#E6194B" }, { id: 2, color: "#e6194b" }, { id: 3, color: "#3cb44b" }]);
    expect(dashes.get(2)).toBeUndefined();
    expect(dashes.get(3)).toBeUndefined();
    expect(dashes.get(9)).toBeTruthy();
  });
});
