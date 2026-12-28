import "server-only";
// The challenges of a ladder (`ladder_challenges`, V607): the row a sent one leaves (RB7-D16, D17), and how one ends with no result (D19, D24,
// D26). Who may send one is book.ts's; a challenge is closed and opened again with its match's result in log.ts.
import type postgres from "postgres";
import { HttpError } from "@/lib/errors";
import { BOARD_SETTLED_REASON } from "@/server/email-outbox/cancel";
import { cancelBoardInvites } from "../external-play/cancel-invites";
import { refused, type LadderBook } from "./book";
import { dueInDays } from "./deadlines";
import { noticeLadder } from "./notices";

type Tx = postgres.TransactionSql;

/** The row of a challenge that was sent, beside its match; returns when the reply is due (RB7-D16). The rungs are the places the two hold
 *  among the players still in the field. The play deadline (RB7-D17) starts when it is accepted. The hourly pass acts on both dates
 *  (ladder-selfserve/deadline-sweep.ts). Whoever sent it, a player or the organiser for them, the player challenged is told here. */
export async function recordChallenge(
  tx: Tx,
  stageId: string,
  { rungOf, settings }: LadderBook,
  sent: { fixtureId: string; challenger: string; defender: string },
): Promise<{ replyDueAt: string }> {
  const replyDueAt = await dueInDays(tx, stageId, settings.replyDays);
  await tx`
    insert into ladder_challenges (stage_id, org_id, fixture_id, challenger_entrant_id, defender_entrant_id,
                                   challenger_rung_at_issue, defender_rung_at_issue, issued_at, reply_due_at)
    select s.id, s.org_id, ${sent.fixtureId}, ${sent.challenger}, ${sent.defender}, ${rungOf.get(sent.challenger)!}, ${rungOf.get(sent.defender)!},
           now(), ${replyDueAt}
      from stages s where s.id = ${stageId}`;
  await noticeLadder(tx, { kind: "challenged", fixtureId: sent.fixtureId });
  return { replyDueAt: replyDueAt.toISOString() };
}

/** Why a challenge ended with no result: a player left (D24, D26), a player is Away (D19), or the organiser cancelled it. */
type CancelReason = "left" | "away" | "organiser";

/**
 * Cancels the challenges still owed a result - every one of an entrant's, sent and received, or one match's - and returns their matches. No
 * result and no walkover: the match is `cancelled`, which the product reads as a match that will not be played (it holds no court time, counts
 * in no progress, and takes no further score), and its challenge is closed with the reason. No cooldown runs from it and it counts in no limit.
 *
 * Found by the match, not by the challenge: one sent before V607 has no row. Undecided is "no result", so a match in play, one waiting for a
 * tie-break and one abandoned with nothing settled go too. What was already scored in it stays in its history and
 * moves nobody on the ladder (player statistics read it, as they read an abandoned match). A result stands, whoever leaves (D24).
 *
 * LOCKS. The caller holds `division:`. A match of these may be in the middle of a score, so each one's `fixture:` lock is taken here, in id
 * order, before any row is written: the house order `division:`, `fixture:`, rows. A score holds `fixture:` through its write and takes it
 * again to put the result on the ladder's log, where it waits for the stage's row; nobody here waits for a `fixture:` lock while holding that
 * row. So a score that commits first is a result, read under the lock and left alone; one that comes after finds the match cancelled and is
 * refused as on any finished match (append-event.ts).
 */
export async function cancelOpenChallenges(
  tx: Tx,
  stageId: string,
  of: { entrant: string } | { fixture: string },
  reason: CancelReason,
): Promise<string[]> {
  const whose = "entrant" in of ? tx`${of.entrant}::uuid in (f.home_entrant_id, f.away_entrant_id)` : tx`f.id = ${of.fixture}`;
  const found = await tx<{ id: string }[]>`
    select f.id from fixtures f where f.stage_id = ${stageId} and ${whose} and f.outcome is null and f.status <> 'cancelled' order by f.id`;
  for (const { id } of found) await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + id}))`;
  if (found.length === 0) return [];
  const matches = await tx<{ id: string }[]>`
    update fixtures set status = 'cancelled' where id in ${tx(found.map((f) => f.id))} and outcome is null returning id`;
  const ids = matches.map((m) => m.id);
  if (ids.length === 0) return [];
  await tx`
    update ladder_challenges set status = 'cancelled', closed_at = now(), cancel_reason = ${reason}
     where fixture_id in ${tx(ids)} and status in ('open', 'accepted')`;
  await cancelBoardInvites(tx, ids, BOARD_SETTLED_REASON);
  return ids;
}

/** The organiser cancels one challenge (D19 and D26's cancel, by hand). Refused once its match has a result; one already cancelled is left as
 *  it is, so the same press twice is one cancel. Returns the match when this call cancelled it. */
export async function cancelChallenge(tx: Tx, stageId: string, fixtureId: string): Promise<string[]> {
  const cancelled = await cancelOpenChallenges(tx, stageId, { fixture: fixtureId }, "organiser");
  if (cancelled.length > 0) return cancelled;
  const [match] = await tx<{ status: string }[]>`select status from fixtures where id = ${fixtureId} and stage_id = ${stageId}`;
  if (!match) throw new HttpError(404, "challenge not found");
  if (match.status !== "cancelled") {
    throw refused({ code: "LADDER_CHALLENGE_DECIDED", message: "this challenge has been played, so it cannot be cancelled" }, 409);
  }
  return [];
}
