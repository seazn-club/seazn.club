// The module specifiers a source file names: shared by the two source-scanning suites of the hall TV tree (the design import
// boundary, `designs/__tests__/import-boundary.test.ts`, and the scoring-QR isolation sweep, `scoring-qr-isolation.test.ts`).
// Copied in structure from the overlay's own boundary test (`components/overlay/designs/__tests__/import-boundary.test.ts`).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Specifier {
  file: string;
  from: string;
  /** The statement is erased at build (`import type …`, or a braced list of inline `type` names). */
  typeOnly: boolean;
}

/** Every module specifier a source file names, with whether the statement is erased (type-only). */
export function specifiersOf(file: string, src: string): Specifier[] {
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

/** Every non-test `.ts` / `.tsx` source under `dir` (a folder named `__tests__` is a test), as `[absolute path, text]`. */
export function sourcesUnder(dir: string): { path: string; src: string }[] {
  let entries: string[];
  try {
    entries = readdirSync(dir, { recursive: true }) as string[];
  } catch {
    return [];
  }
  return entries
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.split(/[\\/]/).includes("__tests__"))
    .map((f) => ({ path: join(dir, f), src: readFileSync(join(dir, f), "utf8") }));
}
