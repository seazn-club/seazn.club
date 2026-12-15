import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// prerender, not renderToStaticMarkup: the page nests async server components
// (MarketingNav awaits getCurrentUser), and the synchronous renderer cannot
// await those — it throws "a component suspended while responding to
// synchronous input".
import { prerender } from "react-dom/static";

// The home page used to redirect signed-in visitors to /dashboard, which made
// it unreachable once you had an account: no way to re-read the pitch, check
// what a prospect sees, or follow your own marketing link. These tests pin the
// page open for both states — a returning redirect would fail them loudly
// rather than quietly bouncing users again.
// Hoisted: vi.mock factories run before module-level consts initialise.
const { getCurrentUser, redirect, getUserOrgs, getActiveOrgId, preferredCurrency } = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getUserOrgs: vi.fn(async () => [] as { id: string; slug: string; role: string }[]),
  getActiveOrgId: vi.fn(async () => null as string | null),
  // The currency the app quotes: an org's subscription currency when one is named, else the visitor's own guess (cookie, Accept-Language).
  // Doubled at the module the page imports it from, so the REAL page and the REAL `viewerCurrency` run over it.
  preferredCurrency: vi.fn(async (orgId: string | null) => (orgId === "org-eur" ? "eur" : "usd")),
  redirect: vi.fn(() => {
    throw new Error("redirect() must not be called from the marketing home");
  }),
}));

// The discount switch (spec 2026-12-13): what the READ of the sale switches answers. Mocked at the seam the page imports it from;
// the real read and its strict decode are proven by lib/__tests__/discount-settings.test.ts. Every switch is off unless a case turns
// one on (and `afterEach` puts it back).
const sale = vi.hoisted(() => ({
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  fail: false,
}));
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    if (sale.fail) throw new Error("the database is down");
    return sale.discounts;
  },
}));

// next/font/google needs the Next build pipeline; the shell only uses the
// returned CSS-variable name.
vi.mock("next/font/google", () => ({
  Barlow_Condensed: () => ({ variable: "--mk-font-display", className: "" }),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser, getUserOrgs, getActiveOrgId }));
vi.mock("@/lib/currency-server", () => ({
  preferredCurrency,
  // The organisation's own subscription currency (#21): the euro organisation has one, every other has none.
  orgSubscriptionCurrency: async (orgId: string) => (orgId === "org-eur" ? "eur" : null),
}));
// The footer mounts the LocaleSwitcher, a client island using router hooks;
// stub them so this stays router-free (same approach as marketing-shell.test).
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    redirect,
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/en",
    useSearchParams: () => new URLSearchParams(),
  };
});

import HomePage from "../page";
import { formatMinor } from "@/lib/currency";
import { OWNER_PASS_PRICES } from "@/lib/__tests__/_owner-prices";
import { PRO_WAS_NOW_AT_50, PRO_FIRST_PAYMENT_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import enUi from "@/dictionaries/en/ui.json";
import enMarketing from "@/dictionaries/en/marketing.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

async function render(lang = "en"): Promise<string> {
  const element = await HomePage({ params: Promise.resolve({ lang }) });
  const { prelude } = await prerender(element);
  const reader = (prelude as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let html = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    html += decoder.decode(value, { stream: true });
  }
  return html;
}

// Without this the redirect spy carries calls between cases, so a case that
// asserts "not called" passes or fails depending on what ran before it. That
// only shows up when a redirect actually exists — i.e. exactly when the test is
// supposed to be catching one.
beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  sale.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
  sale.fail = false;
  getUserOrgs.mockResolvedValue([]);
  getActiveOrgId.mockResolvedValue(null);
});

describe("marketing home — signed in", () => {
  it("renders for a signed-in visitor instead of redirecting to the dashboard", async () => {
    getCurrentUser.mockResolvedValue({ id: "u1", email: "organiser@example.com" });
    const html = await render();
    expect(redirect).not.toHaveBeenCalled();
    // The hero's secondary CTA points at the console, not a signup form.
    expect(html).toContain('href="/dashboard"');
    expect(html).not.toContain('href="/login?tab=signup"');
  });

  it("still asks an anonymous visitor to create an account", async () => {
    getCurrentUser.mockResolvedValue(null);
    const html = await render();
    expect(redirect).not.toHaveBeenCalled();
    expect(html).toContain('href="/login?tab=signup"');
  });

  it("survives an auth lookup failure — the page is public, so it renders anyway", async () => {
    getCurrentUser.mockRejectedValue(new Error("session store down"));
    const html = await render();
    expect(html).toContain('href="/login?tab=signup"');
  });
});

// The home page's finale draws three ticket stubs. With the Event Pass on sale the pass stub (and only it) shows the struck list
// price, the sale price and the chip; every switch off, it is the plain price. This is the case that proves the page itself reads
// the switch and hands it to the stubs: `ticket-stubs.test.tsx` drives the component with the prop, and nothing else would notice
// a page that never passed it.
describe("marketing home — the Event Pass stub under the discount switch", () => {
  /** The three stubs' price lines, in order: community, pass, pro. */
  const priceLines = (html: string): string[] =>
    [...html.matchAll(/<p class="mk-display my-1 text-4xl[^>]*>[\s\S]*?<\/p>/g)].map((m) => m[0]);
  const textIn = (html: string, id: string): string => {
    const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
    if (!m) throw new Error(`no ${id} in ${html}`);
    return m[1]!;
  };
  /** What Stripe took off the pass at 50% in usd (Task 0: 2999 -> 1500 off). */
  const STRIPE_OFF_AT_50_USD = 1500;

  it("ON at 50%: the pass stub carries the struck list price, the sale price and the chip, and the other two stubs do not", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_test" } };
    const lines = priceLines(await render());
    expect(lines, "three stubs: community, pass, pro").toHaveLength(3);
    const pass = lines[1]!;
    expect(textIn(pass, "price-was")).toBe(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(textIn(pass, "price-now")).toBe(formatMinor(OWNER_PASS_PRICES.usd - STRIPE_OFF_AT_50_USD, "usd"));
    expect(textIn(pass, "discount-chip")).toBe((enUi as Record<string, string>)["discount.chip"]!.replace("{percent}", "50"));
    expect(textIn(pass, "discount-chip")).toBe("50% off");
    for (const other of [lines[0]!, lines[2]!]) {
      expect(other).not.toContain("discount-chip");
      expect(other).not.toContain("price-was");
    }
  });

  it("OFF: the pass stub is the plain list price, with no chip and no strike anywhere on the page", async () => {
    getCurrentUser.mockResolvedValue(null);
    const html = await render();
    const lines = priceLines(html);
    expect(lines, "the pass stub is there to be checked").toHaveLength(3);
    expect(lines[1]).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', 'data-testid="price-now"']) {
      expect(html, probe).not.toContain(probe);
    }
  });

  it("the sequence: on, then off again, is the OFF page again", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_test" } };
    expect(await render()).toContain('data-testid="discount-chip"');
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect(await render()).not.toContain('data-testid="discount-chip"');
  });

  it("another product's switch (Pro and the Seazn packs on) does not put the pass stub on sale", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = {
      stream_credit_packs: { percent: 50, couponId: "coupon_packs" },
      pro: { percent: 50, couponId: "coupon_pro", months: 1 },
      event_pass: null,
    };
    const html = await render();
    const lines = priceLines(html);
    expect(lines).toHaveLength(3);
    // The pass stub stays at its list price; the Pro stub (its own switch) is the one chip on the page, so the pair proves the pass stub
    // is the thing left alone, not that no stub is ever on sale.
    expect(lines[1]).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(lines[1]).not.toContain("discount-chip");
    expect(lines[2]).toContain("discount-chip");
    expect(html.match(/data-testid="discount-chip"/g)).toHaveLength(1);
  });

  it("a read that fails leaves the stub at its list price and the page standing", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.fail = true;
    const html = await render();
    expect(priceLines(html)[1]).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    expect(html).not.toContain('data-testid="discount-chip"');
    expect(html).toContain('href="/login?tab=signup"');
  });
});

// #21: the pass price on the home page is quoted in the currency the APP quotes (an organisation's subscription currency), not in the visitor's
// own guess. A signed-in visitor with an organisation is shown their org's currency; an anonymous visitor is shown the guess, exactly as before.
describe("marketing home — the pass stub is priced in the viewer's organisation's currency", () => {
  const passStub = (html: string): string => {
    const lines = [...html.matchAll(/<p class="mk-display my-1 text-4xl[^>]*>[\s\S]*?<\/p>/g)].map((m) => m[0]);
    expect(lines, "three stubs: community, pass, pro").toHaveLength(3);
    return lines[1]!;
  };

  it("a signed-in visitor whose organisation pays in euros is quoted the euro pass price, and an anonymous one the guess", async () => {
    getCurrentUser.mockResolvedValue({ id: "user-1" });
    getUserOrgs.mockResolvedValue([{ id: "org-eur", slug: "riverside", role: "owner" }]);
    getActiveOrgId.mockResolvedValue("org-eur");
    expect(passStub(await render())).toContain(formatMinor(OWNER_PASS_PRICES.eur, "eur"));
    getCurrentUser.mockResolvedValue(null);
    expect(passStub(await render()), "the anonymous visitor keeps the guess").toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
  });

  it("a signed-in visitor with no organisation yet is quoted the guess, not an empty org's currency", async () => {
    getCurrentUser.mockResolvedValue({ id: "user-1" });
    getUserOrgs.mockResolvedValue([]);
    expect(passStub(await render())).toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
  });
});

// The Pro stub (discount switch, Task 4). The home page is public, so there is no group to judge: every visitor is shown the sale, and the
// stub says who it is for ("for new subscribers"); checkout gives it only to a group that has never had Pro. The headline keeps its period
// (every price carries one, as the /pricing card's does) and the line under it says what is paid first and what follows.
describe("marketing home — the Pro stub under the discount switch", () => {
  const priceLines = (html: string): string[] =>
    [...html.matchAll(/<p class="mk-display my-1 text-4xl[^>]*>[\s\S]*?<\/p>/g)].map((m) => m[0]);
  const textIn = (html: string, id: string): string => {
    const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
    if (!m) throw new Error(`no ${id} in ${html}`);
    return m[1]!;
  };
  const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
  /** The Pro stub's sale block (the audience label, the first-payment sentence, the after-trial line), or null. */
  const saleBlock = (html: string): string | null => /<p data-pro-sale="true"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? null;
  const part = (block: string, attr: string): string => {
    const m = new RegExp(`${attr}="true"[^>]*>([^<]*)<`).exec(block);
    if (!m) throw new Error(`no ${attr} in ${block}`);
    return plain(m[1]!);
  };
  const proOn = (percent = 50, months = 1) => {
    sale.discounts = { stream_credit_packs: null, pro: { percent, couponId: "coupon_pro", months }, event_pass: null };
  };
  const UI: Record<string, Record<string, string>> = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as Record<string, Record<string, string>>;
  const [WAS, NOW] = PRO_WAS_NOW_AT_50.usd.monthly;
  const SENTENCE = PRO_FIRST_PAYMENT_AT_50.find(([c, i]) => c === "usd" && i === "monthly")![2];

  it("ON at 50%: the Pro stub carries the struck list price, the sale price, the chip and the audience; the other two stubs carry none of it", async () => {
    getCurrentUser.mockResolvedValue(null);
    proOn(50);
    const html = await render();
    const lines = priceLines(html);
    expect(lines, "three stubs: community, pass, pro").toHaveLength(3);
    const pro = lines[2]!;
    expect(textIn(pro, "price-was")).toBe(WAS);
    expect(textIn(pro, "price-now")).toBe(NOW);
    expect(textIn(pro, "discount-chip")).toBe("50% off");
    expect(plain(pro.replace(/<[^>]*>/g, "")), "the sale price carries the stub's own period, the one its list price prints").toContain(`${NOW}${enMarketing["home.stub.perMonth"]}`);
    for (const other of [lines[0]!, lines[1]!]) {
      expect(other).not.toContain("discount-chip");
      expect(other).not.toContain("price-was");
    }
    expect(lines[1], "the pass stub is still at its list price").toContain(formatMinor(OWNER_PASS_PRICES.usd, "usd"));
    const block = saleBlock(html);
    expect(block, "the sale block under the Pro price").not.toBeNull();
    expect(part(block!, "data-pro-sale-audience")).toBe(enUi["discount.newSubscribers"]);
    expect(part(block!, "data-pro-sale-audience")).toBe("for new subscribers");
    expect(part(block!, "data-pro-sale-line")).toBe(SENTENCE);
    expect(part(block!, "data-pro-sale-trial")).toBe(enUi["discount.afterTrial"]);
    expect(html.match(/data-pro-sale="true"/g), "one block, on the Pro stub only").toHaveLength(1);
    // The block keeps the bullet list's width (`w-40`: the ticket's tear line and ADMIT ONE sit to its right), and the two sentences are
    // separate blocks rather than one run-on line.
    expect(/<p data-pro-sale="true" class="[^"]*\bw-40\b/.test(html), "the sale paragraph is as narrow as the bullet list").toBe(true);
    for (const attr of ["data-pro-sale-line", "data-pro-sale-trial"]) {
      expect(new RegExp(`${attr}="true" class="[^"]*\\bblock\\b`).test(block!), `${attr} is its own block`).toBe(true);
    }
  });

  it("a three-month sale: the Pro stub's sentence names the count and its trial line names the yearly and the monthly case", async () => {
    getCurrentUser.mockResolvedValue(null);
    proOn(50, 3);
    const block = saleBlock(await render());
    expect(block, "the sale block under the Pro price").not.toBeNull();
    expect(part(block!, "data-pro-sale-line")).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(part(block!, "data-pro-sale-trial")).toBe(
      "The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.",
    );
  });

  it("OFF: the Pro stub is today's '$14.99/mo' with no chip, no strike and no sale block anywhere on the page", async () => {
    getCurrentUser.mockResolvedValue(null);
    const html = await render();
    const lines = priceLines(html);
    expect(lines, "the Pro stub is there to be checked").toHaveLength(3);
    expect(plain(lines[2]!.replace(/<[^>]*>/g, ""))).toBe(`${WAS}/mo`);
    for (const probe of ['data-testid="discount-chip"', 'data-testid="price-was"', 'data-testid="price-now"', "data-pro-sale", "for new subscribers"]) {
      expect(html, probe).not.toContain(probe);
    }
  });

  it("the sequence: on, then off again, is exactly the OFF page; a failed read is the OFF page too", async () => {
    getCurrentUser.mockResolvedValue(null);
    const off = await render();
    proOn(50);
    const during = await render();
    expect(during).not.toBe(off);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
    expect(await render()).toBe(off);
    proOn(50);
    sale.fail = true;
    expect(await render(), "a read that fails is no sale").toBe(off);
  });

  it("each product's switch is its own: the pass alone leaves the Pro stub at list, and both on put one chip on each of the two stubs", async () => {
    getCurrentUser.mockResolvedValue(null);
    sale.discounts = { stream_credit_packs: null, pro: null, event_pass: { percent: 50, couponId: "coupon_test" } };
    const passOnly = await render();
    expect(priceLines(passOnly)[2]).not.toContain("discount-chip");
    expect(passOnly).not.toContain("data-pro-sale");
    expect(priceLines(passOnly)[1]).toContain("discount-chip");
    sale.discounts = {
      stream_credit_packs: null,
      pro: { percent: 50, couponId: "coupon_pro", months: 1 },
      event_pass: { percent: 50, couponId: "coupon_test" },
    };
    const both = await render();
    const lines = priceLines(both);
    expect(lines[0]).not.toContain("discount-chip");
    expect(lines[1]).toContain("discount-chip");
    expect(lines[2]).toContain("discount-chip");
    expect(both.match(/data-testid="discount-chip"/g)).toHaveLength(2);
  });

  it("the percent is the stored one: 5 and 90 draw their own first-month prices (1499: 5 percent pays 1424, 90 percent pays 150)", async () => {
    getCurrentUser.mockResolvedValue(null);
    for (const [percent, now] of [[5, "$14.24"], [90, "$1.50"]] as const) {
      proOn(percent);
      const pro = priceLines(await render())[2]!;
      expect(textIn(pro, "price-was"), `${percent}% was`).toBe(WAS);
      expect(textIn(pro, "price-now"), `${percent}% now`).toBe(now);
      expect(textIn(pro, "discount-chip"), `${percent}% chip`).toBe(`${percent}% off`);
    }
  });

  it("a signed-in visitor sees the same stub: the page is public and reads no group", async () => {
    getCurrentUser.mockResolvedValue({ id: "user-1", email: "organiser@example.com" });
    proOn(50);
    const html = await render();
    expect(textIn(priceLines(html)[2]!, "price-now")).toBe(NOW);
    expect(saleBlock(html)).not.toBeNull();
  });

  it("every language: the chip, the audience, the sentence and the after-trial line come from that language's dictionary (four distinct audiences)", async () => {
    getCurrentUser.mockResolvedValue(null);
    proOn(50);
    const audiences = new Set<string>();
    for (const lang of ["en", "es", "fr", "nl"]) {
      const d = UI[lang]!;
      const html = await render(lang);
      const block = saleBlock(html);
      expect(block, `${lang}: the sale block`).not.toBeNull();
      expect(part(block!, "data-pro-sale-audience"), `${lang} audience`).toBe(d["discount.newSubscribers"]);
      expect(part(block!, "data-pro-sale-line"), `${lang} sentence`).toBe(
        d["discount.proFirstMonth"]!.replace("{first}", NOW).replace("{then}", WAS),
      );
      expect(part(block!, "data-pro-sale-trial"), `${lang} after trial`).toBe(d["discount.afterTrial"]);
      expect(textIn(priceLines(html)[2]!, "discount-chip"), `${lang} chip`).toBe(d["discount.chip"]!.replace("{percent}", "50"));
      expect(plain(html), `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      audiences.add(part(block!, "data-pro-sale-audience"));
    }
    expect(audiences.size, "four languages, four audiences").toBe(4);
  });
});
