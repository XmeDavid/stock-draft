import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import StockPicker from "@/components/StockPicker";

it("does not show a lock error before this picker has tried to lock anything", () => {
  const html = renderToStaticMarkup(createElement(StockPicker, { onConfirm: () => {}, error: "CASH is reserved and cannot be drafted" }));
  expect(html).not.toContain("CASH is reserved");
});
