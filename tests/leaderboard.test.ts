// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/PlayerHistory", () => ({ default: () => null }));
vi.mock("@/components/AssetLogo", () => ({ default: () => null }));
import Leaderboard, { type Player, type Position } from "@/components/Leaderboard";

const position = (id: number, symbol: string, extra: Partial<Position> = {}): Position => ({ positionId: id, assetId: id, symbol, name: `${symbol} Inc.`,
  logoUrl: "", startPrice: 100, currentPrice: 110, value: 1100, todayGainPct: 1, gainPct: 10, marketGainPct: 10, side: "long", ...extra });
const player = (id: number, currentValue: number, extra: Partial<Player> = {}): Player => ({ id, name: "Same Name", strategy: "", color: "#1795fa",
  currentValue, gainPct: 1, todayChange: 42.1, todayPct: 0.42, lastSession: null, rankMovement: 0, daysLed: 0, personality: "", achievements: [],
  bestPick: null, worstPick: null, positions: [position(id * 10, "ACME")], ...extra });

let container: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const show = (players: Player[], live = true) => act(() => root.render(createElement(Leaderboard, { players, currency: "USD", live })));
const rows = () => [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];

it.each([2, 8])("shows %i players' lead, gaps and day, and rank movement only when there is some", async (count) => {
  await show(Array.from({ length: count }, (_, i) => player(i + 1, 12000 - i * 1500, { rankMovement: i === 1 ? -2 : 0 })));
  expect(rows()).toHaveLength(count);
  expect(rows()[0].textContent).toContain("1,500 ahead");
  expect(rows()[count - 1].textContent).toContain(`${((count - 1) * 1500).toLocaleString("en-US")} behind`);
  expect(rows()[0].textContent).toContain("+0.42%");
  expect(rows()[1].textContent).toContain("down 2");
  expect(container.textContent).not.toMatch(/No rank change|up 0|down 0/);
});

it("handles a tie, a lone player and an unknown day", async () => {
  await show([player(1, 1000), player(2, 1000)]);
  expect(rows()[1].textContent).toContain("level");
  expect(rows().map((row) => row.textContent![0])).toEqual(["1", "1"]);
  await show([player(1, 1000, { todayChange: null, todayPct: null })]);
  expect(rows()[0].textContent).not.toMatch(/ahead|level|\+0\.42/);
  expect(rows()[0].textContent).toContain("— today");
});

it("names the last session instead of today, and drops the day when the race is over", async () => {
  await show([player(1, 1200, { lastSession: "2026-12-24" }), player(2, 1000)]);
  expect(rows()[0].textContent).toContain("+0.42% Thu");
  await show([player(1, 1200, { todayChange: null, todayPct: null }), player(2, 1000, { todayChange: null, todayPct: null })], false);
  await act(() => rows()[0].click());
  expect(container.textContent).not.toMatch(/today/i);
});

it("expands accessibly, sorts the phone list, and keeps every note on a holding", async () => {
  await show([player(1, 3000, { positions: [
    position(1, "ACME", { gainPct: 5, value: 1050, isMvp: true, shortedBy: ["Grace"] }),
    position(2, "ZETA", { gainPct: 9, value: 900, side: "short", pricingStatus: "unpriced", priceBasis: "last-snapshot", possibleCorporateAction: true, hint: "Mapped rename to ZED" }),
  ] })]);
  expect(rows()[0].getAttribute("aria-expanded")).toBe("false");
  await act(() => rows()[0].click());
  expect(rows()[0].getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(rows()[0].getAttribute("aria-controls")!)).not.toBeNull();

  const items = () => [...container.querySelectorAll("li")].map((item) => item.textContent!);
  expect(items()[0]).toContain("ZETA");
  for (const note of ["SHORT", "Possible corporate action — last snapshot", "Mapped rename to ZED"]) expect(items()[0]).toContain(note);
  for (const note of ["★", "Shorted by Grace", "market +10.00%", "100.00", "110.00", "+1.00% today"]) expect(items()[1]).toContain(note);
  const sort = [...container.querySelectorAll<HTMLButtonElement>("[role=group] button")].find((button) => button.textContent === "Value")!;
  await act(() => sort.click());
  expect(items()[0]).toContain("ACME");
  expect(sort.getAttribute("aria-pressed")).toBe("true");
});

it("names the day of each holding on its own, so one open market does not turn another's last session into today", async () => {
  await show([player(1, 3000, { positions: [
    position(1, "OPEN"), position(2, "SHUT", { lastSession: "2026-12-24" }), position(3, "COIN", { type: "crypto", lastSession: "2026-12-23" }),
  ] })]);
  await act(() => rows()[0].click());
  const item = (symbol: string) => [...container.querySelectorAll("li")].find((li) => li.textContent!.includes(symbol))!.textContent;
  expect(item("OPEN")).toContain("+1.00% today");
  expect(item("SHUT")).toContain("+1.00% Thu");
  expect(item("COIN")).toContain("+1.00% Wed");
});
