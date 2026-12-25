// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { clockView, createClock, reservePick } from "@/lib/draftClock";

/** One player on the clock with a minute, about to lock BLUE while the connection misbehaves. */
const clock = createClock({ order: [1, 2], picksPerPlayer: 1, now: 0, config: { bankMs: 60_000, overtimeShotMs: 1000 } });
const blue = { symbol: "BLUE", name: "Blue Corp", exchange: "NYSE", type: "equity", logoUrl: "/logo.png", alternatives: [] };
let stamp = 0;
const draft = (now: number, state = clock) => ({
  snapshotAt: ++stamp, raceName: "Race", status: "drafting", currency: "USD", order: [1, 2], picks: [], shorts: [],
  roster: [1, 2].map((id) => ({ id, name: `Seat ${id}`, username: `seat${id}`, strategy: "", color: "#123456" })),
  clock: clockView(state, now), currentPickIndex: 0, currentPlayerId: 1, yourPlayerId: 1, yourTurn: true,
  picksPerPlayer: 1, perPickAmount: 1000, mvpPlayerIds: [], shortPlayerIds: [], mvpLockedCount: 0, shortLockedCount: 0, mvpRevealed: false,
});

let loadDraft: () => unknown;
let sendPick: (init: RequestInit) => Promise<Response>;
let container: HTMLElement;
let root: Root;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (text: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === text);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  loadDraft = () => draft(1000);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/draft") return Response.json(await loadDraft());
    if (url === "/api/draft/pick") return sendPick(init);
    return Response.json(url.includes("/search?") ? { results: [blue] } : { ...blue, price: 1, currency: "USD" });
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(createElement(Home)));
  const input = container.querySelector<HTMLInputElement>("fieldset input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "blue");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await advance(300);
  await act(async () => input.form!.requestSubmit());
  expect(button("Lock BLUE")).toBeDefined();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("gives the lock back as soon as a pick is refused, even while the page cannot reload", async () => {
  const answer = Promise.withResolvers<Response>();
  sendPick = () => answer.promise;
  await act(async () => button("Lock BLUE")!.click());
  expect(button("Locking…")).toBeDefined();
  // A poll sees the pick being checked; after that nothing loads any more.
  loadDraft = () => draft(4000, reservePick(clock, { ...clock.turn!, receivedAt: 3000, now: 3000, holdMs: 15_000 }));
  await advance(2000);
  expect(container.textContent).toContain("Checking ticker…");
  loadDraft = () => new Promise(() => {});
  await act(async () => answer.resolve(Response.json({ error: "BLUE already drafted" }, { status: 409 })));
  expect(container.textContent).toContain("BLUE already drafted");
  expect(container.textContent).not.toContain("Checking ticker…");
  // The check cost time after all, in the clock and in the time bank alike.
  const [left, bank] = container.textContent!.match(/\d\d:\d\d/g)!;
  expect(bank).toBe(left);
  expect(button("Lock BLUE")!.matches(":disabled")).toBe(false);
});

it("does not take the lock back when a poll sent during the check arrives after the refusal", async () => {
  const answer = Promise.withResolvers<Response>();
  const late = Promise.withResolvers<unknown>();
  sendPick = () => answer.promise;
  await act(async () => button("Lock BLUE")!.click());
  loadDraft = () => late.promise;
  await advance(2000);
  loadDraft = () => new Promise(() => {});
  await act(async () => answer.resolve(Response.json({ error: "BLUE already drafted" }, { status: 409 })));
  const checking = () => draft(4000, reservePick(clock, { ...clock.turn!, receivedAt: 3000, now: 3000, holdMs: 15_000 }));
  await act(async () => late.resolve(checking()));
  expect(container.textContent).not.toContain("Checking ticker…");
  expect(button("Lock BLUE")!.matches(":disabled")).toBe(false);
  // The next pick's check shows again.
  sendPick = () => new Promise(() => {});
  loadDraft = checking;
  await act(async () => button("Lock BLUE")!.click());
  await advance(2000);
  expect(container.textContent).toContain("Checking ticker…");
});

it("does not hand a password typed in the profile to the next account in this browser", async () => {
  await act(async () => button("Profile")!.click());
  const field = () => container.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "secret of seat 1");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  loadDraft = () => ({ ...draft(4000), yourPlayerId: 2, yourTurn: false });
  await advance(2000);
  expect(container.textContent).toContain("logged in as Seat 2");
  expect(field().value).toBe("");
});

it("lets the player lock again when the server never answers", async () => {
  const giveUp = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(giveUp.signal);
  sendPick = ({ signal }) => new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  await act(async () => button("Lock BLUE")!.click());
  expect(timeout).toHaveBeenCalledWith(20_000);
  await act(async () => giveUp.abort(new DOMException("signal timed out", "TimeoutError")));
  expect(container.textContent).toContain("The server did not answer.");
  expect(button("Lock BLUE")!.matches(":disabled")).toBe(false);
});
