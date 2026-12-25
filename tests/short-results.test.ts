import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Player } from "@/components/Leaderboard";
import ShortResults from "@/components/ShortResults";

const text = (symbol: string, type = "equity") => {
  const position = { positionId: 1, symbol, name: "Company", type, side: "short", logoUrl: "/x.png", quantity: 1, allocation: 1000, startPrice: 10,
    currentPrice: 9, value: 100, gainPct: 10, marketGainPct: -10, pricingStatus: "live", priceBasis: "live" };
  const players = [{ id: 1, name: "Ada", color: "#000", positions: [position] }, { id: 2, name: "Bo", color: "#111", positions: [] }] as unknown as Player[];
  return renderToStaticMarkup(createElement(ShortResults, { players, cap: 1000, currency: "USD", live: true,
    shorts: [{ playerId: 1, targetPlayerId: 2, symbol: "OLD" }] })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};

it("names the ticker its price belongs to, even when the draft was loaded before a rename", () => {
  expect(text("OLD")).not.toContain("now OLD");
  expect(text("NEW")).toContain("OLD now NEW");
  expect(text("NEW~OLD")).toContain("OLD now NEW ");
  expect(text("CASH", "cash")).not.toContain("now CASH");
});
