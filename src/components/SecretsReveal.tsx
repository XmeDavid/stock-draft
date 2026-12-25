"use client";
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import AssetLogo from "@/components/AssetLogo";
import type { DraftState } from "@/components/DraftBoard";
import { buildReveal, claimReveal, raceKey, revealDue, watchDraft, type RevealAsset, type RevealScene } from "@/lib/secretReveal";
import styles from "./SecretsReveal.module.css";

const REPLAY = "stock-draft:replay-reveal";
/** Plays the reveal again on a page that mounts `SecretsReveal`. */
export const replayReveal = () => { window.dispatchEvent(new Event(REPLAY)); };

const REPLAY_BUTTON = "rounded-lg border border-white/25 bg-white/10 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/20";

export function ReplayButton() {
  return <button type="button" data-reveal-replay onClick={replayReveal} className={REPLAY_BUTTON}>Watch the reveal again</button>;
}

const watchVisibility = (notify: () => void) => {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
};
const isHidden = () => document.visibilityState === "hidden";

/**
 * Mount once on the players' page, never on /admin. Plays by itself once per browser and race, when
 * the secrets become public, and again on request. A tab in the background waits until it is looked at.
 */
export default function SecretsReveal({ draft }: { draft: DraftState }) {
  const [seen, setSeen] = useState(() => ({ draft, watch: watchDraft(null, draft, draft.snapshotAt) }));
  // Fixed when it starts, so a poll or the race start cannot change or end it halfway.
  const [scenes, setScenes] = useState<RevealScene[] | null>(null);
  if (seen.draft !== draft) {
    setSeen({ draft, watch: watchDraft(seen.watch, draft, draft.snapshotAt) });
    // Secrets that are hidden again belong to a new race, and the old show would cover its draft.
    if (scenes && !draft.mvpRevealed) setScenes(null);
  }
  const { watch } = seen;
  const close = useCallback(() => setScenes(null), []);

  useEffect(() => {
    const play = () => {
      if (isHidden() || !revealDue(draft, watch, Date.now())) return;
      const next = buildReveal(draft);
      if (next && claimReveal(raceKey(draft))) setScenes(next);
    };
    const replay = () => setScenes(buildReveal(draft));
    const timer = window.setTimeout(play, 0);
    document.addEventListener("visibilitychange", play);
    window.addEventListener(REPLAY, replay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", play);
      window.removeEventListener(REPLAY, replay);
    };
  }, [draft, watch]);

  const started = draft.status === "running" || draft.status === "finished";
  return (
    <>
      {started && buildReveal(draft) && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-br from-gray-950 via-indigo-950 to-violet-950 p-4 text-sm text-white">
          <p>How the MVPs and shorts came out</p>
          <ReplayButton />
        </section>
      )}
      {scenes && <RevealShow scenes={scenes} onClose={close} />}
    </>
  );
}

const seconds = (value: number) => ({ "--wait": `${value}s` } as CSSProperties);
const MVP_TURNS_AT = 0.9;

export function RevealShow({ scenes, onClose }: { scenes: RevealScene[]; onClose: () => void }) {
  // 0 is the opening, then an MVP and a short per player, then the summary.
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const hidden = useSyncExternalStore(watchVisibility, isHidden, () => false);
  const summary = scenes.length * 2 + 1;
  const index = step === 0 || step >= summary ? -1 : Math.floor((step - 1) / 2);
  const scene = scenes[index];
  const shortOpen = scene !== undefined && step % 2 === 0;
  const next = () => setStep((value) => Math.min(value + 1, summary));

  useEffect(() => {
    if (paused || hidden || step >= summary) return;
    const twists = scene ? (shortOpen ? scene.shortTwists : scene.mvpTwists).length : 0;
    const pace = scenes.length > 5 ? 0.85 : 1;
    const timer = window.setTimeout(() => setStep(step + 1), scene ? (3400 + twists * 1200) * pace : 3000);
    return () => window.clearTimeout(timer);
  }, [step, summary, paused, hidden, scene, shortOpen, scenes.length]);

  const attach = useCallback((node: HTMLDialogElement | null) => {
    if (!node) return;
    const before = document.activeElement;
    // The native dialog keeps focus inside, makes the page inert and closes on Escape or Android's back.
    if (node.showModal) node.showModal(); else node.setAttribute("open", "");
    node.focus();
    return () => {
      if (node.close) node.close(); else node.removeAttribute("open");
      // Whoever locked last has lost the button they pressed; land on "watch again" instead.
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected
        ? before : document.querySelector<HTMLElement>("[data-reveal-replay]");
      back?.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    const onButton = (event.target as Element).closest("button") !== null;
    if (event.repeat || (event.key !== "ArrowRight" && (onButton || (event.key !== "Enter" && event.key !== " ")))) return;
    if (step >= summary) return;
    event.preventDefault();
    next();
  };
  const onClick = (event: MouseEvent) => {
    if (!(event.target as Element).closest("button")) next();
  };

  // Company names often end in "Inc." already.
  const sentence = (text: string) => text.endsWith(".") ? text : `${text}.`;
  const spoken = step === 0 ? `The secrets are out. ${scenes.length} players.`
    : !scene ? "That is everyone."
    : shortOpen ? [sentence(`${scene.name} shorts ${owned(scene)}, ${scene.short.name}`), ...scene.shortTwists].join(" ")
    : [sentence(`${scene.name}’s MVP is ${scene.mvp.symbol}, ${scene.mvp.name}`), ...scene.mvpTwists].join(" ");
  const upcoming = scenes[index + 1];

  return (
    <dialog
      ref={attach}
      tabIndex={-1}
      aria-label="MVP and short reveal"
      className={styles.stage}
      style={{ "--spot": scene?.color ?? "#6366f1" } as CSSProperties}
      // Reopening (React's double mount in development) also fires close; only a dialog that is shut counts.
      onClose={(event) => { if (!event.currentTarget.open) onClose(); }}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      <p className="sr-only" aria-live="polite">{spoken}</p>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-3 p-4">
          <div className="flex flex-1 gap-1.5" aria-hidden="true">
            {scenes.map((item, position) => (
              <span key={item.playerId} className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
                <span className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                  style={{ background: item.color, width: `${Math.min(1, Math.max(0, (step - position * 2) / 2)) * 100}%` }} />
              </span>
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label="Close the reveal"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/20 bg-white/10 text-xl transition hover:bg-white/20">×</button>
        </div>

        <div className="flex min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4">
          {step === 0 ? <Opening players={scenes.length} />
            : scene ? <Scene key={scene.playerId} scene={scene} shortOpen={shortOpen} />
            : <Summary scenes={scenes} />}
        </div>

        <div className="mx-auto flex w-full max-w-md items-center gap-2 p-4">
          {step < summary ? (
            <>
              <button type="button" onClick={() => setPaused(!paused)} className={`${REPLAY_BUTTON} flex-1`}>{paused ? "Resume" : "Pause"}</button>
              <button type="button" onClick={() => setStep(summary)} className={`${REPLAY_BUTTON} flex-1`}>Skip</button>
              <button type="button" onClick={next} className="flex-1 rounded-lg border border-white bg-white px-3 py-2 text-sm font-bold text-gray-950 transition hover:bg-indigo-100">Next</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => { setPaused(false); setStep(0); }} className={`${REPLAY_BUTTON} flex-1`}>Watch again</button>
              <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-white bg-white px-3 py-2 text-sm font-bold text-gray-950 transition hover:bg-indigo-100">Done</button>
            </>
          )}
        </div>
      </div>
      {/* Fetches the next two logos early, so a card never turns over blank. */}
      {upcoming && (
        <div key={upcoming.playerId} aria-hidden="true" className="pointer-events-none fixed bottom-0 left-0 opacity-0">
          <Logo asset={upcoming.mvp} /><Logo asset={upcoming.short} />
        </div>
      )}
    </dialog>
  );
}

const owned = ({ short }: RevealScene) => short.ownerName === null ? short.symbol : `${short.ownerName}’s ${short.symbol}`;

function Logo({ asset, size = 96, color }: { asset: RevealAsset; size?: number; color?: string }) {
  return <AssetLogo src={asset.logoUrl} symbol={asset.symbol} name={asset.name} size={size} color={color} />;
}

function Confetti({ delay = 0 }: { delay?: number }) {
  return (
    <div className="confetti pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden" aria-hidden="true">
      {Array.from({ length: 24 }, (_, index) => (
        <i key={index} style={{
          "--i": index, left: `${(index + 0.5) * 4.1}%`, animationDelay: `${delay + (index % 7) * 0.07}s`, background: `hsl(${index * 47}deg 90% 60%)`,
        } as CSSProperties} />
      ))}
    </div>
  );
}

function Opening({ players }: { players: number }) {
  return (
    <div className={`${styles.rise} m-auto max-w-xl py-4 text-center`}>
      <p className="text-sm font-semibold uppercase tracking-[0.3em] text-indigo-300">Everyone has locked</p>
      <h2 className="mt-4 text-5xl font-black tracking-tight sm:text-7xl">The secrets are out</h2>
      <div className="mt-8 flex justify-center gap-3 text-4xl" aria-hidden="true">
        <span className="ticker-emblem grid h-20 w-16 -rotate-6 place-items-center rounded-xl border border-amber-300/60 bg-amber-400/20 text-amber-300">★</span>
        <span className="ticker-emblem grid h-20 w-16 rotate-6 place-items-center rounded-xl border border-rose-300/60 bg-rose-500/20 text-rose-300">▼</span>
      </div>
      <p className="mt-8 text-indigo-100">{players} players. One MVP and one short each.</p>
      <p className="mt-2 text-sm text-indigo-300">Tap anywhere to go faster.</p>
    </div>
  );
}

const TONES = {
  mvp: { glyph: "★", back: "border-amber-300/50 bg-gradient-to-br from-amber-500/35 to-amber-900/50 text-amber-200", front: "border-amber-300 text-amber-300" },
  short: { glyph: "▼", back: "border-rose-300/50 bg-gradient-to-br from-rose-500/35 to-rose-950/60 text-rose-200", front: "border-rose-400 text-rose-300" },
};

function Card({ tone, sealed, heading, asset, color, open, wait = 0 }: {
  tone: keyof typeof TONES; sealed: string; heading: ReactNode; asset: RevealAsset; color: string; open: boolean; wait?: number;
}) {
  const { glyph, back, front } = TONES[tone];
  const long = asset.symbol.length > 8;
  return (
    <div className={`${styles.card} min-w-0`}>
      <div className={`${styles.turn} ${open ? styles.open : styles.shut}`} style={seconds(wait)}>
        <div aria-hidden={open} className={`${styles.face} ${styles.back} grid min-w-0 place-content-center gap-1 rounded-2xl border text-center ${back}`}>
          <span className="text-4xl" aria-hidden="true">{glyph}</span>
          <span className="text-xs font-bold uppercase tracking-[0.25em]">{sealed}</span>
        </div>
        <div aria-hidden={!open} className={`${styles.face} ${styles.front} flex min-h-32 min-w-0 items-center gap-4 rounded-2xl border-2 bg-gray-950 p-4 text-left shadow-2xl sm:min-h-72 sm:flex-col sm:justify-center sm:text-center ${front}`}>
          <Logo asset={asset} color={color} />
          <div className="w-full min-w-0">
            <p className="line-clamp-2 text-sm font-bold wrap-anywhere">{heading}</p>
            <p className={`font-mono font-black tracking-tight text-white wrap-anywhere ${long ? "text-xl sm:text-2xl" : "text-3xl sm:text-4xl"}`}>{asset.symbol}</p>
            <p className="line-clamp-2 text-sm text-gray-300 wrap-anywhere">{asset.name}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Scene({ scene, shortOpen }: { scene: RevealScene; shortOpen: boolean }) {
  return (
    <div className={`m-auto w-full max-w-2xl py-2 ${shortOpen && scene.shortTwists.length ? styles.quake : ""}`}>
      <Confetti delay={MVP_TURNS_AT + 0.35} />
      <h2 className={`${styles.name} mx-auto mb-5 line-clamp-3 text-center font-black wrap-anywhere sm:mb-8 ${scene.name.length > 18 ? "text-2xl sm:text-4xl" : "text-4xl sm:text-6xl"}`}>{scene.name}</h2>
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-6">
        <Card tone="mvp" sealed="MVP" heading="MVP, counts double" asset={scene.mvp} color={scene.color} open wait={MVP_TURNS_AT} />
        <Card tone="short" sealed="Short" heading={scene.short.ownerName === null ? "Shorts" : `Shorts ${scene.short.ownerName}’s`}
          asset={scene.short} color={scene.color} open={shortOpen} />
      </div>
      <div className={`${styles.twists} mt-4 flex min-h-20 flex-wrap content-start justify-center gap-2 text-center text-lg font-black sm:mt-6 sm:text-2xl`}>
        {scene.mvpTwists.map((twist) => <Stamp key={twist} wait={MVP_TURNS_AT + 0.7} className="bg-amber-300 text-gray-950">{twist}</Stamp>)}
        {shortOpen && scene.shortTwists.map((twist, index) => <Stamp key={twist} wait={0.75 + index * 0.6} className="bg-rose-600 text-white">{twist}</Stamp>)}
      </div>
    </div>
  );
}

function Stamp({ wait, className, children }: { wait: number; className: string; children: ReactNode }) {
  return <p className={`${styles.stamp} max-w-full rounded-lg px-3 py-1 wrap-anywhere ${className}`} style={seconds(wait)}>{children}</p>;
}

function Summary({ scenes }: { scenes: RevealScene[] }) {
  // Focus leaves the buttons that just disappeared, without landing on "Done" for someone tapping Enter.
  const focus = useCallback((node: HTMLHeadingElement | null) => node?.focus({ preventScroll: true }), []);
  return (
    <div className={`${styles.rise} m-auto w-full max-w-3xl py-2`}>
      <Confetti />
      <h2 ref={focus} tabIndex={-1} className="mb-4 text-center text-3xl font-black outline-none sm:text-5xl">That’s everyone</h2>
      <RevealedList scenes={scenes} />
    </div>
  );
}

/** Everyone's MVP and short, for a dark background. */
export function RevealedList({ scenes }: { scenes: RevealScene[] }) {
  return (
    <ul className="grid gap-2 text-left text-sm text-white">
      {scenes.map((scene) => (
        <li key={scene.playerId} className="grid min-w-0 gap-2 rounded-xl border border-l-4 border-white/15 bg-white/5 p-3 sm:grid-cols-[1fr_1fr_1.3fr] sm:items-center"
          style={{ borderLeftColor: scene.color }}>
          <div className="min-w-0">
            <p className="font-bold wrap-anywhere">{scene.name}</p>
            {scene.tags.length > 0 && <p className="mt-1 flex flex-wrap gap-1">
              {scene.tags.map((tag) => <span key={tag} className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold text-indigo-100">{tag}</span>)}
            </p>}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-amber-300" aria-hidden="true">★</span>
            <Logo asset={scene.mvp} size={36} color={scene.color} />
            <p className="min-w-0 wrap-anywhere"><span className="sr-only">MVP: </span><span className="font-mono font-bold">{scene.mvp.symbol}</span>
              <span className="block truncate text-xs text-gray-300">{scene.mvp.name}</span></p>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-rose-300" aria-hidden="true">▼</span>
            <Logo asset={scene.short} size={36} color={scene.color} />
            <p className="min-w-0 wrap-anywhere">shorts {scene.short.ownerName !== null && `${scene.short.ownerName}’s `}<span className="font-mono font-bold">{scene.short.symbol}</span>
              <span className="block truncate text-xs text-gray-300">{scene.short.name}</span></p>
          </div>
        </li>
      ))}
    </ul>
  );
}
