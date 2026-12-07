// With the Event Pass off sale (config/on-sale.json `event_pass: false`), no help page may still OFFER it (plan-limits F4 fix round 1).
//
// An offer is a line of the page (a paragraph, a list item, a table row, a heading) that names a pass AND carries an offer word: buy,
// purchase, get, grab, pay, order, sign up, checkout, "be bought", offered, a price or cost, "the pricing page", the one-time payment, or
// the console's own offer labels. A page that
// explains a pass someone ALREADY HOLDS (when it stops, what it adds, how it comes off a Pro invoice) is not an offer and stays; the
// switch gates new sales only. The sweep renders EVERY help article through the real switch layer with the pass off and fails on any
// such line, unless the line is only a phrase in EXPLAINS below (each gives its reason, and each must still be found, so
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
/**
 * A line offers it: buy / purchase / get / grab / pay / order in any non-past form, "sign up", "checkout", "be bought", "offered", a price or
 * cost, the one-time payment, or the console's own offer labels. The detector is a word list: a phrasing outside it is not seen, and the
 * count of pages that carry an on-sale block (below) is what notices a page that stops hiding its offer.
 */
const OFFER_WORD =
  /\b(?:buy|buys|buying|purchase|purchases|purchasing|is bought|are bought|be bought|gets?|getting|grabs?|grabbing|pay|pays|paying|checkout|orders?|ordering|sign(?:s|ing)? up|offered|offers?|prices?|costs?|pricing page)\b|one-time payment|Event Pass — from|Upgrade — from|Buy the pass/i;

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

/**
 * Phrases that are not an offer to buy a pass, with the reason each is not. Two kinds: a line that explains a pass already HELD (it stays
 * while the pass is off sale, because the switch gates new sales only), and an offer word that is about something else. A line is cleared
 * only when the phrase is the whole reason it reads as an offer; the same line with another offer word in it still fails.
 */
const EXPLAINS: readonly { phrase: string; reason: string }[] = [
  {
    phrase: "If you start Pro within 30 days of buying your most recent pass, the pass comes off your Pro invoice.",
    reason: "billing/buy-an-event-pass, 'Starting Pro after a pass': the invoice credit for a pass already bought.",
  },
  {
    phrase: "the checkout asks for a card",
    reason: "billing/change-plan: what the Pro checkout asks of an organisation that already holds a pass.",
  },
  {
    phrase: "the owner gets an email",
    reason: "billing/event-pass-ends: what happens after a pass has been refunded or lost a dispute and removed.",
  },
  {
    phrase: "a competition with a pass gets whichever number is higher",
    reason: "billing/event-pass: what a pass already on a competition does for a Pro organisation, limit by limit.",
  },
  {
    phrase: "starts the Pro checkout",
    reason: "billing/groups: the Pro checkout and which of its pass the credit counts; the pass is already bought.",
  },
  {
    phrase: "keeps paying",
    reason: "billing/groups: the payer's card paying the bill; 'passes' there is a verb ('the bill passes to the longest-standing owner').",
  },
  {
    phrase: "Community does not get it",
    reason: "players/player-stats-and-photo: a plan requirement for the career rollup, not an offer.",
  },
  {
    phrase: "later entries pay that same rate",
    reason: "registration/card-payments: what entrants are charged on a competition that holds a pass.",
  },
  {
    phrase: "the first player pays",
    reason: "registration/card-payments: an entrant paying an entry fee, in an example about a competition that holds a pass.",
  },
  {
    phrase: "a pay link",
    reason: "sharing/sponsor-deals: the link on a sponsor's invoice, on a page that says only that the feature needs a plan or a pass.",
  },
];

/** `aboutPass`: the line sits on a page that is about the pass (its description), so it names the pass whether or not it says the word. */
const isOffer = (unit: string, aboutPass = false): boolean => (aboutPass || PASS_WORD.test(unit)) && OFFER_WORD.test(unit);
/** An offer once the allowed phrases are taken out of it. */
const isOfferBeyondExplains = (h: Hit): boolean =>
  isOffer(EXPLAINS.reduce((u, e) => u.split(e.phrase).join(" "), h.sentence), h.aboutPass);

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

  // One planted sentence per word the detector knows. A word nobody plants is a word nobody proved: dropping it from OFFER_WORD, or breaking its
  // spelling, would leave every page test green until a page happened to use it. Each sentence names the pass and carries ONE offer phrase; its twin
  // swaps the phrase for a neutral verb and must NOT be an offer, so the phrase is what the detector reacted to.
  const OFFER_PHRASES = [
    "buy", "buys", "buying", "purchase", "purchases", "purchasing", "is bought", "are bought", "be bought",
    "get", "gets", "getting", "grab", "grabs", "grabbing", "pay", "pays", "paying", "checkout",
    "order", "orders", "ordering", "sign up", "signs up", "signing up", "offered", "offer", "offers",
    "price", "prices", "cost", "costs", "pricing page", "one-time payment", "Event Pass — from", "Upgrade — from", "Buy the pass",
  ];
  it("every offer word the detector knows is found in a planted sentence about the pass, and its absence is not an offer", () => {
    for (const phrase of OFFER_PHRASES) {
      const planted = `Your organisation can ${phrase} the Event Pass today.`;
      expect(isOffer(planted), `not seen as an offer: ${planted}`).toBe(true);
      const twin = `Your organisation can keep the Event Pass today.`;
      expect(isOffer(twin), `a sentence with no offer word is an offer: ${twin}`).toBe(false);
    }
    // The word has to be a WHOLE word, and the line has to be about a pass.
    expect(isOffer("Your organisation forgets the Event Pass today."), "`forgets` is not `gets`").toBe(false);
    expect(isOffer("Your organisation can buy the tickets today."), "an offer for something other than a pass").toBe(false);
    expect(isOffer("Your organisation can buy tickets today.", true), "a page about the pass names it without saying the word").toBe(true);
    expect(OFFER_PHRASES.length, "anti-vacuity: phrases planted").toBeGreaterThan(30);
  });

  it("renders every help page with the pass off and finds no purchase offer for it, and says how many it checked", () => {
    const off = offers(false);
    const leftovers = off.hits.filter(isOfferBeyondExplains);
    console.log(`help pages checked with event_pass off: ${off.pages}; {{#onsale event_pass}} blocks: ${off.blocks}; offers left: ${leftovers.length}`);
    expect(off.pages, "anti-vacuity: pages checked").toBeGreaterThan(50);
    expect(off.blocks, "anti-vacuity: the pages carry onsale blocks for the pass").toBeGreaterThan(5);
    expect(leftovers.map((h) => `${h.slug}: ${h.sentence}`)).toEqual([]);
  });

  it("every EXPLAINS entry gives its reason and is still a sentence on some page (the allow-list holds nothing dead)", () => {
    const off = offers(false);
    expect(EXPLAINS.length, "anti-vacuity: allow-list entries").toBeGreaterThan(0);
    for (const entry of EXPLAINS) {
      expect(entry.reason.length, `no reason given for: ${entry.phrase}`).toBeGreaterThan(30);
      expect(off.hits.some((h) => h.sentence.includes(entry.phrase)), `no page says: ${entry.phrase}`).toBe(true);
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
