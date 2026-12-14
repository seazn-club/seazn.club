// /pricing's two streaming rows that say what a match costs (discount switch Task 7b, owner-approved 2026-12-14):
//
//   * "Streaming to your own channel": the Event Pass column reads "Unlimited streams to your own channel (YouTube)" (the owner's words, as the dictionary has them)
//     with "up to 8 courts at once" under it; Community and Pro read "1 Seazn credit per match";
//   * "Free match streams": every plan's included Seazn credits carry "worth {price}", the credits priced at the cheapest pack on sale.
//
// THE CLAIM FIRST. The word "Unlimited" is a promise about the product, so the first describe drives the engine's own cost table and
// admission gate to see whether it is true, before any copy is checked against it. Every figure after that is read from its authority and
// never typed here: the credit cost from `streamCost`, the courts from V577's rows, the worth from `STREAM_CREDIT_PACKS`. The words are
// the dictionary's, per locale.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// `import ts from "typescript"` makes Vite inline-transform the ~9 MB typescript.js (see __tests__/app-module-exports.test.ts).
const ts: typeof import("typescript") = createRequire(import.meta.url)("typescript");

const sale = vi.hoisted(() => ({ event_pass: true, stream_pack_1: true, stream_pack_5: true, stream_pack_20: true, credits_10: true, credits_25: true, credits_50: true, credits_100: true, seazn_hosted: true }));
vi.mock("@/config/on-sale.json", () => ({ default: sale }));

import {
  buildPricingSections,
  PRICING_PLAN_KEYS,
  type MatrixData,
  type PricingCellContext,
  type PricingPlanKey,
  type PricingRow,
} from "@/lib/pricing-matrix";
import { formatMinor, SUPPORTED_CURRENCIES, type Currency } from "@/lib/currency";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
import { streamCost, streamPathOf, type DestinationKind } from "@/server/relay/domain/stream-cost";
import { admit } from "@/server/relay/domain/session";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { v577Count, v577Matrix, v577Row } from "./_v577-plan-rows";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";

afterEach(() => {
  sale.stream_pack_1 = true;
  sale.stream_pack_5 = true;
  sale.stream_pack_20 = true;
});

const LOCALES: readonly Locale[] = ["en", "es", "fr", "nl"];
const DICTS = { en, es, fr, nl } as unknown as Record<Locale, Record<string, string>>;
const OWN = "streaming.own_channel_free";
const COURTS = "streaming.courts_at_once.max";
const CREDITS = "streaming.credits.monthly";
const OWN_LABEL = `pricing.matrix.${OWN}`;
const COURTS_UP_TO = "pricing.matrix.streaming.courts_at_once.upTo";
const CREDITS_LABEL = `pricing.matrix.${CREDITS}`;
const PLANS: readonly PricingPlanKey[] = PRICING_PLAN_KEYS;

const cell = (int: number | null = null, bool: boolean | null = null) => ({ int_value: int, bool_value: bool });
/** V577's own rows for the two plan-limit keys, plus the credit counts each plan is granted: read from V577's `v577_set_int` calls, never typed. */
const CREDIT_COUNTS: Record<PricingPlanKey, number> = Object.fromEntries(PLANS.map((p) => [p, v577Count(p, CREDITS)])) as Record<PricingPlanKey, number>;
const DATA: MatrixData = {
  ...v577Matrix([OWN, COURTS], PLANS),
  [CREDITS]: Object.fromEntries(PLANS.map((p) => [p, cell(CREDIT_COUNTS[p])])),
};

const ctx = (locale: Locale = "en", currency: Currency = "usd"): PricingCellContext => ({ locale, dict: DICTS[locale] as Dict, currency });
const rowOf = (data: MatrixData, labelKey: string, c: PricingCellContext = ctx()): PricingRow => {
  const row = buildPricingSections(data, c).flatMap((s) => s.rows).find((r) => r.labelKey === labelKey);
  if (!row) throw new Error(`no row ${labelKey}`);
  return row;
};
/** A dictionary string with its `{vars}` filled the way the page fills them. */
const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
/** What `n` credits are worth, by the test's OWN route (float rates; `Math.round` to the minor unit, and to a whole rupee DOWN for INR: the
 *  owner's ruling of 2026-12-14), not the function's integer one. `packs` are the ones a buyer can buy. */
const worthOf = (n: number, currency: Currency, packs: readonly (typeof STREAM_CREDIT_PACKS)[number][] = STREAM_CREDIT_PACKS): number => {
  const rate = Math.min(...packs.map((p) => streamPackAmountMinor(p, currency)! / p.credits));
  return currency === "inr" ? Math.floor((n * rate) / 100) * 100 : Math.round(n * rate);
};

describe("the claim: an Event Pass streams to your own channel without a limit on how many (the engine, not the copy)", () => {
  const OWN_CHANNEL_KINDS: DestinationKind[] = ["youtube", "facebook", "twitch"];
  const ADMIT = {
    overlay: true, relay: true, balance: 0, targetBelongsToOrg: true, headroomMinutes: 10_000, maxDurationMinutes: 180,
    activeSessionId: null, restartWithinReuseWindow: false, phone: "present" as const, mode: "passthrough" as const,
    composedUnavailable: false, creditCost: 0 as const, courts: { streaming: 0, max: 8 as number | null },
  };

  it("premise, from V577's rows: the pass is the one plan that streams to your own channel free", () => {
    expect(v577Row("event_pass", OWN).bool_value).toBe(true);
    expect(v577Row("community", OWN).bool_value).toBe(false);
    expect(v577Row("pro", OWN).bool_value).toBe(false);
  });

  it("each named platform costs 0 credits on a pass and a credit without one, in the mode every start uses (checked is printed)", () => {
    let checked = 0;
    for (const targetKind of OWN_CHANNEL_KINDS) {
      const path = streamPathOf({ mode: "passthrough", targetKind });
      expect(path, `${targetKind} is an own-channel path`).toBe("own_channel");
      expect(streamCost(path, { ownChannelFree: true }).credits, `${targetKind} with a pass`).toBe(0);
      expect(streamCost(path, { ownChannelFree: false }).credits, `${targetKind} without one`).toBeGreaterThan(0);
      checked += 1;
    }
    console.log(`own-channel platforms checked=${checked}`);
    expect(checked, "anti-vacuity: the three own-channel platforms (the cell names YouTube; the others take the same path)").toBe(3);
  });

  it("admission is given no count of streams and no period: a free stream has nothing to run out of (read from AdmitInput's own declaration)", () => {
    // `admit(i: AdmitInput)` decides on what it is GIVEN. If the declaration carried "streams started this month" (or any such count), the
    // word "Unlimited" would be a claim about a ceiling the engine can enforce. So the declaration is read, field by field, nested ones too.
    const text = readFileSync(resolve(import.meta.dirname, "../../server/relay/domain/session.ts"), "utf8");
    const sf = ts.createSourceFile("session.ts", text, ts.ScriptTarget.Latest, true);
    const names: string[] = [];
    const collect = (members: import("typescript").NodeArray<import("typescript").TypeElement>) => {
      for (const m of members) {
        if (!ts.isPropertySignature(m) || !m.name) continue;
        names.push(m.name.getText(sf));
        if (m.type && ts.isTypeLiteralNode(m.type)) collect(m.type.members);
      }
    };
    sf.forEachChild((n) => {
      if (ts.isInterfaceDeclaration(n) && n.name.text === "AdmitInput") collect(n.members);
    });
    console.log(`AdmitInput fields read=${names.length}: ${names.join(", ")}`);
    expect(names.length, "anti-vacuity: the interface was found and its fields read").toBeGreaterThanOrEqual(10);
    // The two fields the claim DOES rest on are there (so the reader reads the right declaration): the credit cost and the courts ceiling.
    expect(names).toEqual(expect.arrayContaining(["creditCost", "courts", "streaming", "max"]));
    const COUNTS_STREAMS = /count|total|quota|period|month|week|used|started|allowance|budget|remaining|perDay|perOrg/i;
    expect(names.filter((n) => COUNTS_STREAMS.test(n)), "a field that counts streams over time would make 'Unlimited' false").toEqual([]);
  });

  it("a free stream's admission does not turn on the balance or a restart: every combination is admitted (and a paid one is refused, so the sweep can fail)", () => {
    const max = v577Row("event_pass", COURTS).int_value!;
    let admitted = 0;
    for (const balance of [0, 1, 1_000_000]) {
      for (const restartWithinReuseWindow of [false, true]) {
        for (let streaming = 0; streaming < max; streaming++) {
          const r = admit({ ...ADMIT, balance, restartWithinReuseWindow, courts: { streaming, max } });
          expect(r.ok, `balance ${balance}, restart ${restartWithinReuseWindow}, ${streaming} of ${max} courts`).toBe(true);
          admitted += 1;
        }
      }
    }
    console.log(`free admissions checked=${admitted}`);
    expect(admitted, "anti-vacuity: balances x restarts x court counts").toBe(3 * 2 * max);
    // The same ladder, a paid stream, an empty balance and no free restart: refused for want of a credit. Without this the sweep above could
    // pass on an `admit` that ignored `balance` and `creditCost` altogether.
    expect(admit({ ...ADMIT, creditCost: 1, balance: 0, restartWithinReuseWindow: false })).toMatchObject({ ok: false, refusal: "no_credits" });
  });

  it("the one ceiling is courts at once: the pass's own figure admits up to it and refuses past it, naming the limit", () => {
    const max = v577Row("event_pass", COURTS).int_value!;
    expect(max, "premise: the pass has a courts figure").toBeGreaterThan(0);
    expect(admit({ ...ADMIT, courts: { streaming: max - 1, max } }).ok, "one court below the limit").toBe(true);
    const refused = admit({ ...ADMIT, courts: { streaming: max, max } });
    expect(refused).toMatchObject({ ok: false, refusal: "courts_at_once", limit: max });
  });

  it("is a claim about the OWN channel only: Seazn video costs a credit even on a pass, and a paid stream is refused on a balance of 0", () => {
    const seazn = streamPathOf({ mode: "passthrough", targetKind: "seazn" });
    expect(streamCost(seazn, { ownChannelFree: true }).credits).toBeGreaterThan(0);
    expect(admit({ ...ADMIT, creditCost: 1 })).toMatchObject({ ok: false, refusal: "no_credits" });
  });
});

describe("'Streaming to your own channel': what each plan's column says", () => {
  /** What one paid match costs, from the engine's own table: the number the "per match" cell must print. */
  const PER_MATCH = streamCost("own_channel", { ownChannelFree: false }).credits;

  it("says the owner's English: Unlimited, with the platform and the pass's courts, on the pass; the cost of a match on the others", () => {
    const row = rowOf(DATA, OWN_LABEL);
    expect(row.cells.event_pass).toBe(en["pricing.matrix.streaming.own_channel_free.unlimited"]);
    expect(row.cells.community).toBe(`${PER_MATCH} Seazn credit per match`);
    expect(row.cells.pro).toBe(`${PER_MATCH} Seazn credit per match`);
    expect(PER_MATCH, "premise: today a match costs one credit, so the singular is the one printed").toBe(1);
    expect(row.details).toEqual({ event_pass: `up to ${v577Row("event_pass", COURTS).int_value} courts at once` });
  });

  it("is the row's own: a long sentence of words (wide), a note, and no tick for the table to hide it by", () => {
    const row = rowOf(DATA, OWN_LABEL);
    expect(row.wide).toBe(true);
    expect(row.noteKey).toBe(`${OWN_LABEL}.note`);
    for (const plan of PLANS) expect(row.cells[plan].startsWith("✓"), `${plan} is not a tick`).toBe(false);
  });

  it("in every locale: the dictionary's words, the engine's cost and V577's courts, none of English left (checked is printed)", () => {
    let checked = 0;
    const courts = v577Row("event_pass", COURTS).int_value!;
    for (const locale of LOCALES) {
      const d = DICTS[locale];
      const row = rowOf(DATA, OWN_LABEL, ctx(locale));
      const plural = new Intl.PluralRules(locale).select(PER_MATCH);
      const perMatch = fill(d[`${OWN_LABEL}.perMatch.${plural}`] ?? d[`${OWN_LABEL}.perMatch.other`]!, { count: PER_MATCH });
      expect(row.cells.community, `${locale}: Community`).toBe(perMatch);
      expect(row.cells.pro, `${locale}: Pro`).toBe(perMatch);
      expect(row.cells.event_pass, `${locale}: the pass`).toBe(d[`${OWN_LABEL}.unlimited`]);
      const courtsPlural = new Intl.PluralRules(locale).select(courts);
      expect(row.details?.event_pass, `${locale}: courts`).toBe(
        fill(d[`${COURTS_UP_TO}.${courtsPlural}`] ?? d[`${COURTS_UP_TO}.other`]!, { count: courts }),
      );
      // The platform is a proper noun, said the same in every language, and the word for a credit is the locale's own.
      expect(row.cells.event_pass, `${locale}: the platform`).toContain("YouTube");
      expect(`${row.cells.community} ${row.cells.event_pass}`, `${locale}: no raw key leaks`).not.toMatch(/pricing\.|\{/);
      if (locale !== "en") {
        expect(row.cells.event_pass, `${locale}: the pass cell is translated`).not.toBe(en[`${OWN_LABEL}.unlimited` as keyof typeof en]);
        expect(row.cells.community, `${locale}: the cost cell is translated`).not.toBe(rowOf(DATA, OWN_LABEL).cells.community);
      }
      checked += 1;
    }
    expect(checked, "anti-vacuity: four locales").toBe(LOCALES.length);
  });

  it("reads each plan's own cell: flip the pass off and Community on and the two columns swap their words", () => {
    const flipped: MatrixData = { ...DATA, [OWN]: { ...DATA[OWN], event_pass: cell(null, false), community: cell(null, true) } };
    const row = rowOf(flipped, OWN_LABEL);
    expect(row.cells.community).toBe(en["pricing.matrix.streaming.own_channel_free.unlimited"]);
    expect(row.cells.event_pass).toBe(`${PER_MATCH} Seazn credit per match`);
    expect(row.cells.pro).toBe(`${PER_MATCH} Seazn credit per match`);
    // The courts line follows the column that is free, and only that one.
    expect(Object.keys(row.details ?? {})).toEqual(["community"]);
    expect(row.details?.community).toBe(`up to ${v577Row("community", COURTS).int_value} court at once`);
  });

  it("a cell it cannot read says nothing: no row, a NULL flag and an unloaded table are a dash, never a price or an Unlimited", () => {
    const dash = (data: MatrixData) => rowOf(data, OWN_LABEL).cells;
    expect(dash({} as MatrixData)).toEqual({ community: "—", event_pass: "—", pro: "—" });
    expect(rowOf({} as MatrixData, OWN_LABEL).details).toBeUndefined();
    const nullFlag: MatrixData = { ...DATA, [OWN]: { ...DATA[OWN], pro: cell(null, null) } };
    expect(dash(nullFlag).pro).toBe("—");
    expect(dash(nullFlag).community, "its neighbours still read").toBe(`${PER_MATCH} Seazn credit per match`);
    // A pass with no row of its own takes Community's (the resolver's fall-through): a cost, never an Unlimited it was not granted.
    const passless: MatrixData = { ...DATA, [OWN]: { community: DATA[OWN]!.community!, pro: DATA[OWN]!.pro! } };
    expect(dash(passless).event_pass).toBe(`${PER_MATCH} Seazn credit per match`);
  });

  it("says no 'up to' for a pass with no courts limit (NULL) or a limit of 0, and 'court' in the singular for one", () => {
    const withPassCourts = (c: ReturnType<typeof cell>): MatrixData => ({ ...DATA, [COURTS]: { ...DATA[COURTS], event_pass: c } });
    expect(rowOf(withPassCourts(cell(null)), OWN_LABEL).details, "NULL is no limit: nothing to say 'up to' about").toBeUndefined();
    expect(rowOf(withPassCourts(cell(1)), OWN_LABEL).details?.event_pass).toBe("up to 1 court at once");
    expect(rowOf(withPassCourts(cell(0)), OWN_LABEL).details, "0 courts is not a line").toBeUndefined();
    // The positive pair: the unmoved table says it, so the three cases above are not "no courts line anywhere".
    expect(rowOf(DATA, OWN_LABEL).details?.event_pass).toContain("courts at once");
  });
});

describe("'Free match streams': every plan's included credits are worth something, in the viewer's currency", () => {
  const worthText = (locale: Locale, n: number, currency: Currency) =>
    fill(DICTS[locale]["pricing.streams.worth"]!, { price: formatMinor(worthOf(n, currency), currency) });

  it("USD: each plan's worth is its count at the cheapest rate, and the cells themselves are the counts they were (the pass's a one-off '+')", () => {
    const row = rowOf(DATA, CREDITS_LABEL);
    expect(row.details).toEqual(Object.fromEntries(PLANS.map((p) => [p, worthText("en", CREDIT_COUNTS[p], "usd")])));
    expect(row.cells).toEqual({ community: String(CREDIT_COUNTS.community), event_pass: `+${CREDIT_COUNTS.event_pass}`, pro: String(CREDIT_COUNTS.pro) });
  });

  it("prices a count at the cheapest rate, never at the price of the pack of that size: a count equal to a dearer pack's credits is not that pack's price", () => {
    const rate = (p: (typeof STREAM_CREDIT_PACKS)[number]) => streamPackAmountMinor(p, "usd")! / p.credits;
    const cheapest = Math.min(...STREAM_CREDIT_PACKS.map(rate));
    const dearer = STREAM_CREDIT_PACKS.filter((p) => rate(p) > cheapest);
    expect(dearer.length, "premise: some pack costs more per credit than the best one").toBeGreaterThan(0);
    for (const p of dearer) {
      const data: MatrixData = { [CREDITS]: { community: cell(p.credits), event_pass: cell(null), pro: cell(null) } };
      const got = rowOf(data, CREDITS_LABEL).details?.community;
      expect(got, `${p.credits} credits`).toBe(worthText("en", p.credits, "usd"));
      expect(got, `${p.credits} credits is not the ${p.credits}-pack's price`).not.toBe(`worth ${formatMinor(streamPackAmountMinor(p, "usd")!, "usd")}`);
    }
  });

  it("derives each from the pack table, for every plan in every currency and language (checked is printed)", () => {
    let checked = 0;
    const seen = new Set<string>();
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const locale of LOCALES) {
        const row = rowOf(DATA, CREDITS_LABEL, ctx(locale, currency));
        for (const plan of PLANS) {
          expect(row.details?.[plan], `${plan} ${currency} ${locale}`).toBe(worthText(locale, CREDIT_COUNTS[plan], currency));
          seen.add(`${currency}:${row.details![plan]}`);
          checked += 1;
        }
      }
    }
    console.log(`credit worth cells checked=${checked}`);
    expect(checked, "anti-vacuity: currencies x languages x plans").toBe(SUPPORTED_CURRENCIES.length * LOCALES.length * PLANS.length);
    // Differentials: the three plans differ in every currency (three counts), and the four currencies differ from each other.
    for (const currency of SUPPORTED_CURRENCIES) {
      const per = new Set(PLANS.map((p) => rowOf(DATA, CREDITS_LABEL, ctx("en", currency)).details![p]));
      expect(per.size, `${currency}: three plans, three worths`).toBe(PLANS.length);
    }
    expect(seen.size, "the worth is not one string pasted everywhere").toBeGreaterThan(PLANS.length);
  });

  it("INR is priced in rupees by the INR pack, not converted from dollars, in WHOLE rupees and cut down (owner, 2026-12-14)", () => {
    const row = rowOf(DATA, CREDITS_LABEL, ctx("en", "inr"));
    const rate = Math.min(...STREAM_CREDIT_PACKS.map((p) => streamPackAmountMinor(p, "inr")! / p.credits));
    let withPaise = 0;
    for (const plan of PLANS) {
      const exact = CREDIT_COUNTS[plan] * rate;
      const detail = row.details![plan]!;
      expect(detail, `${plan}: a rupee price`).toContain("₹");
      expect(detail, `${plan}: no paise on the page`).not.toMatch(/[.,]\d{2}\b(?!\d)/);
      expect(detail, `${plan}: the whole rupees under the exact value`).toBe(`worth ${formatMinor(Math.floor(exact / 100) * 100, "inr")}`);
      if (exact % 100 !== 0) {
        withPaise += 1;
        expect(detail, `${plan}: not the rounded-up rupee`).not.toBe(`worth ${formatMinor(Math.ceil(exact / 100) * 100, "inr")}`);
      }
    }
    expect(withPaise, "anti-vacuity: some plan's exact worth has paise, so cutting differs from rounding").toBeGreaterThan(0);
  });

  it("a plan with no count, a count of 0 or unlimited has no worth line (a dash and a ∞ price nothing)", () => {
    const data: MatrixData = { [CREDITS]: { community: cell(null), event_pass: cell(0), pro: cell(7) } };
    const row = rowOf(data, CREDITS_LABEL);
    expect(row.cells).toEqual({ community: "∞", event_pass: "—", pro: "7" });
    expect(row.details, "only the plan with a number").toEqual({ pro: `worth ${formatMinor(worthOf(7, "usd"), "usd")}` });
    expect(rowOf({} as MatrixData, CREDITS_LABEL).details, "an unloaded table").toBeUndefined();
  });

  it("is no worth, never a 0 or NaN, in a currency the packs carry no price for", () => {
    const row = rowOf(DATA, CREDITS_LABEL, ctx("en", "jpy" as unknown as Currency));
    expect(row.details).toBeUndefined();
    expect(row.cells, "the counts still print").toEqual({ community: "5", event_pass: "+10", pro: "20" });
  });

  it("follows what a buyer can buy: the 20-pack off sale moves the worth to the next pack's rate, and every pack off removes it", () => {
    const before = rowOf(DATA, CREDITS_LABEL).details!.pro;
    sale.stream_pack_20 = false;
    const without = rowOf(DATA, CREDITS_LABEL).details!.pro;
    expect(without, "a pack nobody can buy sets no price").not.toBe(before);
    const rest = STREAM_CREDIT_PACKS.filter((p) => p.credits !== 20);
    expect(without).toBe(`worth ${formatMinor(worthOf(20, "usd", rest), "usd")}`);
    sale.stream_pack_1 = false;
    sale.stream_pack_5 = false;
    expect(rowOf(DATA, CREDITS_LABEL).details).toBeUndefined();
  });
});
