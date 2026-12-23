import "server-only";
import { sql } from "@/lib/db";
import { divisionMessages, fixtureMessage } from "@/lib/realtime";
import { NO_SHOW_CLOSE_WITHIN_MS } from "@/server/external-play/window";
import { log } from "@/server/logger";
import { broadcastWithMatchDay } from "../../match-day-nudges";
import { TABLE_KINDS, invalidatePublicCache, refoldDecidedTable } from "../../scoring";
import { mintOrgOwnerAuth } from "../auth";
import { NO_SHOW_KEY_PREFIX } from "./no-show";
import { codeOf, orgScope, type Pass } from "./pass";

// ─── After a pass's walkovers: each stage's table, once ──────────────────────────────────────────────────────────────────
//
// Owner 2026-12-23. A result folds its stage's whole table and tells every page of the division to read it again. That is right for one result
// and wrong for sixty walkovers in a row, each of them making the last fold and the last reload worthless. So a no-show's forfeit on a board
// whose table can wait (`tableWaits`, no-show.ts noShowCandidates) leaves both to this, which the pass calls after its last board
// (scoring.ts `scoreEvent`, the same option). What stays with the board: its result, its room, the page of its own match, its
// stage's completion.
//
// NOTHING IS REMEMBERED, SO NOTHING IS LOST. A table is owed for as long as a board has its no-show in the ledger and no
// `fixture_external_play.table_settled_at` (V596), and the forfeit's own commit is what makes it so. The boards are listed first, the table is
// folded from everything committed by then, and only the listed boards are marked: a pass that stops anywhere in between - its time, a throw, a
// killed process - leaves them to the next pass of either closer, whether or not that one has a board to close, and `cron_gate()`'s
// `external-play-close` asks for the same boards, so that pass is called. Two passes at once can only fold twice.
//
// NOR IS ANYTHING OWED FOR EVER. A table that cannot be stored is tried for SETTLE_GIVE_UP_MS after the last no-show, then given up with one
// logged error: the stage's next result or its completion stores it. A no-show taken back is not owed: the void folded the table itself. And one
// written before V596, which folded its own, has no mark either: it is folded once more (a completed stage is not) and marked, or its round is too
// old to be looked at.
//
// WHILE A TABLE IS OWED the stored one is behind the results, for as long as the pass takes (or until the next one). Nothing is decided on it:
// Pair next folds for itself (stages/swiss-gen.ts), a stage completes from its fixtures and stores its table then, and only a completed stage seeds
// the next. Whether a round is over, and the next can be paired, is read from the fixtures, so neither waits for this.

/** How old a round's open may be for its tables to be looked for: a day, so that no sweep walks every round ever opened. */
const SETTLE_LOOKBACK_MS = 24 * 60 * 60_000;
/** ...and how long after its last no-show a table that cannot be stored is still tried: short of the gate's own half an hour, so that it is a pass the
 *  gate still calls that gives it up and logs it. */
const SETTLE_GIVE_UP_MS = NO_SHOW_CLOSE_WITHIN_MS - 5 * 60_000;

type OwedStage = { stageId: string; stageKind: string; stageStatus: string; divisionId: string; orgId: string; fixtureIds: string[]; lastNoShow: Date };

/** Every stage in the pass's scope with a table owed: stored, its dependents told, its pages told. */
export async function settleStages(pass: Pass): Promise<void> {
  const owed = await sql<OwedStage[]>`
    select s.id as "stageId", s.kind as "stageKind", s.status as "stageStatus", f.division_id as "divisionId", f.org_id as "orgId",
           array_agg(f.id order by f.id) as "fixtureIds", max(se.recorded_at) as "lastNoShow"
      from stage_round_opens o
      join stages s on s.id = o.stage_id
      join fixtures f on f.stage_id = o.stage_id and f.round_no = o.round_no
      join fixture_external_play ep on ep.fixture_id = f.id
      join score_events se on se.fixture_id = f.id and se.idempotency_key = ${NO_SHOW_KEY_PREFIX} || f.id::text
     where o.opened_at > ${new Date(pass.now.getTime() - SETTLE_LOOKBACK_MS)}
       and s.kind in ${sql([...TABLE_KINDS])}
       and ep.table_settled_at is null
       and not exists (select 1 from score_events v where v.fixture_id = se.fixture_id and v.voids_event_id = se.id)
       ${orgScope(pass)}
     group by s.id, f.division_id, f.org_id
     order by s.id`;
  for (const stage of owed) {
    try {
      await settle(stage);
    } catch (err) {
      pass.report.failures.push({ job: "no_show", fixtureId: stage.fixtureIds[0]!, code: codeOf(err) });
      const facts = { err, event: "no_show_table_not_stored", stageId: stage.stageId, boards: stage.fixtureIds.length };
      if (pass.now.getTime() - stage.lastNoShow.getTime() <= SETTLE_GIVE_UP_MS) {
        log.warn(facts, "external-play: a stage's table was not stored after its no-shows; the next pass tries again");
        continue;
      }
      log.error(facts, "external-play: a stage's table could not be stored after its no-shows and is given up; its next result or its completion stores it");
      await markSettled(stage.fixtureIds);
    }
  }
}

async function settle({ stageId, stageKind, stageStatus, divisionId, orgId, fixtureIds }: OwedStage): Promise<void> {
  const auth = await mintOrgOwnerAuth(orgId);
  const fixtureId = fixtureIds[0]!;
  // A stage completed since (it completes on its last result, or by the organiser) stored its table then, from every board: these no-shows are in it.
  // A fold here would be the same table, and would take back a draft of the next stage's seeding that the organiser may be looking at.
  const { foldError, changed } =
    stageStatus === "complete"
      ? { foldError: undefined, changed: [] }
      : await refoldDecidedTable(auth, { fixtureId, stageId, stageKind, stageStatus, poolId: null }, "result");
  if (foldError !== undefined) throw foldError;
  // The table is stored: only now is anybody sent back to read it.
  await invalidatePublicCache(
    orgId,
    fixtureId,
    true,
    (scope) => {
      if (scope === null) return;
      broadcastWithMatchDay(scope.matchDay, [...divisionMessages(divisionId, "score"), ...changed.map((id) => fixtureMessage(id, "schedule"))], "score");
    },
    changed,
  );
  await markSettled(fixtureIds);
}

async function markSettled(fixtureIds: string[]): Promise<void> {
  await sql`update fixture_external_play set table_settled_at = now() where fixture_id in ${sql(fixtureIds)}`;
}
