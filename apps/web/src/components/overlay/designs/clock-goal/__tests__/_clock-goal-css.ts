// The clock-and-goal design's own stylesheet, read as DECLARATIONS (the repo's one CSS reader, `_globals-css.ts`), so a test can
// take a box, a size or a nowrap from the sheet the page loads instead of from a number typed beside it.
//
// Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";

export const CLOCK_GOAL_CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "../clock-goal.css");
export const CLOCK_GOAL_RULES: readonly CssRule[] = parseCss(readFileSync(CLOCK_GOAL_CSS_PATH, "utf8"));

/** The value `prop` ends with across every rule whose selector is exactly `selector` (later rules win, as the cascade has it for
 *  equal specificity); undefined when no rule declares it. */
export function valueOf(selector: string, prop: string): string | undefined {
  let found: string | undefined;
  for (const rule of CLOCK_GOAL_RULES) if (rule.selector === selector) found = declaredValue(rule, prop) ?? found;
  return found;
}

/** `valueOf` read as px (`48px` -> 48); a missing or non-px value is a thrown, named premise, never a silent 0. A FIT size
 *  (`calc(96px * var(--cx-fit, 1))`, R23) reads as its UNSHRUNK size, 96: the floor and the boxes are laid out against it, and the
 *  75 % shrink is the rule's own (`fit.test.tsx`). */
export function pxOf(selector: string, prop: string): number {
  const v = valueOf(selector, prop);
  // A unitless `0` is a zero length in CSS (`padding-left: 0`): read as 0 px.
  const m = v === undefined ? null : v === "0" ? [v, "0"] : /^(-?\d+(?:\.\d+)?)px$/.exec(v) ?? /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(v);
  if (m === null) throw new Error(`premise: ${selector} { ${prop} } is a px value in clock-goal.css (got ${String(v)})`);
  return Number(m[1]);
}
