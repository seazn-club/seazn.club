// Ice hockey on the real phone pad, tap by tap: its skin in the real host, over the real engine on both sides. What each question says is in
// icehockey-phone-flows.test.ts; here are the ways that need time, a finger and a second scorer. The times are typed from the rulebook (IIHF: a minor is
// 2 minutes) and the sentences from the phone pad's hockey design.
//
// Ice hockey only: its goal is saved at the tap, and somebody else at the timekeeper's table stops the clock right after it. Field hockey's walk is in
// hockey-pad.test.tsx.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { IIHF, TEAMS, at, called, no, skinOf, spokenIn, without } from "../../skins/__tests__/_ice-phone";
import type { Spec } from "./_ledger";
import { choose, look, matchWalk, open } from "./_match-walk";
import { all, keyIn, mount as mountPad, one, pass, plain, takeDown, type Match } from "./_pad-rig";

const screen = vi.hoisted((): { mode: "phone" | "wide" } => ({ mode: "phone" }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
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
  screen.mode = "phone";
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
    said: () => plain(pad.html().match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!),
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
  const ALREADY = "The goal was already recorded.";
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
  /** A scored penalty shot, which the server has, and its first question. */
  const openShot = async (pad: Pad) => {
    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", "penalty-shot-home");
    await pass(400);
    await pad.tap("data-choice-option-id", "scored");
    await pass(HOLD_MS * 2);
    expect([pad.sheet(), types(pad)], "rig").toEqual(["Who took it?", ["set_piece"]]);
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
    // The shot stands, so it is not called lost.
    expect([pad.sheet(), types(pad), said(pad)]).toEqual([OFFER, ["set_piece", "clock"], `A change to an entry was refused (Penalty shot). ${TOO_EARLY}`]);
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
      await openShot(pad);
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

  // The offer is about one goal. Once a goal of the shot's team stands that belongs after the shot, that goal is recorded.
  describe("the goal is recorded already", () => {
    const COUNTS = [
      { who: "the other device records it", goal: { by: "H" } },
      { who: "the other device records an own goal by the other team", goal: { by: "A", kind: "og" } },
    ];
    const EVERY = SHOTS.flatMap((shot) => STEPS.flatMap((step) => COUNTS.map((counts) => ({ ...shot, step, ...counts }))));

    it.each(EVERY)("$what, $step is open and $who: the question closes without a word, and there is one goal", async ({ row, type, step, goal }) => {
      const pad = await mount();
      const shot = await scored(pad, row, step);
      const theirs = { ...goal, at: shot.later(3) };
      pad.server.theirs("icehockey.goal", theirs);
      await pad.refresh();
      expect([pad.sheet(), said(pad), pad.scores(), pad.canAdd()]).toEqual([null, null, ["1", "0"], false]);
      await pass(HOLD_MS * 2);
      expect([pad.sheet(), said(pad), pad.goals(), types(pad)]).toEqual([null, null, [theirs], [type.replace("icehockey.", ""), "goal"]]);
    });

    it.each(SHOTS.flatMap((shot) => STEPS.map((step) => ({ ...shot, step }))))("$what, $step is open and this phone is turned to the wide pad, where the goal is tapped, and back: nothing is offered", async ({ row, step }) => {
      const pad = await mount();
      await scored(pad, row, step);
      await pad.turned((to) => (screen.mode = to), { event: { type: "icehockey.goal", payload: { by: "H" } } });
      expect([pad.sheet(), said(pad), pad.scores()]).toEqual([null, null, ["1", "0"]]);
      await pass(HOLD_MS * 2);
      expect(pad.goals()).toEqual([expect.objectContaining({ by: "H" })]);
    });

    it.each(STEPS)("%s is open in overtime and the other device records the goal, which ends the match: the pad shows the result, and says nothing of a lost entry", async (step) => {
      const opened: Spec[] = [["core.start"], ...["P2", "P3", "FT"].map((to): Spec => ["icehockey.period.advance", { to }]), ["icehockey.clock", { running: true, at: at("OT", 60) }]];
      const pad = await mount({ opened });
      const shot = await scored(pad, "shot-home", step);
      pad.server.theirs("icehockey.goal", { by: "H", at: shot.later(3) });
      await pad.refresh();
      expect([pad.sheet(), said(pad), look(pad).result]).toEqual([null, null, ["Westbrook won 1–0 in overtime"]]);
    });

    it("the other device takes its goal back again before this pad hears of it: the goal can still be added", async () => {
      const pad = await mount();
      const shot = await scored(pad, "shot-home", OFFER);
      pad.server.takeBack(pad.server.theirs("icehockey.goal", { by: "H", at: shot.later(3) }).id);
      await pad.refresh();
      expect(pad.sheet()).toBe(OFFER);
      await add(pad);
      expect([pad.goals().length, pad.scores(), said(pad)]).toEqual([1, ["1", "0"], null]);
    });

    it.each(STEPS)("%s was closed by the other device's goal, which is taken back after that: no question comes back under the scorer's thumb", async (step) => {
      const pad = await mount();
      const shot = await scored(pad, "shot-home", step);
      const { id } = pad.server.theirs("icehockey.goal", { by: "H", at: shot.later(3) });
      await pad.refresh();
      expect(pad.sheet(), "rig").toBeNull();
      pad.server.takeBack(id);
      await pad.refresh();
      await pass(HOLD_MS * 2);
      expect([pad.sheet(), pad.scores(), said(pad)]).toEqual([null, ["0", "0"], null]);
    });

    it("the other device corrects an older goal of the team: that is not the goal of this shot, which can still be added", async () => {
      const pad = await mount({ opened: [...POWER_PLAY, ["icehockey.goal", { by: "H", at: at("P1", 240) }]] });
      expect(pad.scores(), "rig").toEqual(["1", "0"]);
      const shot = await scored(pad, "shot-home", OFFER);
      pad.server.takeBack("srv-5");
      pad.server.theirs("icehockey.goal", { by: "H", person: no("home", 5), at: shot.later(3) });
      await pad.refresh();
      expect([pad.sheet(), pad.scores()]).toEqual([OFFER, ["1", "0"]]);
      await add(pad);
      expect([pad.goals().length, pad.scores()]).toEqual([2, ["2", "0"]]);
    });

    it.each([{ answer: ["data-role", "phone-follow-up-skip"] }, { answer: ["data-answer", "player-2"] }] as const)("the shot itself crosses the other device's goal on its way: its name can be given, and the offer does not come, nor with Add detail ($answer.1)", async ({ answer }) => {
      const pad = await mount({ opened: [["core.start"]] });
      await pad.key("more");
      await pass(400);
      await pad.tap("data-more", "penalty-shot-home");
      await pass(400);
      pad.server.theirs("icehockey.goal", { by: "H" });
      await pad.tap("data-choice-option-id", "scored");
      await pass(HOLD_MS * 2);
      await pad.refresh();
      expect([pad.sheet(), types(pad)]).toEqual(["Who took it?", ["goal", "set_piece"]]);
      await pad.tap(answer[0], answer[1]);
      await pass(400);
      expect([pad.sheet(), pad.canAdd()]).toEqual([null, false]);
      await pass(HOLD_MS * 2);
      expect([pad.sheet(), said(pad), pad.goals()]).toEqual([null, null, [{ by: "H" }]]);
    });

    it.each([{ theirs: true, then: null }, { theirs: false, then: OFFER }])("the question is closed, and opened again with Add detail: it offers the goal only if it is not there (recorded meanwhile: $theirs)", async ({ theirs, then }) => {
      const pad = await mount({ opened: [["core.start"], ["icehockey.goal", { by: "H" }]] });
      await pad.key("more");
      await pass(400);
      await pad.tap("data-more", "penalty-shot-home");
      await pass(400);
      await pad.tap("data-choice-option-id", "scored");
      await pass(400);
      await pad.outside();
      if (theirs) pad.server.theirs("icehockey.goal", { by: "H" });
      await pad.refresh();
      await pad.tap("data-role", "phone-add-detail");
      await pass(400);
      expect(pad.sheet(), "rig").toBe("Who took it?");
      await pad.tap("data-role", "phone-follow-up-skip");
      await pass(400);
      expect(pad.sheet()).toBe(then);
    });

    it("the name crosses the other device's goal on its way: the shot has its name, the offer does not come", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await openShot(pad);
      pad.server.theirs("icehockey.goal", { by: "H" });
      await pad.tap("data-answer", "player-2");
      await pass(2_000);
      await pad.refresh();
      expect([pad.sheet(), said(pad)]).toEqual([null, null]);
      await pass(HOLD_MS * 2);
      expect([pad.sheet(), said(pad), pad.server.standing()]).toEqual([
        null,
        null,
        [{ type: "icehockey.goal", payload: { by: "H" } }, { type: "icehockey.set_piece", payload: { by: "H", kind: "ps", outcome: "scored", person: no("home", 3) } }],
      ]);
    });
  });

  // The other device's goal is on the server, and this pad has not heard of it when *Add the goal* is pressed. More of these, with other scores, own goals
  // and older goals, are in icehockey-added-goal.test.tsx.
  describe("Add the goal crosses the other device's goal", () => {
    const CROSSINGS = [
      { when: "in the same second", opened: [["core.start"], stands(false, 240)] as Spec[], goal: { by: "H", at: at("P1", 240) } },
      { when: "in a match without a clock", opened: [["core.start"]] as Spec[], goal: { by: "H" } },
      { when: "an own goal by the other team", opened: [["core.start"]] as Spec[], goal: { by: "A", kind: "og" } },
    ];
    const PRESSES = [
      { press: "one tap", times: 1, asks: true },
      { press: "two taps", times: 2, asks: true },
      { press: "one tap, with the player named", times: 1, asks: false },
    ];
    /** So many presses, all before the pad is drawn again. */
    const press = async (pad: Pad, times: number) => {
      const { onAdd } = pad.fromHost().followUp!;
      for (let i = 0; i < times; i++) onAdd();
      await pass(400);
    };

    it.each(CROSSINGS.flatMap((crossing) => PRESSES.map((pressed) => ({ ...crossing, ...pressed }))))("$when, $press: one goal, and the pad says that it was there already", async ({ opened, goal, times, asks }) => {
      const pad = await mount({ opened });
      await openShot(pad);
      if (asks) await pad.tap("data-role", "phone-follow-up-skip");
      else await pad.tap("data-answer", "player-2");
      await pass(2_000);
      expect(pad.sheet(), "rig").toBe(OFFER);
      pad.server.theirs("icehockey.goal", goal);
      await press(pad, times);
      await pass(HOLD_MS * 3);
      expect([pad.goals(), said(pad), pad.sheet(), pad.scores()]).toEqual([[goal], ALREADY, null, ["1", "0"]]);
      await pad.refresh();
      expect([pad.scores(), pad.sheet(), said(pad)]).toEqual([["1", "0"], null, ALREADY]);
      await undo(pad);
      expect(pad.goals(), "Undo does not take the other scorer's").toEqual([goal]);
    });

    it("their goal arrives a moment before this one, after this pad has looked: this one gives way", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await openShot(pad);
      await pad.tap("data-answer", "player-2");
      await pass(HOLD_MS * 2);
      pad.server.refusing = ({ type }) => {
        if (type === "icehockey.goal" && pad.goals().length === 0) pad.server.theirs("icehockey.goal", { by: "H" });
        return false;
      };
      await press(pad, 1);
      await pass(HOLD_MS * 2);
      expect([pad.server.posts.filter(({ type }) => type === "icehockey.goal").length, pad.goals(), said(pad), pad.scores()]).toEqual([1, [{ by: "H" }], ALREADY, ["1", "0"]]);
    });

    it("an older goal of the team was taken back before the press: the one that arrives now is the goal of this shot", async () => {
      const pad = await mount({ opened: [["core.start"], ["icehockey.goal", { by: "H" }]] });
      await openShot(pad);
      await pad.tap("data-answer", "player-2");
      await pass(HOLD_MS * 2);
      pad.server.takeBack("srv-2");
      await pad.refresh();
      expect([pad.sheet(), pad.scores()], "rig").toEqual([OFFER, ["0", "0"]]);
      pad.server.theirs("icehockey.goal", { by: "H" });
      await press(pad, 1);
      await pass(HOLD_MS * 2);
      expect([pad.goals(), pad.scores(), said(pad)]).toEqual([[{ by: "H" }], ["1", "0"], ALREADY]);
    });

    it("the page is left with the goal on hold, which sends it, and lives on: it is this scorer's own goal, and Undo takes it back", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await openShot(pad);
      await pad.tap("data-answer", "player-2");
      await pass(HOLD_MS * 2);
      await press(pad, 1);
      expect(pad.goals(), "rig: it is on hold").toEqual([]);
      window.dispatchEvent(new Event("pagehide"));
      await pass(HOLD_MS * 2);
      expect([pad.goals().length, pad.scores()]).toEqual([1, ["1", "0"]]);
      await undo(pad);
      expect([pad.goals(), pad.scores()]).toEqual([[], ["0", "0"]]);
    });

    it("named meanwhile: the name goes with the goal that is not needed", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await openShot(pad);
      await pad.tap("data-role", "phone-follow-up-skip");
      await pass(400);
      pad.server.theirs("icehockey.goal", { by: "H" });
      pad.server.answerMs = 1_500;
      await press(pad, 1);
      expect(pad.sheet()).toBe("Who scored?");
      await pad.tap("data-answer", "player-2");
      await pass(HOLD_MS * 3);
      expect([pad.goals(), said(pad), pad.scores()]).toEqual([[{ by: "H" }], ALREADY, ["1", "0"]]);
    });

    it("this phone had no connection: the goal waits, and goes only if it is still not there", async () => {
      for (const theirs of [true, false]) {
        const pad = await mount({ opened: [["core.start"]] });
        await openShot(pad);
        await pad.tap("data-answer", "player-2");
        await pass(2_000);
        pad.server.offline = true;
        await press(pad, 1);
        await pass(HOLD_MS * 2);
        expect([pad.goals(), pad.scores()], "rig: it waits, and counts here").toEqual([[], ["1", "0"]]);
        if (theirs) pad.server.theirs("icehockey.goal", { by: "H" });
        pad.server.offline = false;
        await pass(90_000);
        expect([pad.goals(), said(pad), pad.scores()]).toEqual([[theirs ? { by: "H" } : { by: "H", kind: "ps", person: no("home", 3) }], theirs ? ALREADY : null, ["1", "0"]]);
        await takeDown();
      }
    });

    it("something else is on the server that this pad has not heard of: the goal is recorded after it", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      await openShot(pad);
      await pad.tap("data-answer", "player-2");
      await pass(2_000);
      pad.server.theirs("icehockey.suspension.start", { by: "A", class: "minor", person: no("away", 5) });
      pad.server.theirs("icehockey.goal", { by: "A" });
      await press(pad, 1);
      await pass(HOLD_MS * 2);
      expect([types(pad), pad.goals().at(-1), said(pad)]).toEqual([["suspension.start", "goal", "set_piece", "goal"], { by: "H", kind: "ps", person: no("home", 3) }, null]);
    });

    it("the Goal key records what the scorer taps, whatever is there already", async () => {
      const pad = await mount({ opened: [["core.start"]] });
      pad.server.theirs("icehockey.goal", { by: "H" });
      await pad.key("goal-home");
      await pass(400);
      await pad.outside();
      await pass(HOLD_MS * 2);
      expect([pad.goals().length, said(pad)]).toEqual([2, null]);
    });
  });
});

// One match in four parts, each opened on what the part before it left: in one go it is too long for the time a test has on a busy machine.
describe("a whole match", () => {
  const { step, part } = matchWalk((opened) => mount({ opened }));
  // What the server has after each of the parts. A period's clock ran for as long as the server took over its Start.
  const PLAYED = (HOLD_MS * 2) / 1_000;
  const later = (period: string) => at(period, PLAYED);
  const clocks = (period: string): Spec[] => [["icehockey.clock", { running: true, at: at(period, 0) }], ["icehockey.clock", { running: false, at: later(period) }]];
  const whistle = (from: string, to: string): Spec => ["icehockey.period.advance", { to, at: later(from) }];
  const FIRST: Spec[] = [
    ...clocks("P1"),
    ["icehockey.goal", { by: "H", person: no("home", 3), assists: [no("home", 4), no("home", 5)], at: later("P1") }],
    ["icehockey.suspension.start", { by: "A", class: "minor", person: no("away", 3), reason: "tripping", at: later("P1") }],
    ["icehockey.goal", { by: "A", kind: "sh", at: later("P1") }],
    // Twenty seconds later: a goal in the penalty's own second does not end it.
    ["icehockey.clock", { running: true, at: later("P1") }],
    ["icehockey.clock", { running: false, at: at("P1", PLAYED + 20) }],
    ["icehockey.goal", { by: "H", kind: "pp", at: at("P1", PLAYED + 20) }],
  ];
  const SECOND: Spec[] = [
    ["icehockey.period.advance", { to: "P2", at: at("P1", PLAYED + 20) }],
    // Given in the intermission, it starts with the next period.
    ["icehockey.suspension.start", { by: "H", class: "bench_minor", servedBy: no("home", 7), at: at("P2", 0) }],
    ...clocks("P2"),
    ["icehockey.set_piece", { by: "A", kind: "ps", outcome: "scored", person: no("away", 5), at: later("P2") }],
    ["icehockey.goal", { by: "A", kind: "ps", person: no("away", 5), at: later("P2") }],
  ];
  const THIRD: Spec[] = [whistle("P2", "P3"), ...clocks("P3"), whistle("P3", "FT")];
  // Five minutes from there are longer than overtime is.
  const OVERTIME: Spec[] = [...clocks("OT"), ["icehockey.suspension.start", { by: "A", class: "major", person: no("away", 3), at: later("OT") }]];
  const THE_END: Spec[] = [whistle("OT", "FT"), ...[true, false, true, false, true, false].map((scored, i): Spec => ["icehockey.shootout.attempt", { by: i % 2 === 0 ? "H" : "A", scored }])];

  const skip = (pad: Awaited<ReturnType<typeof mount>>) => choose(pad, "data-role", "phone-follow-up-skip");
  /** Start, and Pause as soon as the server has it: every entry until the next Start is at the same second. */
  const startOf = async (pad: Awaited<ReturnType<typeof mount>>, key: string, words: string) => {
    expect(keyIn(pad.html(), "clock").text).toBe(key);
    await step(pad, key, () => pad.key("clock"), () => expect([keyIn(pad.html(), "clock").text, look(pad).clock[1]]).toEqual(["Pause", words]));
    await pad.key("clock");
    await pass(HOLD_MS);
  };
  const endOf = (pad: Awaited<ReturnType<typeof mount>>, key: string, says: string, clock: readonly string[]) =>
    step(
      pad,
      key,
      async () => {
        await open(pad, "period-end", key);
        expect(pad.inner()).toContain(says);
        await choose(pad, "data-choice-option-id", "end");
      },
      () => expect(look(pad).clock).toEqual(clock),
    );

  it("the first period: start, a goal with both assists, a penalty, a goal by the short team and one in the power play, with an Undo after each", () => part([], 1 + 4, FIRST, async (pad) => {
    expect(look(pad)).toMatchObject({ clock: ["20:00", "1st period"], strength: [], scores: ["0", "0"], keys: ["clock", "goal-home", "card-home", "goal-away", "card-away", "undo (off)", "period-end (off)", "more"] });
    await startOf(pad, "Start", "1st period");
    await step(
      pad,
      "a goal and its assists",
      async () => {
        await pad.key("goal-home");
        await pass(400);
        for (const [title, player] of [["Who scored?", 2], ["First assist?", 3], ["Second assist?", 4]] as const) {
          expect([pad.sheet(), pad.scores()], "it counts from the tap on").toEqual([title, ["1", "0"]]);
          await choose(pad, "data-answer", `player-${player}`);
        }
      },
      () => expect([pad.scores(), pad.said()]).toEqual([["1", "0"], "Goal recorded — Westbrook · #3 Silva · assists #4 Hughes, #5 Park"]),
    );
    await step(
      pad,
      "a penalty",
      async () => {
        await open(pad, "card-away", "Penalty, Eastfield");
        await choose(pad, "data-choice-option-id", "minor");
        expect([pad.sheet(), look(pad).off, look(pad).strength], "the team is short from the class on").toEqual(["Who was penalised?", ["", "2 min 2:00"], ["5 v 4"]]);
        await choose(pad, "data-answer", "player-2");
        expect(pad.sheet()).toBe("What for?");
        await choose(pad, "data-answer", "tripping");
      },
      () => expect([look(pad).off, pad.said()]).toEqual([["", "2 min #3 2:00"], "Penalty recorded — Eastfield · Minor · #3 Reid · Tripping"]),
    );
    const goal = (key: string) => async () => {
      await pad.key(key);
      await pass(400);
      await skip(pad);
    };
    await step(pad, "a goal by the short team", goal("goal-away"), () => expect([pad.scores(), look(pad).strength]).toEqual([["1", "1"], ["5 v 4"]]));
    await pad.clock(20);
    await pad.key("clock");
    await pass(HOLD_MS);
    expect(look(pad).off).toEqual(["", "2 min #3 1:40"]);
    await step(pad, "a power-play goal, which ends the penalty", goal("goal-home"), () => expect([pad.scores(), look(pad).off, look(pad).strength]).toEqual([["2", "1"], ["", ""], []]));
  }));

  it("the intermission and the second period: a bench minor before the start, and a scored penalty shot with its goal, with an Undo after each", () => part(FIRST, 4, SECOND, async (pad) => {
    await endOf(pad, "End P1", "The intermission comes next.", ["20:00", "Intermission"]);
    await step(
      pad,
      "a bench minor in the intermission",
      async () => {
        await open(pad, "card-home", "Penalty, Westbrook");
        await choose(pad, "data-choice-option-id", "bench_minor");
        expect(pad.sheet(), "nobody was penalised").toBe("Who serves it?");
        await choose(pad, "data-answer", "player-6");
        await skip(pad);
      },
      () => expect([look(pad).off[0], look(pad).strength]).toEqual([expect.stringContaining("2:00"), ["4 v 5"]]),
    );
    await startOf(pad, "Start 2nd period", "2nd period");
    await step(
      pad,
      "a scored penalty shot, and its goal",
      async () => {
        await open(pad, "more", "More actions");
        await choose(pad, "data-more", "penalty-shot-away");
        await choose(pad, "data-choice-option-id", "scored");
        expect(pad.scores(), "the shot alone is no goal").toEqual(["2", "1"]);
        await choose(pad, "data-answer", "player-4");
        expect(pad.sheet()).toBe("Add the goal too?");
        await choose(pad, "data-role", "phone-follow-up-adds");
      },
      () => expect([pad.scores(), look(pad).strength], "nobody comes back for it").toEqual([["2", "2"], ["4 v 5"]]),
      { entries: 2 },
    );
  }));

  it("the third period and overtime: the match goes on level, a penalty there gives the other team one more, and a goal would end it, with an Undo after each", () => part([...FIRST, ...SECOND], 6, [...THIRD, ...OVERTIME], async (pad) => {
    await endOf(pad, "End P2", "The intermission comes next.", ["20:00", "Intermission"]);
    await startOf(pad, "Start 3rd period", "3rd period");
    await endOf(pad, "Full time", "The score is level, 2–2. Overtime comes next.", ["5:00", "Overtime"]);
    await startOf(pad, "Start overtime", "Next goal wins");
    await step(
      pad,
      "a penalty in overtime",
      async () => {
        await open(pad, "card-away", "Penalty, Eastfield");
        await choose(pad, "data-choice-option-id", "major");
        await choose(pad, "data-answer", "player-2");
        await skip(pad);
      },
      () => expect(look(pad).strength).toEqual(["4 v 3"]),
    );
    await step(
      pad,
      "a goal, which ends the match",
      async () => {
        await pad.key("goal-home");
        await pass(400);
        await skip(pad);
      },
      () => expect([look(pad).result, pad.scores(), pad.has("data-key", "goal-home")]).toEqual([["Westbrook won 3–2 in overtime"], ["3", "2"], false]),
      { keep: false },
    );
  }));

  it("the end of overtime, the shoot-out and the result, with an Undo after each; who was off when overtime ended may not shoot", () => part([...FIRST, ...SECOND, ...THIRD, ...OVERTIME], 1 + 6, THE_END, async (pad) => {
    await step(
      pad,
      "End overtime",
      async () => {
        await open(pad, "period-end", "End overtime");
        expect(pad.inner()).toContain("No goal in overtime. The shoot-out comes next.");
        await choose(pad, "data-choice-option-id", "end");
      },
      () => expect([one(pad.html(), "id", "phone-kicks-ask").text, pad.has("data-key", "first-home")]).toEqual(["Which team goes first?", true]),
    );
    await choose(pad, "data-key", "first-home");
    const marks = (home: string, away: string) => [...home, ...away].map((mark) => ({ o: "scored", x: "missed", n: "next", "-": "open" })[mark]);
    // Westbrook score three and Eastfield none: with two left Eastfield cannot come level.
    const KICKS = [["scored", "o----", "n----"], ["missed", "on---", "x----"], ["scored", "oo---", "xn---"], ["missed", "oon--", "xx---"], ["scored", "ooo--", "xxn--"]] as const;
    for (const [i, [key, home, away]] of KICKS.entries()) {
      if (i === 1) {
        await pad.key("taker");
        await pass(400);
        const [reid, costa] = [3, 5].map((shirt) => plain(renderToStaticMarkup(pad.option(no("away", shirt))!)));
        expect([reid, costa]).toEqual([expect.stringContaining("May not shoot"), expect.not.stringContaining("May not shoot")]);
        await pad.outside();
      }
      await step(pad, `attempt ${i + 1}`, async () => (await pad.key(key), pass(700)), () => expect(look(pad).kicks).toEqual(marks(home, away)));
    }
    await step(pad, "the last attempt, and the result", async () => (await pad.key("missed"), pass(400)), () => expect(look(pad).result).toEqual(["Westbrook won 3–2 after the shoot-out Shoot-out 3–0"]));
  }));
});

describe("with time and another scorer", () => {
  const STOPPED: Spec[] = [["core.start"], stands(true, 0), stands(false, 65)];

  it("the goal is sent while Who scored? is still open, and a name given after that goes once, as a correction of it", async () => {
    const pad = await mount({ opened: STOPPED });
    await pad.key("goal-home");
    await pass(HOLD_MS + 5_000);
    const goal = { by: "H", at: at("P1", 65) };
    expect([pad.sheet(), pad.goals()]).toEqual(["Who scored?", [goal]]);
    await pad.tap("data-answer", "player-3");
    await pass(400);
    await pad.tap("data-role", "phone-follow-up-skip");
    await pass(HOLD_MS * 3);
    expect([pad.sheet(), pad.scores(), pad.said()]).toEqual([null, ["1", "0"], "Goal recorded — Westbrook · #4 Hughes"]);
    expect(pad.goals()).toEqual([{ ...goal, person: no("home", 4) }]);
    expect(pad.sent(), "sent twice: without the name, and with it").toHaveLength(2);
    expect(pad.server.posts[1]!.replaces_event_id, "in place of the first").toBe(pad.server.rows[STOPPED.length]!.id);
  });

  it("the question that ends the period closes when another scorer ends it, and nothing is sent for the next one", async () => {
    const pad = await mount({ opened: STOPPED });
    await open(pad, "period-end", "End P1");
    pad.server.theirs("icehockey.period.advance", { to: "P2", at: at("P1", 65) });
    await pad.refresh();
    expect([pad.sheet(), look(pad).clock]).toEqual([null, ["20:00", "Intermission"]]);
    await pass(HOLD_MS * 2);
    expect([pad.sent(), pad.off("data-key", "period-end")]).toEqual([[], false]);
  });

  it("the keys of the shoot-out, Retake and the taker rest for 700 ms after an attempt, Undo and More do not", async () => {
    const pad = await mount({ opened: [["core.start"], ...["P2", "P3", "FT", "FT"].map((to): Spec => ["icehockey.period.advance", { to }])] });
    await choose(pad, "data-key", "first-away");
    const off = () => ["taker", "scored", "missed", "retake", "undo", "more"].filter((id) => pad.off("data-key", id));
    expect(off(), "nothing to take back yet").toEqual(["undo"]);
    await pad.key("missed");
    expect(off()).toEqual(["taker", "scored", "missed", "retake"]);
    await pass(699);
    for (const id of ["scored", "retake"]) await pad.key(id);
    expect(one(pad.html(), "id", "phone-kicks-ask").text).toBe("Next: Westbrook");
    await pass(1);
    expect(off()).toEqual([]);
    await pad.key("scored");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing()).toEqual([
      { type: "icehockey.shootout.attempt", payload: { by: "A", scored: false } },
      { type: "icehockey.shootout.attempt", payload: { by: "H", scored: true } },
    ]);
  });
});
