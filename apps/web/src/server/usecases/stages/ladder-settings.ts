import "server-only";
// A ladder's challenge limits (RB7-D14 to D18), the organiser's to change until the ladder's first challenge (RB7-D21): `PATCH
// /stages/{id}`, and the same lock asked of a Format change.
//
// The first challenge is any match on the ladder: only a challenge puts one there, and the ones sent before V607 have no row in
// `ladder_challenges`. Read under the `division:` lock, which `issueChallenge` holds while it reads the limits and writes the match, so
// neither can miss the other.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { LADDER_SETTING_KEYS, ladderSettingsOf, type LadderSettings } from "@/lib/ladder/settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { PatchLadderStage } from "@/server/api-v1/schemas";
import { fireStageRevalidate } from "./helpers";
import type { Tx } from "./types";

export interface PatchLadderStageResult {
  stage_id: string;
  settings: LadderSettings;
}

type StageConfig = Readonly<Record<string, unknown>> | null | undefined;

interface LadderSlot {
  config: StageConfig;
  challenged: boolean;
}

/** The limits a ladder has once `sent` is laid over what it stores, and whether that changes one. Refused when it does and the ladder has
 *  had its first challenge. Compared as the numbers in force, so a default sent for a limit never set is no change. */
function nextSettings({ config, challenged }: LadderSlot, sent: StageConfig): { settings: LadderSettings; changed: boolean } {
  const before = ladderSettingsOf(config);
  const settings = ladderSettingsOf({ ...before, ...sent });
  const changed = LADDER_SETTING_KEYS.some((key) => before[key] !== settings[key]);
  if (changed && challenged) {
    throw new HttpError(409, "The challenge rules are locked: this ladder already has its first challenge.", "LADDER_SETTINGS_LOCKED");
  }
  return { settings, changed };
}

export async function patchLadderStage(auth: AuthCtx, stageId: string, body: PatchLadderStage): Promise<PatchLadderStageResult> {
  const out = await withTenant(auth.orgId, async (tx) => {
    const [owner] = await tx<{ division_id: string }[]>`select division_id from stages where id = ${stageId}`;
    if (!owner) throw new HttpError(404, "stage not found");
    await tx`select pg_advisory_xact_lock(hashtext(${"division:" + owner.division_id}))`;

    // The stage as it stands under the lock (a Format change deleted it while this waited: 404).
    const [stage] = await tx<(LadderSlot & { kind: string })[]>`
      select s.kind, s.config, exists (select 1 from fixtures f where f.stage_id = s.id) as challenged from stages s where s.id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "ladder") throw new HttpError(422, "Only a ladder has challenge rules.", "STAGE_NOT_LADDER");
    const { settings, changed } = nextSettings(stage, body);
    // A visible literal of the six keys (one not sent is undefined, which JSON drops): table-writers-source.test.ts reads here that this
    // write carries no tie-break order.
    if (changed) {
      await tx`update stages set config = config || ${tx.json({ challengeRange: body.challengeRange, maxOpenSent: body.maxOpenSent, maxOpenReceived: body.maxOpenReceived, replyDays: body.replyDays, playDays: body.playDays, rematchCooldownDays: body.rematchCooldownDays } as never)} where id = ${stageId}`;
    }
    return { result: { stage_id: stageId, settings }, changed };
  });
  if (out.changed) await fireStageRevalidate(auth.orgId, stageId);
  return out.result;
}

/** RB7-D21 at the Format change (`replaceStages`), before anything is deleted: a slot that stays a ladder and has its first challenge
 *  keeps its limits. A body that names none of them carries the stored ones (`StageCarry`), so it changes nothing. */
export async function refuseLadderSettingsChange(
  tx: Tx,
  divisionId: string,
  inputs: readonly { seq: number; kind: string; config?: StageConfig }[],
): Promise<void> {
  const ladders = inputs.filter((s) => s.kind === "ladder");
  if (ladders.length === 0) return;
  const standing = await tx<(LadderSlot & { seq: number })[]>`
    select s.seq, s.config, exists (select 1 from fixtures f where f.stage_id = s.id) as challenged
      from stages s where s.division_id = ${divisionId} and s.kind = 'ladder'`;
  for (const { seq, config } of ladders) {
    const slot = standing.find((s) => s.seq === seq);
    if (slot) nextSettings(slot, config);
  }
}
