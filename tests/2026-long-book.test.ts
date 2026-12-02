import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildWorkbook } from "@/lib/export";
import { positionValue } from "@/lib/valuation";
import capture from "./fixtures/2026-long-book.json";

it("writes master's seven-column Positions sheet and identical XLSX bytes for the 40 captured longs", () => {
  const positions = capture.positions.map(position => ({ ...position, side: "long" }));
  const buffer = buildWorkbook({ currency: "USD", startingCapital: 10000, players: [], history: [], positions });
  const sheet = XLSX.read(buffer).Sheets.Positions;
  expect(sheet["!ref"]).toBe("A1:G41");
  expect(XLSX.utils.sheet_to_json(sheet, { header: 1 })).toEqual([
    ["Player", "Symbol", "Asset", "MVP", "Allocation (USD)", "Quantity", "Start price (USD)"],
    ...positions.map(row => [row.playerName, row.symbol, row.assetName, row.isMvp ? "yes" : "", row.allocation, row.quantity, row.startPrice]),
  ]);
  expect(createHash("sha256").update(buffer).digest("hex")).toBe(capture.workbookSha256);
});

it("matches master's exact entry and current marks for every captured long and MVP", () => {
  expect(capture.positions).toHaveLength(40);
  for (const row of capture.positions) {
    expect(positionValue(row.quantity, row.startPrice, row.allocation, row.isMvp, "long"), row.symbol).toBe(row.entryValue);
    expect(positionValue(row.quantity, row.currentPrice, row.allocation, row.isMvp, "long"), row.symbol).toBe(row.currentValue);
  }
});
