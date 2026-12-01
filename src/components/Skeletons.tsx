import { matchupThrough, matchupWeek, pairingsForWeek } from "@/lib/gamification";

// Placeholders mirror the real layout's wrappers, padding, and text styles so
// the page does not jump when data arrives.
//
// - `Line` is a bar inside a block with the real text's font classes, so it
//   takes exactly that text's line height. Use it where the text cannot wrap.
// - `Placeholder` and `Sample` render invisible sample copy (a player name,
//   "00,000.00 USD") over a pulse, so they wrap and shrink like the real copy.

const PULSE = "motion-safe:animate-pulse bg-gray-200/80 dark:bg-gray-800/70";
/** For placeholders on the dark race banner. */
const PULSE_ON_DARK = "motion-safe:animate-pulse bg-white/15";

function Pulse({ className = "" }: { className?: string }) {
  return <div className={`${PULSE} rounded-xl ${className}`} />;
}

/** A one-line bar. `text` takes the real text's font classes. */
function Line({ text = "", width, pulse = PULSE }: { text?: string; width: string; pulse?: string }) {
  return (
    <span className={`block ${text}`}>
      <span className={`inline-block h-[0.7em] max-w-full rounded align-middle ${pulse} ${width}`} />
    </span>
  );
}

/** Inline sample copy, hidden behind a pulse, that wraps where the real copy will. */
export function Placeholder({ children, pulse = PULSE }: { children: string; pulse?: string }) {
  return <span aria-hidden className={`rounded box-decoration-clone text-transparent select-none ${pulse}`}>{children}</span>;
}

/** A block of sample copy. `text` takes the real text's font classes. */
function Sample({ text = "", children, pulse = PULSE }: { text?: string; children: string; pulse?: string }) {
  return (
    <span className={`block ${text}`}>
      <Placeholder pulse={pulse}>{children}</Placeholder>
    </span>
  );
}

type RaceDates = { startedAt: string | null; finishedAt: string | null; endAt: string | null };
const toDate = (iso: string | null) => (iso ? new Date(iso) : null);

/** Zeros with as many digits as the days remaining, computed like the standings API. */
function daysPlaceholder(endAt: string | null) {
  if (!endAt) return "—";
  const days = Math.max(0, Math.ceil((Date.parse(endAt) - Date.now()) / 86_400_000));
  return String(days).replace(/\d/g, "0");
}

/** This week's fixtures and week number, from the same schedule the standings API uses. */
function currentFixtures(roster: { id: number; name: string }[], race: RaceDates) {
  const startedAt = toDate(race.startedAt);
  if (!startedAt) return { week: 1, pairs: [] };
  const week = matchupWeek(startedAt, matchupThrough(toDate(race.finishedAt), toDate(race.endAt)));
  const pairs = pairingsForWeek(roster, week);
  // SeasonPanels shows `currentWeek || 1`, and currentWeek is 0 when there are no fixtures.
  return { week: pairs.length > 0 ? week : 1, pairs };
}

/** Used before the draft payload, and so the roster, has arrived. */
const DEFAULT_ROSTER = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: "Player name" }));

type SeasonSkeletonProps = {
  /** The race roster from the draft payload; sizes the legend, leaderboard, and panels. */
  roster?: { id: number; name: string }[];
  currency?: string;
  /** Race dates from the draft payload: size the days placeholder and pick this week's fixtures. */
  race?: RaceDates;
  /** The quote controls and range picker only render while the race is running. */
  status?: "running" | "finished";
};

/** Placeholder for the season area (banner, chart, leaderboard, panels) while standings load. */
export function SeasonSkeleton({ roster = DEFAULT_ROSTER, currency = "USD", race = { startedAt: null, finishedAt: null, endAt: null }, status = "running" }: SeasonSkeletonProps) {
  const running = status === "running";
  const fixtures = currentFixtures(roster, race);
  return (
    <>
      <p role="status" className="sr-only">Loading standings…</p>

      {/* Race banner: same grid and copy shapes as the real section in page.tsx. */}
      <section className="grid gap-3 rounded-2xl bg-gray-900 p-5 tabular-nums shadow-xl sm:grid-cols-[1fr_auto] sm:items-center" aria-hidden>
        <div>
          <Sample text="text-sm uppercase tracking-widest" pulse={PULSE_ON_DARK}>
            {running ? "Race to year-end" : "Final standings"}
          </Sample>
          <Sample text="mt-1 text-2xl font-black" pulse={PULSE_ON_DARK}>
            {running ? `${daysPlaceholder(race.endAt)} days remaining` : "The market has closed on this race."}
          </Sample>
        </div>
        <div className="text-left sm:text-right">
          <Sample text="font-mono text-sm" pulse={PULSE_ON_DARK}>Ends 00/00/0000, 00:00</Sample>
          {running && (
            <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
              <Sample text="text-xs" pulse={PULSE_ON_DARK}>Quotes updated 00:00 · auto every 5 min</Sample>
              <span className={`rounded-lg px-3 py-1.5 text-xs font-bold text-transparent select-none ${PULSE_ON_DARK}`}>Refresh prices</span>
            </div>
          )}
        </div>
      </section>

      {/* Chart: range picker, 360px plot, and the legend chips from Chart.tsx. */}
      <div aria-hidden>
        {running && (
          <div className="mb-2 flex items-center justify-end gap-1">
            {["1D", "1W", "All"].map((label) => (
              <span key={label} className={`rounded-full px-3 py-1 text-xs font-bold text-transparent select-none ${PULSE}`}>{label}</span>
            ))}
          </div>
        )}
        <Pulse className="h-[360px] w-full" />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {roster.map((player, i) => (
            <span key={i} className={`flex max-w-full items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs font-semibold text-transparent wrap-anywhere select-none ${PULSE}`}>
              <span className="h-2 w-2 shrink-0" />
              {player.name}
            </span>
          ))}
        </div>
      </div>

      {/* Leaderboard: column header plus a two-line row per player, as in Leaderboard.tsx. */}
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-950/70" aria-hidden>
        <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] sm:grid-cols-[2.5rem_1fr_auto_auto] gap-3 border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs dark:border-gray-800 dark:bg-gray-900">
          <Line width="w-8" />
          <Line width="w-12" />
          <span className="hidden sm:block"><Line width="w-10" /></span>
          <span className="flex w-20 justify-end"><Line width="w-12" /></span>
        </div>
        {roster.map((_, i) => (
          <div key={i} className="border-b border-gray-200 last:border-b-0 dark:border-gray-800">
            <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] sm:grid-cols-[2.5rem_1fr_auto_auto] items-center gap-3 p-4">
              <Line text="text-lg" width="w-4" />
              <span className="flex min-w-0 items-center gap-3">
                <span className={`h-3 w-3 shrink-0 rounded-full ${PULSE}`} />
                <span className="min-w-0 flex-1">
                  <Line width="w-32" />
                  <Line text="text-xs" width="w-20" />
                </span>
              </span>
              <span className="flex flex-col items-end sm:contents">
                <Sample text="font-mono text-xs sm:text-sm">{`00,000.00 ${currency}`}</Sample>
                <span className="flex w-20 justify-end"><Line width="w-16" /></span>
              </span>
            </div>
          </div>
        ))}
      </section>

      {/* Season panels: weekly head-to-head and the match points table, as in SeasonPanels.tsx. */}
      <div className="grid gap-4 lg:grid-cols-2" aria-hidden>
        <section className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
          <Sample text="text-lg font-bold">Weekly head-to-head</Sample>
          <Sample text="mb-3 text-sm tabular-nums">{`Week ${fixtures.week} · 3 points for a win, 1 for a draw`}</Sample>
          <div className="space-y-2">
            {fixtures.pairs.length === 0 ? (
              <Sample text="text-sm">Fixtures appear after the race starts.</Sample>
            ) : (
              fixtures.pairs.map(([a, b], i) => (
                <div key={i} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-900">
                  <span className="min-w-0 wrap-anywhere"><Placeholder>{a.name}</Placeholder><small className="block font-mono"><Placeholder>+0.00%</Placeholder></small></span>
                  <Sample text="text-xs font-bold">VS</Sample>
                  <span className="min-w-0 text-right wrap-anywhere"><Placeholder>{b.name}</Placeholder><small className="block font-mono"><Placeholder>+0.00%</Placeholder></small></span>
                </div>
              ))
            )}
          </div>
        </section>
        <section className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
          <Sample text="text-lg font-bold">Match points</Sample>
          <div className="mt-3 space-y-2 text-sm">
            {roster.map((player, i) => (
              <div key={i} className="flex items-center gap-3">
                <span className="w-5"><Line width="w-3" /></span>
                <span className="min-w-0 flex-1 font-semibold wrap-anywhere"><Placeholder>{player.name}</Placeholder></span>
                <Placeholder>0W 0D 0L</Placeholder>
                <span className="flex w-8 justify-end"><Line width="w-5" /></span>
              </div>
            ))}
          </div>
        </section>
        {!running && (
          // A full season earns all five awards. A race that finishes before
          // there is enough history for the volatility or matchup awards shows fewer.
          <section className="rounded-xl border border-gray-200 p-4 lg:col-span-2 dark:border-gray-700">
            <Sample text="text-xl font-black">Season awards</Sample>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* The last title, "Head-to-Head Champion", wraps in the 4-column grid. */}
              {[0, 1, 2, 3, 4].map((i) => <Pulse key={i} className={`h-[132px] rounded-lg ${i === 4 ? "lg:h-[156px]" : ""}`} />)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

/**
 * Full-page placeholder shown before the first draft payload arrives. It
 * cannot know the roster, race status, or login state yet, so it assumes five
 * players, a running race, and a logged-out visitor.
 */
export function PageSkeleton() {
  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 p-4 sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/70 bg-white/75 p-4 shadow-sm backdrop-blur dark:border-white/10 dark:bg-gray-950/65 sm:p-5" aria-hidden>
        <div className="min-w-0">
          <Line text="mb-1 text-xs" width="w-36" />
          <Line text="text-2xl" width="w-56" />
          <Line text="text-sm" width="w-52" />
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
