// /pricing's two format sections (owner, 2026-12-14, "formats layout"). The old FORMATS section held six rows nobody could tell apart;
// it is now two sections, and the table says which formats each row means:
//
//   Competition formats
//     1. League, groups, knockout and Swiss      on EVERY plan, no entitlement behind it; the hover note names the formats in full
//     2. Double elimination and playoffs (IPL-style, Swiss playoff)   `formats.double_elim`
//     3. Americano, Mexicano and ladders         `formats.advanced`
//   Standings and rules
//     4. Your own points and tiebreakers         a tick only where BOTH `standings.custom_points` AND `tiebreakers.custom` hold
//     5. Carry standings from one phase to the next   `standings.carry_over`
//     6. Cards turn into suspensions automatically    `discipline.enforced`
//
// Row 1 is a claim about the product, not a cell of the table, so it is held from the product's side: the free formats are DERIVED from the two
// format gates (the ones createStages and the builder both ask), never listed here, and the hover note must name every one of them by the
// picker's own name and no gated one. A format that becomes gated turns it red.
//
// The ticks of rows 2 to 6 are read out of the entitlements: a fixture whose oracle is the fixture (so the AND of row 4 is told from an OR), and,
// when a database is there, the real `plan_entitlements` rows of this checkout.
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildPricingSections,
  OWN_RULES_FEATURES,
  OWN_RULES_ROW,
  PRICING_PLAN_KEYS,
  PRICING_SECTION_PARTS,
  type MatrixData,
  type PricingPlanKey,
  type PricingSection,
} from "@/lib/pricing-matrix";
import { ENTITLEMENT_DOMAINS } from "@/lib/entitlement-domains";
import { PASS_KEYS } from "@/lib/currency";
import { STAGE_TEMPLATES, buildTemplateStages } from "@/lib/format-templates";
import { stageNeedsAdvancedFormatsGate, stageNeedsDoubleElimGate, templateLocksFor } from "@/server/usecases/format-gates";
import { sql } from "@/lib/db";
import type { Dict, Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const LOCALES: readonly Locale[] = ["en", "es", "fr", "nl"];
const MARKETING = { en, es, fr, nl } as unknown as Record<Locale, Record<string, string>>;
/** The picker's names for the templates, per locale: the dictionary the division builder reads (`format.template.<key>.label`). */
const UI = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(readFileSync(join("src/dictionaries", l, "ui.json"), "utf8")) as Record<string, string>]),
) as Record<Locale, Record<string, string>>;
const pickerName = (locale: Locale, templateKey: string): string => {
  const name = UI[locale][`format.template.${templateKey}.label`];
  if (!name) throw new Error(`${locale}: no picker name for template ${templateKey}`);
  return name;
};

const build = (data: MatrixData, locale: Locale = "en") =>
  buildPricingSections(data, { locale, dict: MARKETING[locale] as unknown as Dict, currency: "usd" });
const section = (sections: PricingSection[], slug: string) => {
  const found = sections.find((s) => s.labelKey === `pricing.matrix.section.${slug}`);
  if (!found) throw new Error(`no section ${slug}`);
  return found;
};

const ROW = {
  core: "pricing.matrix.formats.core",
  doubleElim: "pricing.matrix.formats.double_elim",
  advanced: "pricing.matrix.formats.advanced",
  ownRules: "pricing.matrix.standings.own_rules",
  carryOver: "pricing.matrix.standings.carry_over",
  discipline: "pricing.matrix.discipline.enforced",
} as const;
const CHECK = "✓";
const DASH = "—";

const cell = (bool: boolean) => ({ int_value: null, bool_value: bool });
/** The cells a row reads, as the table prints them, read out of the data this test built (never out of the builder). A pass column with no
 *  row of its own falls through to community, the resolver's own rule. */
const isPass = (plan: PricingPlanKey) => (PASS_KEYS as readonly string[]).includes(plan);
const flag = (data: MatrixData, feature: string, plan: PricingPlanKey): boolean =>
  (data[feature]?.[plan] ?? (isPass(plan) ? data[feature]?.community : undefined))?.bool_value === true;
const tick = (on: boolean) => (on ? CHECK : DASH);

describe("the Competition formats and Standings and rules sections", () => {
  const sections = build({});

  it("prints the formats domain as two sections, one after the other, with the six rows in the owner's order", () => {
    const labels = sections.map((s) => s.labelKey);
    const at = labels.indexOf("pricing.matrix.section.formats");
    expect(at, "the formats section exists").toBeGreaterThanOrEqual(0);
    expect(labels[at + 1], "the standings section follows it directly").toBe("pricing.matrix.section.standings");
    expect(section(sections, "formats").rows.map((r) => r.labelKey)).toEqual([ROW.core, ROW.doubleElim, ROW.advanced]);
    expect(section(sections, "standings").rows.map((r) => r.labelKey)).toEqual([ROW.ownRules, ROW.carryOver, ROW.discipline]);
  });

  it("says each heading and each label in every language, and the note is attached to row 1 alone", () => {
    const keys = [
      "pricing.matrix.section.formats",
      "pricing.matrix.section.standings",
      ROW.core,
      `${ROW.core}.note`,
      ROW.doubleElim,
      ROW.advanced,
      ROW.ownRules,
      ROW.carryOver,
      ROW.discipline,
    ];
    let checked = 0;
    for (const locale of LOCALES) {
      for (const key of keys) {
        expect(MARKETING[locale][key], `${locale} ${key}`).toBeTruthy();
        checked++;
      }
    }
    expect(checked, "anti-vacuity: nine keys in four locales").toBe(keys.length * LOCALES.length);
    const rows = [...section(sections, "formats").rows, ...section(sections, "standings").rows];
    expect(rows).toHaveLength(6);
    expect(rows.filter((r) => r.noteKey !== undefined).map((r) => [r.labelKey, r.noteKey])).toEqual([[ROW.core, `${ROW.core}.note`]]);
  });

  it("prints every key of the formats domain in exactly one place: the split drops nothing /admin still lists", () => {
    const domain = ENTITLEMENT_DOMAINS.find((d) => d.slug === "formats");
    expect(domain, "the domain /admin groups these under still exists").toBeDefined();
    const parts = PRICING_SECTION_PARTS.formats;
    expect(parts, "the split of the formats domain").toBeDefined();
    // A part names either a feature or the merged row, which reads the two keys of OWN_RULES_FEATURES.
    const read = parts!.flatMap((p) => p.features).flatMap((f) => (f === OWN_RULES_ROW ? [...OWN_RULES_FEATURES] : [f]));
    expect([...read].sort()).toEqual([...domain!.features].sort());
    expect(new Set(read).size, "no key is read twice").toBe(read.length);
    expect(read.length, "anti-vacuity: the six keys of the old FORMATS section").toBe(6);
  });
});

describe("the ticks of rows 2 to 6 follow the entitlements", () => {
  /** Plans differ on purpose, and row 4's two keys differ from one another on pro, where an OR and an AND part. */
  const FIXTURE: MatrixData = {
    "formats.double_elim": { community: cell(true), event_pass: cell(true), pro: cell(true) },
    "formats.advanced": { community: cell(false), event_pass: cell(true), pro: cell(true) },
    "standings.custom_points": { community: cell(true), pro: cell(true) },
    "tiebreakers.custom": { community: cell(true), pro: cell(false) },
    "standings.carry_over": { community: cell(false), pro: cell(true) },
    "discipline.enforced": { community: cell(false), event_pass: cell(true), pro: cell(true) },
  };

  const expected = (data: MatrixData, plan: PricingPlanKey) => ({
    [ROW.doubleElim]: tick(flag(data, "formats.double_elim", plan)),
    [ROW.advanced]: tick(flag(data, "formats.advanced", plan)),
    [ROW.ownRules]: tick(flag(data, "standings.custom_points", plan) && flag(data, "tiebreakers.custom", plan)),
    [ROW.carryOver]: tick(flag(data, "standings.carry_over", plan)),
    [ROW.discipline]: tick(flag(data, "discipline.enforced", plan)),
  });

  const check = (data: MatrixData): number => {
    const rows = build(data).flatMap((s) => s.rows);
    let checked = 0;
    for (const plan of PRICING_PLAN_KEYS) {
      for (const [labelKey, want] of Object.entries(expected(data, plan))) {
        const row = rows.find((r) => r.labelKey === labelKey);
        expect(row, labelKey).toBeDefined();
        expect(row!.cells[plan], `${labelKey} / ${plan}`).toBe(want);
        checked++;
      }
    }
    return checked;
  };

  it("reads each of the five rows from its own entitlement, a pass column falling through to community where it has no row", () => {
    expect(check(FIXTURE), "anti-vacuity: five rows x every column").toBe(5 * PRICING_PLAN_KEYS.length);
    // The fixture really does hold ticks and dashes in these rows, or the comparison above would agree with any builder.
    const printed = PRICING_PLAN_KEYS.flatMap((plan) => Object.values(expected(FIXTURE, plan)));
    expect(printed).toContain(CHECK);
    expect(printed).toContain(DASH);
  });

  it("ticks row 4 only where BOTH of its keys hold: one key alone is a dash, in either order", () => {
    const rowOf = (data: MatrixData) => build(data).flatMap((s) => s.rows).find((r) => r.labelKey === ROW.ownRules)!.cells;
    const both = { "standings.custom_points": { pro: cell(true) }, "tiebreakers.custom": { pro: cell(true) } };
    const pointsOnly = { "standings.custom_points": { pro: cell(true) }, "tiebreakers.custom": { pro: cell(false) } };
    const tiebreakersOnly = { "standings.custom_points": { pro: cell(false) }, "tiebreakers.custom": { pro: cell(true) } };
    const neither = { "standings.custom_points": { pro: cell(false) }, "tiebreakers.custom": { pro: cell(false) } };
    const absent = { "standings.custom_points": { pro: cell(true) } } as MatrixData;
    expect(rowOf(both).pro).toBe(CHECK);
    expect(rowOf(pointsOnly).pro).toBe(DASH);
    expect(rowOf(tiebreakersOnly).pro).toBe(DASH);
    expect(rowOf(neither).pro).toBe(DASH);
    expect(rowOf(absent).pro, "a key with no row at all is not held").toBe(DASH);
    expect(rowOf({}).pro, "an unloaded table ticks nothing").toBe(DASH);
  });

  it("row 1 has no entitlement behind it: a tick on every plan, whatever the table holds, an unloaded one included", () => {
    let checked = 0;
    for (const data of [FIXTURE, {} as MatrixData]) {
      const row = build(data).flatMap((s) => s.rows).find((r) => r.labelKey === ROW.core)!;
      for (const plan of PRICING_PLAN_KEYS) {
        expect(row.cells[plan], `${plan}`).toBe(CHECK);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two tables x every column").toBe(2 * PRICING_PLAN_KEYS.length);
  });

  it.skipIf(!HAS_DB)("matches the live plan_entitlements of this checkout, plan by plan", async () => {
    const rows = await sql<{ plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]>`
      select plan_key, feature_key, bool_value, int_value from plan_entitlements`;
    expect(rows.length, "plan_entitlements is empty").toBeGreaterThan(100);
    const live: MatrixData = {};
    for (const r of rows) (live[r.feature_key] ??= {})[r.plan_key] = { bool_value: r.bool_value, int_value: r.int_value };
    const checked = check(live);
    expect(checked, "anti-vacuity: five rows x every column").toBe(5 * PRICING_PLAN_KEYS.length);
    // The plans differ somewhere in these rows: a table that read all-ticks or all-dashes would tell no story.
    const printed = PRICING_PLAN_KEYS.flatMap((plan) => Object.values(expected(live, plan)));
    expect(new Set(printed).size, "both ticks and dashes appear").toBe(2);
  });
});

describe("row 1 is true: every format it and its note name is free on every plan", () => {
  const KNOBS = { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 };
  /** The kinds of the stages of one template, read through the builder's own `buildTemplateStages`. */
  const kindsOf = (templateKey: string) => buildTemplateStages(templateKey, KNOBS).map((s) => s.kind);
  const gated = (templateKey: string) =>
    buildTemplateStages(templateKey, KNOBS).some((s) => stageNeedsDoubleElimGate(s.kind) || stageNeedsAdvancedFormatsGate(s));
  /** The templates the division builder locks when both formats features are off: the gates' own answer, the same function the builder asks. */
  const lockedKeys = Object.keys(templateLocksFor({ doubleElim: false, advanced: false }));
  const freeKeys = STAGE_TEMPLATES.map((t) => t.key).filter((k) => !lockedKeys.includes(k));

  it("enumerates the templates from format-templates.ts, with a floor, and both halves of the split are non-empty", () => {
    expect(STAGE_TEMPLATES.length, "templates enumerated").toBeGreaterThanOrEqual(16);
    expect(freeKeys.length, "free templates").toBeGreaterThanOrEqual(10);
    expect(lockedKeys.length, "gated templates").toBeGreaterThanOrEqual(6);
    expect(freeKeys.length + lockedKeys.length).toBe(STAGE_TEMPLATES.length);
    // The two ways to read a gate agree: the builder's lock list and the raw stage-kind gates.
    for (const t of STAGE_TEMPLATES) expect(gated(t.key), t.key).toBe(lockedKeys.includes(t.key));
  });

  it("the kinds row 1 names (league, group, knockout, swiss, and the stepladder of Group + Stepladder) pass BOTH gates, and are really in the free templates", () => {
    const NAMED = ["league", "group", "knockout", "stepladder", "swiss"];
    const freeKinds = new Set(freeKeys.flatMap(kindsOf));
    for (const kind of NAMED) {
      expect(stageNeedsDoubleElimGate(kind), `${kind} / double elimination gate`).toBe(false);
      expect(stageNeedsAdvancedFormatsGate({ kind }), `${kind} / advanced formats gate`).toBe(false);
      expect(freeKinds.has(kind), `${kind} is the kind of a free template`).toBe(true);
    }
  });

  it("the hover note names every free template by the picker's own name and no gated one, in every language", () => {
    let named = 0;
    for (const locale of LOCALES) {
      const note = MARKETING[locale][`${ROW.core}.note`]!;
      expect(note, `${locale}: the note exists`).toBeTruthy();
      for (const key of freeKeys) {
        expect(note, `${locale}: names ${key}`).toContain(pickerName(locale, key));
        named++;
      }
      for (const key of lockedKeys) {
        expect(note, `${locale}: leaves out ${key}, which a plan can lack`).not.toContain(pickerName(locale, key));
      }
    }
    expect(named, "anti-vacuity: every free template in four languages").toBe(freeKeys.length * LOCALES.length);
  });
});
