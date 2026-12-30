// A card for one team, its first question answered, and then the other team's card tile pressed: the sheet stayed at the second question with the first
// card's answers in it, and the card was saved for the wrong team. In the wide pad the tiles stay in reach while a sheet is open, so any tile can follow
// any other. The REAL host over a real match, in every sport, with the sheet drawn as the page does: React keeps what a component holds for as long as its
// `key` is the same, and starts it anew when that changes.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair } from "@seazn/engine/testkit";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../queue-store";
import { GuidedSheet, type GuidedSheetProps } from "../guided-sheet";
import type { Spec } from "../phone/__tests__/_ledger";
import { mountHost, pass, takeDown } from "../phone/__tests__/_pad-rig";
import { resolvePad } from "../registry";
import { say } from "../skins/__tests__/_football-phone";
import { TileGrid, tilesForPhase, type TileGridProps } from "../tile-grid";
import { ballSeq, cricketLineups } from "./_cricket-fold";
import { footballCfg, lineupsFor } from "./_football-fold";
import { lineupsFor as periodLineups, periodCfg } from "./_period-fold";

vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (pad-host-open-sheet.test.tsx says why).
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const words = say(enUi);
const BACK = words("pad.sheet.back");

type Rig = { cfg: unknown; lineups: LineupPair; opened?: readonly Spec[] };
const plainRig = (sport: AnySportModule, cfg: unknown = {}): Rig => ({ cfg: sport.configSchema.parse(cfg), lineups: defaultLineupPair(sport.positions) });
const RIGS: Record<string, (sport: AnySportModule) => Rig> = {
  football: () => ({ cfg: footballCfg(), lineups: lineupsFor(footballCfg()) }),
  // After the first ball, when wickets, reviews and the end of an innings can be recorded.
  cricket: (sport) => ({
    cfg: sport.configSchema.parse({}),
    lineups: cricketLineups(),
    opened: [["core.start"], ballSeq()("cricket.ball", { striker: "H-1", nonStriker: "H-2", bowler: "A-11" }) as Spec],
  }),
  hockey: (sport) => ({ cfg: periodCfg(sport), lineups: periodLineups(sport, periodCfg(sport)) }),
  icehockey: (sport) => ({ cfg: periodCfg(sport), lineups: periodLineups(sport, periodCfg(sport)) }),
  generic: (sport) => plainRig(sport, { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false }),
};

/** The wide pad of a sport, just started. */
async function wide(key: string) {
  const sport = builtinModules.find((m) => m.key === key)!;
  const rig = (RIGS[key] ?? plainRig)(sport);
  const { host, server } = await mountHost({ sport: key, skin: resolvePad(key, words)!, ...rig, names: { home: "Riverside", away: "Summit" } });
  await pass(400);
  const grid = () => propsOf(host.tree().find((e) => e.type === TileGrid)!) as unknown as TileGridProps;
  const drawnSheet = () => host.tree().find((e) => e.type === GuidedSheet);
  let sheet: { key: string | null; island: ReturnType<typeof renderIsland<GuidedSheetProps>> } | null = null;
  const draw = () => {
    const el = drawnSheet();
    if (el !== undefined && sheet !== null && sheet.key === el.key) return sheet.island.rerender(el.props as GuidedSheetProps);
    sheet?.island.unmount();
    sheet = el === undefined ? null : { key: el.key, island: renderIsland(GuidedSheet, el.props as GuidedSheetProps) };
  };
  const buttons = () => (sheet?.island.tree() ?? []).filter((e) => e.type === "button" && propsOf(e).disabled !== true);
  const markup = (tree: ReactElement[]) => (tree[0] === undefined ? "" : renderToStaticMarkup(tree[0]));
  return {
    server,
    /** The tiles on the screen that open a sheet, in the order of the pad. */
    asking: () => tilesForPhase(grid().tiles, grid().phase).flatMap(({ id, action, disabled }) => ("sheet" in action && disabled !== true ? [id] : [])),
    async press(tile: string) {
      const { action } = grid().tiles.find(({ id }) => id === tile)!;
      if (!("sheet" in action)) throw new Error(`${tile} opens no sheet`);
      grid().onOpenSheet!(action.sheet);
      await pass(400);
      draw();
    },
    /** Presses this answer, or the first there is. */
    async answer(id?: string) {
      const answers = buttons().filter((e) => [propsOf(e)["data-choice-option-id"], propsOf(e)["data-candidate-id"], propsOf(e)["data-role"] === "sheet-confirm" || undefined].some((v) => v !== undefined));
      const chosen = id === undefined ? answers[0] : answers.find((e) => propsOf(e)["data-choice-option-id"] === id);
      if (chosen === undefined) return false;
      (propsOf(chosen).onClick as () => void)();
      await pass(0);
      draw();
      return true;
    },
    isOpen: () => sheet !== null,
    /** There is a question before the one on the screen. */
    canGoBack: () => buttons().some((e) => textOf(e) === BACK),
    looks: () => markup(sheet?.island.tree() ?? []),
    /** The same sheet in the hands of somebody who has answered nothing. */
    untouched: () => {
      const own = renderIsland(GuidedSheet, drawnSheet()!.props as GuidedSheetProps);
      const seen = markup(own.tree());
      own.unmount();
      return seen;
    },
  };
}

describe("a tile pressed while a sheet is past its first question", () => {
  // One sport: the payload is that sport's. Every sport's sheets are swept below.
  it("football: a yellow begun for one team, then a card for the other, saves the other's own answers", async () => {
    const pad = await wide("football");
    await pad.press("card-home");
    await pad.answer("yellow");
    expect(pad.canGoBack(), "rig: the first card is at its second question").toBe(true);

    await pad.press("card-away");
    expect(pad.canGoBack(), "the other team's card is at its first question").toBe(false);
    await pad.answer("red");
    await pad.answer("dissent");
    await pass(10_000);
    expect(pad.server.posts.map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: "football.card", payload: { by: "A", color: "red", reason: "dissent" } }]);
  });

  /** How many of them ask a second question at the start of a match, by sport. None: nothing there can be left half answered. */
  const seen: Record<string, number> = {};
  it.each(builtinModules.map((m) => m.key))("%s: each of its sheets starts at its first question, with no answer in it, whichever was open", async (key) => {
    const tiles = (await wide(key)).asking();
    const wrong: string[] = [];
    let pairs = 0;
    seen[key] = 0;
    for (const first of tiles) {
      await takeDown();
      let pad = await wide(key);
      const begin = async () => {
        await pad.press(first);
        return pad.isOpen() && (await pad.answer()) && pad.isOpen() && pad.canGoBack();
      };
      if (!(await begin())) continue; // More, or one question only
      seen[key] += 1;
      // The same tile is one of them: pressed again, it starts again.
      for (const [i, next] of tiles.entries()) {
        if (i > 0) {
          await takeDown();
          pad = await wide(key);
          expect(await begin(), `rig: ${first} again`).toBe(true);
        }
        await pad.press(next);
        if (!pad.isOpen()) continue; // More is a list
        pairs += 1;
        if (pad.canGoBack() || pad.looks() === "" || pad.looks() !== pad.untouched()) wrong.push(`${first}, then ${next}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(pairs, "pairs of tiles tried").toBeGreaterThanOrEqual(seen[key]!);
  });

  it("the sweep had sheets of more than one question to leave", () => {
    expect(Object.keys(seen).sort(), "every sport").toEqual(builtinModules.map((m) => m.key).sort());
    // In chess and the other board games no tile opens a sheet when a match starts.
    expect(Object.keys(seen).filter((key) => seen[key] === 0)).toEqual(["boardgame"]);
  });
});
