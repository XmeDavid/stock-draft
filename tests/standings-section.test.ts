// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import StandingsSection from "@/components/StandingsSection";

const shown = vi.hoisted(() => ({ history: null as unknown, timeRange: undefined as unknown }));
vi.mock("@/components/Chart", () => ({ default: (props: object) => { Object.assign(shown, props); return null; } }));
vi.mock("@/components/Leaderboard", () => ({ default: () => null }));
afterEach(() => vi.unstubAllGlobals());

it("shows the whole season when the race finishes while one day of it is on screen", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const season = [{ time: "2027-01-04" }, { time: "2027-12-31" }];
  const day = [{ time: 1 }];
  vi.stubGlobal("fetch", async () => Response.json({ history: day, degraded: false }));
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (raceStatus: string) => act(async () => root.render(createElement(StandingsSection,
    { history: season, players: [], startingCapital: 1000, currency: "USD", raceStatus })));
  try {
    await show("running");
    await act(async () => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "1D")!.click());
    expect(shown).toMatchObject({ history: day, timeRange: "1d" });
    await show("finished");
    expect(shown).toMatchObject({ history: season, timeRange: null });
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps the range tapped last when an earlier one answers or fails later", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const tap = (label: string) => act(async () => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!.click());
  const week = [{ time: 7 }];
  try {
    for (const late of [Response.json({ history: [{ time: 1 }], degraded: false }), new Response(null, { status: 502 })]) {
      const day = Promise.withResolvers<Response>();
      vi.stubGlobal("fetch", async (url: string) => url.endsWith("1d") ? day.promise : Response.json({ history: week, degraded: false }));
      await act(async () => root.render(createElement(StandingsSection,
        { key: late.status, history: [], players: [], startingCapital: 1000, currency: "USD", raceStatus: "running" })));
      await tap("1D");
      await tap("1W");
      await act(async () => day.resolve(late));
      expect(shown).toMatchObject({ history: week, timeRange: "1w" });
      expect(container.textContent).not.toContain("unavailable");
    }
    // The same range again: its first request fails after the second one has answered.
    const first = Promise.withResolvers<Response>();
    const answers = [first.promise, Response.json({ history: week, degraded: false }), Response.json({ history: [{ time: 1 }], degraded: false })];
    vi.stubGlobal("fetch", async () => answers.shift());
    await act(async () => root.render(createElement(StandingsSection,
      { key: "again", history: [], players: [], startingCapital: 1000, currency: "USD", raceStatus: "running" })));
    for (const label of ["1D", "1W", "1D"]) await tap(label);
    await act(async () => first.resolve(new Response(null, { status: 502 })));
    expect(shown).toMatchObject({ history: [{ time: 1 }], timeRange: "1d" });
    expect(container.textContent).not.toContain("unavailable");
    // An older answer is not kept for the next visit either.
    const older = Promise.withResolvers<Response>();
    answers.push(older.promise, Response.json({ history: week, degraded: false }), Response.json({ history: [{ time: 2 }], degraded: false }));
    await act(async () => root.render(createElement(StandingsSection,
      { key: "older", history: [], players: [], startingCapital: 1000, currency: "USD", raceStatus: "running" })));
    for (const label of ["1D", "1W", "1D"]) await tap(label);
    await act(async () => older.resolve(Response.json({ history: [{ time: 1 }], degraded: false })));
    for (const label of ["All", "1D"]) await tap(label);
    expect(shown).toMatchObject({ history: [{ time: 2 }], timeRange: "1d" });
  } finally {
    await act(async () => root.unmount());
  }
});
