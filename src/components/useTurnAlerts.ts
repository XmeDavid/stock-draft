import { useEffect, useRef, useSyncExternalStore } from "react";

export const WARNING_MS = 30_000;

type Sound = "turn" | "warning";
/** [frequency in Hz, start in seconds] */
const NOTES: Record<Sound, [number, number][]> = {
  turn: [[587, 0], [880, 0.14]],
  warning: [[740, 0], [740, 0.16], [554, 0.32]],
};

let audio: AudioContext | null = null;

function openAudio() {
  try { return audio ??= new AudioContext(); } catch { return null; }
}

function playSound(sound: Sound) {
  const context = openAudio();
  if (!context) return;
  const asked = performance.now();
  // Before the first click or key press the browser holds this promise back. A late alert is worse than none.
  context.resume().then(() => {
    if (performance.now() - asked > 1000) return;
    for (const [frequency, offset] of NOTES[sound]) {
      const start = context.currentTime + offset;
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.09, start + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.3);
    }
  }).catch(() => {});
}

const SOUND_KEY = "draft-sound";
let soundOn: boolean | null = null;
const soundListeners = new Set<() => void>();

function readSound() {
  if (soundOn === null) {
    try { soundOn = window.localStorage.getItem(SOUND_KEY) !== "off"; } catch { soundOn = true; }
  }
  return soundOn;
}

function setSound(on: boolean) {
  soundOn = on;
  try { window.localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* Private mode: this visit only. */ }
  soundListeners.forEach(notify => notify());
  if (on) playSound("turn");
}

function subscribeSound(notify: () => void) {
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key !== SOUND_KEY) return;
    soundOn = null;
    notify();
  };
  soundListeners.add(notify);
  window.addEventListener("storage", fromOtherTab);
  return () => {
    soundListeners.delete(notify);
    window.removeEventListener("storage", fromOtherTab);
  };
}

export function useSoundSetting() {
  return [useSyncExternalStore(subscribeSound, readSound, () => true), setSound] as const;
}

/** Tab title and sounds for the player on the clock. `listening` is false where nobody's own turn can come up. */
export function useTurnAlerts({ listening, yourTurn, turnSeq, warning, pending }: {
  listening: boolean; yourTurn: boolean; turnSeq: number; warning: boolean; pending: boolean;
}) {
  const alerted = useRef({ turn: 0, warning: 0 });

  useEffect(() => {
    if (!listening) return;
    const unlock = () => { if (readSound()) openAudio()?.resume().catch(() => {}); };
    const gestures = ["click", "keydown", "touchend"] as const;
    gestures.forEach(gesture => window.addEventListener(gesture, unlock, { passive: true }));
    return () => gestures.forEach(gesture => window.removeEventListener(gesture, unlock));
  }, [listening]);

  useEffect(() => {
    if (!yourTurn) return;
    const title = document.title;
    document.title = `Your turn! · ${title}`;
    return () => { document.title = title; };
  }, [yourTurn]);

  useEffect(() => {
    if (!yourTurn) return;
    const done = alerted.current;
    if (done.turn !== turnSeq) {
      done.turn = turnSeq;
      // A turn that starts with less than 30 seconds gets one sound, not two at once.
      if (warning) done.warning = turnSeq;
      if (readSound()) playSound("turn");
    } else if (warning && !pending && done.warning !== turnSeq) {
      done.warning = turnSeq;
      if (readSound()) playSound("warning");
    }
  }, [yourTurn, turnSeq, warning, pending]);
}
