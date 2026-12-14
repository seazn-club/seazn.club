// Help follows the sale switch (discount switch plan 2026-12-14, Task 7). Staff can put Seazn credit packs, the Pro subscription and the
// Event Pass on a percentage sale: it applies at checkout on its own, the price a buyer is shown is the price charged, and the
// checkout that carries the sale has no promotion-code box. Help pages that sell one of these say so, and the one page that does NOT
// sell any of them on the switch (AI credits) says that instead.
//
// What the copy is pinned to:
//  - the PRODUCT LIST is `DISCOUNT_PRODUCTS`, read from the engine's own declaration. A fourth product added to the switch fails the
//    registry test here until a page is named for it.
//  - "a checkout that carries the sale has no promotion-code box" is pinned to the REAL builders (`buildPassCheckoutParams`, `buildRelayCheckoutParams`,
//    `buildEmbeddedCheckoutParams`): fed a sale coupon they drop `allow_promotion_codes` and carry `discounts`, and fed none they keep
//    the box. The AI pack builder keeps the box and carries no `discounts`, which is what credits.md says. A Pro checkout for a group that
//    has had Pro carries no sale (`proDiscountEligible`), so it keeps the box: help says "a checkout that carries the sale", not "the checkout".
//  - "a group that has never had Pro" is pinned to `proDiscountEligible`, the one predicate the shown price and the coupon both read.
//  - the screen's own sentence, "The discount applies to your first payment, after your trial.", is read from the `ui` dictionary,
//    not typed here, so a reworded screen moves this test with it. The longer-sale line (`discount.afterTrialMonths`) is read the same way.
//  - NO figure is typed on a sale paragraph or in a sale section: no digit at all, so no percentage and no price. A price TOKEN prints a LIST
//    price, and the paragraph that prints one says so.
//
// Not covered here, on purpose: how the buy screens look (the discount components own that) and Stripe's own rounding (Task 0).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildEmbeddedCheckoutParams, buildPassCheckoutParams } from "@/lib/billing";
import { buildCreditPackCheckoutParams, CREDIT_PACKS } from "@/lib/credit-packs";
import { DISCOUNT_PRODUCTS, type DiscountProduct } from "@/lib/discount-products";
import { proDiscountEligible } from "@/lib/discount-eligibility";
import { buildRelayCheckoutParams } from "@/lib/relay-checkout";
import { streamPack } from "@/lib/stream-credit-packs";
import uiEn from "@/dictionaries/en/ui.json";

const HELP = fileURLToPath(new URL("../../../content/help/", import.meta.url));
const UI = uiEn as Record<string, string>;

/** Paragraphs, list items and headings' bodies: the unit a reader takes one claim from. */
const blocks = (page: string): string[] => readFileSync(join(HELP, page), "utf8").split(/\n\s*\n|\n(?=- )/);
/** The paragraphs of a page that talk about a sale. */
const saleBlocks = (page: string): string[] => blocks(page).filter((b) => /\bsale\b/i.test(b));
/** Everything a reader would take as part of the sale copy, for the no-figure scan: every block in a section whose heading names a sale, and every block
 *  anywhere that says sale, discount, promotion-code, a struck, usual, list or paid price, a tag or "off", so a sale paragraph that never says "sale" is still scanned. */
const saleCopy = (page: string): string[] => {
  const sections = readFileSync(join(HELP, page), "utf8").split(/^(?=## )/m);
  const inSaleSection = sections.filter((sec) => /\bsale\b/i.test(sec.split("\n")[0]!)).flatMap((sec) => sec.split(/\n\s*\n|\n(?=- )/));
  const byWords = blocks(page).filter((b) => /\b(?:sale|discount|promotion-code|struck through|usual price|list prices?|price you pay|tag|off)\b/i.test(b));
  return [...new Set([...inSaleSection, ...byWords])];
};

/** Which help pages say a sale of each product applies. A page may speak for more than one product. */
const SALE_PAGES: Record<DiscountProduct, string[]> = {
  stream_credit_packs: ["billing/match-credits.md", "billing/plans.md"],
  pro: ["billing/plans.md", "billing/change-plan.md"],
  event_pass: ["billing/buy-an-event-pass.md", "billing/plans.md"],
};
/** The AI credits page: AI packs are not on the switch, and the page says so. */
const AI_PAGE = "billing/credits.md";

/** The words that name each product in help. */
const PRODUCT_WORDS: Record<DiscountProduct, RegExp> = {
  stream_credit_packs: /Seazn credit packs?/i,
  pro: /\bPro\b/,
  event_pass: /Event Pass/,
};

const ON_ITS_OWN = /\bon its own\b|\bautomatically\b/i;
const PRICE_SHOWN_IS_PAID = /price shown (?:on the buy screens |here )?is the price you pay/i;
const NO_CODE_BOX = /no promotion-code box/i;
/** The precise claim: only a checkout that carries the sale loses the box. A Pro checkout for a group that has had Pro keeps it. */
const BOX_GONE_ONLY_WITH_THE_SALE = /checkout that carries the sale has no promotion-code box/i;

describe("help: the sale switch's product list is covered", () => {
  it("every product on the switch has a help page named for it, and no page is named for a product that is not on it", () => {
    expect(DISCOUNT_PRODUCTS.length, "the switch lists products").toBeGreaterThan(0);
    expect([...Object.keys(SALE_PAGES)].sort()).toEqual([...DISCOUNT_PRODUCTS].sort());
    const allPages = readdirSync(HELP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));
    for (const page of [...new Set([...Object.values(SALE_PAGES).flat(), AI_PAGE])]) expect(allPages, page).toContain(page);
  });
});

describe("help: every page that sells a product on the switch says a sale applies", () => {
  const rows = DISCOUNT_PRODUCTS.flatMap((product) => SALE_PAGES[product].map((page) => ({ product, page })));

  it("each (product, page) has a paragraph about the sale that names the product", () => {
    expect(rows.length, "rows checked").toBeGreaterThanOrEqual(DISCOUNT_PRODUCTS.length);
    for (const { product, page } of rows) {
      const named = saleBlocks(page).filter((b) => PRODUCT_WORDS[product].test(b));
      expect(named.length, `${page} names a sale of ${product}`).toBeGreaterThan(0);
    }
  });

  it("the three pages written for one product say the sale applies on its own, that the price shown is the price paid, and that the code box is gone", () => {
    const own = ["billing/match-credits.md", "billing/buy-an-event-pass.md", "billing/plans.md"];
    for (const page of own) {
      const text = saleBlocks(page).join("\n\n");
      expect(text, `${page} applies on its own`).toMatch(ON_ITS_OWN);
      expect(text, `${page} price shown is the price paid`).toMatch(PRICE_SHOWN_IS_PAID);
      expect(text, `${page} no promotion-code box`).toMatch(NO_CODE_BOX);
    }
    expect(own.length, "pages checked").toBeGreaterThan(0);
  });

  it("the code box is said to go with the sale on the checkout that carries it, never with 'the checkout' in general", () => {
    const pages = ["billing/match-credits.md", "billing/buy-an-event-pass.md", "billing/change-plan.md", "billing/plans.md"];
    for (const page of pages) expect(saleBlocks(page).join("\n\n"), `${page} narrow code-box claim`).toMatch(BOX_GONE_ONLY_WITH_THE_SALE);
    expect(pages.length, "pages checked").toBeGreaterThan(0);
  });

  it("no sale copy on any page types a figure: no percentage, no price, no digit", () => {
    const pages = [...new Set([...Object.values(SALE_PAGES).flat(), AI_PAGE])];
    let checked = 0;
    for (const page of pages) {
      const copy = saleCopy(page);
      expect(copy.length, `${page}: sale copy found`).toBeGreaterThan(0);
      for (const b of copy) {
        checked += 1;
        expect(b, `${page}: ${b.slice(0, 60)}`).not.toMatch(/\d/);
      }
    }
    expect(checked, "sale blocks checked").toBeGreaterThanOrEqual(pages.length);
  });

  it("Seazn credit packs: the discount comes off the pack's total", () => {
    const text = saleBlocks("billing/match-credits.md").join("\n\n");
    expect(text).toMatch(/\btotal\b/i);
  });

  it("Pro: for a group that has never had Pro, off the first payment (the invoice after the free trial), every renewal at full price", () => {
    for (const page of SALE_PAGES.pro) {
      const text = saleBlocks(page).filter((b) => /\bPro\b/.test(b)).join("\n\n");
      expect(text, `${page} never had Pro`).toMatch(/never had Pro/i);
      expect(text, `${page} first payment`).toMatch(/first payment/i);
      expect(text, `${page} free trial`).toMatch(/free trial/i);
      expect(text, `${page} renewals`).toMatch(/renewals?[^.]*full price/i);
      // A group that has had Pro, even only a free trial, pays the usual price (proDiscountEligible: no trial stamp AND no subscription id).
      expect(text, `${page} a trial counts as having had Pro`).toMatch(/even only a free trial/i);
      expect(text, `${page} the returning group pays the usual price`).toMatch(/usual price/i);
      // The sale's length (plan-billing-redesign PR 6, Task 3): staff set it, so the page says the discount covers the payments the sale names
      // (not just "the first payment"), and it names no number (no digit appears on a sale paragraph).
      expect(text, `${page} the discount covers the payments the sale names`).toMatch(/covers the payments the sale names/i);
    }
    // A group that has had Pro may still SEE the sale on /pricing (shown to every visitor, labelled for new subscribers) and its checkout keeps the box.
    for (const page of ["billing/change-plan.md", "billing/plans.md"]) {
      const text = saleBlocks(page).filter((b) => /\bPro\b/.test(b)).join("\n\n");
      expect(text, `${page} may still see the sale on the pricing page`).toMatch(/may still see the sale on the pricing page/i);
      expect(text, `${page} its checkout keeps the box`).toMatch(/its checkout keeps the box/i);
    }
    // The screen's own sentence is quoted on the Pro-buying page (bold after "says", which help-billing-ui-quotes checks against the dictionary), verbatim from the dictionary.
    const trialLine = UI["discount.afterTrial"];
    expect(trialLine, "the dictionary line exists").toBeTruthy();
    expect(readFileSync(join(HELP, "billing/change-plan.md"), "utf8")).toContain(`**${trialLine}**`);
    // The page also says what the line becomes for a longer sale: the screen's own words (the dictionary's `afterTrialMonths`) name the
    // yearly case and the monthly payments, and the help describes exactly those two things.
    const monthsLine = UI["discount.afterTrialMonths"];
    expect(monthsLine, "the dictionary has the longer-sale line").toBeTruthy();
    expect(monthsLine, "the longer-sale line names the first year for a yearly payer").toMatch(/first year if you pay yearly/);
    expect(monthsLine, "and the monthly payments").toMatch(/monthly payments/);
    const changePlan = readFileSync(join(HELP, "billing/change-plan.md"), "utf8");
    expect(changePlan, "change-plan describes the longer-sale line").toMatch(/your first N monthly payments, or your first year if you pay yearly/);
    expect(changePlan, "and says the monthly button names how many").toMatch(/the monthly button says how many/);
    // plans.md names the three cases the sale can cover, in its own paragraph.
    const plansText = saleBlocks("billing/plans.md").filter((b) => /\bPro\b/.test(b)).join("\n\n");
    expect(plansText, "plans names the first payment, the first few monthly payments and a yearly payer's first year").toMatch(
      /the first payment, the first few monthly payments, or a yearly payer's whole first year/,
    );
  });

  it("every sentence about an Event Pass sale sits inside the on-sale switch, and none outside it", () => {
    const SWITCH = /\{\{#onsale event_pass\}\}([\s\S]*?)\{\{\/onsale\}\}/g;
    /** The sentences of `text` that name the Event Pass and a sale, the switch's own markers not counted as prose. */
    const passSaleSentences = (text: string): string[] =>
      text
        .split(/\n\s*\n|\n(?=- )/)
        .flatMap((b) => b.split(/(?<=[.!?])\s+/))
        .map((x) => x.replace(/\{\{[#/]onsale event_pass\}\}/g, "").trim().replace(/^- /, ""))
        .filter((x) => /Event Pass/.test(x) && /\bsale\b/i.test(x));
    for (const page of ["billing/buy-an-event-pass.md", "billing/plans.md"]) {
      const text = readFileSync(join(HELP, page), "utf8");
      const inside = [...text.matchAll(SWITCH)].map((m) => m[1]!).join("\n");
      const outside = text.replace(SWITCH, "");
      expect(passSaleSentences(inside).length, `${page}: Event Pass sale sentences inside the switch`).toBeGreaterThan(0);
      expect(passSaleSentences(outside), `${page}: Event Pass sale sentences OUTSIDE the switch`).toEqual([]);
    }
  });
});

describe("help: the AI credits page says AI packs are not part of a sale", () => {
  it("the page says a sale on Seazn credit packs does not cover AI credit packs", () => {
    const text = saleBlocks(AI_PAGE).join("\n\n");
    expect(saleBlocks(AI_PAGE).length, "sale paragraphs on the AI page").toBeGreaterThan(0);
    expect(text).toMatch(/AI credit packs?/i);
    expect(text).toMatch(/does not (?:cover|apply)|not part of/i);
  });

  it("the AI pack checkout keeps the promotion-code box and carries no discounts, and no AI pack is a product on the switch", () => {
    const params = buildCreditPackCheckoutParams({ priceId: "price_ai", orgId: "org_1", packKey: "credits_10", credits: CREDIT_PACKS.credits_10.credits, returnUrl: "https://test.local/r" });
    expect(params.allow_promotion_codes).toBe(true);
    expect(params, "no discounts key").not.toHaveProperty("discounts");
    // The switch is exactly these three. The AI packs are not one of them, which is what credits.md says; a fourth product (an AI pack among them) fails here.
    expect([...DISCOUNT_PRODUCTS]).toEqual(["stream_credit_packs", "pro", "event_pass"]);
    expect(Object.keys(CREDIT_PACKS).length, "AI packs read").toBeGreaterThan(0);
  });
});

describe("help: 'a checkout that carries the sale has no promotion-code box' is what the real checkout builders do", () => {
  const RETURN_URL = "https://test.local/return";
  const builders: Record<string, (couponId: string | null) => ReturnType<typeof buildPassCheckoutParams>> = {
    event_pass: (discountCouponId) =>
      buildPassCheckoutParams({ priceId: "price_p", orgId: "org_1", competitionId: "comp_1", passKey: "event_pass", competitionName: "Cup", returnUrl: RETURN_URL, discountCouponId }),
    stream_credit_packs: (discountCouponId) =>
      buildRelayCheckoutParams({ priceId: "price_s", orgId: "org_1", pack: streamPack(1)!, returnUrl: RETURN_URL, discountCouponId }),
    pro: (discountCouponId) =>
      buildEmbeddedCheckoutParams({ priceId: "price_pro", orgId: "org_1", returnUrl: RETURN_URL, trialDays: 14, subscriptionId: "sub_1", discountCouponId }),
  };

  it("one builder per product on the switch, each: a coupon swaps the box for `discounts`, no coupon keeps the box", () => {
    expect(Object.keys(builders).sort()).toEqual([...DISCOUNT_PRODUCTS].sort());
    for (const [product, build] of Object.entries(builders)) {
      const on = build("coupon_sale");
      expect(on.discounts, `${product} carries the coupon`).toEqual([{ coupon: "coupon_sale" }]);
      expect(on, `${product} has no code box while the sale is on`).not.toHaveProperty("allow_promotion_codes");
      const off = build(null);
      expect(off.allow_promotion_codes, `${product} keeps the code box with no sale`).toBe(true);
      expect(off, `${product} carries no discounts with no sale`).not.toHaveProperty("discounts");
    }
  });
});

describe("help: 'a group that has never had Pro' is the predicate checkout uses", () => {
  it("a group with no trial stamp and no subscription gets the sale; one that trialled, or ever held a subscription, does not", () => {
    expect(proDiscountEligible({ trial_used_at: null, stripe_subscription_id: null })).toBe(true);
    expect(proDiscountEligible(null), "a brand-new group with no row yet").toBe(true);
    expect(proDiscountEligible({ trial_used_at: "2026-01-01T00:00:00Z", stripe_subscription_id: null }), "trialled, never paid").toBe(false);
    expect(proDiscountEligible({ trial_used_at: null, stripe_subscription_id: "sub_1" }), "lapsed payer, stamp cleared").toBe(false);
  });
});

describe("help: a price token prints a LIST price, and the paragraph says so", () => {
  it("every paragraph that prints a {{price:...}} token says they are list prices", () => {
    const pages = readdirSync(HELP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));
    const priced = pages.flatMap((page) => blocks(page).filter((b) => /\{\{price:/.test(b)).map((b) => ({ page, b })));
    console.info(`help-discount-sale: ${pages.length} pages read, ${priced.length} paragraphs print a price token`);
    expect(priced.length, "paragraphs with a price token").toBeGreaterThan(0);
    expect(priced.filter((x) => !/list prices?/i.test(x.b)).map((x) => x.page)).toEqual([]);
  });
});
