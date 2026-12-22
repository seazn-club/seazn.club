// Chess has one control for its type (owner-approved design, 2026-12-22): online the Lichess time control names it, over the board the
// "Type of chess" select does. A division stores the type twice - `variant_key`, the word players see, and `config.variant`, the clock
// family - so what these saves are asked is that the two are the same word, and that no clock the organiser typed moves.
//
// Expected values are typed by hand from the design (3+0, 3+2, 5+0 and 5+3 are Blitz; 10+0, 10+5, 15+0 and 15+10 are Rapid).
// single-sport: only chess stores its type twice.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DivisionBuilder } from "@/components/v2/division-builder";
import { divisionChrome, type DivisionChromeProps } from "@/components/v2/division-chrome";
import { MatchRuleFields } from "@/components/v2/rules/match-format-editor";
import { TiebreaksEditor } from "@/components/v2/rules/tiebreaks-editor";
import { sportOptionsFrom } from "@/lib/sport-options";
import uiEn from "@/dictionaries/en/ui.json";
import { builderStrip, byTestId as builderById, currentStep, next, pickChess, pickTemplate, pressCreate, setName, stepError } from "./_division-builder-driver";
import { DivisionRulesStrip, expandRules, stripPropsOf } from "./_rules-strip";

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

const UI = uiEn as Record<string, string>;
type Cfg = Record<string, unknown>;
type Body = { variant_key?: string; config: Cfg; tiebreakers?: string[] };

const ONLINE: [control: string, type: string, clock: Cfg][] = [
  ["3+0", "blitz", { base: 180, increment: 0 }],
  ["3+2", "blitz", { base: 180, increment: 2 }],
  ["5+0", "blitz", { base: 300, increment: 0 }],
  ["5+3", "blitz", { base: 300, increment: 3 }],
  ["10+0", "rapid", { base: 600, increment: 0 }],
  ["10+5", "rapid", { base: 600, increment: 5 }],
  ["15+0", "rapid", { base: 900, increment: 0 }],
  ["15+10", "rapid", { base: 900, increment: 10 }],
];
const TYPES = ["classical", "rapid", "blitz"];

const chessModule = builtinModules.find((m) => m.key === "boardgame")!;
const PRESETS = chessModule.variants as Record<string, Cfg>;
const VARIANTS = ["blitz", "classical", "rapid"].map((key) => ({ key, name: key, system: true, config: PRESETS[key]! }));
/** An organisation's own preset that says nothing about the clock family. */
const NO_FAMILY = { key: "club-night", name: "Club night", system: false, config: {} as Cfg };

/** A saved division's Match rules, on the variants the page hands it. */
const strip = (variantKey: string, config: Cfg, over: { variants?: typeof VARIANTS; lockedFields?: Parameters<typeof stripPropsOf>[0]["lockedFields"] } = {}) =>
  renderIsland(
    DivisionRulesStrip,
    stripPropsOf({ division: { id: "d1", sport_key: "boardgame", variant_key: variantKey, config }, variants: over.variants ?? VARIANTS, lockedFields: over.lockedFields }),
    expandRules,
  );
type Tree = { tree: () => ReactElement[] };
const byId = (h: Tree, id: string) => h.tree().find((e) => propsOf(e)["data-testid"] === id);
const pick = (h: Tree, id: string, value: string) => (propsOf(byId(h, id)!).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const valueOf = (h: Tree, id: string) => propsOf(byId(h, id)!).value;

/** Press Save on Match rules; the PATCH body it sent. */
async function save(h: Tree): Promise<Body> {
  apiV1Mock.mockClear();
  (propsOf(byId(h, "division-rules-format-save")!).onClick as () => void)();
  await vi.waitFor(() => expect(apiV1Mock.mock.calls.some(([url]) => url === "/api/v1/divisions/d1")).toBe(true));
  return (apiV1Mock.mock.calls.find(([url]) => url === "/api/v1/divisions/d1")![1] as { json: Body }).json;
}

beforeEach(() => {
  apiV1Mock.mockReset();
  apiV1Mock.mockImplementation(async (url: string) => (String(url).endsWith("/divisions") ? { id: "d1", slug: "open" } : {}));
});

describe("a saved online division: the time control sets the type", () => {
  it("each of the eight controls saves its own variant, clock family and clock", async () => {
    let checked = 0;
    for (const [control, type, clock] of ONLINE) {
      // Stored on the other type and a clock of its own, so a save that moved only one of the three is caught.
      const stored = type === "blitz" ? { variant: "rapid", clock: { base: 600, increment: 5 } } : { variant: "blitz", clock: { base: 180, increment: 2 } };
      const from = stored.variant;
      const h = strip(from, { ...stored, onlinePlay: "lichess" });
      pick(h, "division-time-control", control);
      const body = await save(h);
      if (control === "10+5" || control === "3+2") expect(body.config.clock, `${control}: premise, not the stored clock`).not.toEqual(stored.clock);
      expect([body.variant_key, body.config.variant, body.config.clock, body.config.onlinePlay], control).toEqual([type, type, clock, "lichess"]);
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("shows the time control with its help line, and no Variant select", () => {
    const h = strip("rapid", { variant: "rapid", onlinePlay: "lichess", clock: { base: 600, increment: 5 } });
    expect(valueOf(h, "division-time-control")).toBe("10+5");
    expect(h.text()).toContain("This also sets the type players see: Blitz or Rapid. Online games use one of these Lichess time controls. Lichess has no move delay.");
    expect(byId(h, "division-settings-variant")).toBeUndefined();
  });

  it("a division on an own preset that declares no family stays on it; the family still follows the clock", async () => {
    const h = strip("club-night", { variant: "blitz", onlinePlay: "lichess", clock: { base: 180, increment: 2 } }, { variants: [...VARIANTS, NO_FAMILY] });
    pick(h, "division-time-control", "10+5");
    const body = await save(h);
    expect([body.variant_key, body.config.variant, body.config.clock]).toEqual(["club-night", "rapid", { base: 600, increment: 5 }]);
  });

  it("changing the control keeps every other rule the organiser set", async () => {
    const rungs = ["blitz", "armageddon"];
    const scoring = { win: 3, draw: 1, loss: 0 };
    const h = strip("rapid", { variant: "rapid", onlinePlay: "lichess", clock: { base: 600, increment: 5 }, tiebreakRungs: rungs, scoring });
    pick(h, "division-time-control", "3+2");
    const body = await save(h);
    expect(body.variant_key).toBe("blitz");
    expect([body.config.tiebreakRungs, body.config.scoring]).toEqual([rungs, scoring]);
  });
});

describe("a saved over-the-board division: Type of chess sets the variant and the clock family", () => {
  it("each of the three types saves both, and leaves a typed clock alone", async () => {
    const typed = { base: 5400, increment: 30 };
    let checked = 0;
    for (const type of TYPES) {
      const from = type === "blitz" ? "rapid" : "blitz";
      const h = strip(from, { variant: from, clock: typed });
      pick(h, "division-settings-variant", type);
      const body = await save(h);
      expect([body.variant_key, body.config.variant, body.config.clock], type).toEqual([type, type, typed]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("is labelled Type of chess with its hint, and the grid under it draws no second one", () => {
    const h = strip("rapid", { variant: "rapid" });
    const select = byId(h, "division-settings-variant")!;
    const label = h.tree().find((e) => e.type === "label" && walk(e).includes(select))!;
    expect(textOf(label)).toContain("Type of chess");
    expect(h.text()).toContain("Classical, Rapid or Blitz. Players see this on the division page.");
    const grid = h.tree().find((e) => e.type === MatchRuleFields)!;
    expect(propsOf(grid).omit).toEqual(["variant"]);
  });

  it("an organisation's own preset stays in the list, and picking it saves it with the family it declares", async () => {
    const own = { key: "club-night", name: "Club night", system: false, config: { variant: "rapid" } };
    const h = strip("blitz", { variant: "blitz", clock: { base: 300 } }, { variants: [...VARIANTS, own] });
    pick(h, "division-settings-variant", "club-night");
    const body = await save(h);
    expect([body.variant_key, body.config.variant, body.config.clock]).toEqual(["club-night", "rapid", { base: 300 }]);
  });

  it("an own preset that declares no family keeps the Clock family box, and what is picked there is saved", async () => {
    const h = strip("club-night", { variant: "classical" }, { variants: [...VARIANTS, NO_FAMILY] });
    const { omit, onChange, values } = propsOf(h.tree().find((e) => e.type === MatchRuleFields)!) as {
      omit?: readonly string[]; onChange: (v: Record<string, string>) => void; values: Record<string, string>;
    };
    expect(omit ?? []).toEqual([]);
    onChange({ ...values, variant: "rapid" });
    const body = await save(h);
    expect([body.variant_key, body.config.variant]).toEqual(["club-night", "rapid"]);
  });

  it("once matches started, the select is closed and says which stage locks it", () => {
    const lock = { field: "variant_key", code: "DIVISION_FORMAT_LOCKED", stageId: "s1", stageName: "Swiss" } as const;
    const h = strip("rapid", { variant: "rapid" }, { lockedFields: [lock] });
    expect(propsOf(byId(h, "division-settings-variant")!).disabled).toBe(true);
    const reason = h.tree().find((e) => propsOf(e).testId === "division-locked-format");
    expect(String(propsOf(reason!).text)).toContain("Swiss");
  });
});

describe("a division stored with the variant and the clock apart", () => {
  it("online: opens on the stored clock with nothing sent, and the next save makes the two agree", async () => {
    const h = strip("classical", { variant: "classical", onlinePlay: "lichess", clock: { base: 600, increment: 5 } });
    expect(valueOf(h, "division-time-control")).toBe("10+5");
    expect(apiV1Mock, "opening saves nothing").not.toHaveBeenCalled();
    const body = await save(h);
    expect([body.variant_key, body.config.variant, body.config.clock]).toEqual(["rapid", "rapid", { base: 600, increment: 5 }]);
  });

  it("over the board: opens on the type players see, and the next save brings the clock family to it", async () => {
    const h = strip("blitz", { variant: "classical", clock: { base: 5400 } });
    expect(valueOf(h, "division-settings-variant")).toBe("blitz");
    expect(apiV1Mock, "opening saves nothing").not.toHaveBeenCalled();
    const body = await save(h);
    expect([body.variant_key, body.config.variant, body.config.clock]).toEqual(["blitz", "blitz", { base: 5400 }]);
  });
});

describe("the division's header", () => {
  it("names an online division stored with the two apart by its time control, as the public page does", () => {
    const chip = (config: Cfg) => {
      const header = divisionChrome({
        orgSlug: "org", compSlug: "comp", divSlug: "open", dict: uiEn, locale: "en", auth: {} as DivisionChromeProps["auth"],
        current: "fixtures", canEdit: true, editable: true, billingFrozen: false, stages: [], fixtures: [], fixturesExist: false, entrantNames: {}, activeEntrants: 0,
        viewerPlan: "pro", courts: 0, entrantKind: "individual", disciplineAvailable: false, bansToReview: 0, pendingSeedProposals: 0,
        division: { id: "d1", name: "Open", status: "draft", sport_key: "boardgame", variant_key: "classical", config },
        competition: { id: "c1", name: "Cup", slug: "comp", status: "draft", visibility: "public", starts_on: null },
      });
      return textOf(walk(header).find((e) => propsOf(e)["data-testid"] === "division-variant-chip")!);
    };
    const clock = { base: 600, increment: 5 };
    expect(chip({ variant: "classical", onlinePlay: "lichess", clock })).toContain("Rapid");
    expect(chip({ variant: "classical", clock }), "over the board: the stored type").toContain("Classical");
  });
});

describe("the division builder", () => {
  const model = effectiveEntrantModel(chessModule.entrantModel ?? null, null);
  const sports = sportOptionsFrom(
    [{ key: "boardgame", name: "Chess" }],
    VARIANTS.map((v) => ({ sport_key: "boardgame", key: v.key, name: v.name, is_system: true, config: v.config })),
    () => ({ kinds: model.kinds, defaultKind: model.defaultKind }),
  );
  /** The builder on its Division rules step, with one of chess's two tiles picked. */
  const onRules = (mode: "online" | "over_the_board") => {
    const h = renderIsland(DivisionBuilder, {
      competitionId: "c1", orgSlug: "org", compSlug: "comp", orgTz: "UTC", sports, recentSports: ["boardgame"], constraintsAllowed: true,
      archivedSlotsExplainRefusal: false, viewerPlan: "pro", onlineChessOffered: true,
    });
    setName(h, "Open");
    pickChess(h, mode);
    next(h);
    // A Swiss: a table, so Points and Tie-breaks are drawn, and Online Chess plays it.
    pickTemplate(h, "swiss");
    next(h);
    expect(currentStep(h)).toBe("rules");
    return h;
  };
  const rules = (h: Tree) => builderStrip(h, expandRules);
  async function create(h: Tree): Promise<Body> {
    apiV1Mock.mockClear();
    next(h);
    expect(currentStep(h), String(stepError(h))).toBe("review");
    pressCreate(h);
    await vi.waitFor(() => expect(apiV1Mock.mock.calls.some(([url]) => String(url).endsWith("/divisions"))).toBe(true));
    return (apiV1Mock.mock.calls.find(([url]) => String(url).endsWith("/divisions"))![1] as { json: Body }).json;
  }

  it("a new online division opens on 5+0, a Blitz clock, planned at the same length as over the board", async () => {
    const minutes = (h: Tree) => Number(propsOf(builderById(h, "division-builder-match-minutes")!).value);
    const h = onRules("online");
    expect(valueOf(rules(h), "division-time-control")).toBe("5+0");
    expect(minutes(h)).toBe(minutes(onRules("over_the_board")));
    const body = await create(h);
    expect([body.variant_key, body.config.variant, body.config.clock, body.config.onlinePlay]).toEqual(["blitz", "blitz", { base: 300, increment: 0 }, "lichess"]);
  });

  it("online: each of the eight controls creates its own variant, clock family and clock", async () => {
    let checked = 0;
    for (const [control, type, clock] of ONLINE) {
      const h = onRules("online");
      pick(rules(h), "division-time-control", control);
      const body = await create(h);
      expect([body.variant_key, body.config.variant, body.config.clock], control).toEqual([type, type, clock]);
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("over the board: opens on Blitz, and each type creates its variant and family with the typed clock untouched", async () => {
    expect(valueOf(rules(onRules("over_the_board")), "division-settings-variant")).toBe("blitz");
    let checked = 0;
    for (const type of TYPES) {
      const h = onRules("over_the_board");
      const grid = rules(h).tree().find((e) => e.type === MatchRuleFields)!;
      const { onChange, values } = propsOf(grid) as { onChange: (v: Record<string, string>) => void; values: Record<string, string> };
      onChange({ ...values, clockBaseMinutes: "25", clockIncrementSeconds: "10" });
      pick(rules(h), "division-settings-variant", type);
      const body = await create(h);
      expect([body.variant_key, body.config.variant, body.config.clock], type).toEqual([type, type, { base: 1500, increment: 10 }]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  // Chess keeps its points in `scoring`, which the Points panel has no boxes for, so the order is the one table rule the builder can lose.
  it("a tie-break order set first is still sent after the type changes, online and over the board", async () => {
    const sportOrder = chessModule.defaultTiebreakers("swiss", chessModule.configSchema.parse(PRESETS.blitz)) as string[];
    const order = [sportOrder[0]!, sportOrder.at(-1)!];
    let checked = 0;
    for (const [mode, control, value] of [["over_the_board", "division-settings-variant", "rapid"], ["online", "division-time-control", "10+5"]] as const) {
      const h = onRules(mode);
      const s = rules(h);
      (propsOf(byId(s, "division-rules-toggle-tiebreaks")!).onClick as () => void)();
      (propsOf(s.tree().find((e) => e.type === TiebreaksEditor)!).onChange as (v: string[]) => void)(order);
      pick(rules(h), control, value);
      const body = await create(h);
      expect([body.variant_key, body.tiebreakers], mode).toEqual(["rapid", order]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the review names an online division's type once, by its time control", () => {
    const h = onRules("online");
    pick(rules(h), "division-time-control", "15+10");
    next(h);
    const row = textOf(h.tree().find((e) => propsOf(e)["data-review-row"] === "rules")!);
    expect(row).toContain(`15+10 · ${UI["variant.boardgame.rapid"]}`);
    expect(row.split("Rapid").length - 1, `"Rapid" once in: ${row}`).toBe(1);
  });
});
