// The board of a shoot-out. First what it draws from plain data, in words no sport uses. Then football's shoot-out through the REAL host, folded by the
// real engine on the pad and again on the server below: what a scorer's taps record, and what a tap that comes too soon does not. What football's own
// board says at each kick is in ../../skins/__tests__/football-phone-shootout.test.ts.
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { lineupsFor } from "../../__tests__/_football-fold";
import { resolvePad } from "../../registry";
import { KNOCKOUT, numbered, say } from "../../skins/__tests__/_football-phone";
import { fitClockBoard, fitKicksBoard, kicksRowMin } from "../fit-clock-board";
import { KICK_REST_MS, KicksBoard } from "../kicks-board";
import { PhonePad } from "../phone-pad";
import type { PhoneBoardKey, PhoneClockBoard, PhoneKickMark, PhoneKickRow, PhoneKicksBoard } from "../types";
import type { Payload, Spec } from "./_ledger";
import { lineOf, seenOf } from "./_last-line";
import { all, classes, keyIn, mount as mountPad, one, pass, plain, takeDown, undo, type Match } from "./_pad-rig";

const screen = vi.hoisted(() => ({ height: 664 }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => "phone" }));
vi.mock("../fit-board", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fit-board")>()),
  useUsableHeight: () => ({ height: screen.height, beyond: 0, probe: { current: null }, above: { current: null }, result: { current: null }, last: { current: null } }),
}));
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
  screen.height = 664;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ------------------------------------------------------------------------------------------------------------------------------- the board, alone

const key = (id: string, over: Partial<PhoneBoardKey> = {}): PhoneBoardKey => ({ id, label: `L-${id}`, says: `S-${id}`, press: { event: { type: "x", payload: {} } }, ...over });
const kickRow = (side: "home" | "away", marks: readonly PhoneKickMark[], over: Partial<PhoneKickRow> = {}): PhoneKickRow => ({ side, name: `N-${side}`, marks, score: side === "home" ? "7" : "11", says: `S-${side}`, ...over });
const boardOf = (over: Partial<PhoneKicksBoard> = {}): PhoneKicksBoard => ({
  kind: "kicks", title: "Tie-shots", count: "Third", rows: [kickRow("home", ["scored", "next", "open"]), kickRow("away", ["missed", "scored", "open"])],
  ask: "Whose turn", taker: key("taker", { note: "maybe" }), keys: [key("in"), key("out")], rest: true, taken: 3, ...over,
});
type Drawn = Partial<Parameters<typeof KicksBoard>[0]> & { height?: number };
const draw = (board: PhoneKicksBoard, { height = 664, ...over }: Drawn = {}) =>
  renderToStaticMarkup(<KicksBoard board={board} fit={fitKicksBoard(height)} frame={fitClockBoard(height)} result={null} notice={null} covered={false} off={({ press }) => press === null} onPress={() => {}} {...over} />);
const px = (html: string, id: string) => Number(one(html, "data-key", id).tag.match(/height:(\d+)px/)![1]);

describe("what the board draws", () => {
  it("from the top: what is played for and which one it is, the two rows, whose turn, who takes it, and the two keys", () => {
    const html = draw(boardOf());
    const order = ["Tie-shots", "Third", "N-home", "N-away", "Whose turn", "L-taker", "L-in", "L-out"].map((text) => html.indexOf(`>${text}<`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(all(html, "data-role", "phone-kick-score").map(({ text }) => text)).toEqual(["7", "11"]);
    for (const says of ["S-home", "S-away", "S-taker", "S-in", "S-out"]) expect(html).toContain(`<span class="sr-only">${says}</span>`);
    expect(html, "a group is called by the question over its keys").toMatch(/role="group" aria-labelledby="([^"]+)"[\s\S]*<p id="\1"[^>]*>Whose turn</);
  });

  it("every mark is drawn, in its order; the team with the next one has the lit edge, and after the line the count is lit too", () => {
    const marks: PhoneKickMark[] = ["scored", "missed", "gap", "next", "open"];
    const rowsOf = (html: string) => [...html.matchAll(/data-role="phone-kick-row" data-side="(\w+)" class="([^"]*)"[\s\S]*?(?=data-role="phone-kick-row"|id="phone-kicks-ask"|$)/g)].map((m) => ({ side: m[1]!, lit: m[2]!.split(" ").includes("border-phone-led"), marks: [...m[0].matchAll(/data-mark="(\w+)"/g)].map((one) => one[1]) }));
    const sudden = draw(boardOf({ rows: [kickRow("home", ["scored"]), kickRow("away", marks)] }));
    expect(rowsOf(sudden)).toEqual([{ side: "home", lit: false, marks: ["scored"] }, { side: "away", lit: true, marks }]);
    expect(classes(one(sudden, "data-role", "phone-kicks-count").tag)).toContain("text-phone-led");
    expect(rowsOf(draw(boardOf())).map(({ lit }) => lit)).toEqual([true, false]);
    expect(classes(one(draw(boardOf()), "data-role", "phone-kicks-count").tag)).not.toContain("text-phone-led");
  });

  it("in is the filled key and out is not; the two teams, before anybody knows who begins, are two alike, with nobody asked for", () => {
    const filled = (html: string, id: string) => classes(one(html, "data-key", id).tag).includes("bg-phone-led");
    const kicks = draw(boardOf());
    expect([filled(kicks, "in"), filled(kicks, "out")]).toEqual([true, false]);
    const teams = draw(boardOf({ taker: null, rest: false }));
    expect([filled(teams, "in"), filled(teams, "out"), teams.includes("data-key=\"taker\"")]).toEqual([false, false, false]);
    expect(classes(one(teams, "data-key", "in").tag)).toEqual(classes(one(teams, "data-key", "out").tag));
  });

  it("where whose turn it is needs saying why, that stands in the same place and names the keys", () => {
    const html = draw(boardOf({ note: "They begin now" }));
    expect(one(html, "id", "phone-kicks-ask").text).toBe("They begin now");
    expect(html).not.toContain("Whose turn");
    const without = draw(boardOf());
    expect(html.replace("They begin now", "Whose turn"), "and nothing else moves").toBe(without);
  });

  it("the number of who was picked stands before his name, with what a tap does at the other end", () => {
    expect(keyIn(draw(boardOf({ taker: key("taker", { label: "Novak", lead: "8", note: "other" }) })), "taker").text).toBe("8 Novak other S-taker");
  });

  it("a key that cannot be pressed is off; under a sheet they all are; once it is over there are none, and nothing to ask", () => {
    const ids = ["taker", "in", "out"];
    expect(ids.map((id) => keyIn(draw(boardOf({ taker: key("taker", { press: null }) })), id).off)).toEqual([true, false, false]);
    expect(ids.map((id) => keyIn(draw(boardOf(), { covered: true }), id).off)).toEqual([true, true, true]);
    const over = draw(boardOf({ count: null, ask: "", taker: null, keys: null, rest: false }), { result: <p>Who won</p> });
    expect(over).not.toMatch(/<button|phone-kicks-ask|phone-kick-rest|phone-kicks-count/);
    expect([over.indexOf("Tie-shots") < over.indexOf("Who won"), over.indexOf("Who won") < over.indexOf("N-home")]).toEqual([true, true]);
  });

  it("the two keys are as high as the screen allows and never under 44 px, and what is under them is there in every state, so they stay where they are", () => {
    let checked = 0;
    for (const height of [440, 520, 521, 568, 600, 601, 664, 739, 740, 844]) {
      for (const board of [boardOf(), boardOf({ taker: null, rest: false }), boardOf({ taker: null })]) {
        const html = draw(board, { height });
        expect([px(html, "in"), px(html, "out")]).toEqual([fitKicksBoard(height).keys, fitKicksBoard(height).keys]);
        expect(px(html, "in")).toBeGreaterThanOrEqual(44);
        expect(html.slice(html.indexOf('data-key="out"')).replace(/^[\s\S]*?<\/button>/, ""), "the place of the rest").toMatch(/^<\/div><span [^>]*data-role="phone-kick-rest"[^>]*style="height:4px"[^>]*><\/span><\/div>/);
        checked++;
      }
      const min = kicksRowMin(fitKicksBoard(height));
      expect(draw(boardOf(), { height }).match(new RegExp(`min-height:${min}px`, "g")), "a screen too short scrolls, and cuts no row off").toHaveLength(2);
    }
    expect(checked).toBe(30);
  });

  it("the line over the rows holds what is played for and which one it is, whole, on the narrowest phone in four languages", () => {
    const type = openFace(join(process.cwd(), "assets/fonts/Geist-Regular.ttf"), "Geist");
    const size = Number(one(draw(boardOf()), "data-role", "phone-kicks-title").tag.match(/\[@media\(max-width:359px\)\]:text-\[(\d+)px\]/)![1]);
    let checked = 0;
    for (const dict of [enUi, esUi, frUi, nlUi]) {
      const t = say(dict);
      const title = `${t("pad.football.panel.shootout")} · ${t("pad.phone.shootout.score", { home: 1, away: 1 })}`;
      for (const count of [t("pad.phone.shootout.suddenDeath"), t("pad.football.phone.kickOf", { n: 5, m: 5 })]) {
        // 320 px, less 8 at each side and 8 between the two.
        expect(textWidth(type, title, size) + textWidth(type, count, size), `${title} ${count}`).toBeLessThanOrEqual(320 - 2 * 8 - 8);
        // From 360 px on it is in 14, with 12 at each side.
        expect(textWidth(type, title, 14) + textWidth(type, count, 14), `${title} ${count}, 360`).toBeLessThanOrEqual(360 - 2 * 12 - 8);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------- football, for real

const NAMES = { home: "Westbrook FC", away: "Harbour Town" };
const LEVEL: readonly Spec[] = [["core.start"], ...["HT", "FT", "ET_HT", "ET_FT"].map((phase): Spec => ["football.period", { phase }])];
const kick = (by: string, scored: boolean, person?: string): Payload => ({ by, scored, ...(person === undefined ? {} : { person }) });
const kicked = (...some: Payload[]): Spec[] => some.map((payload) => ["football.shootout.kick", payload]);
/** One more by the away team that does not go in, and the home team has won 3–0. */
const DECIDING = [...LEVEL, ...kicked(kick("H", true), kick("A", false), kick("H", true), kick("A", false), kick("H", true))];
const WON = "Westbrook FC won 3–0 on penalties";

const bar = (pad: { kicks: () => ReactElement[] }): ReactElement | undefined => {
  const place = pad.kicks().find((e) => propsOf(e)["data-role"] === "phone-kick-rest");
  return place === undefined || propsOf(place).children === false ? undefined : (propsOf(place).children as ReactElement);
};
async function mount(over: Partial<Match> = {}) {
  const pad = await mountPad({ skin: resolvePad("football", en)!, cfg: KNOCKOUT, lineups: numbered(lineupsFor(KNOCKOUT)), names: NAMES, opened: LEVEL, ...over });
  const says = (html: string, id: string) => plain(html.match(new RegExp(`data-key="${id}"[\\s\\S]*?</button>`))![0].replace(/^[^>]*>/, "").replace(/<span class="sr-only">[^<]*<\/span>/g, ""));
  return {
    ...pad,
    ask: () => one(pad.html(), "id", "phone-kicks-ask").text,
    taker: () => says(pad.html(), "taker"),
    result: () => (pad.html().includes('data-role="phone-result"') ? one(pad.html(), "data-role", "phone-result").text : null),
    /** The kicks that count on the server, as they came in. */
    kicks: () => pad.server.standing().map(({ payload }) => payload),
    /** What the open question has at this name. */
    option: (person: string) => plain(renderToStaticMarkup(pad.option(person)!)),
    /** The bar that says how long the keys rest. */
    bar: () => bar(pad) !== undefined,
    /** Another one is another bar, which starts full again. */
    whichBar: () => bar(pad)?.key,
    /** Who kicks first, with the glass over the new keys gone. */
    async first(side: "home" | "away") {
      await pad.key(`first-${side}`);
      await pass(400);
    },
    async pick(person: string) {
      await pad.key("taker");
      await pass(400);
      await pad.tap("data-candidate-id", person);
      await pass(400);
    },
  };
}

/** Who the open question about a kick offers, from the top. */
const offered = (pad: { html: () => string }) => [...pad.html().matchAll(/data-answer="([^"]+)"/g)].map(([, id]) => id);

describe("who kicks first", () => {
  it("is asked once and records nothing; Other team first asks again, until the first kick", async () => {
    const pad = await mount();
    expect([pad.ask(), pad.has("data-key", "taker"), pad.has("data-key", "other-first"), pad.fromHost().above]).toEqual(["Who kicks first?", false, false, null]);
    await pad.first("away");
    expect([pad.ask(), pad.taker()]).toEqual(["Next kicker: Harbour Town", "Who is taking it? Optional"]);
    await pad.key("other-first");
    await pass(400);
    expect(pad.ask()).toBe("Who kicks first?");
    await pad.first("home");
    expect([pad.ask(), pad.has("data-key", "other-first")]).toEqual(["Next kicker: Westbrook FC", true]);
    await pass(HOLD_MS * 2);
    expect(pad.server.posts, "a pick is no entry").toEqual([]);
    await pad.key("missed");
    expect([pad.ask(), pad.has("data-key", "other-first"), pad.has("data-key", "more")]).toEqual(["Next kicker: Harbour Town", false, true]);
  });

  it("a double tap on a team's name, or on Other team first, is one tap: the second does not record a kick or open More", async () => {
    const pad = await mount();
    for (const [first, second] of [["first-home", "scored"], ["other-first", "more"], ["first-away", "missed"]] as const) {
      await pad.key(first);
      await pass(80);
      if (pad.has("data-key", second)) await pad.key(second);
      expect([pad.sheet(), pad.server.posts.length, pad.fromHost().held], `${first}, twice`).toEqual([null, 0, null]);
      await pass(400);
    }
    await pad.key("missed");
    expect(pad.fromHost().held, "rig: the key works once the glass is gone").not.toBeNull();
  });
});

describe("a kick", () => {
  it("with its taker it is sent at once, and nothing is left to add; the next one starts without a taker", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.key("taker");
    expect(pad.sheet()).toBe("Who is taking it? / Westbrook FC");
    await pass(400);
    expect(pad.people()).toHaveLength(11);
    await pad.tap("data-candidate-id", "H-p8");
    await pass(400);
    expect([pad.sheet(), pad.taker().startsWith("8 "), pad.taker().endsWith("Change"), pad.server.posts.length]).toEqual([null, true, true, 0]);
    await pad.key("scored");
    await pass(50);
    expect(pad.kicks()).toEqual([kick("H", true, "H-p8")]);
    expect([pad.has("data-role", "phone-add-detail"), pad.sheet(), pad.ask(), pad.taker()]).toEqual([false, null, "Next kicker: Harbour Town", "Who is taking it? Optional"]);
  });

  it("a wrong pick can be taken off again: a tap on the marked name, and the kick is nobody's and can still take him", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.pick("H-p8");
    await pad.key("taker");
    await pass(400);
    expect(pad.option("H-p8"), "it says what a tap does").toMatch(/Clear$/);
    expect(pad.option("H-p7")).not.toContain("Clear");
    await pad.tap("data-candidate-id", "H-p8");
    await pass(400);
    expect([pad.sheet(), pad.taker()]).toEqual([null, "Who is taking it? Optional"]);
    await pad.key("scored");
    await pass(50);
    expect([pad.server.posts.length, pad.has("data-role", "phone-add-detail")]).toEqual([0, true]);
    await pass(HOLD_MS);
    expect(pad.kicks()).toEqual([kick("H", true)]);
  });

  it("without one it waits a moment for him, under Add detail; no question opens by itself", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.key("scored");
    await pass(HOLD_MS / 2);
    expect([pad.server.posts.length, pad.sheet(), pad.has("data-role", "phone-add-detail")]).toEqual([0, null, true]);
    await pad.tap("data-role", "phone-add-detail");
    await pass(400);
    expect([pad.sheet(), offered(pad)]).toEqual(["Who took it?", Array.from({ length: 11 }, (_, i) => `H-p${i + 1}`)]);
    await pad.tap("data-answer", "H-p8");
    await pass(50);
    expect([pad.sheet(), pad.kicks()], "nothing left to ask").toEqual([null, [kick("H", true, "H-p8")]]);
  });

  describe("Add detail has no time limit", () => {
    /** One kick for each team, and who took the second is asked. */
    const asked = async () => {
      const pad = await mount();
      await pad.first("home");
      await pad.pick("H-p3");
      await pad.key("scored");
      await pass(4_000); // the keys rest between two kicks
      await pad.key("missed");
      await pass(400);
      await pad.tap("data-role", "phone-add-detail");
      await pass(HOLD_MS * 6);
      expect([pad.kicks(), pad.sheet()], "it counts, and is still asked about").toEqual([[kick("H", true, "H-p3"), kick("A", false)], "Who took it?"]);
      return pad;
    };
    const NAMED = [kick("H", true, "H-p3"), kick("A", false, "A-p7")];

    it("a name given a minute later is on the kick", async () => {
      const pad = await asked();
      await pad.tap("data-answer", "A-p7");
      await pass(HOLD_MS * 2);
      expect([pad.kicks(), pad.sheet(), pad.fromHost().refusal]).toEqual([NAMED, null, null]);
    });

    it("the pad left with the list open: the kick counts, and the list is there on the way back", async () => {
      const pad = await asked();
      await pad.away(30_000);
      expect([pad.kicks(), pad.sheet()]).toEqual([[kick("H", true, "H-p3"), kick("A", false)], "Who took it?"]);
      await pad.tap("data-answer", "A-p7");
      await pass(HOLD_MS * 2);
      expect(pad.kicks()).toEqual(NAMED);
    });

    it("another scorer records the next kick: the list closes, and both kicks count", async () => {
      const pad = await asked();
      pad.server.theirs("football.shootout.kick", kick("H", true));
      await pad.refresh();
      expect([pad.kicks(), pad.sheet(), pad.fromHost().refusal]).toEqual([[kick("H", true, "H-p3"), kick("A", false), kick("H", true)], null, null]);
    });
  });

  it("the key that asks who takes it is off while nobody can be picked, and the kick is not", async () => {
    const pad = await mount();
    await pad.first("home");
    const html = renderToStaticMarkup(<PhonePad {...pad.fromHost()} context={null} />);
    expect(["taker", "scored", "missed"].map((id) => keyIn(html, id).off)).toEqual([true, false, false]);
  });

  it("the question about the taker is still there after leaving the pad, until he is picked; to change him is none", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.key("taker");
    await pass(400);
    const asked = pad.sheet();
    await pad.away(5_000);
    expect([asked, pad.sheet()]).toEqual(["Who is taking it? / Westbrook FC", asked]);
    await pad.tap("data-candidate-id", "H-p8");
    await pass(400);
    await pad.key("taker");
    await pass(400);
    expect(pad.sheet(), "rig: open again").toBe(asked);
    await pad.away(5_000);
    expect([pad.sheet(), pad.taker().startsWith("8 ")]).toEqual([null, true]);
  });

  it("the question about the taker closes when another scorer records that kick, and nobody is picked for the next one", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.key("taker");
    await pass(400);
    pad.server.theirs("football.shootout.kick", kick("H", true));
    await pad.refresh();
    expect([pad.sheet(), pad.ask(), pad.taker()]).toEqual([null, "Next kicker: Harbour Town", "Who is taking it? Optional"]);
  });

  it.each([["with a signal", false], ["with none until all three are in", true]])("three without a taker, 0.8 s apart, %s: three entries, in their order, each of its own team", async (_name, offline) => {
    const pad = await mount();
    await pad.first("home");
    pad.server.offline = offline;
    for (const id of ["scored", "missed", "scored"]) {
      await pad.key(id);
      await pass(800);
    }
    expect(pad.ask()).toBe("Next kicker: Harbour Town");
    if (offline) expect(pad.server.posts, "rig: nothing reached the server").toEqual([]);
    pad.server.offline = false;
    window.dispatchEvent(new Event("focus"));
    await pass(HOLD_MS * 4);
    expect(pad.kicks()).toEqual([kick("H", true), kick("A", false), kick("H", true)]);
  });
});

// A kick without a taker waits ten seconds for him. The next one, with its taker, has nothing to wait for.
describe("a kick with its taker, while the one before it still waits for his", () => {
  const CASES = [
    ["the first two of the shoot-out", LEVEL, "away", "scored", "missed", "H-p3", [kick("A", true)], "Next kicker: Westbrook FC"],
    ["after one each", [...LEVEL, ...kicked(kick("H", true), kick("A", true))], null, "missed", "scored", "A-p3", [kick("H", false)], "Next kicker: Harbour Town"],
  ] as const;
  it.each(CASES)("%s: both go out at once, in their order, and Undo takes back the later one", async (_name, opened, first, one_, two, taker, left, next) => {
    const pad = await mount({ opened });
    if (first !== null) await pad.first(first);
    await pad.key(one_);
    await pass(800);
    expect([pad.server.posts.length, pad.has("data-role", "phone-add-detail")], "rig: it waits").toEqual([0, true]);
    await pad.pick(taker);
    await pad.key(two);
    await pass(50);
    expect(pad.kicks()).toEqual([...left, kick(taker[0]!, two === "scored", taker)]);
    expect(pad.has("data-role", "phone-add-detail"), "it stood beside the later kick, and was about the one before").toBe(false);
    await pass(300);
    await pad.key("undo");
    await pass(HOLD_MS * 2);
    expect([pad.kicks(), pad.ask(), pad.taker().startsWith("3 "), pad.fromHost().refusal]).toEqual([left, next, true, null]);
  });

  it.each(CASES)("%s, with no signal until after the Undo: the same", async (_name, opened, first, one_, two, taker, left, next) => {
    const pad = await mount({ opened });
    if (first !== null) await pad.first(first);
    pad.server.offline = true;
    await pad.key(one_);
    await pass(800);
    await pad.pick(taker);
    await pad.key(two);
    await pass(400);
    await pad.key("undo");
    await pass(400);
    expect([pad.ask(), pad.server.posts], "rig: nothing reached the server").toEqual([next, []]);
    pad.server.offline = false;
    window.dispatchEvent(new Event("focus"));
    await pass(HOLD_MS * 4);
    expect([pad.kicks(), pad.ask(), pad.fromHost().refusal]).toEqual([left, next, null]);
  });
});

/** The page is handling a finger's press that was made then. */
const fingerOn = (pad: Awaited<ReturnType<typeof mount>>) => async (madeAt: number, id: string) => {
  for (const [type, stamp] of [["pointerup", madeAt], ["click", performance.now()]] as const) {
    const event = Object.defineProperties(new Event(type), { timeStamp: { value: stamp }, detail: { value: 1 }, pointerId: { value: 7 } });
    Object.assign(window, { event });
    window.dispatchEvent(event);
  }
  await pad.key(id);
  Object.assign(window, { event: undefined });
};

describe("the rest after a kick", () => {
  const off = (pad: Awaited<ReturnType<typeof mount>>) => ["taker", "scored", "missed", "undo", "more"].map((id) => pad.off("data-key", id));

  it("the keys and the taker are off for 700 ms from the press, with Undo and More on: a press after 699 ms does nothing, one after 700 counts", async () => {
    expect(KICK_REST_MS).toBe(700);
    const pad = await mount();
    await pad.first("home");
    expect([off(pad), pad.bar()]).toEqual([[false, false, false, true, false], false]);
    await pad.key("scored");
    expect([off(pad), pad.bar()]).toEqual([[true, true, true, false, false], true]);
    await pass(699);
    await pad.key("scored");
    expect([pad.ask(), pad.bar()]).toEqual(["Next kicker: Harbour Town", true]);
    await pass(1);
    expect([off(pad), pad.bar()]).toEqual([[false, false, false, false, false], false]);
    await pad.key("scored");
    await pass(HOLD_MS * 2);
    expect(pad.kicks()).toEqual([kick("H", true), kick("A", true)]);
  });

  it("each kick has its own rest, counted from its own press", async () => {
    const pad = await mount();
    await pad.first("home");
    for (const wait of [700, 701, 1_400]) {
      await pad.key("scored");
      await pass(699);
      expect(off(pad).slice(0, 3), `${wait}`).toEqual([true, true, true]);
      await pass(wait - 699);
      expect(off(pad).slice(0, 3), `${wait}`).toEqual([false, false, false]);
    }
  });

  it("another scorer's kick turns the keys over too, so they rest from when it is here: a tap at 0 and at 699 ms does nothing, one at 700 counts", async () => {
    const pad = await mount({ opened: [...LEVEL, ...kicked(kick("H", true), kick("A", true))] });
    expect(pad.ask()).toBe("Next kicker: Westbrook FC");
    pad.server.theirs("football.shootout.kick", kick("H", true, "H-p4"));
    await pad.refresh();
    expect([pad.ask(), off(pad), pad.bar()]).toEqual(["Next kicker: Harbour Town", [true, true, true, true, false], true]);
    await pad.key("scored");
    await pass(699);
    await pad.key("scored");
    expect([pad.ask(), pad.server.posts.length]).toEqual(["Next kicker: Harbour Town", 0]);
    await pass(1);
    expect([off(pad), pad.bar()]).toEqual([[false, false, false, true, false], false]);
    await pad.key("missed");
    await pass(HOLD_MS * 2);
    expect(pad.kicks()).toEqual([kick("H", true, "H-p4"), kick("A", false)]);
  });

  it("theirs in the middle of mine starts it again, and so does theirs in place of the one I took back; an Undo starts none, here or there", async () => {
    const pad = await mount({ opened: [...LEVEL, ...kicked(kick("H", true), kick("A", true))] });
    await pad.pick("H-p4");
    await pad.key("scored");
    await pass(400);
    pad.server.theirs("football.shootout.kick", kick("A", true));
    await pad.refresh();
    await pass(699);
    expect(off(pad).slice(1, 3), "theirs came 400 ms after mine").toEqual([true, true]);
    await pass(1);
    expect(off(pad).slice(1, 3)).toEqual([false, false]);

    const { id } = pad.server.rows.at(-1)!;
    pad.server.takeBack(id);
    await pad.refresh();
    expect([pad.ask(), off(pad).slice(1, 3), pad.bar()], "theirs taken back").toEqual(["Next kicker: Harbour Town", [false, false], false]);

    await pad.pick("A-p4");
    await pad.key("scored");
    const mine = pad.whichBar();
    await pass(300);
    await pad.key("undo");
    await pass(100);
    expect([mine === undefined, pad.whichBar() === mine], "rig").toEqual([false, true]);
    pad.server.theirs("football.shootout.kick", kick("A", false));
    await pad.refresh();
    expect(pad.whichBar()).not.toBe(mine);
    await pass(699);
    expect([pad.ask(), off(pad).slice(1, 3)], "in the rest of the one I took back").toEqual(["Next kicker: Westbrook FC", [true, true]]);
    await pass(1);
    expect(off(pad).slice(1, 3)).toEqual([false, false]);
  });

  it("their first kick says who began, and theirs is a kick like any other: the keys rest. Their last one ends it, and nothing is left to rest", async () => {
    const pad = await mount();
    pad.server.theirs("football.shootout.kick", kick("A", true));
    await pad.refresh();
    await pass(400);
    expect([pad.ask(), off(pad).slice(1, 3)]).toEqual(["Next kicker: Westbrook FC", [true, true]]);
    await pass(300);
    expect(off(pad).slice(1, 3)).toEqual([false, false]);

    const last = await mount({ opened: DECIDING });
    const { id } = last.server.theirs("football.shootout.kick", kick("A", false));
    await last.refresh();
    expect([last.result(), last.has("data-key", "scored")]).toEqual([WON, false]);
    last.server.takeBack(id);
    await last.refresh();
    expect([last.off("data-key", "scored"), last.bar()]).toEqual([false, false]);
  });

  it("the server's answer to my own kick is no other kick, however late it comes", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.pick("H-p4");
    pad.server.answerMs = 2_000;
    await pad.key("scored");
    await pass(700);
    let checked = 0;
    for (let waited = 700; waited < 4_000; waited += 100) {
      expect([off(pad).slice(1, 3), pad.bar()], `${waited} ms`).toEqual([[false, false], false]);
      await pass(100);
      checked++;
    }
    expect([checked, pad.kicks()]).toEqual([33, [kick("H", true, "H-p4")]]);
  });

  it("Undo works in it: the same team is next, still first, with its taker", async () => {
    const pad = await mount();
    await pad.first("away");
    await pad.pick("A-p9");
    await pad.key("scored");
    await pass(300);
    expect(pad.ask()).toBe("Next kicker: Westbrook FC");
    await pad.key("undo");
    await pass(400);
    expect([pad.ask(), pad.taker().startsWith("9 "), pad.has("data-key", "other-first"), pad.kicks()]).toEqual(["Next kicker: Harbour Town", true, true, []]);
    await pad.key("missed");
    await pass(50);
    expect(pad.kicks()).toEqual([kick("A", false, "A-p9")]);
  });

  // A phone that is busy hands the page a finger late: after the rest, when the keys are on again and are the other team's.
  it("a press made in it and handled after it does nothing; the next one counts", async () => {
    const pad = await mount();
    await pad.first("home");
    const finger = fingerOn(pad);
    const start = performance.now();
    await finger(start, "scored");
    await pass(900);
    expect(pad.off("data-key", "scored"), "rig: the rest is over").toBe(false);
    await finger(start + 300, "scored");
    expect(pad.ask()).toBe("Next kicker: Harbour Town");
    await finger(performance.now(), "missed");
    await pass(HOLD_MS * 2);
    expect(pad.kicks()).toEqual([kick("H", true), kick("A", false)]);
  });

  it("nor does one made just before or after another scorer's kick came, and handled when the keys are on again", async () => {
    const pad = await mount({ opened: [...LEVEL, ...kicked(kick("H", true), kick("A", true))] });
    const finger = fingerOn(pad);
    const came = performance.now();
    pad.server.theirs("football.shootout.kick", kick("H", true));
    await pad.refresh();
    await pass(900);
    for (const madeAt of [came - 100, came + 300]) {
      expect(pad.off("data-key", "scored"), "rig: the rest is over").toBe(false);
      await finger(madeAt, "scored");
      expect([pad.ask(), pad.server.posts.length, pad.fromHost().held]).toEqual(["Next kicker: Harbour Town", 0, null]);
    }
    await finger(performance.now(), "scored");
    expect(pad.ask()).toBe("Next kicker: Westbrook FC");
  });
});

describe("a key of the bottom row in the rest", () => {
  const football = resolvePad("football", en)!;
  const card = (by: string) => ({ event: { type: "football.card", payload: { by, color: "yellow" } } });
  /** Football's own board, with a row of its own under it: an empty place, a key that rests with the two, and one that does not. */
  const skin: Match["skin"] = {
    ...football,
    dock: () => null,
    phoneBoard: (view, t) => {
      const spec = football.phoneBoard!(view, t)!;
      return { ...spec, rows: [{ height: "action", keys: [{ gap: "left" }, { board: key("rests", { rests: true, press: card("H") }) }, { board: key("works", { press: card("A") }) }] }, { height: "action", keys: [{ control: "undo" }, { control: "more" }] }] };
    },
  };
  const cards = (pad: Awaited<ReturnType<typeof mount>>) => pad.server.standing().filter((e) => e.type === "football.card").map((e) => e.payload.by);
  const off = (pad: Awaited<ReturnType<typeof mount>>) => ["scored", "rests", "works"].map((id) => pad.off("data-key", id));

  it("is off with the two keys for as long as they are, after my kick and after another scorer's; the one beside it is not", async () => {
    const pad = await mount({ skin });
    await pad.first("home");
    expect(off(pad)).toEqual([false, false, false]);
    for (const [whose, record] of [["mine", () => pad.key("scored")], ["theirs", async () => (pad.server.theirs("football.shootout.kick", kick("A", true)), pad.refresh())]] as const) {
      await record();
      await pass(0);
      expect(off(pad), whose).toEqual([true, true, false]);
      await pad.key("rests");
      await pass(699);
      expect([off(pad), cards(pad)], `${whose}, 699 ms`).toEqual([[true, true, false], []]);
      await pass(1);
      expect(off(pad), `${whose}, 700 ms`).toEqual([false, false, false]);
      await pass(HOLD_MS);
    }
    await pad.key("rests");
    await pass(0);
    expect(cards(pad)).toEqual(["H"]);
  });

  // The rig's pad gives the board a new listener with every draw. The page gives it the same one, so the board has to speak up by itself.
  it("a listener that stays the same is told when the rest begins, and when it is over", async () => {
    await mount();
    const told: boolean[] = [];
    const frame = fitClockBoard(664);
    const island = renderIsland(KicksBoard, { board: boardOf(), fit: fitKicksBoard(664), frame, result: null, notice: null, covered: false, off: () => false, onPress: () => {}, onRest: ({ on }) => void told.push(on) });
    undo.push(() => island.unmount());
    const pressed = island.tree().find((e) => propsOf(e)["data-key"] === boardOf().keys![0].id)!;
    expect(told).toEqual([false]);
    (propsOf(pressed).onClick as () => void)();
    expect(told, "at the press").toEqual([false, true]);
    await pass(KICK_REST_MS - 1);
    expect(told).toEqual([false, true]);
    await pass(1);
    expect(told, "after it").toEqual([false, true, false]);
  });

  it("rests only with the two keys: on a board that comes in the middle of the rest it works, then and later", async () => {
    let next = false;
    const column = (side: "home" | "away") => ({ side, name: side, score: "1", note: null, marks: [], main: null, small: [] });
    const clock: PhoneClockBoard = { kind: "clock", clock: { face: String, shown: null, words: "Another board", started: true, button: null, atFloor: String }, columns: [column("home"), column("away")] };
    const pad = await mount({ skin: { ...skin, phoneBoard: (view, t) => ({ ...skin.phoneBoard!(view, t)!, ...(next ? { board: clock } : {}) }) } });
    await pad.first("home");
    await pad.key("scored");
    expect(pad.off("data-key", "rests"), "rig: the rest is on").toBe(true);
    next = true;
    pad.server.theirs("football.card", { by: "A", color: "yellow" });
    await pad.refresh();
    expect(pad.has("data-key", "scored"), "rig: another board").toBe(false);
    expect(pad.off("data-key", "rests")).toBe(false);
    await pass(500);
    await pad.key("rests");
    await pass(KICK_REST_MS * 2);
    expect([pad.off("data-key", "rests"), cards(pad)]).toEqual([false, ["A", "H"]]);
  });

  it("a press on it starts no rest", async () => {
    const pad = await mount({ skin });
    await pad.first("home");
    await pad.key("rests");
    await pass(0);
    expect([off(pad), pad.bar(), cards(pad)]).toEqual([[false, false, false], false, ["H"]]);
  });

  it("a press made in the rest and handled after it does nothing; one of its own does", async () => {
    const pad = await mount({ skin });
    await pad.first("home");
    const finger = fingerOn(pad);
    const start = performance.now();
    await finger(start, "scored");
    await pass(900);
    expect(off(pad), "rig: the rest is over").toEqual([false, false, false]);
    await finger(start + 300, "rests");
    await pass(0);
    expect(cards(pad)).toEqual([]);
    await finger(performance.now(), "rests");
    await pass(0);
    expect(cards(pad)).toEqual(["H"]);
  });
});

describe("the last kick", () => {
  it("without a taker: the result is there at once, he can still be named on it, and it stays", async () => {
    const pad = await mount({ opened: DECIDING });
    await pad.key("missed");
    expect([pad.result(), pad.has("data-key", "scored"), pad.has("data-key", "more"), pad.has("data-role", "phone-add-detail"), pad.sheet(), pad.server.posts.length]).toEqual([WON, false, false, true, null, 0]);
    await pass(400);
    await pad.tap("data-role", "phone-add-detail");
    await pass(HOLD_MS * 6);
    expect([pad.kicks(), pad.sheet()], "read at leisure").toEqual([[kick("A", false)], "Who took it?"]);
    await pad.tap("data-answer", "A-p3");
    await pass(HOLD_MS);
    expect([pad.kicks(), pad.result()]).toEqual([[kick("A", false, "A-p3")], WON]);
  });

  it("taken back, it is the same team's again with its taker, and the keys do not rest", async () => {
    const pad = await mount({ opened: DECIDING });
    await pad.pick("A-p3");
    await pad.key("missed");
    await pass(350);
    expect([pad.result(), pad.kicks()]).toEqual([WON, [kick("A", false, "A-p3")]]);
    await pad.key("undo");
    await pass(0);
    expect([pad.result(), pad.ask(), pad.taker().startsWith("3 "), pad.off("data-key", "scored"), pad.bar()]).toEqual([null, "Next kicker: Harbour Town", true, false, false]);
    await pass(400);
    await pad.key("scored");
    await pass(50);
    expect([pad.kicks(), pad.ask()]).toEqual([[kick("A", true, "A-p3")], "Next kicker: Westbrook FC"]);
  });
});

describe("the last kick in the line beside Undo", () => {
  // As long as a team's name gets, and as a player's: 43 letters each.
  const LONG = { home: "Westbrook and District Community Football C", away: "Westbrook and District Community Football D" };
  const PLAYER = "Maximiliano-Alexander van der Westhuizen Jr";
  const HISTORY = { en: enUi, es: esUi, fr: frUi, nl: nlUi };

  it("begins with whether it went in, so that is there beside Undo and Add detail or Back, for the longest names, in four languages", async () => {
    expect([LONG.home.length, LONG.away.length, PLAYER.length]).toEqual([43, 43, 43]);
    let checked = 0;
    for (const [language, dict] of Object.entries(HISTORY)) {
      const t = say(dict);
      const skin = resolvePad("football", t)!;
      // On the way, and the one that ends it; each in and not in.
      for (const [opened, id] of [[LEVEL, "scored"], [LEVEL, "missed"], [DECIDING, "missed"], [[...LEVEL, ...kicked(kick("A", true), kick("H", true), kick("A", true), kick("H", false), kick("A", true), kick("H", false))], "scored"]] as const) {
        for (const taker of [null, "p8"]) {
          const pad = await mount({ opened, skin, names: LONG, lineups: numbered(lineupsFor(KNOCKOUT)) });
          if (opened === LEVEL) await pad.first("away");
          if (taker !== null) await pad.pick(`A-${taker}`);
          await pad.key(id);
          const from = { ...pad.fromHost(), t, personNames: { "A-p8": PLAYER } };
          const html = renderToStaticMarkup(<PhonePad {...from} />);
          const said = plain(html.match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!);
          const went = t(`outcome.${id}`);
          const where = `${language}, ${id}, ${taker ?? "nobody"}`;
          expect(said, where).toContain(LONG.away);
          const { detail, back } = lineOf(html);
          expect([detail !== null, back !== null], `rig, ${where}`).toEqual([taker === null, taker !== null && opened !== LEVEL]);
          for (const width of [320, 360, 390]) {
            expect(seenOf(html, said, width, t).split(" ")[0], `${where}, ${width}`).toBe(went);
            checked++;
          }
          await takeDown();
        }
      }
    }
    expect(checked).toBe(4 * 4 * 2 * 3);
  });

  it("says the team and the player too; an Undo and everything that is no kick is said as the history says it", async () => {
    const pad = await mount();
    const said = () => plain(pad.html().match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!);
    await pad.first("home");
    const before = said();
    expect(before).toBe(pad.fromHost().last);
    await pad.pick("H-p8");
    await pad.key("missed");
    expect(said()).toMatch(/^Missed · Westbrook FC · #8 /);
    expect(pad.fromHost().last, "the history is as it was").toMatch(/^Shoot-out kick recorded — .*Missed/);
    await pass(700);
    await pad.key("scored");
    expect(said()).toBe("Scored · Harbour Town");
    await pass(400);
    await pad.key("undo");
    expect(said()).toMatch(/^Missed · Westbrook FC · #8 /);
    await pass(400);
    await pad.key("undo");
    await pass(400);
    expect(said()).toBe(pad.fromHost().last);
    expect(said()).not.toContain("Missed");
  });
});

describe("More in the shoot-out", () => {
  it("has the cards, and a card changes nothing of whose kick it is", async () => {
    const pad = await mount();
    await pad.first("home");
    await pad.key("more");
    await pass(400);
    expect(pad.more()).toEqual({ rows: ["yellow-home", "red-home", "yellow-away", "red-away"], forms: [] });
    await pad.tap("data-more", "yellow-away");
    expect(pad.sheet()).toBe("Yellow card / Harbour Town");
    await pass(400);
    await pad.tap("data-candidate-id", "A-p5");
    await pass(HOLD_MS * 2);
    expect(pad.server.standing()).toEqual([{ type: "football.card", payload: expect.objectContaining({ by: "A", color: "yellow", person: "A-p5" }) as Payload }]);
    expect([pad.ask(), pad.has("data-key", "other-first")]).toEqual(["Next kicker: Westbrook FC", true]);
  });
});

describe("the pad around it", () => {
  it("nothing under the two keys changes its place from the first question to sudden death, on every screen", async () => {
    let checked = 0;
    for (const height of [440, 568, 664, 844]) {
      screen.height = height;
      const under = new Set<string>();
      const look = (pad: Awaited<ReturnType<typeof mount>>) => {
        const html = pad.html();
        const line = one(html.replace(/<div data-role="phone-last"/, '<section data-role="phone-last"').replace(/<\/div>(<div data-role="phone-keys")/, "</section>$1"), "data-role", "phone-last");
        // What `roomForRow` counts for it.
        expect([classes(line.tag).includes("h-12"), classes(one(html, "data-key", "undo").tag).includes("h-12"), html.includes(`--phone-key-action:${fitClockBoard(height).bottom}px`)]).toEqual([true, true, true]);
        under.add(JSON.stringify([classes(line.tag), html.match(/data-role="phone-keys" style="([^"]*)" class="([^"]*)"/)!.slice(1), html.match(/data-role="phone-key-row"/g)!.length, html.match(/data-role="phone-kick-rest"[^>]*>/)![0], px(html, html.includes('data-key="scored"') ? "scored" : "first-home")]));
        checked++;
      };
      const pad = await mount();
      look(pad);
      await pad.first("home");
      look(pad);
      await pad.key("scored");
      look(pad);
      look(await mount({ opened: [...LEVEL, ...kicked(...Array.from({ length: 10 }, (_, i) => kick(i % 2 === 0 ? "H" : "A", true)))] }));
      expect([...under], `${height}`).toHaveLength(1);
      await takeDown();
    }
    expect(checked).toBe(16);
  });

  it("a refusal moves nothing: a short one is in the last-tap line, a long one lies over the rows, before the question and the keys", async () => {
    const pad = await mount();
    await pad.first("home");
    const drawn = (text: string | null) => renderToStaticMarkup(<PhonePad {...pad.fromHost()} refusal={text === null ? null : { text, onDismiss: () => {} }} />);
    const [none, short, long] = [drawn(null), drawn(en("scorepad.rejection.doublePress")), drawn(en("scorepad.refusal.queueStalled"))];
    const line = (html: string) => html.slice(html.indexOf('data-role="phone-last"'));
    expect([line(short).includes('role="alert"'), short.includes("phone-notice")]).toEqual([true, false]);
    expect(line(long)).not.toContain('role="alert"');
    const places = ['data-role="phone-kicks-title"', 'data-role="phone-kick-row"', 'data-role="phone-notice"', 'id="phone-kicks-ask"'].map((part) => long.indexOf(part));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(0);
    expect(long.replace(/<div data-role="phone-notice"[\s\S]*?<\/div>/, "")).toBe(none);
  });
});
