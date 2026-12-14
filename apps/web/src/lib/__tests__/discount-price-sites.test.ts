// The guard for the discount switch's anti-goal: "a shown price that differs from the charged price" (spec 2026-12-13, Tasks 3 and 4).
//
// Every file that renders a buyer-facing price reads it from one of six helpers (`passPrice`, `proPrice`, `streamPackAmountMinor`,
// `streamPackPerMatchMinor`, `creditPackOptions`, `lowestPassRung`). While a sale is on, the checkout charges the discounted amount, so a
// surface that prints a helper's LIST amount beside a charge of less is the defect.
//
// The judge works per CALL SITE, over the TypeScript syntax tree (so a comment is never a use, an aliased import is still a call, and a
// namespace import is caught). A call is classified one of three ways, and a call that is none of them fails the build:
//   1. `sale` by symbol: a symbol bound from the shown-price machinery (`lib/discount-price`, `components/discount-price`,
//      `lib/discount-pro-copy`, `lib/discount-inline-price`) is used in the SAME UNIT as the call. The unit is the call's JSX element (when it sits in an attribute), its
//      JSX child expression, its object property, or else its statement: the smallest piece that decides what is printed;
//   2. `// price-site: sale <reason>`: the site shows the sale through another path (the file must use the machinery somewhere);
//   3. `// price-site: list <reason>`: the site prints the list price on purpose, and the reason says why. The marker is a comment on the
//      call's line, or in the comment block directly above the call's line or above its unit. There are NO known gaps left (Task 3c closed
//      the last: the Event Pass entries): a marker or allow-list reason that says "KNOWN GAP" is itself refused.
// Files that only DEFINE a helper, hold data, or quote prices as documentation are on the file-level allow-list with a reason.
//
// Claims, in the shape of privileged-epilogue-boundary.test.ts:
//  1. every call site outside __tests__ is classified, or sits in an allow-listed file;
//  2. nothing is stale: an allow-listed file still calls a helper and uses no sale symbol, every marker is consumed by a site, and a `sale`
//     marker sits in a file that uses the machinery at all;
//  3. anti-vacuity: the scan counts the files and the sites it judged, per class, and fails at zero or under a floor; every helper but one
//     named exemption was seen at least once;
//  4. the judge refuses what it should, run over doctored trees: an unmarked list-price site, an aliased import, a namespace call, a symbol
//     that lives only in a comment or in another statement, a stale marker and a lying `sale` marker.
// Pure (no DB); runs in every CI job. A new price surface is a money decision: classify it here, in the same review.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// `import ts from "typescript"` makes Vite inline-transform the ~9 MB typescript.js (see __tests__/app-module-exports.test.ts).
const ts: typeof import("typescript") = createRequire(import.meta.url)("typescript");

const SRC = resolve(import.meta.dirname, "../.."); // apps/web/src

const HELPERS = ["passPrice", "proPrice", "streamPackAmountMinor", "streamPackPerMatchMinor", "creditPackOptions", "lowestPassRung"] as const;
const HELPER_SET = new Set<string>(HELPERS);

/**
 * Helpers with NO production call site today (only the definition and tests). Named, not silently skipped: the anti-vacuity claim demands
 * every other helper has a site, and demands THESE have none, so the day a surface starts calling one the exemption must go and the new
 * surface is judged like any other.
 */
const NO_PROD_CALLER_TODAY: readonly (typeof HELPERS)[number][] = ["streamPackPerMatchMinor"];

/** The module specifiers whose symbols make a site a "shows the sale" site. */
const SALE_MODULES = new Set([
  "@/lib/discount-price",
  "@/components/discount-price",
  "@/lib/discount-pro-copy",
  // The plain-text form ("$14.99 (50% off)") for a label or a sentence slot that cannot hold the component (Task 3c).
  "@/lib/discount-inline-price",
]);

/** Files allowed to call a helper without a per-site classification, each with why. */
const ALLOWED: Record<string, string> = {
  "lib/currency.ts": "defines the price helpers (the creditPackOptions calls inside are its own); it renders nothing",
  "lib/pass-ladder.ts": "builds the Event Pass ladder's option list (data: amounts and names), not markup a buyer reads",
  "lib/stream-credit-packs.ts": "the Seazn pack catalogue (data): a pack's amount and per-match price as numbers, not markup",
  "server/help-switches.ts": "help-article tokens: the help tree quotes list prices as documentation, never as a buy button",
};

const MARKER = /price-site:\s*(sale|list)\s+(\S.*)/;
const MARKER_SPLIT = /price-site:/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "node_modules" || name === ".next" || name === "__tests__") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

type Kind = "sale-symbol" | "sale-marker" | "list-marker" | "unclassified";

interface Site {
  file: string;
  helper: string;
  line: number; // 1-based, the call's line
  unitStart: number; // 1-based, the unit's first line
  kind: Kind;
  markerLine?: number;
  reason?: string;
}

interface FileFacts {
  sites: Site[];
  /** Does the file use a symbol bound from the shown-price machinery anywhere (outside its import)? */
  usesMachinery: boolean;
  markers: { line: number; kind: "sale" | "list"; reason: string }[];
  /** Marker-looking comments that do not parse (`price-site:` with no kind or no reason). */
  malformedMarkers: number[];
}

function importedNames(sf: import("typescript").SourceFile) {
  const saleLocals = new Set<string>(); // identifiers bound from a sale module (incl. aliases)
  const saleNamespaces = new Set<string>(); // `import * as x from <sale module>`
  const helperLocals = new Map<string, string>(); // local name -> helper (incl. aliases)
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    const bindings = stmt.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (SALE_MODULES.has(spec)) saleNamespaces.add(bindings.name.text);
      continue;
    }
    for (const el of bindings.elements) {
      const imported = (el.propertyName ?? el.name).text;
      const local = el.name.text;
      if (SALE_MODULES.has(spec)) saleLocals.add(local);
      if (HELPER_SET.has(imported)) helperLocals.set(local, imported);
    }
  }
  return { saleLocals, saleNamespaces, helperLocals };
}

/**
 * The unit a call belongs to: the smallest piece of the file that decides what is printed for it.
 *
 * First rule: a helper's amount that flows INTO a sale symbol's call is shown by it, wherever in the argument it sits (`shownPrice(x, p)`,
 * `inlineSalePrice({ fullMinor: lowestPassRung(c).amountMinor, ... })`, and the same through a `.map` callback). The climb stops at the
 * statement, so a sale call elsewhere in the file or the statement does not cover a call that is not one of its arguments.
 */
function unitOf(node: import("typescript").Node, isSale: (n: import("typescript").Node) => boolean): import("typescript").Node {
  let child: import("typescript").Node = node;
  for (let n: import("typescript").Node | undefined = node.parent; n && !ts.isStatement(n); child = n, n = n.parent) {
    if (ts.isCallExpression(n) && n.arguments.includes(child as import("typescript").Expression) && isSale(n.expression)) return n;
  }
  for (let n: import("typescript").Node | undefined = node.parent; n; n = n.parent) {
    if (ts.isJsxAttribute(n)) {
      // The attribute's element: `<DiscountedPrice fullMinor={proPrice()} />`, or the opening tag of an element that has children.
      return n.parent.parent;
    }
    // A `{...}` that is an attribute's value belongs to the attribute (handled above, one step up); a child `{...}` is its own unit.
    if (ts.isJsxExpression(n) && !ts.isJsxAttribute(n.parent)) return n;
    if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) return n;
    if (ts.isStatement(n) && !ts.isBlock(n)) return n;
  }
  return node;
}

function factsOf(file: string, text: string): FileFacts {
  const facts: FileFacts = { sites: [], usesMachinery: false, markers: [], malformedMarkers: [] };
  const lines = text.split("\n");
  lines.forEach((l, i) => {
    if (!MARKER_SPLIT.test(l)) return;
    const m = MARKER.exec(l);
    if (m) facts.markers.push({ line: i + 1, kind: m[1] as "sale" | "list", reason: m[2]!.replace(/\*\/\s*\}?\s*$/, "").trim() });
    else facts.malformedMarkers.push(i + 1);
  });
  // Cheap prefilter: a file naming none of the helpers has no sites (an aliased import still names the helper in its import line).
  if (!HELPERS.some((h) => text.includes(h))) return facts;

  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const { saleLocals, saleNamespaces, helperLocals } = importedNames(sf);
  const inImport = (n: import("typescript").Node): boolean => {
    for (let p: import("typescript").Node | undefined = n.parent; p; p = p.parent) if (ts.isImportDeclaration(p)) return true;
    return false;
  };
  const isSaleSymbol = (n: import("typescript").Node): boolean => {
    if (ts.isIdentifier(n)) return saleLocals.has(n.text) && !inImport(n);
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) return saleNamespaces.has(n.expression.text);
    return false;
  };
  const containsSale = (root: import("typescript").Node): boolean => {
    let found = false;
    const visit = (n: import("typescript").Node) => {
      if (found) return;
      if (isSaleSymbol(n)) {
        found = true;
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return found;
  };
  facts.usesMachinery = containsSale(sf);

  // `const pp = proPrice;` re-bindings, to a fixpoint (one level is the realistic case; the loop makes it complete).
  for (let changed = true; changed; ) {
    changed = false;
    const visit = (n: import("typescript").Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isIdentifier(n.initializer)) {
        const target = helperLocals.get(n.initializer.text) ?? (HELPER_SET.has(n.initializer.text) ? n.initializer.text : undefined);
        if (target && !helperLocals.has(n.name.text)) {
          helperLocals.set(n.name.text, target);
          changed = true;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  const helperOfCall = (call: import("typescript").CallExpression): string | null => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return helperLocals.get(callee.text) ?? (HELPER_SET.has(callee.text) ? callee.text : null);
    // `ns.proPrice(` for a namespace import, or `module.proPrice(` on any value: both are the helper.
    if (ts.isPropertyAccessExpression(callee) && HELPER_SET.has(callee.name.text)) return callee.name.text;
    return null;
  };

  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const isCommentLine = (l: string) => {
    const t = l.trim();
    return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("{/*") || t.endsWith("*/") || t.endsWith("*/}");
  };
  /** The marker on line `at`, or in the comment block directly above it. */
  const markerFor = (at: number) => {
    const same = facts.markers.find((m) => m.line === at);
    if (same) return same;
    for (let i = at - 1; i >= 1 && isCommentLine(lines[i - 1]!); i--) {
      const m = facts.markers.find((mm) => mm.line === i);
      if (m) return m;
    }
    return undefined;
  };

  const visitCalls = (n: import("typescript").Node) => {
    if (ts.isCallExpression(n)) {
      const helper = helperOfCall(n);
      if (helper) {
        const unit = unitOf(n, isSaleSymbol);
        const line = lineOf(n.getStart(sf));
        const unitStart = lineOf(unit.getStart(sf));
        const site: Site = { file, helper, line, unitStart, kind: "unclassified" };
        const marker = markerFor(line) ?? markerFor(unitStart);
        if (marker) {
          site.markerLine = marker.line;
          site.reason = marker.reason;
        }
        if (containsSale(unit)) site.kind = "sale-symbol";
        else if (marker) site.kind = marker.kind === "sale" ? "sale-marker" : "list-marker";
        facts.sites.push(site);
      }
    }
    ts.forEachChild(n, visitCalls);
  };
  visitCalls(sf);
  return facts;
}

interface Verdict {
  scannedFiles: number;
  scannedSites: number;
  byKind: Record<Kind, number>;
  helpersSeen: Set<string>;
  unclassified: string[];
  staleAllow: string[];
  staleMarkers: string[];
  badMarkers: string[];
}

/** The judge: a map of path -> text in, the verdict out. Pure, so the last claim can run it over a doctored tree. */
function judge(files: Record<string, string>, allowed: Record<string, string>): Verdict {
  const v: Verdict = {
    scannedFiles: 0,
    scannedSites: 0,
    byKind: { "sale-symbol": 0, "sale-marker": 0, "list-marker": 0, unclassified: 0 },
    helpersSeen: new Set(),
    unclassified: [],
    staleAllow: [],
    staleMarkers: [],
    badMarkers: [],
  };
  for (const [file, text] of Object.entries(files)) {
    const f = factsOf(file, text);
    const isAllowed = file in allowed;
    if (f.sites.length > 0) {
      v.scannedFiles += 1;
      v.scannedSites += f.sites.length;
    }
    for (const s of f.sites) v.helpersSeen.add(s.helper);
    for (const line of f.malformedMarkers) v.badMarkers.push(`${file}:${line}: a price-site marker needs 'sale' or 'list' and a reason`);
    if (isAllowed) {
      if (f.sites.length === 0) v.staleAllow.push(`${file}: allow-listed but calls no price helper`);
      else if (f.usesMachinery) v.staleAllow.push(`${file}: allow-listed but now uses the shown-price machinery`);
      continue;
    }
    const consumed = new Set<number>();
    for (const s of f.sites) {
      v.byKind[s.kind] += 1;
      if (s.markerLine !== undefined) consumed.add(s.markerLine);
      if (s.kind === "unclassified") v.unclassified.push(`${file}:${s.line} (${s.helper})`);
      if (s.kind === "sale-marker" && !f.usesMachinery) v.badMarkers.push(`${file}:${s.markerLine}: a 'sale' marker in a file that never uses the shown-price machinery`);
      if (s.kind === "list-marker" && (s.reason ?? "").length < 20) v.badMarkers.push(`${file}:${s.markerLine}: a 'list' marker needs a real reason`);
      if (s.kind === "sale-marker" && (s.reason ?? "").length < 20) v.badMarkers.push(`${file}:${s.markerLine}: a 'sale' marker needs a real reason`);
      if ((s.reason ?? "").includes("KNOWN GAP")) v.badMarkers.push(`${file}:${s.markerLine}: a KNOWN GAP marker: every gap is closed, so the site must show the sale or say why it is list`);
    }
    for (const m of f.markers) if (!consumed.has(m.line)) v.staleMarkers.push(`${file}:${m.line}: marker beside no price call`);
  }
  for (const file of Object.keys(allowed)) {
    if (!(file in files)) v.staleAllow.push(`${file}: allow-listed but the file is gone`);
  }
  return v;
}

const TREE: Record<string, string> = Object.fromEntries(walk(SRC).map((p) => [relative(SRC, p), readFileSync(p, "utf8")]));

describe("every buyer-facing price call shows the sale or says, at the call, why it does not", () => {
  const verdict = judge(TREE, ALLOWED);

  it("anti-vacuity: the scan judged real files and real sites, in every class, and saw every helper", () => {
    expect(Object.keys(TREE).length, "files walked").toBeGreaterThan(500);
    expect(verdict.scannedFiles, "files with a price call site").toBeGreaterThanOrEqual(10);
    expect(verdict.scannedSites, "price call sites").toBeGreaterThanOrEqual(20);
    expect(verdict.byKind["sale-symbol"], "sites that show the sale by symbol").toBeGreaterThanOrEqual(8);
    expect(verdict.byKind["list-marker"], "sites marked as list on purpose").toBeGreaterThanOrEqual(3);
    const expectedSeen = HELPERS.filter((h) => !NO_PROD_CALLER_TODAY.includes(h)).sort();
    expect([...verdict.helpersSeen].sort(), "each helper has at least one site, bar the named exemption (a renamed helper empties its own sweep)").toEqual(expectedSeen);
    expect(expectedSeen.length, "five helpers are swept").toBe(5);
    for (const h of NO_PROD_CALLER_TODAY) expect(verdict.helpersSeen.has(h), `${h} gained a caller: drop it from NO_PROD_CALLER_TODAY`).toBe(false);
  });

  it("every call site is classified: it shows the sale, carries a price-site marker, or sits in an allow-listed file", () => {
    expect(verdict.unclassified).toEqual([]);
  });

  it("nothing is stale: allow-list entries, markers and marker kinds all still describe the code", () => {
    expect(verdict.staleAllow).toEqual([]);
    expect(verdict.staleMarkers).toEqual([]);
    expect(verdict.badMarkers).toEqual([]);
    for (const [file, reason] of Object.entries(ALLOWED)) expect(reason.length, `${file}: reason`).toBeGreaterThan(30);
  });

  it("no known gap is left: the Event Pass surfaces show the sale (Task 3c), so no marker or allow-list entry cites a gap", () => {
    let sites = 0;
    for (const [file, text] of Object.entries(TREE)) {
      for (const s of factsOf(file, text).sites) {
        sites++;
        expect(s.reason ?? "", `${file}:${s.line}`).not.toMatch(/KNOWN GAP/i);
      }
    }
    expect(sites, "anti-vacuity: the sweep read real sites").toBeGreaterThanOrEqual(20);
    expect(Object.keys(ALLOWED), "the allow-list is files that define or document a price, nothing more").toEqual([
      "lib/currency.ts",
      "lib/pass-ladder.ts",
      "lib/stream-credit-packs.ts",
      "server/help-switches.ts",
    ]);
    for (const [file, reason] of Object.entries(ALLOWED)) expect(reason, file).not.toMatch(/KNOWN GAP/i);
  });

  it("the Event Pass surfaces each show the sale by symbol (the five entries Task 3c closed: gate, org page, competition and settings pages, billing page)", () => {
    for (const must of [
      "components/upgrade-gate.tsx",
      "app/o/[orgSlug]/page.tsx",
      "app/o/[orgSlug]/c/[compSlug]/page.tsx",
      "app/o/[orgSlug]/c/[compSlug]/settings/page.tsx",
      "app/o/[orgSlug]/settings/billing/page.tsx",
    ]) {
      const f = factsOf(must, TREE[must]!);
      const passSites = f.sites.filter((s) => s.helper === "lowestPassRung" || s.helper === "passPrice");
      expect(passSites.length, `${must}: it calls a pass helper`).toBeGreaterThan(0);
      for (const s of passSites) expect(s.kind, `${must}:${s.line} (${s.helper})`).toBe("sale-symbol");
    }
  });

  it("the Pro surfaces this programme touches each carry a call site that shows the sale by symbol (the scan reaches them)", () => {
    for (const must of [
      "app/[lang]/(marketing)/pricing/page.tsx",
      "app/o/[orgSlug]/settings/billing/page.tsx",
      "app/o/[orgSlug]/c/[compSlug]/upgrade/page.tsx",
      "components/marketing/ticket-stubs.tsx",
    ]) {
      const f = factsOf(must, TREE[must]!);
      expect(f.sites.filter((s) => s.kind === "sale-symbol").length, must).toBeGreaterThan(0);
    }
  });

});

describe("the judge refuses what it should", () => {
  const one = (text: string, file = "components/x.tsx") => judge({ [file]: text }, {});

  it("a tree with one more list-price caller than the markers cover is refused, by name", () => {
    const doctored = { ...TREE, "components/new-buy-card.tsx": 'export const Card = () => <p>{formatMinor(proPrice("monthly", c), c)}</p>;' };
    expect(judge(doctored, ALLOWED).unclassified).toEqual(["components/new-buy-card.tsx:1 (proPrice)"]);
  });

  it("a list-price call added to a file that otherwise shows the sale is refused: the verdict is per site, not per file", () => {
    const file = "app/o/[orgSlug]/settings/billing/page.tsx";
    const doctored = { ...TREE, [file]: `${TREE[file]!}\nconst stray = formatMinor(proPrice("monthly", currency), currency);\n` };
    const verdict = judge(doctored, ALLOWED);
    expect(verdict.unclassified).toHaveLength(1);
    expect(verdict.unclassified[0]).toContain(file);
  });

  it("an import nothing calls does not count, and a symbol that lives only in a comment does not either", () => {
    const text = [
      'import { shownPrice } from "@/lib/discount-price";',
      "// shownPrice(proPrice(...)) is how a sale would be shown",
      'export const x = () => proPrice("monthly", c);',
    ].join("\n");
    expect(one(text).unclassified).toEqual(["components/x.tsx:3 (proPrice)"]);
  });

  it("a symbol in ANOTHER statement of the same file does not cover the call", () => {
    const text = [
      'import { shownPrice } from "@/lib/discount-price";',
      "const a = shownPrice(1, 50);",
      'const b = proPrice("monthly", c);',
    ].join("\n");
    expect(one(text).unclassified).toEqual(["components/x.tsx:3 (proPrice)"]);
  });

  it("an aliased helper import is still a call, an aliased sale import still shows the sale", () => {
    const aliased = ['import { proPrice as pp } from "@/lib/currency";', 'export const x = pp("monthly", c);'].join("\n");
    expect(one(aliased).unclassified).toEqual(["components/x.tsx:2 (proPrice)"]);
    const rebound = ['import { proPrice } from "@/lib/currency";', "const pp = proPrice;", 'export const x = pp("monthly", c);'].join("\n");
    expect(one(rebound).unclassified).toEqual(["components/x.tsx:3 (proPrice)"]);
    const ns = ['import * as cur from "@/lib/currency";', 'export const x = cur.proPrice("monthly", c);'].join("\n");
    expect(one(ns).unclassified).toEqual(["components/x.tsx:2 (proPrice)"]);
    const aliasedSale = [
      'import { shownPrice as sp } from "@/lib/discount-price";',
      'export const x = sp(proPrice("monthly", c), 50);',
    ].join("\n");
    expect(one(aliasedSale).unclassified).toEqual([]);
  });

  it("a JSX attribute is judged with its own element: a sale component beside it covers it, a plain one does not", () => {
    const sale = [
      'import { DiscountedPrice } from "@/components/discount-price";',
      'export const x = () => <DiscountedPrice fullMinor={proPrice("monthly", c)} percent={5} />;',
    ].join("\n");
    expect(one(sale).unclassified).toEqual([]);
    const sibling = [
      'import { DiscountedPrice } from "@/components/discount-price";',
      "export const x = () => (",
      "  <div>",
      "    <DiscountedPrice fullMinor={1} percent={5} />",
      '    <Plain price={proPrice("monthly", c)} />',
      "  </div>",
      ");",
    ].join("\n");
    expect(one(sibling).unclassified).toEqual(["components/x.tsx:5 (proPrice)"]);
  });

  it("a marker classifies a site (same line, the comment block above it, or above its statement); a stale or lying one is reported", () => {
    const same = 'export const x = proPrice("monthly", c); // price-site: list the card prints the list price on purpose';
    expect(one(same).unclassified).toEqual([]);
    const above = ["// price-site: list a documented list price, shown to nobody who can buy", 'export const x = proPrice("monthly", c);'].join("\n");
    expect(one(above).unclassified).toEqual([]);
    const stmt = [
      "// price-site: list a documented list price, shown to nobody who can buy",
      "export const x = formatMinor(",
      '  proPrice("monthly", c),',
      ");",
    ].join("\n");
    expect(one(stmt).unclassified).toEqual([]);
    expect(one("// price-site: list nothing below this comment calls a helper at all\nexport const y = 1;").staleMarkers).toHaveLength(1);
    expect(one(["// price-site: sale claims the sale is shown elsewhere, but it is not", 'export const x = proPrice("monthly", c);'].join("\n")).badMarkers).toHaveLength(1);
    expect(one(["// price-site: list short", 'export const x = proPrice("monthly", c);'].join("\n")).badMarkers).toHaveLength(1);
    expect(one("// price-site: oops\nexport const y = proPrice(1);").badMarkers).toHaveLength(1);
  });

  it("a helper's amount passed INTO a sale call is covered through nested properties and callbacks; a sibling property of the same object is not", () => {
    const gateShape = [
      'import { inlineSalePrice } from "@/lib/discount-inline-price";',
      "export const passFrom = () =>",
      "  inlineSalePrice({",
      "    fullMinor: rungs.length > 0",
      "      ? lowest(rungs.map((key) => ({ key, amountMinor: passPrice(c, key) }))).amountMinor",
      "      : lowestPassRung(c).amountMinor,",
      "    percent: p, currency: c, dict,",
      "  });",
    ].join("\n");
    const gate = one(gateShape);
    expect(gate.unclassified).toEqual([]);
    expect(gate.byKind["sale-symbol"], "both calls are judged, and both by symbol").toBe(2);
    const sibling = [
      'import { inlineSalePrice } from "@/lib/discount-inline-price";',
      "export const row = {",
      "  a: inlineSalePrice({ fullMinor: 1, percent: 5, currency: c, dict }),",
      '  b: proPrice("monthly", c),',
      "};",
    ].join("\n");
    expect(one(sibling).unclassified).toEqual(["components/x.tsx:4 (proPrice)"]);
    // a call that is only the callee's SIBLING argument-less neighbour (the sale call is the helper's RESULT consumer, not its parent) stays out
    const consumer = [
      'import { inlineSalePrice } from "@/lib/discount-inline-price";',
      "export function f() {",
      '  const full = proPrice("monthly", c);',
      "  return inlineSalePrice({ fullMinor: full, percent: 5, currency: c, dict });",
      "}",
    ].join("\n");
    expect(one(consumer).unclassified, "a helper's result stored first, in its own statement, is not covered (the unit is the statement)").toEqual(["components/x.tsx:3 (proPrice)"]);
  });

  it("the inline price helper shows the sale for a pass call in the same unit; the old allow-listed pages, un-allowed, are refused when they call at list", () => {
    const inline = [
      'import { inlineSalePrice } from "@/lib/discount-inline-price";',
      "export const x = inlineSalePrice({ fullMinor: lowestPassRung(c).amountMinor, percent: p, currency: c, dict });",
    ].join("\n");
    expect(one(inline).unclassified).toEqual([]);
    const listed = 'export const x = formatMinor(lowestPassRung(c).amountMinor, c);';
    expect(one(listed).unclassified).toEqual(["components/x.tsx:1 (lowestPassRung)"]);
    // the symbol in ANOTHER statement does not cover it (the page that imports the helper but prints the list price elsewhere)
    const elsewhere = [
      'import { inlineSalePrice } from "@/lib/discount-inline-price";',
      "const a = inlineSalePrice({ fullMinor: 1, percent: 5, currency: c, dict });",
      "const b = formatMinor(lowestPassRung(c).amountMinor, c);",
    ].join("\n");
    expect(one(elsewhere).unclassified).toEqual(["components/x.tsx:3 (lowestPassRung)"]);
  });

  it("a 'sale' marker needs a real reason as a 'list' one does, and a KNOWN GAP marker is refused outright", () => {
    const machinery = 'import { shownPrice } from "@/lib/discount-price";\nconst s = shownPrice(1, 5);';
    const shortSale = [machinery, "// price-site: sale short", 'export const x = proPrice("monthly", c);'].join("\n");
    expect(one(shortSale).badMarkers).toHaveLength(1);
    const longSale = [machinery, "// price-site: sale the sale is drawn by the sibling component above", 'export const x = proPrice("monthly", c);'].join("\n");
    expect(one(longSale).badMarkers).toEqual([]);
    const gap = ["// price-site: list KNOWN GAP 3c the pass label quotes the floor at list while the checkout charges the sale", 'export const x = proPrice("monthly", c);'].join("\n");
    expect(one(gap).badMarkers).toHaveLength(1);
    const gapAllowed = judge({ "lib/a.ts": 'export const a = proPrice("monthly", c);' }, {});
    expect(gapAllowed.unclassified).toHaveLength(1);
  });

  it("an allow-list entry whose file stopped calling a helper, or started using the machinery, is reported stale", () => {
    const reason = "a reason long enough to pass the length rule here";
    expect(judge({ "lib/a.ts": "export const a = 1;" }, { "lib/a.ts": reason }).staleAllow).toHaveLength(1);
    const moved = judge(
      { "lib/b.ts": 'import { shownPrice } from "@/lib/discount-price";\nconst s = shownPrice(proPrice("monthly", c), 5);' },
      { "lib/b.ts": reason },
    );
    expect(moved.staleAllow).toHaveLength(1);
  });

  it("comments and a helper's own definition are not call sites", () => {
    expect(factsOf("x.ts", "// proPrice(a, b) is described here\nexport function proPrice(i: string) {}\n/* passPrice(x) */").sites).toEqual([]);
  });
});
