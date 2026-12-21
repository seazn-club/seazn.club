// tools.css is a global stylesheet: Next keeps it loaded after a client navigation away from /tools. A print rule that is not tied to a
// tool page therefore hides the header, nav and footer (and resets html/body) on every other page the visitor prints next
// (PR #1428 review). Every print rule must reach tool pages only.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const CSS = readFileSync("src/components/marketing/tools/tools.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The bodies of every `@media print { ... }` block. */
function printBlocks(css: string): string[] {
  const blocks: string[] = [];
  for (const m of css.matchAll(/@media\s+print\s*\{/g)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    for (; i < css.length && depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    blocks.push(css.slice(start, i - 1));
  }
  return blocks;
}

/** A selector list split on its top-level commas: the ones inside `:has(a,b)` or `:is(a,b)` belong to one selector. */
function selectorsOf(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    depth += list[i] === "(" ? 1 : list[i] === ")" ? -1 : 0;
    if (list[i] === "," && depth === 0) {
      out.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(list.slice(from).trim());
  return out.filter(Boolean);
}

const rules = printBlocks(CSS).flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ head: m[1]!.trim(), body: m[2]! })));
const styleRules = rules.filter((r) => !r.head.startsWith("@"));
const pageRules = rules.filter((r) => r.head.startsWith("@"));

/** Scoped: the selector is rooted on a tool-page element (`html`/`body` that HOLDS one), or on a `.mkt-` class itself. */
const SCOPED = /^(?:(?:html|body):has\([^)]*\.mkt-(?:stage|cards)\b|\.mkt-)/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(tsx|ts|css)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .filter((p) => !p.includes("__tests__"));
}

describe("tools.css print rules reach tool pages only", () => {
  it("every print selector is scoped", () => {
    const selectors = styleRules.flatMap((r) => selectorsOf(r.head));
    expect(selectors.length, "no print selector was checked").toBeGreaterThan(5);
    expect(selectors.filter((s) => !SCOPED.test(s))).toEqual([]);
  });

  it("the page margin is a named page that only a tool page takes", () => {
    expect(pageRules.length, "no @page rule was checked").toBeGreaterThan(0);
    for (const { head } of pageRules) {
      // A bare `@page` takes no selector, so it would set the margins of every page printed afterwards.
      const name = /^@page\s+([a-z][\w-]*)$/.exec(head)?.[1];
      expect(name, head).toBeTruthy();
      const takers = styleRules.filter((r) => new RegExp(`(^|;)\\s*page\\s*:\\s*${name}\\b`).test(r.body));
      expect(takers.length, `nothing takes @page ${name}`).toBeGreaterThan(0);
    }
  });

  it("the classes the scope rests on are drawn by the tool pages and nowhere else", () => {
    const users = sources("src")
      .filter((p) => !p.endsWith("tools.css"))
      .filter((p) => /\bmkt-(?:stage|cards)\b/.test(readFileSync(p, "utf8")))
      .sort();
    expect(users).toEqual(["src/app/[lang]/(marketing)/tools/page.tsx", "src/components/marketing/tools/tool-shell.tsx"]);
  });
});
