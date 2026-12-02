import { expect, it } from "vitest";
import { shortTargets } from "@/lib/shortTargets";

const acquirer = 7, original = 8;
const originalLong = { id: 10, playerId: 2, assetId: acquirer, pickIndex: 0 };
const acquirerLong = { id: 11, playerId: 1, assetId: acquirer, pickIndex: 1 };
const short = { id: 12, playerId: 3, assetId: acquirer, pickIndex: null, side: "short" };
const book = [originalLong, acquirerLong, short];
const opening = new Map([
  [2, [{ positionId: 10, assetId: original }]],
  [1, [{ positionId: 11, assetId: acquirer }]],
  [3, [{ positionId: 12, assetId: original, side: "short" }]],
]);

it("names the OLD drafter after both longs converge on ACQ, with or without lineage", () => {
  expect(shortTargets(book, { 10: [original], 12: [original] })[0].target).toBe(originalLong);
  expect(shortTargets(book, undefined, opening)[0].target).toBe(originalLong);
});

it("returns a null target rather than guessing from a shared listing or another position's opening row", () => {
  const missingShort = new Map(opening);
  missingShort.set(3, [{ positionId: 99, assetId: acquirer, side: "short" }]);
  for (const rows of [book, [...book].reverse()]) {
    expect(shortTargets(rows)[0].target).toBeNull();
    expect(shortTargets(rows, undefined, missingShort)[0].target).toBeNull();
    expect(shortTargets(rows, {}, missingShort)[0].target).toBeNull();
  }
});
