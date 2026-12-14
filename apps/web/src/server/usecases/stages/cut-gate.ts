import "server-only";
// W5 Task 12b (X-BD-8, RB5-E6): the server's doors for "a cut larger than the field, or a best-Nth cut no pool can supply, is
// refused by name". Two questions, one rule (lib/field-cut-gate.ts, which the builder's Next asks too):
//   - BEFORE the draw (`refuseCutBeyondField`): the stored stage graph against the division's active roster, at the doors that draw
//     the root before Start (`refuseFormatTooSmall`) and at a `timing: "setup"` stage's own Generate. Nothing has been written.
//   - AT SAVE, after Start (`refuseCutBeyondStartedField`): a `timing: "setup"` stage added once the division is running, against
//     everyone the division holds - the door the first one leaves open.
//   - AT resolve (`refuseCutBeyondTables`): the take rules against the real tables a source finished with, before the engine
//     resolves them - so the `on_complete` path says it by name instead of the engine's STAGE_NOT_READY, which completion reads
//     as "another source is not ready yet" and swallows (stages/completion.ts).
import type { ProgressionSource, SourceShape, SourceTables } from "@seazn/engine/competition";
import { isCutTableKind, snakeSizes, stageGraphCutIssue, takeCutIssue, type CutGraphStage } from "@/lib/field-cut-gate";
import { roundRobinRefusal } from "../roundrobin-refusal";
import type { Tx } from "./types";

/** The division's stored stage graph judged against its active roster (the field the generators read: registered and confirmed).
 *  BEFORE START ONLY - the one guard of that rule, so every door that asks (Start, Generate, Rebuild, the late-entry rebuild, a setup
 *  stage's Generate) holds it alike: after Start a withdrawal is the table's to settle (departed rows stay and rank last), so a cut
 *  equal to the original field is not refused for the one who left. */
export async function refuseCutBeyondField(tx: Tx, divisionId: string): Promise<void> {
  const [division] = await tx<{ status: string }[]>`select status from divisions where id = ${divisionId}`;
  if (division?.status === "active") return;
  const stages = await tx<{ id: string; kind: string; config: Record<string, unknown>; progression: unknown }[]>`
    select id, kind, config, progression from stages where division_id = ${divisionId} order by seq`;
  const [{ n }] = await tx<{ n: number }[]>`
    select count(*)::int as n from entrants where division_id = ${divisionId} and status in ('registered', 'confirmed')`;
  const issue = stageGraphCutIssue(stages as CutGraphStage[], n);
  if (issue !== null) {
    throw roundRobinRefusal("RR_CUT_EXCEEDS_FIELD", { qualified: issue.qualified, max: issue.max, reason: issue.reason, stageId: stages[issue.at]!.id });
  }
}

/** A `timing: "setup"` stage saved into a division that has already started (P1 group 3, review M1): before Start, Start and its own
 *  Generate ask the cut (`refuseCutBeyondField`), so a graph can be planned before the field registers; after Start neither does, and
 *  a Top 32 over a six-team table saved, drew its matches and could never seat them. An `on_complete` stage writes nothing until its
 *  source completes, which judges the real table. The field is everyone who can hold a row: the active roster, and anyone a match
 *  already seats (a departed entrant keeps her row). No source holds more than that (a fed table holds what it was fed), so the bound
 *  never refuses a cut that could fill. `sources[i]` is `progression.sources[i]`'s stage and `poolCounts[i]` its pools. */
export async function refuseCutBeyondStartedField(
  tx: Tx,
  divisionId: string,
  progression: { sources: readonly ProgressionSource[]; timing?: string },
  sources: readonly { id?: string; kind: string }[],
  poolCounts: readonly number[],
): Promise<void> {
  if (progression.timing !== "setup") return;
  const [division] = await tx<{ status: string }[]>`select status from divisions where id = ${divisionId}`;
  if (division?.status !== "active") return;
  const [{ n }] = await tx<{ n: number }[]>`
    select count(*)::int as n from entrants e
     where e.division_id = ${divisionId}
       and (e.status in ('registered', 'confirmed')
            or exists (select 1 from fixtures f where f.division_id = ${divisionId} and e.id in (f.home_entrant_id, f.away_entrant_id)))`;
  progression.sources.forEach((source, i) => {
    const from = sources[i]!;
    const issue = takeCutIssue(source.take, from.kind === "group" ? snakeSizes(n, poolCounts[i]!) : [n]);
    if (issue !== null) throw roundRobinRefusal("RR_CUT_EXCEEDS_FIELD", { qualified: issue.qualified, max: issue.max, reason: issue.reason, stageId: from.id });
  });
}

/** Each source's take against the table it finished with. The pool sizes are the table's own rows (a departed entrant keeps her
 *  row, so a withdrawal never shrinks a cut's supply), laid out over the source's pool keys: a pool the snapshot lacks holds none.
 *  Only a league, group or Swiss table is judged; a knockout's cut is its whole-round rule's (`KO_CUT_NOT_WHOLE_ROUND`). */
export function refuseCutBeyondTables(
  sources: readonly ProgressionSource[],
  shapes: readonly SourceShape[],
  tables: readonly SourceTables[],
  resolved: readonly { id: string; kind: string }[],
): void {
  sources.forEach((source, i) => {
    const from = resolved[i]!;
    if (!isCutTableKind(from.kind)) return;
    const table = tables[i]!;
    const keys = shapes[i]!.poolKeys;
    const sizes = keys.length === 0 ? [table.pools.reduce((n, p) => n + p.rows.length, 0)] : keys.map((k) => table.pools.find((p) => p.pool === k)?.rows.length ?? 0);
    const issue = takeCutIssue(source.take, sizes);
    if (issue !== null) throw roundRobinRefusal("RR_CUT_EXCEEDS_FIELD", { qualified: issue.qualified, max: issue.max, reason: issue.reason, stageId: from.id });
  });
}
