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
// Since fix rounds 1-2 every void that leaves such a line with nothing recorded UN-FREEZES it in its own append (append-event.ts
// `unfreezeSnapshot`): a Reinstate's and a person's on the console alike. The line it hands back follows the live format until its
// first event that counts freezes it, and `bumpMovedRules` sees it. So the only frozen lines this meets are ABANDONED ones - the
// expunge stands, no tap lands - which the predicate guarantees (`expungedBeforePlaySql`: nothing frozen, or abandoned) and the
// loop below asserts.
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
//  - a void of the expunge (the console's, or a pad's) un-freezes the line under `division-config:` EXCLUSIVE (append-event.ts), so
//    it waits for this save or this save waits for it; either way the save never re-freezes a line a tap can start: the lines it
//    re-freezes are abandoned, and a playable one is unfrozen (fix round 2, the re-review's race).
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
      status: string;
      config_snapshot: unknown;
      rules_override: unknown;
      division_config: unknown;
      sport_key: string;
      module_version: string;
      stage_kind: string;
      stage_config: Record<string, unknown> | null;
    }[]
  >`
    select f.id, f.status, f.config_snapshot, f.rules_override, d.config as division_config, d.sport_key, d.module_version,
           st.kind as stage_kind, st.config as stage_config
      from fixtures f join divisions d on d.id = f.division_id join stages st on st.id = f.stage_id
     where ${"stageId" in scope ? tx`f.stage_id = ${scope.stageId}` : tx`f.division_id = ${scope.divisionId}`}
       and ${expungedBeforePlaySql(tx, "f")}
     order by f.id`;
  const moved: string[] = [];
  for (const r of rows) {
    // Not this function's line (M-5: a reason, not a skip of something stale): a line with no frozen cfg follows the
    // live format already, and the save's `bumpMovedRules` read it before the save's writes and bumps it if the save moved it -
    // a line a void of its expunge un-froze (append-event.ts), or one whose division config was a JSON null when its expunge landed.
    if (!hasFrozenCfg(r.config_snapshot)) continue;
    // Fix round 2: a guard, not a comment. A frozen line this re-freezes must be one no tap can start (its expunge stands): this
    // save holds no `fixture:` lock, so re-freezing a playable frozen line could move a match a tap is starting under its old
    // snapshot. The predicate admits no other frozen line; were one ever to arrive, the save is refused loudly, never applied.
    if (r.status !== "abandoned") {
      throw new Error(`refreezeExpungedBeforePlay: frozen line ${r.id} is ${r.status}, not abandoned - a playable line is never re-frozen here`);
    }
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
