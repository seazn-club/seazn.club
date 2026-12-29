// An ice hockey penalty, an injured player and the end of a match on the real phone pad, tap by tap: its skin in the real host, over the real engine on
// both sides. What each question says and offers is in icehockey-phone-flows.test.ts, and each board in icehockey-phone.test.ts. Here is what only the
// host does: it goes on from *Don't know*, keeps *What for?* open at a change of the minutes, makes one entry of all the answers, and changes boards.
//
// Ice hockey only: field hockey asks for the player before its card is saved.
import { afterEach, describe, expect, it, vi } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { IIHF, TEAMS, at, called, no, skinOf, spokenIn } from "../../skins/__tests__/_ice-phone";
import type { Spec } from "./_ledger";
import { all, mount as mountPad, one, pass, takeDown } from "./_pad-rig";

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
const NOW = at("P1", 240);
/** The match has its start alone, or the clock of another device as well. With that an entry goes out at its tap, and each answer after it is a correction. */
const OPENED = { "on hold": [["core.start"]], "sent at its tap": [["core.start"], ["icehockey.clock", { running: true, at: NOW }]] } satisfies Record<string, Spec[]>;

const mount = async (opened: Spec[]) => {
  const pad = await mountPad({ sport: "icehockey", skin: skinOf(withSideWords(spokenIn(enUi), WORDS)), cfg: IIHF, lineups: TEAMS, names: NAMES, sideWords: WORDS, personNames: PEOPLE, opened });
  /** A tap, and the time until the next one is taken. */
  const settled = async (press: Promise<void>) => {
    await press;
    await pass(400);
  };
  return {
    ...pad,
    settled,
    skip: () => settled(pad.tap("data-role", "phone-follow-up-skip")),
    step: (which: "less" | "more") => settled(pad.tap("data-step", which)),
    answer: (id: string) => settled(pad.tap("data-answer", id)),
    /** What the server has beside what the match opened with, as it stands. */
    stands: () => pad.server.standing().filter(({ type }) => type !== "core.start" && type !== "icehockey.clock"),
  };
};

describe.each(Object.entries(OPENED))("a penalty, %s", (_name, opened) => {
  const timed = opened.length > 1 ? { at: NOW } : { at: at("P1", 0) };
  const minor = async () => {
    const pad = await mount(opened);
    await pad.settled(pad.key("card-away"));
    expect([pad.sheet(), pad.inner().includes("Which penalty?")]).toEqual(["Penalty, Eastfield", true]);
    await pad.settled(pad.tap("data-choice-option-id", "minor"));
    expect(pad.sheet()).toBe("Who was penalised?");
    return pad;
  };

  it("nobody known: who serves it, then what for, which stays open at the minutes; one entry", async () => {
    const pad = await minor();
    await pad.skip();
    expect(pad.sheet()).toBe("Who serves it?");
    await pad.skip();
    expect(pad.sheet()).toBe("What for?");
    for (const which of ["more", "more", "less"] as const) {
      await pad.step(which);
      expect(pad.sheet(), "the player is not asked again").toBe("What for?");
    }
    await pad.answer("tripping");
    expect(pad.sheet()).toBeNull();
    await pass(HOLD_MS * 3);
    expect(pad.stands()).toEqual([{ type: "icehockey.suspension.start", payload: { by: "A", class: "minor", minutes: 3, reason: "tripping", ...timed } }]);
  });

  it("the goalkeeper's: somebody else serves it", async () => {
    const pad = await minor();
    await pad.answer("player-0");
    expect(pad.sheet()).toBe("Who serves it?");
    expect(pad.has("data-answer", "player-0"), "not himself").toBe(false);
    await pad.answer("player-6");
    expect(pad.sheet()).toBe("What for?");
    await pad.skip();
    await pass(HOLD_MS * 3);
    expect(pad.stands()).toEqual([{ type: "icehockey.suspension.start", payload: { by: "A", class: "minor", person: no("away", 1), servedBy: no("away", 7), ...timed } }]);
  });
});

it("an injured player goes off, from More, at the time of the first tap", async () => {
  const pad = await mount(OPENED["sent at its tap"]);
  await pad.settled(pad.key("more"));
  await pad.settled(pad.tap("data-more", "injured-away"));
  expect([pad.sheet(), pad.people()]).toEqual(["Injured, no sub / Eastfield", [1, 2, 3, 4, 5, 6].map((shirt) => no("away", shirt))]);
  await pad.settled(pad.tap("data-candidate-id", no("away", 3)));
  expect(pad.sheet(), "nobody is asked to come on").toBeNull();
  await pass(HOLD_MS * 3);
  expect(pad.stands()).toEqual([{ type: "core.lineup.retirement", payload: { side: "A", personId: no("away", 3), reason: "injured", at: NOW } }]);

  // The wrong name: Undo, and he is there to be picked again.
  await pad.settled(pad.key("undo"));
  await pass(HOLD_MS * 3);
  expect(pad.stands()).toEqual([]);
  await pad.settled(pad.key("more"));
  await pad.settled(pad.tap("data-more", "injured-away"));
  expect(pad.people()).toEqual([1, 2, 3, 4, 5, 6].map((shirt) => no("away", shirt)));
});

describe("the end of a match", () => {
  // Overtime with 1–1 on the board. Nobody reads a clock.
  const OVERTIME: Spec[] = [["core.start"], ["icehockey.goal", { by: "H" }], ["icehockey.goal", { by: "A" }], ...["P2", "P3", "FT"].map((to): Spec => ["icehockey.period.advance", { to }])];
  const texts = (html: string, role: string) => all(html, "data-role", role).map(({ text }) => text);

  it("a goal in overtime ends it, and Who scored? is still asked, over the result", async () => {
    const pad = await mount(OVERTIME);
    await pad.settled(pad.key("goal-away"));
    expect([texts(pad.html(), "phone-result"), pad.sheet()]).toEqual([["Eastfield won 2–1 in overtime"], "Who scored?"]);
    await pad.answer("player-2");
    await pad.skip();
    await pass(HOLD_MS * 3);
    expect([pad.stands().at(-1), pad.sheet(), texts(pad.html(), "phone-score")]).toEqual([{ type: "icehockey.goal", payload: { by: "A", person: no("away", 3) } }, null, ["1", "2"]]);
  });

  it("no goal in overtime: the shoot-out, its result with the attempts under it, and an Undo of the last attempt", async () => {
    const pad = await mount(OVERTIME);
    await pad.settled(pad.key("period-end"));
    expect([pad.sheet(), pad.inner().includes("End overtime?"), pad.inner().includes("No goal in overtime. The shoot-out comes next.")]).toEqual(["End overtime", true, true]);
    await pad.settled(pad.tap("data-choice-option-id", "end"));
    await pad.settled(pad.key("first-home"));
    const attempt = async (id: string) => {
      await pad.key(id);
      await pass(HOLD_MS * 2);
    };
    // Westbrook score one of their five and Eastfield two of four: that decides it, and Eastfield's fifth is not taken.
    for (const id of ["scored", "scored", "missed", "scored", "missed", "missed", "missed", "missed"]) await attempt(id);
    expect([one(pad.html(), "data-role", "phone-kicks-title").text, texts(pad.html(), "phone-result")]).toEqual(["Shoot-out, match score 1–1 Attempt 5 of 5", []]);
    await attempt("missed");
    const over = ["Eastfield won 2–1 after the shoot-out Shoot-out 2–1"];
    expect([texts(pad.html(), "phone-result"), one(pad.html(), "data-role", "phone-kicks-title").text, pad.has("data-key", "missed")]).toEqual([over, "Shoot-out, match score 1–2", false]);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect([texts(pad.html(), "phone-result"), pad.has("data-key", "missed")], "play is on").toEqual([[], true]);
    await attempt("missed");
    expect(texts(pad.html(), "phone-result")).toEqual(over);
    expect(pad.stands().filter(({ type }) => type === "icehockey.shootout.attempt")).toHaveLength(9);
  });
});
