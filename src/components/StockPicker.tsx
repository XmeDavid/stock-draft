"use client";
import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import AssetLogo from "@/components/AssetLogo";
import type { IssuerAsset } from "@/lib/issuer";
import { logoUrlForSymbol } from "@/lib/logos";

type SearchResult = {
  symbol: string;
  name: string;
  type: string;
  exchange: string;
  logoUrl: string;
  alternatives: Listing[];
};

type Listing = Omit<SearchResult, "alternatives">;

type Quote = Partial<Listing> & {
  price: number;
  currency: string;
};

type Option =
  | { kind: "listing"; key: string; listing: Listing; takenBy: string | null; nested: boolean }
  | { kind: "more"; key: string; symbol: string; count: number; open: boolean }
  | { kind: "ticker"; key: string; symbol: string; takenBy: string | null };

type Search = { state: "idle" | "loading" | "done" | "failed"; results: SearchResult[] };

const IDLE: Search = { state: "idle", results: [] };
const TICKER = /^[A-Z0-9][A-Z0-9.\-=&]{0,19}$/;
const MIN_LIST = 160;
const MAX_LIST = 416;
/** The turn's clock is running: a search or quote slower than this no longer holds the player up. A late answer still shows. */
const PATIENCE_MS = 4000;

const nobody = () => null;

export default function StockPicker({
  onConfirm,
  label,
  error,
  takenBy = nobody,
}: {
  onConfirm: (symbol: string) => void | Promise<void>;
  label?: string;
  error?: string;
  /** Who already drafted this company, given its known listings; null when it is free. */
  takenBy?: (listings: IssuerAsset[]) => string | null;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>(IDLE);
  const [closed, setClosed] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selected, setSelected] = useState<(Listing & { quote?: Quote }) | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [message, setMessage] = useState("");
  const [locking, setLocking] = useState(false);
  // The lock error from the parent belongs to the symbol we tried to lock, not to a newer selection.
  const [attempted, setAttempted] = useState<string | null>(null);

  const id = useId();
  const lookup = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const lockButton = useRef<HTMLButtonElement | null>(null);

  const attachInput = useCallback((node: HTMLInputElement) => {
    input.current = node;
    // Ready to type when the turn starts, without scrolling and without pulling someone out of another field.
    if (!document.activeElement?.matches("input, textarea, select")) node.focus({ preventScroll: true });
    return () => { lookup.current?.abort(); input.current = null; };
  }, []);

  /** Choosing leads straight to the lock button, which also closes a phone keyboard. */
  const attachLock = useCallback((node: HTMLButtonElement) => {
    lockButton.current = node;
    node.focus({ preventScroll: true });
    return () => { lockButton.current = null; };
  }, []);

  /** Keeps the results between the search box and the phone keyboard, scrolling only when they would not fit. */
  const attachList = useCallback((node: HTMLDivElement) => {
    list.current = node;
    const viewport = window.visualViewport;
    const room = () => (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - node.getBoundingClientRect().top - 8;
    const resize = () => { node.style.maxHeight = `${Math.max(MIN_LIST, Math.min(MAX_LIST, room()))}px`; };
    const fit = () => {
      if (room() < 240) form.current?.scrollIntoView({ block: "start" });
      resize();
    };
    fit();
    viewport?.addEventListener("resize", fit);
    window.addEventListener("scroll", resize, { passive: true });
    return () => {
      viewport?.removeEventListener("resize", fit);
      window.removeEventListener("scroll", resize);
      list.current = null;
    };
  }, []);

  function edit(value: string) {
    lookup.current?.abort();
    setQuery(value);
    setSelected(null);
    setAttempted(null);
    setSearch(IDLE);
    setClosed(false);
    setHighlighted(null);
    setExpanded(null);
    setMessage("");
    setQuoting(false);
    const trimmed = value.trim();
    if (!trimmed) return;
    const controller = new AbortController();
    lookup.current = controller;
    if (trimmed.length > 1) setSearch({ state: "loading", results: [] });
    const timer = window.setTimeout(async () => {
      // The search needs two letters, but one-letter tickers exist: offer those directly.
      if (trimmed.length < 2) return setSearch({ state: "done", results: [] });
      try {
        const response = await fetch(`/api/assets/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const body = await response.json() as { results: SearchResult[] };
        if (!response.ok) throw new Error("Search failed");
        if (!controller.signal.aborted) setSearch({ state: "done", results: body.results });
      } catch {
        if (!controller.signal.aborted) setSearch({ state: "failed", results: [] });
      }
    }, 250);
    const late = window.setTimeout(() => setSearch(now => now.state === "loading" ? { state: "failed", results: [] } : now), PATIENCE_MS);
    controller.signal.addEventListener("abort", () => { window.clearTimeout(timer); window.clearTimeout(late); }, { once: true });
  }

  async function choose(result: Listing) {
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    setQuery(result.symbol);
    setSearch(IDLE);
    setSelected(result);
    setAttempted(null);
    setQuoting(true);
    setMessage("");
    const giveUp = () => { setQuoting(false); setMessage("Quote unavailable. You can still lock this ticker."); };
    const late = window.setTimeout(giveUp, PATIENCE_MS);
    controller.signal.addEventListener("abort", () => window.clearTimeout(late), { once: true });
    try {
      const response = await fetch(`/api/assets/preview?symbol=${encodeURIComponent(result.symbol)}`, { signal: controller.signal });
      if (!response.ok) throw new Error("Quote unavailable");
      const quote: Quote = await response.json();
      if (controller.signal.aborted) return;
      setSelected({ ...result, quote });
      setQuoting(false);
      setMessage("");
    } catch {
      if (!controller.signal.aborted) giveUp();
    } finally {
      window.clearTimeout(late);
    }
  }

  const typed = query.trim().toUpperCase();
  const options: Option[] = [];
  for (const result of search.results) {
    const { alternatives, ...listing } = result;
    // A group is one company, so one drafted listing takes all of them.
    const taken = takenBy([listing, ...alternatives]);
    options.push({ kind: "listing", key: `${listing.symbol}-${listing.exchange}`, listing, takenBy: taken, nested: false });
    if (taken !== null || alternatives.length === 0) continue;
    const open = expanded === listing.symbol;
    options.push({ kind: "more", key: `more-${listing.symbol}`, symbol: listing.symbol, count: alternatives.length, open });
    if (open) for (const other of alternatives) {
      options.push({ kind: "listing", key: `${other.symbol}-${other.exchange}`, listing: other, takenBy: null, nested: true });
    }
  }
  const settled = search.state === "done" || search.state === "failed";
  const listed = search.results.some(result => [result, ...result.alternatives].some(listing => listing.symbol === typed));
  // Also offer it next to results that miss an exact exchange ticker such as SAP.DE.
  if (settled && TICKER.test(typed) && !listed && (search.results.length === 0 || /[.\-=]/.test(typed))) {
    options.push({ kind: "ticker", key: "ticker", symbol: typed, takenBy: takenBy([{ symbol: typed, name: typed, type: "" }]) });
  }
  const choosable = options.filter(option => option.kind === "more" || option.takenBy === null);
  // When the best match is taken, nothing is preselected: a quick double Enter must not draft the runner-up.
  const active = choosable.find(option => option.key === highlighted) ?? (options[0] === choosable[0] ? options[0] : undefined);
  const open = search.state !== "idle" && !closed;
  const optionId = (option: Option) => `${id}-${options.findIndex(other => other.key === option.key)}`;

  function pick(option: Option) {
    if (option.kind === "more") {
      setHighlighted(option.key);
      setExpanded(option.open ? null : option.symbol);
      return;
    }
    if (option.takenBy !== null) return;
    void choose(option.kind === "listing" ? option.listing
      : { symbol: option.symbol, name: "", type: "", exchange: "", logoUrl: logoUrlForSymbol(option.symbol) });
  }

  function move(step: number) {
    if (choosable.length === 0) return;
    const from = active ? choosable.indexOf(active) : step > 0 ? -1 : 0;
    const next = choosable[(from + step + choosable.length) % choosable.length];
    setHighlighted(next.key);
    // Scroll the list only, never the page.
    const box = list.current;
    const row = document.getElementById(optionId(next));
    if (!box || !row) return;
    if (next === choosable[0]) box.scrollTop = 0;
    else if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop - 4;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight + 4;
    }
  }

  function onInputKey(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (search.state === "idle") return;
      event.preventDefault();
      if (closed) setClosed(false);
      else move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape" && open) {
      setClosed(true);
    }
  }

  function startOver() {
    edit("");
    input.current?.focus({ preventScroll: true });
  }

  async function lockPick() {
    if (!selected || locking || unnamed) return;
    setLocking(true);
    setAttempted(selected.symbol);
    try { await onConfirm(selected.symbol); } finally {
      setLocking(false);
      // Disabling the button dropped the focus; give it back if the pick was refused.
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body) lockButton.current?.focus({ preventScroll: true });
      });
    }
  }

  const { quote } = selected ?? {};
  // The server drafts the company its own quote names. A quote without a name repeats the symbol.
  const name = (quote?.name !== quote?.symbol && quote?.name) || selected?.name || quote?.name || "";
  const type = quote?.type || selected?.type || "";
  // A typed ticker can be another company than the player thinks: say which one before it can be locked.
  const unnamed = quoting && !name;
  // The server judges the company by the name in the quote, which can differ from the search result.
  const selectedTakenBy = selected && takenBy([selected, { symbol: selected.symbol, name: quote?.name ?? name, type: quote?.type ?? type }]);
  const shownError = selected && attempted === selected.symbol ? error : "";
  const loading = search.state === "loading" || quoting;
  const freeCount = choosable.filter(option => option.kind === "listing").length;

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm sm:p-4 dark:border-gray-700 dark:bg-gray-900">
      {label && <label htmlFor={`${id}-input`} className="mb-2 block text-sm font-bold text-gray-700 sm:mb-3 dark:text-gray-200">{label}</label>}
      <div className="relative">
        {/* The scroll margin leaves room for the sticky clock. */}
        <form ref={form} onSubmit={event => {
          event.preventDefault();
          if (open && active) pick(active);
          else if (selected) lockButton.current?.focus({ preventScroll: true });
        }} className="flex scroll-mt-(--clock-room) items-center gap-2 rounded-xl border border-gray-300 bg-gray-50 pl-4 pr-2 transition focus-within:border-indigo-500 focus-within:ring-4 focus-within:ring-indigo-500/10 dark:border-gray-700 dark:bg-gray-950">
          <span aria-hidden="true" className="text-gray-400">⌕</span>
          <input
            id={`${id}-input`}
            ref={attachInput}
            value={query}
            onChange={event => edit(event.target.value)}
            onKeyDown={onInputKey}
            onFocus={event => { if (selected) event.currentTarget.select(); }}
            placeholder="Search company or ticker…"
            aria-label={label ? undefined : "Search company or ticker"}
            className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-gray-400"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={open && active ? optionId(active) : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-indigo-500" aria-label="Searching" />}
          {query && (
            <button type="button" onClick={startOver} aria-label="Clear search"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-xl text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-800">
              ×
            </button>
          )}
        </form>

        {open && (
          <div ref={attachList} className="absolute z-30 mt-2 w-full overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white p-1 shadow-2xl dark:border-gray-700 dark:bg-gray-900">
            <p aria-live="polite" className={freeCount > 0 ? "sr-only" : "px-3 py-2.5 text-sm text-gray-600 dark:text-gray-300"}>
              {search.state === "loading" ? "Searching…"
                : search.state === "failed" ? "Search is not working right now. You can still use an exact ticker."
                : freeCount > 0 ? `${freeCount} ${freeCount === 1 ? "result" : "results"}`
                : search.results.length > 0 ? "Everything found is already drafted."
                : typed.length < 2 ? "Keep typing to search."
                : `Nothing found for “${query.trim()}”. Try the company name or its exact ticker.`}
            </p>
            <div role="listbox" id={`${id}-list`} aria-label="Search results">
              {options.map(option => {
                const taken = option.kind === "more" ? null : option.takenBy;
                return (
                  <button
                    key={option.key}
                    id={optionId(option)}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={option === active}
                    aria-disabled={taken !== null}
                    // Keep the focus, and with it the phone keyboard, in the search box.
                    onMouseDown={event => event.preventDefault()}
                    onPointerMove={() => { if (taken === null && option !== active) setHighlighted(option.key); }}
                    onClick={() => pick(option)}
                    className={`flex w-full items-center gap-3 rounded-lg text-left ${option.kind === "more" ? "min-h-10 py-1 pl-15 pr-2"
                      : option.kind === "listing" && option.nested ? "py-2 pl-8 pr-2" : "p-2 sm:p-2.5"} ${taken !== null ? "cursor-not-allowed"
                      : option === active ? "bg-indigo-100 dark:bg-indigo-900/60" : ""}`}
                  >
                    {option.kind === "more" ? (
                      <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                        {option.open ? "Hide" : "Show"} {option.count} other {option.count === 1 ? "listing" : "listings"}
                        <span aria-hidden="true"> {option.open ? "▴" : "▾"}</span>
                      </span>
                    ) : option.kind === "ticker" ? (
                      <span className="min-w-0 flex-1 py-1">
                        <span className="block truncate font-semibold">Use ticker {option.symbol}</span>
                        <span className="block text-xs text-gray-500 dark:text-gray-400">You can check it before you lock</span>
                      </span>
                    ) : (
                      <>
                        <span className={taken !== null ? "opacity-40 grayscale" : ""}>
                          <AssetLogo src={option.listing.logoUrl} symbol={option.listing.symbol} name={option.listing.name} size={option.nested ? 32 : 40} />
                        </span>
                        <span className={`min-w-0 flex-1 ${taken !== null ? "text-gray-500 dark:text-gray-400" : ""}`}>
                          <span className={`block truncate font-semibold ${option.nested ? "text-sm" : ""}`}>{option.listing.name}</span>
                          <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{option.listing.symbol} · {option.listing.exchange || option.listing.type}</span>
                        </span>
                      </>
                    )}
                    {taken !== null ? (
                      <span className="max-w-[45%] shrink-0 truncate rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        Taken by {taken}
                      </span>
                    ) : option.kind === "listing" && !option.nested && (
                      <span className="hidden rounded-full bg-gray-100 px-2 py-1 text-[10px] font-semibold uppercase text-gray-600 sm:inline dark:bg-gray-800 dark:text-gray-300">
                        {option.listing.type}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {selected && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 sm:gap-4 sm:p-4 dark:border-indigo-900 dark:bg-indigo-950/30"
          onKeyDown={event => { if (event.key === "Escape") startOver(); }}>
          <AssetLogo key={selected.symbol} src={quote?.logoUrl ?? selected.logoUrl} symbol={selected.symbol} name={name || selected.symbol} size={52} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2">
              <strong className="font-mono text-lg">{selected.symbol}</strong>
              {type && <span className="rounded-full bg-white px-2 py-0.5 text-xs uppercase text-gray-600 dark:bg-gray-900 dark:text-gray-300">{type}</span>}
            </div>
            <p className="truncate font-semibold">{name || (quoting ? "Looking it up…" : "Unknown company")}</p>
            <p className="truncate text-sm text-gray-600 tabular-nums dark:text-gray-400">
              {selected.exchange || quote?.exchange || "Yahoo Finance"}
              {quote ? ` · ${quote.price.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${quote.currency}` : quoting ? " · Getting the price…" : ""}
            </p>
          </div>
          <button type="button" ref={attachLock} data-lock disabled={locking || selectedTakenBy !== null} aria-disabled={unnamed || undefined}
            // A held Enter or the second half of a double-click chose the asset; neither may lock it.
            onKeyDown={event => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
            onClick={event => { if (event.detail < 2) void lockPick(); }}
            className="min-h-12 w-full truncate rounded-xl bg-indigo-600 px-6 py-2 text-lg font-bold text-white outline-offset-2 hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 aria-disabled:opacity-50 sm:w-auto sm:max-w-64">
            {locking ? "Locking…" : `Lock ${selected.symbol}`}
          </button>
        </div>
      )}

      <div role="alert">
        {(shownError || selectedTakenBy || message) && (
          <p className="mt-3 text-sm text-red-700 dark:text-red-400">
            {shownError || (selectedTakenBy ? `Already taken by ${selectedTakenBy}. Choose another company.` : message)}
          </p>
        )}
      </div>
    </section>
  );
}
