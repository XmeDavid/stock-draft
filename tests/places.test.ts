import { expect, it } from "vitest";
import { joinNames, placesFor } from "@/lib/places";

const places = (values: number[]) => placesFor(values, (value) => value).map(({ place, rows }) => [place, rows]);

it("shares a place between level scores and skips the ones they fill", () => {
  expect(places([5, 9, 7])).toEqual([[1, [9]], [2, [7]], [3, [5]]]);
  expect(places([9, 5, 9])).toEqual([[1, [9, 9]], [3, [5]]]);
  expect(places([9, 5, 5, 1])).toEqual([[1, [9]], [2, [5, 5]], [4, [1]]]);
  expect(places([0, 0])).toEqual([[1, [0, 0]]]);
  expect(places([])).toEqual([]);
});

it("treats less than half a cent as level, measured from the best of the group", () => {
  expect(places([10000, 9999.996, 9999.994])).toEqual([[1, [10000, 9999.996]], [3, [9999.994]]]);
});

it("joins names for people", () => {
  expect(["Ana", "Bo", "Cy"].map((_, i, all) => joinNames(all.slice(0, i + 1)))).toEqual(["Ana", "Ana and Bo", "Ana, Bo and Cy"]);
});
