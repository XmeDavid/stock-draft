// Placeholders mirror the real layout's wrappers, padding, and text styles so
// the page does not jump when data arrives. Each `Line` sits inside a block
// with the same font classes as the text it stands in for, so it takes exactly
// that text's line height.

const PULSE = "animate-pulse bg-gray-200/80 dark:bg-gray-800/70";
/** For placeholders on the dark race banner. */
const PULSE_ON_DARK = "animate-pulse bg-white/15";

function Pulse({ className = "" }: { className?: string }) {
  return <div className={`${PULSE} rounded-xl ${className}`} />;
}

/** One line of placeholder text. `text` takes the real text's font classes. */
function Line({ text = "", width, pulse = PULSE }: { text?: string; width: string; pulse?: string }) {
  return (
    <span className={`block ${text}`}>
      <span className={`inline-block h-[0.7em] max-w-full rounded align-middle ${pulse} ${width}`} />
    </span>
  );
}

/**
 * Placeholder for copy whose length is known, such as a fixed heading. The
 * invisible sample text wraps exactly where the real copy will.
 */
function Sample({ text = "", children, pulse = PULSE }: { text?: string; children: string; pulse?: string }) {
  return (
    <span className={`block ${text}`}>
      <span className={`rounded box-decoration-clone text-transparent ${pulse}`}>{children}</span>
    </span>
  );
}

/** Guess used before the draft payload (and so the roster) has arrived. */
const DEFAULT_PLAYER_COUNT = 5;

type SeasonSkeletonProps = {
  /** Number of players in the race; sizes the legend, leaderboard, and panels. */
  playerCount?: number;
  /** The quote controls and range picker only render while the race is running. */
  status?: "running" | "finished";
};

/** Placeholder for the season area (banner, chart, leaderboard, panels) while standings load. */
export function SeasonSkeleton({ playerCount = DEFAULT_PLAYER_COUNT, status = "running" }: SeasonSkeletonProps) {
  const players = Array.from({ length: Math.max(1, playerCount) }, (_, i) => i);
  const matchups = players.slice(0, Math.floor(players.length / 2));
  const running = status === "running";
  return (
    <>
      {/* Race banner: same grid as the real section in page.tsx. */}
      <section className="grid gap-3 rounded-2xl bg-gray-900 p-5 shadow-xl sm:grid-cols-[1fr_auto] sm:items-center" aria-hidden>
        <div>
          <Line text="text-sm" width="w-32" pulse={PULSE_ON_DARK} />
          <Sample text="mt-1 text-2xl font-black" pulse={PULSE_ON_DARK}>
            {running ? "00 days remaining" : "The market has closed on this race."}
          </Sample>
        </div>
        <div className="text-left sm:text-right">
          <Line text="font-mono text-sm" width="w-44" pulse={PULSE_ON_DARK} />
          {running && (
            <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
              <Line text="text-xs" width="w-60" pulse={PULSE_ON_DARK} />
              <span className={`inline-block h-7 w-28 rounded-lg ${PULSE_ON_DARK}`} />
            </div>
          )}
        </div>
      </section>

      {/* Chart: range picker, 360px plot, and one legend chip per player. */}
      <div aria-hidden>
        {running && (
          <div className="mb-2 flex items-center justify-end gap-1">
            {[0, 1, 2].map((i) => <span key={i} className={`inline-block h-6 w-10 rounded-full ${PULSE}`} />)}
          </div>
        )}
        <Pulse className="h-[360px] w-full" />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {players.map((i) => <span key={i} className={`inline-block h-[26px] w-24 rounded-full ${PULSE}`} />)}
        </div>
      </div>

      {/* Leaderboard: column header plus a two-line row per player. */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-950/70" aria-hidden>
        <div className="grid grid-cols-[2.5rem_1fr_auto_auto] gap-3 border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs dark:border-gray-800 dark:bg-gray-900">
          <Line width="w-8" />
          <Line width="w-12" />
          <Line width="w-10" />
          <span className="flex w-20 justify-end"><Line width="w-12" /></span>
        </div>
        {players.map((i) => (
          <div key={i} className="border-b border-gray-200 last:border-b-0 dark:border-gray-800">
            <div className="grid grid-cols-[2.5rem_1fr_auto_auto] items-center gap-3 p-4">
              <Line text="text-lg" width="w-4" />
              <span className="flex min-w-0 items-center gap-3">
                <span className={`h-3 w-3 shrink-0 rounded-full ${PULSE}`} />
                <span className="min-w-0 flex-1">
                  <Line width="w-32" />
                  <Line text="text-xs" width="w-20" />
                </span>
              </span>
              <Line text="text-sm" width="w-28" />
              <span className="flex w-20 justify-end"><Line width="w-16" /></span>
            </div>
          </div>
        ))}
      </section>

      {/* Season panels: weekly head-to-head and the match points table. */}
      <div className="grid gap-4 lg:grid-cols-2" aria-hidden>
        <section className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
          <Line text="text-lg" width="w-44" />
          <Line text="mb-3 text-sm" width="w-60" />
          <div className="space-y-2">
            {matchups.length === 0 ? (
              <Line text="text-sm" width="w-56" />
            ) : (
              matchups.map((i) => (
                <div key={i} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-900">
                  <span><Line width="w-24" /><small className="block"><Line width="w-12" /></small></span>
                  <Line text="text-xs" width="w-5" />
                  <span className="flex flex-col items-end"><Line width="w-24" /><small className="block"><Line width="w-12" /></small></span>
                </div>
              ))
            )}
          </div>
        </section>
        <section className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
          <Line text="text-lg" width="w-32" />
          <div className="mt-3 space-y-2 text-sm">
            {players.map((i) => (
              <div key={i} className="flex items-center gap-3">
                <span className="w-5"><Line width="w-3" /></span>
                <span className="flex-1"><Line width="w-28" /></span>
                <Line width="w-16" />
                <span className="flex w-8 justify-end"><Line width="w-5" /></span>
              </div>
            ))}
          </div>
        </section>
        {!running && (
          <section className="rounded-xl border border-gray-200 p-4 lg:col-span-2 dark:border-gray-700">
            <Line text="text-xl" width="w-40" />
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Five awards; the last title, "Head-to-Head Champion", wraps in the 4-column grid. */}
              {[0, 1, 2, 3, 4].map((i) => <Pulse key={i} className={`h-[132px] rounded-lg ${i === 4 ? "lg:h-[156px]" : ""}`} />)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

/** Full-page placeholder shown before the first draft payload arrives. */
export function PageSkeleton() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8" aria-busy>
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/70 bg-white/75 p-4 shadow-sm backdrop-blur dark:border-white/10 dark:bg-gray-950/65 sm:p-5" aria-hidden>
        <div className="min-w-0">
          <Line text="mb-1 text-xs" width="w-36" />
          <Line text="text-2xl" width="w-56" />
          <Line text="text-sm" width="w-64" />
        </div>
        <div className="flex items-center gap-3">
          <span className={`inline-block h-9 w-20 rounded ${PULSE}`} />
          <span className={`inline-block h-9 w-24 rounded ${PULSE}`} />
        </div>
      </header>
      <SeasonSkeleton />
    </main>
  );
}
