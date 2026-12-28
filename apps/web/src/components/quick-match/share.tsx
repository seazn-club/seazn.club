"use client";
// The quick match home's Share (plan 2 Task 7; spec docs/superpowers/specs/2026-11-03-quick-match-design.md §5 step 3, O3;
// pre-flight B7): how a guest hands the match on. On first paint: Copy, with "Show on a TV" (`tv-sheet.tsx`) beside it. The link
// itself is not painted (owner 2026-12-22): it is this page's own address.
//
//   - The link is the HOME's, `routes.quickMatch(token)`, on the page's own origin (`window.location.origin`): the page
//     hands over the path only, so no forwarded host is ever trusted (B7). It is never the pad's device link.
//   - Copy says "Copied" only when the clipboard took the link; refused, the link appears under the buttons to copy by hand
//     (`copy-link.tsx`, shared with the camera card's "Share video").
//   - The home token is the scoring credential (O3): the server's HTML of this island does not paint it, and the field that
//     does, once shown, carries `ph-no-capture` (scrub-secret-painters.test.ts).
//
// Words come in as props in the viewer's language (the page's dictionary); `QuickMatchTv` reads its own (`tvScreens.*`,
// `tvScoringQr.*`, `quickMatch.tv.*`) from the `DictProvider` the page puts around this island.
import { CopyLinkField, copyLinkStatus, useCopyLink } from "./copy-link";
import { GHOST } from "./ghost-button";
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

export function QuickMatchShare({ path, labels, tv }: QuickMatchShareProps) {
  const copying = useCopyLink(path);
  const { copied } = copying;

  return (
    <div data-testid="qm-share" className="flex w-full min-w-0 flex-col gap-3">
      {/* Copy and Show on a TV share one line evenly at every width (each at least 8rem, both growing alike); alone, Copy fills it. */}
      <div data-testid="qm-share-actions" className="flex min-w-0 flex-wrap gap-2">
        <button
          type="button"
          data-testid="qm-share-copy"
          onClick={copying.copy}
          className={`${GHOST} flex-1 basis-32 ${copied ? "border-[color:var(--mk-lime)] text-[color:var(--mk-lime)]" : ""}`}
        >
          {copied ? labels.copied : labels.copy}
        </button>
        {/* Show on a TV, beside Copy; its sheet opens on its own line of this row (hall TV court screens, Task 10). */}
        {tv ? <QuickMatchTv {...tv} /> : null}
      </div>
      <CopyLinkField path={path} copying={copying} label={labels.share} testId="qm-share-url" />
      {copyLinkStatus(copying, labels.copied, "qm-share-status")}
    </div>
  );
}
