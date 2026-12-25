// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { DraftState } from "@/components/DraftBoard";
import ShortPanel from "@/components/ShortPanel";

afterEach(() => vi.unstubAllGlobals());

it.each(["player lock", "admin lock", "phase change"])("removes a rejected short alert after a %s", async (transition) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  const draft: DraftState = {
    snapshotAt: 0, raceName: "Test", status: "drafted", yourPlayerId: 1, yourTurn: false,
    roster: [1, 2].map((id) => ({ id, name: `Player ${id}`, username: `P${id}`, strategy: "", color: "" })),
    picks: [{ id: 2, playerId: 2, pickIndex: 1, symbol: "RIVAL", name: "Rival", type: "equity", isMvp: false, logoUrl: "" }],
    order: [], clock: null, currentPickIndex: 2, currentPlayerId: null, picksPerPlayer: 1, perPickAmount: 1000, currency: "USD",
    mvpLockedCount: 0, mvpPlayerIds: [], mvpRevealed: false, yourMvpSymbol: null,
    shortLockedCount: 0, shortPlayerIds: [], yourShortSymbol: null, shorts: [],
    scheduledStartAt: null, endAt: null, daysRemaining: null, matchupWeek: null,
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  const onLock = vi.fn().mockRejectedValue(new Error("Already locked"));
  const render = (state: DraftState) => act(() => root.render(createElement(ShortPanel, { draft: state, onLock, admin: transition === "admin lock" })));
  try {
    await render(draft);
    if (transition === "admin lock") {
      container.querySelector("select")!.value = "RIVAL";
      await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    } else {
      const press = (text: string) => act(async () => [...container.querySelectorAll("button")].find((node) => node.textContent?.startsWith(text))!.click());
      await press("RIVAL");
      expect(onLock).not.toHaveBeenCalled();
      await press("Lock RIVAL");
      expect(onLock).toHaveBeenCalledWith(1, "RIVAL");
    }
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Already locked");
    await render({ ...draft, status: transition === "phase change" ? "running" : "drafted",
      yourShortSymbol: "RIVAL", shortLockedCount: 1, shortPlayerIds: [1], shorts: [{ playerId: 1, targetPlayerId: 2, symbol: "RIVAL" }] });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    if (transition === "player lock") expect(container.textContent).not.toContain("RIVAL");
    else expect(container.textContent).toContain("shorted Player 2’s RIVAL");
    await render(draft);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally { await act(() => root.unmount()); }
});
