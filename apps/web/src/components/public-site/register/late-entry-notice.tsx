// The one sentence a sign-up on a started division is owed before payment (P0 2026-12-12), chosen by `late_entry`: how this
// format takes a late entry. A plain function, not a component, so the sentence sits where its caller puts it.
import type { LateEntryMode } from "@/lib/open-entry-stages";

export function lateEntryNotice(t: (key: string) => string, mode: LateEntryMode, testId: string, className = "") {
  return (
    <p
      data-testid={testId}
      data-late-entry={mode}
      className={`rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 ${className}`}
    >
      {t(`register.started.${mode}`)}
    </p>
  );
}
