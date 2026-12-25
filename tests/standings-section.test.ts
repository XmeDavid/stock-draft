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
