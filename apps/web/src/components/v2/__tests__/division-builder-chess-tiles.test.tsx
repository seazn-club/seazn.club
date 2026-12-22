// Chess is picked by type with the sport (spec 2026-12-21-chess-online-or-over-the-board-design.md, "Builder"): where the club is
// offered Online Chess, the Sport step draws two chess tiles, "Over the board" then "Online". Both make a `boardgame` division;
// only the stored `config.onlinePlay` differs, and it cannot change after creation, so the tile that was tapped must be the one
// that is posted.
//
// Expected values come from the spec, the dictionaries and Online Chess's own refusal rule (`templateRefusedOnline`), never from
// the builder. single-sport: the type is chess's alone; football and badminton are the "unchanged" pairs.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { PlayModeTag } from "@/components/play-mode-tag";
import { DivisionBuilder, type SportOption } from "@/components/v2/division-builder";
import { ApiV1Error } from "@/lib/client-v1";
import { ONLINE_CHESS_DISABLED_CODE } from "@/lib/online-chess";
import { templateRefusedOnline } from "@/lib/online-format-refusal";
import { timeControlRuleValues } from "@/lib/online-time-control";
import { sportOptionsFrom } from "@/lib/sport-options";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import uiEn from "@/dictionaries/en/ui.json";
import {
  byTestId, click, currentStep, goToStep, next, pickChess, pickTemplate, pickedTemplate, pressCreate, rulesDraft, selectSport, setName, stepError, templateKeys, walkToReview,
} from "./_division-builder-driver";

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
const ONLINE = UI["playMode.online"]!;
const OVER_THE_BOARD = UI["playMode.overTheBoard"]!;
/** The spec's line under the tiles for a club offered Online Chess. */
const FIXED_FOR_BOTH = "The sport can't change after you create the division. For chess, that includes online or over the board.";
const CONTROL = SHIP1_TIME_CONTROLS[0]!.key;

const REGISTRY = builtinModules.map((m) => m.key);
const SPORTS: SportOption[] = sportOptionsFrom(
  REGISTRY.map((key) => ({ key, name: key })),
  builtinModules.flatMap((m) =>
    Object.entries(m.variants as Record<string, Record<string, unknown>>).map(([key, config]) => ({ sport_key: m.key, key, name: key, is_system: true, config })),
  ),
  (key) => {
    const model = effectiveEntrantModel(builtinModules.find((m) => m.key === key)!.entrantModel ?? null, null);
    return { kinds: model.kinds, defaultKind: model.defaultKind };
  },
);
/** The builder with every registry sport listed; it opens on `recentSports[0]`, chess unless a test says otherwise. */
const mount = (over: Partial<Parameters<typeof DivisionBuilder>[0]> = {}) =>
  renderIsland(DivisionBuilder, {
    competitionId: "c1", orgSlug: "org", compSlug: "comp", orgTz: "UTC", sports: SPORTS, recentSports: ["boardgame"], constraintsAllowed: true,
    archivedSlotsExplainRefusal: false, viewerPlan: "pro", onlineChessOffered: true, ...over,
  });
type H = ReturnType<typeof mount>;

const tiles = (h: H) => h.tree().filter((e) => e.type === "label" && typeof propsOf(e)["data-sport"] === "string");
const tileKeys = (h: H) => tiles(h).map((t) => propsOf(t)["data-sport"] as string);
const tile = (h: H, key: string): ReactElement => {
  const found = tiles(h).filter((t) => propsOf(t)["data-sport"] === key);
  if (found.length !== 1) throw new Error(`${found.length} tiles for ${key}`);
  return found[0]!;
};
const classesOf = (e: ReactElement) => String(propsOf(e).className).split(/\s+/);
/** The sports grid's own items, in order (one a sport, then Show more). */
const gridItems = (h: H): ReactElement[] => {
  const flat = (x: unknown): ReactElement[] => (Array.isArray(x) ? x.flatMap(flat) : x && typeof x === "object" ? [x as ReactElement] : []);
  return flat(propsOf(byTestId(h, "division-builder-sports")!).children);
};
const radioOf = (t: ReactElement) => propsOf(walk(t).find((e) => e.type === "input" && propsOf(e).type === "radio")!);
const pickedTiles = (h: H) => tiles(h).filter((t) => radioOf(t).checked === true).map((t) => propsOf(t)["data-sport"]);
const words = (e: ReactElement) => textOf(e).replace(/\s+/g, " ").trim();
const reviewRow = (h: H, id: string) => words(h.tree().find((e) => e.type === "li" && propsOf(e)["data-review-row"] === id)!);
const hint = (h: H) => words(h.tree().find((e) => propsOf(e).id === "division-builder-sport-fixed")!);
const type = (h: H, testId: string, value: string) => (propsOf(byTestId(h, testId)!).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const pickControl = (h: H, key = CONTROL) => rulesDraft(h).setRuleValues((v) => ({ ...v, ...timeControlRuleValues(key)! }));
/** The type tag inside a step's section. */
const stepTag = (h: H, step: "format" | "rules") => {
  const tag = walk(byTestId(h, `division-builder-${step}`)!).find((e) => e.type === PlayModeTag);
  return tag === undefined ? null : { mode: propsOf(tag).mode, label: propsOf(tag).label };
};

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
type Body = Record<string, unknown> & { config: Record<string, unknown>; stages: { kind: string }[] };
/** Create from wherever the builder stands; what it posted. */
async function created(h: H): Promise<Body> {
  apiV1Mock.mockClear();
  goToStep(h, "review");
  if (currentStep(h) !== "review") throw new Error(`stopped on ${currentStep(h)}: ${stepError(h)}`);
  pressCreate(h);
  await flush();
  const posts = apiV1Mock.mock.calls.filter(([url]) => /\/divisions$/.test(String(url)));
  if (posts.length !== 1) throw new Error(`${posts.length} division POSTs`);
  return (posts[0]![1] as { json: Body }).json;
}

beforeEach(() => {
  apiV1Mock.mockReset();
  apiV1Mock.mockImplementation(async (url: string) => (String(url).endsWith("/divisions") ? { id: "d1", slug: "open" } : {}));
});

describe("the Sport step's chess tiles", () => {
  it("offered: two adjacent tiles, Over the board first and preselected, one radio group, each named by its type", () => {
    const h = mount();
    const keys = tileKeys(h);
    const at = keys.indexOf("boardgame");
    expect(keys.slice(at, at + 2)).toEqual(["boardgame", "boardgame:online"]);
    expect(keys, "every other sport keeps its one tile").toHaveLength(REGISTRY.length + 1);
    expect(pickedTiles(h)).toEqual(["boardgame"]);
    const [board, online] = [tile(h, "boardgame"), tile(h, "boardgame:online")];
    expect([radioOf(board).name, radioOf(online).name]).toEqual(["division-sport", "division-sport"]);
    expect(radioOf(board).value).not.toBe(radioOf(online).value);
    // The label's words are the radio's accessible name.
    expect(words(board)).toBe(`Chess ${OVER_THE_BOARD} Players meet at a venue`);
    expect(words(online)).toBe(`Chess ${ONLINE} Seazn board, Lichess account needed`);
    expect(hint(h)).toBe(FIXED_FOR_BOTH);
  });

  it.each([
    { place: "first", recentSports: ["boardgame"], at: 0 },
    { place: "sixth, for a club that has run nothing yet", recentSports: [], at: 5 },
  ])("both tiles are halves of one grid item two columns wide, with chess $place", ({ recentSports, at }) => {
    const h = mount({ recentSports });
    click(h, "division-builder-sport-more");
    const items = gridItems(h);
    const holding = items.filter((item) => walk(item).some((e) => tiles(h).includes(e) && String(propsOf(e)["data-sport"]).startsWith("boardgame")));
    expect(holding, "one item holds the chess tiles").toHaveLength(1);
    const pair = holding[0]!;
    expect(items.indexOf(pair), "premise: where chess falls in the order").toBe(at);
    expect(walk(pair).filter((e) => e.type === "label").map((e) => propsOf(e)["data-sport"])).toEqual(["boardgame", "boardgame:online"]);
    // Two of the grid's columns, split in two with the grid's own gap: each half is as wide as any other tile.
    expect(classesOf(pair)).toEqual(expect.arrayContaining(["grid", "col-span-2", "grid-cols-2", "gap-2"]));
    expect(classesOf(byTestId(h, "division-builder-sports")!)).toEqual(expect.arrayContaining(["gap-2", "grid-flow-row-dense"]));
    click(h, "division-builder-sport-more");
    expect(classesOf(gridItems(h)[at]!).includes("hidden"), "folded with its sport").toBe(at >= 5);
  });

  it("not offered: the one plain chess tile and today's line; the division is made over the board, and says so", async () => {
    const h = mount({ onlineChessOffered: false });
    expect(tileKeys(h)).toHaveLength(REGISTRY.length);
    expect(words(tile(h, "boardgame"))).toBe("Chess");
    expect(hint(h)).toBe(UI["divBuilder.sportFixed"]);
    walkToReview(h);
    expect(reviewRow(h, "who")).toContain(`Chess · ${OVER_THE_BOARD}`);
    expect(Object.hasOwn((await created(h)).config, "onlinePlay")).toBe(false);
  });

  it("the two tiles count as one sport: the same other sports are shown and the same number folded, offered or not", () => {
    const seen = [true, false].map((onlineChessOffered) => {
      const h = mount({ onlineChessOffered });
      const shown = tiles(h).filter((t) => !/(^|\s)hidden(\s|$)/.test(String(propsOf(t).className))).map((t) => String(propsOf(t)["data-sport"]));
      return { others: shown.filter((k) => !k.startsWith("boardgame")), more: words(byTestId(h, "division-builder-sport-more")!) };
    });
    expect(seen[0]!.others, "premise: other sports are shown").toHaveLength(4);
    expect(seen[0]).toEqual(seen[1]);
  });
});

describe("the tile that is tapped is the division that is made", () => {
  it("Online with a time control posts a boardgame division with onlinePlay lichess", async () => {
    const h = mount();
    setName(h, "Open");
    pickChess(h, "online");
    expect(pickedTiles(h)).toEqual(["boardgame:online"]);
    pickControl(h);
    const body = await created(h);
    expect(body.sport_key).toBe("boardgame");
    expect(body.config.onlinePlay).toBe("lichess");
  });

  it("Over the board posts a boardgame division with no onlinePlay", async () => {
    const h = mount({ recentSports: ["badminton"] });
    setName(h, "Open");
    pickChess(h, "over_the_board");
    expect(pickedTiles(h)).toEqual(["boardgame"]);
    const body = await created(h);
    expect(body.sport_key).toBe("boardgame");
    expect(Object.hasOwn(body.config, "onlinePlay")).toBe(false);
  });

  it("Online straight from another sport, then another sport again: only the chess division is online", async () => {
    const h = mount({ recentSports: ["badminton"] });
    setName(h, "Open");
    pickChess(h, "online");
    expect(pickedTiles(h)).toEqual(["boardgame:online"]);
    pickControl(h);
    expect((await created(h)).config.onlinePlay).toBe("lichess");
    selectSport(h, "badminton");
    const body = await created(h);
    expect(body.sport_key).toBe("badminton");
    expect(Object.hasOwn(body.config, "onlinePlay")).toBe(false);
  });
});

describe("moving between the two tiles", () => {
  it("League picked, then Online: the league is dropped for a format Online Chess runs, and Format has no problem", async () => {
    const h = mount();
    setName(h, "Open");
    goToStep(h, "format");
    pickTemplate(h, "league");
    pickChess(h, "online");
    expect(templateRefusedOnline("league"), "premise").toBe(true);
    expect(templateRefusedOnline(pickedTemplate(h)!)).toBe(false);
    next(h);
    expect(currentStep(h), stepError(h) ?? "").toBe("rules");
    pickControl(h);
    expect((await created(h)).stages.map((s) => s.kind)).not.toContain("league");
  });

  it("untouched, the opening format is one Online Chess runs, even when a refused one is ahead of it", () => {
    // Blitz games are short enough for a refused format to rank between two that run online; the plan locks those before it.
    const chess = SPORTS.find((s) => s.key === "boardgame")!;
    const sports = [{ ...chess, variants: chess.variants.filter((v) => v.key === "blitz") }];
    const order = templateKeys(mount({ sports }));
    const refusedAt = order.findIndex(templateRefusedOnline);
    const runsAfter = order.slice(refusedAt).find((k) => !templateRefusedOnline(k));
    expect(runsAfter, `premise: a refused format ranks ahead of one that runs online (${order.join(", ")})`).toBeDefined();
    const h = mount({ sports, templateLocks: Object.fromEntries(order.slice(0, refusedAt).map((k) => [k, "formats.advanced"])) });
    expect(pickedTemplate(h), "over the board it opens on the refused one").toBe(order[refusedAt]);
    pickChess(h, "online");
    expect(pickedTemplate(h)).toBe(runsAfter);
  });

  it("a format Online Chess runs is kept, with the rules, the points and the match length that apply to both", async () => {
    const h = mount();
    setName(h, "Open");
    goToStep(h, "format");
    pickTemplate(h, "knockout");
    goToStep(h, "rules");
    const { variants } = SPORTS.find((s) => s.key === "boardgame")!;
    rulesDraft(h).onVariantChange(variants.at(-1)!.key);
    rulesDraft(h).setPointsValues({ w: "3" });
    type(h, "division-builder-match-minutes", "50");
    pickChess(h, "online");
    pickChess(h, "over_the_board");
    expect(pickedTemplate(h)).toBe("knockout");
    expect(rulesDraft(h).variantKey).toBe(variants.at(-1)!.key);
    expect(rulesDraft(h).pointsValues).toEqual({ w: "3" });
    expect(propsOf(byTestId(h, "division-builder-match-minutes")!).value).toBe(50);
  });

  it("Online, then Over the board: the name, category and age stay, and nothing online is posted", async () => {
    const h = mount({ inheritedCameraPolicy: "required", onlinePackage: { planCap: null, creditsPer16: 2, balance: 11, buyMoreHref: "/credits" } });
    setName(h, "Under 12s");
    (radioOf(h.tree().find((e) => propsOf(e)["data-category"] === "womens")!).onChange as () => void)();
    type(h, "division-builder-age", "12");
    pickChess(h, "online");
    pickControl(h);
    rulesDraft(h).onlinePackage!.setSize(128);
    pickChess(h, "over_the_board");
    const body = await created(h);
    // U12 is stored as "11 or younger" (`eligibilityPatch`).
    expect(body).toMatchObject({ name: "Under 12s", category: "womens", age_max: 11, sport_key: "boardgame" });
    expect(["online_size", "camera_policy"].filter((k) => Object.hasOwn(body, k))).toEqual([]);
    // The Lichess control was never a choice about the board: the variant's own clock stands.
    expect(["onlinePlay", "clock", "variant"].filter((k) => Object.hasOwn(body.config, k))).toEqual([]);
  });

  it("Online, Over the board, Online: the Lichess control is still picked, and over the board posts none of it", async () => {
    const h = mount();
    setName(h, "Open");
    pickChess(h, "online");
    pickControl(h);
    const online = (await created(h)).config;
    expect(online.clock, "premise: the control is sent").toBeDefined();
    pickChess(h, "over_the_board");
    const board = (await created(h)).config;
    expect(["onlinePlay", "clock", "variant"].filter((k) => Object.hasOwn(board, k))).toEqual([]);
    pickChess(h, "online");
    expect((await created(h)).config).toEqual(online);
    pickChess(h, "online");
    expect((await created(h)).config, "picking the picked tile again swaps nothing").toEqual(online);
  });

  it("a clock typed for over the board comes back after a look at Online", async () => {
    const h = mount();
    setName(h, "Open");
    rulesDraft(h).setRuleValues((v) => ({ ...v, clockBaseMinutes: "90", clockIncrementSeconds: "30" }));
    const typed = (await created(h)).config.clock;
    expect(typed, "premise: the clock is sent").toBeDefined();
    pickChess(h, "online");
    pickControl(h);
    expect((await created(h)).config.clock, "online plays its own control").not.toEqual(typed);
    pickChess(h, "over_the_board");
    expect((await created(h)).config.clock).toEqual(typed);
  });
});

describe("Online Chess switched off for the club while the builder is open", () => {
  it("Create is refused: back on the Sport step, told to pick Over the board, which then creates the division", async () => {
    const h = mount();
    setName(h, "Open");
    pickChess(h, "online");
    pickControl(h);
    goToStep(h, "review");
    apiV1Mock.mockRejectedValueOnce(new ApiV1Error("Online chess is not available for this organisation", 403, ONLINE_CHESS_DISABLED_CODE));
    pressCreate(h);
    await flush();
    expect(currentStep(h)).toBe("who");
    expect(stepError(h)).toBe(UI["divBuilder.err.onlineChessDisabled"]);
    pickChess(h, "over_the_board");
    expect(Object.hasOwn((await created(h)).config, "onlinePlay")).toBe(false);
  });
});

describe("every later step says which type it is", () => {
  it("the tag on Format and Division rules, and the type in Review's first row, for both tiles", () => {
    const h = mount();
    for (const [mode, label] of [["online", ONLINE], ["over_the_board", OVER_THE_BOARD]] as const) {
      pickChess(h, mode);
      if (mode === "online") pickControl(h);
      expect(stepTag(h, "format"), mode).toEqual({ mode, label });
      expect(stepTag(h, "rules"), mode).toEqual({ mode, label });
      expect(reviewRow(h, "who"), mode).toContain(`Chess · ${label}`);
    }
  });

  it("another sport carries no type", () => {
    const h = mount({ recentSports: ["football"] });
    setName(h, "Open");
    expect(stepTag(h, "format")).toBeNull();
    expect(stepTag(h, "rules")).toBeNull();
    expect(reviewRow(h, "who")).toContain(`Open · ${UI["sport.football"]} · ${UI["divBuilder.review.only.team"]}`);
  });
});
