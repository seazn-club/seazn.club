// The marketing lines that say what streaming a match costs (plan limits PR 4, owner 2026-12-13): "one credit a match", with the exception the
// product now has. On a competition with a live Event Pass a stream to the organiser's OWN channel costs no Seazn credit
// (`streaming.own_channel_free`, V577, true on the pass row only); Seazn Hosted still costs one, pass or not.
//
// So each of those lines carries the exception in one short clause, in all four locales, and says WHERE it is free ("to your own channel"):
// a line that read "streaming is free with an Event Pass" would be false for Seazn Hosted. The fact the clause states is read from the plan
// table (V577's own rows here; the live `plan_entitlements` when a database is up), never typed, so a pass that loses the entitlement
// reds this test and sends someone to the copy.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { LOCALES } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { v577Row } from "./_v577-plan-rows";

const HAS_DB = !!process.env.DATABASE_URL;
const OWN = "streaming.own_channel_free";

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const DICTS: Record<string, Record<string, string>> = { en, es, fr, nl };

/** Every marketing line that states what a streamed match costs in credits (the pricing matrix rows carry their own notes). */
const COST_LINES = [
  "home.flow.stream.offerDetail",
  "product.streaming.meta.description",
  "product.streaming.ticket.body",
  "product.streaming.faq.3.a",
  "product.matchday.ticket.body",
  "product.matchday.ticket.stubBottom",
] as const;

/** The exception in each locale's words. Copy, not a figure: the claim it makes is read from the plan table below. */
const EXCEPTION: Record<string, RegExp> = {
  en: /free to your own channel with an Event Pass/i,
  es: /gratis en tu propio canal con un Event Pass/i,
  fr: /gratuit sur votre propre cha[iî]ne avec un Event Pass/i,
  nl: /gratis naar je eigen kanaal met een Event Pass/i,
};

/** The one other "free" a cost line may carry: the free PLAN ("on every plan, the free one included"), which is about the plan, not a price. */
const FREE_PLAN: Record<string, RegExp> = {
  en: /the free one included/i,
  es: /también el gratuito/i,
  fr: /même la gratuite/i,
  nl: /ook het gratis/i,
};

/** The word for a credit, in each locale: the line still states the cost, the exception does not replace it. */
const CREDIT: Record<string, RegExp> = { en: /credit/i, es: /crédito/i, fr: /crédit/i, nl: /credit/i };

describe("the streaming-cost lines name the Event Pass exception, and the exception is the pass's entitlement", () => {
  it("premise, from V577's rows: own-channel streaming is free on the pass and on no subscription plan", () => {
    expect(v577Row("event_pass", OWN).bool_value, "the pass lost it: every line below now promises what the product does not do").toBe(true);
    // The differential: the clause says "with an Event Pass", which is only true while the subscriptions do not grant it.
    expect(v577Row("community", OWN).bool_value).toBe(false);
    expect(v577Row("pro", OWN).bool_value).toBe(false);
  });

  it("every cost line carries the exception, in every locale (checked = lines x locales)", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      for (const key of COST_LINES) {
        const line = DICTS[lang]![key];
        expect(line, `${lang} ${key}: no such key`).toBeTruthy();
        expect(line, `${lang} ${key} does not name the exception`).toMatch(EXCEPTION[lang]!);
        checked++;
      }
    }
    expect(checked).toBe(COST_LINES.length * LOCALES.length);
    expect(checked, "anti-vacuity: the sweep checked lines").toBeGreaterThan(0);
  });

  it("each line still states the credit, and 'free' is said only of the own channel (checked = lines x locales)", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      for (const key of COST_LINES) {
        const line = DICTS[lang]![key]!;
        expect(line, `${lang} ${key}: the exception replaced the cost`).toMatch(CREDIT[lang]!);
        // Seazn Hosted costs one credit on a pass: the only "free" in a cost line is the own-channel clause itself.
        const rest = line.replace(EXCEPTION[lang]!, "").replace(FREE_PLAN[lang]!, "");
        expect(rest, `${lang} ${key}: says something is free beyond the own channel`).not.toMatch(
          /\b(free|gratis|gratuit|gratuite|gratuita|kostenlos)\b/i,
        );
        checked++;
      }
    }
    expect(checked).toBe(COST_LINES.length * LOCALES.length);
  });

  describe.skipIf(!HAS_DB)("against the live matrix", () => {
    it("streaming.own_channel_free is on for the pass row and for no other plan", async () => {
      const rows = await sql<{ plan_key: string; bool_value: boolean | null }[]>`
        select plan_key, bool_value from plan_entitlements where feature_key = ${OWN} order by plan_key`;
      expect(rows.length, "no rows: the pin would pass vacuously").toBeGreaterThanOrEqual(3);
      expect(rows.filter((r) => r.bool_value === true).map((r) => r.plan_key)).toEqual(["event_pass"]);
    });
  });
});
