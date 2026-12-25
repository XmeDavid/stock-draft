import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import GameRules, { formatDuration, type RaceRules } from "@/components/GameRules";
import RulesPageContent, { RulesDetails } from "@/components/RulesPageContent";

const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const summary = (rules: RaceRules) =>
  text(renderToStaticMarkup(createElement(GameRules, { ...rules, open: false, onOpenChange: () => {} })).match(/<summary.*<\/summary>/)![0]);
const page = (rules: RaceRules) => text(renderToStaticMarkup(createElement(RulesDetails, { rules })));
const race = { currency: "EUR", perPickAmount: 500, picksPerPlayer: 6 };

it("labels the secret short as new in 2027 on both rules surfaces", () => {
  const rules = renderToStaticMarkup(createElement(GameRules, {
    currency: "USD", perPickAmount: 1000, picksPerPlayer: 10, open: true, onOpenChange: () => {},
  }));
  const page = renderToStaticMarkup(createElement(RulesPageContent));
  expect(rules).toMatch(/New in 2027[^<]*short/i);
  expect(page).toMatch(/New in 2027[^<]*short/i);
});

it("shows a timed race its own numbers and none of the defaults", () => {
  const rules = page({ ...race, draftBankSeconds: 420, overtimeShotSeconds: 45 });
  expect(rules).toContain(`6 picks worth 500 EUR each, for ${(3000).toLocaleString()} EUR`);
  expect(rules).toContain("You get 7 minutes for all your picks");
  expect(rules).toContain("Each overtime turn lasts up to 45 seconds");
  expect(rules).toContain("The shot clock is 45 seconds per overtime turn");
  expect(rules).toContain("Both are capped at 500 EUR");
  expect(rules).not.toMatch(/default|10 minutes|90 seconds|untimed/i);
});

it("never mentions clocks, banks or overtime in an untimed race", () => {
  const rules = page({ ...race, draftBankSeconds: null, overtimeShotSeconds: null });
  expect(rules).toContain("This draft is untimed");
  expect(rules).toContain("take back the last pick");
  expect(rules).not.toMatch(/clock|bank|overtime|time limit|time already|seconds|minutes/i);
});

it("claims no numbers it does not know, before the race has loaded", () => {
  const rules = text(renderToStaticMarkup(createElement(RulesPageContent)));
  expect(rules).toContain("In a timed draft you get one time bank");
  expect(rules).toContain("Only a timed draft has overtime");
  expect(rules).toContain("capped at the value of one pick");
  expect(rules).not.toMatch(/undefined|null|NaN|\d+ (picks|seconds|minutes)|This draft is untimed/);
});

it("mentions the short in the collapsed summary, with or without the pick count", () => {
  expect(summary(race)).toContain("6 picks · snake draft · one MVP · one secret short");
  expect(summary({})).toMatch(/How the game works snake draft · one MVP · one secret short/);
});

it.each([[1, "1 second"], [45, "45 seconds"], [60, "1 minute"], [90, "90 seconds"], [120, "2 minutes"], [465, "7 minutes 45 seconds"], [3600, "60 minutes"]])(
  "writes %i seconds as %s", (seconds, expected) => expect(formatDuration(seconds)).toBe(expected));
