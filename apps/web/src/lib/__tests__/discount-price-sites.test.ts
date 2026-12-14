// The guard for the discount switch's anti-goal: "a shown price that differs from the charged price" (spec 2026-12-13, Task 4).
//
// Every file that renders a buyer-facing price reads it from one of six helpers (`passPrice`, `proPrice`, `streamPackAmountMinor`,
// `streamPackPerMatchMinor`, `creditPackOptions`, `lowestPassRung`). While a sale is on, the checkout charges the discounted amount, so a
// surface that prints the helper's LIST amount beside a charge of less is the defect. A new surface that calls one of them must therefore do
// ONE of two things, and this scanner refuses the file that does neither:
//   1. import the shown-price machinery (`lib/discount-price`, `components/discount-price` or `lib/discount-pro-copy`, which calls it), and use
//      it (named more than once: an import nothing calls does not count); or
//   2. sit on the allow-list below, with a one-line reason that says why its figure is not a price a buyer is about to be charged.
//
// Claims, in the shape of privileged-epilogue-boundary.test.ts:
//  1. every file outside __tests__ that calls one of the six helpers is classified (shows the sale, or allow-listed with a reason);
//  2. an allow-list entry is not stale: its file still calls a helper, and does not now show the sale (a file that gained the sale is moved out
//     of the list, so the list never lies about what a surface does);
//  3. anti-vacuity: the scan counts the files and the call sites it judged and fails at zero or under a floor, and every one of the six helper
//     names was seen at least once (a renamed helper would otherwise leave its own sweep empty and green);
//  4. the judge refuses what it should: run over a tree with one more caller than the list, it names the file; run over a file that imports the
//     machinery and never uses it, it names that too.
// Pure (no DB); runs in every CI job. A new price surface is a money decision: classify it here, in the same review.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const SRC = resolve(import.meta.dirname, "../.."); // apps/web/src

const HELPERS = ["passPrice", "proPrice", "streamPackAmountMinor", "streamPackPerMatchMinor", "creditPackOptions", "lowestPassRung"] as const;
const CALL = new RegExp(`\\b(${HELPERS.join("|")})\\(`);

/**
 * Helpers with NO production call site today (only the definition and tests). Named, not silently skipped: the anti-vacuity claim below
 * demands every other helper has a site, and demands THESE have none, so the day a surface starts calling one the exemption must go and the
 * new surface is judged like any other.
 */
const NO_PROD_CALLER_TODAY: readonly (typeof HELPERS)[number][] = ["streamPackPerMatchMinor"];

/** The module specifiers whose import makes a file a "shows the sale" surface. */
const SALE_MODULES = ["@/lib/discount-price", "@/components/discount-price", "@/lib/discount-pro-copy"] as const;

/** Files allowed to call a helper without showing the sale, each with why. */
const ALLOWED: Record<string, string> = {
  "lib/currency.ts": "defines the price helpers (the creditPackOptions calls inside are its own); it renders nothing",
  "lib/pass-ladder.ts": "builds the Event Pass ladder's option list (data: amounts and names), not markup a buyer reads",
  "lib/stream-credit-packs.ts": "the Seazn pack catalogue (data): a pack's amount and per-match price as numbers, not markup",
  "server/help-switches.ts": "help-article tokens: the help tree quotes list prices as documentation, never as a buy button",
  "lib/pricing-cards.ts":
    "the home page's tier stubs: Pro's monthly price stays at list (the Pro sale is shown on /pricing and the signed-in surfaces); the pass stub is discounted by the page's own discount prop",
  "app/o/[orgSlug]/page.tsx": "the 'Event Pass from {price}' card-menu label quotes the ladder floor at list (the Event Pass sale is Task 3's; this label is not covered)",
  "app/o/[orgSlug]/c/[compSlug]/page.tsx": "the 'Buy the pass from {price}' link label quotes the ladder floor at list (Task 3's pass sale is not applied to this label)",
  "app/o/[orgSlug]/c/[compSlug]/settings/page.tsx": "the 'Buy the pass from {price}' link label quotes the ladder floor at list (Task 3's pass sale is not applied to this label)",
};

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

interface Site {
  file: string;
  helper: string;
  line: number;
}

/** The call sites in a file: a helper name followed by `(`, outside comments and outside its own `function` definition. */
function sitesOf(file: string, text: string): Site[] {
  const sites: Site[] = [];
  text.split("\n").forEach((line, i) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    const m = CALL.exec(line);
    if (!m) return;
    if (new RegExp(`function\\s+${m[1]}\\b`).test(line)) return;
    sites.push({ file, helper: m[1]!, line: i + 1 });
  });
  return sites;
}

/** Does the file import a sale module AND use something from it (named at least once beyond its import)? */
function showsSale(text: string): boolean {
  const imports = [...text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g)];
  for (const [, names, spec] of imports) {
    if (!SALE_MODULES.includes(spec as (typeof SALE_MODULES)[number])) continue;
    const bound = names!
      .split(",")
      .map((n) => n.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop()!)
      .filter(Boolean);
    const body = text.replace(/import[^;]*;/g, "");
    if (bound.some((n) => new RegExp(`\\b${n}\\b`).test(body))) return true;
  }
  return false;
}

interface Verdict {
  scannedFiles: number;
  scannedSites: number;
  helpersSeen: Set<string>;
  unclassified: string[];
  staleAllow: string[];
}

/** The judge: a map of path -> text in, the verdict out. Pure, so the last claim can run it over a doctored tree. */
function judge(files: Record<string, string>, allowed: Record<string, string>): Verdict {
  const verdict: Verdict = { scannedFiles: 0, scannedSites: 0, helpersSeen: new Set(), unclassified: [], staleAllow: [] };
  for (const [file, text] of Object.entries(files)) {
    const sites = sitesOf(file, text);
    if (sites.length === 0) continue;
    verdict.scannedFiles += 1;
    verdict.scannedSites += sites.length;
    for (const s of sites) verdict.helpersSeen.add(s.helper);
    const shows = showsSale(text);
    if (!shows && !(file in allowed)) verdict.unclassified.push(`${file}:${sites[0]!.line} (${sites[0]!.helper})`);
    if (shows && file in allowed) verdict.staleAllow.push(`${file}: allow-listed but now shows the sale`);
  }
  for (const file of Object.keys(allowed)) {
    if (!(file in files) || sitesOf(file, files[file]!).length === 0) verdict.staleAllow.push(`${file}: allow-listed but calls no price helper`);
  }
  return verdict;
}

const TREE: Record<string, string> = Object.fromEntries(walk(SRC).map((p) => [relative(SRC, p), readFileSync(p, "utf8")]));

describe("every buyer-facing price either shows the sale or says why it does not", () => {
  const verdict = judge(TREE, ALLOWED);

  it("anti-vacuity: the scan judged real files and real sites, and saw every helper", () => {
    expect(Object.keys(TREE).length, "files walked").toBeGreaterThan(500);
    expect(verdict.scannedFiles, "files with a price call site").toBeGreaterThanOrEqual(10);
    expect(verdict.scannedSites, "price call sites").toBeGreaterThanOrEqual(20);
    const expectedSeen = HELPERS.filter((h) => !NO_PROD_CALLER_TODAY.includes(h)).sort();
    expect([...verdict.helpersSeen].sort(), "each helper has at least one site, bar the named exemption (a renamed helper empties its own sweep)").toEqual(expectedSeen);
    expect(expectedSeen.length, "five helpers are swept").toBe(5);
    for (const h of NO_PROD_CALLER_TODAY) expect(verdict.helpersSeen.has(h), `${h} gained a caller: drop it from NO_PROD_CALLER_TODAY`).toBe(false);
  });

  it("every call site is in a file that shows the sale or is allow-listed with a reason", () => {
    expect(verdict.unclassified).toEqual([]);
  });

  it("no allow-list entry is stale, and every entry carries a real reason", () => {
    expect(verdict.staleAllow).toEqual([]);
    for (const [file, reason] of Object.entries(ALLOWED)) expect(reason.length, `${file}: reason`).toBeGreaterThan(30);
  });

  it("the Pro surfaces this task touches are among the files that show the sale (the scan reaches them)", () => {
    const shown = Object.entries(TREE)
      .filter(([f, text]) => sitesOf(f, text).length > 0 && showsSale(text))
      .map(([f]) => f);
    for (const must of [
      "app/[lang]/(marketing)/pricing/page.tsx",
      "app/o/[orgSlug]/settings/billing/page.tsx",
      "app/o/[orgSlug]/c/[compSlug]/upgrade/page.tsx",
      "components/upgrade-gate.tsx",
    ]) {
      expect(shown, must).toContain(must);
    }
  });
});

describe("the judge refuses what it should", () => {
  it("a tree with one more caller than the list is refused, by name", () => {
    const doctored = { ...TREE, "components/new-buy-card.tsx": 'export const Card = () => <p>{formatMinor(proPrice("monthly", c), c)}</p>;' };
    const verdict = judge(doctored, ALLOWED);
    expect(verdict.unclassified).toEqual(["components/new-buy-card.tsx:1 (proPrice)"]);
  });

  it("a file that imports the machinery and never uses it still counts as unclassified", () => {
    const text = 'import { shownPrice } from "@/lib/discount-price";\nexport const x = () => proPrice("monthly", c);';
    expect(showsSale(text)).toBe(false);
    expect(judge({ "components/decoy.tsx": text }, {}).unclassified).toEqual(["components/decoy.tsx:2 (proPrice)"]);
  });

  it("a file that imports AND uses it is classified without an allow-list entry", () => {
    const text = 'import { shownPrice } from "@/lib/discount-price";\nconst s = shownPrice(proPrice("monthly", c), 50);';
    expect(showsSale(text)).toBe(true);
    expect(judge({ "components/ok.tsx": text }, {}).unclassified).toEqual([]);
  });

  it("an allow-list entry whose file stopped calling a helper, or started showing the sale, is reported stale", () => {
    const gone = judge({ "lib/a.ts": "export const a = 1;" }, { "lib/a.ts": "a reason long enough to pass the length rule here" });
    expect(gone.staleAllow).toHaveLength(1);
    const moved = judge(
      { "lib/b.ts": 'import { shownPrice } from "@/lib/discount-price";\nconst s = shownPrice(proPrice("monthly", c), 5);' },
      { "lib/b.ts": "a reason long enough to pass the length rule here" },
    );
    expect(moved.staleAllow).toHaveLength(1);
  });

  it("comments and a helper's own definition are not call sites", () => {
    expect(sitesOf("x.ts", "// proPrice(a, b) is described here\nexport function proPrice(i: string) {}\n * passPrice(x)")).toEqual([]);
  });
});
