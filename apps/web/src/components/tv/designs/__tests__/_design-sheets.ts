// The design stylesheets a page actually gets, read off the ONE module that loads them (`core/design-sheets.ts`, imported by
// the TV stage). Shared by the suites that read a design's CSS as text.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CORE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../core");
/** The module that loads every design's sheet. */
export const DESIGN_SHEETS_MODULE = join(CORE_DIR, "design-sheets.ts");

/** The stylesheet specifiers a module imports for their side effect (`import "./x.css";`) — and only those. */
export const sheetImports = (src: string): string[] => [...src.matchAll(/^import\s+["']([^"']+\.css)["']\s*;/gm)].map((m) => m[1]!);

/** Every design sheet's absolute path, in the order the module imports them. */
export const designSheetPaths = (): string[] => sheetImports(readFileSync(DESIGN_SHEETS_MODULE, "utf8")).map((s) => join(CORE_DIR, s));

/** The design sheets' text, joined: the CSS a page that draws a design gets beyond `globals.css`. */
export const designSheetsText = (): string => designSheetPaths().map((p) => readFileSync(p, "utf8")).join("\n");

/** One rule of a sheet: its selector text, its declarations and where it starts in the file (the cascade's order). A rule NESTED in an
 *  at-rule (`@media`, `@keyframes`) is read as a rule of its own, which is what these suites want: the selector it styles. */
export interface CssRule {
  selector: string;
  body: string;
  at: number;
}
export const cssRules = (css: string): CssRule[] => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]!, at: m.index! }));

/** A rule that STARTS an animation: `animation: <something other than none>`. (A bare `(?!none)` after `\s*` backtracks to zero
 *  whitespace and reads `animation: none` as an animation, so the lookahead is `none\b` and a non-space character must follow.) */
export const startsAnimation = (r: CssRule): boolean => /(^|[^-])animation\s*:\s*(?!none\b)[^;\s]/.test(r.body) && !r.selector.startsWith("@keyframes");
