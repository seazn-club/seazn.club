// The design stylesheets a page actually gets, read off the ONE module that loads them (`core/design-sheets.ts`, imported by
// the overlay core). Shared by the suites that read the app's CSS as text — the sheets are no longer inlined into
// `app/globals.css`, so a reader of `globals.css` alone would miss every design rule.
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
