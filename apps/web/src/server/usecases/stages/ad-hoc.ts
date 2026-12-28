import "server-only";
// Fixtures written outside bulk generation: ladder challenges and ad-hoc single
// fixtures.

import { withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { americanoAdhocRefusal } from "@/lib/americano-door";
import { swissRefusal } from "../swiss-refusal";
import { roundRobinRefusal } from "../roundrobin-refusal";
import { hasActiveAbandonSql } from "../../engine-db/recorded-abandon";
import { adhocRoundPlan, type AdhocRoundDefault } from "@/lib/adhoc-round";
import type { AuthCtx } from "@/server/api-v1/auth";
import { afterScheduleWrite, courtVenueIds, divisionLockState } from "../schedule";
import { SCHEDULE_LOCKED_CODE, SCHEDULE_LOCKED_MESSAGE } from "@/lib/schedule-lock";
// #8 sibling fix: reuse the SAME not-found codes `venues.ts` already
// throws for a bad court_id/venue_id, instead of minting new ones, so
// addFixture's error is indistinguishable from every other "not a real
// court/venue in this org" 404 in the product.
import { VENUE_NOT_FOUND_CODE, COURT_NOT_FOUND_CODE } from "../venues";
import { lockLadder } from "./ladder-organiser";
import { challengeRefusal, openLadderBook, recordChallenge, refused } from "../ladder";

// ---------------------------------------------------------------------------
// Ladder challenges (Jul3/08 §6): no pre-generated fixtures — players issue
// challenges within range; the result reorders the ladder (scoring hook).
// ---------------------------------------------------------------------------

/**
 * A challenge on a ladder that exists. The plan (`formats.advanced`) is NOT asked here (Event Pass programme C4, owner 2026-12-08):
 * it gates CREATING a ladder or an Americano stage (`createStages`, `createFromTemplate`: usecases/format-gates.ts), so a ladder that
 * exists was made while the plan or the pass allowed it, and that is proof enough. The pass ending, or the club leaving Pro, does not
 * stop a ladder that is under way. A NEW ladder stays refused.
 */
export async function issueChallenge(
  auth: AuthCtx,
  stageId: string,
  input: { challenger_id: string; opponent_id: string },
  /** `mayAsk` is what a player's own challenge is asked before the ladder's rules (ladder-selfserve/challenge.ts), under the same lock and in the
   *  same transaction; it throws to refuse. An organiser is asked nothing more: their route has let them in. */
  opts: { mayAsk?: (tx: Tx) => Promise<void> } = {},
): Promise<{ fixture_id: string; ladder_order: string[]; reply_due_at: string }> {
  const write = await withTenant(auth.orgId, async (tx) => {
    const { divisionId, competitionId } = await lockLadder(tx, stageId);
    await opts.mayAsk?.(tx);
    const { challenger_id: challenger, opponent_id: defender } = input;
    // The ladder, its limits and its open challenges, read under the `division:` lock that a change of any of them takes too (the limits:
    // ladder-settings.ts, RB7-D21), and the one judge of who may challenge whom (ladder/book.ts), which the screens read as well. The first
    // challenge starts the ladder from its seeds (RB7-D6).
    //
    // Backstop (ladder-late-entry.ts): the doors that admit an entrant join them to the ladder themselves; a door that ever forgot would strand
    // a player as "foreign", so everyone in the field who holds no rung joins here, before the challenge is judged.
    const book = await openLadderBook(tx, stageId);
    const refusal = challengeRefusal(book, challenger, defender);
    if (refusal) throw refused(refusal);
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${stageId}`;
    const [fixture] = await tx<{ id: string }[]>`
      insert into fixtures (stage_id, division_id, round_no, seq_in_round,
                            home_entrant_id, away_entrant_id, ext_key, status)
      values (${stageId}, ${divisionId}, ${n + 1}, 1,
              ${challenger}, ${defender}, ${"ch-" + String(n + 1)}, 'scheduled')
      returning id`;
    const { replyDueAt } = await recordChallenge(tx, stageId, book, { fixtureId: fixture!.id, challenger, defender });
    return { out: { fixture_id: fixture!.id, ladder_order: book.rungs, reply_due_at: replyDueAt }, divisionId, competitionId };
  });
  // R10e (found): a challenge puts a fixture on the division's board, so the
  // hub drops in one DEL after the commit and the division push follows it.
  // The fixture is new: no fixture key to drop, nobody watching its centre.
  afterScheduleWrite(write.divisionId, write.competitionId, "schedule", []);
  return write.out;
}

// ---------------------------------------------------------------------------
// Ad-hoc single fixture (PROMPT-66): a replay, a friendly, a manual
// tie-breaker or a missing match, added to an already-running stage. League /
// group standings fold every fixture, so the added match is a real result;
// bracket kinds have no slot for a loose fixture and reject it.
//
// W3 RB3-15 A (spec §8 Q1, ruling 252; #846 SW-M3/M4/M5): Swiss is refused by
// name. Its rounds are paired by the system, and a loose board made phantom
// byes and broke the round shells. Legacy `adhoc-N` rows already on a Swiss
// stage stay live (carried-forward.ts C7, swiss-shell.ts read them).
// `stages-panel.tsx` keeps the same set for the desk's Add match trigger.
// ---------------------------------------------------------------------------

const ADHOC_STAGE_KINDS = new Set(["league", "group"]);

export async function addFixture(
  auth: AuthCtx,
  stageId: string,
  input: {
    home_entrant_id: string;
    away_entrant_id: string;
    round_no?: number;
    scheduled_at?: string | null;
    // P9 pass 3c-2: this writer was the one cutover pass 3a missed — it still
    // accepted and inserted the free-text `venue` column. Real venue/court by
    // id, matching every other fixture-touching writer (moveFixture et al.).
    venue_id?: string | null;
    court_id?: string | null;
  },
  /**
   * W5 T3 (X-BD-6, RB5-S5): the round a match lands in when `input.round_no` names none. `latest_free` (the default) is the latest
   * existing round where NEITHER side is seated, else a new round after the last (`lib/adhoc-round.ts`, the same plan the form's
   * select is drawn from). `append` is always a new round at `max(round) + 1`: the quick-match decider's documented rule
   * (`quick-match-add.ts`), which must not move: a Not played quick-match line is `cancelled` and so "free", and the decider is
   * not a replacement for it.
   */
  opts: { roundDefault?: AdhocRoundDefault } = {},
): Promise<{ fixture_id: string }> {
  const roundDefault: AdhocRoundDefault = opts.roundDefault ?? "latest_free";
  const write = await withTenant(auth.orgId, async (tx) => {
    const [stage] = await tx<{ division_id: string; kind: string; status: string; competition_id: string; mode: string | null }[]>`
      select s.division_id, s.kind, s.status, d.competition_id, s.config->>'mode' as mode
      from stages s join divisions d on d.id = s.division_id
      where s.id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind === "ladder") {
      throw new HttpError(422, "ladder matches are created with challenges, not ad-hoc fixtures");
    }
    // W7a Task 10 (RB7-M8): the refusal names the door that exists - Draw next round on a mexicano, Generate on an americano - by code
    // (AMERICANO_ADHOC_REFUSED, `{mode}`), so the organiser reads it in their language (lib/americano-error.ts).
    if (stage.kind === "americano") throw americanoAdhocRefusal(stage.mode === "mexicano" ? "mexicano" : "americano");
    // X-SW-21: before the generic bracket refusal, so the organiser reads why
    // and where friendlies go instead of "no slot in the tree".
    if (stage.kind === "swiss") throw swissRefusal("SWISS_ADHOC_REFUSED");
    if (!ADHOC_STAGE_KINDS.has(stage.kind)) {
      throw new HttpError(422, "can't add a loose fixture to a bracket — it has no slot in the tree");
    }
    if (stage.status === "complete") {
      throw new HttpError(422, "this stage is complete — a completed table doesn't take new matches");
    }
    if (input.home_entrant_id === input.away_entrant_id) {
      throw new HttpError(422, "an entrant cannot play itself");
    }
    await tx`select pg_advisory_xact_lock(hashtext(${"division:" + stage.division_id}))`;
    // An ad-hoc fixture carries client-supplied `scheduled_at` and `court_id`
    // straight into the board — a timetable write by another name, and one a
    // frozen division refuses on the same terms as `moveFixture`, which is the
    // path the board's own drag uses to write those two columns.
    //
    // AFTER the existence check and the advisory lock, matching every other
    // site; an unknown stage id still 404s.
    const lockState = await divisionLockState(tx, stage.division_id);
    if (lockState.frozen) {
      throw new HttpError(422, SCHEDULE_LOCKED_MESSAGE, SCHEDULE_LOCKED_CODE);
    }
    const entrants = await tx<{ id: string }[]>`
      select id from entrants
      where division_id = ${stage.division_id}
        and id in (${input.home_entrant_id}, ${input.away_entrant_id})`;
    if (entrants.length !== 2) {
      throw new HttpError(422, "both entrants must belong to this stage's division");
    }
    // #14 sibling fix: `court_id`/`venue_id` are FK-restricted but the FK is
    // `deferrable initially deferred` (V367) — an id that isn't a real court/
    // venue of this org would otherwise only fail at COMMIT time, as a raw
    // Postgres foreign_key_violation (500), not a clean 4xx. `tx` is already
    // RLS-scoped to this org, so existence here IS the ownership check —
    // same pattern venues.ts's own writers use for the same tables.
    if (input.court_id) {
      const [court] = await tx<{ id: string }[]>`select id from courts where id = ${input.court_id}`;
      if (!court) throw new HttpError(404, "court not found", COURT_NOT_FOUND_CODE);
    }
    if (input.venue_id) {
      const [venue] = await tx<{ id: string }[]>`select id from venues where id = ${input.venue_id}`;
      if (!venue) throw new HttpError(404, "venue not found", VENUE_NOT_FOUND_CODE);
    }
    // Group stages: the match must land in the entrants' pool so the right
    // table folds it. Inferred from the stage's existing fixtures — no
    // separate pool-membership lookup exists or is needed.
    let poolId: string | null = null;
    if (stage.kind === "group") {
      const pools = await tx<{ pool_id: string | null }[]>`
        select distinct pool_id from fixtures
        where stage_id = ${stageId}
          and (home_entrant_id in (${input.home_entrant_id}, ${input.away_entrant_id})
            or away_entrant_id in (${input.home_entrant_id}, ${input.away_entrant_id}))`;
      const ids = [...new Set(pools.map((p) => p.pool_id))];
      if (ids.length !== 1 || ids[0] == null) {
        throw new HttpError(422, "both entrants must be in the same pool of this stage");
      }
      poolId = ids[0];
    }
    // A line "seats" its two sides unless it is voided (`cancelled`: Not played, a called-off match) or a withdrawal EXPUNGED it
    // (it left the table altogether, so nothing is owed on it): the same reading the form's select takes.
    const lines = await tx<{ round_no: number; home: string | null; away: string | null; seats: boolean }[]>`
      select f.round_no, f.home_entrant_id as home, f.away_entrant_id as away,
             (f.status <> 'cancelled' and not ${hasActiveAbandonSql(tx, "f", { expunge: true })}) as seats
      from fixtures f where f.stage_id = ${stageId}`;
    const plan = adhocRoundPlan(lines, input.home_entrant_id, input.away_entrant_id, roundDefault);
    // An explicit round must exist or be the next one: a round two past the table would leave a hole no round-robin view can draw.
    if (input.round_no !== undefined && input.round_no > plan.newRound) throw roundRobinRefusal("RR_ADHOC_ROUND_INVALID");
    const round = input.round_no ?? plan.suggested;
    const [{ nextSeq }] = await tx<{ nextSeq: number }[]>`
      select coalesce(max(seq_in_round), 0)::int + 1 as "nextSeq"
      from fixtures where stage_id = ${stageId} and round_no = ${round}`;
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${stageId}`;
    // Review wave 2: the venue is DERIVED from the court, exactly as
    // `applySchedule`/`moveFixture`/the joint apply now do. Accepting both
    // independently let a caller post Venue A's court with Venue B's
    // `venue_id` and create a fixture whose venue contradicts the court it
    // sits on — the FK only checks each id belongs to the org, never that the
    // two agree. A court with no resolvable venue falls back to the supplied
    // value, so a venue-only ad-hoc fixture still works.
    const adhocVenueId =
      input.court_id != null
        ? ((await courtVenueIds(tx)).get(input.court_id) ?? input.venue_id ?? null)
        : (input.venue_id ?? null);
    const [fixture] = await tx<{ id: string }[]>`
      insert into fixtures (stage_id, division_id, pool_id, round_no, seq_in_round,
                            home_entrant_id, away_entrant_id, ext_key, status, scheduled_at,
                            venue_id, court_id)
      values (${stageId}, ${stage.division_id}, ${poolId}, ${round}, ${nextSeq},
              ${input.home_entrant_id}, ${input.away_entrant_id}, ${"adhoc-" + String(n + 1)},
              'scheduled', ${input.scheduled_at ?? null},
              ${adhocVenueId}, ${input.court_id ?? null})
      returning id`;
    return { out: { fixture_id: fixture!.id }, divisionId: stage.division_id, competitionId: stage.competition_id };
  });
  // R10e (found): an ad-hoc fixture lands on the hub with its kick-off and
  // court, so the hub drops in one DEL after the commit and the division push
  // follows it. The fixture is new: no fixture key, no fixture push.
  afterScheduleWrite(write.divisionId, write.competitionId, "schedule", []);
  return write.out;
}