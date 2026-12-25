import type { DraftState } from "@/components/DraftBoard";
import { pairingsForWeek } from "@/lib/gamification";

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

/** The one thing a screen reader hears; everything drawn below is hidden from it. */
function LoadingStatus() {
  return <p role="status" className="sr-only">Loading…</p>;
}

type Roster = Pick<DraftState["roster"][number], "id" | "name" | "strategy">[];
/** What the draft payload already knows about a started race. */
type SeasonDraft = Pick<DraftState, "status" | "currency" | "endAt" | "daysRemaining" | "matchupWeek" | "perPickAmount" | "shorts"> & { roster: Roster };

/** Stands in for players only the standings can name, such as the winner: a name of middling length. */
function typicalName(roster: Roster) {
  return [...roster].sort((a, b) => a.name.length - b.name.length)[Math.floor(roster.length / 2)]?.name ?? "Player";
}

/** SeasonView's banner for a running race. */
function RunningBanner({ draft }: { draft: SeasonDraft }) {
  const days = draft.daysRemaining === null ? "—" : String(draft.daysRemaining).replace(/\d/g, "0");
  return (
    <section aria-hidden className="grid gap-3 rounded-2xl bg-gray-900 p-5 tabular-nums shadow-xl sm:grid-cols-[1fr_auto] sm:items-center">
      <div>
        <Sample text="text-sm uppercase tracking-widest" pulse={PULSE_ON_DARK}>Race to year-end</Sample>
        <Sample text="mt-1 text-2xl font-black" pulse={PULSE_ON_DARK}>{`${days} days remaining`}</Sample>
      </div>
      <div className="text-left sm:text-right">
        {draft.endAt && <Sample text="font-mono text-sm" pulse={PULSE_ON_DARK}>Ends 00/00/0000, 00:00</Sample>}
        <div className="mt-2 flex flex-wrap items-center gap-2 sm:justify-end">
          <Sample text="text-xs" pulse={PULSE_ON_DARK}>Quotes updated 00:00 · auto every 5 min</Sample>
          <span className={`rounded-lg px-3 py-1.5 text-xs font-bold text-transparent select-none ${PULSE_ON_DARK}`}>Refresh prices</span>
        </div>
      </div>
    </section>
  );
}

/** FinishBanner: the result beside the podium. The podium's steps have no order yet, only their heights. */
function ResultCard({ roster, currency }: { roster: Roster; currency: string }) {
  const name = typicalName(roster);
  const steps = ["order-2 h-24", "order-1 h-16", "order-3 h-11"].slice(0, roster.length);
  return (
    <section aria-hidden className="rounded-2xl bg-gray-900 bg-[radial-gradient(circle_at_50%_0%,rgb(251_191_36/0.22),transparent_60%)] p-5 tabular-nums shadow-xl sm:p-8">
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
        <Sample text="uppercase tracking-widest" pulse={PULSE_ON_DARK}>Final result</Sample>
        <Sample text="font-mono" pulse={PULSE_ON_DARK}>Ended 00/00/0000, 00:00</Sample>
      </div>
      <div className={`mt-4 grid gap-6 ${steps.length > 1 ? "md:grid-cols-2 md:items-end" : ""}`}>
        <div className="min-w-0 md:self-center">
          <Sample text="text-3xl font-black wrap-anywhere text-balance sm:text-4xl" pulse={PULSE_ON_DARK}>{`• ${name} wins`}</Sample>
          <Sample text="mt-2 text-lg font-mono" pulse={PULSE_ON_DARK}>{`+00.00% · 00,000.00 ${currency}`}</Sample>
          {steps.length > 1 && <Sample text="mt-1 wrap-anywhere" pulse={PULSE_ON_DARK}>{`000.00 ${currency} ahead of ${name}`}</Sample>}
          <Sample text="mt-1 text-sm" pulse={PULSE_ON_DARK}>00 days in first</Sample>
        </div>
        {steps.length > 1 && (
          <div className="flex items-end justify-center gap-2">
            {steps.map((step) => {
              const [order, height] = step.split(" ");
              return (
                <div key={order} className={`min-w-0 max-w-44 flex-1 text-center ${order}`}>
                  <div className="pb-2">
                    <Sample text="text-sm font-bold leading-tight wrap-anywhere" pulse={PULSE_ON_DARK}>{name}</Sample>
                    <Sample text="font-mono text-xs" pulse={PULSE_ON_DARK}>+00.00%</Sample>
                  </div>
                  <span className={`block rounded-t-lg ${height} ${PULSE_ON_DARK}`} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

/** SeasonAwards. The API leaves out Best Short without shorts, and the matchup award before a full week. */
function AwardCards({ draft }: { draft: SeasonDraft }) {
  const name = typicalName(draft.roster);
  const awards = [
    ["Portfolio Champion", "+00.00%"],
    ["Best Pick", "AAAA · +00.00%"],
    ["Wooden Spoon", "AAAA · -00.00%"],
    ...(draft.shorts.length > 0 ? [["Best Short", "AAAA · +00.00%"]] : []),
    ["Steadiest Hands", "Lowest day-to-day volatility"],
    ...(draft.roster.length > 1 && (draft.matchupWeek ?? 0) > 1 ? [["Head-to-Head Champion", "00 points"]] : []),
  ];
  return (
    <section aria-hidden className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
      <Sample text="text-xl font-black">Season awards</Sample>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
        {awards.map(([title, detail]) => (
          <div key={title} className="rounded-lg bg-white p-3 text-center shadow-sm wrap-anywhere sm:p-4 dark:bg-gray-900">
            <Sample text="text-xs font-bold uppercase tracking-wider">{title}</Sample>
            <Sample text="mt-1 text-lg font-black leading-tight">{name}</Sample>
            <Sample text="mt-1 text-xs tabular-nums">{detail}</Sample>
          </div>
        ))}
      </div>
    </section>
  );
}

/** StandingsSection's chart: range picker while running, a heading once finished, then plot and legend. */
function ChartArea({ roster, finished }: { roster: Roster; finished: boolean }) {
  return (
    <div aria-hidden>
      {finished ? <Sample text="mb-2 text-lg font-bold">Day by day</Sample> : (
        <div className="mb-2 flex items-center justify-end gap-1">
          {["1D", "1W", "All"].map((label) => (
            <span key={label} className={`rounded-full px-3 py-1 text-xs font-bold text-transparent select-none ${PULSE}`}>{label}</span>
          ))}
        </div>
      )}
      <div className={`h-[360px] w-full rounded-xl ${PULSE}`} />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[...roster].sort((a, b) => a.id - b.id).map((player) => (
          <span key={player.id} className={`flex max-w-full items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs font-semibold text-transparent wrap-anywhere select-none ${PULSE}`}>
            <span className="h-2 w-2 shrink-0" />
            {player.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Leaderboard: the same columns and row heights. Bars, not names, as the order is not known yet. */
function LeaderboardRows({ roster, currency, finished }: { roster: Roster; currency: string; finished: boolean }) {
  const columns = `grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-3 ${finished
    ? "md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_9rem_5.5rem]"
    : "md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_6rem_9rem_5.5rem]"}`;
  const strategies = roster.some((player) => player.strategy);
  const wide = "hidden justify-end md:flex";
  return (
    <section aria-hidden className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-950/70">
      <div className={`${columns} border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs dark:border-gray-800 dark:bg-gray-900`}>
        <Line width="w-3 md:w-8" />
        <Line width="w-12" />
        <span className={wide}><Line width="w-8" /></span>
        {!finished && <span className={wide}><Line width="w-10" /></span>}
        <span className={wide}><Line width="w-10" /></span>
        <span className="flex justify-end"><Line width="w-12" /></span>
      </div>
      {roster.map((player) => (
        <div key={player.id} data-player-row className="border-b border-gray-200 last:border-b-0 dark:border-gray-800">
          <div className={`${columns} min-h-20 items-center px-4 py-3 tabular-nums md:min-h-16`}>
            <Line text="text-lg leading-6" width="w-3" />
            <span className="flex min-w-0 items-center gap-3">
              <span className={`h-3 w-3 shrink-0 rounded-full ${PULSE}`} />
              <span className="min-w-0 flex-1">
                <Line width="w-24" />
                {roster.length > 1 && <span className="md:hidden"><Line text="text-xs" width="w-20" /></span>}
                {strategies && <Line text="text-xs" width="w-32" />}
              </span>
            </span>
            <span className="flex flex-col items-end md:contents">
              <span className={wide}><Line text="text-sm" width="w-20" /></span>
              {!finished && (
                <span className="order-3 flex flex-col items-end md:order-none">
                  <Line text="text-xs md:text-sm" width="w-16" />
                  <span className="hidden md:block"><Line text="text-xs" width="w-12" /></span>
                </span>
              )}
              <Sample text="font-mono text-xs font-semibold text-right md:text-sm">{`00,000.00 ${currency}`}</Sample>
              <span className="flex justify-end"><Line width="w-16" /></span>
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}

/** ShortResults: a title, one line, and a card per short. */
function ShortCards({ draft, finished }: { draft: SeasonDraft; finished: boolean }) {
  const { shorts, roster, currency } = draft;
  if (shorts.length === 0) return null;
  const nameOf = (id: number | null) => roster.find((player) => player.id === id)?.name;
  return (
    <section aria-hidden className="rounded-xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-900 dark:bg-rose-950/30">
      <Sample text="text-lg font-bold">Shorts</Sample>
      <Sample text="mb-3 text-sm">
        {`0 of ${shorts.length} ${finished ? "made" : "making"} money. Each can win or lose up to ${draft.perPickAmount.toLocaleString()} ${currency}.`}
      </Sample>
      <div className="grid gap-2 md:grid-cols-2">
        {shorts.map((short) => (
          <div key={short.playerId} data-short className="min-w-0 rounded-lg bg-white p-3 text-sm tabular-nums dark:bg-gray-900">
            <Sample text="font-semibold wrap-anywhere">
              {`• ${nameOf(short.playerId) ?? "A player"} shorted ${short.targetPlayerId === null ? "a rival" : `• ${nameOf(short.targetPlayerId) ?? "A player"}`}’s pick`}
            </Sample>
            <div className="mt-2 flex items-center gap-3">
              <span className={`size-[34px] shrink-0 rounded-xl ${PULSE}`} />
              <span className="min-w-0 flex-1">
                <Line width="w-14" />
                <Line text="text-xs" width="w-28" />
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <Line width="w-16" />
                <Line text="text-xs" width="w-12" />
              </span>
            </div>
            <div className={`mt-2 h-1.5 rounded-full ${PULSE}`} />
            <Line text="mt-1 text-xs" width="w-32" />
          </div>
        ))}
      </div>
    </section>
  );
}

/** SeasonPanels: this week's fixtures, from the schedule the standings API uses, and the match points. */
function MatchPanels({ draft, finished }: { draft: SeasonDraft; finished: boolean }) {
  const { roster } = draft;
  const week = draft.matchupWeek ?? 0;
  const pairs = week > 0 ? pairingsForWeek(roster, week) : [];
  const playing = new Set(pairs.flat().map(({ id }) => id));
  const byes = pairs.length > 0 ? roster.filter(({ id }) => !playing.has(id)) : [];
  const state = finished ? "Race ended mid-week, no points" : "Still being played";
  const side = (name: string, align = "") => (
    <span className={`min-w-0 wrap-anywhere ${align}`}>
      <Placeholder>{name}</Placeholder>
      <small className="block font-mono"><Placeholder>+0.00%</Placeholder></small>
    </span>
  );
  return (
    <div aria-hidden className="grid gap-4 lg:grid-cols-2">
      <section className="min-w-0 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Sample text="text-lg font-bold">Weekly head-to-head</Sample>
          {week > 1 && (
            <div className="flex items-center gap-1 text-sm">
              <span className={`h-9 w-9 rounded-lg ${PULSE}`} />
              {/* A real select, as its width decides whether this row wraps on a phone. */}
              <span className={`rounded-lg ${PULSE}`}>
                <select disabled tabIndex={-1} className="invisible block h-9 border px-2 font-semibold tabular-nums"><option>Week {week}</option></select>
              </span>
              <span className={`h-9 w-9 rounded-lg ${PULSE}`} />
            </div>
          )}
        </div>
        <Sample text="mt-1 mb-3 text-sm tabular-nums">
          {pairs.length === 0 ? "3 points for a win, 1 for a draw" : `${week > 1 ? "" : "Week 1 · "}00/00 – 00/00 · ${state}`}
        </Sample>
        <div className="space-y-2">
          {pairs.length === 0 && <Sample text="text-sm">Fixtures appear after the race starts.</Sample>}
          {pairs.map(([a, b]) => (
            <div key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-gray-50 p-3 text-sm tabular-nums dark:bg-gray-900">
              {side(a.name)}
              <Sample text="text-xs font-bold">VS</Sample>
              {side(b.name, "text-right")}
            </div>
          ))}
          {byes.map((player) => (
            <div key={player.id} className="rounded-lg border border-dashed border-gray-200 px-3 py-2 dark:border-gray-700">
              <Sample text="text-sm wrap-anywhere">{`${player.name} has no opponent this week`}</Sample>
            </div>
          ))}
        </div>
      </section>
      <section className="min-w-0 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
        <Sample text="text-lg font-bold">Match points</Sample>
        <Sample text="text-sm">3 for a win, 1 for a draw, full weeks only</Sample>
        <div className="mt-3 space-y-2 text-sm tabular-nums">
          {roster.map((player) => (
            <div key={player.id} className="flex items-center gap-3">
              <span className="w-5"><Line width="w-3" /></span>
              <span className="min-w-0 flex-1 font-semibold wrap-anywhere"><Placeholder>{player.name}</Placeholder></span>
              <span className="shrink-0"><Placeholder>0W 0D 0L</Placeholder></span>
              <span className="flex w-8 justify-end"><Line width="w-5" /></span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** The season area while the draft payload is in but the standings are not. Same order as SeasonView. */
export function SeasonSkeleton({ draft }: { draft: SeasonDraft }) {
  const { roster, currency } = draft;
  const finished = draft.status === "finished";
  const chart = <ChartArea roster={roster} finished={finished} />;
  return (
    <>
      <LoadingStatus />
      {finished ? (
        <>
          <ResultCard roster={roster} currency={currency} />
          <AwardCards draft={draft} />
          <div aria-hidden className="mb-2 text-lg font-bold"><Placeholder>Final standings</Placeholder></div>
        </>
      ) : <><RunningBanner draft={draft} />{chart}</>}
      <LeaderboardRows roster={roster} currency={currency} finished={finished} />
      <ShortCards draft={draft} finished={finished} />
      <MatchPanels draft={draft} finished={finished} />
      {finished && chart}
    </>
  );
}

/**
 * The whole page before the first draft payload. The race could be in any phase, so this shows
 * only what they all share, the header card, and says nothing about what comes below it.
 */
export function PageSkeleton() {
  return (
    <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 p-4 sm:p-8">
      <LoadingStatus />
      <header aria-hidden className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/70 bg-white/75 p-4 shadow-sm backdrop-blur dark:border-white/10 dark:bg-gray-950/65 sm:p-5">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.22em] text-indigo-600 dark:text-indigo-400">Office stock league</p>
          <Line text="text-2xl" width="w-56" />
          <Line text="text-sm" width="w-40" />
        </div>
        {/* 38px is a bordered header button, the tallest thing on this side in most phases. */}
        <div className="flex items-center gap-3">
          <span className={`h-[38px] w-20 rounded ${PULSE}`} />
          <span className={`h-[38px] w-24 rounded ${PULSE}`} />
        </div>
      </header>
      <div aria-hidden className="flex min-h-48 flex-col items-center justify-center gap-4 rounded-2xl border border-gray-200/70 bg-white/50 p-8 dark:border-white/10 dark:bg-gray-950/40">
        <span className="flex gap-2">
          {["", "[animation-delay:200ms]", "[animation-delay:400ms]"].map((delay) => (
            <span key={delay} className={`h-2.5 w-2.5 rounded-full bg-indigo-500 motion-safe:animate-pulse dark:bg-indigo-400 ${delay}`} />
          ))}
        </span>
        <p className="text-sm font-semibold text-gray-500 dark:text-gray-400">Opening the league…</p>
      </div>
    </main>
  );
}
