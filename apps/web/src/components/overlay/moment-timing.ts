// The slab's two numbers, in ONE place (stream overlay W2 Task 4).
//
// They live apart from the reducer and the component because the e2e derives
// its own time budget from them. A flat timeout in a spec beside a derived cost
// is a latent red — AGENTS.md class 20, paid for once already when `HOLD_MS`
// moved and a Playwright budget did not move with it.
//
// `_THEMES.md` §6: "→ 0 250 ms ease-out, hold 2000 ms, → -100% 250 ms ease-in".
// The CSS transition duration is derived from `OVERLAY_MOMENT_FOLD_MS` through
// a custom property, so the paint and the state machine cannot disagree.

/** How long a slab stays fully on screen, between its fold in and its fold out. */
export const OVERLAY_MOMENT_HOLD_MS = 2_000;

/** Toss opener — single source is `overlay-openers.ts`; re-export for e2e budgets. */
export { OVERLAY_TOSS_HOLD_MS } from "@/lib/overlay-openers";

/** Each fold. Applied twice per moment — in, then out. */
export const OVERLAY_MOMENT_FOLD_MS = 250;

/** G10 F1 (review owner call 2): the floor under a compressed hold, as a share of the slab's own full hold. A slab never holds for
 *  less than a quarter of it: with its two folds (which are never shortened) that is a full second on screen at the default hold,
 *  enough to read "GOAL", a side and a score. Without a floor the ninth slab of a burst held 7 ms. */
export const OVERLAY_HOLD_FLOOR_DIVISOR = 4;

/** The floor at the default hold: `OVERLAY_MOMENT_HOLD_MS / OVERLAY_HOLD_FLOOR_DIVISOR`. */
export const OVERLAY_MOMENT_HOLD_FLOOR_MS = OVERLAY_MOMENT_HOLD_MS / OVERLAY_HOLD_FLOOR_DIVISOR;

/**
 * G10 F1 (capture finding 1, 2026-12-02; owner 2026-12-03 "all 3 in this PR"; the rule built is the controller's recommendation
 * of 2026-12-02, which the owner's "all 3" took in). A burst of score moments used to air back to back at the full dwell each
 * (fold, `OVERLAY_MOMENT_HOLD_MS`, fold): a backlog landed late by the sum of every slab ahead of it, and after a locked phone
 * the page replayed the whole backlog (~50 s measured). The rule, which NEVER drops a moment on live play and NEVER shortens a
 * fold (the owner's "never cut animation", 2026-11-28, is about the slab's motion, and the motion is untouched):
 *   - the HOLD of a score moment halves for every score moment still waiting behind it (`compressedHoldMs`), never below
 *     `OVERLAY_HOLD_FLOOR_DIVISOR`'s share of its full hold. Above the floor the holds of a backlog sum to less than ONE full hold
 *     (every hold but the last), so the backlog costs its folds and little more; at the floor each further slab costs its two folds
 *     plus the floor, so a burst of n drains in about n x (2 folds + the floor) + one full hold. The LAST moment, with nothing behind
 *     it, always gets the full hold;
 *   - a page that STALLED (its timer fired more than `OVERLAY_STALL_MS` after its deadline: a locked phone, a backgrounded tab)
 *     skips the intermediate score moments and airs only the latest EVENT's, in full (`catchUp`) - the one place a score moment is
 *     not aired, because the page was not on air while it happened. A page that wakes tick-first (the real order: the timer fires,
 *     then the read lands) remembers the stall for one more `OVERLAY_STALL_MS`, or until the next enqueue that queues anything, so
 *     the read right behind it jumps too. A page that was IDLE when it locked has no timer and so no evidence of a stall: it
 *     compresses, it does not skip. MATCH WON, the toss and every break card are never compressed and never skipped.
 *     Both numbers derive from the one hold constant.
 */
export const OVERLAY_STALL_MS = 2 * OVERLAY_MOMENT_HOLD_MS;
