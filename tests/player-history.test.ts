// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Player } from "@/components/Leaderboard";
import PlayerHistory from "@/components/PlayerHistory";

vi.mock("@/components/ProfileChart", () => ({
  default: ({ history }: { history: object[] }) => createElement("output", null, JSON.stringify(history)),
}));

const player = (id: number, gainPct: number) => ({
  id, gainPct, color: "#000", positions: [{ symbol: "ACME", pickIndex: 0, gainPct: gainPct * 2 }],
}) as unknown as Player;
const reply = (Total: number) => ({ ok: true, json: async () => ({ profileHistory: [{ date: "Start", Total: 0, ACME: 0 }, { date: "Live", Total, ACME: 1 }] }) });
/** The visible chart; the loading and error states keep an invisible one for its height. */
const chart = () => [...container.querySelectorAll("output")].filter((node) => !node.closest(".invisible")).map((node) => JSON.parse(node.textContent!))[0];

let container: HTMLElement;
let root: Root;
const fetchMock = vi.fn();
const render = (value: Player | null, live = true) => act(async () => { root.render(value && createElement(PlayerHistory, { player: value, live })); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it("loads once, keeps the history when the row is reopened, and moves the Live point with the standings", async () => {
  const pending = Promise.withResolvers<ReturnType<typeof reply>>();
  fetchMock.mockReturnValueOnce(pending.promise);
  await render(player(1, 3));
  expect(container.querySelector('[role="status"]')).not.toBeNull();
  expect(container.querySelector(".invisible output")).not.toBeNull();
  await act(async () => pending.resolve(reply(3)));
  expect(chart()).toEqual([{ date: "Start", Total: 0, ACME: 0 }, { date: "Live", Total: 3, ACME: 6 }]);
  await render(player(1, 4));
  expect(chart().at(-1)).toEqual({ date: "Live", Total: 4, ACME: 8 });
  await render(null);
  await render(player(1, 4));
  expect(chart()).toHaveLength(2);
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/standings/profile?playerId=1"]);
});

it("says so when loading fails, and loads again on request", async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValueOnce(reply(3));
  await render(player(2, 3));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not load the pick history");
  await act(async () => container.querySelector("button")!.click());
  expect(chart()).toHaveLength(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("loads the final days when the race finishes while the row is open", async () => {
  fetchMock.mockResolvedValueOnce(reply(3)).mockResolvedValueOnce({ ok: true, json: async () => ({ profileHistory: [{ date: "Start", Total: 0, ACME: 0 }, { date: "2027-12-31", Total: 5, ACME: 10 }] }) });
  await render(player(3, 3));
  await render(player(3, 5), false);
  expect(chart()).toEqual([{ date: "Start", Total: 0, ACME: 0 }, { date: "2027-12-31", Total: 5, ACME: 10 }]);
});
