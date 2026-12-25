"use client";
import type { DraftPlayer } from "@/components/DraftBoard";

export default function AdminPlayers({ roster, busy, onRemove }: {
  roster: DraftPlayer[];
  busy: boolean;
  onRemove: (player: DraftPlayer) => void;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Players ({roster.length})</h2>
      <ul className="divide-y rounded border">
        {roster.length === 0 && <li className="p-3 text-sm text-gray-500">Nobody has joined yet.</li>}
        {roster.map((p) => (
          <li key={p.id} className="flex items-center gap-3 p-3 text-sm">
            <span className="h-4 w-4 shrink-0 rounded" style={{ background: p.color }} />
            <span className="font-medium">{p.name}</span>
            <span className="truncate text-gray-500">@{p.username}</span>
            <button
              className="ml-auto text-red-600 hover:underline disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                if (!confirm(`Remove player ${p.name}?`)) return;
                onRemove(p);
              }}
            >Remove</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
