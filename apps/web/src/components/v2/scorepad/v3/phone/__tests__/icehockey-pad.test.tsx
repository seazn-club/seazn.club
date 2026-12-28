// Ice hockey on the real phone pad, tap by tap: its skin in the real host, over the real engine on both sides. What each question says is in
// icehockey-phone-flows.test.ts; here are the ways that need time, a finger and a second scorer. The times are typed from the rulebook (IIHF: a minor is
// 2 minutes) and the sentences from the phone pad's hockey design.
//
// Ice hockey only: its goal is saved at the tap, and somebody else at the timekeeper's table stops the clock right after it. Field hockey's walk is in
// hockey-pad.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { IIHF, TEAMS, at, called, no, skinOf, spokenIn, without } from "../../skins/__tests__/_ice-phone";
import type { Spec } from "./_ledger";
import { all, mount as mountPad, pass, takeDown, type Match } from "./_pad-rig";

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

afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NAMES = { home: "Westbrook", away: "Eastfield" };
const WORDS = sideWordsFrom(NAMES);
const PEOPLE = Object.fromEntries((["home", "away"] as const).flatMap((side) => TEAMS[side].slots.map(({ personId }, i) => [personId, called(side, i + 1)])));
const stands = (running: boolean, elapsed: number): Spec => ["icehockey.clock", { running, at: at("P1", elapsed) }];
/** 5 v 4 with the clock running at 4:00: Eastfield's minor ends at 5:00. */
const POWER_PLAY: Spec[] = [["core.start"], stands(true, 0), ["icehockey.suspension.start", { by: "A", class: "minor", person: no("away", 3), at: at("P1", 180) }], stands(true, 240)];

const mount = async (over: Partial<Match> = {}) => {
  const pad = await mountPad({ sport: "icehockey", skin: skinOf(withSideWords(spokenIn(enUi), WORDS)), cfg: IIHF, lineups: TEAMS, names: NAMES, sideWords: WORDS, personNames: PEOPLE, opened: POWER_PLAY, ...over });
  return {
    ...pad,
    scores: () => all(pad.html(), "data-role", "phone-score").map(({ text }) => text),
    canAdd: () => pad.has("data-role", "phone-add-detail"),
    /** What the server has of the goals: their entries as they stand. */
    goals: () => pad.server.standing().filter(({ type }) => type === "icehockey.goal").map(({ payload }) => payload),
  };
};

describe("a power-play goal beside a timekeeper", () => {
  const GOAL = { by: "H", kind: "pp", at: { period: "P1", elapsed: 240 } };

  it("the tap is the goal; the scorer and one assist go with it, once", async () => {
    const pad = await mount();
    await pad.key("goal-home");
    expect([pad.sheet(), pad.scores()]).toEqual(["Who scored?", ["1", "0"]]);
    await pass(400);
    await pad.tap("data-answer", "player-2");
    await pass(400);
    expect(pad.sheet()).toBe("First assist?");
    await pad.tap("data-answer", "player-3");
    await pass(400);
    expect(pad.sheet()).toBe("Second assist?");
    await pad.outside();
    await pass(HOLD_MS * 3);
    expect(pad.goals()).toEqual([{ ...GOAL, person: no("home", 3), assists: [no("home", 4)] }]);
  });

  it("the timekeeper stops the clock while Who scored? is open: the goal stands as a power play, the question closes, and nothing can be added here", async () => {
    const pad = await mount();
    await pad.key("goal-home");
    await pass(HOLD_MS);
    expect([pad.sheet(), pad.goals()], "it was sent with the question open").toEqual(["Who scored?", [GOAL]]);
    pad.server.theirs("icehockey.clock", { running: false, at: at("P1", 242) });
    await pad.refresh();
    await pass(HOLD_MS * 3);
    expect([pad.sheet(), pad.goals(), pad.scores(), pad.canAdd()]).toEqual([null, [GOAL], ["1", "0"], false]);
  });

  it("a team without a line-up: Add detail has the switches until the timekeeper stops the clock", async () => {
    const goalWithout = async () => {
      const pad = await mount({ lineups: without("home") });
      await pad.key("goal-home");
      await pass(400);
      expect([pad.sheet(), pad.canAdd()], "nothing opens by itself").toEqual([null, true]);
      return pad;
    };
    const pad = await goalWithout();
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    expect(pad.sheet()).toBe("Goal");
    await pad.tap("data-switch", "emptyNet");
    await pass(HOLD_MS * 3);
    expect(pad.goals()).toEqual([{ ...GOAL, emptyNet: true }]);
    await takeDown();

    const beside = await goalWithout();
    await pass(HOLD_MS);
    beside.server.theirs("icehockey.clock", { running: false, at: at("P1", 242) });
    await beside.refresh();
    expect([beside.goals(), beside.canAdd()]).toEqual([[GOAL], false]);
  });

  it("a second finger on Goal does not name the scorer: the question holds still first", async () => {
    const pad = await mount();
    await pad.key("goal-home");
    await pad.tap("data-answer", "player-2");
    await pass(400);
    expect(pad.sheet()).toBe("Who scored?");
  });
});

describe("a scored penalty shot", () => {
  it("Add the goal records it after the shot with the shot's time, and asks nothing about it", async () => {
    const pad = await mount();
    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", "penalty-shot-home");
    await pass(400);
    await pad.tap("data-choice-option-id", "scored");
    await pass(400);
    expect(pad.sheet()).toBe("Who took it?");
    await pad.tap("data-answer", "player-2");
    await pass(3_000);
    expect(pad.sheet()).toBe("Add the goal too?");
    await pad.tap("data-role", "phone-follow-up-adds");
    await pass(HOLD_MS * 3);
    expect([pad.sheet(), pad.scores(), pad.canAdd()]).toEqual([null, ["1", "0"], false]);
    const shotAt = (pad.server.standing().find(({ type }) => type === "icehockey.set_piece")!.payload as { at: unknown }).at;
    expect(pad.server.standing().map(({ type }) => type)).toEqual(["icehockey.set_piece", "icehockey.goal"]);
    expect(pad.goals()).toEqual([{ by: "H", kind: "ps", person: no("home", 3), at: shotAt }]);
  });
});
