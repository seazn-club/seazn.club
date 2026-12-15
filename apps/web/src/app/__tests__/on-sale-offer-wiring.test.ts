// A3: the offers that cannot be unit-rendered — server pages that need a session, a tenant and a database, and one client menu — still
// must read the on-sale registry. What is at risk on them is exactly the wiring: that the list an offer draws from is the ON-SALE
// list, not the catalogue. The rendered behaviour of every offer that CAN be rendered is pinned in
// components/__tests__/on-sale-offers.test.tsx, pricing/__tests__/pricing-on-sale.test.tsx and upgrade/__tests__/upgrade-page.test.tsx.
//
// Two scans over the whole tree (so a NEW surface that reads the catalogue directly is caught, not just the ones remembered), and one
// pin per page that carries an offer inline. Each reports how many files it looked at; zero is a failure.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SRC = join(import.meta.dirname, "..", "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

function walkSrc(dir: string = SRC): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "dictionaries" || entry.name === "node_modules") continue;
      out.push(...walkSrc(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(relative(SRC, full).split(sep).join("/"));
    }
  }
  return out;
}
/** Source with comments removed, so a sentence explaining a rule cannot satisfy or trip a scan of the code. */
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const FILES = walkSrc();

/** The files that may call `creditPackOptions()` (the whole ladder, on sale or not), each with why. Every other reader of the ladder
 *  goes through `onSaleCreditPackOptions`. An entry must still call it (the scan below equates the two lists), so a stale one reds. */
const CATALOGUE_LADDER_READERS: Record<string, string> = {
  "lib/currency.ts": "the catalogue module itself: it builds the ladder and the on-sale filter over it",
  "server/help-switches.ts":
    "prints ONE pack's amount for {{price:credits_<n>}}, and only after its own `onSale(id, opts.registry)` check passed (priceOf throws for an " +
    "off-sale id). It is not an offer list, and it applies the page's injectable registry, which the shipped-registry filter would not",
};

describe("an offer never draws from the catalogue directly", () => {
  it("only lib/currency.ts and the one named exception call creditPackOptions(): every other reader goes through onSaleCreditPackOptions", () => {
    const callers = FILES.filter((f) => /\bcreditPackOptions\(/.test(code(f)));
    expect(FILES.length, "the scan walked the tree").toBeGreaterThan(500);
    expect([...callers].sort(), "AI-pack readers outside the catalogue module").toEqual(Object.keys(CATALOGUE_LADDER_READERS).sort());
    // The exception's reason holds: its read sits behind the sale switch it names (the registry-aware `onSale`), or it would be an offer.
    // And it reads the ladder once: a second call in that file would be a second reader the one named reason does not cover.
    expect(code("server/help-switches.ts").match(/\bcreditPackOptions\(/g)?.length, "help-switches reads the whole ladder exactly once").toBe(1);
    expect(/!onSale\(id, opts\.registry\)/.test(code("server/help-switches.ts")), "help-switches refuses an off-sale id before it prices").toBe(true);
    // ...and the surfaces that sell AI packs do read the on-sale list (the positive pair of the negative above).
    const sellers = FILES.filter((f) => /\bonSaleCreditPackOptions\(/.test(code(f)));
    expect(sellers.sort()).toEqual(
      [
        "app/o/[orgSlug]/settings/billing/page.tsx",
        "app/o/[orgSlug]/settings/credits/page.tsx",
        "components/v2/board/ai-out-of-credits.tsx",
        "lib/currency.ts",
      ].sort(),
    );
  });

  it("no component or page maps STREAM_CREDIT_PACKS into tiles: they read streamPacksOnSale()", () => {
    const UI = FILES.filter((f) => f.startsWith("components/") || f.startsWith("app/"));
    expect(UI.length, "the scan walked the UI").toBeGreaterThan(300);
    expect(UI.filter((f) => /\bSTREAM_CREDIT_PACKS\b/.test(code(f))), "tile lists drawn from the catalogue").toEqual([]);
    const tiles = UI.filter((f) => /\bstreamPacksOnSale\(/.test(code(f)));
    expect(tiles.sort()).toEqual(
      [
        // Not a tile: the /pricing add-ons strip quotes "Seazn credits from {price}" from the lowest pack ON SALE (never the catalogue's).
        "app/[lang]/(marketing)/pricing/page.tsx",
        "components/billing-stream-credits.tsx",
        "components/buy-stream-credits.tsx",
        "components/v2/fixture-stream-panel/credits.tsx",
        "components/v2/fixture-stream-panel/phone-tab-body.tsx",
        "components/v2/online-chess/price-line.tsx",
      ].sort(),
    );
  });

  it("the Online Chess receipt's pack choice reads the on-sale list, never the catalogue (it is a lib file, so the UI scan above cannot see it)", () => {
    const src = code("lib/online-receipt.ts");
    expect(src.length, "the file was read").toBeGreaterThan(1000);
    expect(/\bSTREAM_CREDIT_PACKS\b/.test(src), "the catalogue is not read directly").toBe(false);
    expect(/\bstreamPacksOnSale\(/.test(src), "the on-sale list is").toBe(true);
  });
});

describe("the pages that carry a pass or Seazn offer inline ask the switch", () => {
  const PINS: { file: string; needle: RegExp; why: string }[] = [
    { file: "app/o/[orgSlug]/page.tsx", needle: /onSale\("event_pass"\)/, why: "the competition card menu's 'Event Pass — from' entry" },
    // The billing page's offer is gated by `canBuyPass` (PR 6 Task 11), which owns the `onSale("event_pass")` ask for it and for /pricing's
    // Pro pitch; the page itself no longer names the switch, so the pin is the pair: the page asks the predicate, the predicate asks the switch.
    { file: "app/o/[orgSlug]/settings/billing/page.tsx", needle: /\bcanBuyPass\(/, why: "the billing page's pass offer asks the shared predicate" },
    { file: "lib/pass-offerable.ts", needle: /onSale\("event_pass"\)/, why: "the predicate behind the billing page's pass offer and /pricing's Pro pitch" },
    { file: "app/o/[orgSlug]/c/[compSlug]/upgrade/page.tsx", needle: /passOnSale:\s*onSale\("event_pass"\)/, why: "the /upgrade page's state input" },
    { file: "app/[lang]/(marketing)/pricing/page.tsx", needle: /onSale\("event_pass"\)/, why: "the pricing ticket and column" },
    { file: "lib/pricing-cards.ts", needle: /onSale\("event_pass"\)/, why: "the home finale's pass stub" },
    { file: "app/o/[orgSlug]/streaming/page.tsx", needle: /seaznOfferable\(\)/, why: "the Streaming page's Seazn card" },
  ];
  it("each names its switch", () => {
    let checked = 0;
    for (const p of PINS) {
      expect(p.needle.test(code(p.file)), `${p.file} (${p.why})`).toBe(true);
      checked++;
    }
    expect(checked).toBe(PINS.length);
    expect(checked).toBeGreaterThan(0);
  });
});
