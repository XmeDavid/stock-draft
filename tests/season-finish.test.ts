// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/PlayerHistory", () => ({ default: () => null }));
vi.mock("@/components/AssetLogo", () => ({ default: () => null }));
vi.mock("@/components/Chart", () => ({ default: () => createElement("div", { id: "chart" }) }));
import type { DraftState } from "@/components/DraftBoard";
import type { Player, Position } from "@/components/Leaderboard";
import SeasonPanels from "@/components/SeasonPanels";
import SeasonView, { type Standings } from "@/components/SeasonView";
import ShortResults from "@/components/ShortResults";

const short = (value: number, extra: Partial<Position> = {}): Position => ({ positionId: 1, assetId: 1, symbol: "ACME", name: "Acme", logoUrl: "/x.png",
  startPrice: 100, currentPrice: 100 - value / 10, value, todayGainPct: 0, gainPct: value / 10, marketGainPct: 0, side: "short", type: "equity", pricingStatus: "live", ...extra });
const player = (id: number, name: string, currentValue: number, positions: Position[] = []): Player => ({ id, name, strategy: "", color: "#1795fa",
  currentValue, gainPct: (currentValue - 10000) / 100, rankMovement: 0, daysLed: 3, personality: "", achievements: [], bestPick: null, worstPick: null, positions, profileHistory: [] });
const shortOf = (playerId: number, targetPlayerId: number | null, extra = {}) => ({ playerId, targetPlayerId, symbol: `T${playerId}`, ...extra });
const season = (players: Player[], extra: Partial<Standings["race"]> = {}): Standings => ({
  race: { name: "Race", currency: "USD", startingCapital: 10000, status: "finished", startedAt: "2027-01-04T15:00:00Z", endAt: "2027-12-31T21:00:00Z",
    finishedAt: "2027-12-31T21:01:00Z", daysRemaining: 0, pricesAsOf: null, priceRefreshSeconds: 300, ...extra },
  players, history: [], weekly: { matchups: [], table: [], currentWeek: 0 }, awards: [{ title: "Best Short", player: "Ana", detail: "T1 · +5.00%" }],
});

let container: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const text = () => container.textContent!;
const view = (standings: Standings, shorts: DraftState["shorts"] = []) => act(() => root.render(createElement(SeasonView, {
  standings, draft: { shorts, perPickAmount: 1000 } as unknown as DraftState, refreshing: false, onRefresh: () => {},
})));
const steps = () => [...container.querySelectorAll('[aria-label="Podium"] li')].map((step) => step.textContent);

describe("a finished race", () => {
  it("leads with the winner and the margin, then awards, table, shorts, head-to-head and chart", async () => {
    await view(season([player(1, "Ana", 12000, [short(50)]), player(2, "Bo", 11250.5), player(3, "Cy", 9000), player(4, "Di", 8000)]), [shortOf(1, 2)]);
    expect(container.querySelector("h2")?.textContent).toBe("Ana wins");
    expect(text()).toContain("749.50 USD ahead of Bo");
    expect(text()).toContain("Ended 31/12/2027");
    expect(text()).not.toMatch(/Ends |market has closed/);
    expect(steps()).toEqual(["Ana+20.00%1st", "Bo+12.51%2nd", "Cy-10.00%3rd"]);
    const order = ["Ana wins", "Season awards", "Final standings", "Shorts", "Weekly head-to-head", "Day by day"].map((title) =>
      [...container.querySelectorAll("h2")].findIndex((heading) => heading.textContent === title));
    expect(order).toEqual([0, 1, 2, 3, 4, 6]);
  });

  it.each([
    ["two players", [12000, 11000], ["Ana+20.00%1st", "Bo+10.00%2nd"], "Ana wins", "1,000.00 USD ahead of Bo"],
    ["a shared win", [12000, 12000, 11000], ["Ana+20.00%Bo+20.00%1st", "Cy+10.00%3rd"], "Ana and Bo share the win", "1,000.00 USD ahead of Cy"],
    ["a tie for second", [12000, 11000, 11000, 9000], ["Ana+20.00%1st", "Bo+10.00%Cy+10.00%2nd"], "Ana wins", "ahead of Bo and Cy"],
  ])("handles %s without inventing an order", async (_, values, podium, title, margin) => {
    await view(season(values.map((value, index) => player(index + 1, ["Ana", "Bo", "Cy", "Di"][index], value))));
    expect(steps()).toEqual(podium);
    expect(container.querySelector("h2")?.textContent).toBe(title);
    expect(text()).toContain(margin);
    const ranks = [...container.querySelectorAll("button[aria-expanded]")].map((row) => Number(row.textContent![0]));
    expect(ranks).toEqual(values.map((value) => 1 + values.filter((other) => other > value).length));
  });

  it("has no podium or margin when everyone is level or alone", async () => {
    await view(season([player(1, "Ana", 10000), player(2, "Bo", 10000)]));
    expect(text()).toContain("Ana and Bo share the win");
    expect(steps()).toEqual([]);
    expect(text()).not.toContain("ahead of");
    await view(season([player(1, "Ana", 9000)]));
    expect(text()).toContain("Ana wins");
    expect(steps()).toEqual([]);
  });

  it("celebrates once: not again on a poll, nor on the next visit", async () => {
    const confetti = () => container.querySelector(".confetti");
    const result = () => season([player(1, "Ana", 12000), player(2, "Bo", 11000)]);
    await view(result());
    const first = confetti();
    expect(first).not.toBeNull();
    await view(result());
    expect(confetti()).toBe(first);
    await act(() => root.unmount());
    root = createRoot(container);
    await view(result());
    expect(text()).toContain("Ana wins");
    expect(confetti()).toBeNull();
  });
});

describe("shorts", () => {
  const show = (shorts: DraftState["shorts"], players: Player[], live = true) =>
    act(() => root.render(createElement(ShortResults, { shorts, players, cap: 1000, currency: "USD", live })));
  const cards = () => [...container.querySelectorAll("li")].map((card) => card.textContent!);

  it("puts the best first and says how far each is from the limit", async () => {
    await show([shortOf(1, 2), shortOf(2, 3), shortOf(3, 1)], [player(1, "Ana", 1, [short(-1000, { currentPrice: 260 })]), player(2, "Bo", 1, [short(420.5)]), player(3, "Cy", 1, [short(-30)])]);
    expect(cards().map((card) => card.slice(0, 10))).toEqual(["Bo shorted", "Cy shorted", "Ana shorte"]);
    expect(cards()[0]).toContain("Bo shorted Cy’s pick");
    for (const part of ["+420.50", "+42.05%", "579.50 from max win"]) expect(cards()[0]).toContain(part);
    expect(cards()[2]).toContain("260.00");
    expect(cards()[2]).toContain("At max loss");
    expect(text()).toContain("1 of 3 making money.");
  });

  it("reads correctly when settled, unpriced, renamed, or without a known target", async () => {
    await show([shortOf(1, 2, { symbol: "OLD", currentSymbol: "NEW" }), shortOf(2, null), shortOf(3, 1)], [
      player(1, "Ana", 1, [short(-200, { type: "cash", startPrice: 0.83, currentPrice: 1 })]),
      player(2, "Bo", 1, [short(0, { pricingStatus: "unpriced", priceBasis: "start", possibleCorporateAction: true, hint: "Renamed to ZED" })]),
      player(3, "Cy", 1),
    ]);
    const [bo, ana, cy] = cards();
    expect(ana).toContain("OLD now NEW");
    expect(ana).toContain("Settled by a cash buyout");
    expect(ana).not.toMatch(/0\.83|1\.00/);
    expect(bo).toContain("Bo shorted a rival’s pick");
    expect(bo).toContain("Possible corporate action — no prior price");
    expect(bo).toContain("Renamed to ZED");
    expect(cy).toContain("—");
  });

  it("shows nothing for a race without shorts", async () => {
    await show([], [player(1, "Ana", 1)]);
    expect(container.innerHTML).toBe("");
  });
});

describe("weekly head-to-head", () => {
  const people = ["Ana", "Bo", "Cy"].map((name, index) => ({ id: index + 1, name }));
  const match = (week: number, a: number, b: number, returnA: number | null, returnB: number | null, winnerId: number | null, complete = true) =>
    ({ week, playerA: people[a], playerB: people[b], returnA, returnB, winnerId, complete });
  const table = people.map(({ id, name }) => ({ playerId: id, name, wins: id === 3 ? 0 : 1, draws: 0, losses: 0, points: id === 3 ? 0 : 3 }));
  const weekly = { currentWeek: 3, table, matchups: [match(1, 0, 1, 2, 1, 1), match(2, 0, 2, null, 1, null), match(3, 1, 2, 1, 3, 3, false)] };
  const show = (data = weekly, finished = false) => act(() => root.render(createElement(SeasonPanels, { weekly: data, startedAt: "2027-01-04T22:00:00Z", finished })));
  const press = (label: string) => act(() => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());

  it("opens on the current week, steps back and forward, and stops at both ends", async () => {
    await show();
    expect(text()).toContain("Week 3 · 18/01 – 24/01 · Still being played");
    expect(text()).toContain("Cy+3.00% Ahead");
    expect(text()).toContain("Ana has no opponent this week");
    await press("Next week");
    expect(text()).toContain("Week 3 ·");
    await press("Previous week");
    expect(text()).toContain("Week 2 · 11/01 – 17/01 · Finished");
    expect(text()).toContain("—");
    expect(text()).toContain("No result");
    await press("Previous week");
    await press("Previous week");
    expect(text()).toContain("Week 1 ·");
    expect(text()).toContain("Ana+2.00% Won");
  });

  it("stays on a chosen past week during polls but follows the current one", async () => {
    const later = { ...weekly, currentWeek: 4, matchups: [...weekly.matchups, match(4, 0, 1, 0, 0, null, false)] };
    await show();
    await show(later);
    expect(text()).toContain("Week 4 ·");
    await press("Previous week");
    await show({ ...later });
    expect(text()).toContain("Week 3 ·");
  });

  it("says a race that ended mid-week gives that week no points, and shares level places", async () => {
    await show(weekly, true);
    expect(text()).toContain("Race ended mid-week, no points");
    const table = container.querySelectorAll("section")[1].textContent!;
    expect(table).toContain("1Ana");
    expect(table).toContain("1Bo");
    expect(table).toContain("3Cy");
  });
});
