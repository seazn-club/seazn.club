import "server-only";
// The hourly pass over the dates of every ladder's open challenges (W7b PR 2 Task 3; RB7-D10, D16, D17; POST /api/cron/ladder-deadlines). Each
// challenge owes at most one step at a time:
//
//   confirm    a reported result neither answered nor disputed for 48 hours counts, if somebody was asked (challenge-row.ts `countsByItself`).
//   walkover   nobody accepted by the last day to reply: the challenger wins, if the player challenged was told in time (`walkoverHeld`).
//   reply_due  one reminder to the player challenged, the day before the last day to reply.
//   play_due   one reminder to both sides, two days before the last day to play.
//
// What it may not end is the organiser's (queue.ts), and so is a match accepted and not played in time: nothing is written for those here.
//
// The read is a list of candidates and no more. Every step asks again under the challenge's own locks, in its own transaction, so a run that overlaps
// another or a player finds nothing left to do, and one challenge that fails is counted and logged while the others carry on. It crosses clubs, so
// it reads on the superuser client, and writes in each challenge's club.
import { sql } from "@/lib/db";
import { divisionScoringClosed } from "@/lib/division-phase";
import { HttpError } from "@/lib/errors";
import { REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import { log } from "@/server/logger";
import { noticeLadder } from "../ladder";
import { notArchivedSql } from "../match-day-call";
import { ladderActorsOf } from "./acting";
import {
  challengeHome, countsByItself, onChallenge, reportLiveSql, toldInTimeSql, walkoverHeld, type ChallengeRow, type WalkoverHeld,
} from "./challenge-row";
import { confirmUnansweredResult, walkOverUnanswered } from "./result";

/** The most challenges one run acts on. The rest is `deferred`, which is no failure: the next hour reaches them. */
const LIMIT = 200;

/** A deadline is the last moment of a day on the club's clock (ladder/deadlines.ts), so this many hours before it, it is nine in the morning. A
 *  reminder leaves then, not at midnight, on the day `daysBefore` the last one. */
const FROM_NINE_HOURS = 15;
const REMIND_DAYS_BEFORE = { reply_due: 1, play_due: 2 } as const;

type Step = "confirm" | "walkover" | "reply_due" | "play_due";

/** One run's counts. The cron Worker counts `failed` as a failure. */
export interface LadderDeadlinesReport {
  /** The challenges with a step due. */
  checked: number;
  /** Reported results that count now. */
  confirmed: number;
  walkovers: number;
  /** Reminder mails queued. */
  reminded: number;
  /** Left as they are, by why: `moved_on` is a player or an organiser who came first; the others are the organiser's to end. A reminder with nobody to
   *  send it to is `nobody_to_answer` too. */
  skipped: Record<WalkoverHeld | "moved_on", number>;
  failed: number;
  /** Past this run's limit. */
  deferred: number;
}

interface Candidate
  extends Pick<ChallengeRow, "fixture_id" | "challenger" | "defender" | "tip" | "reported_by_entrant_id" | "reported_by_user_id" | "report_asked" | "told_in_time"> {
  step: Step;
  division_status: string;
}

/** A date near enough for its reminder, and the challenge sent or accepted on a day before the one the reminder leaves on: nobody is reminded of what
 *  they were told the same day. Once: the outbox holds the mail a run before this one queued. */
const reminderDueSql = (step: keyof typeof REMIND_DAYS_BEFORE) => {
  const [due, since, key] = step === "reply_due" ? [sql`c.reply_due_at`, sql`c.issued_at`, "reply"] : [sql`c.play_due_at`, sql`c.accepted_at`, "play"];
  const days = REMIND_DAYS_BEFORE[step];
  return sql`(
    ${due} > now() and ${due} <= now() + make_interval(hours => ${days * 24 + FROM_NINE_HOURS}) and ${since} < ${due} - make_interval(days => ${days + 1})
    and not exists (
      select 1 from email_outbox o where o.ref_type = 'ladder_challenge' and o.ref_id = c.fixture_id::text and o.kind = 'ladder_deadline_near'
         and o.dedupe_key like ${`%:${key}:%`}))`;
};

/** `onlyStages` is for tests alone, which share a database with other suites' ladders. */
export async function sweepLadderDeadlines({ onlyStages }: { onlyStages?: readonly string[] } = {}): Promise<LadderDeadlinesReport> {
  const candidates = await sql<Candidate[]>`
    select * from (
      select c.fixture_id, c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, d.status as division_status,
             c.reported_by_entrant_id, c.reported_by_user_id, c.report_asked, ${toldInTimeSql(sql)} as told_in_time,
             (select coalesce(max(e.seq), 0)::int from score_events e where e.fixture_id = f.id) as tip, c.issued_at,
             case
               when ${reportLiveSql(sql)} then
                 case when c.disputed_at is null and c.reported_at <= now() - make_interval(hours => ${REPORT_STANDS_AFTER_HOURS}) then 'confirm' end
               when c.status = 'open' and c.reply_due_at < now() then 'walkover'
               when c.status = 'open' and ${reminderDueSql("reply_due")} then 'reply_due'
               when c.status = 'accepted' and ${reminderDueSql("play_due")} then 'play_due'
             end as step
        from ladder_challenges c
        join fixtures f on f.id = c.fixture_id
        join stages s on s.id = c.stage_id
        join divisions d on d.id = f.division_id
       where c.status in ('open', 'accepted') and f.status = 'scheduled' and f.outcome is null and s.status <> 'complete'
         and ${notArchivedSql(sql, sql`d.id`)} and ${onlyStages === undefined ? sql`true` : sql`c.stage_id = any(${[...onlyStages]}::uuid[])`}) q
     where step is not null
     order by issued_at, fixture_id`;
  const report: LadderDeadlinesReport = {
    checked: candidates.length, confirmed: 0, walkovers: 0, reminded: 0,
    skipped: { not_started: 0, scored: 0, nobody_to_answer: 0, moved_on: 0 }, failed: 0, deferred: 0,
  };
  if (candidates.length === 0) return report;

  const actors = await ladderActorsOf(sql, [...new Set(candidates.flatMap((c) => [c.challenger, c.defender]))]);
  let acted = 0;
  for (const c of candidates) {
    // What cannot be acted on is counted before the limit, or a club's challenges that wait for ever would fill it.
    const started = !divisionScoringClosed(c.division_status);
    const held =
      c.step === "walkover" ? walkoverHeld({ ...c, started }, actors)
      : !started ? "not_started"
      : (c.step === "confirm" ? countsByItself(c, actors) : actors.has(c.defender) || (c.step === "play_due" && actors.has(c.challenger))) ? null
      : "nobody_to_answer";
    if (held !== null) {
      report.skipped[held] += 1;
      continue;
    }
    if (acted === LIMIT) {
      report.deferred += 1;
      continue;
    }
    acted += 1;
    try {
      await take(c, report);
    } catch (err) {
      // Ids and a code, never the error: a driver's can quote a statement's parameters, a mail's among them.
      report.failed += 1;
      log.error({ fixtureId: c.fixture_id, step: c.step, code: codeOf(err) }, "ladder deadlines: a challenge failed; the others carry on");
    }
  }
  return report;
}

async function take({ fixture_id: fixtureId, step }: Candidate, report: LadderDeadlinesReport): Promise<void> {
  if (step === "confirm") {
    try {
      await confirmUnansweredResult(fixtureId);
      report.confirmed += 1;
    } catch (err) {
      // Its refusals of the moment (409) are somebody who came first. A score the match no longer takes (422) is a failure: a person must look.
      if (!(err instanceof HttpError) || err.status !== 409) throw err;
      report.skipped.moved_on += 1;
    }
  } else if (step === "walkover") {
    const done = await walkOverUnanswered(fixtureId);
    if (done === "walkover") report.walkovers += 1;
    else report.skipped[done] += 1;
  } else {
    const mails = await onChallenge(await challengeHome(fixtureId), fixtureId, async (tx, c) => {
      const waits = c.match_status === "scheduled" && !c.report_live && c.status === (step === "reply_due" ? "open" : "accepted");
      return waits ? noticeLadder(tx, { kind: step, fixtureId }) : null;
    });
    if (mails === null) report.skipped.moved_on += 1;
    else if (mails === 0) report.skipped.nobody_to_answer += 1;
    else report.reminded += mails;
  }
}

function codeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && code !== "" ? code : err instanceof Error ? err.name : "UNKNOWN";
}
