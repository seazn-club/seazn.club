// Online knockout extra games (owner, 2026-12-22; mockup ktb01 screen 1): the stage card of an online chess knockout sets "Extra games after a
// draw" where an over-the-board one lists its tie-break games.
//
// The card is driven through its real parts: `StagesPanel` hands `StageRulesArea` its props, and the hook harness opens that area down to the
// radios, so a pick and a Save run the card's own handlers. The words are the plan's Text table, typed here. What a thumb hits is the browser's.
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { LockLine } from "@/components/v2/rules/lock-line";
import { MatchFormatEditor, StageRuleFields } from "@/components/v2/rules/match-format-editor";
import { ExtraGamesField } from "@/components/v2/stage-rules/extra-games-field";
import { StagesPanel } from "@/components/v2/stages-panel";
import enPublic from "@/dictionaries/en/public.json";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { ApiV1Error } from "@/lib/client-v1";
import { rulesLineDict } from "@/lib/rules-line";

const { apiV1Mock, refresh } = vi.hoisted(() => ({ apiV1Mock: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/client-v1")>()), apiV1: apiV1Mock }));

beforeEach(() => {
  // The panel's own reads when it mounts never answer here: only the card's save is under test.
  apiV1Mock.mockReset().mockReturnValue(new Promise(() => undefined));
  refresh.mockReset();
  // Closing a panel hands focus back on the next frame, in the browser's document: not this test's subject, and node has neither.
  vi.stubGlobal("requestAnimationFrame", () => 0);
});
afterEach(() => vi.unstubAllGlobals());

const STAGE_ID = "11111111-1111-4111-8111-111111111111";
const ONLINE = { variant: "rapid", clock: { base: 600, increment: 5 }, onlinePlay: "lichess" };
const LEGEND = "Extra games after a draw";
const HINT = "Seazn creates each game in the same room and swaps colours. If they are all drawn, you decide.";
const OPTIONS = [
  ["two", "Two games: 5+3, then 3+2"],
  ["one", "One game: 3+2"],
  ["none", "None: I decide who wins"],
] as const;

type PanelProps = ComponentProps<typeof StagesPanel>;
const panelProps = (config: Record<string, unknown>, over: Record<string, unknown> = {}): PanelProps =>
  ({
    divisionId: "d1",
    competitionId: "c1",
    orgSlug: "o",
    compSlug: "c",
    divSlug: "d",
    stages: [{ id: STAGE_ID, seq: 1, kind: "knockout", name: "Knockout", config, progression: null, status: "active" }],
    fixtures: [],
    entrantNames: {},
    canEdit: true,
    sportKey: "boardgame",
    variantKey: "rapid",
    divisionConfig: ONLINE,
    ruleDict: rulesLineDict(enPublic as Dict),
    tz: "UTC",
    orgTz: "UTC",
    canExport: false,
    viewerPlan: "pro",
    initialOpenPanels: ["format"],
    ...over,
  }) as unknown as PanelProps;

/** The tree under the card's rules area, opened down to the radios. The fields hold no state of their own (their value is the card's), so
 *  mounting them afresh for each read loses nothing; their handlers are the card's. */
function expandCard(node: ReactNode): ReactElement[] {
  const out: ReactElement[] = [];
  for (const el of walk(node)) {
    out.push(el);
    if (el.type === MatchFormatEditor || el.type === StageRuleFields || el.type === ExtraGamesField)
      out.push(...renderIsland(el.type as (p: Record<string, unknown>) => ReactNode, el.props as Record<string, unknown>, expandCard).tree());
  }
  return out;
}
/** The stage card's rules area, live, with the props the real panel gives it. */
function card(config: Record<string, unknown>, over: Record<string, unknown> = {}) {
  const panel = renderIsland(StagesPanel, panelProps(config, over));
  const area = panel.tree().find((e) => typeof e.type === "function" && e.type.name === "StageRulesArea");
  expect(area, "premise: the card has its rules area").toBeDefined();
  let props = area!.props as Record<string, unknown>;
  const island = renderIsland(area!.type as (p: Record<string, unknown>) => ReactNode, props, expandCard);
  /** What the panel hands the area next: it opens or closes, or the page is read again. */
  return { ...island, next: (changed: Record<string, unknown>) => island.rerender((props = { ...props, ...changed })) };
}
type Card = ReturnType<typeof card>;
const byId = (c: Card, id: string) => c.tree().find((e) => propsOf(e)["data-testid"] === id);
const radios = (c: Card) => c.tree().filter((e) => e.type === "input" && propsOf(e).type === "radio");
const radio = (c: Card, value: string) => propsOf(radios(c).find((e) => propsOf(e).value === value)!);
const picked = (c: Card) => radios(c).filter((e) => propsOf(e).checked === true).map((e) => propsOf(e).value);
const summary = (c: Card) => textOf(byId(c, "stage-format-summary")!);
const pick = (c: Card, value: string) => (radio(c, value).onChange as () => void)();
const pressSave = (c: Card) => (propsOf(byId(c, "stage-format-save")!).onClick as () => void)();
const settle = () => new Promise((done) => setTimeout(done, 0));
const puts = () => apiV1Mock.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === "PUT");

describe("an online knockout's Match rules: Extra games after a draw", () => {
  it("offers the three settings in order with the hint, opening on what the stage stores: two games on a new one, None on one from before", () => {
    const c = card({ extraGames: "two" });
    expect(radios(c).map((e) => propsOf(e).value)).toEqual(OPTIONS.map(([v]) => v));
    expect(radio(c, "two").checked).toBe(true);
    expect(picked(c)).toEqual(["two"]);
    const field = textOf(byId(c, "stage-rule-field-extraGames")!);
    expect(field).toContain(LEGEND);
    for (const [, words] of OPTIONS) expect(field).toContain(words);
    expect(field).toContain(HINT);

    const older = card({});
    expect(radio(older, "none").checked).toBe(true);
    expect(picked(older)).toEqual(["none"]);
  });

  it("the card's line says the setting the stage plays, not a list of tie-break games", () => {
    expect(summary(card({ extraGames: "two" }))).toBe("Rapid time control, 10 min + 5 s · Extra games after a draw (Two games: 5+3, then 3+2)");
    expect(summary(card({ extraGames: "one" }))).toContain("Extra games after a draw (One game: 3+2)");
    expect(summary(card({}))).toContain("Extra games after a draw (None: I decide who wins)");
  });

  it("picking One game and saving sends the setting alone, over a stage that still stores a rung list; the line says it before the page is read again", async () => {
    const rules = { tiebreakRungs: ["rapid", "armageddon"] };
    const c = card({ extraGames: "two", rules });
    apiV1Mock.mockResolvedValue({ rules, points: null, tiebreakers: null, crossGroupTiebreakers: null, extraGames: "one" });
    pick(c, "one");
    expect(picked(c)).toEqual(["one"]);
    expect(puts(), "a pick is not a save").toEqual([]);
    pressSave(c);
    await settle();
    expect(puts()).toEqual([[`/api/v1/stages/${STAGE_ID}/rules`, { method: "PUT", json: { extraGames: "one" } }]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(summary(c)).toContain("Extra games after a draw (One game: 3+2)");
  });

  it("a second save starts from what the first one saved, before the page is read again: back to Two games is sent", async () => {
    const c = card({ extraGames: "two" });
    const answer = (extraGames: string) => apiV1Mock.mockResolvedValue({ rules: null, points: null, tiebreakers: null, crossGroupTiebreakers: null, extraGames });
    answer("one");
    pick(c, "one");
    pressSave(c);
    await settle();
    // The panel closes on a save and is opened again; the page's own props are still the ones from before it.
    c.next({ formatOpen: false });
    c.next({ formatOpen: true });
    expect(picked(c)).toEqual(["one"]);
    answer("two");
    pick(c, "two");
    pressSave(c);
    await settle();
    expect(puts().map(([, init]) => (init as { json: unknown }).json)).toEqual([{ extraGames: "one" }, { extraGames: "two" }]);
    expect(summary(c)).toContain("Extra games after a draw (Two games: 5+3, then 3+2)");
  });

  it("a failed save: the next one is sent even when the pick is back where it was, and a stage locked meanwhile is read again and shows its lock", async () => {
    const c = card({ extraGames: "two" });
    // The answer is lost: the server may have saved One game all the same.
    apiV1Mock.mockRejectedValue(new TypeError("Failed to fetch"));
    pick(c, "one");
    pressSave(c);
    await settle();
    expect(refresh, "nothing says the stage moved on").not.toHaveBeenCalled();
    // Then the arbiter opens the stage's first round, and the server refuses.
    apiV1Mock.mockRejectedValue(new ApiV1Error("locked", 409, "STAGE_FORMAT_LOCKED", { stage: "Knockout" }));
    pick(c, "two");
    pressSave(c);
    await settle();
    expect(puts().map(([, init]) => (init as { json: unknown }).json)).toEqual([{ extraGames: "one" }, { extraGames: "two" }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    // What that read brings: the lost save had landed, and the stage is locked.
    c.next({ stageConfig: { extraGames: "one" }, locked: true });
    expect(picked(c)).toEqual(["one"]);
    expect(propsOf(byId(c, "stage-rule-field-extraGames")!).disabled).toBe(true);
    expect(c.tree().filter((e) => e.type === LockLine)).toHaveLength(1);
  });

  it("an older stage that stores a rung list follows the division, as its panel shows; the same stage over the board does not", () => {
    const state = (divisionConfig: Record<string, unknown>) =>
      propsOf(byId(card({ rules: { tiebreakRungs: ["blitz"] } }, { divisionConfig }), "stage-format")!)["data-stage-format-state"];
    expect(state(ONLINE)).toBe("inherited");
    expect(state({ variant: "rapid", clock: { base: 600, increment: 5 } })).toBe("overridden");
  });

  it("a stage whose first round is open: the setting is read, not changed - the radios are off, the card's one lock line says why, and there is no Save", () => {
    const c = card({ extraGames: "one" }, { formatLockedStageIds: [STAGE_ID] });
    expect(picked(c)).toEqual(["one"]);
    const field = byId(c, "stage-rule-field-extraGames")!;
    expect(field.type).toBe("fieldset");
    expect(propsOf(field).disabled).toBe(true);
    expect(c.tree().filter((e) => e.type === LockLine), "the card says the lock, once").toHaveLength(1);
    expect(byId(c, "stage-format-save")).toBeUndefined();
  });

  it("is worded in all four languages", () => {
    let checked = 0;
    for (const [locale, dict] of [["en", enUi], ["fr", frUi], ["es", esUi], ["nl", nlUi]] as [Locale, Record<string, string>][]) {
      const html = renderToStaticMarkup(
        <DictProvider dict={dict as Dict} locale={locale}>
          <ExtraGamesField value="two" onChange={() => undefined} />
        </DictProvider>,
      ).replace(/&#x27;/g, "'");
      for (const key of ["label", "two", "one", "none", "hint"]) {
        const words = dict[`stages.extraGames.${key}`];
        expect(words, `${locale}: ${key} has words`).toBeTruthy();
        expect(html, `${locale}: ${key}`).toContain(words);
        checked++;
      }
    }
    expect(checked).toBe(20);
  });
});
