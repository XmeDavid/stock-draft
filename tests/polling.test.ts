// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pollEvery, retryUntilDone } from "@/lib/polling";

let hidden = false;
const show = (visible: boolean) => {
  hidden = !visible;
  document.dispatchEvent(new Event("visibilitychange"));
};
beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("does not poll in a hidden tab and catches up once when it is shown", () => {
  const task = vi.fn();
  const stop = pollEvery(task, 60_000);
  vi.advanceTimersByTime(60_000);
  expect(task).toHaveBeenCalledTimes(1);
  show(false);
  vi.advanceTimersByTime(600_000);
  expect(task).toHaveBeenCalledTimes(1);
  show(true);
  expect(task).toHaveBeenCalledTimes(2);
  show(false);
  show(true);
  expect(task).toHaveBeenCalledTimes(2);
  stop();
  vi.advanceTimersByTime(600_000);
  show(true);
  expect(task).toHaveBeenCalledTimes(2);
});

it("keeps a draft poll running in a hidden tab, so nobody misses their turn", () => {
  const task = vi.fn();
  const stop = pollEvery(task, 2_000, { whileHidden: true });
  show(false);
  vi.advanceTimersByTime(10_000);
  expect(task).toHaveBeenCalledTimes(5);
  stop();
});

it("retries a failed load until it works, then stops", async () => {
  const task = vi.fn().mockRejectedValue(new Error("offline"));
  const failed = vi.fn();
  retryUntilDone(task, failed);
  await vi.advanceTimersByTimeAsync(2_000 + 4_000 + 8_000 + 15_000);
  expect(task).toHaveBeenCalledTimes(5);
  task.mockResolvedValue(undefined);
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(task).toHaveBeenCalledTimes(6);
  expect(failed).toHaveBeenCalledTimes(5);
});

it("stops retrying when it is no longer wanted", async () => {
  const task = vi.fn().mockRejectedValue(new Error("offline"));
  const failed = vi.fn();
  const stop = retryUntilDone(task, failed);
  stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(task).toHaveBeenCalledTimes(1);
  expect(failed).not.toHaveBeenCalled();
});
