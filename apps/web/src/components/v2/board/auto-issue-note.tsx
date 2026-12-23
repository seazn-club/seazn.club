// The reason an auto run could not happen, on its own line inside the Advanced panel (BUG 8). Hookless on purpose: the board owns the scroll
// ref, and a test can call this directly.
import type { Ref } from "react";
import Link from "next/link";
import type { SaidAutoIssue } from "@/lib/auto-schedule-issue";

export function AutoIssueNote({
  said,
  courtsHref,
  noteRef,
}: {
  said: SaidAutoIssue;
  courtsHref: string;
  noteRef?: Ref<HTMLDivElement>;
}) {
  return (
    // `title=""` so the action bar's own hover caption never shows over the reason.
    <div
      ref={noteRef}
      data-testid="schedule-auto-issue"
      role="alert"
      title=""
      className="min-w-0 basis-full rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
    >
      {/* pre-line: the matches a run left out can carry several reasons, one per line (board/reason-lines.ts). */}
      <p className="whitespace-pre-line break-words">{said.text}</p>
      {said.courtsLink !== null && (
        <Link
          href={courtsHref}
          prefetch={false}
          data-testid="schedule-auto-issue-link"
          className="mt-1 inline-flex min-h-11 items-center font-semibold text-red-800 underline underline-offset-2"
        >
          {said.linkLabel} →
        </Link>
      )}
    </div>
  );
}
