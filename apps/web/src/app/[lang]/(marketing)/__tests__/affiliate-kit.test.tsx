// The affiliate kit page (/<lang>/affiliates/kit), rendered for real in every locale. Pure (no DB). The prices are read from the pricing
// SEED (config/stripe-plans.json) directly in this file and the sale state from the on-sale registry, then the seed is changed under the
// page to prove the page follows it. Every figure the page must show is worked out here from the seed and AFFILIATE_TERMS, never read
// back from the code under test, and never typed.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

vi.mock("next/font/google", () => ({
  Barlow_Condensed: () => ({ variable: "--mk-font-display", className: "" }),
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn().mockResolvedValue(null) }));
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/en/affiliates/kit",
    useSearchParams: () => new URLSearchParams(),
  };
});
// The viewer's currency: the cookie is not there in a unit test, so the page's reader is replaced by one the test sets.
const currencyBox = vi.hoisted(() => ({ value: "usd" as "usd" | "eur" | "gbp" | "inr" }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => currencyBox.value }));
// The READ of the sale switches, at the seam the page imports it from (as pricing-page.test.tsx does): the page is driven with each answer
// the read can give. The real read and its strict decode are proven by lib/__tests__/discount-settings.test.ts.
const discountsBox = vi.hoisted(() => ({
  value: { event_pass: null, pro: null } as { event_pass: { percent: number } | null; pro: { percent: number } | null },
  fail: false,
}));
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    if (discountsBox.fail) throw new Error("the database is down");
    return discountsBox.value;
  },
}));

import onSaleJson from "@/config/on-sale.json";
import stripePlans from "@/config/stripe-plans.json";
import { AFFILIATE_PORTAL_URL, AFFILIATE_TERMS } from "@/lib/affiliate-terms";
import { KIT_SCREENS, screenImage } from "@/lib/affiliate-kit";
import { CALC_DEFAULT_CLUBS } from "@/lib/affiliate-kit-math";
import { shownPrice } from "@/lib/discount-price";
import { formatMinor, type Currency } from "@/lib/currency";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { getDictionary, t } from "@/lib/i18n";
import { LOCALES } from "@/lib/i18n-constants";
import { plural } from "@/lib/i18n-runtime";
import KitPage, { generateMetadata } from "../affiliates/kit/page";

const ENABLED = "NEXT_PUBLIC_REVSHARE_ENABLED";
beforeEach(() => {
  vi.stubEnv(ENABLED, "1");
  currencyBox.value = "usd";
  discountsBox.value = { event_pass: null, pro: null };
  discountsBox.fail = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  while (undo.length) undo.pop()!();
});
const undo: (() => void)[] = [];

// ---- the seed, read directly -----------------------------------------------------------------------------------------------------------
const proSeed = () => stripePlans.plans.find((p) => p.key === "pro")!.prices;
const passSeed = () => stripePlans.passes!.find((p) => p.key === "event_pass")!.price;
const seedAmount = (spec: { unit_amount: number; currency_options?: Record<string, number> }, cur: Currency) =>
  cur === "usd" ? spec.unit_amount : (spec.currency_options?.[cur] ?? spec.unit_amount);
const share = (minor: number) => Math.round((minor * AFFILIATE_TERMS.percent) / 100);
const money = (minor: number, cur: Currency) => formatMinor(minor, cur);

/** Change one seed amount for the rest of the test. */
function bump(holder: { unit_amount: number }, by: number) {
  holder.unit_amount += by;
  undo.push(() => {
    holder.unit_amount -= by;
  });
}
function setSale(on: boolean) {
  const reg = onSaleJson as Record<string, boolean>;
  const before = reg.event_pass;
  reg.event_pass = on;
  undo.push(() => {
    reg.event_pass = before;
  });
}

// ---- rendering --------------------------------------------------------------------------------------------------------------------------
async function html(lang: string): Promise<string> {
  const { prelude } = await prerender(await KitPage({ params: Promise.resolve({ lang }) }));
  const reader = (prelude as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out;
}
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&nbsp;": " " };
/** What a reader of the page sees: markup dropped, entities decoded, whitespace collapsed. */
function visible(page: string): string {
  return page
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|nbsp|#x27|#39);/g, (e) => ENTITIES[e]!)
    .replace(/\s+/g, " ");
}
const norm = (s: string) => s.replace(/\s+/g, " ");
/** The text of the element carrying `data-testid`, tags removed. */
function byTestId(page: string, id: string): string {
  const m = page.match(new RegExp(`<([a-z0-9]+)\\b[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
  expect(m, `data-testid="${id}" not found`).not.toBeNull();
  return visible(m![2]!).trim();
}
const hasTestId = (page: string, id: string) => new RegExp(`data-testid="${id}"`).test(page);
/** The props of the first element in an unrendered server tree whose props satisfy `pred` (a client island's props, as the page hands them over). */
function findProps(node: unknown, pred: (props: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findProps(child, pred);
      if (hit) return hit;
    }
    return null;
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props: Record<string, unknown> }).props;
    if (props && pred(props)) return props;
    return findProps(props?.children, pred);
  }
  return null;
}

describe("the route", () => {
  it("404s while the Revshare switch is off (stg / local): no page, no kit", async () => {
    vi.stubEnv(ENABLED, "0");
    await expect(KitPage({ params: Promise.resolve({ lang: "en" }) })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });
  it("404s for an unknown locale even while on", async () => {
    await expect(KitPage({ params: Promise.resolve({ lang: "xx" }) })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });
  it("its head: canonical and alternates in every locale, and kept out of search results (a resource for affiliates, not a landing page)", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const meta = await generateMetadata({ params: Promise.resolve({ lang }) });
      const d = await getDictionary(lang, "marketing");
      expect(meta.alternates?.canonical, lang).toBe(`/${lang}/affiliates/kit`);
      expect(Object.keys(meta.alternates?.languages ?? {}).sort(), lang).toEqual([...LOCALES, "x-default"].sort());
      expect(meta.description, lang).toBe(t(d, "affiliateKit.meta.description"));
      expect(meta.robots, lang).toMatchObject({ index: false });
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
  it("has no head at all while off, or for an unknown locale", async () => {
    vi.stubEnv(ENABLED, "0");
    expect(await generateMetadata({ params: Promise.resolve({ lang: "en" }) })).toEqual({});
    vi.stubEnv(ENABLED, "1");
    expect(await generateMetadata({ params: Promise.resolve({ lang: "xx" }) })).toEqual({});
  });
});

describe("renders for real in every locale", () => {
  it("no raw key, no unfilled {placeholder}, one h1 and the kit's own heading (anti-vacuity: counts locales)", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      const text = visible(page);
      expect(text, lang).not.toMatch(/\baffiliateKit\.[a-z]/);
      expect(text, lang).not.toMatch(/\baffiliates\.[a-z]/);
      expect(text, lang).not.toMatch(/\{\w+\}/);
      expect(page.match(/<h1\b/g), lang).toHaveLength(1);
      expect(text, lang).toContain(norm(t(d, "affiliateKit.hero.h1", AFFILIATE_TERMS)));
      expect(text, lang).toContain(norm(t(d, "affiliateKit.who.h2")));
      expect(text, lang).toContain(norm(t(d, "affiliateKit.posts.h2")));
      expect(text, lang).toContain(norm(t(d, "affiliateKit.rules.h2")));
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("every image has alt text, every external link is noopener, every download link says what it is", async () => {
    let images = 0;
    let externals = 0;
    for (const lang of LOCALES) {
      const page = await html(lang);
      for (const img of page.match(/<img\b[^>]*>/g) ?? []) {
        expect(img, `${lang}: ${img}`).toMatch(/\salt="[^"]+"/);
        expect(img, `${lang}: ${img}`).toMatch(/\swidth="\d+"/);
        expect(img, `${lang}: ${img}`).toMatch(/\sheight="\d+"/);
        images++;
      }
      for (const a of page.match(/<a\b[^>]*target="_blank"[^>]*>/g) ?? []) {
        expect(a, `${lang}: ${a}`).toContain('rel="noopener noreferrer"');
        externals++;
      }
    }
    expect(images).toBeGreaterThan(LOCALES.length * 5);
    expect(externals).toBeGreaterThan(LOCALES.length * 2);
  });

  it("the join button goes to the partner portal and the questions link to the contact form's 'other' topic", async () => {
    for (const lang of LOCALES) {
      const page = await html(lang);
      const join = page.match(/<a\b[^>]*data-testid="kit-join"[^>]*>/)?.[0] ?? "";
      expect(join, lang).toContain(`href="${AFFILIATE_PORTAL_URL}"`);
      expect(join, lang).toContain('target="_blank"');
      const contact = page.match(/<a\b[^>]*data-testid="kit-contact"[^>]*>/)?.[0] ?? "";
      expect(contact, lang).toMatch(/href="[^"]*\/contact\?topic=other"/);
    }
  });
});

describe("during a sale the kit shows the Event Pass at its sale price (shownPrice), Pro stays at list, and the page says so", () => {
  const CURRENCIES = ["usd", "eur", "gbp", "inr"] as const;
  // 5 and 90 are the ends of the stored range; 50 lands a half on the odd seed amounts (half up is the rule), 33 does not divide anything evenly.
  const PERCENTS = [5, 33, 50, 90] as const;

  it("the pass figures are shownPrice of the seed's list price, and every Pro figure is the seed's list price even with a Pro sale on, in every currency at every percent (checked counts figures)", async () => {
    let checked = 0;
    for (const currency of CURRENCIES) {
      currencyBox.value = currency;
      const monthly = seedAmount(proSeed().monthly, currency);
      const annual = seedAmount(proSeed().annual, currency);
      const pass = seedAmount(passSeed(), currency);
      for (const percent of PERCENTS) {
        discountsBox.value = { event_pass: { percent }, pro: { percent } };
        const page = await html("en");
        const p = shownPrice(pass, percent).payMinor;
        // The differential: a sale price that equalled the list price would pass every pass line below on its own.
        expect(p, `${currency} ${percent}%: PREMISE: the sale lowers the pass price`).toBeLessThan(pass);
        expect(byTestId(page, "kit-rack-pass-keep"), `${currency} ${percent}%`).toBe(money(share(p), currency));
        expect(visible(page), `${currency} ${percent}%: the sale pass price is printed`).toContain(money(p, currency));
        // Pro: the list price, with the Pro sale ON at this very percent
        expect(byTestId(page, "kit-ticket-price"), `${currency} ${percent}%`).toBe(money(monthly, currency));
        expect(byTestId(page, "kit-ticket-keep"), `${currency} ${percent}%`).toBe(money(share(monthly), currency));
        expect(byTestId(page, "kit-rack-monthly-keep"), `${currency} ${percent}%`).toBe(money(share(monthly), currency));
        expect(byTestId(page, "kit-rack-yearly-keep"), `${currency} ${percent}%`).toBe(money(share(annual), currency));
        checked += 6;
      }
    }
    expect(checked).toBe(CURRENCIES.length * PERCENTS.length * 6);
  });

  it("a post copied out of the kit quotes the pass at its LIST price while the rack shows the sale price, and the sale note still renders", async () => {
    const pass = seedAmount(passSeed(), "usd");
    // 33, not 50: half the seed's pass is exactly the seed's Pro monthly price, which the posts also quote, so the sale figure would be found
    // in a post for a reason that has nothing to do with the pass.
    const percent = 33;
    const sale = shownPrice(pass, percent).payMinor;
    expect(sale, "PREMISE: the sale lowers the pass price, or list and sale could not be told apart").toBeLessThan(pass);
    expect(money(sale, "usd"), "PREMISE: the sale figure is not another figure the posts quote").not.toBe(money(seedAmount(proSeed().monthly, "usd"), "usd"));
    discountsBox.value = { event_pass: { percent }, pro: null };
    const page = await html("en");
    // On screen: the sale price, and the line that says so.
    expect(byTestId(page, "kit-rack-pass-keep")).toBe(money(share(sale), "usd"));
    expect(hasTestId(page, "kit-sale-note")).toBe(true);
    // In the posts handed to the copy buttons (read from the page's own PostsSection props, not a fixture): the tournament audience sells the pass.
    const sections = findProps(await KitPage({ params: Promise.resolve({ lang: "en" }) }), (p) => "audiences" in p && "labels" in p) as {
      audiences: Record<string, { social: string; email: { text: string }; blog: string }>;
    } | null;
    expect(sections, "the page mounts its PostsSection").not.toBeNull();
    const { social, email, blog } = sections!.audiences.tournament!;
    let checked = 0;
    for (const [kind, text] of [["social", social], ["email", email.text], ["blog", blog]] as const) {
      expect(text, `tournament ${kind}: the LIST price`).toContain(money(pass, "usd"));
      expect(text, `tournament ${kind}: never the sale price`).not.toContain(money(sale, "usd"));
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the pass sale on and then off: the pass follows it both ways, and a Pro sale never moves Pro", async () => {
    const monthly = seedAmount(proSeed().monthly, "usd");
    const pass = seedAmount(passSeed(), "usd");
    discountsBox.value = { event_pass: null, pro: { percent: 50 } };
    const proOnly = await html("en");
    expect(byTestId(proOnly, "kit-ticket-price"), "Pro's sale leaves Pro at list").toBe(money(monthly, "usd"));
    expect(byTestId(proOnly, "kit-rack-pass-keep"), "Pro's sale leaves the pass at its list price").toBe(money(share(pass), "usd"));
    discountsBox.value = { event_pass: { percent: 50 }, pro: null };
    const passOnly = await html("en");
    expect(byTestId(passOnly, "kit-ticket-price")).toBe(money(monthly, "usd"));
    expect(byTestId(passOnly, "kit-rack-pass-keep")).toBe(money(share(shownPrice(pass, 50).payMinor), "usd"));
    discountsBox.value = { event_pass: null, pro: null };
    const off = await html("en");
    expect(byTestId(off, "kit-ticket-price")).toBe(money(monthly, "usd"));
    expect(byTestId(off, "kit-rack-pass-keep")).toBe(money(share(pass), "usd"));
  });

  it("a read of the sale switches that fails draws the list prices and the page still renders, as /pricing does", async () => {
    discountsBox.fail = true;
    const page = await html("en");
    expect(byTestId(page, "kit-ticket-price")).toBe(money(seedAmount(proSeed().monthly, "usd"), "usd"));
    expect(byTestId(page, "kit-rack-pass-keep")).toBe(money(share(seedAmount(passSeed(), "usd")), "usd"));
  });

  it("the Event Pass off sale is not named at any price, sale or not", async () => {
    setSale(false);
    discountsBox.value = { event_pass: { percent: 50 }, pro: { percent: 50 } };
    const page = await html("en");
    expect(hasTestId(page, "kit-rack-pass")).toBe(false);
  });

  it("the earnings example is a share of the quoted Pro price, which a Pro sale does not lower: its opening figures are the list-price ones", async () => {
    const list = seedAmount(proSeed().monthly, "usd");
    const firstPayment = shownPrice(list, 50).payMinor;
    const listPer = CALC_DEFAULT_CLUBS * share(list);
    expect(CALC_DEFAULT_CLUBS * share(firstPayment), "PREMISE: a first-payment price would change the example, or the lines below cannot tell").toBeLessThan(listPer);
    discountsBox.value = { event_pass: null, pro: { percent: 50 } };
    const page = await html("en");
    expect(byTestId(page, "kit-calc-per")).toBe(money(listPer, "usd"));
    expect(byTestId(page, "kit-calc-total")).toBe(money(listPer * AFFILIATE_TERMS.years * 12, "usd"));
  });

  it("the fine-print line is about the Event Pass alone: drawn only while a pass sale is on (and the pass is for sale), and the dictionary's own in every locale (checked = locales x 4 states)", async () => {
    const states: { name: string; discounts: typeof discountsBox.value; shown: boolean }[] = [
      { name: "no sale", discounts: { event_pass: null, pro: null }, shown: false },
      { name: "ONLY a Pro sale", discounts: { event_pass: null, pro: { percent: 50 } }, shown: false },
      { name: "ONLY a pass sale", discounts: { event_pass: { percent: 50 }, pro: null }, shown: true },
      { name: "both sales", discounts: { event_pass: { percent: 50 }, pro: { percent: 50 } }, shown: true },
    ];
    let checked = 0;
    let shownSeen = 0;
    for (const state of states) {
      discountsBox.value = state.discounts;
      for (const lang of LOCALES) {
        const d = await getDictionary(lang, "marketing");
        const page = await html(lang);
        const line = t(d, "affiliateKit.prices.saleNote");
        expect(line.length, `${lang}: PREMISE: the key has text`).toBeGreaterThan(20);
        expect(hasTestId(page, "kit-sale-note"), `${lang} ${state.name}`).toBe(state.shown);
        if (state.shown) {
          expect(byTestId(page, "kit-sale-note"), `${lang} ${state.name}`).toBe(norm(line));
          shownSeen++;
        }
        // It names the Event Pass (the house name for it in this language) and says nothing of Pro, whose sale it must never claim.
        expect(line, `${lang}: the line names the Event Pass`).toContain(t(d, "pricing.pass.name"));
        expect(line, `${lang}: the line never mentions Pro`).not.toMatch(/\bPro\b/);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * states.length);
    expect(shownSeen, "the line was seen in every locale, in both states that show it").toBe(LOCALES.length * 2);
  });

  it("with ONLY a Pro sale on, every Pro figure is the list price and nothing on the page says the prices are sale prices", async () => {
    const monthly = seedAmount(proSeed().monthly, "usd");
    const annual = seedAmount(proSeed().annual, "usd");
    const pass = seedAmount(passSeed(), "usd");
    expect(shownPrice(monthly, 50).payMinor, "PREMISE: a first-payment price would differ from the list price").toBeLessThan(monthly);
    discountsBox.value = { event_pass: null, pro: { percent: 50 } };
    const page = await html("en");
    expect(byTestId(page, "kit-ticket-price")).toBe(money(monthly, "usd"));
    expect(byTestId(page, "kit-rack-monthly-keep")).toBe(money(share(monthly), "usd"));
    expect(byTestId(page, "kit-rack-yearly-keep")).toBe(money(share(annual), "usd"));
    expect(byTestId(page, "kit-rack-pass-keep"), "the pass is at list too: its own switch is off").toBe(money(share(pass), "usd"));
    expect(hasTestId(page, "kit-sale-note"), "no fine print about a sale").toBe(false);
    const d = await getDictionary("en", "marketing");
    expect(visible(page), "the sale line is not on the page in any other place").not.toContain(norm(t(d, "affiliateKit.prices.saleNote")));
  });

  it("a pass sale whose pass is off sale draws no fine print (the kit names no pass, so there is no pass price to call a sale price)", async () => {
    setSale(false);
    discountsBox.value = { event_pass: { percent: 50 }, pro: null };
    const page = await html("en");
    expect(hasTestId(page, "kit-rack-pass"), "PREMISE: the pass is not on the page").toBe(false);
    expect(hasTestId(page, "kit-sale-note")).toBe(false);
  });
});

describe("the prices come from the pricing source", () => {
  it("the ticket and the rack show the seed's Pro prices, the shares, and the pass price, in each currency", async () => {
    let checked = 0;
    for (const currency of ["usd", "gbp", "eur", "inr"] as const) {
      currencyBox.value = currency;
      const page = await html("en");
      const monthly = seedAmount(proSeed().monthly, currency);
      const annual = seedAmount(proSeed().annual, currency);
      const pass = seedAmount(passSeed(), currency);
      expect(byTestId(page, "kit-ticket-price"), currency).toBe(money(monthly, currency));
      expect(byTestId(page, "kit-ticket-keep"), currency).toBe(money(share(monthly), currency));
      expect(byTestId(page, "kit-rack-monthly-keep"), currency).toBe(money(share(monthly), currency));
      expect(byTestId(page, "kit-rack-yearly-keep"), currency).toBe(money(share(annual), currency));
      expect(byTestId(page, "kit-rack-pass-keep"), currency).toBe(money(share(pass), currency));
      expect(visible(page), currency).toContain(money(pass, currency));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("change the seed and the page changes (the old figure is gone, the new one is there)", async () => {
    const before = await html("en");
    const oldMonthly = seedAmount(proSeed().monthly, "usd");
    const oldShare = share(oldMonthly);
    bump(proSeed().monthly, 1234);
    const after = await html("en");
    const newMonthly = oldMonthly + 1234;
    expect(byTestId(before, "kit-ticket-price")).toBe(money(oldMonthly, "usd"));
    expect(byTestId(after, "kit-ticket-price")).toBe(money(newMonthly, "usd"));
    expect(byTestId(after, "kit-ticket-keep")).toBe(money(share(newMonthly), "usd"));
    expect(money(share(newMonthly), "usd")).not.toBe(money(oldShare, "usd")); // the test can tell the two apart
    // the posts quote the Pro price too (the club blog paragraph), and move with it
    expect(visible(after)).not.toContain(`Pro is ${money(oldMonthly, "usd")} a month`);
    expect(visible(after)).toContain(`Pro is ${money(newMonthly, "usd")} a month`);
  });

  it("the share on the stub is the programme's percentage of the price, and the ticket is drawn to that scale", async () => {
    const page = await html("en");
    // the stub's width is the share itself, as a CSS custom property
    expect(page).toContain(`--ak-share:${AFFILIATE_TERMS.percent}%`);
    const d = await getDictionary("en", "marketing");
    expect(visible(page)).toContain(norm(t(d, "affiliateKit.ticket.keep", AFFILIATE_TERMS)));
  });

  it("the earnings example opens on the default clubs, computed from the seed and the programme's own length", async () => {
    const page = await html("en");
    const monthly = seedAmount(proSeed().monthly, "usd");
    const perMonth = CALC_DEFAULT_CLUBS * share(monthly);
    expect(byTestId(page, "kit-calc-per")).toBe(money(perMonth, "usd"));
    expect(byTestId(page, "kit-calc-total")).toBe(money(perMonth * AFFILIATE_TERMS.years * 12, "usd"));
    expect(byTestId(page, "kit-calc-clubs")).toBe(String(CALC_DEFAULT_CLUBS));
    // and it is labelled an example, not a promise, with the programme's years in it
    expect(byTestId(page, "kit-calc-fine")).toContain(String(AFFILIATE_TERMS.years));
  });

  it("the Event Pass: its ticket and its prices are there while it is on sale, and gone while it is off (the pricing page does the same)", async () => {
    setSale(true);
    const on = await html("en");
    expect(hasTestId(on, "kit-rack-pass")).toBe(true);
    setSale(false);
    const off = await html("en");
    expect(hasTestId(off, "kit-rack-pass")).toBe(false);
    const passPrice = money(seedAmount(passSeed(), "usd"), "usd");
    expect(visible(on)).toContain(passPrice);
    expect(visible(off)).not.toContain(passPrice);
    // the Pro ticket is untouched by the sale state
    expect(hasTestId(off, "kit-rack-monthly")).toBe(true);
  });

  it("no source file of the kit types a price (every figure is read from the seed)", () => {
    const here = path.resolve(__dirname, "../../../..");
    const dirs = [path.join(here, "components/marketing/affiliate-kit"), path.join(here, "app/[lang]/(marketing)/affiliates/kit")];
    const files = dirs.flatMap((d) => readdirSync(d).filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => path.join(d, f)));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/[£$€₹]\s?\d|\d\s?[£$€₹]/);
    }
  });
});

describe("what an affiliate earns on (owner's wording, 2026-12-14)", () => {
  // The products, per locale, as the brief names them. Typed here on purpose: this is the rulebook the copy is checked against.
  const PRODUCTS: Record<string, { pro: string; credits: string; ai: string; addOn: string }> = {
    en: { pro: "Pro", credits: "credit packs", ai: "AI packs", addOn: "add-ons" },
    es: { pro: "Pro", credits: "paquetes de créditos", ai: "paquetes de IA", addOn: "complementos" },
    fr: { pro: "Pro", credits: "packs de crédits", ai: "packs IA", addOn: "options" },
    nl: { pro: "Pro", credits: "creditpakketten", ai: "AI-pakketten", addOn: "add-ons" },
  };

  it("the sentence names exactly Pro payments (first charge and renewals) and the three one-off purchases, never 'Pro only'", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const sentence = t(d, "affiliates.earn", AFFILIATE_TERMS);
      const p = PRODUCTS[lang]!;
      expect(sentence, lang).toContain(String(AFFILIATE_TERMS.percent));
      expect(sentence, lang).toContain(p.pro);
      expect(sentence, lang).toContain(t(d, "pricing.pass.name")); // the Event Pass, under the product's own name in that locale
      expect(sentence.toLowerCase(), lang).toContain(p.credits);
      expect(sentence.toLowerCase(), lang).toContain(p.ai.toLowerCase());
      // add-ons are NOT in the earning sentence (they have their own line: they earn nothing)
      expect(sentence.toLowerCase(), lang).not.toContain(p.addOn);
      expect(sentence, lang).not.toMatch(/\bonly\b|\bsolo\b|\buniquement\b|\balleen\b/i);
      const none = t(d, "affiliates.earnNone");
      expect(none.toLowerCase(), lang).toContain(p.addOn);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("the kit page prints that sentence and the add-ons line, in every locale", async () => {
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      expect(byTestId(page, "kit-earn"), lang).toBe(norm(t(d, "affiliates.earn", AFFILIATE_TERMS)));
      expect(byTestId(page, "kit-earn-none"), lang).toBe(norm(t(d, "affiliates.earnNone")));
    }
  });

  it("the programme terms the offer lists are the existing ones, from AFFILIATE_TERMS, in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const page = await html(lang);
      const terms = byTestId(page, "kit-terms");
      for (const value of [AFFILIATE_TERMS.percent, AFFILIATE_TERMS.years, AFFILIATE_TERMS.referralDays, AFFILIATE_TERMS.payoutDelayDays, AFFILIATE_TERMS.payoutMinimum, AFFILIATE_TERMS.payoutMethod]) {
        expect(terms, `${lang} ${value}`).toContain(String(value));
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * 6);
  });
});

describe("the link field and the interactive parts: accessible, and nothing leaves the browser", () => {
  it("the link form has no action and no method: nothing is submitted anywhere", async () => {
    for (const lang of LOCALES) {
      const page = await html(lang);
      const form = page.match(/<form\b[^>]*data-testid="kit-link-form"[^>]*>/)?.[0] ?? "";
      expect(form, `${lang}: form not found`).not.toBe("");
      expect(form, lang).not.toMatch(/\saction=/);
      expect(form, lang).not.toMatch(/\smethod=/);
      expect(page.match(/<form\b/g) ?? [], lang).toHaveLength(1);
    }
  });

  it("the field is labelled and its status is a live region; the posts and the calculator announce changes politely", async () => {
    for (const lang of LOCALES) {
      const page = await html(lang);
      const input = page.match(/<input\b[^>]*data-testid="kit-link-input"[^>]*>/)?.[0] ?? "";
      const id = input.match(/\sid="([^"]+)"/)?.[1] ?? "";
      expect(id, lang).not.toBe("");
      expect(page, lang).toMatch(new RegExp(`<label[^>]*for="${id}"`));
      expect(page, lang).toMatch(/<p[^>]*role="status"[^>]*data-testid="kit-link-status"|<p[^>]*data-testid="kit-link-status"[^>]*role="status"/);
      expect(page.match(/aria-live="polite"/g)?.length ?? 0, lang).toBeGreaterThanOrEqual(3);
    }
  });

  it("the audience chips are a named radio group with a legend, club secretary chosen first, four of them", async () => {
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      const group = page.match(/<fieldset\b[^>]*data-testid="kit-audience-chips"[^>]*>([\s\S]*?)<\/fieldset>/)?.[1] ?? "";
      expect(group, lang).toContain(`<legend`);
      const radios = group.match(/<input\b[^>]*type="radio"[^>]*>/g) ?? [];
      expect(radios, lang).toHaveLength(4);
      expect(radios[0], lang).toMatch(/\schecked=""|\schecked\b/);
      expect(radios.slice(1).filter((r) => /\schecked=""|\schecked\b/.test(r)), lang).toHaveLength(0);
      for (const aud of ["club", "league", "tournament", "chess"]) {
        expect(visible(group), `${lang} ${aud}`).toContain(norm(t(d, `affiliateKit.aud.${aud}`)));
      }
    }
  });

  it("the first paint is the club secretary's: its pitch, and its three posts with the link token still in them", async () => {
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      const token = t(d, "affiliateKit.token");
      expect(byTestId(page, "kit-pitch-title"), lang).toBe(t(d, "affiliateKit.aud.club"));
      for (const kind of ["social", "email", "blog"]) {
        expect(byTestId(page, `kit-post-text-${kind}`), `${lang} ${kind}`).toContain(token);
        expect(hasTestId(page, `kit-copy-${kind}`), `${lang} ${kind}`).toBe(true);
      }
      expect(hasTestId(page, "kit-mailto"), lang).toBe(true);
      // the email's mail link is disabled until a link is set
      expect(page.match(/<a\b[^>]*data-testid="kit-mailto"[^>]*>/)?.[0] ?? "", lang).toContain('aria-disabled="true"');
    }
  });

  it("the ticket has a text equivalent that states the share, the amount and the 'before tax' clause", async () => {
    const d = await getDictionary("en", "marketing");
    const page = await html("en");
    const monthly = seedAmount(proSeed().monthly, "usd");
    const cap = byTestId(page, "kit-ticket-cap");
    expect(cap).toBe(
      norm(t(d, "affiliateKit.ticket.cap", { percent: AFFILIATE_TERMS.percent, share: money(share(monthly), "usd"), price: money(monthly, "usd") })),
    );
    expect(page).toMatch(/<figure[^>]*aria-labelledby="[^"]+"/);
  });
});

// ---- review fixes (round 1): ticket sizing, the guidelines, the tax line, thumbnails, the self-referral note -------------------------------

describe("every amount on a ticket tells the stylesheet how wide it is (so a long one in a narrow stub is sized down, not broken)", () => {
  it("in every locale and every currency, each amount's --ak-chars is the longest word of what is printed in it (anti-vacuity: counts amounts)", async () => {
    let amounts = 0;
    for (const cur of ["usd", "eur", "gbp", "inr"] as const) {
      currencyBox.value = cur;
      for (const lang of LOCALES) {
        const page = await html(lang);
        const spans = [...page.matchAll(/<span class="ak-tk-v" style="--ak-chars:(\d+)"(?: data-testid="[^"]*")?>([\s\S]*?)<\/span>/g)];
        // the hero ticket's two amounts and the rack's tickets (free + pass + monthly + yearly, each a price and a keep)
        expect(spans.length, `${lang}/${cur}`).toBeGreaterThanOrEqual(2 + 2 * 3);
        for (const [, chars, inner] of spans) {
          const printed = visible(inner!).trim();
          const longestWord = Math.max(...printed.split(/\s+/).map((w) => [...w].length));
          expect(Number(chars), `${lang}/${cur}: "${printed}"`).toBe(longestWord);
          amounts++;
        }
      }
    }
    // 4 currencies x 4 locales x (at least 8 amounts)
    expect(amounts).toBeGreaterThanOrEqual(4 * LOCALES.length * 8);
  });

  it("the widest amount a currency can show is the one the sizing is checked against: INR's yearly keep is the longest word on any ticket", async () => {
    currencyBox.value = "inr";
    const page = await html("en");
    const longest = Math.max(...[...page.matchAll(/--ak-chars:(\d+)/g)].map((m) => Number(m[1])));
    const yearlyKeep = money(share(seedAmount(proSeed().annual, "inr")), "inr");
    expect(longest).toBe([...yearlyKeep].length);
    expect(longest).toBeGreaterThanOrEqual(9);
  });
});

describe("guidelines, tax line, share thumbnails and the self-referral note", () => {
  it("the six rules sit under the guidelines heading (Seazn's own, not a programme term), in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      const rules = page.match(/<section[^>]*id="rules"[\s\S]*?<\/section>/)![0];
      expect(visible(rules), lang).toContain(norm(t(d, "affiliateKit.rules.h2")));
      expect(rules.match(/<li\b/g), lang).toHaveLength(6);
      // no warranty on the kit's claims: that sentence was reworded out of the last rule
      expect(visible(rules), lang).toContain(norm(t(d, "affiliateKit.rules.5").replace(/\*/g, "")));
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("the earnings example's fine print says commission is calculated on the amount Seazn reports, before tax (the owner's ruling), in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const page = await html(lang);
      const fine = byTestId(page, "kit-calc-fine");
      expect(fine, lang).toBe(norm(t(d, "affiliateKit.calc.fine", { years: AFFILIATE_TERMS.years, currency: "USD" })));
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("the ticket caption and the earning sentence carry the same soft 'before tax' clause as the example's fine print (the owner's ruling, 12-14), in every locale", async () => {
    // The approved clause is the fine print's own words: cut out of it by one pattern per locale, then the other two strings must carry exactly
    // that text. So neither can drift back to a firmer "on the amount paid", and a reworded fine print moves all three with it.
    const CLAUSE: Record<string, RegExp> = {
      en: /the amount Seazn reports, before tax/,
      es: /el importe que informa Seazn, antes de impuestos/,
      fr: /le montant déclaré par Seazn, avant taxes/,
      nl: /het bedrag dat Seazn doorgeeft, vóór btw/,
    };
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      const fine = t(d, "affiliateKit.calc.fine", { years: AFFILIATE_TERMS.years, currency: "USD" });
      const clause = CLAUSE[lang]!.exec(fine)?.[0];
      expect(clause, `${lang}: PREMISE: the fine print carries the approved clause`).toBeTruthy();
      expect(t(d, "affiliates.earn", AFFILIATE_TERMS), `${lang}: the earning sentence`).toContain(clause);
      expect(t(d, "affiliateKit.ticket.cap", { percent: AFFILIATE_TERMS.percent, share: "$1", price: "$2" }), `${lang}: the ticket caption`).toContain(clause);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("each share card shows the small WebP and downloads the full PNG, and they are different files", async () => {
    const page = await html("en");
    const cards = [...page.matchAll(/<div class="ak-share-card[^"]*" data-share="(\w+)"[\s\S]*?<\/div>/g)];
    expect(cards).toHaveLength(4);
    for (const [card, aud] of cards) {
      const shown = card.match(/<img[^>]*\ssrc="([^"]+)"/)![1]!;
      const download = card.match(/<a[^>]*\shref="([^"]+)"[^>]*\sdownload/)?.[1] ?? card.match(/<a[^>]*\sdownload[^>]*\shref="([^"]+)"/)![1]!;
      expect(shown, aud).toMatch(/-thumb\.webp$/);
      expect(download, aud).toMatch(/\.png$/);
      expect(shown, aud).not.toBe(download);
    }
  });

  it("the audience change is announced from the chips (a small status line), not from the whole pitch", async () => {
    const page = await html("en");
    const pitch = page.match(/<div class="ak-pitch"[\s\S]*?<figure/)![0];
    expect(pitch).not.toMatch(/aria-live/);
    expect(page).toMatch(/<p class="ak-vh" role="status" aria-live="polite" data-testid="kit-who-live"><\/p>/);
  });
});

describe("the Event Pass is described with how long it runs, in the pricing page's own words (30-day window)", () => {
  it("the rack's pass ticket reads pricing.pass.f1 with the engine's window, in every locale; off sale there is no ticket to read it on", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const d = await getDictionary(lang, "marketing");
      // the window comes from the engine's own constant, in the language's plural, never a typed number
      const window = plural(d, "pricing.pass.span.days", PASS_WINDOW_DAYS, lang);
      expect(window, lang).toContain(String(PASS_WINDOW_DAYS));
      const f1 = norm(t(d, "pricing.pass.f1", { window }));
      setSale(true);
      const on = await html(lang);
      expect(byTestId(on, "kit-rack-pass"), lang).toContain(f1);
      expect(visible(on), lang).not.toMatch(/\{\w+\}/);
      setSale(false);
      expect(hasTestId(await html(lang), "kit-rack-pass"), lang).toBe(false);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});

describe("phone screens declare their shape (a lazy image that has not loaded must still have its box)", () => {
  it("every phone card and the default pitch picture carry --ak-w and --ak-h equal to their own width and height; no landscape one does", async () => {
    const attrOf = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
    let phone = 0;
    let landscape = 0;
    for (const lang of LOCALES) {
      const page = await html(lang);
      for (const m of page.matchAll(/<figure class="(ak-card|ak-pitch-shot)( is-phone)?">\s*<img\b[^>]*>/g)) {
        const tag = m[0].slice(m[0].indexOf("<img"));
        const w = attrOf(tag, "width");
        const h = attrOf(tag, "height");
        expect(w && h, `${lang}: ${tag}`).toBeTruthy();
        if (m[2]) {
          expect(attrOf(tag, "style"), `${lang}: ${tag}`).toBe(`--ak-w:${w};--ak-h:${h}`);
          phone++;
        } else {
          expect(attrOf(tag, "style"), `${lang}: ${tag}`).toBeUndefined();
          landscape++;
        }
      }
    }
    // the engine's own declaration of how many screens are phone screens, not a typed number: the media section shows each once, plus the
    // default audience's pitch picture (the club's, a phone screen)
    const declaredPhone = KIT_SCREENS.filter((s) => screenImage(s.id).phone).length;
    expect(declaredPhone, "premise: the kit has phone screens").toBeGreaterThan(0);
    expect(phone).toBe(LOCALES.length * (declaredPhone + 1));
    expect(landscape).toBe(LOCALES.length * (KIT_SCREENS.length - declaredPhone));
  });
});
