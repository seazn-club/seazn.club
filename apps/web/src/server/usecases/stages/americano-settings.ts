import "server-only";
// W7a app PR A, Task 6 (RB7-B4, RB7-T1; owner rulings 309, 312): `PATCH /stages/{id}` `{ byeCredit?, matchLength?, roundMinutes? }` — an
// americano or mexicano session's settings, chosen before round 1 and LOCKED once it starts (B4: "locked once round 1 starts"; T1: "a
// session setting, locked at round 1"). The defaults a new stage opens at are written by the shared create door (`stage-defaults.ts`), and
// read for a stage stored before that by `americanoSettingsOf` (lib/americano-settings.ts).
//
// "Round 1 starts" is THE started predicate every format reads (`fixtureStartedSql`: a result or any recorded evidence — a first event freezes
// the match's cfg —, an online game, a live Match Day call, a decided line other than a bye) over ANY fixture of the stage, less a match a
// withdrawal expunged before it was played (`expungedBeforePlaySql`): a withdrawal is not a start (R27).
//
// The lock (the pattern of `usecases/stage-rules.ts` putStageRules): `division:` first (a Match Day call, Generate and the stage graph's
// writers take it), then `division-config:` EXCLUSIVE, BEFORE the started read. The first event of a match takes `division-config:` SHARED
// after its fixture lock and before it freezes (`engine-db/append-event.ts`), so a first start in flight either commits before the read below
// (the PATCH sees it: 409) or waits for this PATCH to commit (round 1 plays the setting that landed first). Never after. Global order:
// `division:` → stage seats → `fixture:` → `division-config:`; this holder takes no seat or fixture lock after it.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { americanoSettingsOf, americanoSettingsRefusal, refuseTimedUntilPrB, type AmericanoSettings } from "@/lib/americano-settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { PatchAmericanoStage } from "@/server/api-v1/schemas";
import { fixtureStartedSql } from "../fixture-started-sql";
import { fireStageRevalidate } from "./helpers";
import type { Tx } from "./types";

/** A match a WITHDRAWAL expunged before it was played (R27: a withdrawal does not lock the settings; only a start does). The americano
 *  withdrawal cascade voids the withdrawn player's unplayed matches through the scoring ledger, `core.abandon {expunge: true}` - an event, so
 *  `fixtureStartedSql`'s evidence arm reads the match as started although nobody played it. Excluded here by its shape: abandoned with no
 *  outcome, at least one expunge, and no event of any other kind (a match that was started and then expunged keeps its `core.start`, so it
 *  still locks). Only the cascade may write an expunge (`append-event.ts`, `writer !== "withdrawal_cascade"` is refused). */
function expungedBeforePlaySql(tx: Tx, on: string) {
  const f = tx(on);
  const expunge = tx`(e.type = 'core.abandon' and e.payload -> 'expunge' = 'true'::jsonb)`;
  return tx`(
    ${f}.status = 'abandoned' and ${f}.outcome is null
    and exists (select 1 from score_events e where e.fixture_id = ${f}.id and ${expunge})
    and not exists (select 1 from score_events e where e.fixture_id = ${f}.id and not ${expunge})
  )`;
}

export interface PatchAmericanoStageResult {
  stage_id: string;
  settings: AmericanoSettings;
}

export async function patchAmericanoStage(auth: AuthCtx, stageId: string, body: PatchAmericanoStage): Promise<PatchAmericanoStageResult> {
  // Only the keys sent: an absent key keeps what is stored (or its default).
  const patch: Record<string, unknown> = {};
  for (const key of ["byeCredit", "matchLength", "roundMinutes"] as const) if (body[key] !== undefined) patch[key] = body[key];

  const out = await withTenant(auth.orgId, async (tx) => {
    // FIRST read: only what cannot move under us (a stage never changes division). Another org's stage is a missing one (RLS): 404.
    const [owner] = await tx<{ division_id: string }[]>`select division_id from stages where id = ${stageId}`;
    if (!owner) throw new HttpError(404, "stage not found");
    await tx`select pg_advisory_xact_lock(hashtext(${"division:" + owner.division_id}))`;
    await tx`select pg_advisory_xact_lock(hashtext(${"division-config:" + owner.division_id}))`;

    // SECOND read, under both locks: the stage as it stands (deleted by a Format change while this waited: 404).
    const [stage] = await tx<{ kind: string; config: Record<string, unknown> | null }[]>`select kind, config from stages where id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "americano") throw americanoSettingsRefusal("STAGE_NOT_AMERICANO", { stageId, kind: stage.kind });
    refuseTimedUntilPrB(patch);
    const [started] = await tx`
      select 1 from fixtures f
       where f.stage_id = ${stageId} and ${fixtureStartedSql(tx, "f")} and not ${expungedBeforePlaySql(tx, "f")}
       limit 1`;
    if (started !== undefined) throw americanoSettingsRefusal("AMERICANO_SETTINGS_LOCKED", { stageId });

    const before = stage.config ?? {};
    const after = { ...before, ...patch };
    const changed = Object.keys(patch).some((k) => before[k] !== patch[k]);
    if (changed) await tx`update stages set config = config || ${tx.json(patch as never)} where id = ${stageId}`;
    return { result: { stage_id: stageId, settings: americanoSettingsOf(after) }, changed };
  });
  if (out.changed) await fireStageRevalidate(auth.orgId, stageId);
  return out.result;
}
