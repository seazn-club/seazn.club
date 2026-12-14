// Help follows the sale switch (discount switch plan 2026-12-14, Task 7). Staff can put Seazn credit packs, the Pro subscription and the
// Event Pass on a percentage sale: it applies at checkout on its own, the price a buyer is shown is the price charged, and the
// checkout's promotion-code box is gone while a sale is on. Help pages that sell one of these say so, and the one page that does NOT
// sell any of them on the switch (AI credits) says that instead.
//
// What the copy is pinned to:
//  - the PRODUCT LIST is `DISCOUNT_PRODUCTS`, read from the engine's own declaration. A fourth product added to the switch fails the
//    registry test here until a page is named for it.
//  - "the checkout has no promotion-code box" is pinned to the REAL builders (`buildPassCheckoutParams`, `buildRelayCheckoutParams`,
//    `buildEmbeddedCheckoutParams`): fed a sale coupon they drop `allow_promotion_codes` and carry `discounts`, and fed none they keep
//    the box. The AI pack builder takes no coupon and keeps the box, which is what credits.md says.
//  - "a group that has never had Pro" is pinned to `proDiscountEligible`, the one predicate the shown price and the coupon both read.
//  - the screen's own sentence, "The discount applies to your first payment, after your trial.", is read from the `ui` dictionary,
//    not typed here, so a reworded screen moves this test with it.
//  - NO figure is typed on a sale paragraph: no digit at all, so no percentage and no price (price tokens print LIST prices).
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
const PRICE_SHOWN_IS_PAID = /price shown (?:is|here is) the price you pay/i;
const NO_CODE_BOX = /no promotion-code box/i;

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
  });

  it("no sale paragraph on any page types a figure: no percentage, no price, no digit", () => {
    const pages = [...new Set([...Object.values(SALE_PAGES).flat(), AI_PAGE])];
    let checked = 0;
    for (const page of pages) {
      for (const b of saleBlocks(page)) {
        checked += 1;
        expect(b, `${page}: ${b.slice(0, 60)}`).not.toMatch(/\d/);
      }
    }
    expect(checked, "sale paragraphs checked").toBeGreaterThanOrEqual(pages.length);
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
    }
    // The screen's own sentence is quoted on the Pro-buying page (bold after "says", which help-billing-ui-quotes checks against the dictionary), verbatim from the dictionary.
    const trialLine = UI["discount.afterTrial"];
    expect(trialLine, "the dictionary line exists").toBeTruthy();
    expect(readFileSync(join(HELP, "billing/change-plan.md"), "utf8")).toContain(`**${trialLine}**`);
  });

  it("the Event Pass paragraphs sit inside the on-sale switch, so a page without a pass never mentions one", () => {
    for (const page of ["billing/buy-an-event-pass.md", "billing/plans.md"]) {
      const text = readFileSync(join(HELP, page), "utf8");
      const inside = [...text.matchAll(/\{\{#onsale event_pass\}\}([\s\S]*?)\{\{\/onsale\}\}/g)].map((m) => m[1]!).join("\n");
      const passSale = saleBlocks(page).filter((b) => /Event Pass/.test(b));
      expect(passSale.length, `${page} has an Event Pass sale paragraph`).toBeGreaterThan(0);
      // Every sentence of those paragraphs that names the Event Pass and the sale is inside the switch (the switch's own markers are not prose).
      let checked = 0;
      for (const b of passSale) {
        for (const raw of b.split(/(?<=[.!?])\s+/)) {
          const s = raw.replace(/\{\{[#/]onsale event_pass\}\}/g, "").trim().replace(/^- /, "");
          if (!/Event Pass/.test(s) || !/\bsale\b/i.test(s)) continue;
          checked += 1;
          expect(inside, `${page}: ${s.slice(0, 70)}`).toContain(s);
        }
      }
      expect(checked, `${page}: Event Pass sale sentences checked`).toBeGreaterThan(0);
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

  it("the AI pack checkout takes no sale coupon and keeps the promotion-code box, even when handed one", () => {
    const base = { priceId: "price_ai", orgId: "org_1", packKey: "credits_10", credits: CREDIT_PACKS.credits_10.credits, returnUrl: "https://test.local/r" };
    const plain = buildCreditPackCheckoutParams(base);
    const handed = buildCreditPackCheckoutParams({ ...base, discountCouponId: "coupon_x" } as never);
    for (const params of [plain, handed]) {
      expect(params.allow_promotion_codes).toBe(true);
      expect(params, "no discounts key").not.toHaveProperty("discounts");
    }
  });
});

describe("help: 'no promotion-code box while a sale runs' is what the real checkout builders do", () => {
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
