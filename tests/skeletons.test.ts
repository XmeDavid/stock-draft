// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageSkeleton, SeasonSkeleton } from "@/components/Skeletons";

const NAMES = ["Ana", "Bo", "Cy", "Di", "Eli"];
const season = (count: number, extra = {}) => ({
  status: "running", currency: "EUR", endAt: "2027-12-31T21:00:00Z", daysRemaining: 120, matchupWeek: 3, perPickAmount: 1000,
  roster: NAMES.slice(0, count).map((name, index) => ({ id: index + 1, name, strategy: "" })),
  shorts: [] as { playerId: number; targetPlayerId: number | null; symbol: string }[], ...extra,
});
const render = (element: React.ReactElement) => {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(element);
  return container;
};
const skeleton = (count: number, extra = {}) => render(createElement(SeasonSkeleton, { draft: season(count, extra) }));
const shorts = [{ playerId: 1, targetPlayerId: 2, symbol: "ACME" }, { playerId: 2, targetPlayerId: null, symbol: "ZED" }];
/** What a screen reader is left with. */
const heard = (container: HTMLElement) => {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[aria-hidden]").forEach((node) => node.remove());
  return copy.textContent;
};

it("claims nothing about the race before its phase is known", () => {
  const page = render(createElement(PageSkeleton));
  expect(page.textContent).not.toMatch(/\d|remaining|standings|leaderboard|chart|result|rank|return|head-to-head|draft/i);
  expect(page.querySelector("section, table, [data-player-row]")).toBeNull();
  expect(page.innerHTML).not.toContain("h-[360px]");
  expect(page.querySelector("header")).not.toBeNull();
});

describe("while the standings load", () => {
  it.each([2, 5])("draws one leaderboard row for each of %i players", (count) => {
    expect(skeleton(count).querySelectorAll("[data-player-row]")).toHaveLength(count);
    expect(skeleton(count, { status: "finished" }).querySelectorAll("[data-player-row]")).toHaveLength(count);
  });

  it("draws shorts only for a race that has them", () => {
    expect(skeleton(3).textContent).not.toContain("shorted");
    const cards = [...skeleton(3, { shorts }).querySelectorAll("[data-short]")].map((card) => card.textContent);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain("Ana shorted • Bo’s pick");
    expect(cards[1]).toContain("Bo shorted a rival’s pick");
  });

  it("follows the order of a running and of a finished race", () => {
    const at = (container: HTMLElement, parts: string[]) => parts.map((part) => container.innerHTML.indexOf(part));
    const running = at(skeleton(4, { shorts }), ["days remaining", "h-[360px]", "data-player-row", "data-short", "Weekly head-to-head"]);
    const finished = at(skeleton(4, { shorts, status: "finished" }),
      ["Final result", "Season awards", "Final standings", "data-player-row", "data-short", "Weekly head-to-head", "Day by day", "h-[360px]"]);
    for (const order of [running, finished]) {
      expect(order).not.toContain(-1);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
    expect(skeleton(4).textContent).not.toMatch(/Final result|Season awards|Day by day/);
    expect(skeleton(4, { status: "finished" }).textContent).not.toMatch(/remaining|Refresh prices|1W/);
  });

  it("expects only the awards this race can give", () => {
    const text = (extra = {}) => skeleton(4, { status: "finished", ...extra }).textContent;
    expect(text()).not.toContain("Best Short");
    expect(text({ shorts })).toContain("Best Short");
    expect(text()).toContain("Head-to-Head Champion");
    expect(text({ matchupWeek: 1 })).not.toContain("Head-to-Head Champion");
  });

  it("leaves room for the player without an opponent", () => {
    expect(skeleton(5).textContent).toContain("has no opponent this week");
    expect(skeleton(4).textContent).not.toContain("has no opponent this week");
  });
});

it("says one short Loading and nothing else to a screen reader, and only pulses when motion is welcome", () => {
  for (const container of [render(createElement(PageSkeleton)), skeleton(5, { shorts }), skeleton(5, { shorts, status: "finished" })]) {
    expect(heard(container)).toBe("Loading…");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(container.innerHTML).not.toMatch(/(?<!motion-safe:)animate-/);
  }
});
