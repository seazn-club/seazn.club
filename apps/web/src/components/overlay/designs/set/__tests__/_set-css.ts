// The set design's own stylesheet, read as DECLARATIONS (the repo's one CSS reader, `_globals-css.ts`), so a test can take a box, a
// size or a nowrap from the sheet the page loads instead of from a number typed beside it. Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";

export const SET_CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "../set.css");
export const SET_CSS_TEXT = readFileSync(SET_CSS_PATH, "utf8");
export const SET_RULES: readonly CssRule[] = parseCss(SET_CSS_TEXT);

/** The value `prop` ends with across every rule whose selector is exactly `selector` (later wins); undefined when none declares it. */
export function valueOf(selector: string, prop: string): string | undefined {
  let found: string | undefined;
  for (const rule of SET_RULES) if (rule.selector === selector) found = declaredValue(rule, prop) ?? found;
  return found;
}

/** `valueOf` read as px (`48px` -> 48, `calc(51px * var(--cx-fit, 1))` -> its UNSHRUNK 51); a missing or other form is a thrown, named
 *  premise, never a silent 0. A custom property (`--st-row-h`) is read through `var(...)` once, from the `.st` rule that declares it. */
export function pxOf(selector: string, prop: string): number {
  let v = valueOf(selector, prop);
  const via = v === undefined ? null : /^var\((--[\w-]+)\)$/.exec(v);
  if (via !== null) v = valueOf(".st", via[1]!);
  const m = v === undefined ? null : /^(-?\d+(?:\.\d+)?)px$/.exec(v) ?? /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(v);
  if (m === null) throw new Error(`premise: ${selector} { ${prop} } is a px value in set.css (got ${String(v)})`);
  return Number(m[1]);
}

/** A px custom property declared on `.st`. */
export const tokenPx = (name: string): number => pxOf(".st", name);
