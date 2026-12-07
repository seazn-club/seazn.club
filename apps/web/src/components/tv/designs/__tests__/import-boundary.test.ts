// Hall TV court screens, Task 4 (spec §3 "Overlay import boundary"; global constraint): a TV design draws ONLY from the
// `TvFrame` the core hands it, exactly as an overlay design draws only from its `OverlayFrame` (R50). Every non-test file
// under `components/tv/designs/` is read and every `import … from` / `export … from` / bare `import "…"` specifier is checked
// against the refused set; a type-only import is erased at build and stays legal. The ESLint block for this folder
// (`apps/web/eslint.config.mjs`, "hall TV designs") is the first guard; this is the second, because `rtk` hides lint output
// (AGENTS.md) and a lint red nobody saw is no guard.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sourcesUnder, specifiersOf } from "../../__tests__/_specifiers";
import { designSheetPaths, sheetImports } from "./_design-sheets";

const DESIGNS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The refused set, the same as the ESLint block's: server modules, DB and Supabase clients, request-time Next APIs, and the
 *  TV core and its live layer (by alias or by any relative climb). */
const REFUSED: readonly [why: string, test: RegExp][] = [
  ["a server module", /^@\/server(\/|$)/],
  ["a server module (relative)", /(^|\/)server(\/|$)/],
  ["server-only", /^server-only$/],
  ["a DB or Supabase client", /^@\/lib\/(db|supabase-admin|supabase-browser|supabase-storage)$/],
  ["the postgres driver", /^postgres$/],
  ["a Supabase package", /^@supabase\//],
  ["a request-time Next API", /^next\/(headers|cache)$/],
  ["the TV core", /^(@\/components\/tv\/|(\.\.\/)+)core(\/|$)/],
  ["the overlay core or live layer", /^@\/components\/overlay\/(core|live)(\/|$)/],
];

const refusedBy = (specifier: string): string | null => REFUSED.find(([, re]) => re.test(specifier))?.[0] ?? null;

describe("hall TV designs import nothing the frame does not carry", () => {
  it("PREMISE: the matcher refuses each kind and passes the design's own neighbours", () => {
    const refused = [
      "@/server/tv/court-view",
      "../../../../server/tv/court-view",
      "server-only",
      "@/lib/db",
      "@/lib/supabase-browser",
      "postgres",
      "@supabase/supabase-js",
      "next/headers",
      "next/cache",
      "@/components/tv/core/tv-stage",
      "../core/build-tv-frame",
      "../../core/tv-stage",
      "@/components/overlay/core/overlay-core",
      "@/components/overlay/live/use-overlay-live",
    ];
    const allowed = [
      "react",
      "../types",
      "../shared/side-tones",
      "./court-glyph",
      "@/lib/seazn-qr",
      "@/lib/score/levels",
      "@/components/v2/scorepad/v3/sport-theme",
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

  it("every value import under designs/ is outside the refused set (files and specifiers counted, 0 means fail)", () => {
    const sources = sourcesUnder(DESIGNS_DIR);
    let specifiers = 0;
    const breaches: string[] = [];
    for (const { path, src } of sources) {
      for (const s of specifiersOf(path.slice(DESIGNS_DIR.length + 1), src)) {
        specifiers++;
        const why = refusedBy(s.from);
        if (why !== null && !s.typeOnly) breaches.push(`${s.file}: "${s.from}" is ${why}`);
      }
    }
    console.log(`tv designs/: ${sources.length} files, ${specifiers} specifiers checked`);
    expect(sources.length, "anti-vacuity: no design source read").toBeGreaterThan(0);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(0);
    expect(breaches).toEqual([]);
  });

  // A design is hookless (the contract test calls every component as a plain function and React throws on a hook outside a render).
  // That proves the TOP components hold none; this scan is the second witness over every source under designs/: no identifier of the
  // `use[A-Z]…` shape, and no bare `use(` (React 19's `use(promise)` / `use(context)` suspends or reads a context, which a design
  // must not), is named in code (comments and strings stripped first), so a hook moved into a helper is caught too.
  it("no source under designs/ names a hook (use + capital, or a bare use()): hookless by scan as well as by call (counted)", () => {
    const HOOK = /\buse[A-Z]\w*|\buse\(/;
    const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1").replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
    // PREMISE: the scanner sees a hook and ignores a comment, a string and a plain word.
    expect(HOOK.test(strip("const [a] = useState(0);"))).toBe(true);
    expect(HOOK.test(strip("import { useRef } from 'react';")), "an imported hook is code").toBe(true);
    expect(HOOK.test(strip("const data = use(promise);")), "React 19's bare use() is code").toBe(true);
    expect(HOOK.test(strip("const v = use(ThemeContext);")), "use(context) too").toBe(true);
    expect(HOOK.test(strip("// useState lives in the core\n/* useRef */ const s = 'useEffect'; const user = 1;")), "comment, string, plain word").toBe(false);
    expect(HOOK.test(strip("const a = reuse(x); const b = user(y); // use(z)\nconst c = 'use(w)';")), "reuse(), user(), a commented or quoted use()").toBe(false);
    const sources = sourcesUnder(DESIGNS_DIR);
    const hits: string[] = [];
    for (const { path, src } of sources) {
      const m = HOOK.exec(strip(src));
      if (m !== null) hits.push(`${path.slice(DESIGNS_DIR.length + 1)}: ${m[0]}`);
    }
    expect(sources.length, "anti-vacuity: no design source read").toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });

  // The frame's type is the one TYPE-ONLY door to the read model: `types.ts` names `CourtMatch` / `CourtState` from the server
  // module (erased at build, so no server code reaches a bundle). No design COMPONENT reaches for it; a design takes the type
  // from `../types`. Counted, so a sweep that matched no component fails.
  it("only types.ts names the read model, and only as a type; the components import their types from ../types", () => {
    const sources = sourcesUnder(DESIGNS_DIR);
    const naming = sources.flatMap(({ path, src }) =>
      specifiersOf(path.slice(DESIGNS_DIR.length + 1), src).filter((s) => /(^|\/)server\/tv(\/|$)/.test(s.from)),
    );
    expect(naming.length, "anti-vacuity: types.ts names the read model").toBeGreaterThan(0);
    for (const s of naming) {
      expect(s.file, `${s.file} names the read model`).toBe("types.ts");
      expect(s.typeOnly, `${s.file}: "${s.from}" is a type-only import`).toBe(true);
    }
  });
});

// A design's stylesheet reaches the page through ONE module, `core/design-sheets.ts`, which the stage imports for its side
// effect (the overlay's way, `core/design-sheets.ts`): never from a design module, because the design table is read by Node
// loaders that cannot parse CSS. Read off the folder, so a design added with its own sheet reds here until the sheet is wired.
describe("every TV design stylesheet is loaded by the stage core through core/design-sheets.ts", () => {
  const CORE = join(DESIGNS_DIR, "../core");

  it("PREMISE: the reader sees a bare stylesheet import line and only that", () => {
    expect(sheetImports(`import "../x/y.css";\nimport { a } from "./z";\nimport "./side-effect";\n// import "../c/d.css";\nimport type { T } from "./t.css";`)).toEqual([
      "../x/y.css",
    ]);
  });

  it("each .css file under designs/ is imported by design-sheets.ts, resolving to that file (counted, 0 means fail)", () => {
    const sheets = (readdirSync(DESIGNS_DIR, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".css") && !f.split(/[\\/]/).includes("__tests__"))
      .map((f) => join(DESIGNS_DIR, f));
    const imported = new Set(designSheetPaths());
    const missing = sheets.filter((s) => !imported.has(s));
    console.log(`tv design stylesheets: ${sheets.length}, imported by core/design-sheets.ts: ${sheets.length - missing.length}`);
    expect(sheets.length, "anti-vacuity: the generic design has a sheet").toBeGreaterThan(0);
    expect(missing).toEqual([]);
    // Every line of the module names a sheet that exists (a typo would otherwise load nothing and read as wired).
    for (const p of imported) expect(readFileSync(p, "utf8").length, p).toBeGreaterThan(0);
  });

  it("no design module imports a stylesheet itself", () => {
    const sources = sourcesUnder(DESIGNS_DIR);
    const css = sources.flatMap(({ path, src }) => specifiersOf(path, src).filter((s) => s.from.endsWith(".css")));
    expect(sources.length).toBeGreaterThan(0);
    expect(css.map((s) => s.file)).toEqual([]);
  });

  it("the stage core is what loads design-sheets.ts: the seam has a real consumer, not only a producer", () => {
    const stage = readFileSync(join(CORE, "tv-stage.tsx"), "utf8");
    expect(stage, "tv-stage.tsx imports ./design-sheets for its side effect").toMatch(/^import\s+["']\.\/design-sheets["']\s*;/m);
  });
});
