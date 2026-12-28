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

// The goal is an entry of its own, so what somebody else records after the shot does not end the question. The engine refuses the shot's own time then
// (NON_MONOTONIC_TIME), so the goal has the time of the newest entry. Whether it was a power play goes by the moment of the shot.
describe("Add the goal too? beside another device", () => {
  const OFFER = "Add the goal too?";
  const LOST = "That action couldn't be recorded.";
  const TOO_EARLY = "That time is earlier than the last entry. Check the clock and try again.";
  type Pad = Awaited<ReturnType<typeof mount>>;
  type Step = "Who took it?" | typeof OFFER;
  const SHOTS = [
    { what: "a penalty shot", row: "penalty-shot-home", type: "icehockey.set_piece", kind: "ps" },
    { what: "a shot in a power play", row: "shot-home", type: "icehockey.shot", kind: "pp" },
  ] as const;
  const STEPS: readonly Step[] = ["Who took it?", OFFER];

  /** A scored one, asked about as far as this step. The time it has. */
  const scored = async (pad: Pad, row: string, step: Step) => {
    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", row);
    await pass(400);
    await pad.tap("data-choice-option-id", "scored");
    await pass(400);
    if (step === OFFER) await pad.tap("data-answer", "player-2");
    await pass(2_000);
    expect(pad.sheet(), "rig").toBe(step);
    const { period, elapsed } = (pad.server.standing().findLast(({ type }) => type.endsWith(".shot") || type.endsWith(".set_piece"))!.payload as { at: { period: string; elapsed: number } }).at;
    return { period, elapsed, later: (seconds: number) => at(period, elapsed + seconds) };
  };
  const add = async (pad: Pad) => {
    await pad.tap("data-role", "phone-follow-up-adds");
    await pass(400);
    if (pad.sheet() === "Who scored?") await pad.outside();
    await pass(HOLD_MS * 2);
  };
  const said = (pad: Pad) => pad.fromHost().refusal?.text ?? null;
  const undo = async (pad: Pad) => {
    await pad.key("undo");
    await pass(HOLD_MS);
  };
  const types = (pad: Pad) => pad.server.standing().map(({ type }) => type.replace("icehockey.", ""));

  type Theirs = { what: string; entry: string | null; record: (pad: Pad, time: ReturnType<typeof at>) => void };
  const THEIRS: readonly Theirs[] = [
    { what: "stops the clock", entry: "clock", record: (pad, time) => pad.server.theirs("icehockey.clock", { running: false, at: time }) },
    { what: "records a goal", entry: "goal", record: (pad, time) => pad.server.theirs("icehockey.goal", { by: "A", at: time }) },
    { what: "records a penalty", entry: "suspension.start", record: (pad, time) => pad.server.theirs("icehockey.suspension.start", { by: "A", class: "minor", person: no("away", 5), at: time }) },
    { what: "takes back an older entry", entry: null, record: (pad) => pad.server.takeBack("srv-2") },
  ];
  const ROWS = SHOTS.flatMap((shot) => STEPS.flatMap((step) => THEIRS.map((theirs) => ({ ...shot, step, who: theirs.what, theirs }))));

  it.each(ROWS)("$what, $step is open, the other device $who: the goal can be added, and Undo takes it and not the shot", async ({ row, type, kind, step, theirs }) => {
    const pad = await mount();
    const shot = await scored(pad, row, step);
    const time = theirs.entry === null ? shot.later(0) : shot.later(3);
    theirs.record(pad, time);
    await pad.refresh();
    await pass(HOLD_MS * 2);
    const before = [type.replace("icehockey.", ""), ...(theirs.entry === null ? [] : [theirs.entry])];
    // Nothing stands behind the shot after a take-back, so its name can still be given.
    expect([pad.sheet(), types(pad), said(pad)]).toEqual([theirs.entry === null ? step : OFFER, before, null]);
    if (pad.sheet() !== OFFER) await pad.tap("data-role", "phone-follow-up-skip");
    await pass(400);
    const score = pad.scores();

    await add(pad);
    const person = step === OFFER ? { person: no("home", 3) } : {};
    expect([pad.server.standing().at(-1), said(pad), pad.sheet()]).toEqual([{ type: "icehockey.goal", payload: { by: "H", kind, ...person, at: at(time.period, time.elapsed) } }, null, null]);
    expect([types(pad), pad.scores()]).toEqual([[...before, "goal"], ["1", score[1]]]);

    await undo(pad);
    expect([types(pad), pad.scores()]).toEqual([before, score]);
    await undo(pad);
    // Undo stops at an entry somebody else recorded.
    expect(types(pad)).toEqual(theirs.entry === null ? [] : before);
  });

  it.each(STEPS)("%s is open and the other device takes the shot back: the question closes, and there is nothing to add", async (step) => {
    const pad = await mount();
    await scored(pad, "penalty-shot-home", step);
    pad.server.takeBack(pad.server.rows.findLast(({ type }) => type === "icehockey.set_piece")!.id);
    await pad.refresh();
    expect([pad.sheet(), types(pad), said(pad)]).toEqual([null, [], null]);
    await pass(HOLD_MS * 2);
    expect([types(pad), pad.scores()]).toEqual([[], ["0", "0"]]);
  });

  // The engine counts a goal after the whistle in the next period, whatever its time says. After the last whistle it takes none.
  const LAST: Spec[] = [["core.start"], ["icehockey.period.advance", { to: "P2" }], ["icehockey.period.advance", { to: "P3" }], ["icehockey.clock", { running: true, at: at("P3", 240) }]];
  it.each(STEPS.flatMap((step) => ([["the first period", "P2", POWER_PLAY], ["the match", "FT", LAST]] as const).map(([what, to, opened]) => ({ step, what, to, opened }))))(
    "$step is open and the other device ends $what: the question closes, and the pad says that the goal was not recorded",
    async ({ step, to, opened }) => {
      const pad = await mount({ opened });
      const shot = await scored(pad, "penalty-shot-home", step);
      pad.server.theirs("icehockey.period.advance", { to, at: shot.later(3) });
      await pad.refresh();
      expect([pad.sheet(), said(pad)]).toEqual([null, LOST]);
      await pass(HOLD_MS * 2);
      expect([types(pad), pad.scores()]).toEqual([["set_piece", "period.advance"], ["0", "0"]]);
    },
  );

  it("it stays through one entry after another, a double press adds one goal, and the next shot works the same", async () => {
    const pad = await mount();
    for (const goals of [1, 2]) {
      const shot = await scored(pad, "penalty-shot-home", "Who took it?");
      for (const [i, running] of [false, true, false].entries()) {
        pad.server.theirs("icehockey.clock", { running, at: shot.later(3 * (i + 1)) });
        await pad.refresh();
        expect(pad.sheet()).toBe(OFFER);
      }
      // Both presses reach the pad before it is drawn again.
      const { onAdd } = pad.fromHost().followUp!;
      onAdd();
      onAdd();
      await pass(400);
      if (pad.sheet() !== null) await pad.outside();
      await pass(HOLD_MS * 2);
      expect([pad.goals().length, pad.goals().at(-1), pad.scores()]).toEqual([goals, { by: "H", kind: "ps", at: shot.later(9) }, [String(goals), "0"]]);
    }
  });

  it("the stop has not reached this pad when the name is given: the shot stays without it, and the offer goes on with the name", async () => {
    const pad = await mount();
    const shot = await scored(pad, "penalty-shot-home", "Who took it?");
    pad.server.theirs("icehockey.clock", { running: false, at: shot.later(3) });
    await pad.tap("data-answer", "player-2");
    await pass(2_000);
    expect([pad.sheet(), types(pad), said(pad)]).toEqual([OFFER, ["set_piece", "clock"], TOO_EARLY]);
    await pad.refresh();
    expect(pad.sheet(), "and the stop arrives").toBe(OFFER);
    await add(pad);
    expect(pad.goals()).toEqual([{ by: "H", kind: "ps", person: no("home", 3), at: shot.later(3) }]);
  });

  it("the stop has not reached this pad when the goal is added: the server refuses the time, and the pad says so", async () => {
    const pad = await mount();
    const shot = await scored(pad, "penalty-shot-home", OFFER);
    pad.server.theirs("icehockey.clock", { running: false, at: shot.later(3) });
    await add(pad);
    expect([types(pad), pad.scores(), said(pad)]).toEqual([["set_piece", "clock"], ["0", "0"], TOO_EARLY]);
  });

  it("the kind of the goal goes by the moment of the shot: not by a penalty given after it, nor by one that has run out since, and not by one taken back", async () => {
    const minor = (person: string, elapsed: number): Spec => ["icehockey.suspension.start", { by: "A", class: "minor", person, at: at("P1", elapsed) }];
    const EVEN: Spec[] = [["core.start"], stands(true, 240)];
    const LEAVING: Spec[] = [["core.start"], stands(true, 0), minor(no("away", 3), 130), stands(true, 240)];
    const kinds: ReturnType<Pad["goals"]> = [];
    for (const { opened, wait, then } of [
      { opened: EVEN, wait: 3, then: (pad: Pad, elapsed: number) => pad.server.theirs(...(minor(no("away", 5), elapsed) as [string, Record<string, unknown>])) },
      { opened: LEAVING, wait: 15, then: () => {} },
      { opened: POWER_PLAY, wait: 3, then: (pad: Pad) => pad.server.takeBack("srv-3") },
    ]) {
      const pad = await mount({ opened });
      const shot = await scored(pad, "shot-home", OFFER);
      then(pad, shot.elapsed + wait);
      pad.server.theirs("icehockey.clock", { running: false, at: shot.later(wait) });
      await pad.refresh();
      await add(pad);
      expect(pad.goals()).toEqual([expect.objectContaining({ by: "H", at: shot.later(wait) })]);
      kinds.push(...pad.goals());
      await takeDown();
    }
    expect(kinds.map((goal) => goal.kind)).toEqual([undefined, "pp", undefined]);
  });

  it("a match without a clock: the goal has no time either, and after the end of the period it is not added to the next one", async () => {
    const shoot = async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await pad.key("more");
      await pass(400);
      await pad.tap("data-more", "penalty-shot-home");
      await pass(400);
      await pad.tap("data-choice-option-id", "scored");
      await pass(HOLD_MS * 2);
      expect([pad.sheet(), types(pad)], "rig").toEqual(["Who took it?", ["set_piece"]]);
      return pad;
    };
    const pad = await shoot();
    pad.server.theirs("icehockey.goal", { by: "A" });
    await pad.refresh();
    await pass(400);
    expect(pad.sheet()).toBe(OFFER);
    await add(pad);
    expect(pad.goals()).toEqual([{ by: "A" }, { by: "H", kind: "ps" }]);
    await takeDown();

    const over = await shoot();
    over.server.theirs("icehockey.period.advance", { to: "P2" });
    await over.refresh();
    expect([over.sheet(), said(over), over.goals()]).toEqual([null, LOST, []]);
  });
});
