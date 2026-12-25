// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftState } from "@/components/DraftBoard";
import DraftedPanel from "@/components/DraftedPanel";
import SecretsReveal from "@/components/SecretsReveal";
import { REVEAL_FRESH_MS, buildReveal } from "@/lib/secretReveal";

vi.mock("@/components/AssetLogo", () => ({ default: ({ symbol }: { symbol: string }) => createElement("i", { "data-logo": symbol }) }));

const NOW = 1_800_000_000_000;
/** Each player owns `P<id>A` and `P<id>B`; `P<id>A` is the MVP. `shorts` maps a player to a target symbol. */
function draftOf(shorts: Record<number, string>, over: Partial<DraftState> = {}): DraftState {
  const ids = Object.keys(shorts).map(Number);
  const revealed = over.mvpRevealed ?? true;
  return {
    snapshotAt: NOW, raceName: "Race", currency: "EUR", status: "drafted", order: ids, clock: null, currentPickIndex: ids.length * 2,
    currentPlayerId: null, yourPlayerId: null, yourTurn: false, picksPerPlayer: 2, perPickAmount: 1000, scheduledStartAt: null,
    endAt: null, daysRemaining: null, matchupWeek: null, mvpLockedCount: ids.length, mvpPlayerIds: [], mvpRevealed: revealed,
    yourMvpSymbol: null, shortLockedCount: ids.length, shortPlayerIds: [], yourShortSymbol: null,
    roster: ids.map((id) => ({ id, name: `Player ${id}`, username: `p${id}`, strategy: "", color: "#6366f1" })),
    picks: ids.flatMap((id, seat) => ["A", "B"].map((half, round) => ({
      id: round * ids.length + seat + 1, pickIndex: round * ids.length + seat, playerId: id, symbol: `P${id}${half}`, name: `Company ${id}${half}`, type: "equity",
      logoUrl: "/x.png", isMvp: revealed && half === "A",
    }))),
    shorts: revealed ? ids.map((id) => ({ playerId: id, targetPlayerId: Number(shorts[id].match(/\d+/)![0]), symbol: shorts[id] })) : [],
    ...over,
  };
}
const FOUR = { 1: "P2B", 2: "P3B", 3: "P4B", 4: "P1B" };

describe("order and twists", () => {
  it("puts the quiet players first, in draft order, and the most entangled last", () => {
    // 4 shorts player 2's MVP; 1 and 3 are involved in nothing.
    const scenes = buildReveal(draftOf({ 1: "P3B", 2: "P1B", 3: "P4B", 4: "P2A" }, { order: [3, 1, 2, 4] }))!;
    expect(scenes.map(({ playerId }) => playerId)).toEqual([3, 1, 2, 4]);
    expect(scenes[3].shortTwists).toEqual(["That’s Player 2’s MVP!"]);
    expect(scenes[3].tags).toEqual(["Shorted an MVP"]);
    expect(scenes[2].tags).toEqual(["MVP got shorted"]);
  });

  it("never spoils a card that is still face down", () => {
    const books = [FOUR, { 1: "P2A", 2: "P1A", 3: "P1A", 4: "P1A" }, { 1: "P4A", 2: "P4A", 3: "P1B", 4: "P1B" }, { 1: "P3A", 2: "P3A", 3: "P2A", 4: "P2A" }];
    for (const book of books) {
      const scenes = buildReveal(draftOf(book))!;
      scenes.forEach((scene, index) => {
        const shown = scenes.slice(0, index + 1).map(({ name }) => name);
        const said = [...scene.mvpTwists, ...scene.shortTwists].join(" ").match(/Player \d/g) ?? [];
        for (const name of said) expect(shown).toContain(name);
      });
    }
  });

  it("calls out a shared target and a duel once the second card lands", () => {
    const shared = buildReveal(draftOf({ 1: "P3B", 2: "P3B", 3: "P4B", 4: "P1B" }))!;
    expect(shared.flatMap(({ shortTwists }) => shortTwists)).toEqual(["Player 1 shorted it too."]);
    const duel = buildReveal(draftOf({ 1: "P2B", 2: "P1B", 3: "P4B", 4: "P1A" }))!;
    expect(duel.flatMap(({ shortTwists }) => shortTwists).filter((twist) => twist.includes("duel"))).toHaveLength(1);
  });

  it("does not call two players shorting each other a duel, and tells same-named players apart", () => {
    const draft = draftOf({ 1: "P2B", 2: "P1B" });
    draft.roster.forEach((player) => { player.name = "Sam"; });
    const scenes = buildReveal(draft)!;
    expect(scenes.flatMap(({ shortTwists, tags }) => [...shortTwists, ...tags])).toEqual([]);
    expect(scenes.map(({ name }) => name)).toEqual(["Sam (@p1)", "Sam (@p2)"]);
  });

  it("has no show for hidden choices or a race without shorts", () => {
    expect(buildReveal(draftOf(FOUR, { mvpRevealed: false }))).toBeNull();
    expect(buildReveal(draftOf(FOUR, { status: "running", shorts: [] }))).toBeNull();
  });
});

describe("on the page", () => {
  let container: HTMLDivElement;
  let root: Root;
  let visibility: DocumentVisibilityState;
  const show = async (draft: DraftState) => {
    await act(async () => { root.render(createElement(SecretsReveal, { draft })); });
    await act(async () => { vi.advanceTimersByTime(1); });
  };
  const dialog = () => container.querySelector("dialog");
  const press = (key: string) => act(async () => { dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  const button = (text: string) => [...container.querySelectorAll("button")].find((node) => node.textContent === text)!;
  const reload = async () => { await act(async () => root.unmount()); root = createRoot(container); };
  /** Another race each time: the in-memory fallback outlives a test, as it does a remount. */
  let raceNumber = 0;
  const race = (over: Partial<DraftState> = {}, book: Record<number, string> = FOUR) => {
    const draft = draftOf(book, over);
    return { ...draft, picks: draft.picks.map((pick) => ({ ...pick, name: `${pick.name} #${raceNumber}`, pickIndex: pick.pickIndex + raceNumber * 1000 })) };
  };

  beforeEach(() => {
    raceNumber++;
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    localStorage.clear();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("plays when the last lock lands, once per browser, and again for a new race", async () => {
    await show(race({ mvpRevealed: false }));
    expect(dialog()).toBeNull();
    await show(race());
    expect(dialog()).not.toBeNull();
    await press("Escape");
    expect(dialog()).toBeNull();
    await show(race({ snapshotAt: NOW + 2000 }));
    expect(dialog()).toBeNull();
    await reload(); await show(race());
    expect(dialog()).toBeNull();
    raceNumber += 100;
    await show(race());
    expect(dialog()).not.toBeNull();
  });

  it("closes when the race is reset, so it never covers the next draft", async () => {
    await show(race({ mvpRevealed: false }));
    await show(race());
    expect(dialog()).not.toBeNull();
    await show(race({ mvpRevealed: false, status: "registration", picks: [], shorts: [], snapshotAt: NOW + 2000 }));
    expect(dialog()).toBeNull();
  });

  it("still plays when the race has already started for a page that was open before", async () => {
    await show(race({ mvpRevealed: false }));
    await show(race({ status: "running", snapshotAt: NOW + 2000 }));
    expect(dialog()).not.toBeNull();
  });

  it("does not play out of the blue: opened during the race, finished, or asleep for weeks", async () => {
    await show(race({ status: "running" }));
    expect(dialog()).toBeNull();
    await reload(); await show(race({ mvpRevealed: false })); await show(race({ status: "finished" }));
    expect(dialog()).toBeNull();
    await reload(); await show(race({ mvpRevealed: false }));
    vi.setSystemTime(NOW + REVEAL_FRESH_MS + 1000);
    await show(race({ status: "running", snapshotAt: NOW + REVEAL_FRESH_MS + 1000 }));
    expect(dialog()).toBeNull();
    // It stays available on request.
    await act(async () => button("Watch the reveal again").click());
    expect(dialog()).not.toBeNull();
  });

  it("waits for a background tab to be looked at, and survives blocked storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    visibility = "hidden";
    await show(race());
    expect(dialog()).toBeNull();
    visibility = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(dialog()).not.toBeNull();
    await press("Escape");
    await show(race({ snapshotAt: NOW + 2000 }));
    expect(dialog()).toBeNull();
  });

  it.each([2, 4, 8])("runs through %i players on its own and ends on everyone", async (count) => {
    const book = Object.fromEntries(Array.from({ length: count }, (_, index) => [index + 1, `P${((index + 1) % count) + 1}B`]));
    await show(race({}, book));
    expect(dialog()!.textContent).toContain("The secrets are out");
    await act(async () => { vi.advanceTimersByTime(3000); });
    // The first MVP is announced; that player's short is not, to anyone.
    const live = () => dialog()!.querySelector("[aria-live]")!.textContent!;
    expect(live()).toMatch(/^Player \d’s MVP is P\dA/);
    expect(live()).not.toContain("shorts");
    for (let beat = 1; beat < count * 2; beat++) await act(async () => { vi.advanceTimersByTime(8000); });
    expect(live()).toContain("shorts");
    await act(async () => { vi.advanceTimersByTime(8000); });
    expect(dialog()!.querySelectorAll("li")).toHaveLength(count);
    expect(document.activeElement?.textContent).toBe("That’s everyone");
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(dialog()).not.toBeNull();
  });

  it("goes faster by key or tap, pauses, skips, and gives focus back", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    await show(race());
    const live = () => dialog()!.querySelector("[aria-live]")!.textContent!;
    await press("ArrowRight"); expect(live()).toContain("MVP is");
    await press(" "); expect(live()).toContain("shorts");
    const shortLine = live();
    await act(async () => button("Pause").click());
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(live()).toBe(shortLine);
    await act(async () => dialog()!.click()); expect(live()).toContain("MVP is");
    await act(async () => button("Skip").click()); expect(live()).toBe("That is everyone.");
    await act(async () => button("Done").click());
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("before everyone has locked", () => {
  it.each([["a player", 1], ["a visitor", null]])("shows %s counts and nothing about anybody else’s choice", async (_who, yourPlayerId) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const draft = draftOf(FOUR, { mvpRevealed: false, yourPlayerId, mvpLockedCount: 3, shortLockedCount: 2 });
    if (yourPlayerId) Object.assign(draft, { yourMvpSymbol: "P1A", yourShortSymbol: "P2B", shorts: [{ playerId: 1, targetPlayerId: 2, symbol: "P2B" }] });
    try {
      await act(async () => { root.render(createElement("div", null, createElement(DraftedPanel, { draft }), createElement(SecretsReveal, { draft }))); });
      expect(container.textContent).toContain("3 of 4 players locked");
      expect(container.textContent).toContain("2 of 4 players locked");
      expect(container.querySelector("dialog")).toBeNull();
      expect(container.textContent).not.toMatch(/Player \d|P\d[AB]|shorted|waiting for/i);
      expect(container.innerHTML).not.toMatch(/P\d[AB]|Company/);
      if (yourPlayerId) {
        // Their own choice is behind a tap.
        await act(async () => [...container.querySelectorAll("button")].filter((node) => node.textContent === "Peek")[1].click());
        expect(container.textContent).toContain("Player 2’s P2B");
      }
    } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
  });
});
