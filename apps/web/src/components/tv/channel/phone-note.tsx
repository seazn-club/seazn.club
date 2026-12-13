"use client";
// The note a phone is shown instead of the TV screen (owner, 2026-12-13): this screen is made for a TV, and here is the address to open
// on it. No board, no feed and no way to the live page; the screen below `ChannelScreen` is not mounted on a phone, so nothing of it
// reads, polls or joins.
//
// A PHONE is a narrow, touch viewport: below Tailwind `lg` (1024, the old phone card's own cut-off) with a coarse primary pointer.
// A desktop browser dragged narrow keeps its fine pointer and still gets the board; so does a TV browser, which has no touch
// (and reports no pointer or a fine one). The same query is repeated in `channel.css`, which hides the server's markup of the screen
// from the first paint on a phone, so the screen never flashes before hydration swaps it for this note.
//
// The address is the page's own: the origin and the path, whatever code is in it. Not the query and not the hash: nothing the page does
// not already carry is put on screen, and a token passed as a parameter is never copied on to another device.
import { TvMinimalPlay } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from "react";
import type { ChannelWords } from "./types";

/** Narrow (below `lg`) and touch. Kept in step with the media query in `channel.css`. */
export const PHONE_QUERY = "(max-width: 1023.98px) and (pointer: coarse)";

/** How long "Address copied" stays on the button. */
const COPIED_MS = 2_000;

const canAsk = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function";
function subscribeToPhone(onChange: () => void): () => void {
  if (!canAsk()) return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const readPhone = (): boolean => canAsk() && window.matchMedia(PHONE_QUERY).matches;
const notAPhone = (): boolean => false;

/** `true` on a phone. `false` on the server, while hydrating, and in any browser that cannot say: a TV's browser that has no
 *  `matchMedia` is shown the screen, never the note. A rotation or a resize re-reads it. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribeToPhone, readPhone, notAPhone);
}

const subscribeToNothing = (): (() => void) => () => {};
const readAddress = (): string => `${window.location.origin}${window.location.pathname}`;
const noAddress = (): string => "";

export function PhoneNote({ words, lang }: { words: ChannelWords["phoneNote"]; lang: string }): ReactElement {
  // Read after mount, never copied into state: the note is only ever drawn on the client, where the address is known.
  const address = useSyncExternalStore(subscribeToNothing, readAddress, noAddress);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      return; // refused: the address is selectable text, and a copy that did not happen is not announced
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };

  return (
    <main lang={lang} data-testid="tvc-phone-note" className="min-h-dvh bg-white text-slate-900">
      <div className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6 py-10">
        <TvMinimalPlay aria-hidden="true" className="size-9 text-purple-600" strokeWidth={1.5} />
        <h1 data-testid="tvc-phone-note-title" className="text-xl font-semibold leading-snug">
          {words.title}
        </h1>
        <p data-testid="tvc-phone-note-body" className="text-base text-slate-700">
          {words.body}
        </p>
        <p
          data-testid="tvc-phone-note-address"
          className="select-all break-all rounded-lg border border-purple-200 bg-purple-50 px-3 py-3 font-mono text-sm leading-relaxed text-slate-800"
        >
          {address}
        </p>
        <button type="button" onClick={copy} data-testid="tvc-phone-note-copy" data-copied={copied ? "true" : "false"} className="btn btn-primary min-h-11 text-base">
          {copied ? words.copied : words.copy}
        </button>
        {/* The button's new word is announced; the live region itself stays empty until there is something to say. */}
        <span role="status" className="sr-only">
          {copied ? words.copied : ""}
        </span>
      </div>
    </main>
  );
}
