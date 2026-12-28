"use client";
// Copying a link of this page, once, for the two places that do it: Copy on the quick match home (`share.tsx`) and "Share video" on its
// camera card (`stream-share.tsx`). Moved out of share.tsx; behaviour unchanged.
//
//   - The link is put on the page's own origin (`window.location.origin`), read at the tap: the caller hands over the path only, so no
//     forwarded host is ever trusted (B7).
//   - It says it is copied only when the clipboard took the link. With no clipboard (an insecure page, an old browser) or a refusal, the
//     link appears in a read-only field, focused and selected, so the system's own Copy is one step away (device-link-panel m8). A later
//     copy that works takes the field away again.
//   - The link holds a secret: the field that shows it carries `ph-no-capture`, and it is handed over as a prop so that
//     scrub-secret-painters.test.ts can follow it here.
import { useRef, useState } from "react";
import { FOCUS } from "./ghost-button";

/** How long the button says it is copied before it reads as before. */
const COPIED_MS = 2000;

const pageLink = (path: string) => `${window.location.origin}${path}`;

export function useCopyLink(path: string) {
  const [copied, setCopied] = useState(false);
  /** Successful copies so far: keys the announced words, so each copy is a new node in the live region. */
  const [copies, setCopies] = useState(0);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Copies refused since the last one that worked: above 0 the field is shown, and each refusal keys a new one, selected again. */
  const [refusals, setRefusals] = useState(0);

  async function copy() {
    try {
      // A missing clipboard throws (a TypeError on `undefined`), the same as a refusal: both show the link, selected, instead.
      await navigator.clipboard.writeText(pageLink(path));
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

  return { link: () => pageLink(path), copy, copied, copies, refusals };
}
type CopyLink = ReturnType<typeof useCopyLink>;

/** The fallback field as it appears (a callback ref, so it runs once per field, when React puts it in the page): focused, its
 *  whole link selected. */
function selectWhole(field: HTMLInputElement | null) {
  if (field === null) return;
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
}

/** The link to copy by hand, after a refusal; nothing before one, so it is only ever drawn in a browser. */
export function CopyLinkField({ path, copying: { refusals }, label, testId }: { path: string; copying: CopyLink; label: string; testId: string }) {
  if (refusals === 0) return null;
  return (
    <input
      key={refusals}
      ref={selectWhole}
      data-testid={testId}
      type="text"
      readOnly
      value={pageLink(path)}
      aria-label={label}
      onFocus={(e) => e.currentTarget.select()}
      className={`ph-no-capture min-h-11 w-full min-w-0 truncate rounded-lg border border-[#4a3885] bg-night px-3 text-sm text-cream ${FOCUS}`}
    />
  );
}

/** The copy read out, not only shown: the button's own words change silently for a screen reader. The region stays mounted; its words are
 *  keyed on each copy, so a second copy inside the 2 s (same words) is a new node, and heard. A plain function: the caller's own tree
 *  holds it. */
export const copyLinkStatus = ({ copied, copies }: CopyLink, words: string, testId: string) => (
  <span data-testid={testId} role="status" className="sr-only">
    <span key={copies}>{copied ? words : ""}</span>
  </span>
);
