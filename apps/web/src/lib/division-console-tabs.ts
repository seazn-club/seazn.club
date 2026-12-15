// The tabs of a division in the organiser's console, as ONE list for the two routes that draw them: the division page
// (`/d/<slug>?tab=`) and the division's schedule (`/d/<slug>/schedule`), which is the Schedule tab (owner, 2026-12-15). Both render
// the same header and strip (`components/v2/division-chrome.tsx`), so who sees which tab is decided here and nowhere else.
// (`lib/division-tabs.ts` is the PUBLIC division page's tabs, a different list.)
//
// Schedule is a link to its own address rather than a `?tab=` of the division page: it keeps the address it had, so a link in an
// email still opens it, and it is the only tab with a route of its own.

/** The tabs of the division page itself, in order: what a viewer sees. */
export const TABS = ["entrants", "fixtures", "standings", "stats"] as const;
// v8: editors get a Settings tab (general/format/sharing/danger).
// SPEC-1: card-sport divisions also get a Discipline tab (rules + queue).
export const EDIT_TABS = [...TABS, "discipline", "settings"] as const;
/** A `?tab=` of the division page. */
export type Tab = (typeof EDIT_TABS)[number];
/** A tab in the strip: those, and Schedule. */
export type StripTab = Tab | "schedule";

/**
 * The strip, left to right. Schedule sits between Fixtures and Standings for everyone who can open the page: viewers, people who
 * can schedule but not edit, and billing-frozen clubs all read the schedule, and the header button this replaces was shown to all
 * of them. Settings is the editors'; Discipline is offered only where the sport has a card model.
 */
export function stripTabs(i: { canEdit: boolean; disciplineAvailable: boolean }): StripTab[] {
  const own: readonly Tab[] = i.canEdit ? EDIT_TABS.filter((t) => t !== "discipline" || i.disciplineAvailable) : TABS;
  return own.flatMap((t): StripTab[] => (t === "fixtures" ? [t, "schedule"] : [t]));
}

/** The stages whose seeding is proposed to the organiser and confirmed at setup (F2 unified progression field: `timing` is the real
 *  signal, not the mere presence of a progression, which on_complete stages carry too). */
export function setupSeedingStages<S extends { progression: unknown }>(stages: readonly S[]): S[] {
  return stages.filter((s) => (s.progression as { timing?: string } | null)?.timing === "setup");
}

/** The stages whose proposal is waiting on the organiser: "draft" = computed, waiting to be confirmed; "stale" = a source's
 *  standings moved underneath it and it needs recomputing. "confirmed" is done and never nags. `proposals` is index-aligned with
 *  `seedingStages`. */
export function stagesAwaitingConfirm<S>(
  seedingStages: readonly S[],
  proposals: readonly ({ status: string } | null | undefined)[],
): S[] {
  return seedingStages.filter((_, i) => {
    const status = proposals[i]?.status;
    return status === "draft" || status === "stale";
  });
}
