"use client";
// The quick match home's Share (plan 2 Task 7; spec docs/superpowers/specs/2026-11-03-quick-match-design.md §5 step 3, O3;
// pre-flight B7): how a guest hands the match on. On first paint: Copy, with "Show on a TV" (`tv-sheet.tsx`) beside it. The link
// itself is not painted (owner 2026-12-22): it is this page's own address.
//
//   - The link is the HOME's, `routes.quickMatch(token)`, on the page's own origin (`window.location.origin`): the page
//     hands over the path only, so no forwarded host is ever trusted (B7). It is never the pad's device link.
//   - Copy says "Copied" only when the clipboard took the link. With no clipboard (an insecure page, an old browser) or
//     a refusal, the link appears under the buttons in a read-only field, focused and selected, so the system's own Copy is
//     one step away (device-link-panel m8). A later Copy that works takes the field away again.
//   - The home token is the scoring credential (O3): the server's HTML of this island does not paint it, and the field that
//     does, once shown, carries `ph-no-capture` (scrub-secret-painters.test.ts).
//
// Words come in as props in the viewer's language (the page's dictionary); `QuickMatchTv` reads its own (`tvScreens.*`,
// `tvScoringQr.*`, `quickMatch.tv.*`) from the `DictProvider` the page puts around this island.
import { useRef, useState } from "react";
import { useOrigin } from "@/lib/use-client-snapshot";
import { FOCUS, GHOST } from "./ghost-button";
import { QuickMatchTv, type QuickMatchTvProps } from "./tv-sheet";

export interface QuickMatchShareProps {
  /** `routes.quickMatch(token)`: the home's own path. The island puts it on the page's origin. */
  path: string;
  /** Hall TV court screens (Task 10): "Show on a TV" beside Copy, and its sheet. Absent: Copy fills the row. */
  tv?: QuickMatchTvProps;
  labels: {
    /** "Share link": the name of the field a refused Copy shows. */
    share: string;
    copy: string;
    copied: string;
  };
}

/** The fallback field as it appears (a callback ref, so it runs once per field, when React puts it in the page): focused, its
 *  whole link selected. */
function selectWhole(field: HTMLInputElement | null) {
  if (field === null) return;
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
}

/** How long "Copied" stays before the button reads "Copy link" again. */
const COPIED_MS = 2000;

export function QuickMatchShare({ path, labels, tv }: QuickMatchShareProps) {
  // "" on the server and through hydration; live from the first browser render, so before any tap can show the field.
  const origin = useOrigin();
  const [copied, setCopied] = useState(false);
  /** Successful copies so far: keys the announced words, so each copy is a new node in the live region. */
  const [copies, setCopies] = useState(0);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Copies refused since the last one that worked: above 0 the field is shown, and each refusal keys a new one, selected again. */
  const [refusals, setRefusals] = useState(0);
  const url = origin ? new URL(path, origin).href : path;

  /** The link as this page is addressed, read at the tap. */
  const homeUrl = () => new URL(path, window.location.origin).href;

  async function copy() {
    try {
      // A missing clipboard throws (a TypeError on `undefined`), the same as a refusal: both show the link, selected, instead.
      await navigator.clipboard.writeText(homeUrl());
    } catch {
      setCopied(false);
      setRefusals((n) => n + 1);
      return;
    }
    setRefusals(0);
    setCopied(true);
    setCopies((n) => n + 1);
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => {
      copiedTimer.current = null;
      setCopied(false);
    }, COPIED_MS);
  }

  return (
    <div data-testid="qm-share" className="flex w-full min-w-0 flex-col gap-3">
      {/* Copy and Show on a TV share one line evenly at every width (each at least 8rem, both growing alike); alone, Copy fills it. */}
      <div data-testid="qm-share-actions" className="flex min-w-0 flex-wrap gap-2">
        <button
          type="button"
          data-testid="qm-share-copy"
          onClick={copy}
          className={`${GHOST} flex-1 basis-32 ${copied ? "border-[color:var(--mk-lime)] text-[color:var(--mk-lime)]" : ""}`}
        >
          {copied ? labels.copied : labels.copy}
        </button>
        {/* Show on a TV, beside Copy; its sheet opens on its own line of this row (hall TV court screens, Task 10). */}
        {tv ? <QuickMatchTv {...tv} /> : null}
      </div>
      {refusals > 0 ? (
        <input
          key={refusals}
          ref={selectWhole}
          data-testid="qm-share-url"
          type="text"
          readOnly
          value={url}
          aria-label={labels.share}
          onFocus={(e) => e.currentTarget.select()}
          className={`ph-no-capture min-h-11 w-full min-w-0 truncate rounded-lg border border-[#4a3885] bg-night px-3 text-sm text-cream ${FOCUS}`}
        />
      ) : null}
      {/* "Copied" read out, not only shown: the button's own words change silently for a screen reader. The region stays
          mounted; its words are keyed on each copy, so a second Copy inside the 2 s (same words) is a new node, and heard. */}
      <span data-testid="qm-share-status" role="status" className="sr-only">
        <span key={copies}>{copied ? labels.copied : ""}</span>
      </span>
    </div>
  );
}
