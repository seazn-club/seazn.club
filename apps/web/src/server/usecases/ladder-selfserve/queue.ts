import "server-only";
// What a ladder waits on its organiser for (RB7-D11, D16, D17): the results two players do not agree on, and whatever the hourly pass
// (deadline-sweep.ts) may not end, or did not. It asks the pass's own judges (challenge-row.ts), so nothing falls between the two. Everything else on
// a ladder is either the players' to do or already in the organiser's own read (ladder/view.ts).
import { withTenant } from "@/lib/db";
import { divisionScoringClosed } from "@/lib/division-phase";
import { HttpError } from "@/lib/errors";
import { REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import type { AuthCtx } from "@/server/api-v1/auth";
import { ladderActorsOf } from "./acting";
import { countsByItself, organiserEnds, reportLiveSql, toldInTimeSql, type ChallengeRow } from "./challenge-row";
import { shownReport, type OpenChallengeRow, type ShownReport } from "./mine";

/** In the order the queue lists them. */
const REASONS = ["disputed", "nobody_to_answer", "no_reply", "overdue"] as const;

/** A report still waiting this long has been passed over by two hourly runs, or refused by them: a person must look. */
const REPORT_STUCK_AFTER_HOURS = REPORT_STANDS_AFTER_HOURS + 2;

export interface LadderQueueItem {
  fixture_id: string;
  /** `disputed`: the other side says the reported result is wrong. `nobody_to_answer`: nobody on the other side could be asked about the reported
   *  result, so it never counts by itself. `no_reply`: not accepted by the reply date, and no walkover: the player challenged was not told in time, or
   *  the organiser took the walkover back. The player can still accept, and so can the organiser for them. `overdue`: accepted, and not played by the
   *  date it had to be, or with a reported result that should have counted by now and could not be recorded. */
  reason: (typeof REASONS)[number];
  /** The number of the match in its division, as its page's address has it. */
  fixture_no: number;
  challenger: { entrant_id: string; name: string };
  opponent: { entrant_id: string; name: string };
  reply_due_at: string;
  /** Null until it is accepted (`no_reply`). */
  play_due_at: string | null;
  /** The result to confirm as it was reported; null where none is. */
  report: ShownReport | null;
}

/** The queue, by `REASONS` and each kind the longest waiting first. 404 for no such stage, 422 for one that is not a ladder. */
export async function ladderQueue(auth: AuthCtx, stageId: string): Promise<{ items: LadderQueueItem[] }> {
  return withTenant(auth.orgId, async (tx) => {
    const [stage] = await tx<{ kind: string; finished: boolean; division_status: string }[]>`
      select s.kind, s.status = 'complete' as finished, d.status as division_status from stages s join divisions d on d.id = s.division_id where s.id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "ladder") throw new HttpError(422, "this stage is not a ladder", "STAGE_NOT_LADDER");
    if (stage.finished) return { items: [] };
    const started = !divisionScoringClosed(stage.division_status);
    const rows = await tx<
      (OpenChallengeRow & Pick<ChallengeRow, "tip" | "told_in_time"> & { fixture_no: number; challenger_name: string; defender_name: string; stuck: boolean })[]
    >`
      select q.* from (
        select c.fixture_id, f.fixture_no, c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, ch.display_name as challenger_name,
               de.display_name as defender_name, c.status, f.status as match_status, c.issued_at, c.reply_due_at, c.play_due_at,
               ${reportLiveSql(tx)} as report_live, c.reported_result, c.reported_by_entrant_id, c.reported_by_user_id, c.reported_at, c.report_asked,
               c.disputed_at, c.dispute_note, c.reported_at <= now() - make_interval(hours => ${REPORT_STUCK_AFTER_HOURS}) as stuck,
               ${toldInTimeSql(tx)} as told_in_time, (select coalesce(max(e.seq), 0)::int from score_events e where e.fixture_id = f.id) as tip
          from ladder_challenges c
          join fixtures f on f.id = c.fixture_id
          join entrants ch on ch.id = c.challenger_entrant_id
          join entrants de on de.id = c.defender_entrant_id
         where c.stage_id = ${stageId} and c.status in ('open', 'accepted') and f.status = 'scheduled') q
       where q.report_live or case q.status when 'open' then q.reply_due_at else q.play_due_at end < now()
       order by case when q.report_live then coalesce(q.disputed_at, q.reported_at) when q.status = 'open' then q.reply_due_at else q.play_due_at end,
                q.fixture_id`;
    const actors = await ladderActorsOf(tx, rows.filter((r) => r.report_live || r.status === "open").flatMap((r) => [r.challenger, r.defender]));
    const reasonOf = (r: (typeof rows)[number]): LadderQueueItem["reason"] | null => {
      if (r.status === "open") return organiserEnds({ ...r, started }, actors) ? "no_reply" : null;
      if (!r.report_live) return "overdue";
      if (r.disputed_at !== null) return "disputed";
      if (!countsByItself(r, actors)) return "nobody_to_answer";
      // The other side has it, however late the match is, and in 48 hours it counts.
      return r.stuck ? "overdue" : null;
    };
    return {
      items: REASONS.flatMap((reason) =>
        rows
          .filter((r) => reasonOf(r) === reason)
          .map((r) => ({
            fixture_id: r.fixture_id,
            reason,
            fixture_no: r.fixture_no,
            challenger: { entrant_id: r.challenger, name: r.challenger_name },
            opponent: { entrant_id: r.defender, name: r.defender_name },
            reply_due_at: r.reply_due_at.toISOString(),
            play_due_at: r.play_due_at?.toISOString() ?? null,
            report: shownReport(r, actors),
          })),
      ),
    };
  });
}
