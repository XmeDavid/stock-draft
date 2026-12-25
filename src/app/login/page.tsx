"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function Login() {
  // Read on submit instead of kept in state: React would clear what was typed or filled in before the page was ready.
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit() {
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.current!.value, password: password.current!.value }),
      });
      if (res.ok) router.push("/");
      else setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Login failed");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-4 text-xl font-bold">Log in</h1>
      {/* `action` is only for a form sent before the page was ready: React holds it and sends it then. Otherwise
          `onSubmit` does, because React empties the fields after an action, also when it failed. */}
      <form action={submit} onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <input ref={username} placeholder="Username" autoComplete="username" className="w-full rounded border p-2" autoFocus />
        <input ref={password} type="password" placeholder="Password" autoComplete="current-password" className="w-full rounded border p-2" />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded bg-gray-800 p-2 text-white disabled:opacity-50">
          {busy ? "Logging in…" : "Log in"}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-500">
        Need an invite? <Link href="/register" className="underline">Register</Link>
        {" · "}
        <Link href="/rules" className="underline">How to play</Link>
      </p>
      <p className="mt-2 text-sm text-gray-500">Forgot your password? Ask the admin to reset it.</p>
    </main>
  );
}
