// Per-sport overlay group 3 H2 (R18) — the per-event hook: facts the ledger does not record and the replay can state, for the
// board-game sports (chess here; carrom joins in H3).
//
// `replayDerived` (`recent.ts`) already walks the void-resolved stream once, applying each event and summarising the module's
// state after it. The sports that need an annotation of their own plug in HERE, one entry in a strategy table keyed by sport,
// so `recent.ts` gains one call and no `if (sportKey === ...)` chain (the table is earned by present duplication: two sports
// of one shape by H3, and the set-based and period annotations already beside it).
//
// PURE and engine-agnostic: a hook is handed the event, the module state either side of it and the module's own summary after
// it, and answers the `RecentDerived` keys it owns. It imports no I/O and no sport module.
import type { EventEnvelope, ScoreSummary } from "@seazn/engine/core";
import type { RecentDerived } from "@/lib/overlay-recent-types";

/** What the replay hands a sport's hook for ONE window event: the real envelope, the module state before and after applying it,
 *  and `summaryOf` over the state AFTER it (with the withdrawal the replay had admitted by then — the event's own view of the
 *  result, never a later one). */
export interface DerivedHookInput {
  ev: EventEnvelope;
  before: unknown;
  after: unknown;
  summary: ScoreSummary;
}
export type DerivedHook = (a: DerivedHookInput) => Partial<RecentDerived>;

/**
 * Chess: a `boardgame.result` leaves the engine's own score text ("1 — 0", "½ — ½") — `summary().headline` after THIS event,
 * so the slab that announces a result reads the result's own line, not a page-global headline that a later withdrawal over a
 * held draw has since rewritten (review m13). Any other chess event derives nothing.
 */
export function chessDerivedAt(a: DerivedHookInput): Pick<RecentDerived, "resultHeadline"> {
  if (a.ev.type !== "boardgame.result") return {};
  return { resultHeadline: a.summary.headline };
}

/** The hook per sport, looked up by OWN property (a plain index would answer `Object.prototype`'s members). */
export const DERIVED_BY_SPORT: Readonly<Record<string, DerivedHook>> = {
  boardgame: chessDerivedAt,
};

/** The hook for `sportKey`, or undefined for a sport with none. */
export function derivedHookOf(sportKey: string): DerivedHook | undefined {
  return Object.hasOwn(DERIVED_BY_SPORT, sportKey) ? DERIVED_BY_SPORT[sportKey] : undefined;
}
