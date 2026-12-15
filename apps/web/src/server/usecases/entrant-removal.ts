import "server-only";
// G5 #59 (owner pick D1): "Remove, added by mistake" after Start. Before Start an entrant is deleted outright; after it only a
// withdrawal or a disqualification existed, and both leave the entrant in the table. This is the rule for the in-between: when a
// started division may still hard-delete an entrant, asked by the delete (under its division lock) and by the Entrants tab (to
// offer the button) from ONE read, so the screen never offers what the server then refuses.
//
// Two conditions, both required:
//  - the FORMAT is one whose lines the delete already unwinds: every stage of the division is a root league, group or Swiss
//    (`REMOVE_AFTER_START_KINDS`; no progression, no `qualified` feed). A ladder, an americano or mexicano, a knockout, a double
//    elimination and everything fed by another stage stay Withdraw-only - a division with no stage at all too: the empty set of
//    stages must not read as "every stage is open".
//  - the ENTRANT is not held by play. A league or group line is held by the house "this match has started" predicate
//    (`fixtureStartedSql`: a result, any recorded evidence - a forfeit and a withdrawal's expunge included - an online game, a Match
//    Day call that still holds; a bye line is no start). A Swiss round is held as a whole, by the Unpair guard
//    (`swissRoundHasPlayedResult`, or any evidence on any board): the delete puts every round the entrant sits in back onto its
//    shells (`unseatSwissRoundsSeatingEntrant`), and a round with a played board refuses that, so its unplayed players and its
//    bye holder are held with it.
//
// The write keeps its own backstops (`dropEntrantFromRoundRobins`, `unseatSwissRoundsSeatingEntrant`); this check runs first so the
// refusal is a named code in the organiser's language rather than whichever guard the delete happened to reach.
import { withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { swissRoundHasPlayedResult } from "@/lib/swiss-shell";
import type { AuthCtx } from "@/server/api-v1/auth";
import { fixtureEvidenceSql } from "./fixture-results-sql";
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
  /** False when the division's format is not one D1 opens: nobody can be removed, whatever they have played. */
  formatOpen: boolean;
  /** The division's entrants held by play (always empty when `formatOpen` is false: it is not asked then). */
  held: ReadonlySet<string>;
}

/**
 * The answer, for the whole division, inside the caller's transaction. The delete calls it after the division lock; the tab's read
 * (`removableEntrantIds`) opens its own transaction around it.
 */
export async function readRemovalAfterStart(tx: Tx, divisionId: string): Promise<RemovalAfterStart> {
  const stages = await tx<{ kind: string; rooted: boolean }[]>`
    select kind, (progression is null and not (config ? 'qualified')) as rooted
      from stages where division_id = ${divisionId}`;
  const formatOpen = stages.length > 0 && stages.every((s) => REMOVE_AFTER_START_KINDS.has(s.kind) && s.rooted);
  if (!formatOpen) return { formatOpen, held: new Set() };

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

  // A Swiss: everybody seated in a round that holds a played board or any recorded evidence.
  const swiss = await tx<SwissBoard[]>`
    select f.id, f.stage_id, f.ext_key, f.round_no, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id
      from fixtures f join stages st on st.id = f.stage_id
     where st.division_id = ${divisionId} and st.kind = 'swiss'`;
  if (swiss.length > 0) {
    const evidence = new Set(
      (
        await tx<{ id: string }[]>`
          select f.id from fixtures f join stages st on st.id = f.stage_id
           where st.division_id = ${divisionId} and st.kind = 'swiss' and (${fixtureEvidenceSql(tx, "f")})`
      ).map((r) => r.id),
    );
    const byRound = new Map<string, SwissBoard[]>();
    for (const f of swiss) {
      const key = `${f.stage_id}:${f.round_no}`;
      const round = byRound.get(key);
      if (round === undefined) byRound.set(key, [f]);
      else round.push(f);
    }
    for (const round of byRound.values()) {
      if (!round.some((f) => evidence.has(f.id)) && !swissRoundHasPlayedResult(round, round[0]!.round_no)) continue;
      for (const f of round) for (const id of [f.home_entrant_id, f.away_entrant_id]) if (id !== null) held.add(id);
    }
  }
  return { formatOpen, held };
}

/**
 * The delete's gate after Start, under the caller's division lock: throws 409 `ENTRANT_DIVISION_STARTED` for a format D1 does not
 * open (the code the delete has always answered, so the Withdraw pointer keeps working) and 409 `ENTRANT_HAS_PLAYED` for an entrant
 * held by play. The entrant's boards take the same append lock a score append takes, in sorted order after the division lock, so a
 * first event in flight is either seen by the read below or finds the lines gone.
 */
export async function refuseRemovalAfterStart(tx: Tx, divisionId: string, entrantId: string): Promise<void> {
  const lines = await tx<{ id: string }[]>`
    select id from fixtures where division_id = ${divisionId} and ${entrantId} in (home_entrant_id, away_entrant_id)`;
  await lockSwissBoardAppends(tx, lines.map((l) => l.id));
  const { formatOpen, held } = await readRemovalAfterStart(tx, divisionId);
  if (!formatOpen) {
    throw new HttpError(409, "This division has started — withdraw the entrant instead of deleting", "ENTRANT_DIVISION_STARTED", { withdraw: true });
  }
  if (held.has(entrantId)) throw roundRobinRefusal("ENTRANT_HAS_PLAYED", { withdraw: true });
}

/**
 * The entrants of a STARTED division the Entrants tab may offer "Remove, added by mistake" to: exactly the ones `deleteEntrant` would
 * accept (the same read). Empty before Start (the plain Delete is offered there) and for a format D1 does not open.
 */
export async function removableEntrantIds(auth: AuthCtx, divisionId: string): Promise<ReadonlySet<string>> {
  return withTenant(auth.orgId, async (tx) => {
    const [division] = await tx<{ status: string }[]>`select status from divisions where id = ${divisionId}`;
    if (division === undefined || division.status === "setup") return new Set<string>();
    const { formatOpen, held } = await readRemovalAfterStart(tx, divisionId);
    if (!formatOpen) return new Set<string>();
    const entrants = await tx<{ id: string }[]>`select id from entrants where division_id = ${divisionId}`;
    return new Set(entrants.map((e) => e.id).filter((id) => !held.has(id)));
  });
}
