// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import StockPicker from "@/components/StockPicker";

it("does not show a lock error before this picker has tried to lock anything", () => {
  const html = renderToStaticMarkup(createElement(StockPicker, { onConfirm: () => {}, error: "CASH is reserved and cannot be drafted" }));
  expect(html).not.toContain("CASH is reserved");
});

it("submits a typed ticker without a lookup and clears its refusal on edit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  const onConfirm = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  const error = "CASH is reserved and cannot be drafted";
  const render = (error?: string) => act(() => root.render(createElement(StockPicker, { onConfirm, error })));
  const type = (text: string) => act(() => {
    const input = container.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await render();
    await type(" cash ");
    await act(() => container.querySelector("input")!.form!.requestSubmit());
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("CASH");
    expect(fetch).not.toHaveBeenCalled();
    await render(error);
    expect(container.textContent).toContain(error);
    await type("C");
    await type("CASH");
    expect(container.textContent).not.toContain(error);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
