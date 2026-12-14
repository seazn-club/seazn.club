// W6 T14d fix round 1 (I1): moved VERBATIM out of components/v2/stages-panel.tsx so the Start refusal's inline Update draw says the SAME notice the
// stage card does (what the redraw freed, the manual ranks it cleared, "printed sheets stop working") - one spelling, no second copy. stages-panel.tsx
// re-exports every name below, so its importers and tests are unchanged (the `rebuild-attachment-warning` precedent).
import type { MessageKey } from "@/lib/messages";
import { tooFewGroupEntrantsText } from "@/lib/group-precondition";
import { swissRoundsWarnNotice, type SwissRoundsNotice } from "@/lib/swiss-rounds";
import { countsAsMatch, type MatchLineRow } from "@/lib/run-sheet-groups";
import { latestSeatedSwissRound } from "@/lib/swiss-shell";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;
type MsgPlural = (key: string, count: number, vars?: Record<string, string | number>) => string;

/** The `reshaped` half of POST /stages/{id}/generate — Swiss only, and absent
 *  unless the shell set actually moved. Mirrors `SwissReshapeResult`
 *  (api-v1/schemas/generation.ts); snake_case because it is the wire, not a view model. */
export interface SwissReshapeWire {
  matches_added: number;
  matches_removed: number;
  byes_added: number;
  byes_removed: number;
}

/** POST /stages/{id}/generate's answer, as far as the desk's notice reads it (`GenerateResult`). */
export type GenerateNoticeWire = {
  created: number;
  existing: number;
  /** The stage's matches as the press left them (`GenerateResult.fixtures`): what "ready" is counted from. */
  fixtures?: readonly (MatchLineRow & { round_no: number; ext_key: string | null })[];
  reshaped?: SwissReshapeWire;
  swiss_rounds?: SwissRoundsNotice;
  /** W3 app-B T7 (X-SW-10): the look-ahead's verdict on the round after the one just seated, with that round. Read by
   *  `nextRoundNoticeOf`, which drops a verdict it cannot name a round for. */
  swiss_next_round?: "unpairable" | "unknown";
  swiss_paired_round?: number;
  /** W4 T8 (FX-G2): a root knockout's Generate over existing lines — what it reconciled (`GenerateResult.reconcile`). */
  reconcile?: {
    kind: "noop" | "in_place" | "regenerated";
    placed: string[];
    vacated: string[];
    /** Every seat emptied, a deleted entrant's included (no id to list) — fix round 1, I2. */
    vacated_seats: number;
    slots?: { kept: number; freed: number; unscheduled: number };
    /** W5 T2 fix round 3: a no-op that is NOT "up to date" - a group below what its pools need keeps its draw. */
    reason?: "pools_below_minimum";
    groups?: number;
    entrants?: number;
    required?: number;
    /** W5 T12 (X-BD-1): the pool count that works, null when none does. */
    suggested?: number | null;
    /** W5 T2 fix round 3: an in-place patch took lines that carried setup with it - the rows, and whose fixtures they were. */
    setups_removed?: { count: number; names: string[] };
    /** W5 T13 fix round 1: a `regenerated` redraw dropped this many manual ranks (their pool changed). Absent at zero. */
    pins_cleared?: number;
  };
};

/**
 * The green notice after a Generate — what was minted or paired, then (Swiss) what reshaped. The round-count warning
 * (W3 T11, X-SW-16) is NOT part of it: it is a caution, so it goes in the panel's amber channel (`generateWarningText`,
 * review m1). The panel's one composition, exported so the render test and the island read the same lines.
 * `kind` is the pressed stage's: a Swiss names the round it paired.
 */
export function generateNoticeText(out: GenerateNoticeWire, msg: Msg, msgPlural: MsgPlural, locale: string, kind?: string): string {
  return [
    reconcileNotice(out.reconcile, msg, msgPlural) ??
      (out.created > 0 ? readyNotice(out.fixtures ?? [], msgPlural, kind) : msg("schedule.notice.nothingNew")),
    // Swiss pre-Start: this press may also have resized rounds nobody
    // paired, deleting boards along with the times and courts pinned on
    // them. Silent before this; `reshapeNotice` returns null when
    // nothing moved, so the ordinary Pair reads exactly as it did.
    reshapeNotice(out.reshaped, msg, msgPlural, locale),
  ]
    .filter((line): line is string => line !== null)
    .join(" ");
}

/**
 * P1 G3 (#79): what a Generate that made something leaves ready, counted as the run sheet counts matches (`countsAsMatch`:
 * a bye is no match). A Swiss with a seated round names the latest one; every other press says how many matches the stage holds.
 */
function readyNotice(fixtures: NonNullable<GenerateNoticeWire["fixtures"]>, msgPlural: MsgPlural, kind?: string): string {
  const round = kind === "swiss" ? latestSeatedSwissRound(fixtures) : null;
  if (round === null) return msgPlural("schedule.notice.ready", fixtures.filter(countsAsMatch).length);
  return msgPlural("schedule.notice.roundReady", fixtures.filter((f) => f.round_no === round && countsAsMatch(f)).length, { round });
}

/**
 * W4 T8 (FX-G2): what a knockout's Generate over existing lines did, in the organiser's words — or null, so the ordinary
 * line stands: a first Generate (no `reconcile`), and the named no-op, which IS "up to date". A redraw says so (the old
 * line counted only what it created, as if nothing had been taken away); a change in place counts the newcomers placed
 * and the departed taken out, each clause dropped at zero.
 */
export function reconcileNotice(reconcile: GenerateNoticeWire["reconcile"], msg: Msg, msgPlural: MsgPlural): string | null {
  if (reconcile === undefined) return null;
  if (reconcile.kind === "noop") {
    // W5 T2 fix round 3: the one no-op that is not "up to date" - a group whose live field is below its pools' minimum cannot be
    // snaked again, so nothing was done and the organiser is told why (the same sentence a first Generate's refusal uses).
    if (reconcile.reason !== "pools_below_minimum") return null;
    return [
      tooFewGroupEntrantsText({ groups: reconcile.groups, entrants: reconcile.entrants, required: reconcile.required, suggested: reconcile.suggested }, msg),
      msg("schedule.notice.reconcileDrawStands"),
    ].join(" ");
  }
  if (reconcile.kind === "regenerated") {
    // B2 fix round 1 (I1): a redraw deletes every line and draws new ones, so it says what became of the slots (Rebuild's
    // own line, dropped for a bracket nobody laid out — the server then reports 0/0/0) and that printed sheets, which name
    // the old lines, stop working. It never claims every match kept its time: a redraw's new lines have none to keep.
    const slots = reconcile.slots;
    return [
      msg("schedule.notice.reconcileRedrawn"),
      slots && slots.kept + slots.freed + slots.unscheduled > 0
        ? msg("progression.rosterDrift.rebuiltSlots", { kept: slots.kept, freed: slots.freed, unscheduled: slots.unscheduled })
        : null,
      // W5 T23 (Task 18 review): the redraw's dropped manual ranks — on the wire since W5 T13, said nowhere until now.
      pinsClearedText(reconcile.pins_cleared, msgPlural),
      msg("progression.rosterDrift.sheetsStop"),
    ]
      .filter((c): c is string => c !== null)
      .join(" ");
  }
  const clauses = [
    reconcile.placed.length > 0 ? msgPlural("schedule.notice.reconcilePlaced", reconcile.placed.length) : null,
    // The SEATS emptied, not the ids listed: a deleted entrant's seat has no id left (fix round 1, I2).
    reconcile.vacated_seats > 0 ? msgPlural("schedule.notice.reconcileVacated", reconcile.vacated_seats) : null,
    // The setup (officials, team sheets, devices, availability, calls) that went with the removed lines is said, never silent.
    reconcile.setups_removed !== undefined && reconcile.setups_removed.count > 0
      ? msgPlural("schedule.notice.reconcileSetupsRemoved", reconcile.setups_removed.count, { names: reconcile.setups_removed.names.join(", ") })
      : null,
  ].filter((c): c is string => c !== null);
  return clauses.length > 0 ? clauses.join(" ") : null;
}

/**
 * W3 T11 (X-SW-16): the amber line after a Generate whose answer carries `swiss_rounds` — the count is above the field's
 * safe maximum (`warn`), or a running Swiss's field shrank under it while this round still paired (`shrunk`). Null for
 * every other answer, so an ordinary Pair shows no amber line.
 */
export function generateWarningText(out: GenerateNoticeWire, msgPlural: MsgPlural): string | null {
  return swissRoundsWarnNotice(out.swiss_rounds, msgPlural);
}

/**
 * What a Swiss Generate/Pair-next ALSO did to the rounds nobody paired.
 *
 * Before Start the reconcile resizes every unseated round to the current
 * field, which can delete surplus boards — and a deleted board takes its
 * `scheduled_at` and `court_id` with it. The organiser used to be told only
 * how many fixtures were seated, so three rounds' worth of pinned times could
 * vanish on one press with nothing on screen about it. That silence is the
 * defect this closes.
 *
 * Returns `null` when nothing moved, which is the overwhelmingly common Pair —
 * a no-op must stay silent rather than announce four zeroes. Every clause is
 * suppressed at zero for the same reason (`_RULES.md`: "an empty cell is not
 * information"), and every count goes through `plural()` rather than a bare
 * `${n} matches`, which is this programme's own repeat offender.
 *
 * Matches and byes are counted apart because they are not the same thing to an
 * organiser: a match needs a court and a slot, a bye needs neither. Copy says
 * "match", never "board" — board is internal vocabulary, and `board.*` in these
 * dictionaries already means the scheduling board.
 *
 * Exported (pure) for the same reason `attachmentWarning` is: `apps/web` vitest
 * runs in `environment: "node"`, so this is testable only outside the component.
 */
export function reshapeNotice(
  reshaped: SwissReshapeWire | undefined,
  msg: Msg,
  msgPlural: MsgPlural,
  locale: string,
): string | null {
  if (!reshaped) return null;
  const clauses = [
    reshaped.matches_added > 0
      ? msgPlural("schedule.notice.reshapedMatchesAdded", reshaped.matches_added)
      : null,
    reshaped.matches_removed > 0
      ? msgPlural("schedule.notice.reshapedMatchesRemoved", reshaped.matches_removed)
      : null,
    reshaped.byes_added > 0
      ? msgPlural("schedule.notice.reshapedByesAdded", reshaped.byes_added)
      : null,
    reshaped.byes_removed > 0
      ? msgPlural("schedule.notice.reshapedByesRemoved", reshaped.byes_removed)
      : null,
  ].filter((c): c is string => c !== null);
  if (clauses.length === 0) return null;
  // `Intl.ListFormat` on the caller's locale rather than a hardcoded ", "/" and ":
  // the separator and the conjunction differ per language, and the four
  // dictionaries would otherwise need keys that exist only to spell punctuation.
  const changes = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(
    clauses,
  );
  const head = msg("schedule.notice.reshaped", { changes });
  // The lost layout is the part that matters, so it is said outright — but only
  // when something was actually removed.
  return reshaped.matches_removed > 0
    ? `${head} ${msg("schedule.notice.reshapedSlotsCleared")}`
    : head;
}

/** W5 T23 (Task 18 review): the clause that names the manual ranks a redraw dropped (Rebuild's, and Generate's own redraw). */
export function pinsClearedText(pinsCleared: number | undefined, msgPlural: MsgPlural | undefined): string | null {
  if (pinsCleared === undefined || pinsCleared === 0) return null;
  // A count the server reported is never dropped silently for want of the plural reader.
  if (msgPlural === undefined) throw new Error("pinsClearedText: a cleared-pins count needs msgPlural");
  return msgPlural("progression.rosterDrift.pinsCleared", pinsCleared);
}

