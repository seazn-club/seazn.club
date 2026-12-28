import "server-only";
// One challenge as every self-serve write opens it: read under the locks a score, a cancel and a withdrawal of the same match take. And the one
// reading of what the clock may do to it: "is a reported result waiting", "does it count by itself", "does a late reply lose it".
import type postgres from "postgres";
import { sql, withTenant, type Tx } from "@/lib/db";
import { divisionScoringClosed } from "@/lib/division-phase";
import { HttpError } from "@/lib/errors";
import { SELF_SERVE_REFUSALS, type SelfServeRefusalCode } from "@/lib/ladder/self-serve";
import type { FinalScoreEvent, FinalScoreInput } from "@/lib/ladder/final-score";
import type { AuthCtx } from "@/server/api-v1/auth";
import { FINISHED, refused } from "../ladder";

export function selfServeRefusal(code: SelfServeRefusalCode, extra?: Record<string, unknown>): HttpError {
  const { status, en } = SELF_SERVE_REFUSALS[code];
  return new HttpError(status, en, code, extra);
}

/** `ladder_challenges.reported_result` (V608). */
export interface ReportedResult {
  /** What the player typed, as `finalScoreForm` asked for it. */
  score: FinalScoreInput;
  events: FinalScoreEvent[];
  /** The score as the sport prints it, the challenger's side first. */
  headline: string | null;
  /** The entrant who won; null for a level match. */
  winner: string | null;
}

export interface ChallengeRow {
  fixture_id: string;
  stage_id: string;
  org_id: string;
  division_id: string;
  sport_key: string;
  /** The division has started, so its matches may be scored. */
  started: boolean;
  finished: boolean;
  challenger: string;
  defender: string;
  status: "open" | "accepted" | "played" | "cancelled" | "walkover";
  match_status: string;
  decided: boolean;
  /** The last event of the match's ledger, 0 for none. */
  tip: number;
  /** Moves with every change of the rules the match is played by (engine-db/rules-version.ts). */
  rules_version: number;
  reported_result: ReportedResult | null;
  reported_by_entrant_id: string | null;
  reported_by_user_id: string | null;
  reported_at: Date | null;
  /** A reported result waits: nothing has been written to the match since, and its rules are the ones it was reported under. */
  report_live: boolean;
  /** Somebody on the other side was asked about the report when it was sent (V608). */
  report_asked: boolean | null;
  /** How often a reported score was changed on this challenge, over all its reports (V608). */
  report_changes: number;
  disputed_at: Date | null;
  /** `toldInTimeSql`. */
  told_in_time: boolean;
}

/**
 * THE reading of "a reported result waits on this challenge", over `ladder_challenges c join fixtures f`: the match is as unplayed as it was when
 * the result was reported, and is played by the same rules. The organiser's score, a cancel, a score that was undone again and a change of the
 * match's format all end it (V608, `reported_seq` and `reported_rules_version`).
 */
export const reportLiveSql = (q: postgres.Sql | postgres.TransactionSql) => q`
  (c.reported_at is not null and c.status = 'accepted' and f.status = 'scheduled' and c.reported_rules_version = f.rules_version
   and c.reported_seq = (select coalesce(max(e.seq), 0) from score_events e where e.fixture_id = c.fixture_id))`;

/** The player challenged was told of it (V609, `told_at`) with a day or more left to reply, over `ladder_challenges c`. */
export const toldInTimeSql = (q: postgres.Sql | postgres.TransactionSql) => q`coalesce(c.told_at <= c.reply_due_at - interval '1 day', false)`;

/** Who acts for each entrant: `ladderActorsOf`. */
type Actors = ReadonlyMap<string, readonly string[]>;

/** Somebody can answer the report now: an account that acts for the side that did not send it, and is on that side alone (nobody answers their own
 *  word, result.ts `assertAnswers`). `actors` of both sides. */
export function canBeAnswered(
  c: Pick<ChallengeRow, "challenger" | "defender" | "reported_by_entrant_id" | "reported_by_user_id">,
  actors: Actors,
): boolean {
  const by = c.reported_by_entrant_id!;
  const own = new Set([c.reported_by_user_id, ...(actors.get(by) ?? [])]);
  return (actors.get(by === c.challenger ? c.defender : c.challenger) ?? []).some((user) => !own.has(user));
}

/** THE reading of "nobody's answer lets this report count after 48 hours": somebody was asked when it was sent, and somebody can answer it still.
 *  Otherwise it rests on one side's word and is the organiser's at once, also once somebody is linked to the other side later. */
export const countsByItself = (c: Parameters<typeof canBeAnswered>[0] & Pick<ChallengeRow, "report_asked">, actors: Actors): boolean =>
  c.report_asked === true && canBeAnswered(c, actors);

/** Why a challenge past its reply date is no walkover, and is left to the organiser. `not_started`: nothing in the division may be scored yet.
 *  `scored`: the match's ledger is not empty, so an organiser has had it in hand - also the one who took this very walkover back, which must not
 *  return within the hour. `nobody_to_answer`: nobody who could have accepted was told in time, or nobody is linked to that player now (owner,
 *  2026-12-27: such a player's ladder is the organiser's to run). */
export type WalkoverHeld = "not_started" | "scored" | "nobody_to_answer";
export const walkoverHeld = (c: Pick<ChallengeRow, "started" | "tip" | "told_in_time" | "defender">, actors: Actors): WalkoverHeld | null =>
  !c.started ? "not_started" : c.tip > 0 ? "scored" : !c.told_in_time || !actors.has(c.defender) ? "nobody_to_answer" : null;

/** THE reading of "this challenge, past its reply date and not accepted, is the organiser's to end": no walkover comes of it, neither within the hour
 *  nor (`not_started`) once the division starts. */
export const organiserEnds = (c: Parameters<typeof walkoverHeld>[0], actors: Actors): boolean => {
  const held = walkoverHeld(c, actors);
  return held !== null && held !== "not_started";
};

/** Where a challenge lives, by its match: its club is not the player's, so it is found before there is a tenant to look in. */
export async function challengeHome(fixtureId: string): Promise<{ orgId: string; stageId: string; divisionId: string }> {
  const [home] = await sql<{ orgId: string; stageId: string; divisionId: string }[]>`
    select c.org_id as "orgId", c.stage_id as "stageId", f.division_id as "divisionId"
      from ladder_challenges c join fixtures f on f.id = c.fixture_id where c.fixture_id = ${fixtureId}`;
  if (!home) throw new HttpError(404, "challenge not found");
  return home;
}

/** The same for an organiser, who names the ladder it is on: 404 for a match of another stage, or of another club. */
export async function challengeHomeOn(auth: AuthCtx, stageId: string, fixtureId: string): ReturnType<typeof challengeHome> {
  const home = await challengeHome(fixtureId);
  if (home.stageId !== stageId || home.orgId !== auth.orgId) throw new HttpError(404, "challenge not found");
  return home;
}

/** One transaction on a challenge. The locks in the house order, `division:` then `fixture:`, so a cancel, a withdrawal, Finish and the
 *  organiser's score each happen before it, and are read, or after it. */
export async function onChallenge<T>(home: { orgId: string; divisionId: string }, fixtureId: string, act: (tx: Tx, challenge: ChallengeRow) => Promise<T>): Promise<T> {
  return withTenant(home.orgId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"division:" + home.divisionId}))`;
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    const [row] = await tx<(Omit<ChallengeRow, "started"> & { division_status: string })[]>`
      select c.fixture_id, c.stage_id, c.org_id, f.division_id, d.sport_key, d.status as division_status, s.status = 'complete' as finished,
             c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, c.status, f.status as match_status,
             f.outcome is not null as decided, (select coalesce(max(e.seq), 0)::int from score_events e where e.fixture_id = f.id) as tip, f.rules_version,
             c.reported_result, c.reported_by_entrant_id, c.reported_by_user_id, c.reported_at, ${reportLiveSql(tx)} as report_live, c.report_asked, c.report_changes,
             c.disputed_at, ${toldInTimeSql(tx)} as told_in_time
        from ladder_challenges c
        join fixtures f on f.id = c.fixture_id
        join stages s on s.id = c.stage_id
        join divisions d on d.id = f.division_id
       where c.fixture_id = ${fixtureId}`;
    if (!row) throw new HttpError(404, "challenge not found");
    const { division_status, ...challenge } = row;
    return act(tx, { ...challenge, started: !divisionScoringClosed(division_status) });
  });
}

/** Refused once the challenge can take no more steps: the ladder is finished, the match has a result or was cancelled, or the organiser has
 *  begun to score it (a match in play, one abandoned and not settled). */
export function assertOpen(c: ChallengeRow): void {
  if (c.finished) throw refused(FINISHED);
  if (c.decided || c.match_status === "cancelled" || (c.status !== "open" && c.status !== "accepted")) throw selfServeRefusal("LADDER_CHALLENGE_CLOSED");
  if (c.match_status !== "scheduled") throw selfServeRefusal("LADDER_MATCH_UNDER_WAY");
}
