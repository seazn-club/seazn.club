// Tennis's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what a scorer's answers
// record, once, and what opens. What the board says is in ../../skins/__tests__/tennis-phone.test.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { tennis } from "@seazn/engine/sports/tennis";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { tennisFollowUp } from "../../skins/tennis-phone";
import type { PadHostView } from "../../types";
import { PhonePad } from "../phone-pad";
import type { PhoneHalvesBoard } from "../types";
import { seenOf } from "./_last-line";
import type { Spec } from "./_ledger";
import { classes, keyIn, mount, one, pass, takeDown } from "./_pad-rig";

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

const team = (entrantId: string, ...people: string[]): LineupPair["home"] => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, ...(people.length > 1 ? { pairOrder: i + 1 } : {}) })) });
const SINGLES: LineupPair = { home: team("H", "H1"), away: team("A", "A1") };
const MATCH_POINT: Spec[] = [["core.start"], ["tennis.set_summary", { home: 6, away: 4 }], ...Array.from({ length: 23 }, (): Spec => ["tennis.point", { by: "H" }])];
const PAIRS: LineupPair = { home: team("H", "H1", "H2"), away: team("A", "A1", "A2") };

async function open(lineups = SINGLES, opened: readonly Spec[] = [["core.start"]], skin = resolvePad("tennis", en)!) {
  const pad = await mount({ sport: "tennis", skin, cfg: tennis.configSchema.parse(tennis.variants.tour), lineups, names: { home: "Mara Lindqvist", away: "Ines Carvalho" }, opened });
  return {
    ...pad,
    /** The tap of a half, which draws itself and keeps something between presses, so it is not among the rig's buttons (halves-board.test.tsx). */
    point: async (side: "home" | "away") => {
      const { fromHost } = pad;
      const half = (fromHost().spec!.board as PhoneHalvesBoard).halves.find((one) => one.side === side)!;
      fromHost().onAction({ event: half.tap! });
      await pass(400);
    },
    choose: async (attribute: string, value: string) => {
      await pad.tap(attribute, value);
      await pass(400);
    },
    line: () => one(pad.html(), "aria-live", "polite").text,
  };
}

describe("how a point was won", () => {
  /** What is on the screen: the line's words, the answers in the keys' place, the keys, and how many halves take a tap. */
  const seen = (pad: Awaited<ReturnType<typeof open>>) => {
    const html = pad.html();
    return {
      sheet: pad.sheet(),
      line: pad.line(),
      answers: [...html.matchAll(/data-answer="([^"]+)"/g)].map(([, id]) => id),
      keys: html.includes('data-role="phone-keys"'),
      halves: [...html.matchAll(/<button[^>]*data-half="[^>]*>/g)].filter(([tag]) => !tag.includes('disabled=""')).length,
    };
  };
  const HOW = { sheet: null, line: "How was the point won?", answers: ["ace", "winner", "ue"], keys: false, halves: 2 };
  const POINT = { sheet: null, line: "Point: Mara Lindqvist", answers: [], keys: true, halves: 2 };
  const detail = (pad: Awaited<ReturnType<typeof open>>) => pad.choose("data-role", "phone-add-detail");

  it("nothing opens by itself; Add detail asks where the keys are, over an open board, and the one entry goes out with the answer", async () => {
    const pad = await open();
    await pad.point("home");
    expect([seen(pad), pad.server.posts.length]).toEqual([POINT, 0]);
    await detail(pad);
    expect(seen(pad)).toEqual(HOW);
    expect([pad.has("data-role", "phone-add-detail"), pad.has("data-key", "undo")], "Undo stays, and the way out has Add detail's place").toEqual([false, true]);
    await pad.choose("data-answer", "winner");
    expect(seen(pad)).toEqual({ ...POINT, line: "Winner: Mara Lindqvist" });
    await pass(12_000);
    expect(pad.sent()).toEqual([{ type: "tennis.point", payload: { by: "H", server: "H1", scorer: "H1", meta: { kind: "winner" } } }]);
    expect(pad.server.standing()).toEqual(pad.sent());
  });

  it("a pair: the second question has the same place, and then the keys are back", async () => {
    const pad = await open(PAIRS);
    await pad.point("home");
    await detail(pad);
    await pad.choose("data-answer", "winner");
    expect(seen(pad)).toEqual({ ...HOW, line: "Who won the point?", answers: ["scorer:H1", "scorer:H2"] });
    await pad.choose("data-answer", "scorer:H2");
    expect(seen(pad)).toEqual({ ...POINT, line: "Winner: Mara Lindqvist" });
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.point", payload: { by: "H", server: "H1", scorer: "H2", meta: { kind: "winner" } } }]);
  });

  it("Don't know brings the keys back, and the point stays as it was", async () => {
    const pad = await open();
    await pad.point("home");
    await detail(pad);
    expect(seen(pad)).toEqual(HOW);
    expect(one(pad.html(), "data-role", "phone-follow-up-skip").text).toBe("Don&#x27;t know");
    await pad.choose("data-role", "phone-follow-up-skip");
    expect(seen(pad)).toEqual(POINT);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.point", payload: { by: "H", server: "H1", scorer: "H1" } }]);
  });

  it("the next point is a tap away: it closes the question, and both points count", async () => {
    const pad = await open();
    await pad.point("home");
    await detail(pad);
    expect(seen(pad)).toEqual(HOW);
    await pad.point("away");
    expect(seen(pad)).toEqual({ ...POINT, line: "Point: Ines Carvalho" });
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ by: "H", scorer: "H1" }, { by: "A", scorer: "A1" }].map((point) => ({ type: "tennis.point", payload: { ...point, server: "H1" } })));
  });

  it("the second tap of a quick double gives no answer", async () => {
    const pad = await open();
    await pad.point("home");
    await pad.tap("data-role", "phone-add-detail");
    await pad.tap("data-answer", "winner");
    expect(seen(pad)).toEqual(HOW);
    await pass(400);
    await pad.tap("data-answer", "winner");
    expect(seen(pad).answers).toEqual([]);
  });

  it("the point that wins the match: there are no keys, so the answers get a row for as long as it asks", async () => {
    const pad = await open(SINGLES, MATCH_POINT);
    await pad.point("home");
    const over = { sheet: null, line: "Match: Mara Lindqvist", answers: [], keys: false, halves: 0 };
    expect(seen(pad)).toEqual(over);
    await detail(pad);
    // The side that lost the point served it, so there is no ace.
    const asked = { ...HOW, answers: ["double_fault", "winner", "ue"], halves: 0 };
    expect(seen(pad)).toEqual(asked);
    // The hold is over, the question is not: Back has no room beside it.
    await pass(12_000);
    expect([seen(pad), pad.has("data-role", "phone-result-back")]).toEqual([asked, false]);
    await pad.choose("data-answer", "winner");
    expect(seen(pad)).toEqual({ ...over, line: "Winner: Mara Lindqvist" });
  });

  it("on the smallest phone both questions are whole beside the way out and Undo, in four languages", async () => {
    let checked = 0;
    for (const dict of [enUi, esUi, frUi, nlUi]) {
      const t = say(dict);
      const pad = await open(PAIRS, undefined, { ...resolvePad("tennis", t)!, phoneFollowUp: (type, view, payload) => tennisFollowUp(type, view as PadHostView, payload, t) });
      await pad.point("home");
      await detail(pad);
      for (const title of ["pad.tennis.dock.point.title", "pad.tennis.dock.point.scorer.title"]) {
        expect(pad.line(), title).toBe(t(title));
        expect(seenOf(pad.html(), t(title), 320, t)).toBe(t(title));
        if (++checked % 2 === 1) await pad.choose("data-answer", "winner");
      }
    }
    expect(checked).toBe(8);
  });
});

describe("a refusal while the question stands where the keys are", () => {
  it("lies over the halves, short or long: the question, its way out and its answers stay, and a double tap on its cross is no point", async () => {
    const pad = await open();
    pad.server.refusing = ({ payload }) => payload.by === "H";
    pad.server.answerMs = 1_000;
    await pad.point("home");
    await pad.point("away");
    await pad.choose("data-role", "phone-add-detail");
    const asked = () => [pad.line(), pad.has("data-role", "phone-follow-up-skip"), pad.has("data-answer", "winner"), pad.has("data-key", "undo")];
    expect(asked()).toEqual(["How was the point won?", true, true, true]);
    await pass(2_000);
    const refused = pad.fromHost().refusal!;
    expect(refused.text, "the first point").toBe("An earlier entry was not recorded (Point). That action isn't valid here.");
    for (const text of [refused.text, enUi["scorepad.refusal.invalid"]]) {
      const html = renderToStaticMarkup(<PhonePad {...pad.fromHost()} refusal={{ ...refused, text }} />);
      expect(classes(one(html, "data-role", "phone-last").tag), text).not.toContain("bg-phone-warn");
      expect([one(html, "aria-live", "polite").text, html.includes('data-role="phone-follow-up-skip"')], text).toEqual(["How was the point won?", true]);
      expect(classes(html.match(/<div data-role="phone-notice"[^>]*>/)![0]), text).toContain("bottom-full");
    }
    expect(asked()).toEqual(["How was the point won?", true, true, true]);
    await pad.tap("data-testid", "pad-rejection-dismiss");
    expect(pad.fromHost().refusal).toBeNull();
    // Under the cross is a half, which takes a point. The glass has the second tap: the rig's finger goes through it first.
    await pad.tap("data-answer", "winner");
    expect(asked()).toEqual(["How was the point won?", true, true, true]);
    await pass(400);
    await pad.choose("data-answer", "winner");
    expect(pad.line()).toBe("Winner: Ines Carvalho");
  });
});

describe("the first seconds after the match is won", () => {
  it("the line is whole on the smallest phone, because Back comes only when Add detail goes", async () => {
    const pad = await open(SINGLES, MATCH_POINT);
    await pad.point("home");
    const seen = () => [seenOf(pad.html(), pad.line(), 320, en), pad.has("data-role", "phone-add-detail"), pad.has("data-role", "phone-result-back")];
    expect(seen()).toEqual(["Match: Mara Lindqvist", true, false]);
    await pass(12_000);
    expect(pad.server.standing()).toHaveLength(1);
    expect(seen()).toEqual(["Match: Mara Lindqvist", false, true]);
  });
});

describe("an answer that comes when the point has been sent", () => {
  // It is a correction then. Until the server has taken it the pad's two lists of entries end differently, and the line has to be about the new one.
  it.each([
    ["singles", SINGLES, { scorer: "A1" }, [], "A1"],
    ["a pair", PAIRS, {}, ["A2"], "A2"],
  ] as const)("%s, with no signal: the line is about who won the point, not who served it", async (_, lineups, known, asked, scorer) => {
    const pad = await open(lineups);
    await pad.point("away");
    await pad.choose("data-role", "phone-add-detail");
    await pass(12_000);
    expect(pad.server.standing(), "the point went without its detail").toEqual([{ type: "tennis.point", payload: { by: "A", server: "H1", ...known } }]);
    pad.server.offline = true;
    await pad.choose("data-answer", "winner");
    for (const person of asked) await pad.choose("data-answer", `scorer:${person}`);
    await pass(12_000);
    // The rig knows no players' names, so it is the side's.
    expect([pad.line(), pad.server.standing().length]).toEqual(["Winner: Ines Carvalho", 1]);
    pad.server.offline = false;
    await pass(60_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.point", payload: { by: "A", server: "H1", scorer, meta: { kind: "winner" } } }]);
    expect(pad.line()).toBe("Winner: Ines Carvalho");
  });
});

describe("the keys that open a sheet of the phone's own", () => {
  it("a code violation is recorded once, by its last answer, and the line says what comes next", async () => {
    const pad = await open(PAIRS);
    expect(keyIn(pad.html(), "sanction").off).toBe(false);
    await pad.choose("data-key", "sanction");
    expect(pad.sheet()).toBe("Code violation");
    await pad.choose("data-choice-option-id", "away");
    await pad.choose("data-choice-option-id", "point_penalty");
    await pad.choose("data-candidate-id", "A2");
    expect([pad.sheet(), pad.server.posts.length], "it waits for the check").toEqual(["Code violation", 0]);
    await pad.choose("data-choice-option-id", "record");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Tap the point to Mara Lindqvist"]);
    await pass(12_000);
    expect(pad.sent()).toEqual([{ type: "tennis.sanction", payload: { by: "A", level: "point_penalty", person: "A2" } }]);
    expect(pad.server.standing()).toEqual(pad.sent());
  });

  it("an awarded game is, too", async () => {
    const pad = await open();
    await pad.choose("data-key", "gameAward");
    await pad.choose("data-choice-option-id", "home");
    await pad.choose("data-choice-option-id", "record");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.game.award", payload: { winner: "H" } }]);
    expect(pad.line()).toBe("Game awarded: Mara Lindqvist");
  });

  it("an interruption with its minutes, on the phone's sheet and not the wide pad's, which counts seconds", async () => {
    const pad = await open();
    await pad.choose("data-key", "interruption");
    await pad.choose("data-choice-option-id", "medical");
    await pad.choose("data-choice-option-id", "away");
    await pad.tap("aria-label", "Increase How long (minutes)?");
    await pad.tap("aria-label", "Increase How long (minutes)?");
    await pad.confirm();
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.interruption", payload: { kind: "medical", by: "A", person: "A1", duration: 120 } }]);
    expect(pad.line()).toBe("Medical time-out: Ines Carvalho · 2 min");
  });

  it("a set score: both sides' games at once, then the tie-break they ask for, and one entry goes out", async () => {
    const pad = await open();
    // The rig gives the pad no words for its sides; on the page they are the entrants' names.
    const up = async (label: string, times: number) => {
      for (let i = 0; i < times; i++) await pad.tap("aria-label", `Increase ${label}`);
    };
    await pad.choose("data-key", "setScore");
    expect(pad.sheet()).toBe("Set score");
    await up("Games — Home", 7);
    await up("Games — Away", 6);
    await pad.confirm();
    expect([pad.sheet(), pad.server.posts.length], "it asks for the tie-break first").toEqual(["Set score", 0]);
    await pass(400);
    await up("Tie-break points — Home", 7);
    await up("Tie-break points — Away", 5);
    await pad.confirm();
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tennis.set_summary", payload: { home: 7, away: 6, tb: { home: 7, away: 5 } } }]);
    expect([pad.sheet(), pad.line()]).toEqual([null, "Set score: 7–6(5)"]);
  });

  it("Set score closes when another scorer's point starts the set", async () => {
    const pad = await open();
    await pad.choose("data-key", "setScore");
    pad.server.theirs("tennis.point", { by: "A" });
    await pad.refresh();
    expect([pad.sheet(), pad.has("data-key", "setScore")]).toEqual([null, false]);
    await pass(12_000);
    expect(pad.server.posts).toEqual([]);
  });

  it("Award game closes when another scorer's point starts a tie-break, where no game can be awarded", async () => {
    const pad = await open(SINGLES, [["core.start"], ...[..."HAHAHAHAHAHA"].flatMap((by) => Array.from({ length: 4 }, (): Spec => ["tennis.point", { by }])).slice(0, -1)]);
    await pad.choose("data-key", "gameAward");
    expect(pad.sheet()).toBe("Award game");
    pad.server.theirs("tennis.point", { by: "A" });
    await pad.refresh();
    expect([pad.sheet(), pad.has("data-key", "gameAward"), pad.has("data-key", "sanction")]).toEqual([null, false, true]);
    await pass(12_000);
    expect(pad.server.posts).toEqual([]);
  });
});
