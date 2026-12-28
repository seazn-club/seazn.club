// Field hockey on the real phone pad, tap by tap: its own skin in the real host, over the real engine on both sides. What its board says at each moment
// is in hockey-phone.test.ts; here are the ways that need time, a finger and a second scorer. The sentences are typed from the phone pad's hockey design,
// and the times from the rulebook (FIH 14.1: a green card is 2 minutes, a yellow 5).
//
// Field hockey only: football's walk is in clock-board.test.tsx, and ice hockey has no phone board yet.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { hockey, lineupsFor, shootoutCfgOf } from "../../__tests__/_period-fold";
import { resolvePad } from "../../registry";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { numbered, say } from "../../skins/__tests__/_football-phone";
import type { Payload, Spec } from "./_ledger";
import { all, keyIn, mount as mountPad, one, pass, plain, takeDown, type Match } from "./_pad-rig";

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

const NAMES = { home: "Westbrook", away: "Eastfield" };
const WORDS = sideWordsFrom(NAMES);
/** As the page gives it to the skin: a side is called by its team's name. */
const en = withSideWords(say(enUi), WORDS);
afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Four quarters of 15 minutes, and a shoot-out of five when the match is level. */
const CFG = shootoutCfgOf(hockey as never).cfg;
/** An id is in "~", which is in no word of a board, so one that gets there is seen wherever it stands. Shirt 7 is the seventh of the list. */
const TEAMS: LineupPair = (() => {
  const { home, away } = numbered(lineupsFor(hockey as never, CFG));
  const hidden = (team: typeof home) => ({ ...team, slots: team.slots.map((slot) => ({ ...slot, personId: `~${slot.personId}~` })) });
  return { home: hidden(home), away: hidden(away) };
})();
const no = (side: "home" | "away", shirt: number) => TEAMS[side].slots[shirt - 1]!.personId;
const PEOPLE = { [no("home", 7)]: "Alves", [no("home", 9)]: "Byrne", [no("away", 5)]: "Castel", [no("away", 3)]: "Dahl" };

const mount = async (over: Partial<Match> = {}) => {
  const pad = await mountPad({ sport: "hockey", skin: resolvePad("hockey", en)!, cfg: CFG, lineups: TEAMS, names: NAMES, sideWords: WORDS, personNames: PEOPLE, ...over });
  return {
    ...pad,
    scores: () => all(pad.html(), "data-role", "phone-score").map(({ text }) => text),
    words: () => one(pad.html(), "data-role", "phone-clock-words").text,
    said: () => plain(pad.html().match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!),
    /** The line of the players who are off, for each team, without what is there for a screen reader. */
    offNow: () =>
      [...pad.html().matchAll(/data-role="phone-running"[^>]*>([\s\S]*?)<\/div>/g)].map(([, inside]) => plain(inside!.replace(/<span class="sr-only">[^<]*<\/span>/g, ""))),
    /** The kinds of entry the server has beside those the match opened with. */
    kinds: () => pad.server.standing().map(({ type }) => type),
  };
};
type Pad = Awaited<ReturnType<typeof mount>>;
const clockAt = (period: string, elapsed: number, running: boolean): Spec => ["hockey.clock", { running, at: { period, elapsed } }];
const cardOf = (side: "home" | "away", shirt: number, classKey: string, elapsed: number): Spec => ["hockey.suspension.start", { by: side === "home" ? "H" : "A", class: classKey, person: no(side, shirt), at: { period: "Q1", elapsed } }];

describe("Which card?", () => {
  it("each card has the shape and the colour it has on the board, and none is a little block", async () => {
    const pad = await mount({ opened: [["core.start"], clockAt("Q1", 0, true)] });
    await pad.key("card-away");
    await pass(400);
    const drawn = [...pad.inner().matchAll(/<button[^>]*data-choice-option-id="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)].map(([, id, inside]) => [
      id,
      /data-role="phone-card" class="(pad-tone-\w+) /.exec(inside!)?.[1],
      /<svg aria-hidden="true"[^>]*><(path|rect|circle) /.exec(inside!)?.[1],
      plain(inside!),
      inside!.includes("pad-card-swatch"),
    ]);
    expect(drawn).toEqual([
      ["green", "pad-tone-advisory", "path", "Green card · 2 min", false],
      ["yellow", "pad-tone-caution", "rect", "Yellow card · 5 min", false],
      ["red", "pad-tone-dismissal", "circle", "Red card · Rest of match", false],
    ]);
  });
});

describe("More while it is open", () => {
  // At 1:00: the greens end at 2:20 and 2:40, the yellow at 5:45.
  const RUNNING: Spec[] = [["core.start"], clockAt("Q1", 0, true), cardOf("home", 7, "green", 20), cardOf("home", 9, "green", 40), cardOf("away", 5, "yellow", 45), clockAt("Q1", 60, true)];
  const ASKED = ["stroke-home", "stroke-away", "shot-home", "shot-away", "swap-home", "swap-away"];
  const [SEVEN, NINE, FIVE] = ["end-home-green-6", "end-home-green-8", "end-away-yellow-4"] as const;
  const rowText = (pad: Pad, id: string) => plain(one(pad.html(), "data-more", id).inside.replace(/<span class="sr-only">[^<]*<\/span>/g, ""));
  const openMore = async (pad: Pad) => {
    await pad.key("more");
    await pass(400);
    expect(pad.sheet()).toBe("More actions");
  };

  it("a card whose time runs out keeps its row, switched off, so the next one is where it was; closed and opened again the row is gone", async () => {
    const pad = await mount({ opened: RUNNING });
    await openMore(pad);
    const rows = [...ASKED, SEVEN, NINE, FIVE, "clock"];
    expect(pad.more().rows).toEqual(rows);
    expect(rowText(pad, SEVEN)).toBe("End a card early Green card, #7 Alves, Westbrook");
    await pass(80_000);
    expect(pad.offNow(), "rig: his two minutes are over").toEqual(["#9 0:20", "#5 3:25"]);
    expect([pad.more().rows, rowText(pad, SEVEN)]).toEqual([rows, "End a card early Green card, #7 Alves, Westbrook"]);
    expect([SEVEN, NINE, FIVE].map((id) => pad.off("data-more", id))).toEqual([true, false, false]);
    await pad.tap("data-more", SEVEN);
    expect([pad.sheet(), pad.fromHost().held], "a tap on it does nothing").toEqual(["More actions", null]);

    await pad.outside();
    await openMore(pad);
    expect(pad.more().rows).toEqual([...ASKED, NINE, FIVE, "clock"]);
    await pad.tap("data-more", NINE);
    await pass(HOLD_MS * 2);
    expect(pad.server.standing()).toEqual([{ type: "hockey.suspension.end", payload: expect.objectContaining({ by: "H", class: "green", person: no("home", 9) }) as Payload }]);
  });

  it("another scorer's card comes at the end of the open list and moves no row; the next time it is among the cards", async () => {
    const pad = await mount({ opened: RUNNING });
    await openMore(pad);
    const [, card] = cardOf("home", 7, "yellow", 62);
    pad.server.theirs("hockey.suspension.start", { ...card, person: no("away", 3), by: "A" });
    await pad.refresh();
    const theirs = "end-away-yellow-2";
    expect(pad.more().rows).toEqual([...ASKED, SEVEN, NINE, FIVE, "clock", theirs]);
    expect(pad.off("data-more", theirs), "and can be used").toBe(false);
    await pad.outside();
    await openMore(pad);
    expect(pad.more().rows).toEqual([...ASKED, SEVEN, NINE, FIVE, theirs, "clock"]);
  });

  it("on the board no key moves either when a card runs out, or when the last one does: the two lines are there with nobody on them", async () => {
    const pad = await mount({ opened: RUNNING });
    /** Everything but who is off, the time, and how many each team has. */
    const rest = () =>
      pad.html().replace(/(<div data-role="phone-running"[^>]*>)[\s\S]*?<\/div>/g, (_, tag: string) => tag).replace(/(data-role="phone-clock-(?:digits|words)"[^>]*>)[\s\S]*?<\/p>/g, "$1");
    const lines = () => [...pad.html().matchAll(/data-role="phone-running"[^>]*>([\s\S]*?)<\/div>/g)].map(([, inside]) => inside!.match(/<p [^>]*>/g));
    const [before, height] = [rest(), lines()];
    const seen = [pad.offNow()];
    for (const seconds of [80, 20, 185]) {
      await pass(seconds * 1000);
      seen.push(pad.offNow());
      expect([rest() === before, lines()], `${seconds} seconds on`).toEqual([true, height]);
    }
    expect(seen).toEqual([["#7 1:20 #9 1:40", "#5 4:45"], ["#9 0:20", "#5 3:25"], ["", "#5 3:05"], ["", ""]]);
  });
});

describe("a whole match", () => {
  /** The board and its keys, without the line of the last tap: what an Undo has to bring back. */
  const look = (pad: Pad) => {
    const html = pad.html();
    const texts = (role: string) => all(html, "data-role", role).map(({ text }) => text);
    expect(html, "no player's id is on the board").not.toContain("~");
    return {
      clock: [...texts("phone-clock-digits"), ...texts("phone-clock-words")],
      off: pad.offNow(),
      scores: texts("phone-score"),
      kicks: [...html.matchAll(/data-mark="(\w+)"/g)].map(([, mark]) => mark),
      result: texts("phone-result"),
      keys: [...html.matchAll(/<button[^>]*\sdata-key="([^"]+)"[^>]*>/g)].map(([tag, id]) => `${id}${tag.includes('disabled=""') ? " (off)" : ""}`),
    };
  };
  /**
   * Done, and taken back at once; done again, and taken back once the server has it; then done for good. After each Undo the board is what it was,
   * and so is what counts on the server.
   */
  const step = async (pad: Pad, name: string, act: () => Promise<void>, after: () => void) => {
    const before = { look: look(pad), counts: pad.server.standing() };
    for (const wait of [0, HOLD_MS * 2]) {
      await act();
      expect(pad.sheet(), `${name}: nothing is open`).toBeNull();
      after();
      await pass(wait);
      if (wait > 0) expect(pad.server.standing().length, `${name}: the server has it`).toBe(before.counts.length + 1);
      await pad.key("undo");
      await pass(1_000);
      expect({ look: look(pad), counts: pad.server.standing() }, `${name}: taken back after ${wait} ms`).toEqual(before);
    }
    await act();
    after();
    await pass(HOLD_MS * 2);
    steps.push(name);
  };
  const steps: string[] = [];
  const choose = async (pad: Pad, attribute: string, value: string) => {
    await pad.tap(attribute, value);
    await pass(400);
  };

  const open = async (pad: Pad, key: string, title: string) => {
    await pad.key(key);
    await pass(400);
    expect(pad.sheet()).toBe(title);
  };

  // What the server has after each of the parts. Every quarter's clock ran for as long as the server took over its Start.
  const at = (period: string, elapsed = (HOLD_MS * 2) / 1_000) => ({ period, elapsed });
  const clocks = (period: string): Spec[] => [["hockey.clock", { running: true, at: at(period, 0) }], ["hockey.clock", { running: false, at: at(period) }]];
  const whistle = (from: string, to: string): Spec => ["hockey.period.advance", { to, at: at(from) }];
  const FIRST_QUARTER: Spec[] = [
    ...clocks("Q1"),
    ["hockey.goal", { by: "H", kind: "fg", person: no("home", 7), at: at("Q1") }],
    ["hockey.suspension.start", { by: "A", class: "green", person: no("away", 5), at: at("Q1") }],
    ["hockey.set_piece", { by: "H", kind: "pc", at: at("Q1") }],
    ["hockey.goal", { by: "A", kind: "pc", at: at("Q1") }],
  ];
  const BREAKS: Spec[][] = [
    // In the break nobody has started a clock, so the shot has no time.
    [whistle("Q1", "Q2"), ["hockey.shot", { by: "A", outcome: "saved", person: no("away", 3) }], ...clocks("Q2")],
    [whistle("Q2", "Q3"), ...clocks("Q3")],
    [whistle("Q3", "Q4"), ...clocks("Q4")],
  ];
  const THE_END: Spec[] = [whistle("Q4", "FT"), ...[true, false, true, false, true, false].map((scored, i): Spec => ["hockey.shootout.attempt", { by: i % 2 === 0 ? "H" : "A", scored }])];
  /** One part of the match, from where the part before it ended: its steps, and then what the server has. */
  const part = async (before: readonly Spec[], count: number, ledger: readonly Spec[], play: (pad: Pad) => Promise<void>) => {
    steps.length = 0;
    const pad = await mount({ opened: [["core.start"], ...before] });
    await play(pad);
    expect(pad.server.standing()).toEqual(ledger.map(([type, payload]) => ({ type, payload })));
    expect(steps, "steps taken, each with two Undos").toHaveLength(count);
  };

  // One match in five parts, each opened on what the part before it left: in one go it is too long for the time a test has on a busy machine.
  it("the first quarter: start, goal, card, corner and a goal against, with an Undo after each", () => part([], 1 + 4, FIRST_QUARTER, async (pad) => {
    expect(look(pad)).toMatchObject({ clock: ["0:00", "1st quarter"], scores: ["0", "0"], keys: ["clock", "goal-home", "card-home", "corner-home", "goal-away", "card-away", "corner-away", "undo (off)", "period-end (off)", "more"] });

    await step(pad, "the clock", () => pad.key("clock"), () => expect(keyIn(pad.html(), "clock").text).toBe("Pause"));
    // The clock ran on for as long as the server took. Stopped it stands still, so every look after this one is at the same second.
    await pad.key("clock");
    await pass(HOLD_MS);
    const time = pad.face();
    expect(look(pad).clock).toEqual([time, "1st quarter"]);

    await step(
      pad,
      "a goal",
      async () => {
        await open(pad, "goal-home", "Goal, Westbrook");
        await choose(pad, "data-choice-option-id", "fg");
        expect([pad.sheet(), pad.scores()], "it counts, and waits for its scorer").toEqual(["Who scored?", ["1", "0"]]);
        await choose(pad, "data-answer", "player-6");
      },
      () => expect([pad.scores(), pad.said()]).toEqual([["1", "0"], "Goal recorded — Westbrook · #7 Alves"]),
    );
    await step(
      pad,
      "a card",
      async () => {
        await open(pad, "card-away", "Card, Eastfield");
        await choose(pad, "data-choice-option-id", "green");
        await choose(pad, "data-candidate-id", no("away", 5));
        expect([pad.sheet(), pad.offNow()], "he is off, and it waits for what it was for").toEqual(["What for?", ["", "#5 2:00"]]);
        await choose(pad, "data-role", "phone-follow-up-skip");
      },
      () => expect([pad.offNow(), pad.said()]).toEqual([["", "#5 2:00"], "Card recorded — Eastfield · Green card · #5 Castel"]),
    );
    await step(pad, "a corner", () => pad.key("corner-home"), () => expect(pad.said()).toBe("Set piece recorded — Westbrook · Penalty corner"));
    await step(
      pad,
      "a goal against, which levels it",
      async () => {
        await open(pad, "goal-away", "Goal, Eastfield");
        await choose(pad, "data-choice-option-id", "pc");
        await choose(pad, "data-role", "phone-follow-up-skip");
      },
      () => expect(pad.scores()).toEqual(["1", "1"]),
    );
  }));

  const QUARTERS = ["1st quarter", "2nd quarter", "3rd quarter", "4th quarter"];
  it.each([
    [1, ["Quarter-time", "Next: 2nd quarter"]],
    [2, ["Half-time", "Next: 3rd quarter"]],
    [3, ["Three-quarter-time", "Next: 4th quarter"]],
  ])("break %i: the end of a quarter, a shot from More in the first one, and the next start, with an Undo after each", (at, words) =>
    part([...FIRST_QUARTER, ...BREAKS.slice(0, at - 1).flat()], at === 1 ? 3 : 2, BREAKS[at - 1]!, async (pad) => {
      await step(
        pad,
        `the end of Q${at}`,
        async () => {
          await open(pad, "period-end", `End Q${at}`);
          await choose(pad, "data-choice-option-id", "end");
        },
        () => expect(look(pad).clock).toEqual(words),
      );
      if (at === 1) {
        await step(
          pad,
          "a shot, from More in the break",
          async () => {
            await open(pad, "more", "More actions");
            await choose(pad, "data-more", "shot-away");
            expect(pad.sheet()).toBe("Shot / Eastfield");
            await choose(pad, "data-choice-option-id", "saved");
            await choose(pad, "data-answer", "player-2");
          },
          () => expect(pad.said()).toBe("Shot recorded — Eastfield · Saved · #3 Dahl"),
        );
      }
      expect(keyIn(pad.html(), "clock").text).toBe(`Start the ${QUARTERS[at]}`);
      await step(pad, `the start of Q${at + 1}`, () => pad.key("clock"), () => expect([look(pad).clock[1], keyIn(pad.html(), "clock").text]).toEqual([QUARTERS[at], "Pause"]));
      await pad.key("clock");
      await pass(HOLD_MS);
    }));

  it("the end of play, the shoot-out and the result, with an Undo after each", () => part([...FIRST_QUARTER, ...BREAKS.flat()], 1 + 6, THE_END, async (pad) => {
    await step(
      pad,
      "the end of play",
      async () => {
        await open(pad, "period-end", "Full time");
        await choose(pad, "data-choice-option-id", "end");
      },
      () => expect([one(pad.html(), "id", "phone-kicks-ask").text, pad.has("data-key", "first-home")]).toEqual(["Which team goes first?", true]),
    );
    await choose(pad, "data-key", "first-home");
    const marks = (home: string, away: string) => [...home, ...away].map((mark) => ({ o: "scored", x: "missed", n: "next", "-": "open" })[mark]);
    // Westbrook score three and Eastfield none: with two left Eastfield cannot come level.
    const KICKS = [["scored", "o----", "n----"], ["missed", "on---", "x----"], ["scored", "oo---", "xn---"], ["missed", "oon--", "xx---"], ["scored", "ooo--", "xxn--"]] as const;
    for (const [at, [id, home, away]] of KICKS.entries()) {
      await step(
        pad,
        `attempt ${at + 1}`,
        async () => {
          await pad.key(id);
          await pass(700);
        },
        () => expect(look(pad).kicks).toEqual(marks(home, away)),
      );
    }
    await step(pad, "the last attempt, and the result", async () => (await pad.key("missed"), pass(400)), () => expect(look(pad).result).toEqual(["Westbrook won 3–0 in the shoot-out"]));
  }));
});

describe("an entry field hockey asks nothing about", () => {
  /** A team without a line-up has nobody to name. The other team has its players, so the wide pad's panel would have something to offer. */
  const NOBODY = { ...TEAMS, home: { ...TEAMS.home, slots: [] } };
  const SHOOTOUT: Spec[] = [["core.start"], ...["Q2", "Q3", "Q4", "FT"].map((to): Spec => ["hockey.period.advance", { to }])];
  const AT_65 = { at: { period: "Q1", elapsed: 65 } };

  it.each<[string, Partial<Match>, (pad: Pad) => Promise<void>, { type: string; payload: Payload }]>([
    ["a corner", {}, (pad) => pad.key("corner-home"), { type: "hockey.set_piece", payload: { by: "H", kind: "pc", ...AT_65 } }],
    [
      "a stroke of a team without a line-up",
      { lineups: NOBODY },
      async (pad) => {
        for (const [attribute, value] of [["data-key", "more"], ["data-more", "stroke-home"], ["data-choice-option-id", "saved"]] as const) {
          await pad.tap(attribute, value);
          if (value !== "saved") await pass(400);
        }
      },
      { type: "hockey.set_piece", payload: { by: "H", kind: "stroke", outcome: "saved", ...AT_65 } },
    ],
    [
      "an attempt of a team without a line-up",
      { lineups: NOBODY, opened: SHOOTOUT },
      async (pad) => {
        await pad.key("first-home");
        await pass(400);
        await pad.key("missed");
      },
      { type: "hockey.shootout.attempt", payload: { by: "H", scored: false } },
    ],
  ])("%s goes out at once: nothing waits, nothing is asked, and there is no Add detail", async (_name, match, act, sent) => {
    const pad = await mount({ opened: [["core.start"], clockAt("Q1", 0, true), clockAt("Q1", 65, false)], ...match });
    await act(pad);
    expect([pad.server.standing(), pad.sent().length, pad.fromHost().held, pad.sheet(), pad.has("data-role", "phone-add-detail")]).toEqual([[sent], 1, null, null, false]);
  });

  it("a goal, on its own phone, does wait, and has Add detail once its question is closed: so the three above are not blind", async () => {
    const pad = await mount();
    await pad.key("goal-home");
    await pass(400);
    await pad.tap("data-choice-option-id", "fg");
    await pass(400);
    await pad.outside();
    expect([pad.server.standing(), pad.fromHost().held === null, pad.sheet(), pad.has("data-role", "phone-add-detail")]).toEqual([[], false, null, true]);
  });
});

describe("with time and another scorer", () => {
  const PLAYED: Spec[] = [["core.start"], clockAt("Q1", 0, true), clockAt("Q1", 65, false)];

  it("the goal is sent while Who scored? is still open, and a name given after that goes once, as a correction of it", async () => {
    const pad = await mount({ opened: PLAYED });
    await pad.key("goal-home");
    await pass(400);
    await pad.tap("data-choice-option-id", "stroke");
    await pass(HOLD_MS + 5_000);
    const goal = { by: "H", kind: "stroke", at: { period: "Q1", elapsed: 65 } };
    expect([pad.sheet(), pad.server.standing()]).toEqual(["Who scored?", [{ type: "hockey.goal", payload: goal }]]);
    await pad.tap("data-answer", "player-8");
    await pass(HOLD_MS * 3);
    expect([pad.sheet(), pad.scores()]).toEqual([null, ["1", "0"]]);
    expect(pad.said()).toBe("Goal recorded — Westbrook · #9 Byrne · Penalty stroke");
    expect(pad.server.standing()).toEqual([{ type: "hockey.goal", payload: { ...goal, person: no("home", 9) } }]);
    expect(pad.sent(), "sent twice: without the name, and with it").toHaveLength(2);
    expect(pad.server.posts[1]!.replaces_event_id, "in place of the first").toBe(pad.server.rows[PLAYED.length]!.id);
  });

  it("the question that ends the quarter closes when another scorer ends it, and nothing is sent for the next one", async () => {
    const pad = await mount({ opened: PLAYED });
    await pad.key("period-end");
    await pass(400);
    expect(pad.sheet()).toBe("End Q1");
    pad.server.theirs("hockey.period.advance", { to: "Q2", at: { period: "Q1", elapsed: 65 } });
    await pad.refresh();
    expect([pad.sheet(), pad.face(), pad.words()]).toEqual([null, "Quarter-time", "Next: 2nd quarter"]);
    await pass(HOLD_MS * 2);
    expect([pad.sent(), pad.off("data-key", "period-end")]).toEqual([[], false]);
  });

  it("the keys of the shoot-out, Retake and the taker rest for 700 ms after an attempt, Undo and More do not", async () => {
    const pad = await mount({ opened: [["core.start"], ...["Q2", "Q3", "Q4", "FT"].map((to): Spec => ["hockey.period.advance", { to }])] });
    await pad.key("first-away");
    await pass(400);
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
      { type: "hockey.shootout.attempt", payload: { by: "A", scored: false } },
      { type: "hockey.shootout.attempt", payload: { by: "H", scored: true } },
    ]);
  });

  it("the last line is the history's own, with the shirt number before the name; an attempt has its own, which begins with how it ended", async () => {
    const pad = await mount({ opened: [["core.start"], cardOf("home", 7, "green", 20)] });
    expect([pad.said(), pad.fromHost().last]).toEqual(Array(2).fill("Card recorded — Westbrook · Green card · #7 Alves"));
    const [, card] = cardOf("away", 5, "red", 60);
    pad.server.theirs("hockey.suspension.start", card!);
    await pad.refresh();
    expect([pad.said(), pad.fromHost().last]).toEqual(Array(2).fill("Card recorded — Eastfield · Red card · #5 Castel"));
    await takeDown();

    const kicks = await mount({ opened: [["core.start"], ...["Q2", "Q3", "Q4", "FT"].map((to): Spec => ["hockey.period.advance", { to }])] });
    await kicks.key("first-home");
    await pass(400);
    await kicks.key("taker");
    await pass(400);
    await kicks.tap("data-candidate-id", no("home", 9));
    await pass(400);
    await kicks.key("scored");
    expect(kicks.said()).toBe("Scored · Westbrook · #9 Byrne");
  });
});
