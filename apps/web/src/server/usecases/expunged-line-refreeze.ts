import "server-only";
// League/group withdrawal lock fix (after W7a Task 6b; owner decision 2026-12-04, "Separate fix PR") — a format save moves the
// lines a withdrawal expunged before anyone played them, as it moves every match nobody has started.
//
// WHY. The first event of a match freezes the cfg it plays (`append-event.ts`), and a withdrawal's expunge (`core.abandon
// {expunge}`) is such a first event: it froze the rules that stood at the withdrawal. While that line counted as started, the
// stage's rules were locked and the frozen cfg could never disagree with them. Since `expungedBeforePlaySql` stopped counting it
// (the stage's rules, the division's rules and variant may now change after a withdrawal before play), the frozen cfg CAN go
// stale — and a league or group Reinstate (`reinstateTableEntrant`) voids the expunge and puts the line back to play under it:
// driven, a badminton league moved to 11-point games while her reinstated lines still played to 21, one stage on two formats.
// `bumpMovedRules` cannot see these lines: it reads only matches with no frozen cfg.
//
// Since fix round 1 a Reinstate also UN-FREEZES the lines its voids leave with nothing recorded (void-lines.ts), so the line it
// hands back follows the live format until its first event that counts freezes it (append-event.ts `ledgerCountsNothing`), and
// `bumpMovedRules` sees it. This re-freeze still keeps the snapshot of every line whose expunge STANDS current, and of a line a
// person voided back on the console (not a Reinstate: no un-freeze), which plays under that snapshot.
//
// WHAT. After a format save's writes, in its transaction (beside `bumpMovedRules`), every line of the save's scope that is
// expunged-before-play is re-frozen onto what it resolves to NOW — the live resolution, as its first event would have frozen it
// had it come after the save (`resolveFixtureCfg` over the row with no snapshot, "stored" form, as a freeze writes) — through the
// staff re-freeze's own write (`refreezeFixture`: the snapshot, the version bump, the refold of its ledger and every cache on it).
// A line whose snapshot already says that is not touched.
//
// LOCKS. The save holds `division:` and `division-config:` EXCLUSIVE. Under the global order (`division:` -> stage seats ->
// `fixture:` -> `division-config:`) it may not take a line's `fixture:` lock now, and needs none against the writers that matter:
//  - a Reinstate's (or a resumed cascade's) voids run in ONE transaction under `division:` (`voidLineEvents`), so they come
//    wholly before this save or wholly after it;
//  - a withdrawal's expunge in flight on a line not yet frozen holds `division-config:` SHARED from before it reads the division
//    to its commit, so it either committed before this save took the lock (this read sees it, and re-freezes it) or waits and
//    freezes the new rules itself.
// The one writer left is a person voiding the cascade's expunge on the console at the same instant (one fixture lock, no division
// lock): the row update below and its append serialise on the fixtures row, and the snapshot this writes stands either way.
import { canonicalJson } from "@/lib/canonical-json";
import type { Tx } from "@/lib/db";
import { hasFrozenCfg, resolveFixtureCfg } from "@/server/engine-db/fixture-cfg";
import { refreezeFixture } from "@/server/engine-db/refreeze";
import { resolveModule } from "@/server/engine-db/registry";
import type { RulesScope } from "@/server/engine-db/rules-version";
import { expungedBeforePlaySql } from "./fixture-started-sql";

/** Re-freeze every expunged-before-play line of `scope` whose frozen cfg is no longer what the stage resolves to. Returns the ids
 *  it moved. Call after the save's writes, in its transaction, under its `division-config:` EXCLUSIVE lock. */
export async function refreezeExpungedBeforePlay(tx: Tx, scope: RulesScope): Promise<string[]> {
  const rows = await tx<
    {
      id: string;
      config_snapshot: unknown;
      rules_override: unknown;
      division_config: unknown;
      sport_key: string;
      module_version: string;
      stage_kind: string;
      stage_config: Record<string, unknown> | null;
    }[]
  >`
    select f.id, f.config_snapshot, f.rules_override, d.config as division_config, d.sport_key, d.module_version,
           st.kind as stage_kind, st.config as stage_config
      from fixtures f join divisions d on d.id = f.division_id join stages st on st.id = f.stage_id
     where ${"stageId" in scope ? tx`f.stage_id = ${scope.stageId}` : tx`f.division_id = ${scope.divisionId}`}
       and ${expungedBeforePlaySql(tx, "f")}
     order by f.id`;
  const moved: string[] = [];
  for (const r of rows) {
    // Not this function's line (M-5: a reason, not a skip of something stale): a line with no frozen cfg follows the
    // live format already, and the save's `bumpMovedRules` read it before the save's writes and bumps it if the save moved it -
    // a line a Reinstate un-froze (void-lines.ts), or one whose division config was a JSON null when its expunge landed.
    if (!hasFrozenCfg(r.config_snapshot)) continue;
    const module_ = resolveModule(r.sport_key, r.module_version);
    const now = resolveFixtureCfg(
      { config_snapshot: null, rules_override: r.rules_override },
      r.division_config,
      { kind: r.stage_kind, config: r.stage_config },
      module_,
      "stored",
    );
    // A save that moved nothing this line plays re-freezes nothing and bumps no version (M-5, pinned by the test). A null
    // resolution (a division config that is a JSON null) freezes nothing either, as the append's freeze refuses to (append-event.ts).
    if (now == null || canonicalJson(now) === canonicalJson(r.config_snapshot)) continue;
    await refreezeFixture(tx, r.id, now);
    moved.push(r.id);
  }
  return moved;
}
