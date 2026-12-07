import "server-only";
// W7a app PR A, Task 6 (RB7-B4, RB7-T1; owner rulings 309, 312): `PATCH /stages/{id}` `{ byeCredit?, matchLength?, roundMinutes? }` — an
// americano or mexicano session's settings, chosen before round 1 and LOCKED once it starts (B4: "locked once round 1 starts"; T1: "a
// session setting, locked at round 1"). The defaults a new stage opens at are written by the shared create door (`stage-defaults.ts`), and
// read for a stage stored before that by `americanoSettingsOf` (lib/americano-settings.ts).
//
// "Round 1 starts" is THE started predicate every format reads (`fixtureStartedSql`: a result or any recorded evidence — a first event freezes
// the match's cfg —, an online game, a live Match Day call, a decided line other than a bye) over ANY fixture of the stage, less a match a
// withdrawal expunged before it was played (`expungedBeforePlaySql`, fixture-started-sql.ts - shared since T6b with the stage-rules
// and division-format locks, and keeping a match an off-ledger record or a live call shows under way): a withdrawal is not a start (R27).
//
// The lock (the pattern of `usecases/stage-rules.ts` putStageRules): `division:` first (a Match Day call, Generate and the stage graph's
// writers take it), then `division-config:` EXCLUSIVE, BEFORE the started read. The first event of a match takes `division-config:` SHARED
// after its fixture lock and before it freezes (`engine-db/append-event.ts`), so a first start in flight either commits before the read below
// (the PATCH sees it: 409) or waits for this PATCH to commit (round 1 plays the setting that landed first). Never after. Global order:
// `division:` → stage seats → `fixture:` → `division-config:`; this holder takes no seat or fixture lock after it.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { americanoSettingsOf, americanoSettingsRefusal, refuseTimedWithoutMinutes, type AmericanoSettings } from "@/lib/americano-settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { PatchAmericanoStage } from "@/server/api-v1/schemas";
import { expungedBeforePlaySql, fixtureStartedSql } from "../fixture-started-sql";
import { fireStageRevalidate } from "./helpers";

export interface PatchAmericanoStageResult {
  stage_id: string;
  settings: AmericanoSettings;
}

export async function patchAmericanoStage(auth: AuthCtx, stageId: string, body: PatchAmericanoStage): Promise<PatchAmericanoStageResult> {
  // Only the keys sent: an absent key keeps what is stored (or its default).
  const patch: Record<string, unknown> = {};
  for (const key of ["byeCredit", "matchLength", "roundMinutes", "rounds", "courtCount"] as const) if (body[key] !== undefined) patch[key] = body[key];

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
    const before = stage.config ?? {};
    const after = { ...before, ...patch };
    // App PR B Task 9 (RB7-T1): timed rounds need a round length - asked of the settings as they WILL stand (a `{ matchLength: "timed" }`
    // on a stage that already holds its minutes is whole).
    refuseTimedWithoutMinutes(after);
    // "Round 1 starts" includes a match's FIRST EVENT of any kind (a note, a lineup): it freezes the match's cfg (`config_snapshot`, the
    // started predicate's evidence arm), and since app PR B Task 9 that cfg carries the round format (`timed`, fixture-cfg.ts), so a
    // setting that moved after it would leave a frozen match and its session disagreeing.
    const [started] = await tx`
      select 1 from fixtures f
       where f.stage_id = ${stageId} and ${fixtureStartedSql(tx, "f")} and not ${expungedBeforePlaySql(tx, "f")}
       limit 1`;
    if (started !== undefined) throw americanoSettingsRefusal("AMERICANO_SETTINGS_LOCKED", { stageId });
    // App PR B Task 10 (RB7-A6, E8; R24 pick 4 "A"): an americano's round count is the length of the draw Generate makes, so it moves only
    // while nothing is drawn (any fixture row of the stage, started or not - a redraw of drawn rounds is the late-join path, not this one).
    // A mexicano has no round count (RB7-E8: it draws one round at a time).
    if (patch.rounds !== undefined) {
      if (before.mode === "mexicano") throw americanoSettingsRefusal("MEXICANO_NO_ROUND_COUNT", { stageId });
      const [drawn] = await tx`select 1 from fixtures where stage_id = ${stageId} limit 1`;
      if (drawn !== undefined) throw americanoSettingsRefusal("AMERICANO_ROUNDS_DRAWN", { stageId, rounds: before.rounds ?? null });
    }

    // Fix round 1 (I-3): the courts are the draw's width - an americano's every round, a mexicano's each round - so they move only while
    // nothing is drawn. An unchanged value is no change (a Save that sends the stored courts after the draw is not refused).
    if (patch.courtCount !== undefined && patch.courtCount !== before.courtCount) {
      const [drawn] = await tx`select 1 from fixtures where stage_id = ${stageId} limit 1`;
      if (drawn !== undefined) throw americanoSettingsRefusal("AMERICANO_COURTS_DRAWN", { stageId, courtCount: before.courtCount ?? null });
    }

    const changed = Object.keys(patch).some((k) => before[k] !== patch[k]);
    // A visible literal of the four setting keys (an absent one is undefined, which JSON drops): the tie-break writers' source scan
    // (table-writers-source.test.ts) can prove this write carries no tie-break order, as it does for patchSwissStage.
    if (changed) {
      await tx`update stages set config = config || ${tx.json({ byeCredit: patch.byeCredit, matchLength: patch.matchLength, roundMinutes: patch.roundMinutes, rounds: patch.rounds, courtCount: patch.courtCount } as never)} where id = ${stageId}`;
    }
    return { result: { stage_id: stageId, settings: americanoSettingsOf(after) }, changed };
  });
  if (out.changed) await fireStageRevalidate(auth.orgId, stageId);
  return out.result;
}
