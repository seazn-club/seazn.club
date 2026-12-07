// With the Event Pass off sale (config/on-sale.json `event_pass: false`), no help page may still OFFER it (plan-limits F4 fix round 1).
//
// An offer is a line of the page (a paragraph, a list item, a table row, a heading) that names a pass AND carries an offer word: buy,
// purchase, offered, a price or cost, "the pricing page", the one-time payment, or the console's own offer labels. A page that
// explains a pass someone ALREADY HOLDS (when it stops, what it adds, how it comes off a Pro invoice) is not an offer and stays; the
// switch gates new sales only. The sweep renders EVERY help article through the real switch layer with the pass off and fails on any
// such line, unless the line is only a phrase in EXPLAINS below (each is about a pass already held, and each must still be found, so
// the list cannot rot into dead weight). The page's front-matter description is scanned as written: it cannot carry a token.
//
// ANTI-VACUITY, three ways. (1) The same detector run with the pass ON finds the offers on the pages the switch is meant to hide
// from: a detector that matched nothing would pass the off run for free. (2) Pages checked is printed, and zero is a failure.
// (3) The pages carry `{{#onsale event_pass}}` blocks (counted), and a mutation that unwraps one reds this file.
//
// Also pinned: hiding an offer must not break the Markdown around it. No table loses its header or its separator, every row of a
// table keeps its cell count, and no list item is left empty.
// Sport: not applicable (billing copy, not a sport rule).
import { describe, expect, it } from "vitest";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { allHelpArticles, helpArticle, renderHelpMarkdown } from "@/server/help-content";
import { resolveHelpSwitches } from "@/server/help-switches";

type Registry = Record<SellableId, boolean>;
const registry = (passOn: boolean): Registry =>
  Object.fromEntries(SELLABLE_IDS.map((id) => [id, id === "event_pass" ? passOn : true])) as Registry;

/** A line names a pass. */
// `pass` is also a verb ("If the 48 hours pass"), so a bare one counts only after a determiner; "Event Pass" always counts.
const PASS_WORD = /\bEvent Pass(?:es)?\b|\b(?:a|an|the|your|this|that|one|each|its|every|any|no) pass(?:es)?\b|\bpasses\b/i;
/** A line offers it: buy / purchase in any non-past form, "offered", a price or cost, the one-time payment, or the console's own offer labels. */
const OFFER_WORD =
  /\b(?:buy|buys|buying|purchase|purchases|purchasing|is bought|are bought|offered|offers?|prices?|costs?|pricing page)\b|one-time payment|Event Pass — from|Upgrade — from|Buy the pass/i;

/** The Markdown as a reader sees it, one entry per line: images and link targets gone, emphasis marks gone. */
function unitsOf(markdown: string): string[] {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>]/g, "")
    // "Event Pass purchases" is the console's heading for passes already bought (a record, not an offer).
    .replace(/Event Pass purchases/g, "Event Pass records")
    .split("\n")
    .map((l) => l.replace(/^[-|#\s]+|\s+$/g, "").replace(/\s+/g, " "))
    .filter((l) => l !== "");
}

/** Phrases about a pass already HELD, which stay while the pass is off sale. A line is cleared when it is an offer only because of one. */
const EXPLAINS: readonly string[] = [
  // buy-an-event-pass.md, "Starting Pro after a pass": the invoice credit for a pass already bought.
  "If you start Pro within 30 days of buying your most recent pass, the pass comes off your Pro invoice.",
];

/** `aboutPass`: the line sits on a page that is about the pass (its description), so it names the pass whether or not it says the word. */
const isOffer = (unit: string, aboutPass = false): boolean => (aboutPass || PASS_WORD.test(unit)) && OFFER_WORD.test(unit);
/** An offer once the allowed phrases are taken out of it. */
const isOfferBeyondExplains = (h: Hit): boolean => isOffer(EXPLAINS.reduce((u, e) => u.split(e).join(" "), h.sentence), h.aboutPass);

interface Hit { slug: string; sentence: string; aboutPass: boolean }

function offers(passOn: boolean): { pages: number; hits: Hit[]; blocks: number } {
  const hits: Hit[] = [];
  let pages = 0;
  let blocks = 0;
  for (const article of allHelpArticles().values()) {
    pages += 1;
    blocks += (article.markdown.match(/\{\{#onsale event_pass\}\}/g) ?? []).length;
    const resolved = resolveHelpSwitches(article.markdown, undefined, { registry: registry(passOn), where: article.slug });
    // The description is page chrome (search results, link previews) and cannot carry a token: it is scanned as written.
    // A pass page's description is about the pass whether or not it says the word ("A one-time payment that lifts one competition").
    const aboutPass = /event-pass/.test(article.slug);
    for (const sentence of unitsOf(article.description)) {
      if (isOffer(sentence, aboutPass)) hits.push({ slug: article.slug, sentence, aboutPass });
    }
    for (const sentence of unitsOf(resolved)) {
      if (isOffer(sentence)) hits.push({ slug: article.slug, sentence, aboutPass: false });
    }
  }
  return { pages, hits, blocks };
}

describe("with the Event Pass off sale, no help page offers it", () => {
  it("the detector finds the offers while the pass is on sale (it is not vacuous)", () => {
    const on = offers(true);
    // Pages whose offers the switch is meant to hide: each must be seen offering while the pass is on.
    const slugs = new Set(on.hits.map((h) => h.slug));
    for (const slug of ["billing/event-pass", "billing/buy-an-event-pass", "billing/plans", "billing/downgrade", "billing/credits", "billing/match-credits"]) {
      expect(slugs, `${slug} is seen offering the pass while it is on sale`).toContain(slug);
    }
    expect(on.hits.length, "offers found with the pass on").toBeGreaterThan(10);
  });

  it("renders every help page with the pass off and finds no purchase offer for it, and says how many it checked", () => {
    const off = offers(false);
    const leftovers = off.hits.filter(isOfferBeyondExplains);
    console.log(`help pages checked with event_pass off: ${off.pages}; {{#onsale event_pass}} blocks: ${off.blocks}; offers left: ${leftovers.length}`);
    expect(off.pages, "anti-vacuity: pages checked").toBeGreaterThan(50);
    expect(off.blocks, "anti-vacuity: the pages carry onsale blocks for the pass").toBeGreaterThan(5);
    expect(leftovers.map((h) => `${h.slug}: ${h.sentence}`)).toEqual([]);
  });

  it("every EXPLAINS entry is still a sentence on some page (the allow-list holds nothing dead)", () => {
    const off = offers(false);
    for (const entry of EXPLAINS) {
      expect(off.hits.some((h) => h.sentence.includes(entry)), `no page says: ${entry}`).toBe(true);
    }
  });

  it("hiding the offers leaves no broken table and no empty list item, on any page", () => {
    let tables = 0;
    let items = 0;
    for (const article of allHelpArticles().values()) {
      const lines = resolveHelpSwitches(article.markdown, undefined, { registry: registry(false), where: article.slug }).split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        if (/^\s*[-*]\s*$/.test(line)) throw new Error(`${article.slug}:${i + 1}: an empty list item is left behind`);
        if (/^\s*[-*]\s+\S/.test(line)) items += 1;
        if (!line.startsWith("|") || (i > 0 && lines[i - 1]!.startsWith("|"))) continue;
        // The first line of a table: gather it.
        const rows: string[] = [];
        for (let j = i; j < lines.length && lines[j]!.startsWith("|"); j += 1) rows.push(lines[j]!);
        tables += 1;
        const cells = (row: string) => row.split("|").length - 2;
        expect(rows.length, `${article.slug}:${i + 1}: a table needs a header and a separator`).toBeGreaterThanOrEqual(2);
        expect(rows[1], `${article.slug}:${i + 1}: the second row is the separator`).toMatch(/^\|\s*:?-{2,}/);
        for (const row of rows) expect(cells(row), `${article.slug}:${i + 1}: ${row}`).toBe(cells(rows[0]!));
      }
    }
    expect(tables, "anti-vacuity: tables checked").toBeGreaterThan(10);
    expect(items, "anti-vacuity: list items checked").toBeGreaterThan(100);
  });

  it("the fee table loses exactly the pass row, and the rendered page still lists the other plans", async () => {
    const plans = helpArticle("billing/plans")!;
    expect(plans, "premise: the plans page exists").toBeDefined();
    const withPass = await renderHelpMarkdown(plans.markdown, undefined, { registry: registry(true), where: plans.slug });
    const without = await renderHelpMarkdown(plans.markdown, undefined, { registry: registry(false), where: plans.slug });
    const rowsOf = (html: string) => (html.match(/<tr>/g) ?? []).length;
    expect(rowsOf(without), "one table row fewer").toBe(rowsOf(withPass) - 1);
    expect(withPass).toContain("Event Pass");
    for (const plan of ["Community", "Pro", "Enterprise"]) expect(without, `${plan} row stays`).toContain(plan);
  });
});
