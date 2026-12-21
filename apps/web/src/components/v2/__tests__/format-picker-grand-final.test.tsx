// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2): the BUILDER's mount of the Grand final control - in the format picker's knobs row, under the format
// cards, where Third place sits for a knockout. Driven through the builder itself on the hook harness: the real picker, the real knob, the real create
// request. (The stage card's mount is stage-grand-final.test.tsx; the Format dialog's is division-format.test.tsx.)
//
// What binds this file, from Task 9's review: `replaceStages` keeps a stored `bracketReset` only when the incoming stage's key is ABSENT, and the double_elim
// template's own draft carries an explicit `true`. So the builder must SEND the organiser's current choice. The proof is the request body the real Create
// press posts, folded from the control's own onChange - not a fixture on either end.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { GrandFinalChoice } from "@/components/v2/grand-final-choice";
import { StageGrandFinal } from "@/components/v2/stage-grand-final";
import { STAGE_TEMPLATES, buildTemplateStages } from "@/lib/format-templates";
import { sportOptionsFrom } from "@/lib/sport-options";
import { click, currentStep, goToStep, next, pickTemplate, pressCreate, setName } from "./_division-builder-driver";

const { apiV1Mock, pushMock } = vi.hoisted(() => ({ apiV1Mock: vi.fn(), pushMock: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: pushMock, replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: apiV1Mock,
}));

const badminton = builtinModules.find((m) => m.key === "badminton")!;
const SPORTS: SportOption[] = sportOptionsFrom(
  [{ key: "badminton", name: "Badminton" }],
  Object.keys(badminton.variants).map((key) => ({ sport_key: "badminton", key, name: key, is_system: true, config: null })),
  () => {
    const model = effectiveEntrantModel(badminton.entrantModel ?? null, null);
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
    viewerPlan: "community" as const,
  });
type H = ReturnType<typeof mount>;
const onFormat = (h: H) => {
  setName(h, "Open");
  next(h);
  expect(currentStep(h)).toBe("format");
  click(h, "division-builder-show-all");
};
const control = (h: H) => h.tree().find((e) => e.type === GrandFinalChoice);
const valueOf = (h: H) => (propsOf(control(h)!) as { value: boolean }).value;
const choose = (h: H, value: boolean) => (propsOf(control(h)!) as { onChange: (v: boolean) => void }).onChange(value);
const calls = (re: RegExp) => apiV1Mock.mock.calls.filter(([url]) => re.test(String(url)));
async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
/** Walk a picked format to its Create press and return the stage bodies the real request carried. */
async function created(h: H) {
  goToStep(h, "review");
  expect(currentStep(h), "premise: the builder reached Review").toBe("review");
  pressCreate(h);
  await flush();
  const post = calls(/\/divisions$/).at(-1);
  expect(post, "the create request was sent").toBeTruthy();
  return (post![1] as { json: { stages: { kind: string; config?: Record<string, unknown> }[] } }).json.stages;
}

beforeEach(() => {
  apiV1Mock.mockReset();
  pushMock.mockReset();
  apiV1Mock.mockImplementation(async (url: string) => (String(url).endsWith("/divisions") ? { id: "d1", slug: "open" } : {}));
});

describe("X-DE-9 the builder's picker shows the control for a double elimination, and only for one", () => {
  it("the empty case first: a format with no double elimination shows no Grand final control", () => {
    const h = mount();
    onFormat(h);
    pickTemplate(h, "league");
    expect(control(h)).toBeUndefined();
    pickTemplate(h, "knockout");
    expect(control(h), "a knockout offers Third place, not the Grand final").toBeUndefined();
  });

  it("every template that draws a double elimination shows exactly one control, and every other none (counted over the whole offer)", () => {
    const wants = STAGE_TEMPLATES.map((t) => t.key).filter((key) => buildTemplateStages(key, { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1 }).some((d) => d.kind === "double_elim"));
    expect(wants.length, "premise: at least one format draws a double elimination").toBeGreaterThan(0);
    let shown = 0;
    let absent = 0;
    for (const key of STAGE_TEMPLATES.map((t) => t.key)) {
      const h = mount();
      onFormat(h);
      try {
        pickTemplate(h, key);
      } catch {
        continue; // a card this sport is not offered
      }
      const n = h.tree().filter((e) => e.type === GrandFinalChoice).length;
      if (wants.includes(key)) {
        expect(n, key).toBe(1);
        shown++;
      } else {
        expect(n, key).toBe(0);
        absent++;
      }
    }
    expect(shown, "formats that show it").toBeGreaterThan(0);
    expect(absent, "formats that do not").toBeGreaterThan(0);
  });
});

describe("X-DE-9 the control opens at reset if needed on a new stage, in both mounts", () => {
  it("the builder's mount opens at true, and the stage mount opens at true for a stored reset and at false for a stored stage with no key (mounts asserted = 2)", () => {
    const h = mount();
    onFormat(h);
    pickTemplate(h, "double_elim");
    expect(valueOf(h), "the builder: a new double elimination").toBe(true);

    const stageValue = (config: Record<string, unknown>) =>
      (propsOf(renderIsland(StageGrandFinal, { stageId: "s1", config, locked: false, resetSlot: null, canEdit: true }).tree().find((e) => e.type === GrandFinalChoice)!) as { value: boolean }).value;
    expect(stageValue({ bracketReset: true }), "the stage: the reset a new stage is stored with").toBe(true);
    expect(stageValue({}), "the pair that sees a default applied on read").toBe(false);
  });
});

describe("X-DE-9 the builder SENDS the organiser's current choice (Task 9's carry)", () => {
  it("opened and untouched, the Create request carries bracketReset: true on the double elimination", async () => {
    const h = mount();
    onFormat(h);
    pickTemplate(h, "double_elim");
    const stages = await created(h);
    expect(stages.map((s) => s.kind)).toEqual(["double_elim"]);
    expect(stages[0]!.config?.bracketReset).toBe(true);
  });

  it("Single match chosen on the control reaches the Create request as an explicit false - not the template's own true", async () => {
    const h = mount();
    onFormat(h);
    pickTemplate(h, "double_elim");
    choose(h, false);
    expect(valueOf(h), "the control follows the choice").toBe(false);
    const stages = await created(h);
    expect(Object.hasOwn(stages[0]!.config ?? {}, "bracketReset"), "an explicit key, never an absent one").toBe(true);
    expect(stages[0]!.config?.bracketReset).toBe(false);
  });

  it("the choice survives a detour through another format and back (the knob is the builder's, not the card's)", async () => {
    const h = mount();
    onFormat(h);
    pickTemplate(h, "double_elim");
    choose(h, false);
    pickTemplate(h, "knockout");
    pickTemplate(h, "double_elim");
    expect(valueOf(h)).toBe(false);
    const stages = await created(h);
    expect(stages[0]!.config?.bracketReset).toBe(false);
  });
});
