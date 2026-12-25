/**
 * Runs `task` every `intervalMs` until the returned function is called. A hidden tab
 * skips its turns unless `whileHidden` is set. Either way a tab that is shown again
 * catches up at once: browsers slow the timers of hidden tabs down to one a minute.
 */
export function pollEvery(task: () => unknown, intervalMs: number, { whileHidden = false } = {}): () => void {
  let lastRun = Date.now();
  const run = () => { lastRun = Date.now(); void task(); };
  const timer = window.setInterval(() => { if (whileHidden || !document.hidden) run(); }, intervalMs);
  const onVisibility = () => { if (!document.hidden && Date.now() - lastRun >= intervalMs) run(); };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 15_000;

/** Runs `task` until it succeeds once, waiting longer each time, but trying at once when the network or the tab is back. */
export function retryUntilDone(task: () => Promise<unknown>, onFailure: (cause: unknown) => void): () => void {
  let stopped = false;
  let delay = FIRST_RETRY_MS;
  let timer: number | undefined;
  const attempt = async () => {
    timer = undefined;
    try {
      await task();
      stop();
    } catch (cause) {
      if (stopped) return;
      onFailure(cause);
      timer = window.setTimeout(attempt, delay);
      delay = Math.min(delay * 2, LAST_RETRY_MS);
    }
  };
  const tryNow = () => {
    if (timer === undefined || document.hidden) return;
    window.clearTimeout(timer);
    void attempt();
  };
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    window.removeEventListener("online", tryNow);
    document.removeEventListener("visibilitychange", tryNow);
  };
  window.addEventListener("online", tryNow);
  document.addEventListener("visibilitychange", tryNow);
  void attempt();
  return stop;
}
