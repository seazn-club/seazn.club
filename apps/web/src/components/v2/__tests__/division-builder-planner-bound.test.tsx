// Plan limits PR 4, D8b (walkthrough #290): the new-division planner's "teams or players" box followed a typed 64. Typing 200 read as 64 with
// no word said, and an Event Pass holder (128 per division) was cut at 64 too. The box now follows the viewer's effective limit - the lower
// of the plan's figure for this competition (the page's `entrantCap`) and the picked format's maximum - and a cut number says why, and what
// to do next (the one rule, `limitStep`).
//
// Where the expected values come from, never from the code under test: the plan figures are `plan_entitlements` rows (`planFiniteInt`);
// a format's maximum is `formatMaxEntrants` of the template's own first stage; the sentences are the dictionary's own entries with the
// numbers put in. The harness mounts no providers, so the builder reads the DEFAULT competition context: a Community viewer is sent to
// the plan, a Pro viewer to the pass (on sale in the shipped config) and a plan above Pro to a conversation. The same wiring through the
// REAL provider (a held pass) is the last block.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { DictProvider } from "@/components/i18n/dict-provider";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { sql } from "@/lib/db";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { openingKnobs } from "@/lib/division-builder/model";
import { plannerCeiling } from "@/lib/division-builder/planner-bound";
import type { EntrantCap } from "@/lib/division-builder/format-choice";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages } from "@/lib/format-templates";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { byTestId, pickTemplate, templateKeys } from "./_division-builder-driver";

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

const HAS_DB = !!process.env.DATABASE_URL;
const KEY = "entrants.per_division.max";
const en = uiEn as Record<string, string>;
const SPORTS: SportOption[] = [{ key: "generic", name: "Generic", variants: [{ key: "score", name: "Score", system: true }] }];

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});
beforeEach(() => {
  apiV1Mock.mockReset();
  apiV1Mock.mockResolvedValue({ phases: [{ title: "x", sections: [] }] });
});

const mount = (viewerPlan: ViewerPlan, entrantCap?: EntrantCap) =>
  renderIsland(DivisionBuilder, {
    competitionId: "c1",
    orgSlug: "org",
    compSlug: "comp",
    sports: SPORTS,
    recentSports: ["generic"],
    constraintsAllowed: true,
    archivedSlotsExplainRefusal: false,
    viewerPlan,
    ...(entrantCap !== undefined ? { entrantCap } : {}),
  });
type H = ReturnType<typeof mount>;

const capOf = (cap: number | null, viewerPlan: ViewerPlan): EntrantCap => ({ cap, community: viewerPlan === "community", proFigure: null });
const box = (h: H) => propsOf(byTestId(h, "division-builder-plan-entrants")!);
const type = (h: H, value: string) => (box(h).onChange as (e: unknown) => void)({ target: { value } });
const blur = (h: H) => (box(h).onBlur as () => void)();
/** The line the planner draws when it cut a typed number: its text, or null when there is none. */
const clampLine = (h: H): string | null => {
  const el = byTestId(h, "division-builder-plan-clamp");
  return el === undefined ? null : textOf(el);
};
/** The number the planner READS from the box: what the example is drawn for. */
async function readCount(h: H): Promise<number> {
  apiV1Mock.mockClear();
  const el = h.tree().find((e) => e.type === "button" && textOf(e) === en["wizard.showExample"]) ?? h.tree().find((e) => e.type === "button" && textOf(e) === en["wizard.generate"]);
  if (!el) throw new Error("no example button");
  (propsOf(el).onClick as () => void)();
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  expect(apiV1Mock, "the example was asked for").toHaveBeenCalledTimes(1);
  return (apiV1Mock.mock.calls[0]![1] as { json: { count: number } }).json.count;
}
const sentence = (key: string, vars: Record<string, string> = {}) => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), en[key]!);
const maxOf = (template: string, n = 16) => formatMaxEntrants(buildTemplateStages(template, openingKnobs(n))[0]!);
const grouped = (n: number) => new Intl.NumberFormat("en").format(n);

describe.skipIf(!HAS_DB)("the planner follows the plan's limit (D8b)", () => {
  it("each plan reads up to its own figure and no further, and says so past it: Community, Pro and the Event Pass, from the plan table", async () => {
    const figures = [
      { plan: "community", viewer: "community", cap: await planFiniteInt(sql, "community", KEY), step: "divBuilder.plan.clamp.stepUpgrade" },
      { plan: "pro", viewer: "pro", cap: await planFiniteInt(sql, "pro", KEY), step: "limitStep.pass" },
      // A pass holder: the pass's figure on a competition whose organisation is on Community (the gate state is the provider's, last block).
      { plan: "event_pass", viewer: "community", cap: await planFiniteInt(sql, "event_pass", KEY), step: "divBuilder.plan.clamp.stepUpgrade" },
    ] as const;
    let checked = 0;
    for (const f of figures) {
      const h = mount(f.viewer, capOf(f.cap, f.viewer));
      pickTemplate(h, "knockout"); // a format that starts more than any plan holds
      expect(maxOf("knockout")!, "premise: the format starts more than the plan holds").toBeGreaterThan(f.cap);
      expect(box(h).max, `${f.plan}: the box's own bound`).toBe(f.cap);
      // At and under the bound: no line, and the number is read as typed.
      type(h, String(f.cap));
      expect(clampLine(h), `${f.plan}: at the bound`).toBeNull();
      expect(await readCount(h), `${f.plan}: at the bound`).toBe(f.cap);
      type(h, "5");
      expect(clampLine(h), `${f.plan}: under the bound`).toBeNull();
      // Past it: cut to the bound, and the line names the limit and the next step.
      type(h, "200");
      expect(await readCount(h), `${f.plan}: 200 typed`).toBe(f.cap);
      expect(clampLine(h), `${f.plan}: 200 typed`).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: grouped(f.cap) })} ${sentence(f.step)}`);
      checked++;
    }
    expect(checked, "anti-vacuity: three plans").toBe(3);
    expect(new Set(figures.map((f) => f.cap)).size, "premise: three different figures, so a typed 64 cannot agree with all of them").toBe(3);
  });

  it("the line outlives the blur that rewrites the box, and goes when the organiser types a number that fits", async () => {
    const cap = await planFiniteInt(sql, "pro", KEY);
    const h = mount("pro", capOf(cap, "pro"));
    pickTemplate(h, "knockout");
    type(h, "200");
    blur(h);
    expect(box(h).value, "the box now shows what is read").toBe(String(cap));
    expect(clampLine(h), "the explanation is still there after the box was rewritten").toContain(grouped(cap));
    type(h, "30");
    expect(clampLine(h), "a number that fits clears it").toBeNull();
    type(h, String(cap + 1));
    expect(clampLine(h), "and one past it brings it back").not.toBeNull();
    // A second blur with nothing cut leaves no stale line.
    type(h, "30");
    blur(h);
    expect(clampLine(h)).toBeNull();
    expect(box(h).value).toBe("30");
  });

  it("a format whose maximum is lower than the plan's figure binds, with the format's own sentence and no plan step", async () => {
    const pass = await planFiniteInt(sql, "event_pass", KEY);
    const league = maxOf("league")!;
    expect(league, "premise: a league starts fewer than the pass holds").toBeLessThan(pass);
    const h = mount("community", capOf(pass, "community"));
    pickTemplate(h, "league");
    expect(box(h).max).toBe(league);
    type(h, String(pass));
    expect(await readCount(h)).toBe(league);
    expect(clampLine(h)).toBe(sentence("roundrobin.refusal.FORMAT_TOO_MANY_ENTRANTS", { max: grouped(league), entrants: grouped(pass) }));
    expect(clampLine(h), "no plan raises a format's own maximum").not.toContain(en["limitStep.pass"]);
    // The control: the same typed number on a roomy format is the plan's, not the format's.
    pickTemplate(h, "knockout");
    expect(box(h).max).toBe(pass);
    expect(clampLine(h), "back to a format that holds it").toBeNull();
  });

  it("a plan above Pro is sent to a conversation, never to a plan", async () => {
    const cap = await planFiniteInt(sql, "pro", KEY);
    const h = mount("enterprise", capOf(cap, "enterprise"));
    pickTemplate(h, "knockout");
    type(h, String(cap + 1));
    expect(clampLine(h)).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: grouped(cap) })} ${sentence("limitStep.contact")}`);
  });
});

describe("the planner where the plan's limit is not known (D8b)", () => {
  it("no limit read (a harness, an unread figure): the picked format's maximum, never a typed 64", async () => {
    const h = mount("community");
    pickTemplate(h, "knockout");
    const max = maxOf("knockout")!;
    expect(max, "premise: past the old literal").toBeGreaterThan(64);
    expect(box(h).max).toBe(max);
    type(h, "200");
    expect(await readCount(h), "200 is read as 200, not 64").toBe(200);
    expect(clampLine(h), "nothing was cut").toBeNull();
    type(h, String(max + 1));
    expect(await readCount(h)).toBe(max);
    expect(clampLine(h)).toBe(sentence("roundrobin.refusal.FORMAT_TOO_MANY_ENTRANTS", { max: grouped(max), entrants: grouped(max + 1) }));
  });

  it("no limit and no format maximum (a ladder): the largest field any format starts, said when it cuts", async () => {
    const h = mount("pro", capOf(null, "pro"));
    pickTemplate(h, "ladder");
    expect(maxOf("ladder"), "premise: a ladder has no maximum").toBeNull();
    const ceiling = plannerCeiling();
    expect(box(h).max).toBe(ceiling);
    type(h, String(ceiling + 1));
    expect(await readCount(h)).toBe(ceiling);
    expect(clampLine(h)).toBe(sentence("divBuilder.plan.clamp.ceiling", { max: grouped(ceiling) }));
  });

  it("a limit the staff set below the opening plan is stated as the builder opens", () => {
    // Staff limit 8, the box opens at 16: the cut is in force from the first paint, so it is said from the first paint.
    const h = mount("pro", capOf(8, "pro"));
    pickTemplate(h, "knockout");
    expect(clampLine(h)).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: "8" })} ${sentence("limitStep.pass")}`);
  });
});

describe.skipIf(!HAS_DB)("a cut is never silent: every card, every limit (D8b)", () => {
  it("typing past the bound on any picked format, under any limit, reads the bound AND draws the line; typing the bound draws none", async () => {
    const caps: (number | null)[] = [await planFiniteInt(sql, "community", KEY), await planFiniteInt(sql, "pro", KEY), await planFiniteInt(sql, "event_pass", KEY), null];
    let checked = 0;
    let cutByPlan = 0;
    let cutByFormat = 0;
    let cutByCeiling = 0;
    for (const cap of caps) {
      const h = mount("pro", capOf(cap, "pro"));
      for (const key of templateKeys(h)) {
        pickTemplate(h, key);
        const bound = box(h).max as number;
        expect(Number.isInteger(bound) && bound >= 2, `${key}, cap ${cap}: the box states a bound`).toBe(true);
        type(h, String(bound));
        expect(clampLine(h), `${key}, cap ${cap}: typed AT the bound`).toBeNull();
        type(h, String(bound + 1));
        expect(await readCount(h), `${key}, cap ${cap}: one past the bound`).toBe(bound);
        const line = clampLine(h);
        expect(line, `${key}, cap ${cap}: one past the bound is said`).not.toBeNull();
        expect(line, `${key}, cap ${cap}: no placeholder is left`).not.toMatch(/[{}]/);
        // Who set the bound, read from the figures: the plan's own, the format's, or neither.
        const fmax = maxOf(key);
        if (cap !== null && (fmax === null || cap < fmax)) cutByPlan++;
        else if (fmax !== null) cutByFormat++;
        else cutByCeiling++;
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every card under every limit").toBeGreaterThanOrEqual(caps.length * 10);
    expect(cutByPlan, "the plan binds somewhere").toBeGreaterThan(0);
    expect(cutByFormat, "the format binds somewhere").toBeGreaterThan(0);
    expect(cutByCeiling, "the ceiling binds somewhere").toBeGreaterThan(0);
  });
});

describe.skipIf(!HAS_DB)("the same wiring through the real provider: a held pass is sent to a conversation, never to Pro (D8b)", () => {
  const render = (provider: Omit<React.ComponentProps<typeof CompetitionPassProvider>, "children">, viewerPlan: ViewerPlan, cap: number) =>
    renderToStaticMarkup(
      <DictProvider dict={uiEn as unknown as Dict} locale="en">
        <CompetitionPassProvider {...provider}>
          <DivisionBuilder competitionId="c1" orgSlug="org" compSlug="comp" sports={SPORTS} recentSports={["generic"]} viewerPlan={viewerPlan} entrantCap={capOf(cap, viewerPlan)} />
        </CompetitionPassProvider>
      </DictProvider>,
    );
  const lineOf = (html: string) => /data-testid="division-builder-plan-clamp"[^>]*>([^<]*)</.exec(html)?.[1]?.replaceAll("&#x27;", "'") ?? null;

  it("a Community organisation holding a pass bigger than Pro: contact; the same organisation with no pass: the plan", () => {
    // The staff-set limit 8 sits under the box's opening 16, so the line is in the first paint.
    const held = render({ passKey: "event_pass", passAbovePro: true }, "community", 8);
    expect(lineOf(held)).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: "8" })} ${sentence("limitStep.contact")}`);
    const none = render({ passKey: null }, "community", 8);
    expect(lineOf(none)).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: "8" })} ${sentence("divBuilder.plan.clamp.stepUpgrade")}`);
  });

  it("a Pro organisation with nothing left to sell (the layout says paid_plan): contact, not the pass", () => {
    const html = render({ passKey: null, paidPlan: true, sellableRungs: [] }, "pro", 8);
    expect(lineOf(html)).toBe(`${sentence("divBuilder.plan.clamp.plan", { cap: "8" })} ${sentence("limitStep.contact")}`);
  });
});
