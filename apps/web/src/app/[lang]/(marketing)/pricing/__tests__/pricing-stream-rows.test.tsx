// /pricing, rendered: the streaming rows and the included-credit lines of Task 7b (discount switch, owner-approved 2026-12-14).
//
//   * the comparison's "Streaming to your own channel" row: the Event Pass column says "Unlimited streams to your own channel (YouTube)"
//     with the pass's courts ("up to N courts at once") under it; Community and Pro say what a match costs ("N Seazn credit per match");
//   * every included-credit line says what the credits are worth: the table's "Free match streams" row and the phone accordion, the Community
//     and Pro cards' chips and the Event Pass ticket ("N Seazn credits / month, worth $X"), in the visitor's currency.
//
// Rendered through react-dom/server like pricing-page.test.tsx, whose mock header this repeats (a test file owns its own mocks). The builder's
// rules (a dash for a cell it cannot read, a currency with no pack price) are `lib/__tests__/pricing-matrix-stream-rows.test.ts`'s; this file
// proves the PAGE hands the builder its dictionary and currency and paints what comes back, for every plan, currency and language.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  rows: [] as { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[],
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
}));

vi.mock("@/lib/discount-read", () => ({ activeDiscounts: async () => h.discounts }));
const sale = vi.hoisted(() => ({ event_pass: true, stream_pack_1: true, stream_pack_5: true, stream_pack_20: true, credits_10: true, credits_25: true, credits_50: true, credits_100: true, seazn_hosted: true }));
vi.mock("@/config/on-sale.json", () => ({ default: sale }));
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve(h.rows) }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency, orgSubscriptionCurrency: async () => null }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null, getUserOrgs: async () => [], getActiveOrgId: async () => null }));
vi.mock("@/components/marketing/marketing-shell", () => ({ MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/en/pricing",
  useSearchParams: () => new URLSearchParams(),
}));

import PricingPage from "../page";
import { PRICING_PLAN_KEYS } from "@/lib/pricing-matrix";
import { formatMinor, SUPPORTED_CURRENCIES } from "@/lib/currency";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
import { streamCost } from "@/server/relay/domain/stream-cost";
import { v577Count, v577Matrix, v577Row } from "@/lib/__tests__/_v577-plan-rows";
import enMarketing from "@/dictionaries/en/marketing.json";
import esMarketing from "@/dictionaries/es/marketing.json";
import frMarketing from "@/dictionaries/fr/marketing.json";
import nlMarketing from "@/dictionaries/nl/marketing.json";

type Currency = (typeof SUPPORTED_CURRENCIES)[number];
const LOCALES = ["en", "es", "fr", "nl"] as const;
const DICT = { en: enMarketing, es: esMarketing, fr: frMarketing, nl: nlMarketing } as Record<string, Record<string, string>>;
const OWN = "streaming.own_channel_free";
const COURTS = "streaming.courts_at_once.max";
const CREDITS = "streaming.credits.monthly";
/** What V577 grants each plan: Community's and Pro's a month, the pass's once. READ from V577's own `v577_set_int` calls, never typed here. */
const COUNT: Record<string, number> = Object.fromEntries(PRICING_PLAN_KEYS.map((plan) => [plan, v577Count(plan, CREDITS)]));

/** The rows the page's `sql` returns: V577's two stream-limit rows plus a credit count per plan (the V577 ones unless a test hands its own). */
const rowsFor = (counts: Record<string, number>): typeof h.rows => [
  ...Object.entries(v577Matrix([OWN, COURTS], PRICING_PLAN_KEYS)).flatMap(([feature, plans]) =>
    Object.entries(plans).map(([plan_key, c]) => ({ plan_key, feature_key: feature, bool_value: c.bool_value, int_value: c.int_value })),
  ),
  ...PRICING_PLAN_KEYS.map((plan_key) => ({ plan_key, feature_key: CREDITS, bool_value: null, int_value: counts[plan_key]! })),
];

afterEach(() => {
  sale.event_pass = true;
  h.currency = "usd";
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
  sale.stream_pack_1 = true;
  sale.stream_pack_5 = true;
  sale.stream_pack_20 = true;
});

const decode = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
const strip = (html: string) => decode(html.replace(/<[^>]*>/g, ""));
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
const pluralOf = (locale: string, n: number) => new Intl.PluralRules(locale).select(n);
/** A plural family's string for `n`, with the placeholders filled: the dictionary's words, the figures this test worked out itself. */
const say = (locale: string, key: string, n: number, vars: Record<string, string | number> = {}) =>
  fill(DICT[locale]![`${key}.${pluralOf(locale, n)}`] ?? DICT[locale]![`${key}.other`]!, { count: n, ...vars });

/** What `n` credits are worth in `currency`, worked from the pack table by this test's own route (float rates; `Math.round` to the minor unit,
 *  and DOWN to a whole rupee for INR: the owner's ruling of 2026-12-14). `packs` are the ones on sale. */
const worth = (n: number, currency: Currency, packs = STREAM_CREDIT_PACKS): string | null => {
  const rates = packs.flatMap((p) => {
    const a = streamPackAmountMinor(p, currency);
    return a === undefined ? [] : [a / p.credits];
  });
  if (rates.length === 0) return null;
  const exact = n * Math.min(...rates);
  return formatMinor(currency === "inr" ? Math.floor(exact / 100) * 100 : Math.round(exact), currency);
};

const render = async (lang = "en", counts: Record<string, number> = COUNT, edit: (rows: typeof h.rows) => typeof h.rows = (rows) => rows) => {
  h.rows = edit(rowsFor(counts));
  const markup = renderToStaticMarkup(await PricingPage({ params: Promise.resolve({ lang }) }));
  const plain = decode(markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
  return { markup, plain };
};
const tableOf = (markup: string) => /<table[^>]*data-pricing-matrix[^>]*>([\s\S]*?)<\/table>/.exec(markup)![1]!;
const tableRow = (table: string, label: string): { value: string; detail: string | null }[] => {
  const tr = (table.match(/<tr>[\s\S]*?<\/tr>/g) ?? []).find((row) => strip(/<td[^>]*>([\s\S]*?)<\/td>/.exec(row)?.[1] ?? "").startsWith(label));
  if (!tr) throw new Error(`no table row starts with "${label}"`);
  return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => partsOf(m[1]!));
};
const partsOf = (html: string) => ({
  value: strip(html.replace(/<span[^>]*data-pricing-cell-detail[^>]*>[\s\S]*?<\/span>/, "")).trim(),
  // The markup escapes an apostrophe ("jusqu&#x27;à"); a reader sees the decoded text.
  detail: ((d) => (d === undefined ? null : decode(d)))(/data-pricing-cell-detail[^>]*>([^<]*)</.exec(html)?.[1]),
});
const accordionCell = (markup: string, plan: string, rowKey: string) => {
  const details = new RegExp(`data-pricing-accordion-plan="${plan}"[\\s\\S]*?</details>`).exec(markup)![0];
  const chunk = details.split(`data-pricing-accordion-row="${rowKey}"`)[1]!;
  return partsOf(/<dd[^>]*>([\s\S]*?)<\/dd>/.exec(chunk)![1]!);
};
const chipOf = (markup: string, marker: string) => strip(new RegExp(`<p[^>]*${marker}[^>]*>([\\s\\S]*?)</p>`).exec(markup)![1]!).replace(/^⚡/, "").trim();
const stubLine = (markup: string) => {
  const stub = markup.slice(markup.indexOf('data-pass-stub="true"'));
  return strip(/<p[^>]*data-pass-stub-credits[^>]*>([\s\S]*?)<\/p>/.exec(stub)![1]!).trim();
};

describe("/pricing says what streaming to your own channel costs on each plan, and what the included credits are worth", () => {
  it("prints the own-channel row for every plan, currency and language: the sentence and the pass's courts on the pass, the engine's cost on the others (checked is printed)", async () => {
    const perMatch = streamCost("own_channel", { ownChannelFree: false }).credits;
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        h.currency = currency;
        const { markup } = await render(lang);
        const d = DICT[lang]!;
        const label = d["pricing.matrix.streaming.own_channel_free"]!;
        const expected = PRICING_PLAN_KEYS.map((plan) =>
          v577Row(plan, OWN).bool_value === true
            ? { value: d["pricing.matrix.streaming.own_channel_free.unlimited"]!, detail: say(lang, "pricing.matrix.streaming.courts_at_once.upTo", v577Row(plan, COURTS).int_value!) }
            : { value: say(lang, "pricing.matrix.streaming.own_channel_free.perMatch", perMatch), detail: null },
        );
        expect(tableRow(tableOf(markup), label), `${currency} ${lang}: table`).toEqual(expected);
        for (const [i, plan] of PRICING_PLAN_KEYS.entries()) {
          expect(accordionCell(markup, plan, "pricing.matrix.streaming.own_channel_free"), `${currency} ${lang}: accordion ${plan}`).toEqual(expected[i]);
          checked += 1;
        }
      }
    }
    console.log(`own-channel cells checked=${checked}`);
    expect(checked, "anti-vacuity: currencies x languages x plans").toBe(SUPPORTED_CURRENCIES.length * LOCALES.length * PRICING_PLAN_KEYS.length);
  });

  it("prints 'worth' on the included-credit row of the table and the accordion for every plan, currency and language", async () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        h.currency = currency;
        const { markup } = await render(lang);
        const label = DICT[lang]!["pricing.matrix.streaming.credits.monthly"]!;
        const row = tableRow(tableOf(markup), label);
        for (const [i, plan] of PRICING_PLAN_KEYS.entries()) {
          const expected = fill(DICT[lang]!["pricing.streams.worth"]!, { price: worth(COUNT[plan]!, currency)! });
          expect(row[i]!.detail, `${currency} ${lang} ${plan}: table`).toBe(expected);
          expect(accordionCell(markup, plan, "pricing.matrix.streaming.credits.monthly").detail, `${currency} ${lang} ${plan}: accordion`).toBe(expected);
          // The count itself is untouched: the pass's a one-off "+", the others plain.
          expect(row[i]!.value, `${currency} ${lang} ${plan}: the count`).toBe(plan === "event_pass" ? `+${COUNT[plan]}` : String(COUNT[plan]));
          checked += 1;
        }
      }
    }
    console.log(`credit worth cells checked=${checked}`);
    expect(checked, "anti-vacuity").toBe(SUPPORTED_CURRENCIES.length * LOCALES.length * PRICING_PLAN_KEYS.length);
  });

  it("puts the same worth on the Community chip, the Pro chip and the Event Pass ticket, in every currency and language", async () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        h.currency = currency;
        const { markup } = await render(lang);
        const at = (plan: string) => ({ price: worth(COUNT[plan]!, currency)! });
        expect(chipOf(markup, "bg-slate-100"), `${currency} ${lang}: Community`).toBe(say(lang, "pricing.streams.perMonthWorth", COUNT.community!, at("community")));
        expect(chipOf(markup, "bg-purple-100\\/70"), `${currency} ${lang}: Pro`).toBe(say(lang, "pricing.streams.perMonthWorth", COUNT.pro!, at("pro")));
        expect(stubLine(markup), `${currency} ${lang}: the ticket`).toBe(say(lang, "pricing.streams.passGrantWorth", COUNT.event_pass!, at("event_pass")));
        checked += 3;
      }
    }
    expect(checked, "anti-vacuity: three lines x currencies x languages").toBe(3 * SUPPORTED_CURRENCIES.length * LOCALES.length);
  });

  it("says each plan's count at the cheapest rate on the English USD page, and a count equal to a dearer pack's size is not that pack's price", async () => {
    const { markup } = await render("en");
    const at = (n: number) => ({ price: worth(n, "usd")! });
    expect(chipOf(markup, "bg-purple-100\\/70")).toBe(say("en", "pricing.streams.perMonthWorth", COUNT.pro!, at(COUNT.pro!)));
    expect(chipOf(markup, "bg-slate-100")).toBe(say("en", "pricing.streams.perMonthWorth", COUNT.community!, at(COUNT.community!)));
    expect(stubLine(markup)).toBe(say("en", "pricing.streams.passGrantWorth", COUNT.event_pass!, at(COUNT.event_pass!)));
    // The differential, on counts this test picks from the catalogue: Community granted exactly a DEARER-per-credit pack's credits is worth
    // that count at the best rate, not the pack's own price.
    const rate = (p: (typeof STREAM_CREDIT_PACKS)[number]) => streamPackAmountMinor(p, "usd")! / p.credits;
    const cheapest = Math.min(...STREAM_CREDIT_PACKS.map(rate));
    const dearer = STREAM_CREDIT_PACKS.filter((p) => rate(p) > cheapest);
    expect(dearer.length, "premise: some pack costs more per credit than the best one").toBeGreaterThan(0);
    for (const p of dearer) {
      const r = await render("en", { ...COUNT, community: p.credits });
      const chip = chipOf(r.markup, "bg-slate-100");
      expect(chip).toBe(say("en", "pricing.streams.perMonthWorth", p.credits, { price: worth(p.credits, "usd")! }));
      expect(chip, `${p.credits} credits is not the ${p.credits}-pack's price`).not.toContain(`worth ${formatMinor(streamPackAmountMinor(p, "usd")!, "usd")}`);
    }
  });

  it("says INR in whole rupees, cut down: the exact worth has paise on some plan, and the page never rounds it up a rupee", async () => {
    h.currency = "inr";
    const { markup, plain } = await render("en");
    const rate = Math.min(...STREAM_CREDIT_PACKS.map((p) => streamPackAmountMinor(p, "inr")! / p.credits));
    let withPaise = 0;
    for (const plan of PRICING_PLAN_KEYS) {
      const exact = COUNT[plan]! * rate;
      expect(plain, `${plan}: the whole rupees below the exact value`).toContain(`worth ${formatMinor(Math.floor(exact / 100) * 100, "inr")}`);
      if (exact % 100 !== 0) {
        withPaise += 1;
        expect(plain, `${plan}: not rounded up`).not.toContain(`worth ${formatMinor(Math.ceil(exact / 100) * 100, "inr")}`);
      }
    }
    expect(withPaise, "anti-vacuity: a plan whose exact worth has paise").toBeGreaterThan(0);
    expect(markup).not.toMatch(/worth ₹[\d,]+\.\d/);
  });

  it("states LIST prices while the discount switch has the credit packs, the pass and Pro on sale: the worth does not move", async () => {
    const off = await render("en");
    h.discounts = {
      stream_credit_packs: { percent: 50, couponId: "coupon_packs" },
      event_pass: { percent: 50, couponId: "coupon_pass" },
      pro: { percent: 50, couponId: "coupon_pro", months: 1 },
    };
    const on = await render("en");
    expect(on.markup, "premise: the sale changes the page (the struck prices)").not.toBe(off.markup);
    const worthLines = (r: { markup: string }) => ({
      community: chipOf(r.markup, "bg-slate-100"),
      pro: chipOf(r.markup, "bg-purple-100\\/70"),
      ticket: stubLine(r.markup),
      table: tableRow(tableOf(r.markup), enMarketing["pricing.matrix.streaming.credits.monthly"]).map((c) => c.detail),
    });
    expect(worthLines(on)).toEqual(worthLines(off));
    expect(worthLines(on).table.every((d) => d !== null && /^worth \$/.test(d)), "and they are worth lines").toBe(true);
  });

  it("follows what can be bought: with the best-value pack off sale every worth uses the next one's rate, and with every pack off no 'worth' is said anywhere", async () => {
    const rate = (p: (typeof STREAM_CREDIT_PACKS)[number]) => streamPackAmountMinor(p, "usd")! / p.credits;
    const best = STREAM_CREDIT_PACKS.reduce((a, b) => (rate(b) < rate(a) ? b : a));
    const before = await render("en");
    (sale as Record<string, boolean>)[`stream_pack_${best.size}`] = false;
    const rest = STREAM_CREDIT_PACKS.filter((p) => p !== best);
    const mid = await render("en");
    const perMonth = (n: number, packs?: typeof rest) => say("en", "pricing.streams.perMonthWorth", n, { price: worth(n, "usd", packs)! });
    expect(chipOf(mid.markup, "bg-purple-100\\/70")).toBe(perMonth(COUNT.pro!, rest));
    expect(chipOf(mid.markup, "bg-purple-100\\/70"), "premise: the rate moved").not.toBe(chipOf(before.markup, "bg-purple-100\\/70"));
    expect(tableRow(tableOf(mid.markup), enMarketing["pricing.matrix.streaming.credits.monthly"])[2]!.detail).toBe(`worth ${worth(COUNT.pro!, "usd", rest)}`);

    for (const p of STREAM_CREDIT_PACKS) (sale as Record<string, boolean>)[`stream_pack_${p.size}`] = false;
    const none = await render("en");
    expect(none.plain, "no pack on sale: nothing is worth anything").not.toMatch(/\bworth\b/);
    // The counts are still there, as they were before the worth existed.
    expect(chipOf(none.markup, "bg-purple-100\\/70")).toBe(say("en", "pricing.streams.perMonth", COUNT.pro!));
    expect(chipOf(none.markup, "bg-slate-100")).toBe(say("en", "pricing.streams.perMonth", COUNT.community!));
    expect(stubLine(none.markup)).toBe(say("en", "pricing.streams.passGrant", COUNT.event_pass!));
    expect(tableRow(tableOf(none.markup), enMarketing["pricing.matrix.streaming.credits.monthly"]).map((c) => c.detail)).toEqual([null, null, null]);
  });

  it("sets each cell's second line the way its value sits: centred under the count in the table, right in the accordion's plain row, left in its stacked row", async () => {
    const { markup } = await render("en");
    const classesIn = (html: string) => [...html.matchAll(/<span class="([^"]*)" data-pricing-cell-detail/g)].map((m) => m[1]!);
    // One second line per plan on the credits row, and one on the own-channel row for each plan that holds the flag (it carries the courts).
    const expected = PRICING_PLAN_KEYS.length + PRICING_PLAN_KEYS.filter((p) => v577Row(p, OWN).bool_value === true).length;

    const inTable = classesIn(tableOf(markup));
    expect(inTable.length, "anti-vacuity: the table's second lines").toBe(expected);
    for (const c of inTable) {
      expect(c).toContain("text-center");
      expect(c).not.toContain("text-right");
    }

    const rows = markup.split('data-pricing-accordion-row="').slice(1).map((chunk) => ({
      key: chunk.slice(0, chunk.indexOf('"')),
      classes: classesIn(chunk.slice(0, chunk.indexOf("</dd>"))),
    }));
    expect(rows.flatMap((r) => r.classes).length, "anti-vacuity: the accordion's second lines").toBe(expected);
    let checked = 0;
    for (const { key, classes } of rows) {
      for (const c of classes) {
        expect(c, `${key}: never centred in the accordion`).not.toContain("text-center");
        if (key === "pricing.matrix.streaming.own_channel_free") expect(c, "a stacked row keeps its lines left").not.toContain("text-right");
        else expect(c, `${key}: a side-by-side row's lines sit right, under the count`).toContain("text-right");
        checked += 1;
      }
    }
    expect(checked).toBe(expected);
  });

  it("the Event Pass ticket carries the same 'Unlimited' sentence as the table's pass cell, in every language, under the divisions line", async () => {
    let checked = 0;
    // The pass's caps rows, so the ticket has a divisions line to sit under (V577's own figures; the entrants cell is NULL: the format's maximum).
    const divisions = v577Count("event_pass", "divisions.per_competition.max");
    const withCaps = (rows: typeof h.rows): typeof h.rows => [
      ...rows,
      { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: divisions },
      { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
    ];
    for (const lang of LOCALES) {
      const { markup } = await render(lang, COUNT, withCaps);
      const stub = markup.slice(markup.indexOf('data-pass-stub="true"'));
      const line = /<p[^>]*data-pass-stub-own-channel[^>]*>([^<]*)<\/p>/.exec(stub);
      expect(line, `${lang}: the ticket has the line`).not.toBeNull();
      const onTicket = decode(line![1]!);
      // Same words as the table's cell for the pass: read back from the rendered table, not from the dictionary, so a second key cannot pass.
      const passAt = [...tableOf(markup).matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!).indexOf("event_pass");
      expect(passAt, `${lang}: premise: the table has a pass column`).toBeGreaterThanOrEqual(0);
      const inTable = tableRow(tableOf(markup), DICT[lang]!["pricing.matrix.streaming.own_channel_free"]!)[passAt]!.value;
      expect(onTicket, `${lang}: the ticket says what the table says`).toBe(inTable);
      expect(onTicket).toBe(DICT[lang]!["pricing.matrix.streaming.own_channel_free.unlimited"]);
      // Under the divisions line and above the credits line: price, divisions, own channel, credits, in that order and with nothing between.
      const price = stub.indexOf("data-pass-price");
      const own = stub.indexOf("data-pass-stub-own-channel");
      const credits = stub.indexOf("data-pass-stub-credits");
      expect(price, `${lang}: price first`).toBeGreaterThan(-1);
      expect(own, `${lang}: own channel after the price`).toBeGreaterThan(price);
      expect(credits, `${lang}: credits after the own-channel line`).toBeGreaterThan(own);
      const between = decode(stub.slice(price, own));
      expect(between, `${lang}: the divisions line is what it sits under`).toContain(fill(DICT[lang]!["pricing.pass.stub.capsFormatMax"]!, { divisions }));
      expect(between.split("<p").length - 1, `${lang}: the divisions line and its own paragraph, nothing else between the price and it`).toBe(2);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });

  it("the ticket's accent is the unlimited line: it carries the lime class, the credits line and the divisions line are muted, and nothing else in the slot is lime", async () => {
    const withCaps = (rows: typeof h.rows): typeof h.rows => [
      ...rows,
      { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: v577Count("event_pass", "divisions.per_competition.max") },
      { plan_key: "event_pass", feature_key: "entrants.per_division.max", bool_value: null, int_value: null },
    ];
    let checked = 0;
    for (const lang of LOCALES) {
      const { markup } = await render(lang, COUNT, withCaps);
      const stub = markup.slice(markup.indexOf('data-pass-stub="true"'));
      const price = stub.indexOf("data-pass-price");
      const creditsAt = stub.indexOf("data-pass-stub-credits");
      expect(creditsAt, `${lang}: the credits line is there`).toBeGreaterThan(price);
      const slotLines = stub.slice(price, stub.indexOf("</p>", creditsAt)); // the price, divisions, own-channel and credits paragraphs
      const classOf = (marker: string) => new RegExp(`<p[^>]*class="([^"]*)"[^>]*${marker}|<p[^>]*${marker}[^>]*class="([^"]*)"`).exec(slotLines);
      const own = classOf("data-pass-stub-own-channel");
      const credits = classOf("data-pass-stub-credits");
      expect(own, `${lang}: own-channel paragraph found`).not.toBeNull();
      expect(credits, `${lang}: credits paragraph found`).not.toBeNull();
      const ownClass = own![1] ?? own![2]!;
      const creditsClass = credits![1] ?? credits![2]!;
      expect(ownClass, `${lang}: the unlimited line is the accent`).toContain("text-lime-300");
      expect(creditsClass, `${lang}: the credits line is not`).not.toContain("text-lime-300");
      expect(creditsClass, `${lang}: it is muted like the divisions line`).toContain("text-[#bdb4e2]");
      // Exactly one lime paragraph among the price, divisions, own-channel and credits lines.
      expect(slotLines.split("text-lime-300").length - 1, `${lang}: one accent in the slot`).toBe(1);
      checked += 1;
    }
    expect(checked, "anti-vacuity: four languages").toBe(LOCALES.length);
  });

  it("the ticket drops the line when the pass does not grant own-channel streaming: a false cell, a NULL cell and a missing row all say nothing", async () => {
    const stubOf = (markup: string) => markup.slice(markup.indexOf('data-pass-stub="true"'));
    const withPass = (bool: boolean | null) => (rows: typeof h.rows) =>
      rows.map((r) => (r.plan_key === "event_pass" && r.feature_key === OWN ? { ...r, bool_value: bool } : r));
    // The positive pair first: the unmoved rows say it, so the three cases below are not "the line is never printed".
    expect(stubOf((await render("en")).markup)).toContain("data-pass-stub-own-channel");
    const off = await render("en", COUNT, withPass(false));
    expect(stubOf(off.markup), "false").not.toContain("data-pass-stub-own-channel");
    const nulled = await render("en", COUNT, withPass(null));
    expect(stubOf(nulled.markup), "NULL").not.toContain("data-pass-stub-own-channel");
    const missing = await render("en", COUNT, (rows) => rows.filter((r) => !(r.plan_key === "event_pass" && r.feature_key === OWN)));
    expect(stubOf(missing.markup), "no row (the pass falls through to Community's false)").not.toContain("data-pass-stub-own-channel");
    // ...and the table agrees with the ticket in each case: neither says "Unlimited" for a pass that is not granted it.
    for (const r of [off, nulled, missing]) expect(r.plain).not.toContain(DICT.en!["pricing.matrix.streaming.own_channel_free.unlimited"]);
  });

  it("the ticket is gone while the pass is off sale, and so is its line (the sentence is on the page nowhere)", async () => {
    sale.event_pass = false;
    const { markup, plain } = await render("en");
    expect(markup).not.toContain("data-pass-stub");
    expect(markup).not.toContain("data-pass-stub-own-channel");
    expect(plain).not.toContain(DICT.en!["pricing.matrix.streaming.own_channel_free.unlimited"]);
  });

  it("leaks no raw key, placeholder or NaN into any currency's page", async () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const lang of LOCALES) {
        h.currency = currency;
        const { plain } = await render(lang);
        expect(plain, `${currency} ${lang}`).not.toMatch(/pricing\.(matrix|streams)\.|\{(count|price)\}|NaN|undefined/);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity").toBe(SUPPORTED_CURRENCIES.length * LOCALES.length);
  });
});
