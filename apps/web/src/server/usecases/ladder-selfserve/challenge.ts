import "server-only";
// A player sends a challenge and answers one (RB7-D7, D8, D13); the organiser accepts for a player who cannot (D12). There is no decline and no
// taking back (owner, 2026-12-27).
import { divisionScoringClosed } from "@/lib/division-phase";
import { ladderSettingsOf } from "@/lib/ladder/settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import { HttpError } from "@/lib/errors";
import { sql, type Tx } from "@/lib/db";
import { publishDivisionUpdate } from "@/lib/realtime";
import { dueInDays } from "../ladder";
import { issueChallenge } from "../stages";
import { ladderSeatsOf } from "./acting";
import { assertOpen, challengeHome, challengeHomeOn, onChallenge, selfServeRefusal, type ChallengeRow } from "./challenge-row";

/** The player as the actor of a write in their club: a signed-in account with no role there. */
export const asPlayer = (orgId: string, userId: string): AuthCtx => ({ orgId, via: "session", userId, role: null, keyId: null });

/** The organiser's open screens show who has replied and what is disputed. Nothing public changes before a result, so no cache is dropped. */
export function refreshOpenScreens(divisionId: string): void {
  void publishDivisionUpdate(divisionId, "schedule");
}

/** A player challenges somebody above them: the organiser's own challenge (`issueChallenge`, its rules and its lock), once the player is known to
 *  act for the challenger and the division has started - before that no result could be recorded. */
export async function challengeAsPlayer(
  userId: string,
  { stage_id: stageId, challenger_id, opponent_id }: { stage_id: string; challenger_id: string; opponent_id: string },
): Promise<{ fixture_id: string; reply_due_at: string }> {
  const [stage] = await sql<{ org_id: string }[]>`select org_id from stages where id = ${stageId} and kind = 'ladder'`;
  if (!stage) throw new HttpError(404, "ladder not found");
  const { fixture_id, reply_due_at } = await issueChallenge(asPlayer(stage.org_id, userId), stageId, { challenger_id, opponent_id }, {
    mayAsk: async (tx) => {
      const seats = await ladderSeatsOf(tx, userId, stageId);
      if (!seats.some((s) => s.entrantId === challenger_id)) throw selfServeRefusal("LADDER_NOT_YOURS");
      const [division] = await tx<{ status: string }[]>`select d.status from stages s join divisions d on d.id = s.division_id where s.id = ${stageId}`;
      if (divisionScoringClosed(division!.status)) throw selfServeRefusal("LADDER_NOT_STARTED");
    },
  });
  return { fixture_id, reply_due_at };
}

export interface Accepted {
  fixture_id: string;
  status: "accepted";
  play_due_at: string;
}

/** A challenge is accepted: the two have `playDays` to play, to the end of the last one (RB7-D17). `may` throws to refuse, under the locks. */
async function accept(home: { orgId: string; divisionId: string }, fixtureId: string, may?: (tx: Tx, c: ChallengeRow) => Promise<void>): Promise<Accepted> {
  const due = await onChallenge(home, fixtureId, async (tx, c) => {
    await may?.(tx, c);
    assertOpen(c);
    if (c.status === "accepted") throw selfServeRefusal("LADDER_CHALLENGE_ALREADY_ACCEPTED");
    const [stage] = await tx<{ config: Record<string, unknown> | null }[]>`select config from stages where id = ${c.stage_id}`;
    const playDueAt = await dueInDays(tx, c.stage_id, ladderSettingsOf(stage!.config).playDays);
    await tx`update ladder_challenges set status = 'accepted', accepted_at = now(), play_due_at = ${playDueAt} where fixture_id = ${fixtureId}`;
    return playDueAt;
  });
  refreshOpenScreens(home.divisionId);
  return { fixture_id: fixtureId, status: "accepted", play_due_at: due.toISOString() };
}

/** The player challenged accepts (RB7-D8). */
export async function acceptChallenge(userId: string, fixtureId: string): Promise<Accepted> {
  return accept(await challengeHome(fixtureId), fixtureId, async (tx, c) => {
    const seats = await ladderSeatsOf(tx, userId, c.stage_id);
    if (!seats.some((s) => s.entrantId === c.defender)) throw selfServeRefusal("LADDER_NOT_YOURS");
  });
}

/** The organiser accepts for the player challenged, who may have no account (RB7-D12). */
export async function acceptChallengeAsOrganiser(auth: AuthCtx, stageId: string, fixtureId: string): Promise<Accepted> {
  return accept(await challengeHomeOn(auth, stageId, fixtureId), fixtureId);
}
