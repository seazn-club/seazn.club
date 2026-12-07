// The staff overlay gallery's check 4c (e2e/overlay-gallery.spec.ts: every Result card, every locale x every `fixture.decidedBy.*` sentence,
// through the real producer) is the longest single test in the parallel project, and its cost is a PRODUCT of declared counts: one
// page load of the gallery (545 cells after group 3 H12, 480 before it) per (locale, sentence), plus the passes below. Its test timeout is therefore a SUM derived from those
// counts and one declared per-load allowance, never a literal (TEST-STRATEGY class 20: a flat timeout beside a derived cost is a latent red;
// the flat `test.setTimeout(900_000)` this replaces was 1.8x the measured cost of its 68 loads and said nothing about the loads a pass adds).
//
// Pure data and arithmetic, no Playwright import: the spec, and e2e-ci-wiring.test.ts (which holds the derived budget under the job's
// timeout and the spec to this module), both read it.

/** What one load of the gallery costs on the CI runner, MEASURED: check 4c took 496 s for 68 loads (7.3 s each) on run 47308510179, the
 *  heavy leg's first attempt (the retry of the same test took 374 s, 5.5 s each: a warm server). */
export const RESULT_LADDER_MEASURED_LOAD_MS = 7_300;

/** The allowance a load is BUDGETED at: the measured cost with room for a loaded runner (the repo's own rule is that contention, not the
 *  code, is what makes a timeout fire). It must stay above the measured cost: e2e-ci-wiring refuses an allowance below the pace. */
export const RESULT_LADDER_LOAD_MS = 12_000;

/** Sign-in, the first cold navigation and the font load that come once, before the first read. */
export const RESULT_LADDER_SETUP_MS = 60_000;

/** The gs pass that reads the clock-and-goal and set designs' Result cards with SHORT names (the only way their rung 1, the sentence with its
 *  method on one line, is reached: a 43-character winner always falls to rung 3), once per locale. */
export const GS_SHORT_PASSES_PER_LOCALE = 1;

/** The one load that drives the bug's and cricket's deepest rungs with the widest code (`?code=`), once per run. */
export const REACH_LOADS = 1;

/** How many pages check 4c loads: every sentence of every locale (the long-name sweep, which also carries the gs designs' long-name read),
 *  each locale's gs short-name pass, and the one reach load. `keysPerLocale` is the count of each locale's `fixture.decidedBy.*` keys. */
export function resultLadderLoads(keysPerLocale: readonly number[]): number {
  return keysPerLocale.reduce((n, keys) => n + keys + GS_SHORT_PASSES_PER_LOCALE, 0) + REACH_LOADS;
}

/** The test timeout for those loads: the setup once, then each load at its allowance. */
export function resultLadderBudgetMs(keysPerLocale: readonly number[]): number {
  return RESULT_LADDER_SETUP_MS + resultLadderLoads(keysPerLocale) * RESULT_LADDER_LOAD_MS;
}
