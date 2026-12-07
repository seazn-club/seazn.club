// W7a app PR B (ruling "Task 12 N1/N2", ruling 56): the americano / mexicano PRESENCE rules in one pure, import-free module - the one source
// the product calls and the matrix model's twin (tools/matrix/__tests__/model-fake-americano.ts) imports directly. Imports go from tools into
// apps, never the other way, so no copy of these rules lives in tools/matrix and no apps/ test reaches into tools/.
//
// IMPORT-FREE ON PURPOSE: tools/matrix cannot resolve the app's `@/` alias, and a leaf with no import at all loads under bare strip-types.
// Every rule here is moved verbatim from its product site, which now calls it:
//  - `redrawFromRound`, `lateJoinRound` (RB7-O5, O6, O7): lib/americano-redraw.ts (re-exported there);
//  - `americanoLeaveRound` (RB7-O8, O9): server/usecases/americano-roster.ts `markAmericanoLeave`;
//  - `americanoLeaveInputValid`, `recordedLeaveRound` (RB7-O8; the never-in-field ruling): server/usecases/americano-presence.ts `writeLeave`;
//  - `neverInField` (rulings "defect I-1", "defect I-2"): `writeJoin`, `americanoStandings`, the view's `field_changes`;
//  - `halfPlayedSitOuts` (B9): server/usecases/americano.ts `americanoFieldAt`'s unfinished-round sit-outs;
//  - `timeCallGuardReason` (RB7-T1, T2, T5): lib/time-called-policy.ts `timeCallRefusalReason`.

/** The rows these rules read: a drawn fixture's round and THE started predicate (`fixtureStartedSql`: a result, recorded evidence, a live call). */
export interface RoundStarted {
  round_no: number;
  started: boolean;
}

/** The first round a redraw may touch: the round after the last round holding a started fixture, or 1 when none has started. Every round
 *  from it on has no started fixture; every round before it is kept as stored. Also the round a late joiner joins before (O5). */
export function redrawFromRound(rows: readonly RoundStarted[]): number {
  let last = 0;
  for (const r of rows) if (r.started && r.round_no > last) last = r.round_no;
  return last + 1;
}

/** The round a late joiner joins before (RB7-O5, O7): an americano's first round with no started fixture from there on (`redrawFromRound`:
 *  the rounds from it are redrawn to seat them); a mexicano's next draw (O7: "included at the next draw"), the round after its highest
 *  drawn round, started or not. The join's writer and the panel (the late-join notice, R24 pick 6) read this one rule. */
export function lateJoinRound(mode: "americano" | "mexicano", rows: readonly RoundStarted[]): number {
  if (mode === "americano") return redrawFromRound(rows);
  let highest = 0;
  for (const r of rows) if (r.round_no > highest) highest = r.round_no;
  return highest + 1;
}

/**
 * The leave round of an early leaver (RB7-O8, O9; `markAmericanoLeave`): an americano's round before the first redrawn round; a mexicano's
 * round drawn last (its next draw is the join round). A mexicano's drawn round with no started match is OPEN - one she does not stay for:
 * she leaves after the round before it, and that open round is drawn again without her (`openRoundRedrawOwed`).
 */
export function americanoLeaveRound(mode: "americano" | "mexicano", rows: readonly RoundStarted[]): { openRound: number | null; after: number } {
  const highest = Math.max(0, ...rows.map((r) => r.round_no));
  const openRound = mode === "mexicano" && highest > 0 && !rows.some((r) => r.round_no === highest && r.started) ? highest : null;
  const after = openRound !== null ? openRound - 1 : lateJoinRound(mode, rows) - 1;
  return { openRound, after };
}

/** A mexicano's open round is drawn again only when it held her: the leave recorded is before it (a joiner never in the field was not). */
export function openRoundRedrawOwed(openRound: number | null, leftAfterRound: number): boolean {
  return openRound !== null && leftAfterRound < openRound;
}

/** `writeLeave`'s input range: a leave round is a whole number from 0, a join round a whole number from 1. Anything else is input no door
 *  builds - refused by name by the writer (`americanoLeaveRefusal`). */
export function americanoLeaveInputValid(leftAfterRound: number, joinedIfNew: number): boolean {
  return Number.isInteger(leftAfterRound) && leftAfterRound >= 0 && Number.isInteger(joinedIfNew) && joinedIfNew >= 1;
}

/** The leave `writeLeave` records (the never-in-field ruling): a leave before the round before joining - a joiner gone before the round they
 *  joined before was played - is recorded at the table's floor (`americano_presence_leave_after_join`), `joined - 1`: zero rounds in the field. */
export function recordedLeaveRound(leftAfterRound: number, joined: number): number {
  return Math.max(leftAfterRound, joined - 1);
}

/** A person's stint in the field as a presence row reads it ([joined, left] u [returned, ...)), plus PR A's derived first round out
 *  (`left_before_round`, the table's bound for a leave nobody recorded). Absent fields read null. */
export interface FieldStint {
  joined_before_round: number;
  left_after_round?: number | null;
  returned_before_round?: number | null;
  left_before_round?: number | null;
  /** The table's reading of a person with no leave by round (`StandingsPerson`): still in the field (`active`), and the withdrawal time PR A
   *  derives from the draws (`left_at`; null while no round has been drawn). Absent for a reader with neither (a presence row alone). */
  active?: boolean;
  left_at?: string | null;
}

/**
 * NEVER IN THE FIELD (rulings "defect I-1", "defect I-2"): the stint holds no round at all - a recorded leave before the round joined
 * (`writeLeave`'s floor: a joiner withdrawn before their first round, a leaver before round 1) with no return, or, with no recorded leave,
 * a derived first round out at or before the join (a withdrawal the draw never seated), or - with neither, before any round is drawn - a
 * departed person (not active) with no leave time (the table's own bye rule reads her in no round: fix round 2, d-1). THE one predicate: `writeJoin` (a re-join of such
 * a row is a plain join), `americanoStandings` (such a departed person is left off the table, as a withdrawal before the draw is), the
 * view's `field_changes` (no chip) and the matrix model's twin.
 */
export function neverInField(p: FieldStint): boolean {
  if ((p.returned_before_round ?? null) !== null) return false;
  const left = p.left_after_round ?? null;
  if (left !== null) return left < p.joined_before_round;
  const out = p.left_before_round ?? null;
  if (out !== null) return out <= p.joined_before_round;
  return p.active === false && (p.left_at ?? null) === null;
}

/**
 * B9 (`americanoFieldAt`): the sit-outs a draw reads beyond the table's - each drawn round before `round` that is not yet finished, in which
 * the person was in the field and seated on no court (a half-played round's sitters read as having sat). `seatedByRound` holds each drawn
 * round's seated persons; `finished` and `inField` are the caller's own readings (the table's terminal set; presence by round). Answers
 * the extra sit-outs per person (a person with none is absent).
 */
export function halfPlayedSitOuts(
  seatedByRound: ReadonlyMap<number, ReadonlySet<string>>,
  round: number,
  persons: readonly string[],
  finished: (r: number) => boolean,
  inField: (person: string, r: number) => boolean,
): Map<string, number> {
  const extra = new Map<string, number>();
  for (const [r, seated] of seatedByRound) {
    if (r >= round || finished(r)) continue;
    for (const p of persons) if (inField(p, r) && !seated.has(p)) extra.set(p, (extra.get(p) ?? 0) + 1);
  }
  return extra;
}

/**
 * The app's own reason to refuse a Time before the fold (`timeCallRefusalReason`, app PR B Task 9; RB7-T1, T2, T5), or null when it offers
 * one: not an americano/mexicano stage → `not_americano`; a session that plays its games out (the engine's `timeCallAdmitted` over the
 * fixture's cfg, asked only past the stage check) → `game_out`; a match not yet under way (`scheduled`) → `not_in_play`.
 */
export function timeCallGuardReason(ctx: { stageKind: string | null; admitted: () => boolean; fixtureStatus: string }): "not_americano" | "game_out" | "not_in_play" | null {
  if (ctx.stageKind !== "americano") return "not_americano";
  if (!ctx.admitted()) return "game_out";
  if (ctx.fixtureStatus === "scheduled") return "not_in_play";
  return null;
}
