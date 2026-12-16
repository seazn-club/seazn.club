// The picked card's entrant line for a format the organiser's plan does not include (plan limits PR 2, B4 fix): the card carries the Pro
// badge and Next refuses it, so "Community: up to 32 entrants" would state a limit for something the plan cannot use. The line then names
// no plan: the format's own maximum, or no line for a format with none.
//
// "Not included" is the very question that draws the badge (`templateLocks[key] !== undefined`), so the locks here come from the same
// function the pages call (`templateLocksFor`) fed with the catalogue's own rows (`planBool`); no list of gated formats is typed in this file.
// Single-sport reason: badminton offers every template but the pair rotations' pair gate, and the line reads stage kinds only, not the sport.
import { afterAll, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { engineEntrantChoice } from "@/lib/__tests__/_engine-entrant-kinds";
import { planBool, planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { capLine, capLineText, formatPickerView } from "@/lib/division-builder/format-choice";
import { OPENING_PLAN, openingKnobs } from "@/lib/division-builder/model";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages, STAGE_TEMPLATES } from "@/lib/format-templates";
import { sql } from "@/lib/db";
import { templateLocksFor } from "@/server/usecases/format-gates";
import uiEn from "@/dictionaries/en/ui.json";
import { byTestId, goToStep, pickTemplate, setName } from "./_division-builder-driver";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));

vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));

const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "entrants.per_division.max";
const UI = uiEn as Record<string, string>;
const BADMINTON: SportOption = { key: "badminton", name: "Badminton", variants: [{ key: "bwf", name: "BWF", system: true }], entrants: engineEntrantChoice("badminton") };
// The builder's opening plan with the match length the type requires (the cap line never reads it).
const PLAN = { ...OPENING_PLAN, matchMinutes: 30 };
const ALL = STAGE_TEMPLATES.map((t) => t.key);

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const locksFor = async (plan: "community" | "pro") =>
  templateLocksFor({ doubleElim: await planBool(sql, plan, "formats.double_elim"), advanced: await planBool(sql, plan, "formats.advanced") });
const msgEn = (key: string, vars?: Record<string, string | number>) => Object.entries(vars ?? {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), UI[key]!);

describe.skipIf(!HAS_DB)("a gated format's card line names no plan, for every template", () => {
  it("every template under Community's real locks: a locked one says its own maximum or nothing, an unlocked one keeps the plan line", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    const locks = await locksFor("community");
    let gated = 0, open = 0, differs = 0, gatedNoMax = 0;
    for (const key of ALL) {
      const stages = buildTemplateStages(key, openingKnobs(OPENING_PLAN.entrants));
      const max = formatMaxEntrants(stages[0]!);
      const view = formatPickerView({
        offer: ALL, plan: PLAN, template: key, stages, showAll: true, templateLocks: locks, carryAllowed: true, standingsCarry: "none",
        entrantCap: { cap, community: true, proFigure: null },
      });
      if (locks[key] !== undefined) {
        expect(view.capLine, `${key}: the Pro badge is on, so no plan is named`).toEqual(max === null ? { kind: "none" } : { kind: "format", max });
        expect(capLineText(view.capLine, msgEn as never, "en") ?? "", `${key}: never names Community or Pro`).not.toMatch(/Community|Pro/);
        // The line the card said before this fix, for the same format: it named Community.
        if (JSON.stringify(capLine(cap, max, true, false)) !== JSON.stringify(view.capLine)) differs++;
        if (max === null) gatedNoMax++;
        gated++;
      } else {
        expect(view.capLine, `${key}: not gated, the line is the plan rule's`).toEqual(max === null || max > cap ? { kind: "plan", cap, max } : { kind: "format", max });
        open++;
      }
    }
    // The count is printed so a run that read nothing cannot pass for one that read the gated formats.
    console.log(`gated-format card lines: ${gated} gated of ${ALL.length} templates (${gatedNoMax} with no maximum), ${open} not gated; ${differs} changed by the fix`);
    expect(gated, "anti-vacuity: Community has gated formats").toBeGreaterThan(0);
    expect(open, "anti-vacuity: and formats it can use").toBeGreaterThan(0);
    expect(gated + open).toBe(ALL.length);
    expect(differs, "the old line named Community for a gated format; the fix changes it").toBeGreaterThan(0);
    expect(Object.keys(locks).length, "the badge's own source says the same number of formats are gated").toBe(gated);
  });

  it("a format the plan includes has no lock: Pro sees every format with the format-only rule, nothing named", async () => {
    const locks = await locksFor("pro");
    expect(Object.keys(locks).length, "premise: Pro has no gated format").toBe(0);
    let checked = 0;
    for (const key of ALL) {
      const stages = buildTemplateStages(key, openingKnobs(OPENING_PLAN.entrants));
      const max = formatMaxEntrants(stages[0]!);
      const view = formatPickerView({
        offer: ALL, plan: PLAN, template: key, stages, showAll: true, templateLocks: locks, carryAllowed: true, standingsCarry: "none",
        entrantCap: { cap: null, community: false, proFigure: null },
      });
      expect(view.capLine, key).toEqual(max === null ? { kind: "none" } : { kind: "format", max });
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });

  it("through the builder: the Community card for a gated format shows no plan line (and the Pro badge is on it), only the format's own maximum where it has one; an ungated one still does", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    const locks = await locksFor("community");
    const maxOf = (k: (typeof ALL)[number]) => formatMaxEntrants(buildTemplateStages(k, openingKnobs(OPENING_PLAN.entrants))[0]!);
    const lockedKey = ALL.find((k) => locks[k] !== undefined && maxOf(k) === null)!;
    const lockedWithMax = ALL.find((k) => locks[k] !== undefined && maxOf(k) !== null)!;
    const openKey = ALL.find((k) => locks[k] === undefined && (maxOf(k) ?? Infinity) > cap)!;
    expect(lockedKey, "premise: a gated format without a maximum exists").toBeTruthy();
    expect(lockedWithMax, "premise: and one with a maximum").toBeTruthy();
    expect(openKey, "premise: an ungated format above the plan's figure exists").toBeTruthy();
    const mount = () => {
      const h = renderIsland(DivisionBuilder, {
        orgTz: "UTC",
        competitionId: "c1", orgSlug: "org", compSlug: "comp", sports: [BADMINTON], recentSports: ["badminton"], viewerPlan: "community",
        templateLocks: locks, entrantCap: { cap, community: true, proFigure: null },
      });
      setName(h, "Gated line");
      goToStep(h, "format");
      return h;
    };
    const h1 = mount();
    pickTemplate(h1, lockedKey);
    expect(byTestId(h1, "division-builder-max-entrants"), `${lockedKey}: no line on a gated card without a maximum`).toBeUndefined();
    const h3 = mount();
    pickTemplate(h3, lockedWithMax);
    const own = byTestId(h3, "division-builder-max-entrants");
    expect(own && String(propsOf(own)["data-cap-line"]), `${lockedWithMax}: the format's own line`).toBe("format");
    expect(textOf(own!)).toContain(String(maxOf(lockedWithMax)));
    expect(textOf(own!), "and no plan is named").not.toMatch(/Community|Pro/);
    const h2 = mount();
    pickTemplate(h2, openKey);
    const line = byTestId(h2, "division-builder-max-entrants");
    expect(line && String(propsOf(line)["data-cap-line"])).toBe("plan");
    expect(textOf(line!)).toContain("Community");
  });
});
