// @vitest-environment jsdom
import { act, createElement, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Home from "@/app/page";
import type { Standings } from "@/components/SeasonView";

vi.mock("@/components/SeasonView", () => ({
  default: ({ standings, refreshing, onRefresh, rootRef }: {
    standings: Standings; refreshing: boolean; onRefresh: () => void; rootRef: Ref<HTMLButtonElement>;
  }) => createElement("button", { ref: rootRef, onClick: onRefresh, id: "season" }, `${standings.race.pricesAsOf}${refreshing ? " refreshing" : ""}${standings.players?.[0]?.lastSession ? ` of ${standings.players[0].lastSession}` : ""}`),
}));

let stamp = 0;
const draft = (status: string) => ({ snapshotAt: ++stamp, raceName: "Race", status, currency: "EUR", roster: [], picks: [], order: [], clock: null,
  yourPlayerId: null, picksPerPlayer: 1, perPickAmount: 1000, shorts: [] });
const standings = (pricesAsOf: string, pricesRefreshing?: boolean) => ({ race: { name: "Race", status: "running", pricesAsOf, pricesRefreshing, startingCapital: 1000, currency: "EUR" } });

let answers: Record<string, () => unknown>;
let requested: string[];
let container: HTMLElement;
let root: Root;
const season = () => container.querySelector("#season")?.textContent;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  requested = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requested.push(url);
    return { ok: true, json: async () => answers[url]() };
  });
  answers = { "/api/draft": () => draft("running"), "/api/standings": () => standings("12:00") };
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("opens by itself after the first load failed", async () => {
  answers["/api/draft"] = () => { throw new Error("502"); };
  await act(async () => root.render(createElement(Home)));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Still trying");
  answers["/api/draft"] = () => draft("running");
  await advance(2_000);
  expect(season()).toBe("12:00");
});

it("shows saved quotes without forcing a refresh, then the new ones as soon as they are in", async () => {
  const fresh = Promise.withResolvers<unknown>();
  answers["/api/standings"] = () => standings("12:00", true);
  answers["/api/standings?wait=1"] = () => fresh.promise;
  await act(async () => root.render(createElement(Home)));
  expect(season()).toBe("12:00 refreshing");
  await act(async () => fresh.resolve(standings("12:30")));
  expect(season()).toBe("12:30");
  expect(requested).toEqual(["/api/draft", "/api/standings", "/api/standings?wait=1"]);
});

it("polls the season each minute, but not in a hidden tab", async () => {
  await act(async () => root.render(createElement(Home)));
  await advance(60_000);
  expect(requested.filter((url) => url === "/api/standings")).toHaveLength(2);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await advance(300_000);
  expect(requested.filter((url) => url === "/api/standings")).toHaveLength(2);
  hidden.mockReturnValue(false);
  answers["/api/standings"] = () => standings("12:06");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(season()).toBe("12:06");
});

it("keeps asking for the draft in a hidden tab until the race runs", async () => {
  answers["/api/draft"] = () => draft("drafted");
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(async () => root.render(createElement(Home)));
  await advance(10_000);
  expect(requested.length).toBeGreaterThanOrEqual(5);
});

it("names the day of a held answer when a tab is shown again the next morning, until the new answer is in", async () => {
  vi.setSystemTime(new Date(2026, 6, 9, 21));
  const held = (time: string) => ({ ...standings(time), players: [{ lastSession: null, positions: [] }] });
  answers["/api/standings"] = () => held("21:00");
  await act(async () => root.render(createElement(Home)));
  expect(season()).toBe("21:00");
  const next = Promise.withResolvers<unknown>();
  answers["/api/standings"] = () => next.promise;
  vi.setSystemTime(new Date(2026, 6, 10, 9));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(season()).toBe("21:00 of 2026-07-09");
  await act(async () => next.resolve(held("9:00")));
  expect(season()).toBe("9:00");
});

it.each(["at once", "within a minute when that failed"])("asks who is logged in when a tab is shown again during the season, and forgets what the last account typed: %s", async (when) => {
  const roster = [1, 2].map((id) => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" }));
  answers["/api/draft"] = () => ({ ...draft("running"), roster, yourPlayerId: 1 });
  await act(async () => root.render(createElement(Home)));
  await act(async () => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Profile")!.click());
  const password = () => container.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(password(), "secret of seat 1");
    password().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(password().value).toBe("secret of seat 1");
  const next = () => ({ ...draft("running"), roster, yourPlayerId: 2 });
  answers["/api/draft"] = when === "at once" ? next : () => { throw new Error("502"); };
  await advance(5_000);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  if (when !== "at once") {
    answers["/api/draft"] = next;
    await advance(55_000);
  }
  expect(container.textContent).toContain("logged in as Seat 2");
  expect(password().value).toBe("");
});

it("says who chose a secret MVP or short, so it cannot be locked for the next account in this browser", async () => {
  const roster = [1, 2].map((id) => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" }));
  const picks = [1, 2].map((id) => ({ id, pickIndex: id - 1, playerId: id, symbol: `PICK${id}`, name: `Company ${id}`, type: "equity", logoUrl: "/logo.png", isMvp: false }));
  answers["/api/draft"] = () => ({ ...draft("drafted"), roster, picks, order: [1, 2], yourPlayerId: 1, yourMvpSymbol: null, yourShortSymbol: null,
    mvpPlayerIds: [], shortPlayerIds: [], mvpLockedCount: 0, shortLockedCount: 0, mvpRevealed: false });
  const sent: [string, unknown][] = [];
  const read = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return read(url, init);
    sent.push([url, JSON.parse(init.body as string)]);
    return Response.json({ error: "Someone else is logged in here now. Nothing was locked." }, { status: 409 });
  });
  await act(async () => root.render(createElement(Home)));
  const press = (text: string) => act(async () => Array.from(container.querySelectorAll("button")).find((item) => item.textContent!.startsWith(text))!.click());
  for (const symbol of ["PICK1", "PICK2"]) { await press(symbol); await press(`Lock ${symbol}`); }
  expect(sent).toEqual([["/api/draft/mvp", { symbol: "PICK1", playerId: 1 }], ["/api/draft/short", { symbol: "PICK2", playerId: 1 }]]);
  expect(container.textContent!.match(/Nothing was locked/g)).toHaveLength(2);
  // The next account starts without the refusal of the last one's choices.
  const first = answers["/api/draft"];
  answers["/api/draft"] = () => ({ ...first() as object, yourPlayerId: 2 });
  await advance(2_000);
  expect(container.textContent).toContain("logged in as Seat 2");
  expect(container.textContent).not.toContain("Nothing was locked");
});
