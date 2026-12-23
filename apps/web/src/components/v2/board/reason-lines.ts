// How the schedule board says several reasons at once: a refused drag ("Can't schedule here") and the matches an auto run
// left out. Owner, 2026-12-22: the reasons used to be glued together with a space — no stop between them, the same sentence
// once per round — so a three-reason refusal read as one breathless line. Pure: no JSX, no hooks, no dictionaries; the
// caller hands in its own sentences.

/** A refusal or a run's report spells out at most this many different reasons; the rest are counted on a last line. */
export const REASONS_SHOWN = 3;

/** Each listed reason starts its own line with this mark. Punctuation, not language, so it is the same in every locale. */
const BULLET = "• ";

/** Ends `text` as a sentence: a full stop unless it already ends with one (or "!", "?", "…"). Every dictionary the board
 *  speaks in ends a sentence with a full stop. */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  return trimmed === "" || /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * `text` with `suffix` (" (with Alpha vs Bravo)") at the end of its FIRST sentence, so the match a problem is with sits
 * beside the problem, not after the advice that follows it. A text that ends in no full stop — a detail sentence, which
 * may carry a date such as French "mar. 22 déc." — takes it at the end, never inside the date.
 */
export function withSuffix(text: string, suffix: string): string {
  const trimmed = text.trim();
  if (!/[.!?]$/.test(trimmed)) return `${trimmed}${suffix}`;
  const end = trimmed.search(/[.!?](?=\s|$)/);
  return `${trimmed.slice(0, end)}${suffix}${trimmed.slice(end)}`;
}

/**
 * One message for `reasons`, each already a sentence and each different from the others.
 *
 * One reason: `one(reason)`, the lead and the reason on one line, as the board has always said it. Several: `several()`
 * as a lead line, then one line per reason, the first {@link REASONS_SHOWN} of them, then `more(count)` for the rest. The
 * lines break on "\n"; the surfaces that show these messages render them `whitespace-pre-line`.
 *
 * No reasons is a caller's mistake (both callers have at least one conflict in hand); it reads as the lead alone rather
 * than a lead with nothing after its colon or a blank `one("")`.
 */
export function reasonsMessage(
  reasons: readonly string[],
  parts: { one: (reason: string) => string; several: () => string; more: (count: number) => string },
): string {
  if (reasons.length === 0) return parts.several().replace(/\s*:\s*$/, "");
  if (reasons.length === 1) return parts.one(asSentence(reasons[0]!));
  const shown = reasons.slice(0, REASONS_SHOWN).map((r) => `${BULLET}${asSentence(r)}`);
  const rest = reasons.length - shown.length;
  return [parts.several(), ...shown, ...(rest > 0 ? [parts.more(rest)] : [])].join("\n");
}
