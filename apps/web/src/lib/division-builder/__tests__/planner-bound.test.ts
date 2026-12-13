// Plan limits PR 4, D8b (walkthrough #290): the new-division planner followed a typed 64 (`PLAN_BOUNDS`), so a viewer who typed 200 teams
// or players read 64 with no word said, and an Event Pass holder (128 per division since D8) was cut at 64. The bound is now the viewer's
// effective limit: the lower of the plan's figure (`getLimit` for this competition: a pass, a staff limit, the plan) and the picked
// format's maximum, the same two figures the picked card states (`capLine`). When a typed number is cut, the line says why and what
// next (`limitStep`).
//
// Where the expected values come from, never from the code under test:
//   * the plan figures are `plan_entitlements` rows read straight from the table (`planFiniteInt`), never typed;
//   * a format's maximum is `formatMaxEntrants` of the template's own first stage (itself pinned against the real generators by
//     format-max-entrants.test.ts);
//   * the picked card's own figure is `capLine`, the authority D8 shipped: the bound must be the number that card binds on;
//   * the largest field any format starts is read here from every template, not from the module's own constant;
//   * each sentence is the dictionary's own entry in each language with the numbers put in, grouped the way that language groups them.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { capLine } from "@/lib/division-builder/format-choice";
import { plannerBound, plannerCeiling, plannerClampText, type PlannerBound } from "@/lib/division-builder/planner-bound";
import { openingKnobs } from "@/lib/division-builder/model";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages, STAGE_TEMPLATES } from "@/lib/format-templates";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION } from "@/lib/online-chess-cap";
import { ONLINE_SIZES } from "@/lib/online-chess-package";
import type { LimitStep } from "@/lib/viewer-plan";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "entrants.per_division.max";
const LOCALES = [
  { locale: "en", ui: enUi },
  { locale: "es", ui: esUi },
  { locale: "fr", ui: frUi },
  { locale: "nl", ui: nlUi },
] as const;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

/** A template's first stage's maximum at the opening knobs for a field of `n` (what the builder's picked card carries). */
const maxOf = (template: string, n = 16): number | null => formatMaxEntrants(buildTemplateStages(template, openingKnobs(n))[0]!);
const TEMPLATES = STAGE_TEMPLATES.map((t) => t.key);
const grouped = (locale: string, n: number) => new Intl.NumberFormat(locale).format(n);
const sentence = (ui: Record<string, string>, key: string, vars: Record<string, string>) =>
  Object.entries(vars).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), ui[key]!);

describe.skipIf(!HAS_DB)("the planner's bound from the plan table (D8b)", () => {
  it("each plan's own figure binds on a format that starts more than it: Community, Pro and the Event Pass, read from plan_entitlements", async () => {
    const figures = {
      community: await planFiniteInt(sql, "community", KEY),
      pro: await planFiniteInt(sql, "pro", KEY),
      event_pass: await planFiniteInt(sql, "event_pass", KEY),
    };
    // Premise: three different figures, rising, so a bound that ignored the plan (a typed 64) cannot agree with all of them.
    expect(figures.community, "Community < Pro").toBeLessThan(figures.pro);
    expect(figures.pro, "Pro < the Event Pass").toBeLessThan(figures.event_pass);
    const roomy = maxOf("knockout");
    expect(roomy, "premise: the roomy format starts more than any plan holds").toBeGreaterThan(figures.event_pass);
    let checked = 0;
    for (const [plan, cap] of Object.entries(figures)) {
      expect(plannerBound(cap, roomy, false), `${plan}`).toEqual({ max: cap, by: "plan" });
      checked++;
    }
    expect(checked, "anti-vacuity: three plans").toBe(3);
  });

  it("a format whose maximum is lower than the plan's figure wins, for the pass and for Pro: the same cap, a different binder", async () => {
    const pass = await planFiniteInt(sql, "event_pass", KEY);
    const lowers = TEMPLATES.map((key) => ({ key, max: maxOf(key) })).filter((t): t is { key: string; max: number } => t.max !== null && t.max < pass);
    expect(lowers.map((t) => t.key), "premise: some templates start fewer than the pass holds (a league's lines grow with the square of its field)").toContain("league");
    expect(lowers.map((t) => t.key), "and the pair rotations").toContain("americano");
    for (const t of lowers) expect(plannerBound(pass, t.max, false), `${t.key}: the format wins at ${pass}`).toEqual({ max: t.max, by: "format" });
    // The differential, on one format: a roomy cap leaves the format's own figure, a cap below it leaves the cap.
    const league = maxOf("league")!;
    expect(plannerBound(league + 1, league, false)).toEqual({ max: league, by: "format" });
    expect(plannerBound(league - 1, league, false)).toEqual({ max: league - 1, by: "plan" });
  });

  it("the picked card's own figure is the bound: for every template, at every cap, Community or not, the bound is the number the card binds on", async () => {
    const caps = [
      await planFiniteInt(sql, "community", KEY),
      await planFiniteInt(sql, "pro", KEY),
      await planFiniteInt(sql, "event_pass", KEY),
      null,
    ];
    let checked = 0;
    let planBinds = 0;
    let formatBinds = 0;
    let ceilingBinds = 0;
    for (const key of TEMPLATES) {
      for (const n of [2, 16, 64, 128]) {
        const pickedMax = maxOf(key, n);
        for (const cap of caps) {
          for (const community of [true, false]) {
            const line = capLine(cap, pickedMax, community, false);
            const bound = plannerBound(cap, pickedMax, false);
            // The card states one figure that binds: Community's plan line names the plan's own, the format line the lower of the two,
            // and no line at all means neither the plan nor the format has a limit.
            const want = line.kind === "plan" ? line.cap : line.kind === "format" ? line.max : plannerCeiling();
            expect(bound.max, `${key} at ${n}, cap ${cap}, community ${community}`).toBe(want);
            if (bound.by === "plan") planBinds++;
            else if (bound.by === "format") formatBinds++;
            else ceilingBinds++;
            checked++;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: template x field x cap x viewer").toBe(TEMPLATES.length * 4 * caps.length * 2);
    expect(planBinds, "the plan binds somewhere").toBeGreaterThan(0);
    expect(formatBinds, "the format binds somewhere").toBeGreaterThan(0);
    expect(ceilingBinds, "the ceiling binds somewhere (no plan limit on a format with no maximum)").toBeGreaterThan(0);
  });
});

describe("the planner's bound where nothing states a limit (D8b)", () => {
  it("no plan limit known (a harness, an unread figure, no competition): the picked format's maximum, never a typed 64", () => {
    let checked = 0;
    for (const key of TEMPLATES) {
      const max = maxOf(key);
      if (max === null) continue;
      expect(plannerBound(null, max, false), key).toEqual({ max, by: "format" });
      checked++;
    }
    expect(checked, "anti-vacuity: most templates state a maximum").toBeGreaterThan(TEMPLATES.length / 2);
    // And the figure is not the old literal: at least one format starts more than 64, at least one fewer.
    const maxes = TEMPLATES.map((k) => maxOf(k)).filter((m): m is number => m !== null);
    expect(maxes.some((m) => m > 64)).toBe(true);
    expect(maxes.some((m) => m < 64)).toBe(true);
  });

  it("neither a limit nor a format maximum (a ladder, on a plan with no limit): the largest field any template starts, read from every template", () => {
    const maxes = TEMPLATES.map((k) => maxOf(k)).filter((m): m is number => m !== null);
    expect(TEMPLATES.some((k) => maxOf(k) === null), "premise: a template with no maximum").toBe(true);
    const largest = Math.max(...maxes);
    expect(plannerCeiling()).toBe(largest);
    expect(plannerBound(null, null, false)).toEqual({ max: largest, by: "ceiling" });
    // The ceiling is at least what the pass holds, so a bound is never lowered by it where a limit is stated.
    expect(largest, "premise: the ceiling is above every plan figure").toBeGreaterThan(128);
    // A stated plan limit binds over the ceiling, on the same format.
    expect(plannerBound(40, null, false)).toEqual({ max: 40, by: "plan" });
  });

  it("an online chess division is held to the online maximum on every plan, as its card says (the format's side is the lower of the two)", () => {
    // The online maximum is the largest size ON SALE (the ladder the receipt and the pay door offer; 256 came off sale and only a package
    // already stored at it still reaches the platform's 256), read from the ladder itself, never from the bound's own constant.
    const onSale = Math.max(...ONLINE_SIZES);
    expect(ONLINE_SIZES.length, "premise: the ladder on sale is not empty").toBeGreaterThan(0);
    expect(onSale, "premise: the largest size on sale is BELOW the platform's cap, so the two cannot be mistaken for each other").toBeLessThan(
      ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION,
    );
    expect(plannerBound(null, null, true)).toEqual({ max: onSale, by: "format" });
    expect(plannerBound(null, 4096, true)).toEqual({ max: onSale, by: "format" });
    // A format that starts more than the ladder but fewer than the platform's cap: only the ladder binds (the platform's cap is judged at the doors).
    expect(plannerBound(null, onSale + 1, true), "one past the largest size on sale").toEqual({ max: onSale, by: "format" });
    expect(plannerBound(null, ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION, true), "at the platform's cap").toEqual({ max: onSale, by: "format" });
    expect(plannerBound(null, onSale, true), "a format that starts exactly the largest size").toEqual({ max: onSale, by: "format" });
    expect(plannerBound(null, 100, true), "a format below the online maximum keeps its own").toEqual({ max: 100, by: "format" });
    expect(plannerBound(64, null, true), "a plan limit below the online maximum binds").toEqual({ max: 64, by: "plan" });
    // The plan limit above the ladder: the online maximum is the lower of the two and binds, on the format's side.
    expect(plannerBound(onSale + 64, null, true), "a plan limit above the online maximum").toEqual({ max: onSale, by: "format" });
  });

  it("a tie goes to the format: a bigger plan would add nothing there, so the line never offers one", () => {
    expect(plannerBound(100, 100, false)).toEqual({ max: 100, by: "format" });
  });
});

describe("the line that explains a cut (D8b)", () => {
  const msgFor = (ui: Record<string, string>) => (key: string, vars?: Record<string, string | number>) =>
    sentence(ui, key, Object.fromEntries(Object.entries(vars ?? {}).map(([k, v]) => [k, String(v)])));
  const PLAN_BOUND: PlannerBound = { max: 64, by: "plan" };

  it("a plan limit names the limit and the next step the one rule gives: Community the plan, Pro the pass, a held pass or nothing on sale a conversation", () => {
    let checked = 0;
    const stepKey: Record<LimitStep, string> = { upgrade: "divBuilder.plan.clamp.stepUpgrade", pass: "limitStep.pass", contact: "limitStep.contact" };
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const seen = new Set<string>();
      for (const step of ["upgrade", "pass", "contact"] as const) {
        const text = plannerClampText({ bound: PLAN_BOUND, typed: 200, step, firstKind: "league" }, msgFor(ui) as never, loc.locale);
        const first = sentence(ui, "divBuilder.plan.clamp.plan", { cap: grouped(loc.locale, 64) });
        expect(text, `${loc.locale}/${step}`).toBe(`${first} ${sentence(ui, stepKey[step], {})}`);
        expect(text, `${loc.locale}/${step}: no placeholder is left unfilled`).not.toMatch(/[{}]/);
        seen.add(text);
        checked++;
      }
      expect(seen.size, `${loc.locale}: the three steps read three different lines`).toBe(3);
    }
    expect(checked, "anti-vacuity: three steps in four languages").toBe(12);
  });

  it("a format's own maximum is the format's refusal sentence with the typed number, and Americano and Mexicano give their own guidance", () => {
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const league = plannerClampText({ bound: { max: 100, by: "format" }, typed: 128, step: "upgrade", firstKind: "league" }, msgFor(ui) as never, loc.locale);
      expect(league, loc.locale).toBe(sentence(ui, "roundrobin.refusal.FORMAT_TOO_MANY_ENTRANTS", { max: grouped(loc.locale, 100), entrants: grouped(loc.locale, 128) }));
      const americano = plannerClampText({ bound: { max: 32, by: "format" }, typed: 40, step: "pass", firstKind: "americano" }, msgFor(ui) as never, loc.locale);
      expect(americano, loc.locale).toBe(sentence(ui, "americano.err.AMERICANO_FIELD_CAP", { max: "32" }));
      // No next step is offered at a format's limit: no plan raises it.
      expect(league, `${loc.locale}: no plan step`).not.toContain(sentence(ui, "limitStep.pass", {}));
    }
  });

  it("the ceiling says how many the planner takes", () => {
    for (const loc of LOCALES) {
      const ui = loc.ui as unknown as Record<string, string>;
      const text = plannerClampText({ bound: { max: 4096, by: "ceiling" }, typed: 9000, step: "upgrade", firstKind: "ladder" }, msgFor(ui) as never, loc.locale);
      expect(text, loc.locale).toBe(sentence(ui, "divBuilder.plan.clamp.ceiling", { max: grouped(loc.locale, 4096) }));
      expect(text).not.toMatch(/[{}]/);
    }
  });
});
