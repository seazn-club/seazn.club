// Chess's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what a scorer's answers
// record, when, and what the pad says then. What the board says in every state is in ../../skins/__tests__/boardgame-phone.test.ts.
// single-sport: chess alone asks how a game ended before it records it, and has White and Black.
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { boardgame } from "@seazn/engine/sports/boardgame";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { HalvesBoard } from "../halves-board";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import type { Spec } from "./_ledger";
import { all, keyIn, mount, one, pass, takeDown } from "./_pad-rig";

vi.mock("../use-phone-pad", () => ({ usePhonePad: () => "phone" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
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
vi.mock("../../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../module-client")>();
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

const en = say(enUi);
afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const team = (entrantId: string, personId: string): LineupPair["home"] => ({ entrantId, slots: [{ personId, slot: "starting", orderNo: 1 }] });
const PLAYERS: LineupPair = { home: team("H", "H1"), away: team("A", "A1") };
const START: Spec = ["core.start"];
const DRAWN: Spec = ["boardgame.result", { winner: null, method: "agreement" }];

async function open(cfg: Record<string, unknown> = {}, opened: readonly Spec[] = [START]) {
  const pad = await mount({ sport: "boardgame", skin: resolvePad("boardgame", en)!, cfg: boardgame.configSchema.parse(cfg), lineups: PLAYERS, names: { home: "Anna Kovacs", away: "Hugo Laurent" }, opened });
  /** The two halves as the pad draws them, each with its press. */
  const halves = () => {
    const page = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, pad.fromHost());
    const board = page.tree().find((e) => e.type === HalvesBoard)!;
    const drawn = walk(HalvesBoard(propsOf(board) as unknown as Parameters<typeof HalvesBoard>[0])).filter((e) => typeof e.type === "function" && e.type.name === "Half");
    const buttons = drawn.map((half) => {
      const island = renderIsland(half.type as (p: Record<string, unknown>) => ReactNode, propsOf(half));
      const button = propsOf(island.tree().find((e) => e.type === "button")!);
      island.unmount();
      return button;
    });
    page.unmount();
    return { home: buttons.find((b) => b["data-half"] === "home")!, away: buttons.find((b) => b["data-half"] === "away")! };
  };
  return {
    ...pad,
    halves,
    half: async (side: "home" | "away") => {
      (halves()[side].onClick as () => void)();
      await pass(400);
    },
    choose: async (id: string) => {
      await pad.tap("data-choice-option-id", id);
      await pass(400);
    },
    press: async (key: string) => {
      await pad.key(key);
      await pass(400);
    },
    /** The words over the keys, and of the two halves. */
    line: () => one(pad.html(), "aria-live", "polite").text,
    result: () => one(pad.html(), "data-role", "phone-result").text,
    tally: () => pad.html().match(/data-role="phone-tally"[^>]*><span class="sr-only">[^<]*<\/span>([^<]*)</)?.[1] ?? null,
  };
}

describe("a win", () => {
  it("a tap on the winner's half records nothing: it asks how, and Record sends one entry at once", async () => {
    const pad = await open();
    expect(pad.line()).toBe("Game started");
    await pad.half("home");
    expect([pad.sheet(), pad.server.posts.length]).toEqual(["How did Anna Kovacs win?", 0]);
    await pad.choose("resign");
    await pad.choose("checkmate");
    expect(pad.server.posts, "marked, not sent").toEqual([]);
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: "H", method: "checkmate" } }]);
    expect([pad.sheet(), pad.tally(), pad.result(), pad.line()]).toEqual([null, "1–0", "Anna Kovacs won", "Anna Kovacs won · Checkmate"]);
    expect(pad.html()).not.toContain('data-role="phone-keys"');
  });

  it("the reason can be left out, or marked and taken back", async () => {
    const pad = await open();
    await pad.half("away");
    await pad.choose("time");
    await pad.choose("time");
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: "A" } }]);
    expect([pad.tally(), pad.line()]).toEqual(["0–1", "Hugo Laurent won"]);
  });

  it("a win recorded without its reason says so in Activity, and its mark there opens the reasons", async () => {
    const pad = await open();
    await pad.half("away");
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: "A" } }]);
    await pad.bar("onActivity");
    expect(one(pad.html(), "data-role", "v3-activity-partial").tag).toContain('data-amendable="true"');
    await pad.amend(pad.server.rows.at(-1)!.id);
    expect(pad.sheet()).toBe(enUi["pad.dock.title"]);
    await pad.tap("data-testid", "pad-dock-chip-method:time");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: "A", method: "time" } }]);
    await pad.bar("onActivity");
    expect(all(pad.html(), "data-role", "v3-activity-partial")).toEqual([]);
  });

  it("Cancel records nothing, and Undo takes a recorded win back", async () => {
    const pad = await open();
    await pad.half("home");
    await pad.choose("time");
    await pad.tap("data-role", "sheet-quiet");
    await pass(12_000);
    expect([pad.sheet(), pad.server.posts.length]).toEqual([null, 0]);
    await pad.half("away");
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: "A" } }]);
    await pad.press("undo");
    expect(pad.server.standing()).toEqual([]);
    expect([pad.line(), pad.halves().home.disabled]).toEqual(["Game started", false]);
  });
});

it("a draw asks how, with the reasons for a draw, and is recorded once", async () => {
  const pad = await open();
  await pad.press("draw");
  expect(pad.sheet()).toBe("How was it drawn?");
  await pad.choose("stalemate");
  await pad.confirm();
  await pass(400);
  expect(pad.server.standing()).toEqual([{ type: "boardgame.result", payload: { winner: null, method: "stalemate" } }]);
  expect([pad.tally(), pad.result(), pad.line()]).toEqual(["½", "Drawn", "Drawn · Stalemate"]);
});

describe("colours and the board number, during the game", () => {
  it("Swap colours is one tap, a double tap is still one, and Undo gives them back", async () => {
    const pad = await open();
    const edges = () => [pad.halves().home, pad.halves().away].map(({ className }) => String(className).includes("border-phone-led"));
    expect(edges()).toEqual([true, false]);
    await pad.press("swap");
    expect([edges(), pad.line()]).toEqual([[false, true], "Colours swapped"]);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.pairing", payload: { white: "A" } }]);
    await pad.press("undo");
    expect([pad.server.standing(), edges()]).toEqual([[], [true, false]]);
    await pass(2_000);
    await pad.key("swap");
    await pad.key("swap");
    await pass(400);
    expect([pad.server.standing().length, edges()], "the second tap would have swapped them back").toEqual([1, [false, true]]);
  });

  it("More sets the board number, with who sits there, and Save waits for a number", async () => {
    const pad = await open();
    await pad.press("board");
    expect([pad.sheet(), pad.off("data-role", "sheet-confirm")]).toEqual(["More", true]);
    for (let i = 0; i < 3; i++) await pad.tap("aria-label", "Increase Board number");
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.pairing", payload: { board: 3, homePerson: "H1", awayPerson: "A1" } }]);
    expect(pad.line()).toBe("Board 3");
  });

  it("another scorer's board number is in the field when it arrives, so Save does not put 1 over it", async () => {
    const pad = await open();
    await pad.press("board");
    expect(pad.off("data-role", "sheet-confirm"), "nothing in it yet").toBe(true);
    pad.server.theirs("boardgame.pairing", { board: 5 });
    await pad.refresh();
    await pass(400);
    expect([pad.sheet(), pad.off("data-role", "sheet-confirm")]).toEqual(["More", false]);
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing().map(({ payload }) => (payload as { board: number }).board)).toEqual([5, 5]);
  });
});

describe("a drawn knockout game", () => {
  it("rests the halves and has one key; rapid asks who won and the score", async () => {
    const pad = await open({ tiebreak: true }, [START, DRAWN]);
    expect([pad.halves().home.disabled, pad.halves().away.disabled, pad.line(), pad.tally()]).toEqual([true, true, "Drawn · Agreement", "½"]);
    expect(keyIn(pad.html(), "tiebreak")).toMatchObject({ off: false });
    await pad.press("tiebreak");
    await pad.choose("rapid");
    await pad.choose("home");
    await pad.choose("2–0");
    expect(pad.server.posts).toEqual([]);
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.tiebreak", payload: { rung: "rapid", winner: "H", score: "2–0" } }]);
    expect([pad.tally(), pad.result(), pad.line()]).toEqual(["½", "Anna Kovacs advances · Rapid", "Anna Kovacs advances · Rapid"]);
  });

  it("an Armageddon asks who had Black and what happened, and says who goes through before it is recorded", async () => {
    const pad = await open({ tiebreak: true, tiebreakRungs: ["armageddon"] }, [START, DRAWN]);
    await pad.press("tiebreak");
    await pad.choose("black-home");
    await pad.choose("result-draw");
    expect(pad.server.posts).toEqual([]);
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing()).toEqual([{ type: "boardgame.tiebreak", payload: { rung: "armageddon", black: "H", result: "draw" } }]);
    expect(pad.result()).toBe("Anna Kovacs advances · Armageddon");
  });

  it.each<[string, (pad: Awaited<ReturnType<typeof open>>) => void]>([
    ["records it", ({ server }) => server.theirs("boardgame.tiebreak", { rung: "blitz", winner: "A" })],
    ["takes the draw back", ({ server }) => server.takeBack(server.rows.at(-1)!.id)],
  ])("the question closes when another scorer %s", async (_, theirs) => {
    const pad = await open({ tiebreak: true }, [START, DRAWN]);
    await pad.press("tiebreak");
    expect(pad.sheet()).toBe("Tie-break");
    theirs(pad);
    await pad.refresh();
    await pass(400);
    expect([pad.sheet(), pad.server.posts.length]).toEqual([null, 0]);
  });
});
