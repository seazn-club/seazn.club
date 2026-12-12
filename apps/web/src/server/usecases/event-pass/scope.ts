import "server-only";
// What a competition's pass row says to the client, in one place (plan 2026-12-06 Task C2b, fix round 2).
//
// Three facts come out of ONE row and must be read together: which rung the competition holds (null for none), why the pass has stopped
// applying (null while it has not) and the pass's dates as a finished line. The state card says "Event Pass active" or "Event Pass ended"
// from the first two and draws the line from the third, so a card whose state came from one read and whose line came from another could say
// "active" over "The pass ended on ..." (the review's I-1: the competition layout is built once and kept, the page reads afresh, and the
// entry took its state from the one and its line from the other).
//
// The layout provides these for the whole competition, and each page that draws the pass's state (the competition page, the settings page)
// provides them again from its own read of the row, for its whole subtree (`CompetitionPassRowScope`). Both build them HERE, so they cannot
// be built two ways.
import { isPassKey, type PassKey } from "@/lib/currency";
import { passLockReason, type PassLockReason } from "@/lib/entitlements";
import { passLineOfRow, type PassLine } from "@/lib/event-pass-dates";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { PassRow } from "./read";

export interface PassRowScope {
  /** The rung on the row, or null where the competition holds none. */
  passKey: PassKey | null;
  /** Why the pass has stopped applying (or why none may be sold), or null. The resolver's own judgement, `passLockReason`'s. */
  lockReason: PassLockReason | null;
  /** The pass's dates as one finished line; null where there is no pass, or where the caller gave no language to write it in. */
  passLine: PassLine | null;
}

/**
 * The scope a pass row decides. `i18n` is what the line is written in: left out, no line is made, which is how the layout leaves the dates
 * out of a page payload for a visitor who is not a member of the organisation (the layout lets them through; the page 404s them).
 *
 * `isPassKey`, not a cast: the column is `not null default 'event_pass'`, so a row for a rung this build predates must degrade to a real
 * label rather than a missing dictionary key.
 */
export function passScopeOf(row: PassRow | undefined, i18n?: { dict: Dict; locale: Locale }): PassRowScope {
  const key = row?.pass_key ?? null;
  return {
    passKey: key === null ? null : isPassKey(key) ? key : "event_pass",
    // Judged for every competition, pass or none: a finished competition that never held a pass is `closed`, not `none`.
    lockReason: row ? passLockReason(row.status, row.pass_live) : null,
    passLine: row && key !== null && i18n ? passLineOfRow({ ...i18n, row, now: new Date() }) : null,
  };
}
