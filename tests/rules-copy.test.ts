import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import GameRules from "@/components/GameRules";
import RulesPageContent from "@/components/RulesPageContent";

it("labels the secret short as new in 2027 on both rules surfaces", () => {
  const rules = renderToStaticMarkup(createElement(GameRules, {
    currency: "USD", perPickAmount: 1000, picksPerPlayer: 10, open: true, onOpenChange: () => {},
  }));
  const page = renderToStaticMarkup(createElement(RulesPageContent));
  expect(rules).toMatch(/New in 2027[^<]*short/i);
  expect(page).toMatch(/New in 2027[^<]*short/i);
});
