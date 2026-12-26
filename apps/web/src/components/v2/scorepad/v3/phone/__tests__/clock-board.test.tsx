// The board with a clock and two columns. First what it draws from plain data, in words no sport uses. Then the whole of it through the REAL host: a
// real football match, folded by the real engine on the pad and again on the server below, under a small board of this file's own: the football skin
// with a `phoneBoard` that says things no sport does. One match is played on football's own board; what that one says is in football-phone.test.ts.
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import type { FootballState } from "@seazn/engine/sports/football";
import { minContentWidth, openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { deviceLinkTransport } from "../../../transport";
import { foldFootball, footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { icehockey, lineupsFor as periodLineups, periodCfg } from "../../__tests__/_period-fold";
import { ActionFormList } from "../../action-form";
import type { GameTimeStamp } from "../../clock";
import type { TFn } from "../../context-strip";
import { GuidedSheet } from "../../guided-sheet";
import { SwapSheet } from "../../swap-sheet";
import { buildTopRibbon, PadClockBar, PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { sideWordsFrom, withSideWords } from "../../side-words";
import { matchClock } from "../../skins/football-match-time";
import { legalPeriodMarkers } from "../../skins/football";
import { TileGrid } from "../../tile-grid";
import { MORE_SHEET_KEY, type GuidedSheetSpec, type PadHostView, type SkinDefV3, type TileSpec } from "../../types";
import { ClockBoard } from "../clock-board";
import { ClockSheet } from "../clock-sheet";
import { fitClockBoard, roomForGoal } from "../fit-clock-board";
import { HalvesBoard } from "../halves-board";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { TapGuard } from "../tap-guard";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn } from "../types";
import { numbered } from "../../skins/__tests__/_football-phone";
import { envelopeOf, ledger, type Payload, type Spec } from "./_ledger";

/** The height the screen has. `mode`: which pad it has room for. `takesOffTheResult`: the pad asked for a height less the line that says who won. */
const screen = vi.hoisted(() => ({ height: 664, mode: "phone" as "phone" | "wide", takesOffTheResult: false }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("../fit-board", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fit-board")>()),
  useUsableHeight: ({ result }: { result: boolean }) => ((screen.takesOffTheResult = result), { height: screen.height, beyond: 0, probe: { current: null }, above: { current: null }, result: { current: null }, last: { current: null } }),
}));
/** Every clock the pad has drawn with, as the real reconcile gave it. */
const seats = vi.hoisted((): { now: number; clock: { running: boolean; elapsed: number } | null }[] => []);
vi.mock("../../clock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../clock")>();
  return {
    ...actual,
    reconcileClock: (...args: Parameters<typeof actual.reconcileClock>) => {
      const next = actual.reconcileClock(...args);
      seats.push({ now: Date.now(), clock: next === null ? null : { running: next.runningSince !== null, elapsed: actual.elapsedOf(next, Date.now()) } });
      return next;
    },
  };
});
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

const en: TFn = (key, params) => tRuntime(messages, key as MessageKey, params);
const undo: (() => void)[] = [];
afterEach(() => {
  for (const f of undo.splice(0).reverse()) f();
  screen.height = 664;
  screen.mode = "phone";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ------------------------------------------------------------------------------------------------------------------------------- reading the markup

const plain = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
/** Every element with this attribute: its opening tag, and its text. Elements of one name do not nest here. */
const all = (html: string, attribute: string, value: string) =>
  [...html.matchAll(new RegExp(`<(\\w+)([^>]*\\s${attribute}="${value}"[^>]*)>([\\s\\S]*?)</\\1>`, "g"))].map((m) => ({ tag: m[2]!, inside: m[3]!, text: plain(m[3]!) }));
const one = (html: string, attribute: string, value: string) => {
  const found = all(html, attribute, value);
  expect(found, `one ${value}`).toHaveLength(1);
  return found[0]!;
};
const keyIn = (html: string, id: string) => {
  const { tag, text, inside } = one(html, "data-key", id);
  return { text, inside, off: tag.includes('disabled=""') };
};
const classes = (tag: string) => tag.match(/class="([^"]*)"/)![1]!.split(" ");

// ------------------------------------------------------------------------------------------------------------------------------- the board, alone

const key = (id: string, over: Partial<PhoneBoardKey> = {}): PhoneBoardKey => ({ id, label: `L-${id}`, says: `S-${id}`, press: { event: { type: "x", payload: {} } }, ...over });
const FACE: PhoneClockFace = { face: (s) => `<${s}>`, shown: null, words: "Third act", started: true, button: { stopped: "Go", running: "Hold" }, atFloor: (s) => `not before ${s}` };
const column = (side: "home" | "away", over: Partial<PhoneColumn> = {}): PhoneColumn => ({
  side, name: `N-${side}`, score: side === "home" ? "7" : "11", marks: [], main: key(`main-${side}`), small: [key(`a-${side}`), key(`b-${side}`)], note: null, ...over,
});
const boardOf = (clock: Partial<PhoneClockFace> = {}, home: Partial<PhoneColumn> = {}, away: Partial<PhoneColumn> = {}): PhoneClockBoard => ({ kind: "clock", clock: { ...FACE, ...clock }, columns: [column("home", home), column("away", away)] });
const controls = (running: boolean, elapsed = 65) => ({ running, onToggle: () => {}, read: () => ({ elapsed, floor: 0 }), onCorrect: () => {} });
const draw = (board: PhoneClockBoard, over: Partial<Parameters<typeof ClockBoard>[0]> = {}) =>
  renderToStaticMarkup(<ClockBoard board={board} fit={fitClockBoard(664)} clock={controls(true)} covered={false} result={null} off={({ press }) => press === null} onPress={() => {}} t={en} {...over} />);

describe("the clock", () => {
  const digits = (html: string) => one(html, "data-role", "phone-clock-digits");

  it("draws what it is given, letter for letter: the seconds played as the board says them, its words, its key's label in either state", () => {
    const running = draw(boardOf());
    expect(digits(running).text).toBe("<65>");
    expect(one(running, "data-role", "phone-clock-words").text).toBe("Third act");
    expect(one(running, "data-role", "phone-clock-toggle").text).toBe("Hold");
    expect(one(draw(boardOf(), { clock: controls(false) }), "data-role", "phone-clock-toggle").text).toBe("Go");
  });

  it("stopped after it was started it says Paused, in grey digits; before its first start, and while it runs, neither", () => {
    const state = (html: string) => ({ paused: html.includes(">Paused<"), grey: classes(digits(html).tag).includes("text-phone-ink-2"), lit: classes(digits(html).tag).includes("text-phone-led") });
    expect(state(draw(boardOf(), { clock: controls(false) }))).toEqual({ paused: true, grey: true, lit: false });
    expect(state(draw(boardOf({ started: false }), { clock: controls(false) }))).toEqual({ paused: false, grey: false, lit: true });
    expect(state(draw(boardOf()))).toEqual({ paused: false, grey: false, lit: true });
  });

  it("at a break and at the end other words stand in for the digits, with nothing paused; without a button there is no key", () => {
    const rest = draw(boardOf({ shown: "Three-quarter-time", started: false }), { clock: controls(false) });
    expect(digits(rest).text).toBe("Three-quarter-time");
    const over = draw(boardOf({ shown: "zz:zz", button: null }), { clock: null });
    expect(digits(over).text).toBe("zz:zz");
    expect(over).not.toContain("phone-clock-toggle");
    for (const html of [rest, over, draw(boardOf({ shown: "zz:zz" }), { clock: controls(false) }), draw(boardOf({ button: null }), { clock: controls(false) })]) expect(html).not.toContain("Paused");
  });

  it("a pad without a clock has the key in its place, and off", () => expect(keyIn(draw(boardOf(), { clock: null }), "clock").off).toBe(true));

  it("its key calls the pad's own toggle; a sheet over the board turns it off", () => {
    const heard: string[] = [];
    const board = (covered: boolean) => ClockBoard({ board: boardOf(), fit: fitClockBoard(664), clock: { ...controls(true), onToggle: () => heard.push("toggle") }, covered, result: null, off: () => false, onPress: () => {}, t: en });
    const toggle = (covered: boolean) => deep(board(covered)).find((e) => propsOf(e)["data-key"] === "clock")!;
    (propsOf(toggle(false)).onClick as () => void)();
    expect(heard).toEqual(["toggle"]);
    expect([propsOf(toggle(false)).disabled, propsOf(toggle(true)).disabled]).toEqual([false, true]);
  });

  it("is a size container, so any text is made to fit it, and its lines never change height", () => {
    const parts = (text: string, height: number) => {
      const html = draw(boardOf({ shown: text }), { fit: fitClockBoard(height) });
      return { style: digits(html).tag.match(/style="([^"]*)"/)![1]!, place: html.slice(0, html.indexOf('data-role="phone-clock-digits"')).match(/<div class="([^"]*)">[^<]*<p $/)![1]!.split(" ") };
    };
    for (const [height, px] of [[844, 132], [664, 88], [568, 58]] as const) {
      for (const text of ["23:41", "120+10:00", "Three-quarter-time"]) {
        expect(parts(text, height).style, `${text} at ${height}`).toContain(`line-height:${px}px`);
        expect(parts(text, height).style).toMatch(/font-size:min\([\d.]+px, [\d.]+cqw\)/);
        expect(parts(text, height).place).toContain("[container-type:inline-size]");
      }
    }
  });
});

describe("the columns", () => {
  it("home first: the name, the marks, the tall key with the score, the small keys; each key says the whole of it to a screen reader", () => {
    const marks = (["caution", "dismissal", "plain"] as const).map((look) => ({ look, text: "zz", says: `${look}-zz` }));
    const html = draw(boardOf({}, { marks }, { marks: [] }));
    expect([...html.matchAll(/data-role="phone-column"[^>]*data-side="(\w+)"/g)].map((m) => m[1])).toEqual(["home", "away"]);
    expect([...html.matchAll(/data-key="([^"]+)"/g)].map((m) => m[1])).toEqual(["clock", "main-home", "a-home", "b-home", "main-away", "a-away", "b-away"]);
    expect(all(html, "data-role", "phone-column-name").map(({ text }) => text)).toEqual(["N-home", "N-away"]);
    const [line, empty] = all(html, "data-role", "phone-marks");
    expect(line!.inside.match(/>zz</g)).toHaveLength(3);
    for (const look of ["caution", "dismissal", "plain"]) expect(line!.text).toContain(`${look}-zz`);
    expect(line!.inside.match(/data-role="phone-card"/g), "plain words have no card").toHaveLength(2);
    expect(empty!.text, "no marks, and the line is still there").toBe("");
    expect(keyIn(html, "main-home").text).toBe("7 L-main-home S-main-home");
    expect(keyIn(html, "a-away").text).toBe("L-a-away S-a-away");
  });

  it("a long name is in smaller letters, sooner where it has less room, and keeps its second line down to 550 px", () => {
    const of = (name: string, height: number) => {
      const { tag } = all(draw(boardOf({}, { name }), { fit: fitClockBoard(height) }), "data-role", "phone-column-name")[0]!;
      return [tag.match(/font-size:(\d+)px/)![1], classes(tag).find((part) => part.startsWith("line-clamp-"))];
    };
    const names = ["Riverside", "Queens Park Rangers", "Westbrook and District", "Westbrook and District Community Football C"];
    expect(names.map((name) => of(name, 664))).toEqual([["20", "line-clamp-2"], ["20", "line-clamp-2"], ["20", "line-clamp-2"], ["16", "line-clamp-2"]]);
    for (const height of [568, 550]) expect(names.map((name) => of(name, height)), `${height}`).toEqual([["20", "line-clamp-2"], ["16", "line-clamp-2"], ["16", "line-clamp-2"], ["16", "line-clamp-2"]]);
    expect(names.map((name) => of(name, 549))).toEqual([["20", "line-clamp-1"], ["16", "line-clamp-1"], ["16", "line-clamp-1"], ["16", "line-clamp-1"]]);
  });

  it("a key with a card is the card alone; with a glyph, the arrows over its label", () => {
    const html = draw(boardOf({}, { small: [key("y", { mark: "caution" }), key("s", { glyph: "swap" })] }));
    expect(keyIn(html, "y").text).toBe("S-y");
    expect(keyIn(html, "y").inside).toContain('data-role="phone-card"');
    expect(keyIn(html, "s").inside).toMatch(/<svg[\s\S]*L-s/);
  });

  it("the words of the small keys are smaller on a narrow phone only where one of them would touch the edge of its key, and all of a row are one size", () => {
    // The column is 139 px inside at 320, with 3 px between the keys and an edge of 1.5 px. The widths are the type's own.
    const type = openFace(join(process.cwd(), "assets/fonts/BarlowCondensed-SemiBold.ttf"), "Barlow Condensed");
    const free = (word: string, keys: number, size: number) => ((139 - 3 * (keys - 1)) / keys - 2 * 1.5 - textWidth(type, word, size)) / 2;
    // It draws a card and not its words.
    const CARD = { mark: "caution", label: "Yellow card" } as const;
    const rows: readonly (readonly [labels: readonly (string | typeof CARD | null)[], size: number])[] = [
      [["Card", "Corner"], 15], [["Penalty"], 15], [[CARD, CARD, "Sub"], 15], [[CARD, CARD, "Two at once"], 15],
      [[CARD, CARD, "Cambio"], 13], [["Card", "Corner", null], 13], [["Card", "Unsporting"], 13],
    ];
    for (const [labels, size] of rows) {
      const small = labels.map((label, i) => (label === null ? null : key(`k${i}`, typeof label === "string" ? { label } : label)));
      const html = draw(boardOf({}, { small }));
      const words = labels.flatMap((label, i) => (typeof label === "string" ? [{ label, id: `k${i}` }] : []));
      for (const { label, id } of words) {
        const narrow = classes(keyIn(html, id).inside.match(/<span aria-hidden="true"[^>]*>/)![0]).includes("[@media(max-width:374px)]:text-[13px]");
        expect(narrow ? 13 : 15, `${label} of ${words.map((one) => one.label).join(", ")}`).toBe(size);
        for (const word of label.split(" ")) expect(free(word, labels.length, size), `${word} at ${size}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("where the marks do not all fit, a shirt number is whole and longer words give way", () => {
    const html = draw(boardOf({}, { marks: [{ look: "plain", text: "#88", says: "A" }, { look: "plain", text: "#9 · over", says: "B" }] }));
    const spans = [...html.matchAll(/<span aria-hidden="true" class="([^"]*)">(#[^<]*)</g)].map((m) => [m[2], m[1]!.split(" ").filter((name) => ["shrink-0", "min-w-0", "truncate"].includes(name))]);
    expect(spans).toEqual([["#88", ["shrink-0"]], ["#9 · over", ["min-w-0", "truncate"]]]);
  });

  it("a key says which one it is when it is pressed; one that is off is in its place and does nothing", () => {
    const pressed: string[] = [];
    const board = boardOf({}, { small: [key("a"), key("off", { press: null })] });
    const html = draw(board);
    expect([keyIn(html, "a").off, keyIn(html, "off").off]).toEqual([false, true]);
    const tree = renderIsland(ClockBoard, { board, fit: fitClockBoard(664), clock: null, covered: false, result: null, off: ({ press }: PhoneBoardKey) => press === null, onPress: (k: PhoneBoardKey) => void pressed.push(k.id), t: en }, deep);
    undo.push(() => tree.unmount());
    for (const id of ["main-home", "a", "main-away"]) (propsOf(tree.tree().find((e) => propsOf(e)["data-key"] === id)!).onClick as () => void)();
    expect(pressed).toEqual(["main-home", "a", "main-away"]);
    const covered = draw(board, { covered: true });
    expect([...covered.matchAll(/<button[^>]*>/g)].filter((m) => !m[0].includes('disabled=""'))).toEqual([]);
  });

  /** The small keys of one side: how many places share the row, and what stands in each. */
  const places = (html: string, side: "home" | "away") => {
    const from = html.indexOf(`data-side="${side}"`);
    const row = html.slice(from).match(/data-role="phone-small"[^>]*style="([^"]*)"[^>]*>([\s\S]*?)<\/div>/);
    return row === null ? null : { shares: Number(row[1]!.match(/repeat\((\d+), ?minmax\(0, ?1fr\)\)/)![1]), keys: (row[2]!.match(/<button/g) ?? []).length };
  };
  it("a place kept empty keeps the others as wide as they were, and is no button; two keys without one share the row", () => {
    const html = draw(boardOf({}, { small: [key("a"), key("b"), null] }, { small: [key("c"), key("d")] }));
    expect(places(html, "home")).toEqual({ shares: 3, keys: 2 });
    expect(places(html, "away")).toEqual({ shares: 2, keys: 2 });
  });

  it("no small keys on both sides, and the row is gone; on one side only, and the other keeps the room for it. The note likewise", () => {
    expect([places(draw(boardOf({}, { small: [] }, { small: [] })), "home"), places(draw(boardOf({}, { small: [] })), "home")?.keys]).toEqual([null, 0]);
    expect(draw(boardOf())).not.toContain('data-role="phone-note"');
    expect(all(draw(boardOf({}, {}, { note: "Nothing left" })), "data-role", "phone-note").map(({ text }) => text)).toEqual(["", "Nothing left"]);
  });

  it("once it is over: the score alone, with nothing to press, and the result over the clock", () => {
    const html = draw(boardOf({ shown: "9:99", button: null }, { main: null, small: [] }, { main: null, small: [] }), { clock: null, result: <p data-role="phone-result">N-home won</p> });
    expect(html).not.toContain("<button");
    expect(all(html, "data-role", "phone-score").map(({ text }) => text)).toEqual(["7", "11"]);
    expect(html.indexOf("phone-result")).toBeLessThan(html.indexOf('data-role="phone-clock"'));
  });
});

// ------------------------------------------------------------------------------------------------------------------------------- the correction, alone

const DEEP = ["ClockBoard", "Clock", "Column", "SmallKey", "Said", "ClockSheet", "PhoneNotice", "PhoneCard", "FollowUpSheet", "QuestionTitle"];
const deep = (node: ReactNode): ReactElement[] => walk(node).flatMap((e) => (typeof e.type === "function" && DEEP.includes(e.type.name) && e.type !== ClockSheet ? [e, ...deep((e.type as (props: unknown) => ReactNode)(e.props))] : [e]));

describe("correct the clock", () => {
  function mount({ elapsed = 100, floor = 0 }: { elapsed?: number; floor?: number } = {}) {
    const clock = { elapsed, floor };
    const sent: number[] = [];
    let closed = 0;
    const props = () => ({ face: FACE, clock: { running: true, onToggle: () => {}, read: () => ({ ...clock }), onCorrect: (delta: number) => void sent.push(delta) }, onClose: () => void closed++, t: en });
    const island = renderIsland(ClockSheet, props());
    undo.push(() => island.unmount());
    const button = (step: string) => island.tree().find((e) => String(propsOf(e)["data-step"]) === step || propsOf(e)["data-role"] === step)!;
    return {
      sent,
      closed: () => closed,
      off: (step: string) => propsOf(button(step)).disabled === true,
      tap: (step: string) => (propsOf(button(step)).onClick as () => void)(),
      text: () => plain(renderToStaticMarkup(island.tree()[0]!)),
      at: (now: Partial<typeof clock>) => (Object.assign(clock, now), island.rerender(props())),
    };
  }

  it("four steps, and Done sends their sum, once; the time shown is the board's own, with the sum in it, and runs on", () => {
    const sheet = mount();
    expect(sheet.text()).toContain("<100>");
    sheet.tap("-60");
    sheet.tap("10");
    expect(sheet.text()).toContain("<50>");
    sheet.at({ elapsed: 104 });
    expect(sheet.text()).toContain("<54>");
    expect(sheet.sent, "not before Done").toEqual([]);
    sheet.tap("phone-clock-done");
    expect([sheet.sent, sheet.closed()]).toEqual([[-50], 1]);
  });

  it("Cancel sends nothing, and neither does Done with nothing to correct", () => {
    const left = mount();
    left.tap("60");
    left.tap("phone-clock-cancel");
    const same = mount();
    same.tap("10");
    same.tap("-10");
    same.tap("phone-clock-done");
    expect([left.sent, left.closed(), same.sent, same.closed()]).toEqual([[], 1, [], 1]);
  });

  it("a step that would pass the floor is off, and the sheet says why; the floor is where the last entry is by now", () => {
    const sheet = mount({ elapsed: 100, floor: 40 });
    const why = "not before 40";
    expect([sheet.off("-60"), sheet.off("-10"), sheet.text().includes(why)]).toEqual([false, false, false]);
    sheet.tap("-10");
    expect([sheet.off("-60"), sheet.off("-10"), sheet.off("10"), sheet.off("60"), sheet.text().includes(why)]).toEqual([true, false, false, false, true]);
    sheet.at({ floor: 85 });
    expect([sheet.off("-10"), sheet.text().includes("not before 85")], "another scorer has recorded something").toEqual([true, true]);
    sheet.at({ floor: 95 });
    expect(sheet.text(), "never a time that would not be taken").toContain("<95>");
    sheet.tap("10");
    expect(sheet.text()).toContain("<100>");
    sheet.at({ floor: 130 });
    expect([sheet.off("10"), sheet.off("60"), sheet.off("-10")], "later than this clock: only forwards").toEqual([false, false, true]);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------- the whole pad

const NAMES = { home: "Westbrook and District Community Football C", away: "Westbrook and District Community Football D" };
const CFG = footballCfg();
const START = "Kick it off";
const confirm = (event: string, payload: Payload, at: GameTimeStamp | undefined): GuidedSheetSpec => ({
  event, steps: [{ id: "ok", kind: "confirm", title: "history.undo", summary: () => "Sure" }], buildPayload: () => ({ ...payload, ...(at === undefined ? {} : { at }) }),
});

/** A clock board over what the football engine has folded. Its words are its own; the times are the football skin's. */
const boardFor = (view: PadHostView): PhoneBoardSpec => {
  const state = view.state as FootballState;
  const over = state.outcome !== null;
  const [marker] = legalPeriodMarkers(state.phase, view.cfg);
  const started = view.clockAt !== undefined;
  const time = (elapsed: number) => matchClock({ period: state.phase, elapsed }, CFG);
  const side = (at: "home" | "away"): PhoneColumn => ({
    side: at, name: NAMES[at], score: String(state.goals[at]), note: null,
    marks: state.cards.filter((card) => card.side === at).map(() => ({ look: "caution", text: "1", says: "1 card" })),
    main: over ? null : { id: `goal-${at}`, label: "Goal", says: `Goal, ${NAMES[at]}`, press: { tile: `goal-${at}` } },
    small: over ? [] : [
      { id: `yellow-${at}`, label: "Yellow", says: `Yellow card, ${NAMES[at]}`, press: { sheet: `card:${at}` }, mark: "caution", covers: [`card-${at}`, "football.card"] },
      { id: `sub-${at}`, label: "Sub", says: `Substitution, ${NAMES[at]}`, press: null, glyph: "swap", covers: [`sub-${at}`, "football.sub"] },
      null,
    ],
  });
  return {
    board: {
      kind: "clock",
      clock: {
        face: time, started, words: over ? "Over" : `Act ${state.phase}`, atFloor: (s) => `Something was recorded at ${time(s)}`,
        shown: over ? "The end" : started || state.periods.length === 0 ? null : time(0), button: over ? null : { stopped: started ? "Go on" : START, running: "Hold it" },
      },
      columns: [side("home"), side("away")],
    },
    rows: over ? [] : [{ height: "action", keys: [{ board: { id: "end", label: "End the act", says: "End the act", press: { sheet: `end:${marker}` }, covers: ["period", "football.period"] } }, { control: "more" }] }],
    undo: "line", question: null, extraActions: [], players: null, result: over ? "Nobody won" : null,
    more: over ? [] : [
      { id: "shot", label: "Shot", note: NAMES.away, says: `Shot, ${NAMES.away}`, press: { event: { type: "football.shot", payload: { by: "A", outcome: "missed" } } }, covers: ["football.shot"] },
      { id: "armband", label: "Armband", says: "Armband", press: { select: { slotId: "armband", value: "A-1" } } },
      { id: "late", label: "Late card", note: NAMES.away, says: `Late card, ${NAMES.away}`, press: { sheet: "late" } },
      { id: "later", label: "Later", says: "Later", press: null },
    ],
    hidden: ["retire-home", "retire-away", "football.sinbin.start"],
    sheets: (at): Record<string, GuidedSheetSpec> => (over ? {} : {
      "card:home": confirm("football.card", { by: "H", color: "yellow" }, at),
      "card:away": confirm("football.card", { by: "A", color: "yellow" }, at),
      late: confirm("football.card", { by: "A", color: "red" }, at),
      [`end:${marker}`]: confirm("football.period", { phase: marker }, at),
    }),
  };
};
const football = (over: Partial<SkinDefV3> = {}): SkinDefV3 =>
  ({ ...resolvePad("football", en), dock: () => null, phoneFollowUp: undefined, phoneBoard: boardFor, contextSelect: (slotId: string, id: string) => ({ type: "football.goal", payload: { by: `${slotId}/${id}` === "armband/A-1" ? "A" : "?" } }), ...over }) as SkinDefV3;

const redraw = new Set<() => void>();
const pass = async (ms: number) => {
  for (const step of [0, ms]) {
    await vi.advanceTimersByTimeAsync(step);
    redraw.forEach((f) => f());
  }
};
let mounts = 0;
beforeEach(() => redraw.clear());

interface Match {
  sport?: string;
  skin?: SkinDefV3;
  cfg?: unknown;
  lineups?: LineupPair;
  opened?: readonly Spec[];
}
/** The host over a real match, with the server that folds what it sends. */
async function mountHost({ sport = "football", skin = football(), cfg = CFG, lineups = lineupsFor(CFG), opened = [["core.start"]] }: Match = {}) {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { event: undefined }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible", querySelectorAll: () => [] }));
  await vi.advanceTimersByTimeAsync(10_000);
  const engine = resolveModuleClient(sport, builtinModules.find((m) => m.key === sport)!.version);
  const server = ledger(engine, cfg, lineups, opened);
  const props: PadHostV3Props = {
    module: engine, cfg, stageKind: null, canOrganise: false, entrantNames: NAMES, sideWords: {}, fixtureId: "fx-1", lineups,
    identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn: server.fetchFn }), entitlements: {},
    initialEvents: server.rows.map(envelopeOf), queueDbName: `clock-${++mounts}`, skin, auth: { kind: "device_link", token: "dl_secret" },
    phone: { open: true, onBack: () => {} },
  };
  const host = renderIsland(PadHostV3, props);
  undo.push(() => host.unmount());
  /** The page hands the pad the server's list again, as it does when another scorer has recorded something. */
  const refresh = async () => {
    host.rerender({ ...props, initialEvents: server.rows.map(envelopeOf) });
    await pass(0);
  };
  return { host, server, refresh };
}

/** The phone pad of that host. A press goes through the glass first, and the sheets that hold something between presses are drawn as the page does. */
async function mount(match: Match = {}) {
  const { host, server, refresh } = await mountHost(match);
  const fromHost = () => propsOf(host.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const pad = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, fromHost());
  const found = (type: unknown) => pad.tree().find((e) => e.type === type);
  const pane = () => renderIsland(TapGuard as (p: object) => ReactNode, {});
  let glass = { key: found(TapGuard)!.key, over: pane() };
  let inner: { name: string; island: ReturnType<typeof renderIsland<Record<string, unknown>>> } | null = null;
  const cover = () => {
    pad.rerender(fromHost());
    const { key } = found(TapGuard)!;
    if (glass.key !== key) {
      glass.over.unmount();
      glass = { key, over: pane() };
    }
    const el = found(ClockSheet) ?? found(GuidedSheet) ?? found(SwapSheet);
    // The next step of a sheet has a new glass and is the same sheet.
    const { title, of } = (found(PhoneSheet)?.props ?? {}) as { title?: string; of?: string };
    const name = `${title} ${of}`;
    if (el !== undefined && inner?.name === name) return inner.island.rerender(propsOf(el));
    inner?.island.unmount();
    inner = el === undefined ? null : { name, island: renderIsland(el.type as (p: Record<string, unknown>) => ReactNode, propsOf(el)) };
  };
  cover();
  redraw.add(cover);
  undo.push(() => (redraw.delete(cover), pad.unmount(), glass.over.unmount(), inner?.island.unmount()));
  await pass(400);
  const elements = () => [...deep(pad.tree()[0]), ...(inner?.island.tree() ?? [])];
  const button = (attribute: string, value: string) => elements().find((e) => e.type === "button" && String(propsOf(e)[attribute]) === value);
  /** A finger on this button. */
  const tap = async (attribute: string, value: string) => {
    if (glass.over.tree().length === 0) {
      const el = button(attribute, value);
      expect(el, `${value} is on the screen`).toBeDefined();
      if (propsOf(el!).disabled !== true) (propsOf(el!).onClick as () => void)();
    }
    await pass(0);
  };
  const html = () => renderToStaticMarkup(pad.tree()[0]!);
  return {
    server, refresh, tap, html, fromHost,
    key: (id: string) => tap("data-key", id),
    /** The clock key, and then so many seconds. */
    async clock(seconds: number) {
      await tap("data-key", "clock");
      await pass(seconds * 1000);
    },
    async confirm() {
      await pass(400);
      await tap("data-role", "sheet-confirm");
    },
    /** A tap beside the open sheet. */
    async outside() {
      (propsOf(found(PhoneSheet)!).onDismiss as () => void)();
      await pass(400);
    },
    /** Who the open sheet offers, from the top. */
    people: () => elements().flatMap((e) => (typeof propsOf(e)["data-candidate-id"] === "string" ? [propsOf(e)["data-candidate-id"] as string] : [])),
    has: (attribute: string, value: string) => button(attribute, value) !== undefined,
    off: (attribute: string, value: string) => propsOf(button(attribute, value)!).disabled === true,
    /** The open sheet's title, and whose it is. */
    sheet: () => {
      const open = found(PhoneSheet);
      return open === undefined ? null : [propsOf(open).title, propsOf(open).of].filter((part) => part !== undefined).join(" / ");
    },
    face: () => one(html(), "data-role", "phone-clock-digits").text,
    corrected: () => one(renderToStaticMarkup(inner!.island.tree()[0]!), "data-role", "phone-clock-corrected").text,
    /** What the correction says about the steps that are off. */
    saysWhy: () => plain(renderToStaticMarkup(inner!.island.tree()[0]!).match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!),
    /** More's own rows in their order, and the types its forms are for. */
    more: () => ({ rows: elements().flatMap((e) => (typeof propsOf(e)["data-more"] === "string" ? [propsOf(e)["data-more"] as string] : [])), forms: fromHost().moreActions.map(({ type }) => type) }),
    sent: () => server.posts.map(({ type, payload }) => ({ type, payload })),
  };
}
/** What another scorer can record: a goal moves the state's own time (`asOf`), "Injured, no sub" does not, and the engine counts both. */
const THEIRS: [type: string, payload: Payload][] = [["football.goal", { by: "H" }], ["core.lineup.retirement", { side: "H", personId: "H-p5" }]];
const clockEntry = (period: string, elapsed: number, running: boolean) => ({ type: "football.clock", payload: { at: { period, elapsed }, running } });

describe("the clock on the pad: a whole match", () => {
  it("before the kick-off, running, paused, in the break, in the second period, and after the end", async () => {
    const pad = await mount();
    const state = () => ({ face: pad.face(), words: one(pad.html(), "data-role", "phone-clock-words").text, key: keyIn(pad.html(), "clock").text, paused: pad.html().includes(">Paused<") });
    expect(state()).toEqual({ face: "0:00", words: "Act H1", key: START, paused: false });
    await pad.clock(65);
    expect(state()).toEqual({ face: "1:05", words: "Act H1", key: "Hold it", paused: false });
    await pad.clock(30);
    expect(state(), "it stands still").toEqual({ face: "1:05", words: "Act H1", key: "Go on", paused: true });
    await pad.clock(5);
    expect(state()).toEqual({ face: "1:10", words: "Act H1", key: "Hold it", paused: false });

    await pass(400);
    await pad.key("end");
    expect(pad.sheet()).toBe("End the act");
    await pad.confirm();
    await pass(20_000);
    expect(state(), "a break: what the clock will start from, and nothing paused").toEqual({ face: "45:00", words: "Act H2", key: START, paused: false });
    await pad.clock(10);
    expect(state()).toEqual({ face: "45:10", words: "Act H2", key: "Hold it", paused: false });

    await pad.key("goal-home");
    await pass(400);
    await pad.key("end");
    await pad.confirm();
    await pass(1_000);
    const over = pad.html();
    expect([pad.face(), over.includes("data-key="), all(over, "data-role", "phone-score").map(({ text }) => text)]).toEqual(["The end", true, ["1", "0"]]);
    expect([...over.matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]), "only Undo is left").toEqual(["undo"]);
    expect(over.match(/data-role="phone-result"/g), "said once").toHaveLength(1);
    expect(screen.takesOffTheResult, "it is where the small keys were, and the digits keep their size").toBe(false);

    expect(pad.sent().filter(({ type }) => type === "football.clock")).toEqual([
      clockEntry("H1", 0, true), clockEntry("H1", 65, false), clockEntry("H1", 65, true), clockEntry("H2", 0, true),
    ]);
  });

  it("on football's own board, tap by tap: a goal, a card with its player and one without, the break with and without its clock, and the result", async () => {
    const pad = await mount({ skin: resolvePad("football", en) });
    const state = () => [pad.face(), one(pad.html(), "data-role", "phone-clock-words").text, keyIn(pad.html(), "clock").text];
    const scores = () => all(pad.html(), "data-role", "phone-score").map(({ text }) => text);
    expect([state(), pad.off("data-key", "period-end")]).toEqual([["0:00", "First half", "Start"], true]);
    await pad.clock(65);
    expect([state(), pad.off("data-key", "period-end")]).toEqual([["1:05", "First half", "Pause"], false]);
    await pad.key("goal-home");
    expect([pad.sheet(), scores(), pad.server.standing().length], "it counts, and waits for its details").toEqual(["Who scored?", ["1", "0"], 1]);
    await pass(5_000);
    await pad.tap("data-answer", "H-p9");
    expect(pad.sheet()).toBe("Who assisted?");
    await pass(400);
    await pad.tap("data-answer", "H-p10");
    await pass(400);
    expect([pad.sheet(), pad.server.standing().at(-1)!.payload], "the last answer sends it at once").toEqual([null, { by: "H", scorer: "H-p9", assist: "H-p10", at: { period: "H1", elapsed: 65 } }]);
    await pass(14_200);
    await pad.key("yellow-away");
    expect(pad.sheet()).toBe(`Yellow card, ${NAMES.away}`);
    await pass(5_000);
    await pad.tap("data-candidate-id", "A-p5");
    expect([pad.sheet(), pad.server.standing().length], "the name records it, and it waits for the offence").toEqual(["What was the offence?", 2]);
    await pass(400);
    await pad.tap("data-answer", "dissent");
    await pass(400);
    expect([pad.sheet(), pad.server.standing().length]).toEqual([null, 3]);
    await pass(14_200);
    await pad.key("yellow-away");
    await pass(400);
    await pad.tap("data-role", "v3-person-none");
    expect(pad.sheet(), "without a name the offence is asked before it is recorded").toBe(`Yellow card, ${NAMES.away}`);
    await pass(400);
    await pad.tap("data-choice-option-id", "none");
    expect([pad.sheet(), pad.server.standing().length], "and nothing after it").toEqual([null, 3]);
    await pass(400);
    await pad.tap("data-role", "phone-add-detail");
    expect(pad.fromHost().detail, "Add detail has the names").not.toBeNull();
    expect(renderToStaticMarkup(pad.fromHost().detail as ReactElement)).toContain("pad-dock-chip-person");
    await pad.outside();
    await pass(13_800);
    await pad.key("period-end");
    expect(pad.sheet()).toBe("Half-time");
    await pad.confirm();
    await pass(1_000);
    expect(state()).toEqual(["45:00", "Half-time", "Start"]);

    await pad.key("goal-away");
    await pad.outside();
    expect([state(), scores()], "a goal, and nobody has started the clock").toEqual([["45:00", "Second half", "Start"], ["1", "1"]]);
    await pad.key("undo");
    await pass(400);
    expect([state(), scores()]).toEqual([["45:00", "Half-time", "Start"], ["1", "0"]]);
    await pad.clock(10);
    expect(state()).toEqual(["45:10", "Second half", "Pause"]);
    await pad.key("period-end");
    expect(pad.sheet()).toBe("Full-time");
    await pad.confirm();
    await pass(1_000);
    expect([pad.face(), one(pad.html(), "data-role", "phone-clock-words").text, one(pad.html(), "data-role", "phone-result").text]).toEqual(["45:10", "Match over", `${NAMES.home} won`]);
    expect([...pad.html().matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]), "only Undo is left").toEqual(["undo"]);

    const at = (period: string, elapsed: number) => ({ period, elapsed });
    expect(pad.server.standing()).toEqual([
      clockEntry("H1", 0, true),
      { type: "football.goal", payload: { by: "H", scorer: "H-p9", assist: "H-p10", at: at("H1", 65) } },
      { type: "football.card", payload: { by: "A", color: "yellow", person: "A-p5", reason: "dissent", at: at("H1", 85) } },
      { type: "football.card", payload: { by: "A", color: "yellow", at: at("H1", 105) } },
      { type: "football.period", payload: { phase: "HT", at: at("H1", 120) } },
      clockEntry("H2", 0, true),
      { type: "football.period", payload: { phase: "FT", at: at("H2", 10) } },
    ]);
  });

  it("on football's own board: a second goal within ten seconds sends the first one before it, and the question about the first is closed for good", async () => {
    const pad = await mount({ skin: resolvePad("football", en) });
    const goals = () => pad.server.standing().map(({ payload }) => payload);
    await pad.key("goal-home");
    await pad.outside();
    expect([goals(), pad.has("data-role", "phone-add-detail")], "held, and its question can be opened again").toEqual([[], true]);
    await pad.key("goal-away");
    await pass(400);
    expect([pad.sheet(), goals()], "the second one waits for its own answer").toEqual(["Who scored?", [{ by: "H" }]]);
    expect(all(pad.html(), "data-role", "phone-score").map(({ text }) => text)).toEqual(["1", "1"]);
    await pad.tap("data-answer", "own-goal");
    await pass(400);
    expect(pad.sheet()).toBe("Who put it in?");
    await pad.tap("data-answer", "H-p6");
    await pass(400);
    expect([pad.sheet(), goals()]).toEqual([null, [{ by: "H" }, { by: "H", ownGoal: true, scorer: "H-p6" }]]);
    expect(all(pad.html(), "data-role", "phone-score").map(({ text }) => text)).toEqual(["1", "1"]);
  });

  it("on football's own board: another scorer ends the half while its confirm is open; it closes, Full-time does not take its place, nothing is sent and the held goal is kept", async () => {
    const pad = await mount({ skin: resolvePad("football", en) });
    await pad.key("goal-home");
    await pad.outside();
    await pad.key("period-end");
    expect([pad.sheet(), pad.has("data-role", "sheet-confirm")]).toEqual(["Half-time", true]);
    pad.server.theirs("football.period", { phase: "HT" });
    await pad.refresh();
    await pass(400);
    expect([pad.sheet(), pad.has("data-role", "sheet-confirm")]).toEqual([null, false]);
    await pass(20_000);
    expect(one(pad.html(), "data-role", "phone-clock-words").text, "the goal stands, so the second half is on").toBe("Second half");
    expect(pad.server.standing()).toEqual([{ type: "football.period", payload: { phase: "HT" } }, { type: "football.goal", payload: { by: "H" } }]);
    await pad.key("period-end");
    expect(pad.sheet(), "and its key opens the next one").toBe("Full-time");
  });

  it("on football's own board, More: its rows and nothing under them but the correction once the clock was started; a sin bin in it, and one tap to come back, each at its time", async () => {
    const pad = await mount({ skin: resolvePad("football", en), cfg: footballCfg({ sinBinMinutes: 10 }), lineups: numbered(lineupsFor(CFG)) });
    const ROWS = ["penalty-home", "penalty-away", "bin-home", "bin-away", "shot-home", "shot-away", "retire-home", "retire-away"];
    const open = async () => {
      await pass(400);
      await pad.key("more");
      await pass(400);
      return pad.more();
    };
    expect(await open()).toEqual({ rows: ROWS, forms: [] });
    await pad.outside();
    await pad.clock(65);
    const { rows } = await open();
    expect(rows).toEqual([...ROWS, "clock"]);
    expect(rows.filter((id) => pad.off("data-more", id)), "none is off").toEqual([]);

    await pad.tap("data-more", "bin-away");
    expect(pad.sheet()).toBe(`Sin bin / ${NAMES.away}`);
    await pass(400);
    await pad.tap("data-candidate-id", "A-p6");
    await pass(400);
    await pad.tap("data-choice-option-id", "dissent");
    await pass(20_000);
    expect(pad.sheet(), "it asked for the offence itself").toBeNull();
    expect((await open()).rows.slice(4, 5)).toEqual(["back-A-p6-away"]);
    await pad.tap("data-more", "back-A-p6-away");
    await pass(20_000);
    expect((await open()).rows).toEqual([...ROWS, "clock"]);

    await pad.tap("data-more", "retire-home");
    expect(pad.sheet(), "the team's name, as on its row").toBe(`Injured, no sub / ${NAMES.home}`);
    await pass(400);
    await pad.tap("data-candidate-id", "H-p9");
    await pass(20_000);
    const sent = pad.server.standing().slice(1).map(({ type, payload }) => [type, payload]);
    expect(sent.slice(0, 2)).toEqual([
      ["football.sinbin.start", { by: "A", person: "A-p6", reason: "dissent", at: { period: "H1", elapsed: 65 } }],
      ["football.sinbin.end", { by: "A", person: "A-p6", at: { period: "H1", elapsed: 87 } }],
    ]);
    expect(sent[2]).toMatchObject(["core.lineup.retirement", { side: "H", personId: "H-p9" }]);
    await pad.key("sub-away");
    expect(pad.sheet()).toBe(`Substitution, ${NAMES.away}`);
    expect(pad.people(), "6 is back from the bin, and the engine has him last").toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `A-p${n}`));
  });

  it("the second half of a double tap on its key does not stop it again", async () => {
    const pad = await mount();
    await pad.key("clock");
    await pad.key("clock");
    await pass(3_000);
    expect([pad.face(), pad.sent()]).toEqual(["0:03", [clockEntry("H1", 0, true)]]);
  });

  it("the desktop's clock bar is not over this board, and still is over the other two", async () => {
    const pad = await mount();
    expect(pad.fromHost().above).toBeNull();
    const bars: number[] = [];
    for (const kind of ["innings", "halves"] as const) {
      const board = kind === "innings"
        ? { kind, title: "", big: "0", bigNote: "", lines: [], people: [], strip: null, previous: null, facts: [], notice: null }
        : { kind, left: "", right: null, periodsLabel: "", tally: null, halves: [] };
      const other = await mount({ skin: football({ phoneBoard: () => ({ board, rows: [], undo: "line", question: null, result: null, extraActions: [], players: null }) as unknown as PhoneBoardSpec }) });
      bars.push(walk(other.fromHost().above).filter((e) => e.type === PadClockBar).length);
    }
    expect(bars).toEqual([1, 1]);
  });
});

describe("the little card", () => {
  it("is one part, on a key, on a team's line and on a half, each time with its light edge", () => {
    const board = draw(boardOf({}, { marks: [{ look: "dismissal", text: "1", says: "1 red card" }], small: [key("y", { mark: "caution" })] }));
    const half = { side: "home", names: ["A"], big: "1", won: 1, serving: null, lit: false, periods: [], card: { tone: "caution", label: "Warning" }, tap: null, hint: null } as const;
    const halves = renderToStaticMarkup(<HalvesBoard board={{ kind: "halves", tally: "", periodsLabel: "", left: "", right: null, halves: [half, { ...half, side: "away", card: null }] }} result={null} covered={false} onTap={() => {}} />);
    const cards = [one(board, "data-key", "y").inside, all(board, "data-role", "phone-marks")[0]!.inside, halves].map((html) => html.match(/<span data-role="phone-card" class="([^"]*)">/)![1]!.split(" "));
    for (const card of cards) expect(card).toEqual(expect.arrayContaining(["border", "border-phone-line", "bg-[var(--pad-tone)]"]));
    expect(cards.map((card) => card[0])).toEqual(["pad-tone-caution", "pad-tone-dismissal", "pad-tone-caution"]);
  });
});

describe("the heights", () => {
  /** What is drawn over, in and under a column, but for its tall key: read off the markup, with the bar, the Undo beside the last tap (`h-12`, 48) and
   *  the 8 px under the bottom row. */
  const px = (tag: string, name: string) => Number(tag.match(new RegExp(`(?:"|;)${name}:([\\d.]+)px`))?.[1] ?? NaN);
  const inColumn = (html: string): number => {
    const tagOf = (role: string) => html.match(new RegExp(`<[^>]*data-role="${role}"[^>]*>`))![0];
    const column = tagOf("phone-column");
    const parts = ["phone-column-name", "phone-marks", "phone-small", "phone-note"].map((role) => px(tagOf(role), "height"));
    return px(column, "border-top-width") + px(column, "padding-top") + px(column, "padding-bottom") + parts.reduce((a, b) => a + b, 0) + parts.length * px(column, "gap");
  };
  const drawn = (html: string): number => {
    const tagOf = (role: string) => html.match(new RegExp(`<[^>]*data-role="${role}"[^>]*>`))![0];
    const clock = tagOf("phone-clock");
    const words = html.slice(0, html.indexOf('data-role="phone-clock-words"')).match(/<div [^>]*>(?=<span $)/)![0];
    const [face, key] = [px(tagOf("phone-clock-digits"), "line-height") + px(words, "height"), px(tagOf("phone-clock-toggle"), "height")];
    const beside = !classes(clock).includes("flex-col");
    const keys = tagOf("phone-keys");
    expect([html.includes('class="flex h-12'), keyIn(html, "undo").off, tagOf("phone-last").includes("min-h-11")], "rig: the bar and the last line").toEqual([true, true, true]);
    return (
      48 + px(clock, "padding-top") + (beside ? Math.max(face, key) : face + px(clock, "gap") + key) + px(clock, "gap") + inColumn(html) +
      px(tagOf("phone-last"), "margin-top") + 48 + px(keys, "padding-top") + px(keys, "--phone-key-action") + 8
    );
  };
  it.each([440, 549, 550, 568, 600, 601, 664, 740, 844])("at %i px what is counted is what is drawn, and the tall key has the rest", async (height) => {
    screen.height = height;
    const skin = football({ phoneBoard: (view: PadHostView) => {
      const spec = boardFor(view);
      const { clock, columns: [home, away] } = spec.board as PhoneClockBoard;
      return { ...spec, board: { kind: "clock", clock, columns: [{ ...home, note: "Nothing left" }, away] } };
    } });
    const html = (await mount({ skin })).html();
    expect(height - drawn(html)).toBe(roomForGoal(height));
    expect(Number(html.match(/min-height:(\d+)px"><div role="group"/)![1]), "a screen too short scrolls, and cuts nothing off").toBe(inColumn(html) + 56);
  });
});

describe("a notice", () => {
  const TWICE = en("scorepad.rejection.doublePress");
  const WHY = en("scorepad.refusal.queueStalled");
  /** What is drawn but for the notice, for the words of the last tap it takes the place of, and for the colour of that line. */
  const still = (html: string): string => {
    const [before, line, after] = html.split(/(<div data-role="phone-last"[\s\S]*?)(?=<button[^>]*data-key="undo")/) as [string, string, string];
    expect(line, "rig: the line is cut out").toContain("phone-last");
    const { tag } = { tag: line.slice(0, line.indexOf(">")).replace(/ (bg-phone-warn|text-phone-ink-2)\b/, "") };
    return before.replace(/<div data-role="phone-notice"[\s\S]*?<\/div>/, "") + tag + after;
  };

  it("no key moves and none changes its size: with none, with one line, with a refusal of two and more, on every screen", async () => {
    let checked = 0;
    for (const height of [440, 549, 568, 600, 664, 740, 844]) {
      screen.height = height;
      const { fromHost } = await mount();
      const drawn = (text: string | null) => renderToStaticMarkup(<PhonePad {...fromHost()} refusal={text === null ? null : { text, onDismiss: () => {} }} />);
      const none = still(drawn(null));
      expect(none, "rig: the keys are in it").toContain('data-key="goal-home"');
      for (const text of [TWICE, en("scorepad.refusal.undoMissing"), WHY, en("scorepad.refusal.alreadyDecidedDevice")]) {
        const html = drawn(text);
        expect(html, "all of it").toContain(`>${renderToStaticMarkup(<>{text}</>)}</p>`);
        expect(still(html), `${height}: ${text}`).toBe(none);
        checked += 1;
      }
    }
    expect(checked).toBe(28);
  });

  it("a short one is in the last-tap line, which is no higher for it; a longer one lies over the time, where no key is", async () => {
    const { fromHost } = await mount();
    const drawn = (text: string, over: Partial<PhonePadProps> = {}) => renderToStaticMarkup(<PhonePad {...fromHost()} {...over} refusal={{ text, onDismiss: () => {} }} />);
    const words = (html: string) => classes(one(html, "data-role", "v3-rejection").tag);
    const [short, long] = [drawn(TWICE), drawn(WHY)];
    const line = (html: string) => html.slice(html.indexOf('data-role="phone-last"'));

    // Three lines of 15 px beside an Undo of 48, and never one more: see NOTICE_ON_LINE.
    expect(line(short)).toContain(TWICE);
    expect(words(short)).toEqual(expect.arrayContaining(["text-[13px]", "leading-[15px]"]));
    expect(short).not.toContain("phone-notice");

    expect(line(long)).not.toContain('role="alert"');
    const places = ['data-role="phone-clock-digits"', 'data-role="phone-notice"', 'data-role="phone-clock-toggle"'].map((part) => long.indexOf(part));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(classes(long.match(/<div data-role="phone-notice"[^>]*>/)![0])).toEqual(expect.arrayContaining(["absolute", "top-0", "min-h-full"]));
    for (const html of [short, long]) {
      expect(words(html).filter((name) => /clamp|truncate|overflow/.test(name)), "nothing cuts it").toEqual([]);
      const cross = one(html, "data-testid", "pad-rejection-dismiss").tag;
      expect(cross).toContain(`aria-label="${en("scorepad.rejection.dismiss")}"`);
      expect(classes(cross)).toContain("size-11");
    }

    // Once the match is over the line has the way back in it as well, and no room for words.
    const over = drawn(TWICE, { spec: { ...fromHost().spec!, result: "Nobody won" } });
    expect(line(over)).not.toContain('role="alert"');
    expect(one(over, "data-role", "v3-rejection").text).toBe(TWICE);
  });

  it("the server refuses a tap: it is said, the cross takes it away, and the next tap counts", async () => {
    const pad = await mount();
    pad.server.refusing = true;
    await pad.key("goal-home");
    await pass(5_000);
    expect(pad.html()).toContain(`${renderToStaticMarkup(<>{pad.fromHost().refusal!.text}</>)}</p>`);
    pad.server.refusing = false;
    await pad.tap("data-testid", "pad-rejection-dismiss");
    expect(pad.html()).not.toContain("v3-rejection");
    await pad.key("goal-home");
    await pass(5_000);
    expect(pad.server.standing()).toEqual([{ type: "football.goal", payload: { by: "H" } }]);
  });
});

describe("the words of the last tap", () => {
  const FACES = join(process.cwd(), "assets/fonts");
  const [GEIST, BARLOW] = [openFace(join(FACES, "Geist-Regular.ttf"), "Geist"), openFace(join(FACES, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed")];
  const WORDS = { en: messages, es: esUi, fr: frUi, nl: nlUi } as Record<"en" | "es" | "fr" | "nl", Record<string, string>>;
  const LANGUAGES = ["en", "es", "fr", "nl"] as const;
  type Language = (typeof LANGUAGES)[number];
  const inWords = (language: Language) => withSideWords((key, vars) => tRuntime(WORDS[language], key, vars), sideWordsFrom({ home: "Westbrook FC", away: "Eastfield United" }));
  const STARTED = foldFootball(CFG, [["core.start"]]);
  const PLAYERS = { s: ["Silva", "9"], h: ["Hughes", "10"], c: ["Costa", "6"], r: ["Reid", "4"], p: ["Park", "14"] } as const;
  const of = (part: 0 | 1) => Object.fromEntries(Object.entries(PLAYERS).map(([id, player]) => [id, player[part]]));
  const at = (elapsed: number) => ({ period: "H1", elapsed });
  const ENTRIES = {
    goal: ["football.goal", { by: "H", scorer: "s", assist: "h", at: at(1390) }],
    ownGoal: ["football.goal", { by: "A", scorer: "c", ownGoal: true, at: at(2825) }],
    card: ["football.card", { by: "H", color: "yellow", person: "r", at: at(2250) }],
    missedPenalty: ["football.penalty", { by: "A", taker: "p", outcome: "saved", at: at(990) }],
  } as const;
  /** The real skin's sentence, in its real words. */
  const said = (language: Language, entry: keyof typeof ENTRIES): string => {
    const t = inWords(language);
    const [type, payload] = ENTRIES[entry];
    const detail = (eventType: string, data: Payload) => resolvePad("football", t)!.activityDetail!({ t, eventType, payload: data, cfg: CFG, state: STARTED, personNames: of(0), shirtNumbers: of(1) });
    return buildTopRibbon([{ id: "e", seq: 1, type, payload, voids: null }], (id) => id, t, detail)!.text;
  };

  /** The px of one class on a screen this wide, where the class for a narrow screen wins. */
  const px = (tag: string, name: string, width: number): number => {
    const value = (prefix: string) => classes(tag).find((part) => part.startsWith(`${prefix}${name}-`))?.slice(prefix.length + name.length + 1);
    const found = (width < 360 ? value("[@media(max-width:359px)]:") : undefined) ?? value("");
    expect(found, `${name} in ${tag}`).toBeDefined();
    return found === "sm" ? 14 : found!.startsWith("[") ? Number(found!.slice(1, -3)) : 4 * Number(found);
  };
  const lineOf = (html: string) => {
    const row = html.slice(html.indexOf('<div data-role="phone-last"'));
    const tag = (pattern: RegExp) => row.match(pattern)?.[0] ?? null;
    return { row: tag(/^<div[^>]*>/)!, words: tag(/<p aria-live[^>]*>/)!, detail: tag(/<button[^>]*data-role="phone-add-detail"[^>]*>/), undo: tag(/<button[^>]*data-key="undo"[^>]*>/)! };
  };
  /** How many lines this text takes, in the letters and the room the markup gives it. Without kerning, which only makes it narrower. */
  const linesOf = (html: string, text: string, width: number, t: TFn): number => {
    const { row, words, detail, undo } = lineOf(html);
    const size = px(`class="${[...classes(words), ...classes(row)].join(" ")}"`, "text", width);
    const button = detail === null ? 0 : px(row, "gap", width) + Math.max(minContentWidth(BARLOW, t("pad.phone.addDetail"), 16), Math.min(textWidth(BARLOW, t("pad.phone.addDetail"), 16), px(detail, "max-w", width))) + 2 * px(detail, "px", width);
    const room = width - 2 * px(row, "px", width) - px(row, "gap", width) - px(undo, "w", width) - button;
    let [count, line] = [1, ""];
    for (const word of text.split(" ")) {
      const longer = line === "" ? word : `${line} ${word}`;
      if (textWidth(GEIST, longer, size) <= room) line = longer;
      else [count, line] = [count + 1, word];
    }
    return count;
  };
  const drawLine = async (language: Language) => {
    const { fromHost } = await mount();
    const t = inWords(language);
    return (last: string, held = false) => renderToStaticMarkup(<PhonePad {...fromHost()} t={t} last={last} {...(held ? { held: { id: "e" }, onAsk: () => {} } : {})} />);
  };

  it("beside Undo every one is whole on the narrowest phone, in four languages, and Undo's own word fits its key", async () => {
    const lines: number[] = [];
    for (const language of LANGUAGES) {
      const [draw, t] = [await drawLine(language), inWords(language)];
      for (const entry of Object.keys(ENTRIES) as (keyof typeof ENTRIES)[]) {
        const text = said(language, entry);
        const html = draw(text);
        const { words, undo } = lineOf(html);
        for (const width of [320, 360]) {
          lines.push(linesOf(html, text, width, t));
          expect(lines.at(-1), `${width}: ${text}`).toBeLessThanOrEqual(px(words, "line-clamp", width) / 4);
          expect(minContentWidth(BARLOW, t("history.undo"), 18), `${width}: ${language}`).toBeLessThanOrEqual(px(undo, "w", width) - 2 * px(undo, "px", width) - 3);
        }
      }
    }
    expect(lines).toHaveLength(32);
    expect(lines.filter((count) => count === 3).length, "rig: some need the third line").toBeGreaterThan(0);
  });

  it("the longest in Dutch keeps its end beside Add detail too: without it the goal is the other team's", async () => {
    const text = said("nl", "ownGoal");
    expect(text).toBe("Doelpunt vastgelegd — Westbrook FC · #6 Costa 45+3′ · eigen doelpunt");
    const html = (await drawLine("nl"))(text, true);
    expect(lineOf(html).detail, "rig: Add detail is there").not.toBeNull();
    expect([320, 360, 390].map((width) => linesOf(html, text, width, inWords("nl")))).toEqual([3, 3, 3]);
    expect(px(lineOf(html).words, "line-clamp", 320) / 4).toBe(3);
  });

  it("the line is 48 px with one, two and three lines of words, so no key moves", async () => {
    const [drawn, t] = [await drawLine("nl"), inWords("nl")];
    const lines = [t("pad.football.ribbon.clock"), `${t("pad.football.ribbon.goal")} — Westbrook FC`, said("nl", "ownGoal")];
    expect(lines.map((text) => linesOf(drawn(text, true), text, 320, t)), "rig").toEqual([1, 2, 3]);
    const pages = lines.map((text) => drawn(text, true).replace(`>${text}</p>`, "></p>"));
    expect(new Set(pages).size, "nothing else on the screen is drawn another way").toBe(1);
    const { row, words, undo } = lineOf(pages[0]!);
    expect([px(row, "h", 320), px(undo, "h", 320), (px(words, "line-clamp", 320) / 4) * px(words, "leading", 320)], "the row, Undo, the words").toEqual([48, 48, 48]);
  });
});

describe("what a key does", () => {
  it("a tile, a sheet, an entry and a pick each go their own way, and a key without a press is off", async () => {
    const pad = await mount();
    await pad.key("goal-away");
    await pass(400);
    expect(pad.sent()).toEqual([{ type: "football.goal", payload: { by: "A" } }]);
    expect(pad.off("data-key", "sub-home")).toBe(true);

    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", "shot");
    expect(pad.sheet(), "More closes on it").toBeNull();
    await pass(400);
    await pad.key("more");
    await pass(400);
    expect(pad.off("data-more", "later"), "a row that is off for now is there, and off").toBe(true);
    await pad.tap("data-more", "armband");
    await pass(400);
    expect(pad.sent().slice(1)).toEqual([{ type: "football.shot", payload: { by: "A", outcome: "missed" } }, { type: "football.goal", payload: { by: "A" } }]);

    await pad.key("yellow-home");
    expect(pad.sheet(), "the whole of it, with the team").toBe(`Yellow card, ${NAMES.home}`);
    await pad.confirm();
    await pass(400);
    expect(pad.sent().slice(3)).toEqual([{ type: "football.card", payload: { by: "H", color: "yellow" } }]);
    expect(all(pad.html(), "data-role", "phone-marks").map(({ text }) => text)).toEqual(["1 1 card", ""]);
  });

  it("a tile that is off for now is a key that is off, and one the skin has taken away too", async () => {
    const tiles = (change: (tile: TileSpec) => TileSpec[]) => ({ tiles: (view: PadHostView) => football().tiles(view).flatMap((tile) => (tile.id === "goal-home" ? change(tile) : [tile])) });
    const off = async (skin: SkinDefV3) => (await mount({ skin })).off("data-key", "goal-home");
    expect(await off(football())).toBe(false);
    for (const change of [{ disabled: true }, { offForLong: true }]) expect(await off(football(tiles((tile) => [{ ...tile, ...change } as TileSpec]))), JSON.stringify(change)).toBe(true);
    expect(await off(football(tiles(() => [])))).toBe(true);
  });

  it("a key of the bottom row that is off for now is in its place, and off", async () => {
    const { fromHost } = await mount();
    const spec = fromHost().spec!;
    const bottom = (press: PhoneBoardKey["press"]) => keyIn(renderToStaticMarkup(<PhonePad {...fromHost()} spec={{ ...spec, rows: [{ height: "action", keys: [{ board: key("end", { press }) }, { control: "more" }] }] }} />), "end").off;
    expect([bottom({ sheet: "late" }), bottom(null)]).toEqual([false, true]);
    expect(bottom({ sheet: "nowhere" }), "a sheet the pad does not have would open nothing").toBe(true);
  });

  it("a row of More and a key of the bottom row whose tile is off for good are not there; off for now, they are", async () => {
    const { fromHost } = await mount();
    const { spec, tiles } = fromHost();
    const press = { tile: "goal-home" };
    const drawn = (change: Partial<TileSpec> | null) => {
      const html = renderToStaticMarkup(
        <PhonePad
          {...fromHost()}
          openSheet={{ kind: "action" }}
          tiles={tiles.flatMap((tile) => (tile.id !== "goal-home" ? [tile] : change === null ? [] : [{ ...tile, ...change } as TileSpec]))}
          spec={{ ...spec!, more: [key("row", { press })], rows: [{ height: "action", keys: [{ board: key("end", { press }) }, { control: "more" }] }] }}
        />,
      );
      return [html.includes('data-more="row"'), html.includes('data-key="end"'), html.includes('data-key="goal-home"')];
    };
    expect([drawn({}), drawn({ disabled: true })]).toEqual([[true, true, true], [true, true, true]]);
    expect([drawn({ offForLong: true }), drawn(null)], "a column keeps its key's place").toEqual([[false, false, true], [false, false, true]]);
  });

  it("the key that opened a sheet goes off while it is open: the sheet keeps its name and is not a new one under the thumb", async () => {
    const skin = football({ phoneBoard: (view: PadHostView) => {
      const spec = boardFor(view);
      const { clock, columns } = spec.board as PhoneClockBoard;
      const once = (at: PhoneColumn): PhoneColumn => ({ ...at, small: at.small.map((small) => (small?.id === "yellow-home" && (view.state as FootballState).cards.length > 0 ? { ...small, press: null } : small)) });
      return { ...spec, board: { kind: "clock", clock, columns: [once(columns[0]), once(columns[1])] } };
    } });
    const pad = await mount({ skin });
    await pad.key("yellow-home");
    await pass(400);
    pad.server.theirs("football.card", { by: "A", color: "yellow" });
    await pad.refresh();
    expect(pad.off("data-key", "yellow-home"), "rig: the key is off").toBe(true);
    expect(pad.sheet()).toBe(`Yellow card, ${NAMES.home}`);
    await pad.tap("data-role", "sheet-confirm");
    await pass(400);
    expect(pad.sent()).toEqual([{ type: "football.card", payload: { by: "H", color: "yellow" } }]);
  });

  it("More: the board's rows in their order, then what nothing covers; what is covered or hidden is in neither, not even greyed", async () => {
    const pad = await mount();
    const bare = await mount({ skin: football({ phoneBoard: (view: PadHostView) => ({ ...boardFor(view), more: [], hidden: [], board: { ...(boardFor(view).board as PhoneClockBoard), columns: [column("home", { main: null, small: [] }), column("away", { main: null, small: [] })] }, rows: [] }) }) });
    await bare.key("more");
    const everything = bare.more();
    for (const id of ["goal-home", "goal-away", "card-home", "card-away", "sub-home", "sub-away", "retire-home", "retire-away", "period", "penalty"]) expect(everything.rows, `rig: ${id} is a tile now`).toContain(id);
    for (const type of ["football.shot", "football.sinbin.start"]) expect(everything.forms, `rig: ${type} is offered now`).toContain(type);

    await pad.key("more");
    const { rows, forms } = pad.more();
    expect(rows).toEqual(["shot", "armband", "late", "later", "penalty"]);
    expect(forms, "and the rest is still there").toEqual(["football.sinbin.end"]);
    expect(walk(pad.fromHost().moreList(() => {})).find((e) => e.type === ActionFormList)?.props).toMatchObject({ actions: pad.fromHost().moreActions });

    await pass(400);
    await pad.tap("data-more", "late");
    expect(pad.sheet(), "a row's sheet is called after the row, with its second line").toBe(`Late card / ${NAMES.away}`);
  });

  it("with nothing but the board's own rows there is still a way to them; without those, none", async () => {
    const { fromHost } = await mount();
    const key = (more: PhoneBoardSpec["more"]) => keyIn(renderToStaticMarkup(<PhonePad {...fromHost()} tiles={[]} moreActions={[]} spec={{ ...fromHost().spec!, more }} />), "more").off;
    expect([key(fromHost().spec!.more), key([])]).toEqual([false, true]);
  });
});

describe("a sheet only the phone has", () => {
  it("its entry has the time of the press on the key, however long the sheet is open", async () => {
    const pad = await mount();
    await pad.clock(65);
    await pad.key("yellow-away");
    await pass(5_000);
    expect(pad.face(), "rig: the clock ran on").toBe("1:10");
    await pad.confirm();
    await pass(400);
    expect(pad.sent().at(-1)).toEqual({ type: "football.card", payload: { by: "A", color: "yellow", at: { period: "H1", elapsed: 65 } } });
  });

  it.each(THEIRS)("another scorer's later %s comes first: the time is raised to it, or the entry would be refused", async (type, payload) => {
    const pad = await mount();
    await pad.clock(65);
    await pad.key("yellow-away");
    pad.server.theirs(type, { ...payload, at: { period: "H1", elapsed: 90 } });
    await pad.refresh();
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing().at(-1)).toEqual({ type: "football.card", payload: { by: "A", color: "yellow", at: { period: "H1", elapsed: 90 } } });
  });

  it.each(THEIRS)("once their %s is taken back, its time counts for nothing", async (type, payload) => {
    const pad = await mount();
    await pad.clock(65);
    await pad.key("yellow-away");
    const { id } = pad.server.theirs(type, { ...payload, at: { period: "H1", elapsed: 90 } });
    pad.server.takeBack(id);
    await pad.refresh();
    await pad.confirm();
    await pass(400);
    expect(pad.server.standing().at(-1)).toEqual({ type: "football.card", payload: { by: "A", color: "yellow", at: { period: "H1", elapsed: 65 } } });
  });

  it.each(THEIRS)("a whistle is taken back and their %s after it is not: no time in this period would be taken, so none is given and the clock is off", async (type, payload) => {
    const pad = await mount();
    await pad.clock(65);
    const whistle = pad.server.theirs("football.period", { phase: "HT", at: { period: "H1", elapsed: 90 } });
    const after = pad.server.theirs(type, { ...payload, at: { period: "H2", elapsed: 30 } });
    pad.server.takeBack(whistle.id);
    await pad.refresh();
    expect(pad.off("data-key", "clock")).toBe(true);
    await pad.key("yellow-away");
    await pad.confirm();
    await pass(400);
    await pad.key("goal-home");
    await pass(5_000);
    expect(pad.server.standing().slice(-2)).toEqual([{ type: "football.card", payload: { by: "A", color: "yellow" } }, { type: "football.goal", payload: { by: "H" } }]);
    expect(pad.server.standing(), "nothing was refused").toHaveLength(pad.sent().length + 1);

    pad.server.takeBack(after.id);
    await pad.refresh();
    expect(pad.off("data-key", "clock"), "and it is back with the last of them").toBe(false);
  });

  it.each(THEIRS)("the wide pad keeps to their %s as well: a tap is raised to it, and a correction stops there", async (type, payload) => {
    screen.mode = "wide";
    const { host, server, refresh } = await mountHost({ skin: football({ phoneBoard: undefined }) });
    const bar = () => propsOf(host.tree().find((e) => e.type === PadClockBar)!) as unknown as Parameters<typeof PadClockBar>[0];
    bar().onToggle();
    await pass(65_000);
    server.theirs(type, { ...payload, at: { period: "H1", elapsed: 90 } });
    await refresh();
    bar().onAdjust(-60);
    await pass(400);
    (propsOf(host.tree().find((e) => e.type === TileGrid)!).onAction as (action: TileSpec["action"]) => void)({ event: { type: "football.goal", payload: { by: "A" } } });
    await pass(5_000);
    expect(server.standing().slice(2)).toEqual([clockEntry("H1", 90, true), { type: "football.goal", payload: { by: "A", at: { period: "H1", elapsed: 90 } } }]);
    expect(server.posts, "each was taken").toHaveLength(3);
  });

  it("the period ends on another phone meanwhile: the question about its end closes, and a card is not put back into it", async () => {
    const pad = await mount();
    await pad.clock(65);
    await pad.key("end");
    expect(pad.sheet()).toBe("End the act");
    pad.server.theirs("football.period", { phase: "HT", at: { period: "H1", elapsed: 90 } });
    await pad.refresh();
    expect(pad.sheet(), "never the question about the next one").toBeNull();
    expect(pad.server.standing().filter(({ type }) => type === "football.period")).toHaveLength(1);

    const other = await mount();
    await other.clock(65);
    await other.key("yellow-away");
    other.server.theirs("football.period", { phase: "HT", at: { period: "H1", elapsed: 90 } });
    await other.refresh();
    await other.confirm();
    await pass(400);
    expect(other.server.standing().at(-1)).toEqual({ type: "football.card", payload: { by: "A", color: "yellow" } });
  });

  it("before the clock was ever started there is no time to give", async () => {
    const pad = await mount();
    await pad.key("yellow-home");
    await pass(5_000);
    await pad.confirm();
    await pass(400);
    expect(pad.sent()).toEqual([{ type: "football.card", payload: { by: "H", color: "yellow" } }]);
  });

  it("the wide pad does not know of it: its More offers the same entries with and without the phone's board", async () => {
    screen.mode = "wide";
    const offered = async (skin: SkinDefV3) => {
      const { host } = await mountHost({ skin });
      (propsOf(host.tree().find((e) => e.type === TileGrid)!).onOpenSheet as (key: string) => void)(MORE_SHEET_KEY);
      return (propsOf(host.tree().find((e) => e.type === ActionFormList)!).actions as { type: string }[]).map(({ type }) => type);
    };
    const shot = football({ phoneBoard: (view: PadHostView) => ({ ...boardFor(view), sheets: () => ({ shot: confirm("football.shot", { by: "A", outcome: "missed" }, undefined) }) }) });
    const without = await offered(football({ phoneBoard: undefined }));
    expect(without).toContain("football.shot");
    expect(await offered(shot)).toEqual(without);
  });
});

// A scorer starts the next period while it is still the break, sees it, and presses Undo. Football's own clock and its own rules, on both pads.
describe("a Start by mistake, taken back", () => {
  const FIRST: readonly Spec[] = [["core.start"]];
  const BREAK: readonly Spec[] = [["core.start"], ["football.clock", clockEntry("H1", 0, true).payload], ["football.period", { phase: "HT", at: { period: "H1", elapsed: 2_700 } }]];
  /** Either pad: what its clock shows, and its three buttons. */
  const padWithClock = async (mode: "phone" | "wide", opened: readonly Spec[]) => {
    screen.mode = mode;
    const { host, server, refresh } = await mountHost({ opened, skin: mode === "wide" ? football({ phoneBoard: undefined }) : football() });
    const phone = () => propsOf(host.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
    const bar = () => propsOf(host.tree().find((e) => e.type === PadClockBar)!) as unknown as Parameters<typeof PadClockBar>[0];
    await pass(1_000);
    return {
      server, refresh,
      shows: () => (mode === "phone" ? { running: phone().clock!.running, elapsed: phone().clock!.read().elapsed } : { running: bar().running, elapsed: bar().elapsed }),
      toggle: () => (mode === "phone" ? phone().clock!.onToggle() : bar().onToggle()),
      correct: (seconds: number) => (mode === "phone" ? phone().clock!.onCorrect(seconds) : bar().onAdjust(seconds)),
      undo: () => (mode === "phone" ? phone().onUndo!() : (propsOf(host.tree().find((e) => propsOf(e)["data-role"] === "v3-ribbon-undo")!).onClick as () => void)()),
      clocks: (period: string) => server.standing().filter(({ type, payload }) => type === "football.clock" && (payload.at as GameTimeStamp).period === period).map(({ payload }) => payload),
    };
  };
  type Pad = Awaited<ReturnType<typeof padWithClock>>;
  const STOPPED = { running: false, elapsed: 0 };

  const MOMENTS: [name: string, before: (pad: Pad) => void, after: (pad: Pad) => void][] = [
    ["once it is recorded", () => {}, () => {}],
    ["while it is on its way", (pad) => void (pad.server.answerMs = 3_000), () => {}],
    ["with no signal", (pad) => void (pad.server.offline = true), (pad) => void (pad.server.offline = false)],
  ];
  const ROWS = (["phone", "wide"] as const).flatMap((mode) => ([["the break", BREAK, "H2"], ["the kick-off", FIRST, "H1"]] as const).flatMap(([where, opened, period]) => MOMENTS.map((moment) => [mode, where, moment[0], opened, period, moment] as const)));
  it.each(ROWS)("on this pad (%s), at %s, %s: the clock stands at the start again, and the real Start counts from there", async (mode, _where, _when, opened, period, [, before, after]) => {
    const pad = await padWithClock(mode, opened);
    expect(pad.shows(), "rig").toEqual(STOPPED);
    before(pad);
    pad.toggle();
    await pass(2_000);
    expect(pad.shows(), "rig: it runs").toEqual({ running: true, elapsed: 2 });
    pad.undo();
    await pass(5_000);
    after(pad);
    await pass(60_000);
    expect(pad.shows()).toEqual(STOPPED);
    expect(pad.clocks(period)).toEqual([]);

    pad.toggle();
    await pass(10_000);
    expect(pad.shows()).toEqual({ running: true, elapsed: 10 });
    pad.toggle();
    await pass(5_000);
    expect(pad.clocks(period)).toEqual([clockEntry(period, 0, true).payload, clockEntry(period, 10, false).payload]);
  });

  it.each(["phone", "wide"] as const)("on a pad that only watches (%s): it stops there too, once it hears of it", async (mode) => {
    const pad = await padWithClock(mode, BREAK);
    const { id } = pad.server.theirs("football.clock", clockEntry("H2", 0, true).payload);
    await pad.refresh();
    await pass(30_000);
    expect(pad.shows(), "rig: it follows").toEqual({ running: true, elapsed: 30 });
    pad.server.takeBack(id);
    await pad.refresh();
    await pass(30_000);
    expect(pad.shows()).toEqual(STOPPED);
  });

  it("an entry of the same period stands: the clock stops at its time, not before it", async () => {
    const pad = await padWithClock("phone", BREAK);
    const { id } = pad.server.theirs("football.clock", clockEntry("H2", 0, true).payload);
    pad.server.theirs("football.goal", { by: "A", at: { period: "H2", elapsed: 40 } });
    await pad.refresh();
    await pass(50_000);
    expect(pad.shows(), "rig: it follows").toEqual({ running: true, elapsed: 50 });
    pad.server.takeBack(id);
    await pad.refresh();
    await pass(30_000);
    expect(pad.shows()).toEqual({ running: false, elapsed: 40 });
  });

  it("a Start after a Pause, taken back: the Pause stands, as before", async () => {
    const pad = await padWithClock("phone", FIRST);
    pad.toggle();
    await pass(65_000);
    pad.toggle();
    await pass(5_000);
    pad.toggle();
    await pass(5_000);
    expect(pad.shows(), "rig").toEqual({ running: true, elapsed: 70 });
    pad.undo();
    await pass(30_000);
    expect(pad.shows()).toEqual({ running: false, elapsed: 65 });
  });

  // The other side of the rule. The entry changes its id on the way and can come back by three ways: at no draw may the pad take it for gone.
  describe("a Start that stands, from the queue into the ledger", () => {
    const nextRead = async (pad: Pad) => {
      const before = pad.server.reads;
      for (let i = 0; i < 40 && pad.server.reads === before; i += 1) await pass(500);
      expect(pad.server.reads, "rig: a read has just left").toBe(before + 1);
    };
    const JOURNEYS: [name: string, before: (pad: Pad) => Promise<void>, meanwhile: (pad: Pad) => Promise<void>][] = [
      ["sent and acknowledged", async () => {}, async () => {}],
      ["the page brings it before the answer", async () => {}, async (pad) => pad.refresh()],
      ["the pad's own read brings it before the answer", async (pad) => ((pad.server.readMs = 1_000), nextRead(pad)), async () => {}],
      ["the page brings it after the answer", async () => {}, async (pad) => (await pass(4_000), pad.refresh())],
      ["the pad's own read brings it after the answer", async () => {}, async (pad) => (await pass(4_000), nextRead(pad))],
      ["it waits for a signal", async (pad) => void (pad.server.offline = true), async (pad) => (await pass(4_000), void (pad.server.offline = false))],
    ];
    it.each((["phone", "wide"] as const).flatMap((mode) => JOURNEYS.map((journey) => [mode, journey[0], journey] as const)))("the clock runs on at every draw (%s): %s", async (mode, _name, [, before, meanwhile]) => {
      const pad = await padWithClock(mode, BREAK);
      pad.server.answerMs = 3_000;
      await before(pad);
      const started = Date.now();
      seats.length = 0;
      pad.toggle();
      await pass(1_500);
      await meanwhile(pad);
      await pass(30_000);
      const drawn = seats.slice(seats.findIndex(({ clock }) => clock?.running === true)); // from the first draw with the clock running
      const wrong = drawn.filter(({ now, clock }) => clock === null || !clock.running || clock.elapsed !== Math.floor((now - started) / 1_000));
      expect(wrong).toEqual([]);
      expect(drawn.length, "draws looked at").toBeGreaterThan(50);
      expect(pad.clocks("H2"), "rig: it is there, once").toEqual([clockEntry("H2", 0, true).payload]);
    });
  });
});

describe("correct the clock, on the pad", () => {
  const open = async (pad: Awaited<ReturnType<typeof mount>>) => {
    await pad.key("more");
    await pass(400);
    await pad.tap("data-more", "clock");
    await pass(400);
  };

  it("one entry with the sum, sent on Done; the time in the sheet is the board's and runs on; Cancel sends none", async () => {
    const pad = await mount();
    await pad.clock(100);
    await open(pad);
    expect([pad.sheet(), pad.face()]).toEqual([en("scorepad.clock.adjust"), pad.corrected()]);
    const from = pad.fromHost().clock!.read().elapsed;
    await pad.tap("data-step", "-60");
    await pad.tap("data-step", "10");
    await pass(5_000);
    expect(pad.corrected()).toBe(`0:${from - 50 + 5}`);
    expect(pad.sent(), "not before Done").toHaveLength(1);
    await pad.tap("data-role", "phone-clock-done");
    await pass(0);
    expect([pad.sheet(), pad.face(), pad.sent().slice(1)]).toEqual([null, `0:${from - 45}`, [clockEntry("H1", from - 45, true)]]);

    await pass(400);
    await open(pad);
    await pad.tap("data-step", "60");
    await pad.tap("data-role", "phone-clock-cancel");
    await pass(400);
    expect([pad.sheet(), pad.sent().length]).toEqual([null, 2]);
  });

  it.each(THEIRS)("never past another scorer's %s: a step back that would be refused is not offered, the sheet says why, and what it does offer is taken", async (type, payload) => {
    const pad = await mount();
    await pad.clock(100);
    pad.server.theirs(type, { ...payload, at: { period: "H1", elapsed: 95 } });
    await pad.refresh();
    await open(pad);
    expect([pad.off("data-step", "-60"), pad.off("data-step", "-10"), pad.off("data-step", "10")]).toEqual([true, true, false]);
    expect(pad.saysWhy()).toBe("Something was recorded at 1:35");
    await pass(9_000);
    await pad.tap("data-step", "-10");
    await pad.tap("data-role", "phone-clock-done");
    await pass(400);
    const last = pad.sent().at(-1)!.payload as { at: GameTimeStamp };
    expect(last.at.elapsed, "rig: the step was one that counts").toBeLessThan(105);
    expect(pad.server.standing().at(-1)).toEqual(clockEntry("H1", last.at.elapsed, true));
  });

  it("not offered before this period's clock was started, nor once it is over; the period's end closes it", async () => {
    const pad = await mount();
    const offered = async () => {
      await pad.key("more");
      await pass(400);
      const there = pad.has("data-more", "clock");
      await pad.key("clock"); // under the sheet, so nothing
      pad.fromHost().onCloseSheet();
      await pass(400);
      return there;
    };
    expect(await offered()).toBe(false);
    await pad.clock(65);
    expect(await offered()).toBe(true);
    await open(pad);
    expect(pad.sheet()).toBe(en("scorepad.clock.adjust"));
    pad.server.theirs("football.period", { phase: "HT", at: { period: "H1", elapsed: 90 } });
    await pad.refresh();
    expect(pad.sheet(), "it was for the period that is over").toBeNull();
    await pass(400);
    expect(await offered()).toBe(false);
    await pad.clock(5);
    expect(pad.sheet(), "and does not come back by itself").toBeNull();
  });

  it("a phone that hears of the end of the period and of the next one's start together closes it too", async () => {
    const pad = await mount();
    await pad.clock(65);
    await open(pad);
    pad.server.theirs("football.period", { phase: "HT", at: { period: "H1", elapsed: 90 } });
    pad.server.theirs("football.clock", { at: { period: "H2", elapsed: 0 }, running: true });
    await pad.refresh();
    expect(one(pad.html(), "data-role", "phone-clock-toggle").text, "rig: the next period's clock runs").toBe("Hold it");
    expect(pad.sheet()).toBeNull();
  });

  it("another sport's clock is put right the same way, under that sport's own entry", async () => {
    const cfg = periodCfg(icehockey);
    const board = (view: PadHostView): PhoneBoardSpec => ({
      board: boardOf({ started: view.clockAt !== undefined }, { main: null, small: [] }, { main: null, small: [] }),
      rows: [{ height: "action", keys: [{ control: "more" }] }], undo: "line", question: null, extraActions: [], players: null, result: null,
    });
    const skin = { ...resolvePad("icehockey", en), phoneBoard: board } as SkinDefV3;
    const pad = await mount({ sport: "icehockey", skin, cfg, lineups: periodLineups(icehockey, cfg) });
    await pad.clock(100);
    await open(pad);
    await pad.tap("data-step", "-10");
    await pad.tap("data-role", "phone-clock-done");
    await pass(0);
    const { elapsed } = pad.fromHost().clock!.read();
    expect(elapsed, "rig: some time has passed").toBeGreaterThan(80);
    expect(pad.sent().slice(1)).toEqual([{ type: "icehockey.clock", payload: { at: { period: expect.any(String), elapsed }, running: true } }]);
  });
});
