// Table tennis's phone pad through the REAL host, folded by the real engine on the pad and again on the server below (`_ledger.ts`): what the board says,
// what each key records, once, and what closes when another scorer was first.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { tabletennis } from "@seazn/engine/sports/setbased";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { QueueStore } from "../../../queue-store";
import { resolvePad } from "../../registry";
import { say } from "../../skins/__tests__/_football-phone";
import { serveSlot } from "../../skins/serve-pick";
import { HalvesBoard } from "../halves-board";
import type { PhoneHalvesBoard } from "../types";
import { linesOf } from "./_last-line";
import type { Payload, Spec } from "./_ledger";
import { keyIn, mount, one, pass, plain, takeDown, type Match } from "./_pad-rig";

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
const PAIRS: LineupPair = { home: team("H", "H1", "H2"), away: team("A", "A1", "A2") };
const PEOPLE = { H1: "Elin Sandberg", A1: "Marco Ruiz", H2: "Aiko Mori", A2: "Jonas Weber" };
const ALONE = { home: "Elin Sandberg", away: "Marco Ruiz" };
const PAIRED = { home: "Elin Sandberg / Aiko Mori", away: "Marco Ruiz / Jonas Weber" };

const rally = (wonBy: "H" | "A", more: Payload = {}): Spec => ["tabletennis.rally", { wonBy, ...more }];
const game = (home: number, away: number): Spec => ["tabletennis.game.summary", { home, away }];
/** So many points for one, then for the other. `first`: who served the first of them. */
const points = (home: number, away: number, first?: "H" | "A"): Spec[] =>
  [...Array.from({ length: home }, () => "H" as const), ...Array.from({ length: away }, () => "A" as const)].map((side, i) => rally(side, i === 0 && first !== undefined ? { serving: first } : {}));
const START: Spec = ["core.start"];

async function open(opened: readonly Spec[] = [START], { pair = false, cfg = {}, ...more }: Partial<Omit<Match, "cfg">> & { pair?: boolean; cfg?: object } = {}) {
  const pad = await mount({
    sport: "tabletennis", skin: resolvePad("tabletennis", en)!, cfg: tabletennis.configSchema.parse({ ...tabletennis.variants.bo5, ...cfg }),
    lineups: pair ? PAIRS : SINGLES, names: pair ? PAIRED : ALONE, personNames: PEOPLE, opened, ...more,
  });
  const board = () => pad.fromHost().spec!.board as PhoneHalvesBoard;
  const half = (side: "home" | "away") => board().halves.find((one) => one.side === side)!;
  return {
    ...pad,
    board,
    half,
    /** The half as the screen has it, without its tags. */
    drawn: (side: "home" | "away") => plain(renderToStaticMarkup(<HalvesBoard board={{ ...board(), halves: [half(side), half(side)] }} result={null} covered={false} onTap={() => {}} />).split("<button")[1]!.replace(/^[^>]*>/, "")),
    /** The tap of a half, which draws itself and keeps something between presses, so it is not among the rig's buttons (halves-board.test.tsx). */
    point: async (side: "home" | "away") => {
      pad.fromHost().onAction({ event: half(side).tap! });
      await pass(400);
    },
    choose: async (attribute: string, value: string) => {
      await pad.tap(attribute, value);
      await pass(400);
    },
    line: () => one(pad.html(), "aria-live", "polite").text,
    keys: () => [...pad.html().split('data-role="phone-keys"')[1]!.matchAll(/data-key="([^"]+)"/g)].map(([, id]) => id),
    /** The open sheet's words. */
    asks: () => plain(pad.inner()),
  };
}
const FIRST_SERVES = (side: "home" | "away") => ({ [serveSlot(1, 0, 0)]: side });

describe("who serves", () => {
  it("the answer given at Start is on the board at once, and goes out with the first point", async () => {
    const pad = await open([START], { picks: FIRST_SERVES("away") });
    expect([pad.half("home").serving, pad.half("away").serving, pad.board().left]).toEqual([null, "Serving, 1st", "Game 1 of 5"]);
    await pad.point("home");
    expect(pad.line()).toBe("Point: Elin Sandberg");
    // The engine has the serve from here: two each.
    expect(pad.half("away").serving).toBe("Serving, 2nd");
    await pad.point("home");
    expect([pad.half("home").serving, pad.half("away").serving]).toEqual(["Serving, 1st", null]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([
      { type: "tabletennis.rally", payload: { wonBy: "H", serving: "A", server: "A1", scorer: "H1" } },
      { type: "tabletennis.rally", payload: { wonBy: "H", server: "A1", scorer: "H1" } },
    ]);
  });

  it("nobody said: no half has the plate, a key asks, and the answer goes out with the next point", async () => {
    const pad = await open([START, ...points(2, 1)]);
    expect([pad.half("home").serving, pad.half("away").serving, pad.keys()]).toEqual([null, null, ["expedite", "serve", "more"]]);
    await pad.choose("data-key", "serve");
    expect([pad.sheet(), pad.people()]).toEqual(["Who is serving? / Game 1, 2–1", ["home", "away"]]);
    expect(pad.asks()).toContain("Elin Sandberg Marco Ruiz");
    await pad.choose("data-candidate-id", "home");
    expect([pad.sheet(), pad.line(), pad.half("home").serving, pad.keys()]).toEqual([null, "Next point: Elin Sandberg serving", null, ["expedite", "more"]]);
    await pad.point("away");
    expect([pad.half("home").serving, pad.half("away").serving]).not.toEqual([null, null]);
    await pass(12_000);
    expect(pad.server.standing().at(-1)).toEqual({ type: "tabletennis.rally", payload: { wonBy: "A", serving: "H", server: "H1", scorer: "A1" } });
  });

  it("a wrong answer can be changed in More until it is used", async () => {
    const pad = await open([START], { picks: FIRST_SERVES("home") });
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "serve");
    await pad.choose("data-candidate-id", "away");
    expect([pad.half("home").serving, pad.half("away").serving]).toEqual([null, "Serving, 1st"]);
  });

  it("an answer is for the score it was given at: another scorer's point leaves it behind", async () => {
    const pad = await open([START], { picks: FIRST_SERVES("home") });
    pad.server.theirs("tabletennis.rally", { wonBy: "A" });
    await pad.refresh();
    expect([pad.half("home").serving, pad.half("away").serving, pad.keys()]).toEqual([null, null, ["expedite", "serve", "more"]]);
  });

  it("a pair: under the names is who of the two serves", async () => {
    const pad = await open([START, ...points(1, 0, "H")], { pair: true });
    expect([pad.half("home").names, pad.half("home").server, pad.half("away").server]).toEqual([["Elin Sandberg", "Aiko Mori"], "Elin Sandberg serves", null]);
  });
});

describe("what the board says", () => {
  it("deuce, game point, the finished games, and that the ends changed", async () => {
    const deuce = await open([START, game(11, 7), ...points(10, 10)]);
    expect([deuce.board().tally, deuce.board().left, deuce.board().middle, deuce.board().right]).toEqual(["1:0", "Game 2 of 5", "Deuce", null]);
    expect(deuce.half("home").periods).toEqual([{ value: "11", won: false }]);
    await deuce.point("away");
    expect([deuce.half("home").call, deuce.half("away").call, deuce.board().middle]).toEqual([null, "Game point", null]);
    await deuce.point("away");
    expect([deuce.line(), deuce.board().left, deuce.board().right, deuce.half("away").big]).toEqual(["Game: Marco Ruiz", "Game 3 of 5", "Ends changed", "0"]);
  });

  it("in the last game the ends change at 5", async () => {
    const pad = await open([START, game(11, 7), game(7, 11), game(11, 7), game(7, 11), ...points(4, 3)]);
    expect(pad.board().right).toBe(null);
    await pad.point("home");
    expect([pad.board().left, pad.board().right]).toEqual(["Game 5 of 5", "Ends changed"]);
  });

  it("over: a box for each game, the games, and who won", async () => {
    const pad = await open([START, game(11, 7), game(9, 11), game(11, 4), ...points(10, 5)]);
    expect(pad.half("home").call).toBe("Match point");
    await pad.point("home");
    expect(pad.line()).toBe("Match: Elin Sandberg");
    expect(pad.half("home").final).toEqual({ boxes: [["1", "11", true], ["2", "9", false], ["3", "11", true], ["4", "11", true]].map(([label, value, won]) => ({ label, value, won })), total: { label: "Games", value: "3", won: true } });
    expect([pad.half("home").serving, pad.board().left, pad.html().includes('data-role="phone-keys"')]).toEqual(["Won", "Final", false]);
    expect(one(pad.html(), "data-role", "phone-result").text).toContain("11–7 9–11 11–4 11–5");
  });
});

describe("Expedite", () => {
  it("asks once, stays on the board for the match, and brings the key for 13 returns", async () => {
    const pad = await open([START, ...points(2, 1, "H")]);
    await pad.choose("data-key", "expedite");
    expect(pad.sheet()).toBe("Start Expedite?");
    expect(pad.asks()).toContain("It stays on for the rest of the match.");
    await pad.choose("data-choice-option-id", "start");
    expect([pad.line(), pad.half("home").timer, pad.half("away").timer, pad.keys()]).toEqual(["Expedite started", "Expedite is on", "Expedite is on", ["returns", "more"]]);
    const [server, receiver] = pad.half("home").serving !== null ? ["H", "A"] : ["A", "H"];
    const name = receiver === "H" ? "Elin Sandberg" : "Marco Ruiz";
    expect(keyIn(pad.html(), "returns").text).toBe(`13 returns ${name} 13 returns, point to ${name}`);
    await pad.key("returns");
    await pass(400);
    expect(pad.line()).toBe(`Point: ${name}, 13 returns`);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([
      { type: "tabletennis.expedite.start", payload: {} },
      { type: "tabletennis.rally", payload: { wonBy: receiver, serving: server, server: `${server}1`, scorer: `${receiver}1`, returns: 13 } },
    ]);
  });

  it("13 returns pressed twice is one point: the key is the other player's after it, so it rests for a moment, and then takes his", async () => {
    for (const pair of [false, true]) {
      for (const apart of [0, 100, 200, 300, 500]) {
        const pad = await open([START, ...points(2, 1, "H"), ["tabletennis.expedite.start", {}]], { pair });
        const receiver = () => (pad.half("home").serving !== null ? "A" : "H");
        const [first, returns] = [receiver(), () => pad.server.standing().map(({ payload }) => [payload.wonBy, payload.returns])];
        await pad.key("returns");
        await pass(apart);
        expect(pad.off("data-key", "returns"), "it rests").toBe(true);
        await pad.key("returns");
        await pass(12_000);
        expect(returns(), `${apart} ms`).toEqual([[first, 13]]);
        await pad.key("returns");
        await pass(12_000);
        expect(returns(), "his rally").toEqual([[first, 13], [first === "H" ? "A" : "H", 13]]);
        await takeDown();
      }
    }
  });

  it("a press on 13 returns that was made in its rest, and that a busy page handles after it, does nothing", async () => {
    const pad = await open([START, ...points(2, 1, "H"), ["tabletennis.expedite.start", {}]]);
    const start = performance.now();
    await pad.key("returns");
    await pass(900);
    expect(pad.off("data-key", "returns"), "rig: the rest is over").toBe(false);
    for (const [type, stamp] of [["pointerup", start + 300], ["click", performance.now()]] as const) {
      const event = Object.defineProperties(new Event(type), { timeStamp: { value: stamp }, detail: { value: 1 }, pointerId: { value: 7 } });
      Object.assign(window, { event });
      window.dispatchEvent(event);
    }
    await pad.key("returns");
    Object.assign(window, { event: undefined });
    await pass(12_000);
    expect(pad.server.standing()).toHaveLength(1);
  });

  it("13 returns is there as soon as the scorer has said who serves, and takes the answer with it", async () => {
    const pad = await open([START, ...points(2, 1), ["tabletennis.expedite.start", {}]]);
    await pad.choose("data-key", "serve");
    await pad.choose("data-candidate-id", "home");
    expect(keyIn(pad.html(), "returns").text).toBe("13 returns Marco Ruiz 13 returns, point to Marco Ruiz");
    await pad.key("returns");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.rally", payload: { wonBy: "A", serving: "H", server: "H1", scorer: "A1", returns: 13 } }]);
  });

  it("nobody knows who serves: 13 returns asks who won, and closes when another scorer has the point", async () => {
    const unknown = [START, ...points(2, 1), ["tabletennis.expedite.start", {}]] as Spec[];
    const pad = await open(unknown);
    expect([pad.keys(), keyIn(pad.html(), "returns").text]).toEqual([["returns", "serve", "more"], "13 returns 13 returns"]);
    await pad.choose("data-key", "returns");
    expect([pad.sheet(), pad.asks()]).toEqual(["13 returns", "13 returns Who won it? Elin Sandberg Marco Ruiz Cancel"]);
    await pad.choose("data-choice-option-id", "away");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Point: Marco Ruiz, 13 returns"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.rally", payload: { wonBy: "A", scorer: "A1", returns: 13 } }]);
    const late = await open(unknown);
    await late.choose("data-key", "returns");
    late.server.theirs("tabletennis.rally", { wonBy: "H" });
    await late.refresh();
    expect(late.sheet()).toBe(null);
  });

  it("both have nine: the key is gone; another scorer started it: the sheet closes", async () => {
    const late = await open([START, ...points(9, 9, "H")]);
    expect(late.keys()).toEqual(["more"]);
    const pad = await open([START, ...points(1, 0, "H")]);
    await pad.choose("data-key", "expedite");
    pad.server.theirs("tabletennis.expedite.start", {});
    await pad.refresh();
    expect(pad.sheet()).toBe(null);
  });
});

describe("cards and time-outs", () => {
  it("a yellow card in singles is two taps in More, and is on the half", async () => {
    const pad = await open([START, ...points(1, 0, "H")]);
    await pad.choose("data-key", "more");
    expect(pad.more()).toEqual({ rows: ["card-home", "card-away", "timeout-home", "timeout-away"], forms: [] });
    await pad.choose("data-more", "card-away");
    expect(pad.sheet()).toBe("Card, Marco Ruiz");
    expect(pad.asks()).toMatch(/^Card Marco Ruiz Yellow card Warning Red card Penalty point/);
    await pad.choose("data-choice-option-id", "warning");
    expect([pad.sheet(), pad.line(), pad.half("away").card, pad.half("home").card]).toEqual([null, "Yellow card: Marco Ruiz", { tone: "caution", label: "Yellow card" }, null]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.sanction", payload: { by: "A", level: "warning", person: "A1" } }]);
  });

  it("a red card in a pair asks who, and then says where to tap", async () => {
    const pad = await open([START, ...points(1, 0, "H")], { pair: true });
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "card-away");
    await pad.choose("data-choice-option-id", "penalty");
    expect(pad.asks()).toMatch(/^Red card Back Marco Ruiz \/ Jonas Weber\. Who\? Marco Ruiz Jonas Weber/);
    await pad.choose("data-candidate-id", "A2");
    expect([pad.line(), pad.half("away").card]).toEqual(["Red card: Jonas Weber. Tap the point to Elin Sandberg / Aiko Mori", { tone: "dismissal", label: "Red card", over: "caution" }]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.sanction", payload: { by: "A", level: "penalty", person: "A2" } }]);
  });

  it("a time-out is one row, and the half says it is used", async () => {
    const pad = await open([START, ...points(1, 0, "H")]);
    expect(pad.half("home").foot).toEqual([]);
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "timeout-home");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Time-out: Elin Sandberg"]);
    expect(pad.drawn("home")).toContain("Time-out used");
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.timeout", payload: { by: "H" } }]);
  });

  it("another scorer records the same card or time-out first: the sheet closes, and the row in the open list is off", async () => {
    const pad = await open([START, ...points(1, 0, "H")]);
    await pad.choose("data-key", "more");
    await pad.choose("data-more", "card-away");
    pad.server.theirs("tabletennis.sanction", { by: "A", level: "warning", person: "A1" });
    await pad.refresh();
    expect(pad.sheet()).toBe(null);
    await pass(400);
    await pad.choose("data-key", "more");
    pad.server.theirs("tabletennis.timeout", { by: "H" });
    await pad.refresh();
    expect(["card-away", "timeout-home", "timeout-away"].map((id) => pad.off("data-more", id))).toEqual([false, true, false]);
  });
});

describe("Set score", () => {
  it("is there before a game's first point, takes both sides' points, and closes when another scorer starts the game", async () => {
    const pad = await open([START, game(11, 7)]);
    expect(pad.keys()).toEqual(["setScore", "expedite", "serve", "more"]);
    await pad.choose("data-key", "setScore");
    expect([pad.sheet(), pad.asks().startsWith("Game 2 ")]).toEqual(["Set score", true]);
    await pad.type("aria-label", "Points — Home", "11");
    await pad.type("aria-label", "Points — Away", "8");
    await pad.confirm();
    expect([pad.sheet(), pad.line(), pad.board().tally]).toEqual([null, "Set score: 11–8", "2:0"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.game.summary", payload: { home: 11, away: 8 } }]);
    await pad.choose("data-key", "setScore");
    pad.server.theirs("tabletennis.rally", { wonBy: "A" });
    await pad.refresh();
    expect([pad.sheet(), pad.keys()]).toEqual([null, ["expedite", "serve", "more"]]);
  });
});

describe("who won it, in a pair", () => {
  it("nothing opens by itself; Add detail asks, and the one entry goes out with the answer", async () => {
    const pad = await open([START, ...points(1, 0, "H")], { pair: true });
    await pad.point("away");
    expect([pad.sheet(), pad.line(), pad.server.posts.length]).toEqual([null, "Point: Marco Ruiz / Jonas Weber", 0]);
    await pad.choose("data-role", "phone-add-detail");
    expect(pad.sheet()).toBe("Which player won it?");
    expect(one(pad.html(), "data-role", "phone-follow-up-skip").text).toBe("Don&#x27;t know");
    await pad.choose("data-answer", "A2");
    expect([pad.sheet(), pad.line()]).toEqual([null, "Point: Jonas Weber"]);
    await pass(12_000);
    expect(pad.server.standing()).toEqual([{ type: "tabletennis.rally", payload: { wonBy: "A", server: "H1", scorer: "A2" } }]);
  });

  it("in singles there is nothing to add", async () => {
    const pad = await open([START, ...points(1, 0, "H")]);
    await pad.point("home");
    expect(pad.has("data-role", "phone-add-detail")).toBe(false);
  });
});

it("the line of every entry has room for all its words on the smallest phone, in four languages", async () => {
  let checked = 0;
  for (const dict of [enUi, esUi, frUi, nlUi]) {
    const t = say(dict);
    const entries: Spec[] = [rally("H"), rally("A", { returns: 13 }), ["tabletennis.timeout", { by: "A" }], ["tabletennis.sanction", { by: "A", level: "warning", person: "A1" }], ["tabletennis.sanction", { by: "A", level: "penalty", person: "A1" }], ["tabletennis.expedite.start", {}]];
    for (const entry of entries) {
      const pad = await open([START, ...points(1, 0, "H"), entry], { skin: resolvePad("tabletennis", t)! });
      const last = pad.fromHost().spec!.last!;
      expect(last, entry[0]).toBeDefined();
      expect(linesOf(pad.html(), last, 320, t), last).toBeLessThanOrEqual(2);
      checked += 1;
      await takeDown();
    }
  }
  expect(checked).toBe(24);
});
