/**
 * The race's own numbers. A missing field is not known (yet), and the text then stays general.
 * The two draft times are null in an untimed draft.
 */
export type RaceRules = {
  currency?: string;
  picksPerPlayer?: number;
  perPickAmount?: number;
  draftBankSeconds?: number | null;
  overtimeShotSeconds?: number | null;
};

type GameRulesProps = RaceRules & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** 45 → "45 seconds", 90 → "90 seconds", 420 → "7 minutes", 450 → "7 minutes 30 seconds". */
export function formatDuration(seconds: number): string {
  const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? "" : "s"}`;
  if (seconds < 120 && seconds !== 60) return unit(seconds, "second");
  const rest = seconds % 60;
  return unit(Math.floor(seconds / 60), "minute") + (rest ? ` ${unit(rest, "second")}` : "");
}

function clockStep(bank: number | null | undefined, shot: number | null | undefined) {
  if (bank === null) {
    return { title: "Take your time", body: "This draft is untimed. Everyone picks in snake order, and a turn lasts until the pick is made." };
  }
  const allowance = bank === undefined
    ? "In a timed draft you get one time bank for all your picks, and only the player on the clock spends time."
    : `You get ${formatDuration(bank)} for all your picks together, and only the player on the clock spends time.`;
  const overtime = shot == null ? "" : ` Each overtime turn lasts up to ${formatDuration(shot)}.`;
  return {
    title: "Share one time bank across your picks",
    body: `${allowance} If it runs out, you miss that pick and skip your remaining snake turns. You finish your portfolio in overtime, after the on-time players.${overtime}`,
  };
}

export default function GameRules({
  currency,
  picksPerPlayer,
  perPickAmount,
  draftBankSeconds,
  overtimeShotSeconds,
  open,
  onOpenChange,
}: GameRulesProps) {
  const money = (value: number) =>
    `${value.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${currency}`;
  const known = currency !== undefined && picksPerPlayer !== undefined && perPickAmount !== undefined;
  const picks = picksPerPlayer === undefined ? null : `${picksPerPlayer} ${picksPerPlayer === 1 ? "pick" : "picks"}`;

  const steps = [
    {
      title: "Join the race",
      body: "Use the shared invite code to create your player account. The code only gets you in—you choose your own username and password.",
    },
    {
      title: "Draft your portfolio",
      body: `The order is randomized, then snakes back and forth. ${known
        ? `You make ${picks} worth ${money(perPickAmount)} each, for ${money(picksPerPlayer * perPickAmount)} of virtual starting capital.`
        : "Everyone makes the same number of picks, each worth the same amount of virtual money."}`,
    },
    clockStep(draftBankSeconds, overtimeShotSeconds),
    {
      title: "Every pick is unique",
      body: "Choose stocks, ETFs, or crypto available through Yahoo Finance. Once an asset has been drafted, nobody can draft it again. For a company, that includes its other listings and share classes.",
    },
    {
      title: "Back one MVP",
      body: "After the draft, privately choose one of your picks as MVP. Its profit or loss counts double, but that position can never score below zero. Once locked, it cannot be changed.",
    },
    {
      title: "New in 2027: short a rival’s pick",
      body: `Privately lock one other player’s pick. Several players may short the same pick. A short starts at zero and adds only profit or loss to your score. A price drop earns you money; a rise costs you money. Both are capped at ${known ? money(perPickAmount) : "the value of one pick"}. Everyone’s MVP and short reveal together once all choices are locked.`,
    },
    {
      title: "Hold until the finish",
      body: "Entry prices lock when the race starts. There is no trading or rebalancing; the leaderboard follows live quotes and records daily history.",
    },
    {
      title: "Highest value wins",
      body: "At the race deadline, one final snapshot is taken. The player with the highest total portfolio value, MVP and short included, wins.",
    },
  ];

  return (
    <section id="rules" aria-label="Game rules" className="scroll-mt-4">
      <details
        open={open}
        onToggle={(event) => onOpenChange(event.currentTarget.open)}
        className="group overflow-hidden rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 via-white to-emerald-50 shadow-sm dark:border-indigo-900/70 dark:from-indigo-950/40 dark:via-gray-950 dark:to-emerald-950/30"
      >
        <summary className="flex cursor-pointer list-none items-center gap-4 p-4 marker:content-none sm:p-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-xl text-white shadow-sm" aria-hidden="true">
            ♟
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold uppercase tracking-[0.2em] text-indigo-600 dark:text-indigo-400">
              New here?
            </span>
            <span className="mt-0.5 block text-lg font-black">How the game works</span>
            <span className="mt-1 hidden text-sm text-gray-600 dark:text-gray-300 sm:block">
              {picks && `${picks} · `}snake draft · one MVP · one secret short · highest value wins
            </span>
          </span>
          <span className="rounded-full border border-indigo-200 bg-white/70 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:border-indigo-800 dark:bg-gray-900/70 dark:text-indigo-300">
            {open ? "Hide rules" : "View rules"}
          </span>
          <span
            aria-hidden="true"
            className="text-xl text-indigo-500 transition-transform duration-200 group-open:rotate-180"
          >
            ⌄
          </span>
        </summary>

        <div className="space-y-5 border-t border-indigo-100 p-4 dark:border-indigo-900/70 sm:p-6">
          <p className="max-w-2xl text-sm text-gray-600 dark:text-gray-300">
            Build a virtual buy-and-hold portfolio, follow it through the race, and finish ahead of your friends.
          </p>

          <ol className="grid gap-3 sm:grid-cols-2">
            {steps.map((step, index) => (
              <li
                key={step.title}
                className="flex gap-3 rounded-xl border border-white/80 bg-white/80 p-4 dark:border-white/10 dark:bg-gray-900/75"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-black text-white">
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-bold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-gray-600 dark:text-gray-300">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <p className="rounded-xl bg-gray-900 px-4 py-3 text-sm text-gray-200">
            This is a game using virtual money—no real trades are placed, and nothing here is investment advice.
          </p>
        </div>
      </details>
    </section>
  );
}
