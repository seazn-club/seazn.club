import "server-only";
// What an organiser does on a running ladder besides sending a challenge (W7b): put a player on a rung (RB7-D23, D25), mark one Away and back
// (D19), cancel a challenge (D12, D19). Each is one transaction under the division's lock, then the same publishing a challenge has. The rules
// themselves are the ladder's (usecases/ladder/).
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { SCHEDULE_LOCKED_CODE, SCHEDULE_LOCKED_MESSAGE } from "@/lib/schedule-lock";
import type { AuthCtx } from "@/server/api-v1/auth";
import { FINISHED, cancelChallenge, placeOnRung, refused, setAway } from "../ladder";
import { afterScheduleWrite, divisionLockState } from "../schedule";
import type { Tx } from "./types";

/**
 * The start of every write on a ladder, a challenge included: the stage is a ladder, its division's lock is taken, the division's schedule is
 * not frozen and the ladder is not finished. A challenge and a cancel both change what is on the division's board, and the freeze binds board
 * writes wherever they come from; the other two follow it so that one ladder is not half frozen. Asked in this order: an unknown stage is a
 * 404 before anything (`divisionLockState` reads a missing row as not frozen), and the freeze and the status are read under the lock, which
 * Lock and Finish take too.
 */
export async function lockLadder(tx: Tx, stageId: string): Promise<{ divisionId: string; competitionId: string }> {
  const [stage] = await tx<{ division_id: string; kind: string; competition_id: string }[]>`
    select s.division_id, s.kind, d.competition_id from stages s join divisions d on d.id = s.division_id where s.id = ${stageId}`;
  if (!stage) throw new HttpError(404, "stage not found");
  if (stage.kind !== "ladder") throw new HttpError(422, "this stage is not a ladder", "STAGE_NOT_LADDER");
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + stage.division_id}))`;
  if ((await divisionLockState(tx, stage.division_id)).frozen) throw new HttpError(422, SCHEDULE_LOCKED_MESSAGE, SCHEDULE_LOCKED_CODE);
  const [{ status }] = await tx<{ status: string }[]>`select status from stages where id = ${stageId}`;
  if (status === "complete") throw refused(FINISHED);
  return { divisionId: stage.division_id, competitionId: stage.competition_id };
}

/** One write on the ladder, published once it has committed: the division's public pages and boards, and each match it cancelled. */
async function writeLadder<T extends { cancelled: string[] }>(auth: AuthCtx, stageId: string, write: (tx: Tx) => Promise<T>): Promise<T> {
  const { out, divisionId, competitionId } = await withTenant(auth.orgId, async (tx) => ({
    ...(await lockLadder(tx, stageId)),
    out: await write(tx),
  }));
  afterScheduleWrite(divisionId, competitionId, "schedule", out.cancelled);
  return out;
}

/** The organiser puts a player on a rung (RB7-D23, D25); returns the ladder after it, top rung first. */
export async function placeOnLadder(auth: AuthCtx, stageId: string, place: { entrant_id: string; rung: number }): Promise<{ ladder_order: string[] }> {
  const { order } = await writeLadder(auth, stageId, async (tx) => ({
    order: await placeOnRung(tx, stageId, { entrant: place.entrant_id, rung: place.rung }, auth.userId),
    cancelled: [],
  }));
  return { ladder_order: order };
}

/** The organiser marks a player Away, or back (RB7-D19); returns the matches of the challenges that cancelled. */
export async function setLadderAway(
  auth: AuthCtx,
  stageId: string,
  { entrant_id: entrant, away }: { entrant_id: string; away: boolean },
): Promise<{ entrant_id: string; away: boolean; cancelled_fixture_ids: string[] }> {
  const { cancelled } = await writeLadder(auth, stageId, async (tx) => ({ cancelled: await setAway(tx, stageId, entrant, away) }));
  return { entrant_id: entrant, away, cancelled_fixture_ids: cancelled };
}

/** The organiser cancels a challenge nobody has decided yet: no result, no wait before the two may meet again, both players free. The
 *  challenge rules stay locked (RB7-D21: the ladder has had its first challenge). */
export async function cancelLadderChallenge(auth: AuthCtx, stageId: string, fixtureId: string): Promise<{ fixture_id: string; status: "cancelled" }> {
  await writeLadder(auth, stageId, async (tx) => ({ cancelled: await cancelChallenge(tx, stageId, fixtureId) }));
  return { fixture_id: fixtureId, status: "cancelled" };
}
