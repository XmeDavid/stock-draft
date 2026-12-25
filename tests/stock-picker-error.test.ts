// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StockPicker from "@/components/StockPicker";

const listing = (symbol: string, name: string) => ({ symbol, name, exchange: "NYSE", type: "equity", logoUrl: "/logo.png" });
const gold = { ...listing("GOLD", "Gold.com, Inc."), alternatives: [] };
const barrick = { ...listing("B", "Barrick Mining"), alternatives: [listing("ABX.TO", "Barrick Mining")] };
const newmont = { ...listing("NEM", "Newmont"), alternatives: [] };

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
let search: () => Promise<Response>;
const onConfirm = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  search = async () => Response.json({ results: [gold, barrick, newmont] });
  vi.stubGlobal("fetch", vi.fn((url: string) => url.includes("/search?") ? search() : Promise.resolve(new Response(null, { status: 502 }))));
  onConfirm.mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (props: Partial<ComponentProps<typeof StockPicker>> = {}) =>
  act(() => root.render(createElement(StockPicker, { onConfirm, ...props })));
const input = () => container.querySelector("input")!;
const button = (text: string) => Array.from(container.querySelectorAll("button")).find(node => node.textContent!.includes(text));
const active = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.textContent;
const enter = () => act(async () => input().form!.requestSubmit());
const press = (key: string) => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
async function type(text: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => vi.advanceTimersByTimeAsync(300));
}

it("does not show a lock error before this picker has tried to lock anything", () => {
  const html = renderToStaticMarkup(createElement(StockPicker, { onConfirm: () => {}, error: "CASH is reserved and cannot be drafted" }));
  expect(html).not.toContain("CASH is reserved");
});

it("never locks typed text: Enter chooses the highlighted result and a second action locks it", async () => {
  await render();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), "gold");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await enter(); // Before any result arrived.
  expect(button("Lock")).toBeUndefined();
  await act(() => vi.advanceTimersByTimeAsync(300));
  await press("ArrowDown");
  await press("ArrowDown");
  expect(active()).toContain("1 other listing");
  await enter();
  await press("ArrowDown");
  expect(active()).toContain("ABX.TO");
  await press("ArrowDown");
  await press("ArrowDown");
  expect(active()).toContain("Gold.com");
  await press("ArrowUp");
  await enter();
  expect(onConfirm).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Lock NEM"));
  await enter(); // Enter in the search box still does not lock.
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => button("Lock NEM")!.click());
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith("NEM");
});

it("does not lock with the second half of a double-click or a held Enter", async () => {
  await render();
  await type("gold");
  await enter();
  const lock = button("Lock GOLD")!;
  await act(async () => { lock.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })); });
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
  await act(async () => { lock.dispatchEvent(held); });
  expect(held.defaultPrevented).toBe(true);
  expect(onConfirm).not.toHaveBeenCalled();
});

it("marks a drafted company, skips it by keyboard and refuses a click on it", async () => {
  await render({ takenBy: listings => listings.some(({ symbol }) => symbol === "GOLD" || symbol === "ABX.TO") ? "Marta" : null });
  await type("gold");
  expect(button("Gold.com")!.textContent).toContain("Taken by Marta");
  expect(button("Barrick")!.textContent).toContain("Taken by Marta");
  await act(async () => button("Gold.com")!.click());
  expect(button("Lock")).toBeUndefined();
  await enter(); // Enter must not fall through to the runner-up.
  expect(button("Lock")).toBeUndefined();
  await press("ArrowDown");
  expect(active()).toContain("Newmont");
  await enter();
  expect(button("Lock NEM")).toBeDefined();
});

it("blocks a typed ticker once its quote shows the company is taken", async () => {
  search = async () => Response.json({ results: [] });
  await render({ takenBy: listings => listings.some(({ name }) => name === "Alphabet Inc.") ? "Marta" : null });
  await type("GOOG");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...listing("GOOG", "Alphabet Inc."), price: 1, currency: "USD" }));
  await enter();
  expect(container.textContent).toContain("Already taken by Marta");
  expect(button("Lock GOOG")!.disabled).toBe(true);
});

it.each([
  ["fails", async () => new Response("{}", { status: 502 })],
  ["finds nothing", async () => Response.json({ results: [] })],
])("offers the typed ticker when search %s, and drops a refusal on edit", async (_, answer) => {
  search = answer;
  const error = "CASH is reserved and cannot be drafted";
  await render();
  await type(" cash ");
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => button("Use ticker CASH")!.click());
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => button("Lock CASH")!.click());
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith("CASH");
  await render({ error });
  expect(container.textContent).toContain(error);
  await type("C");
  expect(button("Use ticker C")).toBeDefined(); // One letter is too short to search, but C is a real ticker.
  await type("CASH");
  expect(container.textContent).not.toContain(error);
});
