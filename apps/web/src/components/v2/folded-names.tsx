// A line of names that folds when it is long (walkthrough #283: "Not paired this round: 200" printed 200 names down the page).
// Up to NAMES_FOLD_ABOVE names the line is what it always was: a label and the names after it. Above that the label shows the COUNT and
// the names wait behind a native <details>, closed on load: a keyboard opens it with Enter or Space, a screen reader hears "collapsed"
// and the count, and the whole summary row is the tap target (44px, the house floor). No hooks, no script: it renders in a server tree.
import type { ReactNode } from "react";

/** More names than this fold. Ten still read as one short line; eleven start to push the controls below them off the screen. */
export const NAMES_FOLD_ABOVE = 10;

export function FoldedNames({
  label,
  names,
  className,
  testId,
}: {
  /** The words before the names, ending in the colon: "Not paired this round:". */
  label: ReactNode;
  names: readonly string[];
  /** The text colour and size of the line, applied to both shapes. */
  className: string;
  testId: string;
}) {
  const joined = names.join(", ");
  if (names.length <= NAMES_FOLD_ABOVE) {
    return (
      <p className={`mt-1 ${className}`} data-testid={testId}>
        {label} {joined}
      </p>
    );
  }
  return (
    <details className={`mt-1 min-w-0 ${className}`} data-testid={testId} data-folded="true">
      <summary className="min-h-11 cursor-pointer py-3.5 leading-4">
        {label} {String(names.length)}
      </summary>
      <p className="min-w-0 pb-2 [overflow-wrap:anywhere]" data-testid={`${testId}-names`}>
        {joined}
      </p>
    </details>
  );
}
