// The goal that *Add the goal* records after a scored shot, beside a second scorer who may have recorded the same one. On the real pad, with the real
// engine on both sides (`_pad-rig.tsx`, `_ledger.ts`).
//
// THE RULE. A goal the scorer added is never lost without a word. It is left out only when a goal that counts for the shot's team, and that belongs
// after the shot, stands already; then the pad says so. A goal is after the shot by its time in the match, and by its place in the ledger when the two
// times are equal or there is none. Where the pad cannot tell, the goal is recorded: a double one is seen and taken back, a lost one is not.
//
// Ice hockey only: no other sport offers to add an entry. The question itself, and what closes it, is in icehockey-pad.test.tsx.
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { propsOf } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { IIHF, TEAMS, at, called, no, skinOf, spokenIn } from "../../skins/__tests__/_ice-phone";
import type { Payload, Spec } from "./_ledger";
import { all, mount as mountPad, pass, takeDown } from "./_pad-rig";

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

const OFFER = "Add the goal too?";
const ALREADY = "The goal was already recorded.";
const TOO_EARLY = "That time is earlier than the last entry. Check the clock and try again.";
const GOAL = "icehockey.goal";
const NAMES = { home: "Westbrook", away: "Eastfield" };
const WORDS = sideWordsFrom(NAMES);
const PEOPLE = Object.fromEntries((["home", "away"] as const).flatMap((side) => TEAMS[side].slots.map(({ personId }, i) => [personId, called(side, i + 1)])));

/** The clock runs from 4:00, or the match has no times at all. `goals`: who scored before that, in order. */
const WAYS = {
  "with a clock": {
    opened: (goals: string): Spec[] => [["core.start"], ["icehockey.clock", { running: true, at: at("P1", 0) }], ...[...goals].map((by, i): Spec => [GOAL, { by, at: at("P1", 60 + i) }]), ["icehockey.clock", { running: true, at: at("P1", 240) }]],
    time: (elapsed: number): Payload => ({ at: at("P1", elapsed) }),
  },
  "without a clock": { opened: (goals: string): Spec[] => [["core.start"], ...[...goals].map((by): Spec => [GOAL, { by }])], time: (): Payload => ({}) },
} as const;
type Way = keyof typeof WAYS;
const EACH_WAY = Object.keys(WAYS) as Way[];
const SHOTS = ["penalty-shot-home", "shot-home"] as const;
const THEIRS = [
  { who: "their goal", goal: { by: "H" } },
  { who: "an own goal by the other team", goal: { by: "A", kind: "og" } },
];
/** The goals of each team, of those the match opened with. */
const before = (goals: string) => ({ home: [...goals].filter((by) => by === "H").length, away: [...goals].filter((by) => by === "A").length });

const mount = async (opened: Spec[]) => {
  const pad = await mountPad({ sport: "icehockey", skin: skinOf(withSideWords(spokenIn(enUi), WORDS)), cfg: IIHF, lineups: TEAMS, names: NAMES, sideWords: WORDS, personNames: PEOPLE, opened });
  return {
    ...pad,
    goals: () => pad.server.standing().filter(({ type }) => type === GOAL).map(({ payload }) => payload),
    score: () => all(pad.html(), "data-role", "phone-score").map(({ text }) => text).join("–"),
    said: () => pad.fromHost().refusal?.text ?? null,
    /** Seconds on the clock of the newest shot the server has. Without a clock: nothing. */
    shotAt: () => (pad.server.rows.findLast(({ type }) => type.endsWith(".shot") || type.endsWith(".set_piece"))?.payload as { at?: { elapsed: number } } | undefined)?.at?.elapsed ?? 0,
    /** A scored shot that nobody is named for. Its offer is on the screen. */
    async shoot(row: string = SHOTS[0]) {
      await pad.key("more");
      await pass(400);
      await pad.tap("data-more", row);
      await pass(400);
      await pad.tap("data-choice-option-id", "scored");
      await pass(400);
      await pad.tap("data-role", "phone-follow-up-skip");
      await pass(400);
      expect(pad.sheet(), "rig").toBe(OFFER);
    },
    /** *Add the goal*, `presses` times before the pad is drawn again. */
    async add(presses = 1) {
      const { onAdd } = pad.fromHost().followUp!;
      for (let i = 0; i < presses; i++) onAdd();
      await pass(400);
    },
    /** An answer to *Who scored?*, and none to what it leads to. */
    async scorer(answer: string) {
      expect(pad.sheet(), "rig").toBe("Who scored?");
      await pad.tap("data-answer", answer);
      await pass(400);
      if (pad.sheet() !== null) await pad.outside();
    },
    async undo() {
      await pad.key("undo");
      await pass(HOLD_MS);
    },
    /** Everything on hold has gone, and the pad has heard what the server has. */
    async settle() {
      await pass(HOLD_MS * 3);
      if (!pad.server.offline) await pad.refresh();
      await pass(400);
    },
    /** The phone has its connection again, and has had the time to use it. */
    async online() {
      pad.server.offline = false;
      await pass(90_000);
      await pad.refresh();
    },
  };
};

describe("one phone in the match: the goal is added, whatever the score and whoever put it in", () => {
  const ROWS = ["", "H", "A", "HA", "HAA"].flatMap((goals) => SHOTS.flatMap((row) => EACH_WAY.flatMap((way) => [false, true].map((own) => ({ goals, row, way, own })))));
  it.each(ROWS)('goals before: "$goals", $row, $way, as an own goal: $own', async ({ goals, row, way, own }) => {
    const pad = await mount(WAYS[way].opened(goals));
    await pad.shoot(row);
    await pad.add();
    if (own) await pad.scorer("own-goal");
    await pad.settle();
    const { home, away } = before(goals);
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, `${home + 1}–${away}`, null]);
    if (own) expect(pad.goals()[0]).toMatchObject({ by: "A", kind: "og" });
  });
});

describe("the other scorer has recorded this goal, and this pad has not heard of it: there is one goal, and the pad says why", () => {
  const ROWS = ["", "H", "A", "HAA"].flatMap((goals) => THEIRS.flatMap((theirs) => [
    ...EACH_WAY.map((way) => ({ goals, ...theirs, way, own: false })),
    // With a clock it goes to the server at once: there is no time to say whose it was.
    { goals, ...theirs, way: "without a clock" as const, own: true },
  ]));
  it.each(ROWS)('goals before: "$goals", $who, $way, and ours named as an own goal: $own', async ({ goals, goal, way, own }) => {
    const pad = await mount(WAYS[way].opened(goals));
    await pad.shoot();
    await pass(2_000);
    const theirs = { ...goal, ...WAYS[way].time(pad.shotAt() + 2) };
    pad.server.theirs(GOAL, theirs);
    await pad.add();
    if (own) await pad.scorer("own-goal");
    await pad.settle();
    const { home, away } = before(goals);
    expect([pad.goals(), pad.score(), pad.said()]).toEqual([[theirs], `${home + 1}–${away}`, ALREADY]);
  });

  it.each([false, true])("two taps add one goal or none, and the pad says why there is none (theirs is there: %s)", async (there) => {
    const pad = await mount(WAYS["without a clock"].opened("A"));
    await pad.shoot();
    if (there) pad.server.theirs(GOAL, { by: "H" });
    await pad.add(2);
    await pad.settle();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–1", there ? ALREADY : "Pressed twice. Counted once."]);
  });

  // Each list is what the other phone writes in front of one request for our goal, the next list in front of the next.
  const RACES = [["note", "goal"], ["note", "note+goal"], ["note", "note", "goal"], ["note", "note", "note", "goal"], ["note", "note", "note", "note+goal"]];
  const RACED = EACH_WAY.flatMap((way) => SHOTS.flatMap((row) => THEIRS.flatMap((theirs) => RACES.flatMap((race) => [true, false].map((there) => ({ way, row, ...theirs, race, there }))))));
  it.each(RACED)("our goal loses its place each time, $way, $row, $who, to $race (theirs is there: $there)", async ({ way, row, goal, race, there }) => {
    const pad = await mount(WAYS[way].opened("A"));
    await pad.shoot(row);
    await pass(2_000);
    let lost = 0;
    pad.server.refusing = (post) => {
      if (post.type !== GOAL || lost === race.length) return false;
      for (const entry of race[lost++]!.split("+")) {
        if (entry === "note") pad.server.theirs("core.note", { text: "theirs" });
        else if (there) pad.server.theirs(GOAL, { ...goal, ...WAYS[way].time(pad.shotAt() + 2) });
      }
      return false;
    };
    await pad.add();
    await pad.settle();
    await pass(20_000);
    await pad.refresh();
    expect(lost, "rig: it lost its place as often as it was to").toBeGreaterThanOrEqual(race.length - 1);
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–1", there ? ALREADY : null]);
  });

  it("the word stays until the scorer has read it, and is not said of the next goal", async () => {
    const pad = await mount(WAYS["without a clock"].opened(""));
    await pad.shoot();
    pad.server.theirs(GOAL, { by: "H" });
    await pad.add();
    await pad.settle();
    await pad.key("goal-away");
    await pad.settle();
    await pad.outside();
    expect([pad.said(), pad.score()]).toEqual([ALREADY, "1–1"]);
    pad.fromHost().refusal!.onDismiss();
    await pass(400);
    await pad.shoot();
    await pad.add();
    await pad.settle();
    expect([pad.said(), pad.score()]).toEqual([null, "2–1"]);
  });

  it("an entry that is refused before he has read it: both are said", async () => {
    const pad = await mount(WAYS["without a clock"].opened(""));
    await pad.shoot();
    pad.server.theirs(GOAL, { by: "H" });
    await pad.add();
    await pad.settle();
    pad.server.refusing = true;
    await pad.key("goal-away");
    await pad.settle();
    expect([pad.said()!.endsWith(` ${ALREADY}`), pad.said() === ALREADY, pad.score()]).toEqual([true, false, "1–0"]);
  });

  // An answer after the hold is a new entry on the server, behind their goal. It is still the same shot.
  it.each([true, false])("the shot is corrected behind their goal: Add detail does not offer the goal again (theirs is there: %s)", async (there) => {
    const pad = await mount(WAYS["without a clock"].opened(""));
    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", SHOTS[0]);
    await pass(400);
    await pad.tap("data-choice-option-id", "scored");
    await pass(HOLD_MS * 2);
    if (there) pad.server.theirs(GOAL, { by: "H" });
    await pass(3_000);
    expect(pad.sheet(), "rig: the server has the shot, and the question is open").toBe("Who took it?");
    await pad.tap("data-answer", "player-2");
    await pass(400);
    await pad.outside();
    await pad.refresh();
    await pass(400);
    expect([pad.fromHost().held !== null, pad.fromHost().onAsk !== null]).toEqual([true, !there]);
  });
});

// The ledger has their goal before the shot then. Its time of day says that it was recorded after the tap on the shot.
describe("their goal is recorded while the shot still waits on this phone", () => {
  const STANDS: Spec[] = [["core.start"], ["icehockey.clock", { running: false, at: at("P1", 240) }]];
  const ROWS = [
    { match: "the clock stands", opened: STANDS, time: { at: at("P1", 240) } },
    { match: "without a clock", opened: WAYS["without a clock"].opened(""), time: {} },
  ];
  /** Their goal comes `after` seconds after the tap on the shot, and this phone has a connection from `online` seconds on. */
  const beside = async ({ opened, time }: (typeof ROWS)[number], goal: Payload, { after, online }: { after: number; online: number }) => {
    const pad = await mount(opened);
    pad.server.offline = online > 0;
    await pad.shoot();
    const since = 800; // from the tap on *Scored* to the offer
    await pass(after * 1_000 - since);
    pad.server.theirs(GOAL, { ...goal, ...time });
    await pass(Math.max(0, online - after) * 1_000);
    pad.server.offline = false;
    return pad;
  };

  it.each(ROWS.flatMap((row) => THEIRS.flatMap((theirs) => [1, 5, 9].map((after) => ({ ...row, ...theirs, after })))))("$match, $who after $after s: the question closes when it arrives", async ({ goal, after, ...row }) => {
    const pad = await beside(row, goal, { after, online: 0 });
    await pad.refresh();
    expect([pad.sheet(), pad.score(), pad.said()]).toEqual([null, "1–0", null]);
    await pad.settle();
    expect(pad.goals()).toHaveLength(1);
  });

  it.each(ROWS.flatMap((row) => THEIRS.map((theirs) => ({ ...row, ...theirs }))))("$match, $who, and Add the goal before it arrives: one goal, and the pad says why", async ({ goal, ...row }) => {
    const pad = await beside(row, goal, { after: 5, online: 0 });
    await pad.add();
    await pad.settle();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–0", ALREADY]);
  });

  // The time of day of the shot is the phone's, and that of their goal is the server's.
  it.each([
    { ahead: 300, goal: 5, closes: true },
    { ahead: -300, goal: 5, closes: true },
    { ahead: 15, goal: -8, closes: false },
  ])("the server's time of day is $ahead s ahead of the phone's, and their goal comes $goal s after the tap: the question closes: $closes", async ({ ahead, goal, closes }) => {
    const pad = await mount([["core.start"]]);
    pad.server.aheadMs = ahead * 1_000;
    // The pad learns that from any answer.
    await pad.key("goal-away");
    await pass(400);
    await pad.outside();
    await pad.settle();
    const theirs = () => pad.server.theirs(GOAL, { by: "H" });
    if (goal < 0) theirs();
    await pass(Math.max(0, -goal * 1_000 - 1_200)); // from More to the tap on *Scored*
    await pad.shoot();
    await pass(Math.max(0, goal * 1_000 - 800));
    if (goal > 0) theirs();
    await pad.refresh();
    expect([pad.sheet(), pad.score()]).toEqual([closes ? null : OFFER, "1–1"]);
  });

  // A phone without a connection has a shot from long ago. Their goal has no other time than when it reached the server, and may be an older one.
  it.each(ROWS.flatMap((row) => [{ after: 15, goals: 1 }, { after: 40, goals: 2 }].map((late) => ({ ...row, ...late }))))(
    "$match, the phone has no connection for two minutes, and their goal comes after $after s: $goals",
    async ({ after, goals, ...row }) => {
      const pad = await beside(row, { by: "H" }, { after, online: 120 });
      await pad.add();
      await pad.settle();
      expect([pad.goals().length, pad.score(), pad.said()]).toEqual([goals, `${goals}–0`, goals === 1 ? ALREADY : null]);
    },
  );
});

describe("a goal that is older than the shot is not the goal of this shot", () => {
  // Their goal is at 4:02. The phone heard nothing of it.
  const BACK = ["before the shot", "with the question open", "after Add the goal"] as const;
  const ROWS = [60, 300].flatMap((asleep) => EACH_WAY.flatMap((way) => THEIRS.flatMap((theirs) => BACK.map((back) => ({ asleep, way, ...theirs, back })))));
  it.each(ROWS)("$who, the phone asleep for $asleep s, connected again $back, $way: both goals count", async ({ asleep, way, goal, back }) => {
    const pad = await mount(WAYS[way].opened(""));
    pad.server.offline = true;
    pad.server.theirs(GOAL, { ...goal, ...WAYS[way].time(242) });
    await pass(asleep * 1_000);
    if (back === "before the shot") pad.server.offline = false;
    await pad.shoot();
    if (back === "with the question open") {
      await pad.online();
      expect([pad.sheet(), pad.score()], "their goal has arrived, and closes nothing").toEqual([OFFER, "1–0"]);
    }
    await pad.add();
    await pass(HOLD_MS * 2);
    await pad.online();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([2, "2–0", null]);
  });

  it.each(EACH_WAY)("one the pad knew is taken back, and it has not heard of that (%s): the goal is added", async (way) => {
    const pad = await mount(WAYS[way].opened("H"));
    await pad.shoot();
    await pass(2_000);
    pad.server.takeBack(pad.server.rows.find(({ type }) => type === GOAL)!.id);
    await pad.add();
    await pad.settle();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–0", null]);
  });

  it("one the pad knew is recorded once more with its scorer: it is still the older one, and the goal is added", async () => {
    const pad = await mount(WAYS["without a clock"].opened("H"));
    await pad.shoot();
    await pass(2_000);
    pad.server.takeBack(pad.server.rows.find(({ type }) => type === GOAL)!.id);
    pad.server.theirs(GOAL, { by: "H", person: no("home", 5) });
    await pad.add();
    await pad.settle();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([2, "2–0", null]);
  });
});

describe("their goal is taken back again", () => {
  it.each(EACH_WAY)("before this pad hears of either (%s): the goal is added", async (way) => {
    const pad = await mount(WAYS[way].opened(""));
    await pad.shoot();
    await pass(2_000);
    pad.server.takeBack(pad.server.theirs(GOAL, { by: "H", ...WAYS[way].time(pad.shotAt()) }).id);
    await pad.add();
    await pad.settle();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–0", null]);
  });

  it("after ours was left out: the pad has said so, and the Goal key records it", async () => {
    const pad = await mount(WAYS["without a clock"].opened(""));
    await pad.shoot();
    const { id } = pad.server.theirs(GOAL, { by: "H" });
    await pad.add();
    await pad.settle();
    pad.server.takeBack(id);
    await pad.refresh();
    expect([pad.score(), pad.said()]).toEqual(["0–0", ALREADY]);
    await pad.key("goal-home");
    await pad.settle();
    expect([pad.goals().length, pad.score()]).toEqual([1, "1–0"]);
  });
});

describe("the goal waits on this phone", () => {
  /** A shot the server has, and its goal, which it cannot get. */
  const waiting = async (opened: Spec[], own = false) => {
    const pad = await mount(opened);
    await pad.shoot();
    await pad.settle();
    pad.server.offline = true;
    await pad.add();
    if (own) await pad.scorer("own-goal");
    await pad.settle();
    expect([pad.goals(), pad.score()[0]], "rig: it waits, and counts here").toEqual([[], "1"]);
    return pad;
  };

  it.each([false, true].flatMap((there) => [false, true].flatMap((own) => (["the page is loaded again", "the page stays"] as const).map((page) => ({ there, own, page })))))(
    "for a connection, $page (as an own goal: $own, and theirs is there: $there)",
    async ({ there, own, page }) => {
      const pad = await waiting(WAYS["without a clock"].opened("A"), own);
      if (page === "the page is loaded again") await pad.reloaded(1_000);
      if (there) pad.server.theirs(GOAL, { by: "H" });
      await pad.online();
      expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–1", there ? ALREADY : null]);
    },
  );

  it.each([true, false])("and the pad is opened again while it is on hold (theirs is there: %s)", async (there) => {
    const pad = await mount(WAYS["without a clock"].opened("A"));
    await pad.shoot();
    await pad.settle();
    if (there) pad.server.theirs(GOAL, { by: "H" });
    await pad.add();
    await pad.reloaded(HOLD_MS * 3);
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–1", there ? ALREADY : null]);
  });

  it.each([true, false].flatMap((there) => (["the question that is still open", "its entry in the history"] as const).map((from) => ({ there, from }))))(
    "and its scorer is named from $from: the name goes with it (theirs is there: $there)",
    async ({ there, from }) => {
      const pad = await waiting(WAYS["without a clock"].opened(""));
      if (from === "its entry in the history") {
        await pad.outside();
        const { events } = propsOf(pad.fromHost().activity(() => {}) as ReactElement) as { events: { id: string }[] };
        pad.fromHost().onAmend(events.at(-1)!.id);
        await pass(400);
      }
      await pad.scorer("player-2");
      await pad.settle();
      if (there) pad.server.theirs(GOAL, { by: "H" });
      await pad.online();
      expect([pad.goals(), pad.score(), pad.said()]).toEqual([[there ? { by: "H" } : { by: "H", kind: "ps", person: no("home", 3) }], "1–0", there ? ALREADY : null]);
    },
  );

  it.each([true, false])("and is taken back meanwhile (theirs is there: %s)", async (there) => {
    const pad = await waiting(WAYS["without a clock"].opened(""));
    if (pad.sheet() !== null) await pad.outside();
    await pad.undo();
    if (there) pad.server.theirs(GOAL, { by: "H" });
    await pad.online();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual(there ? [1, "1–0", ALREADY] : [0, "0–0", null]);
  });

  it.each([
    { answer: "it refuses this phone (401), which is not a lost connection: the goal goes, and the server judges it", status: 401, sent: 1 },
    { answer: "it has a fault of its own (503): the goal waits", status: 503, sent: 0 },
  ])("the server gives no ledger: $answer", async ({ status, sent }) => {
    const pad = await mount(WAYS["without a clock"].opened(""));
    await pad.shoot();
    await pad.settle();
    pad.server.readStatus = status;
    await pad.add();
    await pad.settle();
    expect(pad.goals()).toHaveLength(sent);
    pad.server.readStatus = 200;
    await pad.online();
    expect([pad.goals().length, pad.said()], "and then it answers").toEqual([1, null]);
  });

  it("with its shot, and the server refuses the shot: both are said", async () => {
    const pad = await mount(WAYS["with a clock"].opened(""));
    pad.server.offline = true;
    await pad.shoot();
    await pad.add();
    await pad.settle();
    pad.server.theirs(GOAL, { by: "H", at: at("P1", 300) });
    await pad.online();
    expect([pad.goals().length, pad.score(), pad.said()]).toEqual([1, "1–0", `An earlier entry was not recorded (Penalty shot). ${TOO_EARLY} ${ALREADY}`]);
  });
});

// Random sequences by the two scorers: scored shots with their offer, goals and own goals, take-backs on both sides, a phone without a connection, and a
// page that is loaded again. What the match should have is kept here, in a list of what was done in the order it was done, by a rule of one line: an added
// goal is one goal more, unless a goal of its team was recorded after the shot and stands. Nothing of the pad is read for it. Each sequence that ends
// otherwise has a name below, and any other difference fails. All but the last give one goal more than the list: the pad cannot know that order. The last
// gives one less, and the pad has said so.
describe("two scorers at random, against a plain list of what they did", () => {
  type Team = "H" | "A";
  interface Done {
    order: number;
    who: "us" | "them";
    what: "goal" | "shot" | "added goal";
    team: Team;
    stands: boolean;
    /** Of an added goal: the shot before it. */
    shot?: Done;
    /** When it was taken back. */
    goneAt?: number;
    /** Seconds on the match clock, of a shot. */
    elapsed?: number;
    /** By the time of day, for what no clock tells. */
    ms: number;
    /** Theirs, on the server. */
    id?: string;
  }
  const MATCHES = {
    "the clock runs": WAYS["with a clock"].opened("HA"),
    "the clock stands": [["core.start"], [GOAL, { by: "H", at: at("P1", 60) }], [GOAL, { by: "A", at: at("P1", 61) }], ["icehockey.clock", { running: false, at: at("P1", 240) }]] as Spec[],
    "without a clock": WAYS["without a clock"].opened("HA"),
  } as const;
  const NAMED = [
    "ours was on the server before theirs",
    "this phone had no connection when the shot was tapped, and their goal came much later",
    "an older goal of the team was taken back after the shot, and may be the one that is recorded again",
    "their goal stood when ours was judged, and they took it back later",
  ] as const;
  const counted = { adds: 0, leftOut: 0, refused: 0, goals: 0, undone: 0, offline: 0, reloads: 0, ownGoals: 0, named: Object.fromEntries(NAMED.map((name) => [name, 0])) as Record<(typeof NAMED)[number], number> };

  const walk = async (match: keyof typeof MATCHES, seed: number) => {
    let dice = seed * 7919 + match.length;
    const roll = (n: number) => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0), Math.floor((dice / 4294967296) * n));
    const pad = await mount(MATCHES[match]);
    const { server } = pad;
    const started = Date.parse(server.rows.at(-1)!.recorded_at);
    const time = (): Payload => (match === "without a clock" ? {} : { at: at("P1", 240 + (match === "the clock runs" ? Math.ceil((Date.now() - started) / 1_000) : 0)) });
    let order = 0;
    const list: Done[] = (["H", "A"] as const).map((team) => ({ order: ++order, who: "them", what: "goal", team, stands: true, ms: started, id: server.rows.find(({ type, payload }) => type === GOAL && payload.by === team)!.id }));
    const told: string[] = [];
    const done = (one: Pick<Done, "who" | "what" | "team"> & Partial<Done>): Done => {
      const made = { order: ++order, stands: true, ms: Date.now(), ...one };
      list.push(made);
      told.push(`${made.order} ${made.who} ${made.what} ${made.team}${server.offline ? " (offline)" : ""}`);
      return made;
    };
    /** An added goal the server has not judged yet. */
    let waits: Done | null = null;
    /** Whether something of ours has not been sent. */
    let unsent = false;
    const newest = (who: Done["who"], goalsOnly: boolean) => list.findLast((one) => one.who === who && one.stands && (!goalsOnly || one.what !== "shot"));
    const total = (team: Team) => list.filter((one) => one.what !== "shot" && one.team === team && one.stands).length;
    const onServer = (team: Team) =>
      server.rows.filter((row) => row.type === GOAL && !server.rows.some((v) => v.voids_event_id === row.id) && (row.payload.kind === "og" ? row.payload.by !== team : row.payload.by === team)).length;

    /** Everything is sent and heard: the match on the server, on the pad and in the list. */
    const compare = async () => {
      await pad.settle();
      unsent = false;
      const said = pad.said();
      const where = `${match}, walk ${seed}: ${told.join(", ")}`;
      let why: (typeof NAMED)[number] | null = null;
      // A shot that the server refused is not there to take back.
      for (const { type, payload } of server.refused.filter((post) => post.type !== GOAL && post.type !== "core.void")) {
        const elapsed = (payload.at as { elapsed: number }).elapsed;
        const [shot] = list.filter((one) => one.what === "shot" && one.stands).sort((a, b) => Math.abs(a.elapsed! - elapsed) - Math.abs(b.elapsed! - elapsed));
        expect(shot, `${type} is one of ours. ${where}`).toBeDefined();
        shot!.stands = false;
      }
      if (waits !== null) {
        const added = waits;
        const shot = added.shot!;
        const same = list.filter((one) => one !== added && one.what !== "shot" && one.team === added.team);
        const after = same.filter((one) => one.stands && one.order > shot.order);
        const refused = server.refused.some(({ type }) => type === GOAL);
        const recorded = onServer(added.team) === total(added.team);
        if (refused) counted.refused++;
        if (after.length > 0 && recorded) {
          const seqOf = (id: string | undefined) => server.rows.find((row) => row.id === id)?.seq ?? 0;
          const ours = server.rows.findLast((row) => row.type === GOAL && row.idempotency_key !== null)!.seq;
          if (after.every(({ id }) => seqOf(id) > ours)) why = NAMED[0];
          else if (same.some((one) => one.order < shot.order && one.goneAt !== undefined && one.goneAt > shot.order)) why = NAMED[2];
          else if (match !== "the clock runs" && after.every(({ ms }) => ms - shot.ms > 2 * HOLD_MS)) why = NAMED[1];
          expect(why, `one goal more, and no name for it. ${where}`).not.toBeNull();
          counted.named[why!]++;
        } else if (after.length > 0 || refused) added.stands = false;
        else if (!recorded && same.some((one) => one.order > shot.order && one.goneAt !== undefined && one.goneAt > added.order)) {
          added.stands = false;
          counted.named[NAMED[3]]++;
        }
        expect(said === null, `a goal that is not recorded is said, and no other. ${where}`).toBe(added.stands);
        if (!refused) expect(said).toBe(added.stands ? null : ALREADY);
        if (!added.stands && !refused) counted.leftOut++;
        waits = null;
      }
      expect([onServer("H"), onServer("A")], where).toEqual([total("H"), total("A")]);
      expect(pad.score(), where).toBe(`${total("H")}–${total("A")}`);
      server.refused.length = 0;
      if (said !== null) pad.fromHost().refusal!.onDismiss();
      await pass(400);
    };
    const close = async () => {
      for (let i = 0; i < 3 && pad.sheet() !== null; i++) await pad.outside();
    };
    const theirs = async () => {
      // With a running clock the server refuses what this phone has not sent: it is older than theirs.
      if (match === "the clock runs" && server.offline && unsent) return;
      const last = newest("them", true);
      if (roll(4) === 0 && last !== undefined) {
        server.takeBack(last.id!);
        last.stands = false;
        last.goneAt = ++order;
        told.push(`${order} them: takes back ${last.order}`);
      } else {
        const team: Team = roll(3) > 0 ? "H" : "A";
        const own = roll(3) === 0;
        if (own) counted.ownGoals++;
        const { id } = server.theirs(GOAL, { by: own ? (team === "H" ? "A" : "H") : team, ...(own ? { kind: "og" } : {}), ...time() });
        done({ who: "them", what: "goal", team, id });
        counted.goals++;
      }
      if (!server.offline && roll(2) === 0) await pad.refresh();
      await pass([400, 3_000, 12_000, 40_000][roll(4)]!);
    };
    /** Who scored: nobody, a player, or an own goal. */
    const scorer = async () => {
      if (pad.sheet() !== "Who scored?") return;
      const answer = [null, "player-2", "own-goal"][roll(3)]!;
      if (answer === "own-goal") counted.ownGoals++;
      if (answer !== null) await pad.scorer(answer);
      await close();
    };
    const steps: Record<string, () => Promise<void>> = {
      async "a scored shot, and its goal"() {
        const team: Team = roll(3) > 0 ? "H" : "A";
        await pad.shoot(`${roll(2) === 0 ? "penalty-shot" : "shot"}-${team === "H" ? "home" : "away"}`);
        const shot = done({ who: "us", what: "shot", team, ms: Date.now() - 800, elapsed: ((time().at as { elapsed: number } | undefined)?.elapsed ?? 1) - 1 });
        unsent = true;
        while (roll(2) === 0) await theirs();
        if (server.offline && roll(3) === 0) {
          server.offline = false;
          await pass(20_000);
          await pad.refresh();
        }
        if (pad.sheet() !== OFFER) {
          expect(list.some((one) => one.order > shot.order && one.what !== "shot" && one.team === team), `nothing closed the offer. ${told.join(", ")}`).toBe(true);
          return close();
        }
        if (roll(5) === 0) return close();
        await pad.add();
        waits = done({ who: "us", what: "added goal", team, shot });
        counted.adds++;
        await scorer();
        while (roll(3) === 0) await theirs();
        if (server.offline && roll(3) === 0) {
          counted.reloads++;
          await pad.reloaded(1_000);
        }
      },
      async "the Goal key"() {
        const team: Team = roll(2) === 0 ? "H" : "A";
        await pad.key(team === "H" ? "goal-home" : "goal-away");
        await pass(400);
        done({ who: "us", what: "goal", team });
        unsent = true;
        counted.goals++;
        await scorer();
        await pass(HOLD_MS * 2);
      },
      theirs,
      async "Undo"() {
        if (pad.off("data-key", "undo")) return;
        const last = newest("us", false)!;
        await pad.undo();
        last.stands = false;
        last.goneAt = ++order;
        told.push(`${order} us: Undo of ${last.order}`);
        counted.undone++;
      },
      async "no connection"() {
        server.offline = true;
        counted.offline++;
        told.push("offline");
        await pass(30_000);
      },
    };
    for (let i = 0; i < 9; i++) {
      await close();
      const names = Object.keys(steps);
      await steps[names[[0, 0, 0, 1, 2, 3, 4][roll(7)]!]!]!();
      await close();
      // One added goal at a time waits, so that a word on it is about that one.
      if (waits !== null || !server.offline || roll(3) === 0) {
        if (server.offline) told.push("online");
        if (server.offline) await pad.online();
        await compare();
      }
    }
    if (server.offline) await pad.online();
    await compare();
  };

  // A normal run takes these: together they reach every case of the full run, the rare ones too. All 120, from apps/web:
  //   PAD_RULES_FULL=1 DATABASE_URL= npx vitest run src/components/v2/scorepad/v3/phone/__tests__/icehockey-added-goal.test.tsx
  const FULL = process.env.PAD_RULES_FULL === "1";
  const TAKEN: Record<keyof typeof MATCHES, number[]> = {
    "the clock runs": [0, 2, 7, 14, 20, 26],
    "the clock stands": [0, 4, 7, 11, 15, 21, 31, 37],
    "without a clock": [0, 1, 2, 9, 23, 30, 34, 38],
  };
  const WALKS = (Object.keys(MATCHES) as (keyof typeof MATCHES)[]).flatMap((match) => (FULL ? Array.from({ length: 40 }, (_, seed) => seed) : TAKEN[match]).map((seed) => ({ match, seed })));
  it.each(WALKS)("$match, walk $seed", async ({ match, seed }) => walk(match, seed));
  it("they came to every kind of thing, and to each difference that has a name", () => {
    console.log("two scorers at random:", JSON.stringify(counted));
    expect(Math.min(counted.adds, counted.goals), "added goals, and others").toBeGreaterThan(FULL ? 150 : 40);
    expect(Math.min(counted.leftOut, counted.undone, counted.offline, counted.reloads, counted.ownGoals), JSON.stringify(counted)).toBeGreaterThan(FULL ? 10 : 5);
    expect(counted.refused).toBeGreaterThan(0);
    expect(Object.values(counted.named).filter((n) => n === 0)).toEqual([]);
  });
});
