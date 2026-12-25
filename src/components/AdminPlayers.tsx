"use client";
import { useRef, useState } from "react";
import type { DraftPlayer } from "@/components/DraftBoard";

export default function AdminPlayers({ roster, busy, onRemove, onResetPassword }: {
  roster: DraftPlayer[];
  busy: boolean;
  /** Only given while players can still be removed. */
  onRemove?: (player: DraftPlayer) => void;
  /** Resolves to the temporary password, which the server never shows again. */
  onResetPassword: (player: DraftPlayer) => Promise<string>;
}) {
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [resettingId, setResettingId] = useState<number | null>(null);
  const [failure, setFailure] = useState<{ playerId: number; message: string } | null>(null);

  async function reset(player: DraftPlayer) {
    if (!confirm(`Reset the password of ${player.name} (@${player.username})? Their current password stops working.`)) return;
    setResettingId(player.id);
    setFailure(null);
    try {
      const password = await onResetPassword(player);
      setPasswords((shown) => ({ ...shown, [player.id]: password }));
    } catch (cause) {
      setFailure({ playerId: player.id, message: (cause as Error).message });
    } finally {
      setResettingId(null);
    }
  }

  function dismiss(playerId: number) {
    setPasswords((shown) => Object.fromEntries(Object.entries(shown).filter(([id]) => Number(id) !== playerId)));
  }

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Players ({roster.length})</h2>
      <ul className="divide-y rounded border">
        {roster.length === 0 && <li className="p-3 text-sm text-gray-500">Nobody has joined yet.</li>}
        {roster.map((p) => (
          <li key={p.id} className="space-y-3 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="h-4 w-4 shrink-0 rounded" style={{ background: p.color }} />
              <span className="min-w-0 break-words font-medium">{p.name}</span>
              <span className="min-w-0 truncate text-gray-500">@{p.username}</span>
              <span className="ml-auto flex items-center gap-4">
                <button
                  type="button"
                  className="py-1 text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
                  disabled={busy || resettingId !== null}
                  onClick={() => void reset(p)}
                >{resettingId === p.id ? "Resetting…" : "Reset password"}</button>
                {onRemove && (
                  <button
                    type="button"
                    className="py-1 text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                    disabled={busy}
                    onClick={() => {
                      if (!confirm(`Remove player ${p.name}?`)) return;
                      onRemove(p);
                    }}
                  >Remove</button>
                )}
              </span>
            </div>
            {failure?.playerId === p.id && <p role="alert" className="text-red-600 dark:text-red-400">{failure.message}</p>}
            {passwords[p.id] && (
              <TemporaryPassword key={passwords[p.id]} name={p.name} password={passwords[p.id]} onDismiss={() => dismiss(p.id)} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function TemporaryPassword({ name, password, onDismiss }: { name: string; password: string; onDismiss: () => void }) {
  const text = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<"yes" | "by hand" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied("yes");
    } catch {
      // No clipboard on a plain http address, or the browser refused.
      if (text.current) window.getSelection()?.selectAllChildren(text.current);
      setCopied("by hand");
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
      <p className="font-semibold">Temporary password for {name}</p>
      {/* The gaps are only margins: selecting or copying gives the password without spaces. */}
      <code ref={text} translate="no" className="block select-all whitespace-nowrap font-mono text-lg font-semibold">
        {password.match(/.{1,5}/g)?.map((group, index) => (
          <span key={index} className={index ? "ml-2" : ""}>{group}</span>
        ))}
      </code>
      <p>
        Pass it on to {name} and ask them to change it under “Your profile” after logging in. All lowercase, no spaces.
        It is shown only this once.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" autoFocus onClick={() => void copy()}
          className="rounded bg-gray-800 px-3 py-2 font-semibold text-white hover:bg-gray-700">
          {copied === "yes" ? "Copied" : "Copy password"}
        </button>
        <button type="button" onClick={onDismiss}
          className="rounded border border-amber-400 px-3 py-2 hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-950">
          Dismiss
        </button>
        <span role="status">{copied === "by hand" && "Selected. Copy it from your browser’s menu."}</span>
      </div>
    </div>
  );
}
