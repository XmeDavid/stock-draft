"use client";
import { useRef, type ReactNode } from "react";

/** A form with uncontrolled fields that also works when it is sent before the page is ready. */
export default function EntryForm({ onSend, children }: { onSend: () => Promise<void>; children: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);

  /** React holds a submit made before the page was ready and passes it here. */
  async function sendEarly() {
    await onSend();
    // React now empties the fields, also when the server refused. Let that put back what is in them.
    for (const field of form.current?.querySelectorAll("input") ?? []) field.defaultValue = field.value;
  }

  return (
    <form ref={form} action={sendEarly} onSubmit={(event) => { event.preventDefault(); void onSend(); }} className="space-y-3">
      {children}
    </form>
  );
}
