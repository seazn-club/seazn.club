import "server-only";
// W7a app PR B Task 7 (RB7-B7, B9, O5, A9; X-AM-1..5; V580 `americano_presence`): who is in an americano or mexicano session's field,
// by ROUND. A row says the first round the person is in the field for (`joined_before_round`: a round before it was missed, B7 - neither
// a bye nor a credit), the sit-outs a late joiner starts with (`sit_out_baseline`, B9: rotation only), and the last round they were in the
// field for when they left (`left_after_round`), and - for a leaver reinstated - the round they are back from (`returned_before_round`,
// Task 8 fix round 1, I5): the field is [joined, left] u [returned, ...), so a bye earned before leaving stays one.
//
// THE reading: a person with no row reads {1, 0, null} - in the field from round 1, no baseline, never left - so a stage with no rows
// reads that for everyone. One mapping (`presenceOf`) serves `readPresence` and the table's own one-statement read (`americano.ts`), so
// the table, the mexicano draw and the panel read the same rows.
//
// Writers: Generate writes round 1's field (`writeRoundOneField`, stages/generators.ts) when it draws round 1 - a Generate over a stage that
// holds no round (Rebuild refuses an americano, STAGE_NOT_ROOT); Task 8 writes the late join and the early leave.
import type { Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { americanoLeaveInputValid, neverInField, recordedLeaveRound } from "@/lib/americano-presence-rules";

/** The reason `writeLeave` refuses input no door builds (`americanoLeaveRefusal`). */
export const AMERICANO_LEAVE_ROUND_INVALID = "americano_leave_round_invalid";

/** `writeLeave`'s refusal of input only the app's own code can build: 500 INTERNAL with a named reason - the house's answer to an app
 *  defect (as `americanoEngineRefusal`'s internal reasons), never an organiser's guidance, and never an unnamed plain Error. */
export function americanoLeaveRefusal(leftAfterRound: number, joinedIfNew: number): HttpError {
  // Fix round 1 (m-4): no person or stage id in the sentence, which the response body carries - as the precedent (`americanoEngineRefusal`),
  // which names none and logs nothing itself: a 5xx is logged and paged by the route door (http.ts), the registrant door logs its own context.
  return new HttpError(
    500,
    `americano presence: a leave after round ${leftAfterRound} (joined before round ${joinedIfNew}) is not a round`,
    "INTERNAL",
    { reason: AMERICANO_LEAVE_ROUND_INVALID, left_after_round: leftAfterRound, joined_before_round: joinedIfNew },
  );
}

export interface Presence {
  joined_before_round: number;
  sit_out_baseline: number;
  left_after_round: number | null;
  /** I5: a leaver reinstated is in the field again from this round; null otherwise (V580 `americano_presence_return_after_leave`). */
  returned_before_round: number | null;
  /** T15 F4 (I7, V580): the closed gaps of earlier stints, `[left_after_round, returned_before_round]` each, oldest first. */
  earlier_gaps: readonly (readonly [number, number])[];
}

/** The reading of a person with no row (and of every person on a stage with none). */
export const NO_PRESENCE_ROW: Presence = Object.freeze({ joined_before_round: 1, sit_out_baseline: 0, left_after_round: null, returned_before_round: null, earlier_gaps: [] });


/** A stored row as read (the column names, as SQL and `json_build_object` give them). */
export interface PresenceRow extends Omit<Presence, "returned_before_round" | "earlier_gaps"> {
  person_id: string;
  /** Absent in a row built before fix round 1's column (a test literal); read as null. */
  returned_before_round?: number | null;
  /** T15 F4: absent in a row built before the column (a test literal); read as []. */
  earlier_gaps?: unknown;
}

const whole = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

/** T15 F4 (I7): V580 `earlier_gaps` as read - an array of `[left, returned]` whole-round pairs, each a leave and a later return, oldest first,
 *  from `floor` (the round before joining). Anything else is null (a broken read, refused by the caller). */
function gapsOf(raw: unknown, floor: number): [number, number][] | null {
  if (!Array.isArray(raw)) return null;
  const out: [number, number][] = [];
  let from = floor;
  for (const g of raw) {
    if (!Array.isArray(g) || g.length !== 2 || !whole(g[0], from) || !whole(g[1], (g[0] as number) + 1)) return null;
    out.push([g[0] as number, g[1] as number]);
    from = g[1] as number;
  }
  return out;
}

/** The rows by person. The table's CHECKs hold every value in range; a row that does not is a broken read, refused by name (never read as
 *  a default, which would move a bye). */
export function presenceOf(stageId: string, rows: readonly PresenceRow[]): Map<string, Presence> {
  const out = new Map<string, Presence>();
  for (const r of rows) {
    const back = r.returned_before_round ?? null;
    const gaps = gapsOf(r.earlier_gaps ?? [], r.joined_before_round - 1);
    if (
      !whole(r.joined_before_round, 1) ||
      !whole(r.sit_out_baseline, 0) ||
      !(r.left_after_round === null || whole(r.left_after_round, 0)) ||
      !(back === null || (r.left_after_round !== null && whole(back, r.left_after_round + 1))) ||
      gaps === null ||
      // T15 F4: the current stint's leave is at or after the last earlier return (she played that round).
      (gaps.length > 0 && r.left_after_round !== null && r.left_after_round < gaps[gaps.length - 1]![1])
    ) {
      throw new Error(`americano presence: stage ${stageId}'s row for person ${r.person_id} is out of range (${JSON.stringify(r)})`);
    }
    out.set(r.person_id, { joined_before_round: r.joined_before_round, sit_out_baseline: r.sit_out_baseline, left_after_round: r.left_after_round, returned_before_round: back, earlier_gaps: gaps });
  }
  return out;
}

/** The stage's presence rows, by person. A person with no row is not in the map: the caller reads `NO_PRESENCE_ROW` for them. */
export async function readPresence(tx: Tx, stageId: string): Promise<Map<string, Presence>> {
  const rows = await tx<PresenceRow[]>`
    select person_id, joined_before_round, sit_out_baseline, left_after_round, returned_before_round, earlier_gaps from americano_presence where stage_id = ${stageId}`;
  return presenceOf(stageId, rows);
}

/**
 * Round 1's field, written whole when a Generate draws round 1: each of `personIds` in the field from round 1 with no baseline and no
 * leave, and every other row of the stage removed (a stage whose rounds were all removed holds no stale field when round 1 is drawn again). ONE
 * statement: the upsert and the delete touch disjoint keys. The org is the stage's own (a row can never name another org's stage under the
 * caller's org; the RLS check asks the same). Empty list: the stage's rows are removed and none written (no caller draws an empty round:
 * fewer than 4 players is refused first, RB7-E1).
 */
export async function writeRoundOneField(tx: Tx, stageId: string, personIds: readonly string[]): Promise<void> {
  const ids = [...new Set(personIds)];
  await tx`
    with written as (
      insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline, left_after_round, updated_at)
      select s.id, p.person_id, s.org_id, 1, 0, null, now()
        from stages s cross join unnest(${ids}::uuid[]) as p(person_id)
       where s.id = ${stageId}
      on conflict (stage_id, person_id) do update
        set joined_before_round = 1, sit_out_baseline = 0, left_after_round = null, returned_before_round = null, earlier_gaps = '[]'::jsonb,
            baseline_before_return = null, waiting_since = null, updated_at = now()
      returning person_id
    )
    delete from americano_presence where stage_id = ${stageId} and not (person_id = any(${ids}::uuid[]))`;
}

/**
 * App PR B Task 8 (RB7-O5, B9): a late join, in the field from `joinedBeforeRound` with `baseline` sit-outs. The org is the stage's own
 * (as `writeRoundOneField`).
 *
 * Fix round 1 (I5; controller ruling, overruling the plan's "a re-join replaces the row"): a person who already holds a row RETURNS. The
 * original join stays (B7: only rounds before JOINING are missed, so a bye sat before leaving stays a bye and keeps its credit), the gap
 * after the leave is missed, and the field reads again from `joinedBeforeRound` (`returned_before_round`). Back before a round after the
 * leave was played (`joinedBeforeRound <= left + 1`, or a row that never left) is no gap at all: the leave is cleared and the baseline is what it
 * was (T15 fix round 2, B-9: she missed no round, so her rotation is her own). After a gap, or for a person never in the field, the baseline
 * only rises - to `baseline - ownSitOuts` above the stored one, so their rotation reaches the present field's fewest (B9) without paying twice
 * for the sit-outs they earned.
 */
export async function writeJoin(tx: Tx, stageId: string, personId: string, joinedBeforeRound: number, baseline: number, ownRotation = 0): Promise<void> {
  const [row] = await tx<{ joined_before_round: number; sit_out_baseline: number; left_after_round: number | null; returned_before_round: number | null;
                          earlier_gaps: [number, number][] }[]>`
    select joined_before_round, sit_out_baseline, left_after_round, returned_before_round, earlier_gaps from americano_presence
     where stage_id = ${stageId} and person_id = ${personId}`;
  if (row === undefined) {
    await tx`
      insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline, left_after_round, updated_at)
      select s.id, ${personId}, s.org_id, ${joinedBeforeRound}, ${baseline}, null, now() from stages s where s.id = ${stageId}`;
    return;
  }
  const noGap = row.left_after_round === null || joinedBeforeRound <= row.left_after_round + 1;
  // Defect fix (ruling "candidate defect"): a row that was NEVER in the field (`writeLeave`'s floor: left before the round joined) holds
  // no stint to return to - the re-join is a join, from `joinedBeforeRound`, with no leave and no gap (no "left after round N" chip). The
  // presence rules' one predicate (ruling "defect I-1").
  const neverIn = neverInField(row);
  const returns = !(noGap || neverIn);
  const raised = noGap && !neverIn ? row.sit_out_baseline : row.sit_out_baseline + Math.max(0, baseline - ownRotation);
  // T15 F4 (review N3): a return records the baseline it raised from, so a leave before any round of it is played restores it exactly.
  await tx`
    update americano_presence
       set joined_before_round = ${neverIn ? joinedBeforeRound : row.joined_before_round},
           sit_out_baseline = ${raised},
           left_after_round = ${returns ? row.left_after_round : null},
           returned_before_round = ${returns ? joinedBeforeRound : null},
           baseline_before_return = ${returns ? row.sit_out_baseline : null},
           waiting_since = null,
           updated_at = now()
     where stage_id = ${stageId} and person_id = ${personId}`;
}

/**
 * Fix round 4: an active player the session could not seat waits for a place from now (`waiting_since`; one already waiting keeps their turn). The row
 * of one never in the field (`neverInField`: left before the round joined), so no round, no bye and no chip is theirs, and a place that frees makes it
 * a plain join (`writeJoin`). One whose row already says they left keeps it, their rounds with it: only the wait is written.
 */
export async function writeWaiting(tx: Tx, stageId: string, personId: string, joinsBefore: number): Promise<void> {
  await tx`
    insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline, left_after_round, waiting_since, updated_at)
    select s.id, ${personId}, s.org_id, ${joinsBefore}, 0, ${joinsBefore - 1}, clock_timestamp(), now() from stages s where s.id = ${stageId}
    on conflict (stage_id, person_id) do update
      set waiting_since = coalesce(americano_presence.waiting_since, excluded.waiting_since), updated_at = now()
      where americano_presence.left_after_round is not null and americano_presence.returned_before_round is null`;
}

/**
 * App PR B Task 8 (RB7-O8): an early leave - the last round the person was in the field for. A person with no row (a stage drawn before
 * V580) gets one, in the field from `joinedIfNew` (the table's own reading of them), so the leave is recorded by round. A leave already
 * recorded stands (a cascade resumed after a cut-off run records nothing new) and is answered; a re-join (`writeJoin`) clears it.
 *
 * NEVER IN THE FIELD (defect fix, ruling "candidate defect", Task 12's model): a leave before the round before joining - a late joiner
 * withdrawn before the round they joined before (a mexicano's joiner while the newest round is still open, RB7-O7; an americano's joiner
 * once a Match Day call that set their join round was undone, RB7-O6) - is recorded at the table's floor (`americano_presence_leave_after_join`):
 * `left_after_round = joined - 1`, zero rounds in the field, so no bye, no redraw owed and no "left after round N" chip (the view's
 * `field_changes`). It was a plain Error (an unnamed 500). What is left is input no door can build (a round that is not a whole number
 * from 0, a join that is not one from 1): refused by name, `americanoLeaveRefusal` - the app's own defect, never guidance.
 */
export async function writeLeave(tx: Tx, stageId: string, personId: string, leftAfterRound: number, joinedIfNew: number): Promise<number> {
  if (!americanoLeaveInputValid(leftAfterRound, joinedIfNew)) {
    throw americanoLeaveRefusal(leftAfterRound, joinedIfNew);
  }
  const [row] = await tx<{ joined_before_round: number; left_after_round: number | null; returned_before_round: number | null; earlier_gaps: [number, number][] }[]>`
    select joined_before_round, left_after_round, returned_before_round, earlier_gaps from americano_presence where stage_id = ${stageId} and person_id = ${personId}`;
  // I5: a returned leaver leaving again. Gone before a round of the return was played: the return is undone, the first leave stands
  // exactly - and the baseline the return raised goes back (T15 F4, review N3). Otherwise (T15 F4, review I7) every stint is kept: the gap
  // just closed joins `earlier_gaps`, the join stays, and the new leave is recorded - the first stint's byes stand, its gap stays missed.
  if (row !== undefined && row.returned_before_round !== null) {
    if (leftAfterRound < row.returned_before_round) {
      await tx`
        update americano_presence set returned_before_round = null, sit_out_baseline = coalesce(baseline_before_return, sit_out_baseline),
                                      baseline_before_return = null, updated_at = now()
         where stage_id = ${stageId} and person_id = ${personId}`;
      return row.left_after_round!;
    }
    await tx`
      update americano_presence
         set earlier_gaps = earlier_gaps || jsonb_build_array(jsonb_build_array(${row.left_after_round!}::int, ${row.returned_before_round}::int)),
             left_after_round = ${leftAfterRound}, returned_before_round = null, baseline_before_return = null, updated_at = now()
       where stage_id = ${stageId} and person_id = ${personId}`;
    return leftAfterRound;
  }
  // T15 fix round 2 (B-2): back in the field with the last gap closed, and leaving before the round that return began (the Match Day call that
  // started it was undone): nothing of the return was played, so that gap is open again - the same rule as the undone return above.
  const lastGap = row?.earlier_gaps.at(-1);
  if (row !== undefined && row.left_after_round === null && lastGap !== undefined && leftAfterRound < lastGap[1]) {
    await tx`
      update americano_presence set left_after_round = ${lastGap[0]}, earlier_gaps = earlier_gaps - (-1), updated_at = now()
       where stage_id = ${stageId} and person_id = ${personId}`;
    return lastGap[0];
  }
  const joined = row?.joined_before_round ?? joinedIfNew;
  // Never in the field: left before the round before joining reads as the round before joining (the CHECK's floor).
  const left = recordedLeaveRound(leftAfterRound, joined);
  const [stored] = await tx<{ left_after_round: number }[]>`
    insert into americano_presence (stage_id, person_id, org_id, joined_before_round, sit_out_baseline, left_after_round, updated_at)
    select s.id, ${personId}, s.org_id, ${joined}, 0, ${left}, now() from stages s where s.id = ${stageId}
    on conflict (stage_id, person_id) do update
      set left_after_round = coalesce(americano_presence.left_after_round, excluded.left_after_round), waiting_since = null, updated_at = now()
    returning left_after_round`;
  if (!stored) throw new Error(`americano presence: stage ${stageId} not found`);
  return stored.left_after_round;
}
