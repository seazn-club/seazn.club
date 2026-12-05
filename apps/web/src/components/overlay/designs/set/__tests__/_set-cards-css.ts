// The set design's CARDS sheet (`set-cards.css`), read as DECLARATIONS (the repo's one CSS reader), so a test takes a box, a size or a
// nowrap from the sheet the page loads. Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";

export const SET_CARDS_CSS_PATH = join(dirname(fileURLToPath(import.meta.url)), "../set-cards.css");
export const SET_CARDS_CSS_TEXT = readFileSync(SET_CARDS_CSS_PATH, "utf8");
export const SET_CARDS_RULES: readonly CssRule[] = parseCss(SET_CARDS_CSS_TEXT);

/** The value `prop` ends with across every rule whose selector is exactly `selector` (later wins); undefined when none declares it. */
export function valueOf(selector: string, prop: string): string | undefined {
  let found: string | undefined;
  for (const rule of SET_CARDS_RULES) if (rule.selector === selector) found = declaredValue(rule, prop) ?? found;
  return found;
}

/** `valueOf` read as px (`calc(54px * var(--cx-fit, 1))` -> its UNSHRUNK 54); a missing or other form is a thrown, named premise. */
export function pxOf(selector: string, prop: string): number {
  const v = valueOf(selector, prop);
  const m = v === undefined ? null : /^(-?\d+(?:\.\d+)?)px$/.exec(v) ?? /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(v);
  if (m === null) throw new Error(`premise: ${selector} { ${prop} } is a px value in set-cards.css (got ${String(v)})`);
  return Number(m[1]);
}
