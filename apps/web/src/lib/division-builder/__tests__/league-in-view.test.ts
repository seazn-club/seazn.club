// P1 g2 #172: for a team sport League is always among the first five formats. The team sports are the registry's own (the
// engine's entrant model says they open on teams), the offer is the sport's own, and the plan is the builder's opening one.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { buildTemplateStages, templatesForSport } from "@/lib/format-templates";
import { defaultMatchMinutes } from "@/lib/match-length";
import { formatPickerView } from "../format-choice";
import { OPENING_PLAN, SUGGESTED_COUNT, openingKnobs } from "../model";

const modelOf = (key: string) => effectiveEntrantModel(builtinModules.find((m) => m.key === key)!.entrantModel ?? null, null);
const TEAM_SPORTS = builtinModules.map((m) => m.key).filter((key) => modelOf(key).defaultKind === "team");

/** The picker at the builder's opening plan for `sport`, with `template` picked. */
function view(sport: string, teamSport: boolean, template = "knockout") {
  const offer = templatesForSport(sport, modelOf(sport).kinds).map((t) => t.key);
  return formatPickerView({
    offer,
    plan: { ...OPENING_PLAN, matchMinutes: defaultMatchMinutes(sport) },
    template,
    stages: buildTemplateStages(template, openingKnobs(OPENING_PLAN.entrants)),
    showAll: false,
    templateLocks: {},
    carryAllowed: true,
    standingsCarry: "none",
    teamSport,
  });
}
const shown = (v: ReturnType<typeof view>) => v.pickerOrder.filter((k) => !v.folded(k));

describe("League is in view for a team sport", () => {
  it("every team sport in the registry has League in the first five (counts)", () => {
    let checked = 0;
    for (const sport of TEAM_SPORTS) {
      const v = view(sport, true);
      expect(v.suggested, sport).toContain("league");
      expect(shown(v), sport).toHaveLength(SUGGESTED_COUNT);
      expect(shown(v), sport).toContain("league");
      checked++;
    }
    console.info(`[league-in-view] ${checked} team sports`);
    expect(checked).toBeGreaterThan(0);
  });

  it("picking a folded format keeps League in view", () => {
    const folded = view("football", true).pickerOrder.at(SUGGESTED_COUNT)!;
    const v = view("football", true, folded);
    expect(shown(v)).toContain(folded);
    expect(shown(v)).toContain("league");
    expect(shown(v)).toHaveLength(SUGGESTED_COUNT);
  });

  it("an individual sport's order is unchanged", () => {
    expect(modelOf("badminton").defaultKind).toBe("individual");
    const ranked = view("badminton", false);
    // Premise: badminton's ranking leaves League outside the five, so pinning it would move it.
    expect(ranked.suggested).not.toContain("league");
  });
});
