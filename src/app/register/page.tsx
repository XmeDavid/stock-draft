"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export default function Register() {
  // Read on submit instead of kept in state: React would clear what was typed or filled in before the page was ready.
  const inviteCode = useRef<HTMLInputElement>(null);
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit() {
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteCode: inviteCode.current!.value, username: username.current!.value,
          password: password.current!.value, name: name.current!.value,
        }),
      });
      if (res.ok) router.push("/");
      else setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Registration failed");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-4 text-xl font-bold">Join the race</h1>
      <p className="mb-4 text-sm text-gray-500">
        First time playing? <Link href="/#rules" className="font-semibold text-indigo-700 underline dark:text-indigo-300">Read the rules</Link>.
      </p>
      {/* `action` is only for a form sent before the page was ready: React holds it and sends it then. Otherwise
          `onSubmit` does, because React empties the fields after an action, also when it failed. */}
      <form action={submit} onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <input ref={inviteCode} placeholder="Invite code" className="w-full rounded border p-2" autoFocus />
        <input ref={username} placeholder="Username" autoComplete="username" className="w-full rounded border p-2" />
        <input ref={password} type="password" placeholder="Password" autoComplete="new-password" className="w-full rounded border p-2" />
        <input ref={name} placeholder="Display name (optional)" className="w-full rounded border p-2" />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded bg-gray-800 p-2 text-white disabled:opacity-50">
          {busy ? "Registering…" : "Register"}
        </button>
      </form>
      <p className="mt-4 text-sm text-gray-500">
        Already registered? <Link href="/login" className="underline">Log in</Link>
      </p>
    </main>
  );
}
