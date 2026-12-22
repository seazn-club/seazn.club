// The picked card's entrant line for an ONLINE chess division (plan limits PR 2, B3 fix round, review I1): driven through the builder, with
// online play turned on from the Division rules step, the way a person does.
//
// The doors hold an online division to the online maximum on every plan (`ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION`, read from its leaf), so
// the card may not state what the FORMAT could start: Swiss and knockout are the formats online play runs, and each can start far more.
// Expected values: the en dictionary's sentence with the online maximum put in; the format's own maximum from `formatMaxEntrants` of the
// template's own first stage; Community's figure from the catalogue's row (`planFiniteInt`). Chess is the only sport that plays online.
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { sportOptionsFrom } from "@/lib/sport-options";
import { sql } from "@/lib/db";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION as PLATFORM_LINE } from "@/lib/online-chess-cap";
import { ONLINE_SIZES } from "@/lib/online-chess-package";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { buildTemplateStages } from "@/lib/format-templates";
import { OPENING_PLAN, openingKnobs } from "@/lib/division-builder/model";
import { timeControlRuleValues } from "@/lib/online-time-control";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import uiEn from "@/dictionaries/en/ui.json";
import { byTestId, goToStep, pickChess, pickTemplate, rulesDraft, selectSport, setName } from "./_division-builder-driver";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/new",
}));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));

const HAS_DB = !!process.env.DATABASE_URL;
/** The most an online card states: the largest size on sale, read off the ladder. The right answer differs from the platform line (256). */
const ONLINE_MAX = ONLINE_SIZES[ONLINE_SIZES.length - 1]!;
it("premise: the online maximum a card states is the largest size on sale, under the platform line (a card still stating 256 would be wrong)", () => {
  expect(ONLINE_MAX).toBeLessThan(PLATFORM_LINE);
});
const KEY = "entrants.per_division.max";
const UI = uiEn as Record<string, string>;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k]));
const grouped = (n: number) => new Intl.NumberFormat("en").format(n);

const sports: SportOption[] = sportOptionsFrom(
  [{ key: "boardgame", name: "boardgame" }],
  Object.entries(builtinModules.find((m) => m.key === "boardgame")!.variants as Record<string, Record<string, unknown>>).map(([v, config]) => ({
    sport_key: "boardgame", key: v, name: v, is_system: true, config,
  })),
  (key) => {
    const model = effectiveEntrantModel(builtinModules.find((m) => m.key === key)!.entrantModel ?? null, null);
    return { kinds: model.kinds, defaultKind: model.defaultKind };
  },
);

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Cap = { cap: number | null; community: boolean };
function mount(entrantCap: Cap) {
  const h = renderIsland(DivisionBuilder, {
    orgTz: "UTC",
    competitionId: "c1", orgSlug: "org", compSlug: "comp", sports, recentSports: ["boardgame"], constraintsAllowed: true,
    archivedSlotsExplainRefusal: false, viewerPlan: entrantCap.community ? "community" : "pro", onlineChessOffered: true, entrantCap: { ...entrantCap, proFigure: null },
  });
  selectSport(h, "boardgame");
  setName(h, "Online cap line");
  return h;
}
/** The picked card's line as the page would print it: kind and text. */
function lineOf(h: ReturnType<typeof mount>): { kind: string | null; text: string | null } {
  const el = byTestId(h, "division-builder-max-entrants");
  return { kind: el ? String(propsOf(el)["data-cap-line"] ?? "") : null, text: el ? textOf(el) : null };
}
function online(h: ReturnType<typeof mount>, on: boolean) {
  goToStep(h, "rules");
  pickChess(h, on ? "online" : "over_the_board");
  if (on) rulesDraft(h).setRuleValues((v) => ({ ...v, ...timeControlRuleValues(SHIP1_TIME_CONTROLS[0]!.key)! }));
  goToStep(h, "format");
}

describe.skipIf(!HAS_DB)("the card's line for an online chess division, through the builder", () => {
  const FORMATS = ["swiss", "knockout"] as const;

  it("a viewer with no plan limit: the online maximum, where the same format not online states its own, larger, maximum", async () => {
    let checked = 0;
    for (const template of FORMATS) {
      const own = formatMaxEntrants(buildTemplateStages(template, openingKnobs(OPENING_PLAN.entrants))[0]!)!;
      expect(own, `premise: ${template} starts more than the online maximum`).toBeGreaterThan(ONLINE_MAX);
      const h = mount({ cap: null, community: false });
      goToStep(h, "format");
      pickTemplate(h, template);
      online(h, false);
      expect(lineOf(h), `${template}, not online`).toEqual({ kind: "format", text: fill(UI["divBuilder.card.maxEntrants"]!, { max: grouped(own) }) });
      online(h, true);
      expect(lineOf(h), `${template}, online`).toEqual({ kind: "format", text: fill(UI["divBuilder.card.maxEntrants"]!, { max: grouped(ONLINE_MAX) }) });
      online(h, false);
      expect(lineOf(h).text, `${template}, turned off again`).toBe(fill(UI["divBuilder.card.maxEntrants"]!, { max: grouped(own) }));
      checked++;
    }
    expect(checked, "anti-vacuity: both formats").toBe(FORMATS.length);
  });

  it("a Community viewer on Community's own limit: Pro's side of the line is the online maximum, not the format's", async () => {
    const cap = await planFiniteInt(sql, "community", KEY);
    expect(cap, "premise: Community's figure is below the online maximum").toBeLessThan(ONLINE_MAX);
    let checked = 0;
    for (const template of FORMATS) {
      const own = formatMaxEntrants(buildTemplateStages(template, openingKnobs(OPENING_PLAN.entrants))[0]!)!;
      const h = mount({ cap, community: true });
      goToStep(h, "format");
      pickTemplate(h, template);
      online(h, false);
      expect(lineOf(h), `${template}, not online`).toEqual({ kind: "plan", text: fill(UI["divBuilder.card.capCommunity"]!, { cap: grouped(cap), max: grouped(own) }) });
      online(h, true);
      expect(lineOf(h), `${template}, online`).toEqual({ kind: "plan", text: fill(UI["divBuilder.card.capCommunity"]!, { cap: grouped(cap), max: grouped(ONLINE_MAX) }) });
      checked++;
    }
    expect(checked, "anti-vacuity: both formats").toBe(FORMATS.length);
  });

  it("a Community organisation whose limit is NOT Community's figure (a staff limit): the format line, the smaller figure, no plan named", async () => {
    const community = await planFiniteInt(sql, "community", KEY);
    const special = community * 2;
    expect(special, "premise: the special limit is below the online maximum").toBeLessThan(ONLINE_MAX);
    const h = mount({ cap: special, community: false });
    goToStep(h, "format");
    pickTemplate(h, "knockout");
    online(h, true);
    const line = lineOf(h);
    expect(line.kind).toBe("format");
    expect(line.text).toBe(fill(UI["divBuilder.card.maxEntrants"]!, { max: grouped(special) }));
    expect(line.text, "never names Community").not.toContain("Community");
  });
});
