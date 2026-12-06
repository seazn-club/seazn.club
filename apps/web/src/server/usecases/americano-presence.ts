import "server-only";
// W7a app PR B Task 7 (RB7-B7, B9, O5, A9; X-AM-1..5; V577 `americano_presence`): who is in an americano or mexicano session's field,
// by ROUND. A row says the first round the person is in the field for (`joined_before_round`: a round before it was missed, B7 - neither
// a bye nor a credit), the sit-outs a late joiner starts with (`sit_out_baseline`, B9: rotation only), and the last round they were in the
// field for when they left (`left_after_round`).
//
// THE reading: a person with no row reads {1, 0, null} - in the field from round 1, no baseline, never left - so a stage with no rows
// reads that for everyone. One mapping (`presenceOf`) serves `readPresence` and the table's own one-statement read (`americano.ts`), so
// the table, the mexicano draw and the panel read the same rows.
//
// Writers: Generate writes round 1's field (`writeRoundOneField`, stages/generators.ts) when it draws round 1 - a Generate over a stage that
// holds no round (Rebuild refuses an americano, STAGE_NOT_ROOT); Task 8 writes the late join and the early leave.
import type { Tx } from "@/lib/db";

export interface Presence {
  joined_before_round: number;
  sit_out_baseline: number;
  left_after_round: number | null;
}

/** The reading of a person with no row (and of every person on a stage with none). */
export const NO_PRESENCE_ROW: Presence = Object.freeze({ joined_before_round: 1, sit_out_baseline: 0, left_after_round: null });

/** A stored row as read (the column names, as SQL and `json_build_object` give them). */
export interface PresenceRow extends Presence {
  person_id: string;
}

const whole = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

/** The rows by person. The table's CHECKs hold every value in range; a row that does not is a broken read, refused by name (never read as
 *  a default, which would move a bye). */
export function presenceOf(stageId: string, rows: readonly PresenceRow[]): Map<string, Presence> {
  const out = new Map<string, Presence>();
  for (const r of rows) {
    if (!whole(r.joined_before_round, 1) || !whole(r.sit_out_baseline, 0) || !(r.left_after_round === null || whole(r.left_after_round, 0))) {
      throw new Error(`americano presence: stage ${stageId}'s row for person ${r.person_id} is out of range (${JSON.stringify(r)})`);
    }
    out.set(r.person_id, { joined_before_round: r.joined_before_round, sit_out_baseline: r.sit_out_baseline, left_after_round: r.left_after_round });
  }
  return out;
}

/** The stage's presence rows, by person. A person with no row is not in the map: the caller reads `NO_PRESENCE_ROW` for them. */
export async function readPresence(tx: Tx, stageId: string): Promise<Map<string, Presence>> {
  const rows = await tx<PresenceRow[]>`
    select person_id, joined_before_round, sit_out_baseline, left_after_round from americano_presence where stage_id = ${stageId}`;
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
        set joined_before_round = 1, sit_out_baseline = 0, left_after_round = null, updated_at = now()
      returning person_id
    )
    delete from americano_presence where stage_id = ${stageId} and not (person_id = any(${ids}::uuid[]))`;
}
