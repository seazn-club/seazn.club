// R50 (per-sport overlay T1 Step 8a, owner 2026-11-30): a design draws ONLY from the `OverlayFrame` the core hands it.
// Every non-test file under `designs/` is read and every `import … from` / `export … from` / bare `import "…"` specifier
// is checked against the refused set; a type-only import is erased at build and stays legal. The ESLint block for this
// folder (`apps/web/eslint.config.mjs`, "R50") is the first guard; this is the second, because `rtk` hides lint output
// (AGENTS.md) — a lint red nobody saw is no guard.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { designSheetPaths, sheetImports } from "./_design-sheets";

const DESIGNS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The refused set, the same as the ESLint block's: server modules, DB and Supabase clients, request-time Next APIs,
 *  and the overlay core and live layer (by alias or by any relative climb). */
const REFUSED: readonly [why: string, test: RegExp][] = [
  ["a server module", /^@\/server(\/|$)/],
  ["a server module (relative)", /(^|\/)server(\/|$)/],
  ["server-only", /^server-only$/],
  ["a DB or Supabase client", /^@\/lib\/(db|supabase-admin|supabase-browser|supabase-storage)$/],
  ["the postgres driver", /^postgres$/],
  ["a Supabase package", /^@supabase\//],
  ["a request-time Next API", /^next\/(headers|cache)$/],
  ["the overlay core or live layer", /^(@\/components\/overlay\/|(\.\.\/)+)(core|live)(\/|$)/],
];

const refusedBy = (specifier: string): string | null => REFUSED.find(([, re]) => re.test(specifier))?.[0] ?? null;

interface Specifier {
  file: string;
  from: string;
  typeOnly: boolean;
}

/** Every module specifier a source file names, with whether the statement is erased (type-only). */
function specifiersOf(file: string, src: string): Specifier[] {
  const out: Specifier[] = [];
  // `import x from "…"`, `import { a, type B } from "…"`, `import type { C } from "…"`, `export { d } from "…"`,
  // `export * from "…"` — across lines (the clause holds no quote or semicolon).
  const fromRe = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*["']([^"']+)["']/g;
  for (const m of src.matchAll(fromRe)) {
    const clause = m[3]!.trim();
    const braced = /^\{([\s\S]*)\}$/.exec(clause)?.[1];
    const names = braced?.split(",").map((n) => n.trim()).filter(Boolean) ?? [];
    const allInlineTypes = braced !== undefined && names.length > 0 && names.every((n) => n.startsWith("type "));
    out.push({ file, from: m[4]!, typeOnly: m[2] !== undefined || allInlineTypes });
  }
  // A bare side-effect import is never erased.
  for (const m of src.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g)) out.push({ file, from: m[1]!, typeOnly: false });
  // A dynamic import is a value import too.
  for (const m of src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push({ file, from: m[1]!, typeOnly: false });
  return out;
}

function designSources(): { file: string; src: string }[] {
  return (readdirSync(DESIGNS_DIR, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.split(/[\\/]/).includes("__tests__"))
    .map((f) => ({ file: f, src: readFileSync(join(DESIGNS_DIR, f), "utf8") }));
}

describe("R50 — designs import nothing the frame does not carry", () => {
  it("PREMISE: the matcher refuses each kind and passes the design's own neighbours", () => {
    const refused = [
      "@/server/overlay/load",
      "../../../../server/db",
      "server-only",
      "@/lib/db",
      "@/lib/supabase-browser",
      "postgres",
      "@supabase/supabase-js",
      "next/headers",
      "next/cache",
      "@/components/overlay/core/overlay-core",
      "../core/build-frame",
      "../../core/overlay-core",
      "../../live/overlay-health",
      "@/components/overlay/live",
    ];
    const allowed = [
      "react",
      "../types",
      "../../overlay-bug",
      "../../sponsor-slot-vars",
      "../../moment-timing",
      "@/lib/overlay-model",
      "@/lib/overlay-end-of-over",
      "@/components/public-site/live-score-data",
      "../../live-score-panel",
      "../../core-tokens",
    ];
    for (const s of refused) expect(refusedBy(s), s).not.toBeNull();
    for (const s of allowed) expect(refusedBy(s), s).toBeNull();
    // The parser sees each statement shape, and tells an erased import from a value one.
    const parsed = specifiersOf(
      "probe.ts",
      [
        `import type { A } from "@/server/a";`,
        `import { type B, type C } from "@/server/b";`,
        `import { type D, e } from "@/server/c";`,
        `import {\n  f,\n  g,\n} from "@/server/d";`,
        `export { h } from "../core/e";`,
        `import "server-only";`,
        `const x = await import("next/headers");`,
      ].join("\n"),
    );
    expect(parsed.map((p) => [p.from, p.typeOnly])).toEqual([
      ["@/server/a", true],
      ["@/server/b", true],
      ["@/server/c", false],
      ["@/server/d", false],
      ["../core/e", false],
      ["server-only", false],
      ["next/headers", false],
    ]);
  });

  it("every value import under designs/ is outside the refused set (files and specifiers counted, 0 ⇒ fail)", () => {
    const sources = designSources();
    let specifiers = 0;
    const breaches: string[] = [];
    for (const { file, src } of sources) {
      for (const s of specifiersOf(file, src)) {
        specifiers++;
        const why = refusedBy(s.from);
        if (why !== null && !s.typeOnly) breaches.push(`${s.file}: "${s.from}" is ${why}`);
      }
    }
    console.log(`designs/: ${sources.length} files, ${specifiers} specifiers checked`);
    expect(sources.length, "anti-vacuity: no design source read").toBeGreaterThan(0);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(0);
    expect(breaches).toEqual([]);
  });
});

// Per-sport overlay T6b Step 5 (the switch) and its fix round: a design's stylesheet reaches every page that draws a design
// through ONE module, `core/design-sheets.ts`, which the overlay core imports for its side effect — so the sheet rides the
// routes that mount an overlay stage (the overlay page, the template previews, the staff gallery) and not every route's
// global CSS. It is never imported by a design module: the designs table is imported by Node loaders that cannot parse CSS
// (every Playwright spec that reads a design's declarations, `overlay-gallery.spec.ts` first), so a stylesheet imported by a
// design module stops those specs from loading at all. Read off the folder, so a design added with its own sheet reds here
// until the sheet is wired.
describe("every design stylesheet is loaded by the overlay core through core/design-sheets.ts", () => {
  const CORE = join(DESIGNS_DIR, "../core");

  it("PREMISE: the reader sees a bare stylesheet import line and only that", () => {
    expect(sheetImports(`import "../x/y.css";\nimport { a } from "./z";\nimport "./side-effect";\n// import "../c/d.css";\nimport type { T } from "./t.css";`)).toEqual([
      "../x/y.css",
    ]);
  });

  it("each .css file under designs/ is imported by design-sheets.ts, resolving to that file (counted, 0 ⇒ fail)", () => {
    const sheets = (readdirSync(DESIGNS_DIR, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".css") && !f.split(/[\\/]/).includes("__tests__"))
      .map((f) => join(DESIGNS_DIR, f));
    const imported = new Set(designSheetPaths());
    const missing = sheets.filter((s) => !imported.has(s));
    console.log(`design stylesheets: ${sheets.length}, imported by core/design-sheets.ts: ${sheets.length - missing.length}`);
    expect(sheets.length, "anti-vacuity: the cricket design has a sheet").toBeGreaterThan(0);
    expect(missing).toEqual([]);
    // Every line of the module names a sheet that exists (a typo would otherwise load nothing and read as wired).
    for (const p of imported) expect(readFileSync(p, "utf8").length, p).toBeGreaterThan(0);
  });

  it("the overlay core is what loads design-sheets.ts: the seam has a real consumer, not only a producer", () => {
    const core = readFileSync(join(CORE, "overlay-core.tsx"), "utf8");
    expect(core, "overlay-core.tsx imports ./design-sheets for its side effect").toMatch(/^import\s+["']\.\/design-sheets["']\s*;/m);
  });
});
