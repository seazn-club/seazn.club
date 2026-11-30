// The ONE list of stage kinds whose root bracket reconciles when its roster moves (W6 Task 12). It lives in its own import-free leaf
// so plain node can load it with no `@/` alias: tools/matrix's model (lib/model/commands.ts, Start) reads it rather than keep a
// second copy, and tools/matrix/__tests__/boundary.test.ts pins this file import-free. lib/bracket-reconcile.ts re-exports both
// names, so every product importer is untouched.

/** The stage kinds whose ROOT bracket (no progression, no stored `qualified` field) reconciles when its roster moves: a knockout, and (W6
 *  Task 12) a double elimination, whose lines are keyed by lane role (`DOUBLE_ELIM_IDENTITY`). The ONE list the gates read: Generate's branch
 *  (stages/generate-tx.ts), Start's `roster_drift` (schedule/publish.ts), the drift read's vacant lines (stages/roster-drift.ts) and the desk's
 *  Update draw (`knockoutUpdateDrawOffered`) - so they cannot disagree. A stepladder and a page playoff are root knockout kinds for LATE ENTRY
 *  (`ROOT_KNOCKOUT_KINDS`, open-entry-stages.ts) but have no reconcile. */
export const RECONCILING_BRACKET_KINDS = ["knockout", "double_elim"] as const;
export type ReconcilingBracketKind = (typeof RECONCILING_BRACKET_KINDS)[number];

export function isReconcilingBracketKind(kind: string): kind is ReconcilingBracketKind {
  return (RECONCILING_BRACKET_KINDS as readonly string[]).includes(kind);
}
