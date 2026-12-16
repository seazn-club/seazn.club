// P1 g2 #46/#48: the Format step's planner holds a Match length box, and a format that needs more than the planner's hours
// says "over your N hours" on its card and on Review. The Fixtures tab's Format dialog has no hours box, so it never says it.
//
// Football at its own default length (90 minutes), the builder's opening plan (16 entrants, 2 pitches, 4 hours): a knockout
// is 15 matches, 675 minutes, against 240. Expected copy is the en dictionary's, filled in here.
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import type { ReactElement, ReactNode } from "react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { DivisionFormatDialog } from "@/components/v2/rules/division-format";
import { templatesForSport } from "@/lib/format-templates";
import { sportOptionsFrom } from "@/lib/sport-options";
import uiEn from "@/dictionaries/en/ui.json";
import { byTestId, currentStep, next, pickTemplate, setName, type BuilderIsland } from "./_division-builder-driver";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));

const UI = uiEn as Record<string, string>;
const football = builtinModules.find((m) => m.key === "football")!;
const SPORTS: SportOption[] = sportOptionsFrom(
  [{ key: "football", name: "Football" }],
  Object.entries(football.variants as Record<string, Record<string, unknown>>).map(([key, config]) => ({ sport_key: "football", key, name: key, is_system: true, config })),
  () => {
    const model = effectiveEntrantModel(football.entrantModel ?? null, null);
    return { kinds: model.kinds, defaultKind: model.defaultKind };
  },
);
const mount = () =>
  renderIsland(DivisionBuilder, {
    orgTz: "UTC",
    competitionId: "c1",
    orgSlug: "org",
    compSlug: "comp",
    sports: SPORTS,
    constraintsAllowed: true,
    archivedSlotsExplainRefusal: false,
    viewerPlan: "pro",
  });

const overText = (hours: number) => UI[`divBuilder.card.overHours.${hours === 1 ? "one" : "other"}`]!.replace("{count}", String(hours));
const change = (h: BuilderIsland, id: string, value: string) =>
  (propsOf(byTestId(h, id)!).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const blur = (h: BuilderIsland, id: string) => (propsOf(byTestId(h, id)!).onBlur as () => void)();
const focus = (h: BuilderIsland, id: string) => (propsOf(byTestId(h, id)!).onFocus as () => void)();
const value = (h: BuilderIsland, id: string) => String(propsOf(byTestId(h, id)!).value);
/** A card's warning line, or null when it has none. */
const cardWarning = (h: BuilderIsland, key: string) => {
  const el = byTestId(h, `division-builder-over-hours-${key}`);
  return el ? textOf(el) : null;
};
const estimate = (h: BuilderIsland, key: string) => textOf(byTestId(h, `division-builder-estimate-${key}`)!);
/** The builder on the Format step. */
function onFormat() {
  const h = mount();
  setName(h, "Open");
  next(h);
  expect(currentStep(h)).toBe("format");
  return h;
}

describe("the planner's Match length box (#46)", () => {
  it("opens at the sport's default, the same value the Division rules box holds", () => {
    const h = onFormat();
    expect(value(h, "division-builder-plan-minutes")).toBe("90");
    expect(value(h, "division-builder-match-minutes")).toBe("90");
  });

  it("typing 20 changes the card estimate and the schedule box, and clears the warning", () => {
    const h = onFormat();
    const before = estimate(h, "knockout");
    expect(cardWarning(h, "knockout")).not.toBeNull();
    change(h, "division-builder-plan-minutes", "20");
    expect(value(h, "division-builder-match-minutes")).toBe("20");
    expect(estimate(h, "knockout")).not.toBe(before);
    expect(cardWarning(h, "knockout")).toBeNull();
  });

  it("an emptied box stays empty until blur, then shows the length again", () => {
    const h = onFormat();
    change(h, "division-builder-plan-minutes", "");
    expect(value(h, "division-builder-plan-minutes")).toBe("");
    expect(value(h, "division-builder-match-minutes")).toBe("90");
    blur(h, "division-builder-plan-minutes");
    expect(value(h, "division-builder-plan-minutes")).toBe("90");
  });

  it("90 deleted digit by digit and left empty: the length held at focus comes back, not the 9 passed on the way", () => {
    const h = onFormat();
    focus(h, "division-builder-plan-minutes");
    change(h, "division-builder-plan-minutes", "9");
    expect(value(h, "division-builder-match-minutes"), "premise: the 9 was committed on the way").toBe("9");
    change(h, "division-builder-plan-minutes", "");
    blur(h, "division-builder-plan-minutes");
    expect(value(h, "division-builder-plan-minutes")).toBe("90");
    expect(value(h, "division-builder-match-minutes")).toBe("90");
  });
});

describe("over your N hours (#48)", () => {
  it("football, 16 entrants, 2 pitches, 4 hours: the knockout card says so, and Review says it again", () => {
    const h = onFormat();
    expect(cardWarning(h, "knockout")).toBe(overText(4));
    pickTemplate(h, "knockout");
    next(h);
    next(h);
    expect(currentStep(h)).toBe("review");
    expect(textOf(byTestId(h, "division-builder-review-over-hours")!)).toBe(overText(4));
  });

  it("enough hours: neither the card nor Review says anything", () => {
    const h = onFormat();
    change(h, "division-builder-plan-hours", "12");
    expect(cardWarning(h, "knockout")).toBeNull();
    pickTemplate(h, "knockout");
    next(h);
    next(h);
    expect(currentStep(h)).toBe("review");
    expect(byTestId(h, "division-builder-review-over-hours")).toBeUndefined();
  });

  it("one hour is singular", () => {
    const h = onFormat();
    change(h, "division-builder-plan-hours", "1");
    expect(cardWarning(h, "knockout")).toBe(overText(1));
    expect(overText(1)).toBe("over your 1 hour");
  });

  // Badminton takes individual players, so the Americano card is pickable. On one court and one hour the card is over either way; the line
  // and the warning must be the same before and after the tap, both worked on the planner's court.
  it("badminton, one court: an unpicked Americano is estimated on the planner's court, so picking it changes neither line nor warning", () => {
    const badminton = builtinModules.find((m) => m.key === "badminton")!;
    const sports = sportOptionsFrom(
      [{ key: "badminton", name: "Badminton" }],
      Object.entries(badminton.variants as Record<string, Record<string, unknown>>).map(([key, config]) => ({ sport_key: "badminton", key, name: key, is_system: true, config })),
      () => {
        const model = effectiveEntrantModel(badminton.entrantModel ?? null, null);
        return { kinds: model.kinds, defaultKind: model.defaultKind };
      },
    );
    const h = renderIsland(DivisionBuilder, { orgTz: "UTC", competitionId: "c1", orgSlug: "org", compSlug: "comp", sports, constraintsAllowed: true, archivedSlotsExplainRefusal: false, viewerPlan: "pro" });
    setName(h, "Open");
    next(h);
    change(h, "division-builder-plan-venues", "1");
    change(h, "division-builder-plan-hours", "1");
    const before = { line: estimate(h, "americano"), warning: cardWarning(h, "americano") };
    expect(before.warning, "premise: the card is over the hour").toBe(overText(1));
    pickTemplate(h, "americano");
    expect({ line: estimate(h, "americano"), warning: cardWarning(h, "americano") }).toEqual(before);
  });

  it("the Format dialog, on the same numbers, shows no warning", () => {
    const expand = (node: ReactNode): ReactElement[] =>
      walk(node).flatMap((el) => (el.type === Modal ? [el, ...expand(propsOf(el).footer as ReactNode)] : [el]));
    const dialog = renderIsland(
      DivisionFormatDialog,
      {
        divisionId: "d1",
        sportKey: "football",
        stages: [],
        offer: templatesForSport("football", ["team"]).map((t) => t.key),
        entrantKinds: ["team"],
        templateLocks: {},
        carryAllowed: true,
        viewerPlan: "pro" as const,
        entrants: 16,
        places: 2,
        matchMinutes: 90,
        locked: false,
        canEdit: true,
        onClose: () => {},
      },
      expand,
    );
    const ids = dialog.tree().map((e) => String(propsOf(e)["data-testid"] ?? ""));
    // Premise: the dialog drew the knockout card's estimate, the one that warns in the builder.
    expect(ids).toContain("division-builder-estimate-knockout");
    expect(ids.filter((id) => id.startsWith("division-builder-over-hours-"))).toEqual([]);
  });
});
