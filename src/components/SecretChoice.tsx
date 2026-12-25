"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import AssetLogo from "@/components/AssetLogo";
import type { DraftPick } from "@/components/DraftBoard";

/** Some logos are white on transparent; a hairline shadow keeps them visible on their white tile. */
export const LOGO_EDGE = "[&_img]:drop-shadow-[0_0_1px_rgb(0_0_0/0.55)]";

export type ChoiceGroup = { id: number; name?: string; color: string; picks: DraftPick[] };

const TONES = {
  mvp: {
    glyph: "★", section: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40",
    card: "border-amber-300 dark:border-amber-800", chosen: "border-amber-600 ring-2 ring-amber-500 dark:border-amber-400",
    box: "border-amber-500", button: "bg-amber-800 hover:bg-amber-900",
  },
  short: {
    glyph: "▼", section: "border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/30",
    card: "border-rose-200 dark:border-rose-900", chosen: "border-rose-600 ring-2 ring-rose-500 dark:border-rose-400",
    box: "border-rose-500", button: "bg-rose-800 hover:bg-rose-900",
  },
};
type Tone = keyof typeof TONES;

/** One secret: choose a card, confirm it in the page, then it stays sealed unless its owner peeks. */
export default function SecretChoice({ tone, title, explain, groups, sealed, sealedLabel, question, onLock, error }: {
  tone: Tone;
  title: string;
  explain: string;
  groups: ChoiceGroup[];
  /** The locked choice, once there is one. */
  sealed: { symbol: string; label: string; name: string; logoUrl: string } | null;
  sealedLabel: string;
  question: (pick: DraftPick) => string;
  onLock?: (symbol: string) => void | Promise<void>;
  error?: string;
}) {
  const lockedHere = useRef(false);
  // The confirm button disappears with the choice, so keep the keyboard where the player was.
  const attachSealed = useCallback((node: HTMLDivElement | null) => {
    if (node && lockedHere.current) node.focus({ preventScroll: true });
  }, []);
  const { glyph, section } = TONES[tone];
  return (
    <section id={`secret-${tone}`} className={`min-w-0 scroll-mt-4 rounded-2xl border p-4 ${section}`}>
      <h3 className="font-bold"><span aria-hidden="true">{glyph} </span>{title}</h3>
      <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">{explain}</p>
      {sealed ? <Sealed ref={attachSealed} asset={sealed} label={sealedLabel} />
        : onLock && <Chooser tone={tone} groups={groups} question={question} error={error}
          onLock={async (symbol) => { lockedHere.current = true; await onLock(symbol); }} />}
    </section>
  );
}

function Chooser({ tone, groups, question, onLock, error }: {
  tone: Tone; groups: ChoiceGroup[]; question: (pick: DraftPick) => string; onLock: (symbol: string) => Promise<void>; error?: string;
}) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const chosenCard = useRef<HTMLButtonElement | null>(null);
  const style = TONES[tone];
  const pick = groups.flatMap((group) => group.picks).find(({ pickIndex }) => pickIndex === chosen);
  // Focus the question, not its button: a double tap or a held Enter must never lock anything.
  const focusQuestion = useCallback((node: HTMLDivElement | null) => node?.focus({ preventScroll: true }), []);

  async function lock(symbol: string) {
    setFailure(""); setPending(true);
    try { await onLock(symbol); } catch (cause) { setFailure((cause as Error).message); }
    finally { setPending(false); }
  }
  const cards = (group: ChoiceGroup): ReactNode => (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {group.picks.map((item) => {
        const active = item.pickIndex === chosen;
        return (
          <button key={item.pickIndex} type="button" aria-pressed={active} disabled={pending} title={item.name}
            onClick={(event) => { chosenCard.current = event.currentTarget; setFailure(""); setChosen(item.pickIndex); }}
            className={`flex min-w-0 items-center gap-2 rounded-xl border bg-white p-2 text-left max-[359px]:gap-1.5 max-[359px]:p-1.5 transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-60 motion-reduce:transition-none dark:bg-gray-900 ${active ? style.chosen : style.card}`}>
            <AssetLogo src={item.logoUrl} symbol={item.symbol} name={item.name} size={36} color={group.color} className={LOGO_EDGE} />
            <span className="min-w-0">
              <span className="block font-mono text-sm leading-tight font-bold wrap-anywhere max-[359px]:text-xs">{item.symbol}</span>
              <span className="block truncate text-xs text-gray-600 dark:text-gray-400">{item.name}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="mt-3 min-w-0 space-y-2">
      {groups.map((group) => group.name === undefined ? <div key={group.id}>{cards(group)}</div> : (
        <details key={group.id} open={groups.length <= 3} className="min-w-0 rounded-xl bg-white/60 p-3 dark:bg-gray-950/40">
          <summary className="cursor-pointer font-semibold wrap-anywhere">
            <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: group.color }} />{group.name}
          </summary>
          {cards(group)}
        </details>
      ))}
      {pick && (
        <div ref={focusQuestion} key={pick.pickIndex} tabIndex={-1} role="group" aria-label={question(pick)}
          className={`sticky bottom-3 z-10 rounded-xl border-2 bg-white p-3 shadow-xl outline-none dark:bg-gray-900 ${style.box}`}>
          <p className="font-bold wrap-anywhere">{question(pick)}</p>
          <p className="text-sm text-gray-600 wrap-anywhere dark:text-gray-300">{pick.name}. Once locked, it cannot be changed.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => void lock(pick.symbol)}
              className={`rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50 ${style.button}`}>
              {pending ? "Locking…" : `Lock ${pick.symbol}`}
            </button>
            <button type="button" disabled={pending} onClick={() => { setChosen(null); chosenCard.current?.focus({ preventScroll: true }); }}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-gray-700">Not this one</button>
          </div>
        </div>
      )}
      {(failure || error) && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{failure || error}</p>}
    </div>
  );
}

const PEEK_MS = 4000;

function Sealed({ asset, label, ref }: {
  asset: { label: string; symbol: string; name: string; logoUrl: string }; label: string; ref: (node: HTMLDivElement | null) => void;
}) {
  const [peeking, setPeeking] = useState(false);
  useEffect(() => {
    if (!peeking) return;
    const timer = window.setTimeout(() => setPeeking(false), PEEK_MS);
    return () => window.clearTimeout(timer);
  }, [peeking]);
  return (
    <div ref={ref} tabIndex={-1} className="mt-3 flex min-h-16 items-center gap-3 rounded-xl bg-white p-3 outline-none dark:bg-gray-900">
      {peeking && <AssetLogo src={asset.logoUrl} symbol={asset.symbol} name={asset.name} size={36} className={LOGO_EDGE} />}
      <div className="min-w-0 flex-1 text-sm" aria-live="polite">
        <p className="font-bold wrap-anywhere">{peeking ? asset.label : label}</p>
        <p className="truncate text-xs text-gray-600 dark:text-gray-400">{peeking ? asset.name : "Locked. Nobody else can see it yet."}</p>
      </div>
      <button type="button" aria-pressed={peeking} onClick={() => setPeeking(!peeking)}
        className="shrink-0 rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold dark:border-gray-700">{peeking ? "Hide" : "Peek"}</button>
    </div>
  );
}
