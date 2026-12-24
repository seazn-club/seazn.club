import "server-only";
// The challenges of a ladder (`ladder_challenges`, V607): who may send one now, and the row a sent one leaves (RB7-D15 to D18).
// A challenge is closed and opened again with its match's result, in log.ts.
import type postgres from "postgres";
import { HttpError } from "@/lib/errors";
import type { LadderSettings } from "@/lib/ladder/settings";

type Tx = postgres.TransactionSql;

/** Who challenges whom, on which ladder, by which limits. */
export interface ChallengeAsk {
  stageId: string;
  challenger: string;
  defender: string;
  settings: LadderSettings;
}

/** A number of days as hours. The deadlines and the cooldown are lengths of time, and a calendar day is an hour short or long when the
 *  clocks change. */
const hours = (days: number) => 24 * days;

/**
 * Refuses a challenge that is one too many (RB7-D15) or too soon after the pair's last match (RB7-D18). Open is sent or accepted, and not
 * decided yet. The caller holds the `division:` lock, so no other challenge is written between this and `recordChallenge`.
 *
 * Two players with a challenge open between them are told that first: it is also one sent and one received, and the limits would
 * name the wrong reason. The cooldown runs from the result (`closed_at`), in both directions, and a cancelled challenge has none.
 */
export async function refuseChallengeTooMany(tx: Tx, { stageId, challenger, defender, settings }: ChallengeAsk): Promise<void> {
  // The pair is spelled as `ladder_challenges_pair_idx` spells it.
  const samePair = tx`c.stage_id = ${stageId}
    and least(c.challenger_entrant_id, c.defender_entrant_id) = least(${challenger}::uuid, ${defender}::uuid)
    and greatest(c.challenger_entrant_id, c.defender_entrant_id) = greatest(${challenger}::uuid, ${defender}::uuid)`;
  const [found] = await tx<{ sent: number; received: number; pair_open: boolean; again_at: Date | null }[]>`
    select (select count(*)::int from ladder_challenges c
             where c.challenger_entrant_id = ${challenger} and c.stage_id = ${stageId} and c.status in ('open', 'accepted')) as sent,
           (select count(*)::int from ladder_challenges c
             where c.defender_entrant_id = ${defender} and c.stage_id = ${stageId} and c.status in ('open', 'accepted')) as received,
           exists (select 1 from ladder_challenges c where ${samePair} and c.status in ('open', 'accepted')) as pair_open,
           (select max(c.closed_at) + make_interval(hours => ${hours(settings.rematchCooldownDays)}) from ladder_challenges c
             where ${samePair} and c.status in ('played', 'walkover')
               and c.closed_at > now() - make_interval(hours => ${hours(settings.rematchCooldownDays)})) as again_at`;
  const { sent, received, pair_open: pairOpen, again_at: againAt } = found!;
  if (pairOpen) {
    throw new HttpError(422, "these two players already have an open challenge", "LADDER_CHALLENGE_ALREADY_OPEN");
  }
  if (sent >= settings.maxOpenSent) {
    throw new HttpError(422, `the challenger already has the most open challenges a player may send (${settings.maxOpenSent})`, "LADDER_CHALLENGE_SENT_LIMIT", {
      max: settings.maxOpenSent,
    });
  }
  if (received >= settings.maxOpenReceived) {
    throw new HttpError(422, `the player challenged already has the most open challenges a player may receive (${settings.maxOpenReceived})`, "LADDER_CHALLENGE_RECEIVED_LIMIT", {
      max: settings.maxOpenReceived,
    });
  }
  // A cooldown of 0 finds nothing by the dates alone, save a result confirmed after this transaction began: `now()` is its start.
  if (againAt !== null && settings.rematchCooldownDays > 0) {
    const until = againAt.toISOString();
    throw new HttpError(422, `these two players have just met: they can play each other again from ${until}`, "LADDER_REMATCH_COOLDOWN", {
      until,
      days: settings.rematchCooldownDays,
    });
  }
}

/** The row of a challenge that was sent, beside its match; returns when the reply is due (RB7-D16). `rungs` are the places the two hold
 *  among the players still in the field. The play deadline (RB7-D17) starts when it is accepted. Nothing acts on either date yet. */
export async function recordChallenge(
  tx: Tx,
  { stageId, challenger, defender, settings }: ChallengeAsk,
  match: { fixtureId: string; rungs: { challenger: number; defender: number } },
): Promise<{ replyDueAt: string }> {
  const [row] = await tx<{ reply_due_at: Date }[]>`
    insert into ladder_challenges (stage_id, org_id, fixture_id, challenger_entrant_id, defender_entrant_id,
                                   challenger_rung_at_issue, defender_rung_at_issue, issued_at, reply_due_at)
    select s.id, s.org_id, ${match.fixtureId}, ${challenger}, ${defender}, ${match.rungs.challenger}, ${match.rungs.defender},
           now(), now() + make_interval(hours => ${hours(settings.replyDays)})
      from stages s where s.id = ${stageId}
    returning reply_due_at`;
  return { replyDueAt: row!.reply_due_at.toISOString() };
}
