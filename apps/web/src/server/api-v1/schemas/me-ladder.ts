// /api/v1 contracts - a player on their own ladders, and the organiser's half of the same steps (W7b PR 2; usecases/ladder-selfserve/).
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`.
import { z } from "zod";
import { DISPUTE_NOTE_MAX, REPORT_CHANGES_MAX } from "../../../lib/ladder/self-serve.ts";
import { Uuid } from "./common.ts";
import { LadderSettingsInForce } from "./generation.ts";
import { LadderBlock } from "./seeding-discipline.ts";

const Count = z.number().int().min(0).max(999);
const Score = z.object({ home: Count, away: Count });
const Innings = z.object({ runs: Count, wickets: Count, balls: Count });

/** A final score as a player types it; home is the challenger. The same shape as `FinalScoreInput` (lib/ladder/final-score.ts), which this file does
 *  not import: that one brings every sport of the engine with it. The usecase takes what this parses as that type, so the two cannot part. */
export const LadderFinalScore = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("winner"), winner: z.enum(["home", "away"]).nullable() }),
    z.object({ kind: z.literal("totals"), home: Count, away: Count, shootout: Score.optional() }),
    z.object({ kind: z.literal("sets"), sets: z.array(Score.extend({ tiebreak: Score.optional() })).min(1).max(15) }),
    z.object({ kind: z.literal("innings"), battedFirst: z.enum(["home", "away"]), innings: z.tuple([Innings, Innings]) }),
  ])
  .meta({ description: "The final score, home the challenger, in the kind `score_form` asks for." });

const LadderScoreForm = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("winner"), draw: z.boolean() }),
    z.object({ kind: z.literal("totals"), unit: z.enum(["points", "goals"]), max: z.number().int(), draw: z.boolean(), shootout: z.boolean() }),
    z.object({
      kind: z.literal("sets"),
      unit: z.enum(["game", "set"]),
      bestOf: z.number().int(),
      sets: z.array(z.object({ target: z.number().int(), max: z.number().int(), tiebreakAt: z.number().int().nullable(), matchTiebreak: z.boolean() })),
      draw: z.boolean(),
    }),
    z.object({ kind: z.literal("innings"), maxWickets: z.number().int(), ballsPerOver: z.number().int(), maxBalls: z.number().int().nullable(), draw: z.boolean() }),
  ])
  .meta({ description: "What to ask a player for in this match's sport and format. `draw`: a level match can stand." });

/** `POST /me/ladder/challenges`. */
export const MyLadderChallengeRequest = z.object({
  stage_id: Uuid,
  challenger_id: Uuid.meta({ description: "The entrant you act for (`mine[].entrant_id`)." }),
  opponent_id: Uuid,
});
export const MyLadderChallengeSent = z.object({
  fixture_id: Uuid,
  reply_due_at: z.string().meta({ description: "The last moment of the day the reply is due, on the club's clock (ISO 8601, UTC)." }),
});

/** The answer of both accepts, the player's and the organiser's. */
export const MyLadderChallengeAccepted = z.object({
  fixture_id: Uuid,
  status: z.literal("accepted"),
  play_due_at: z.string().meta({ description: "The last moment of the day the match must be played by, on the club's clock (ISO 8601, UTC)." }),
});

/** `POST /me/ladder/challenges/{fixtureId}/report`. */
export const LadderReport = z.object({
  score: LadderFinalScore,
  replaces: LadderFinalScore.optional().meta({ description: "To change a score your side reported: the score that waits now (`report.score`). Leave it out of a first report." }),
});
export const LadderReported = z.object({
  fixture_id: Uuid,
  status: z.literal("reported"),
  headline: z.string().nullable().meta({ description: "The score as the sport prints it, the challenger's side first." }),
  winner_entrant_id: Uuid.nullable().meta({ description: "Null for a level match: the defender holds." }),
});

/** `POST /me/ladder/challenges/{fixtureId}/dispute`. */
export const LadderDispute = z.object({
  score: LadderFinalScore.meta({ description: "The score you say is wrong, as you were shown it (`report.score`)." }),
  note: z.string().trim().max(DISPUTE_NOTE_MAX).nullish(),
});
export const LadderDisputed = z.object({ fixture_id: Uuid, status: z.literal("disputed") });

/** The body of both confirms. */
export const LadderResultConfirm = z.object({
  score: LadderFinalScore.meta({ description: "The score you confirm, as you were shown it (`report.score`)." }),
});
/** The answer of both confirms. */
export const LadderResultConfirmed = z.object({ fixture_id: Uuid, status: z.literal("played") });

const Named = z.object({ entrant_id: Uuid, name: z.string() });
const ReportedResult = z.object({
  by_entrant_id: Uuid,
  at: z.string(),
  score: LadderFinalScore,
  headline: z.string().nullable().meta({ description: "The score as the sport prints it, the challenger's side first." }),
  winner_entrant_id: Uuid.nullable().meta({ description: "Null for a level match." }),
  counts_at: z.string().nullable().meta({ description: "When it counts if nobody answers it; null once it is disputed, and where nobody on the other side could be asked about it: the organiser decides both." }),
  disputed_at: z.string().nullable(),
  dispute_note: z.string().nullable(),
});

/** `GET /me/ladder`: mirrors `MyLadders` (usecases/ladder-selfserve/mine.ts), which its test parses strictly against it. */
export const MyLadders = z.object({
  waiting: z.number().int().meta({ description: "The challenges to accept and the results to answer, over every ladder." }),
  ladders: z.array(
    z.object({
      stage_id: Uuid,
      org: z.object({ name: z.string(), slug: z.string() }),
      competition: z.object({ name: z.string(), slug: z.string(), visibility: z.string() }),
      division: z.object({ name: z.string(), slug: z.string() }),
      sport_key: z.string(),
      venue_tz: z.string().meta({ description: "The club's time zone: every date here is a day on its clock." }),
      state: z.enum(["not_started", "running", "finished"]),
      settings: LadderSettingsInForce,
      rungs: z.array(
        Named.extend({
          rung: z.number().int(),
          mine: z.boolean(),
          away: z.boolean(),
          challenged_by: z.array(z.string()).meta({ description: "The names of those whose challenge to them has no result yet, oldest first." }),
        }),
      ),
      mine: z.array(
        Named.extend({
          rung: z.number().int(),
          away: z.boolean(),
          reach: z.array(z.object({ entrant_id: Uuid, blocked: LadderBlock.nullable() })).meta({
            description: "Everybody within reach above them, nearest first; `blocked` is null for one they may challenge now.",
          }),
          last: z
            .object({
              fixture_id: Uuid,
              result: z.enum(["won", "lost", "drawn"]),
              walkover: z.boolean(),
              opponent: Named.nullable(),
              score: z.string().nullable().meta({ description: "Their own side first." }),
              at: z.string(),
              moved: z.number().int().meta({ description: "The rungs it took them: 3 is up 3, -1 down 1." }),
            })
            .nullable(),
        }),
      ).meta({ description: "The entrants you act for on this ladder." }),
      challenges: z.array(
        z.object({
          fixture_id: Uuid,
          entrant_id: Uuid.meta({ description: "The side you act for." }),
          sent: z.boolean().meta({ description: "That side sent it." }),
          challenger: Named.extend({ rung: z.number().int().nullable() }),
          opponent: Named.extend({ rung: z.number().int().nullable() }),
          status: z.enum(["open", "accepted"]),
          match_status: z.string().meta({ description: "The match's own status; anything but `scheduled` is the organiser scoring it." }),
          issued_at: z.string(),
          reply_due_at: z.string(),
          play_due_at: z.string().nullable(),
          organiser_decides: z.boolean().meta({
            description: "Not accepted by `reply_due_at`, and no walkover will come of it: the organiser decides. It can still be accepted.",
          }),
          report: ReportedResult.nullable(),
          can: z.object({ accept: z.boolean(), report: z.boolean(), answer: z.boolean(), change: z.boolean() }).meta({
            description: "The steps open to you now; `answer` is confirm and dispute, `change` is a report that replaces your side's own.",
          }),
          change_limit_reached: z.boolean().meta({
            description: `Your side reported the score that waits, and the score has been changed ${REPORT_CHANGES_MAX} times on this challenge, the most there may be: so \`can.change\` is false.`,
          }),
          score_form: LadderScoreForm.nullable().meta({ description: "Null before it is accepted, and where only the organiser can enter this format's result." }),
        }),
      ).meta({ description: "Your challenges with no result yet, oldest first." }),
    }),
  ),
});

/** `GET /stages/{id}/ladder/queue`: mirrors `ladderQueue` (usecases/ladder-selfserve/queue.ts). */
export const LadderQueue = z.object({
  items: z.array(
    z.object({
      fixture_id: Uuid,
      reason: z.enum(["disputed", "nobody_to_answer", "no_reply", "overdue"]),
      fixture_no: z.number().int(),
      challenger: Named,
      opponent: Named,
      reply_due_at: z.string(),
      play_due_at: z.string().nullable().meta({ description: "Null until the challenge is accepted (`no_reply`)." }),
      report: ReportedResult.nullable().meta({ description: "The result to confirm as it was reported; null where none is." }),
    }),
  ),
});
