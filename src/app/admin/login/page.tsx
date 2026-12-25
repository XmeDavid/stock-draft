"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export default function AdminLogin() {
  // Read on submit instead of kept in state: React would clear what was typed or filled in before the page was ready.
  const password = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const router = useRouter();

  async function submit() {
    const res = await fetch("/api/admin/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: password.current!.value }),
    });
    if (res.ok) router.push("/admin");
    else setError(((await res.json()) as { error?: string }).error ?? "Login failed");
  }

  return (
    <main className="mx-auto mt-24 max-w-sm p-4">
      <h1 className="mb-4 text-xl font-bold">Admin login</h1>
      {/* `action` is only for a form sent before the page was ready: React holds it and sends it then. Otherwise
          `onSubmit` does, because React empties the fields after an action, also when it failed. */}
      <form action={submit} onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <input ref={password} type="password" placeholder="Password" className="w-full rounded border p-2" autoFocus />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="w-full rounded bg-gray-800 p-2 text-white">Log in</button>
      </form>
    </main>
  );
}
