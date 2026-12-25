"use client";
import { useState } from "react";

/** The logged-in player's own settings, opened from the page header. */
export default function ProfilePanel({ initialStrategy, onSaved }: { initialStrategy: string; onSaved: () => Promise<void> }) {
  const [strategy, setStrategy] = useState(initialStrategy);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  async function saveStrategy(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/player/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy }),
      });
      const body = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
      await onSaved();
      setStrategy(strategy.trim());
      setNotice("Strategy saved.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 dark:border-indigo-900 dark:bg-indigo-950/20">
      <form className="space-y-3" onSubmit={saveStrategy}>
        <div>
          <label htmlFor="player-strategy" className="font-semibold">Your strategy</label>
          <p className="mt-1 text-xs text-gray-500">
            A short description shown on your player card. It does not affect scoring or limit your picks.
          </p>
        </div>
        <textarea
          id="player-strategy"
          value={strategy}
          onChange={(e) => setStrategy(e.target.value)}
          maxLength={160}
          rows={3}
          placeholder="For example: Long-term growth with a soft spot for semiconductors"
          className="w-full rounded-lg border border-gray-300 bg-white p-3 text-sm dark:border-gray-700 dark:bg-gray-950"
          autoFocus
        />
        <div className="flex flex-wrap items-center gap-3">
          <button
            disabled={saving}
            className="rounded bg-gray-800 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save strategy"}
          </button>
          <span className="text-xs text-gray-500">{strategy.length}/160</span>
          {error && <span className="text-sm text-red-600">{error}</span>}
          {notice && <span className="text-sm text-green-700 dark:text-green-400">{notice}</span>}
        </div>
      </form>
    </section>
  );
}
