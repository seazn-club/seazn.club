// P1 G3: the builder's "Groups → Super groups → Knockout" card (needs 12 entrants; Create sends three stages with their
// timings), and the Review step of an Americano (#341: no Points or Tie-breaks rows, one personal-points line).
//
// single-sport: badminton stands in; the card's shape does not read the sport, and the sport only decides who may play an
// Americano.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { sportOptionsFrom } from "@/lib/sport-options";
import superGroups from "@/server/templates/catalog/super-groups.json";
import uiEn from "@/dictionaries/en/ui.json";
import { byTestId, currentStep, goToStep, next, pickTemplate, pressCreate, setName, stepError, templateCards, walkToReview } from "./_division-builder-driver";

const { apiV1Mock } = vi.hoisted(() => ({ apiV1Mock: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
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

const en = uiEn as Record<string, string>;
const badminton = builtinModules.find((m) => m.key === "badminton")!;
const SPORTS: SportOption[] = sportOptionsFrom(
  [{ key: "badminton", name: "Badminton" }],
  Object.entries(badminton.variants as Record<string, Record<string, unknown>>).map(([v, config]) => ({ sport_key: "badminton", key: v, name: v, is_system: true, config })),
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
    viewerPlan: "pro",
  });
type H = ReturnType<typeof mount>;

/** The planner's box, as the organiser types it. */
const typeEntrants = (h: H, value: string) => (propsOf(byTestId(h, "division-builder-plan-entrants")!).onChange as (e: unknown) => void)({ target: { value } });
const card = (h: H) => templateCards(h).find((e) => propsOf(e)["data-template"] === "groups_super_ko")!;
const radio = (h: H) => walk(card(h)).find((e) => e.type === "input" && propsOf(e).type === "radio")!;
/** The least field, from the catalog template this format mirrors. */
const LEAST = Math.min(...superGroups.divisions[0]!.entrantCountOptions);
const REASON = en["divBuilder.format.groupsSuperKo.minimum"]!.replace("{min}", String(LEAST));

function toFormat(): H {
  const h = mount();
  setName(h, "Open");
  next(h);
  expect(currentStep(h)).toBe("format");
  return h;
}

beforeEach(() => {
  apiV1Mock.mockReset();
  apiV1Mock.mockResolvedValue({ id: "d1", slug: "open" });
});

describe("Groups → Super groups → Knockout in the builder", () => {
  it("11 entrants: the card says why and cannot be chosen; 12: it can", () => {
    const h = toFormat();
    typeEntrants(h, String(LEAST - 1));
    expect(propsOf(card(h))["aria-disabled"]).toBe("true");
    expect(propsOf(radio(h)).disabled).toBe(true);
    expect(textOf(card(h))).toContain(REASON);
    typeEntrants(h, String(LEAST));
    expect(propsOf(card(h))["aria-disabled"]).toBeUndefined();
    expect(propsOf(radio(h)).disabled).toBe(false);
    expect(textOf(card(h))).not.toContain(REASON);
  });

  it("picked, then the field shrank: Next stops on the reason", () => {
    const h = toFormat();
    typeEntrants(h, String(LEAST));
    pickTemplate(h, "groups_super_ko");
    typeEntrants(h, String(LEAST - 1));
    next(h);
    expect(currentStep(h)).toBe("format");
    expect(stepError(h)).toContain(REASON);
  });

  it("Create sends the three stages with their timings, groups of four for the field", async () => {
    const h = mount();
    setName(h, "Open");
    goToStep(h, "format");
    typeEntrants(h, "16");
    pickTemplate(h, "groups_super_ko");
    walkToReview(h);
    pressCreate(h);
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const call = apiV1Mock.mock.calls.find((c) => String(c[0]).endsWith("/divisions"))!;
    const sent = (call[1] as { json: { stages: { kind: string; seq: number; config: { pools?: { count: number } }; progression: { timing: string } | null }[] } }).json.stages;
    const [first, second] = superGroups.divisions[0]!.stages;
    expect(sent.map((s) => s.kind)).toEqual(superGroups.divisions[0]!.stages.map((s) => s.kind));
    expect(sent.map((s) => s.seq)).toEqual([1, 2, 3]);
    expect(sent.map((s) => s.progression?.timing ?? null)).toEqual([null, "setup", "setup"]);
    expect([sent[0]!.config.pools?.count, sent[1]!.config.pools?.count]).toEqual([16 / first!.poolSize!, second!.groups]);
  });
});

// Review I1: the planned field is a guess, so the organiser can say how many groups.
describe("Groups → Super groups → Knockout: the Pools box", () => {
  it("opens at one group per about four of the planned field, and the typed count is what Create sends", async () => {
    const h = mount();
    setName(h, "Open");
    goToStep(h, "format");
    typeEntrants(h, "24");
    pickTemplate(h, "groups_super_ko");
    const box = () => h.tree().find((e) => e.type === "input" && propsOf(e)["data-format-bound"] === "pools")!;
    expect(propsOf(box()).value).toBe(24 / superGroups.divisions[0]!.stages[0]!.poolSize!);
    expect(propsOf(box()).min).toBe(3);
    (propsOf(box()).onChange as (e: unknown) => void)({ target: { value: "5" } });
    walkToReview(h);
    pressCreate(h);
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const call = apiV1Mock.mock.calls.find((c) => String(c[0]).endsWith("/divisions"))!;
    const sent = (call[1] as { json: { stages: { config: { pools?: { count: number } } }[] } }).json.stages;
    expect(sent[0]!.config.pools?.count).toBe(5);
  });
});

describe("#341: an Americano's Review", () => {
  it("has no Points or Tie-breaks row, and says it ranks by personal points once", () => {
    const h = mount();
    const individual = h.tree().find((e) => e.type === "label" && propsOf(e)["data-entrant-kind"] === "individual");
    expect(individual, "badminton offers an individual chip").toBeDefined();
    (propsOf(walk(individual!).find((e) => e.type === "input")!).onChange as () => void)();
    setName(h, "Open");
    goToStep(h, "format");
    pickTemplate(h, "americano");
    walkToReview(h);
    const rows = h.tree().filter((e) => e.type === "li" && typeof propsOf(e)["data-review-row"] === "string");
    const ids = rows.map((r) => propsOf(r)["data-review-row"]);
    expect(ids, "the receipt drew its other rows").toContain("rules");
    expect(ids).not.toContain("points");
    expect(ids).not.toContain("tiebreaks");
    const line = en["stageCard.summary.personalPoints"]!;
    expect(rows.map((r) => textOf(r)).join(" ").split(line).length - 1).toBe(1);
  });
});
