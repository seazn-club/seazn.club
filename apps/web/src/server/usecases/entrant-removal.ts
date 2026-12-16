import "server-only";
// G5 #59 (owner pick D1): "Remove, added by mistake" after Start. Before Start an entrant is deleted outright; after it only a
// withdrawal or a disqualification existed, and both leave the entrant in the table. This is the rule for the in-between: when a
// started division may still hard-delete an entrant, asked by the delete (under its division lock) and by the Entrants tab (to
// offer the button) from ONE read, so the screen never offers what the server then refuses.
//
// Three conditions, all required:
//  - the DIVISION is `active`: Start has been pressed and the division is not finished. A `scheduled` division (a published timetable,
//    Start not pressed) and a `completed` one keep the answer they always had, 409 `ENTRANT_DIVISION_STARTED`.
//  - the FORMAT is one whose lines the delete already unwinds: every stage of the division is a root league, group or Swiss
//    (`REMOVE_AFTER_START_KINDS`; no progression, no `qualified` feed). A ladder, an americano or mexicano, a knockout, a double
//    elimination and everything fed by another stage stay Withdraw-only - a division with no stage at all too: the empty set of
//    stages must not read as "every stage is open".
//  - the ENTRANT is in the field and not held by play. A withdrawn or disqualified row is a record of a departure, so it stays (the
//    answer is the same 409 `ENTRANT_DIVISION_STARTED`). Play is the ONE house "this match has started" predicate for every line,
//    league, group and Swiss alike (`fixtureStartedSql`: a result, any recorded evidence - a forfeit and a withdrawal's expunge
//    included - an online game, a Match Day call that still holds; a bye line is no start). A league or group line holds its own two
//    players. A Swiss round is held as a whole - the delete puts every round the entrant sits in back onto its shells
//    (`unseatSwissRoundsSeatingEntrant`), and a round with a started board refuses that - so one started board holds its unplayed
//    players and its bye holder with it, and so does a round that was merely opened for online play or called to a court.
//
// The write keeps its own backstops (`dropEntrantFromRoundRobins`, `unseatSwissRoundsSeatingEntrant`); this check runs first so the
// refusal is a named code in the organiser's language rather than whichever guard the delete happened to reach.
import { withTenant, type Tx } from "@/lib/db";
import { FIELD_ENTRANT_STATUSES } from "@/lib/entrant-field";
import { HttpError } from "@/lib/errors";
import { swissRoundHasPlayedResult } from "@/lib/swiss-shell";
import type { AuthCtx } from "@/server/api-v1/auth";
import { fixtureStartedSql } from "./fixture-started-sql";
import { roundRobinRefusal } from "./roundrobin-refusal";
import { lockSwissBoardAppends } from "./stages";

/** The stage kinds whose lines a delete after Start can unwind (owner D1). */
export const REMOVE_AFTER_START_KINDS: ReadonlySet<string> = new Set(["league", "group", "swiss"]);

/** The columns of a Swiss board `swissRoundHasPlayedResult` reads, plus the stage it sits in. */
interface SwissBoard {
  id: string;
  stage_id: string;
  ext_key: string | null;
  round_no: number;
  status: string;
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}

export interface RemovalAfterStart {
  /** False when the division is not `active`, or its format is not one D1 opens: nobody can be removed, whatever they have played. */
  open: boolean;
  /** The division's entrants held by play (always empty when `open` is false: it is not asked then). */
  held: ReadonlySet<string>;
  /** The division's entrants no longer in the field (withdrawn, disqualified): a departure is a record, not a mistake (always empty when `open` is false). */
  departed: ReadonlySet<string>;
}

/**
 * The answer, for the whole division, inside the caller's transaction. The delete calls it after the division lock; the tab's read
 * (`removableEntrantIds`) opens its own transaction around it.
 */
export async function readRemovalAfterStart(tx: Tx, divisionId: string): Promise<RemovalAfterStart> {
  const [division] = await tx<{ status: string }[]>`select status from divisions where id = ${divisionId}`;
  const stages = await tx<{ kind: string; rooted: boolean }[]>`
    select kind, (progression is null and not (config ? 'qualified')) as rooted
      from stages where division_id = ${divisionId}`;
  const open = division?.status === "active" && stages.length > 0 && stages.every((s) => REMOVE_AFTER_START_KINDS.has(s.kind) && s.rooted);
  if (!open) return { open, held: new Set(), departed: new Set() };

  const held = new Set<string>();
  // A league or group: the entrants on any line that has started.
  const onStartedLines = await tx<{ id: string }[]>`
    select distinct seat.id
      from fixtures f
      join stages st on st.id = f.stage_id
      cross join lateral (values (f.home_entrant_id), (f.away_entrant_id)) as seat(id)
     where st.division_id = ${divisionId} and st.kind in ('league', 'group') and seat.id is not null
       and ${fixtureStartedSql(tx, "f")}`;
  for (const r of onStartedLines) held.add(r.id);

  // A Swiss: everybody seated in a round that holds a started board (the SAME predicate, so an online game or a Match Day call
  // holds the round as a played board does) or the Unpair guard's played result, the unseat's own first refusal.
  const swiss = await tx<(SwissBoard & { started: boolean })[]>`
    select f.id, f.stage_id, f.ext_key, f.round_no, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id,
           ${fixtureStartedSql(tx, "f")} as started
      from fixtures f join stages st on st.id = f.stage_id
     where st.division_id = ${divisionId} and st.kind = 'swiss'`;
  const byRound = new Map<string, (SwissBoard & { started: boolean })[]>();
  for (const f of swiss) {
    const key = `${f.stage_id}:${f.round_no}`;
    const round = byRound.get(key);
    if (round === undefined) byRound.set(key, [f]);
    else round.push(f);
  }
  for (const round of byRound.values()) {
    if (!round.some((f) => f.started) && !swissRoundHasPlayedResult(round, round[0]!.round_no)) continue;
    for (const f of round) for (const id of [f.home_entrant_id, f.away_entrant_id]) if (id !== null) held.add(id);
  }

  const gone = await tx<{ id: string }[]>`
    select id from entrants where division_id = ${divisionId} and not (status = any(${[...FIELD_ENTRANT_STATUSES]}))`;
  return { open, held, departed: new Set(gone.map((e) => e.id)) };
}

/**
 * The delete's gate after Start, under the caller's division lock: throws 409 `ENTRANT_DIVISION_STARTED` for a division or a format
 * D1 does not open, and for an entrant who has left the field (the code the delete has always answered, so the Withdraw pointer
 * keeps working), and 409 `ENTRANT_HAS_PLAYED` for an entrant held by play. The append lock a score append takes goes on the
 * entrant's own lines AND on every board of each Swiss round they sit in (the delete unseats the whole round, so a first event on
 * any of its boards must either be seen by the read below or wait until the delete is done), in sorted order after the division
 * lock: a scorer in flight is met by the named refusal, never by the unseat's own English one.
 */
export async function refuseRemovalAfterStart(tx: Tx, divisionId: string, entrantId: string): Promise<void> {
  const boards = await tx<{ id: string }[]>`
    select f.id from fixtures f
     where f.division_id = ${divisionId}
       and (${entrantId} in (f.home_entrant_id, f.away_entrant_id)
            or exists (select 1 from fixtures m join stages s on s.id = m.stage_id
                        where s.kind = 'swiss' and m.stage_id = f.stage_id and m.round_no = f.round_no
                          and ${entrantId} in (m.home_entrant_id, m.away_entrant_id)))`;
  await lockSwissBoardAppends(tx, boards.map((l) => l.id));
  const { open, held, departed } = await readRemovalAfterStart(tx, divisionId);
  if (!open || departed.has(entrantId)) {
    throw new HttpError(409, "This division has started — withdraw the entrant instead of deleting", "ENTRANT_DIVISION_STARTED", { withdraw: true });
  }
  if (held.has(entrantId)) throw roundRobinRefusal("ENTRANT_HAS_PLAYED", { withdraw: true });
}

/**
 * The entrants of an ACTIVE division the Entrants tab may offer "Remove, added by mistake" to: exactly the ones `deleteEntrant` would
 * accept (the same read). Empty before Start (the plain Delete is offered there), for a finished or merely scheduled division and for
 * a format D1 does not open.
 */
export async function removableEntrantIds(auth: AuthCtx, divisionId: string): Promise<ReadonlySet<string>> {
  return withTenant(auth.orgId, async (tx) => {
    const { open, held, departed } = await readRemovalAfterStart(tx, divisionId);
    if (!open) return new Set<string>();
    const entrants = await tx<{ id: string }[]>`select id from entrants where division_id = ${divisionId}`;
    return new Set(entrants.map((e) => e.id).filter((id) => !held.has(id) && !departed.has(id)));
  });
}
