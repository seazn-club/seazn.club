// The question that opens by itself after an entry, through the REAL host: queue, holds, transport, fold, corrections. The skin is a small one with two
// questions of its own over a real sport's engine, and the server below folds every entry with that engine too, so nothing is recorded here that the
// product would refuse. A press goes the way a finger's does: through the glass, then the sheet's guard, then the button.
//
// Neither the host nor the sheet asks which sport it is. The first sequence runs on two sports; the rest on one, because only the skin differs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import { HOLD_MS } from "../../../queue";
import type { QueueStore } from "../../../queue-store";
import { deviceLinkTransport } from "../../../transport";
import { summaryHeadline } from "../../../view-model";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { icehockey, lineupsFor as periodLineups, periodCfg } from "../../__tests__/_period-fold";
import { ActivityPanel } from "../../activity";
import { DetailDock, type DockStore } from "../../detail-dock";
import { TileGrid } from "../../tile-grid";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import type { PadHostView, SkinDefV3, TileSpec } from "../../types";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { TapGuard } from "../tap-guard";
import type { PhoneBoardSpec, PhoneFollowUp } from "../types";
import { OWN_ENTRIES_MAX, ownEntriesKey } from "../own-entries";
import { envelopeOf, ledger, type Payload, type Spec } from "./_ledger";

/** `writeMs`: how long the phone's storage takes to write an entry. `full`: it cannot. `mode`: which pad the screen has room for. */
const storage = vi.hoisted(() => ({ writeMs: 0, full: false, stores: new Map<string, unknown>(), local: new Map<string, string>(), mode: "phone" as "phone" | null }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => storage.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../queue-store")>();
  const slow = (store: QueueStore): QueueStore => ({
    ...store,
    put: async (e) => {
      if (storage.full) throw new Error("QuotaExceededError");
      if (storage.writeMs > 0) await new Promise((resolve) => setTimeout(resolve, storage.writeMs));
      return store.put(e);
    },
  });
  const stores = storage.stores as Map<string, QueueStore>;
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, slow(actual.memoryQueueStore())), stores.get(name)!) };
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

const en = (key: MessageKey, params?: Record<string, string | number>) => tRuntime(messages, key, params);
// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The page.

const drawn = new Set<() => void>();
const draw = () => drawn.forEach((f) => f());
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(0);
  draw();
  await vi.advanceTimersByTimeAsync(ms);
  draw();
};
const now = () => performance.now();
const undo: (() => void)[] = [];
let page: { press: (madeAt: number, handler: () => void) => void; focus: () => void; closing: () => void; hidden: (is: boolean) => void };
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers();
  const localStorage = { getItem: (key: string) => storage.local.get(key) ?? null, setItem: (key: string, value: string) => void storage.local.set(key, value) };
  const win = Object.assign(new EventTarget(), { event: undefined as Event | undefined, localStorage });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible", querySelectorAll: () => [] }));
  const fire = (type: string, stamp: number, handler: () => void = () => {}) => {
    const event = new Event(type);
    Object.defineProperties(event, { timeStamp: { value: stamp }, detail: { value: 1 }, pointerId: { value: n } });
    win.event = event;
    win.dispatchEvent(event);
    handler();
    win.event = undefined;
  };
  page = {
    press(madeAt, handler) {
      n += 1;
      fire("pointerup", madeAt);
      fire("click", madeAt, handler);
      draw();
    },
    focus: () => void win.dispatchEvent(new Event("focus")),
    /** The browser closes the page, or puts it away for its Back. */
    closing: () => void win.dispatchEvent(new Event("pagehide")),
    /** Another tab, another app, or the phone locked. */
    hidden(is) {
      Object.assign(document, { visibilityState: is ? "hidden" : "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      draw();
    },
  };
  await pass(10_000); // a page that has been open for a while, so no press falls at the clock's zero
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  drawn.clear();
  storage.writeMs = 0;
  storage.full = false;
  storage.mode = "phone";
  storage.local.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The skin: a goal asks who scored, then who assisted; a kick asks who took it.

const WHO = "Who scored?";
const HELP = "Who assisted?";
const TAKER = "Who took it?";
interface Sport {
  key: string;
  cfg: unknown;
  lineups: LineupPair;
  goal: string;
  scored: (payload: Payload, id: string) => Payload;
  assisted: (payload: Payload, id: string) => Payload;
}
const FOOTBALL: Sport = {
  key: "football",
  cfg: footballCfg(),
  lineups: lineupsFor(footballCfg()),
  goal: "football.goal",
  scored: (payload, scorer) => ({ ...payload, scorer }),
  assisted: (payload, assist) => ({ ...payload, assist }),
};
const HOCKEY: Sport = {
  key: "icehockey",
  cfg: periodCfg(icehockey),
  lineups: periodLineups(icehockey, periodCfg(icehockey)),
  goal: "icehockey.goal",
  scored: (payload, person) => ({ ...payload, person }),
  assisted: (payload, id) => ({ ...payload, assists: [id] }),
};
const starters = ({ lineups }: Sport, side: "home" | "away") => lineups[side].slots.filter(({ slot }) => slot !== "bench").map(({ personId }) => personId);

function followUpOf(sport: Sport) {
  const row = (id: string, answer: (payload: Payload, id: string) => Payload) => ({ id, label: `Name of ${id}`, answer: (payload: Payload) => answer(payload, id) });
  return (type: string, view: PadHostView, payload: Payload): PhoneFollowUp | null => {
    const side = payload.by === sport.lineups.home.entrantId ? "home" : "away";
    const people = view.squads[side].members.map(({ personId }) => personId);
    if (type === "football.shootout.kick" && payload.person === undefined) {
      return { id: "taker", title: TAKER, note: null, switches: [], groups: [{ rows: people.map((id) => row(id, (p, person) => ({ ...p, person }))) }], skip: "Don't know" };
    }
    if (type !== sport.goal) return null;
    if (!("scorer" in payload) && !("person" in payload)) {
      const penalty = (p: Payload): Payload => {
        const { penalty: on, ...rest } = p;
        return on === true ? rest : { ...rest, penalty: true };
      };
      return {
        id: "who", title: WHO, note: "The goal is recorded.", skip: "Don't know",
        switches: [{ id: "penalty", label: "Penalty", on: payload.penalty === true, answer: penalty }],
        groups: [{ rows: people.map((id) => row(id, sport.scored)) }],
      };
    }
    if ("assist" in payload || "assists" in payload) return null;
    return { id: "help", title: HELP, note: null, switches: [], groups: [{ rows: people.map((id) => row(id, sport.assisted)) }], skip: "No assist" };
  };
}

const tile = (id: string, type: string, payload: Payload): TileSpec =>
  ({ id, label: "history.undo", labelText: id, kind: "primary", phases: ["live", "final"], action: { event: { type, payload } } }) as TileSpec;
const RESULT = "Riverside won";
function skinOf(sport: Sport, over: Partial<SkinDefV3> = {}): SkinDefV3 {
  const engine = builtinModules.find((m) => m.key === sport.key)!;
  const { home, away } = sport.lineups;
  const tiles = [tile("goal-home", sport.goal, { by: home.entrantId }), tile("goal-away", sport.goal, { by: away.entrantId }), tile("kick-home", "football.shootout.kick", { by: home.entrantId, scored: true }), tile("spare", sport.goal, { by: away.entrantId })];
  const phoneBoard = (view: PadHostView): PhoneBoardSpec => ({
    board: { kind: "innings", title: "", big: summaryHeadline(view.summary) ?? "", bigNote: "", lines: [], people: [], strip: null, previous: null, facts: [], notice: null },
    rows: [{ height: "action", keys: [{ tile: "goal-home", look: "plain" }, { tile: "goal-away", look: "plain" }, { tile: "kick-home", look: "plain" }, { tile: "penalty", look: "plain" }] }, { height: "action", keys: [{ control: "undo" }, { control: "more" }] }],
    undo: "key", question: null, extraActions: [], players: null,
    result: engine.outcome(view.state as never) === null ? null : RESULT,
  });
  return { ...resolvePad(sport.key, (key, vars) => en(key as MessageKey, vars)), tiles: () => tiles, dock: () => null, phoneBoard, phoneFollowUp: followUpOf(sport), ...over } as SkinDefV3;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The pad.

/** The parts of the sheet with no state of their own, drawn as the page draws them. */
const PLAIN = ["FollowUpSheet", "QuestionTitle"];
const deep = (node: ReactNode): ReactElement[] =>
  walk(node).flatMap((e) => (typeof e.type === "function" && PLAIN.includes(e.type.name) ? deep((e.type as (props: unknown) => ReactNode)(e.props)) : [e]));

interface Opened {
  sport?: Sport;
  cfg?: unknown;
  opened?: readonly Spec[];
  skin?: Partial<SkinDefV3>;
  /** The same match again, on the same phone or on another one. */
  match?: { server: ReturnType<typeof ledger>; queueDbName: string };
}
async function mount({ sport = FOOTBALL, cfg = sport.cfg, opened = [["core.start"]], skin = {}, match }: Opened = {}) {
  const engine = resolveModuleClient(sport.key, builtinModules.find((m) => m.key === sport.key)!.version);
  const server = match?.server ?? ledger(engine, cfg, sport.lineups, opened);
  const queueDbName = match?.queueDbName ?? `follow-up-${++n}`;
  let events: readonly EventEnvelope[] = [];
  const props: PadHostV3Props = {
    module: engine, cfg, stageKind: null, canOrganise: false, entrantNames: { home: "Riverside", away: "Summit" }, sideWords: {}, fixtureId: "fx-1", lineups: sport.lineups,
    identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn: server.fetchFn }), entitlements: {},
    initialEvents: server.rows.map(envelopeOf), queueDbName, skin: skinOf(sport, skin), auth: { kind: "device_link", token: "dl_secret" },
    phone: { open: true, onBack: () => {} }, onEvents: (list) => void (events = list),
  };
  const host = renderIsland(PadHostV3, props, undefined, { clientMount: true });
  const fromHost = () => propsOf(host.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const pad = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, fromHost());
  const find = (type: unknown) => pad.tree().find((e) => e.type === type);
  // What stands between a finger and the sheet: the glass, new for every new screen, and the sheet's own guard.
  let glass: { key: string | null; pane: ReturnType<typeof renderIsland<object>> } | null = null;
  let sheet: ReturnType<typeof renderIsland<Parameters<typeof PhoneSheet>[0]>> | null = null;
  const cover = () => {
    pad.rerender(fromHost());
    const { key } = find(TapGuard)!;
    if (glass?.key !== key) {
      glass?.pane.unmount();
      glass = { key, pane: renderIsland(TapGuard as (p: object) => ReactNode, {}) };
    }
    const el = find(PhoneSheet);
    if (el === undefined) sheet = (sheet?.unmount(), null);
    else if (sheet === null) sheet = renderIsland(PhoneSheet, el.props as Parameters<typeof PhoneSheet>[0]);
    else sheet.rerender(el.props as Parameters<typeof PhoneSheet>[0]);
  };
  cover();
  drawn.add(cover);
  const leave = () => (drawn.delete(cover), host.unmount(), pad.unmount(), glass?.pane.unmount(), sheet?.unmount());
  undo.push(leave);
  await pass(400);

  const button = (attribute: string, value: string) => deep(pad.tree()[0]).find((e) => e.type === "button" && propsOf(e)[attribute] === value);
  const press = (attribute: string, value: string) => () => {
    if (glass!.pane.tree().length > 0) return;
    if (sheet !== null) {
      let stopped = false;
      (propsOf(sheet.tree()[0]!).onClickCapture as (event: object) => void)({ preventDefault() {}, stopPropagation: () => void (stopped = true) });
      if (stopped) return;
    }
    const el = button(attribute, value);
    expect(el, `rig: ${value} is on the screen`).toBeDefined();
    if (propsOf(el!).disabled !== true) (propsOf(el!).onClick as () => void)();
  };
  /** A finger on a button of the pad, made and handled now. */
  const tap = (attribute: string, value: string) => page.press(now(), press(attribute, value));
  const queue = () => (storage.stores.get(queueDbName) as QueueStore).list();
  const stands = () => events.filter((e) => e.type !== "core.void" && !events.some((v) => v.voids === e.id)).slice(opened.length);
  return {
    server,
    queue,
    /** The page is loaded again, or the link is opened on another phone, which remembers nothing of this one. */
    async again(on: "this phone" | "another phone") {
      undo.splice(undo.indexOf(leave), 1);
      leave();
      if (on === "another phone") storage.local.clear();
      return mount({ sport, cfg, opened, skin, match: { server, queueDbName: on === "this phone" ? queueDbName : `follow-up-${++n}` } });
    },
    press,
    key: (id: string) => tap("data-key", id),
    answer: (id: string) => tap("data-answer", id),
    flip: (id: string) => tap("data-switch", id),
    step: (to: "less" | "more") => tap("data-step", to),
    add: () => tap("data-role", "phone-follow-up-adds"),
    skip: () => tap("data-role", "phone-follow-up-skip"),
    undo: () => tap("data-role", "phone-follow-up-undo"),
    more: () => tap("data-role", "phone-follow-up-more"),
    addDetail: () => tap("data-role", "phone-add-detail"),
    outside: () => page.press(now(), propsOf(find(PhoneSheet)!).onDismiss as () => void),
    /** The title of the question that is open, or null. */
    asks: () => (deep(pad.tree()[0]).some((e) => propsOf(e)["data-role"] === "phone-follow-up") ? (propsOf(find(PhoneSheet)!).title as string) : null),
    sheet: () => (find(PhoneSheet) === undefined ? null : (propsOf(find(PhoneSheet)!).title as string)),
    has: (attribute: string, value: string) => button(attribute, value) !== undefined,
    dialog: () => propsOf(sheet!.tree().find((e) => propsOf(e).role === "dialog")!),
    /** Which list the sheet scrolls: another key is another one, at its top. */
    list: () => sheet!.tree().find((e) => String(propsOf(e).className).includes("overflow-y-auto"))!.key,
    on: (id: string) => propsOf(button("data-switch", id)!)["aria-checked"],
    /** What the board says the score is, and the result over it. */
    board: () => ({ score: (fromHost().spec!.board as { big: string }).big, result: fromHost().spec!.result }),
    /** What counts on this phone's own copy of the match, beyond what it opened with. */
    mine: () => stands().map((e) => e.payload as Payload),
    refusal: () => fromHost().refusal?.text ?? null,
    /** What the bar says of the queue, and the last-tap line. */
    says: () => ({ sync: fromHost().sync.short, last: fromHost().last }),
    /** The page hands the pad the server's list again, as it does when another scorer has recorded something. */
    async refresh() {
      props.initialEvents = server.rows.map(envelopeOf);
      host.rerender({ ...props });
      await pass(0);
    },
    /** Start or stop the pad's clock. */
    clock: () => page.press(now(), () => fromHost().clock!.onToggle()),
    /** The pad is closed, by its Back or the browser's. The host stays on the page. What it says there, or null. */
    async back() {
      drawn.delete(cover);
      props.phone = { open: false, onBack: () => {} };
      host.rerender({ ...props });
      await pass(0);
      return () => (host.tree()[0] === undefined ? null : textOf(host.tree()[0]!));
    },
    async reopened() {
      props.phone = { open: true, onBack: () => {} };
      host.rerender({ ...props });
      cover();
      drawn.add(cover);
      await pass(400);
    },
    /** A link inside the app: the pad is gone from the page, and the page lives. */
    gone() {
      undo.splice(undo.indexOf(leave), 1);
      leave();
    },
    /** The phone is turned, and the screen has room for the wide pad. */
    async turn() {
      drawn.delete(cover);
      storage.mode = null;
      host.rerender({ ...props });
      await pass(0);
      return host;
    },
    openActivity: () => (propsOf(deep(pad.tree()[0]).find((e) => propsOf(e).onActivity !== undefined)!).onActivity as () => void)(),
    amend: (id: string) => page.press(now(), () => (propsOf(find(ActivityPanel)!).onAmend as (id: string) => void)(id)),
    /** What the list of entries says of a row like this one: "Partial". */
    unfinished: (type: string, payload: Payload) => {
      const list = fromHost().activity!(() => {}) as ReactElement<{ isPartial: (type: string, payload: Payload) => boolean }>;
      return list.props.isPartial(type, payload);
    },
    /** The pad with other props than the host's, drawn once. */
    markup: (over: Partial<PhonePadProps> = {}) => {
      const other = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, { ...fromHost(), ...over });
      undo.push(() => other.unmount());
      return deep(other.tree()[0]);
    },
  };
}

/** The board's score after these entries, from the engine. */
const scoreAfter = (sport: Sport, specs: readonly Spec[], cfg = sport.cfg) => {
  const engine = builtinModules.find((m) => m.key === sport.key)!;
  const rows = specs.map(([type, payload], i) => ({ id: `x-${i}`, fixtureId: "fx-1", seq: i + 1, type, payload: payload ?? {}, recordedAt: "2026-12-24T10:00:00.000Z", recordedBy: null }));
  return summaryHeadline(engine.summary(foldMatch(engine, cfg, sport.lineups, rows) as never));
};
const [SCORER, HELPER, OTHER] = starters(FOOTBALL, "home") as [string, string, string];
const [THEIR_SCORER] = starters(FOOTBALL, "away") as [string];
const GOAL = { by: "H" };
/** A dock that asks for the scorer: a goal without one can be put right in the activity. */
const NOBODY_NAMED: SkinDefV3["dock"] = (_type, _view, payload) => ({ title: "", chips: payload?.scorer === undefined ? [{ id: "s", label: "history.undo", mutate: (p) => ({ ...p, scorer: SCORER }) }] : [] });

describe.each([FOOTBALL, HOCKEY])("a goal and its two questions: $key", (sport) => {
  const [scorer, helper] = starters(sport, "home") as [string, string];
  const goal = { by: sport.lineups.home.entrantId };

  it("the goal counts before anything is answered; an answer starts the hold again; the last one sends it at once, with both", async () => {
    const pad = await mount({ sport });
    expect(pad.board().score).toBe(scoreAfter(sport, [["core.start"]]));
    pad.key("goal-home");
    await pass(0);
    expect(pad.asks()).toBe(WHO);
    expect((await pad.queue()).map((e) => e.payload)).toEqual([expect.objectContaining(goal)]);
    expect(pad.board().score).toBe(scoreAfter(sport, [["core.start"], [sport.goal, goal]]));
    expect(pad.board().score, "rig: a goal moves the score").not.toBe(scoreAfter(sport, [["core.start"]]));

    await pass(8_000);
    pad.answer(scorer);
    await pass(0);
    expect([pad.asks(), pad.server.posts.length]).toEqual([HELP, 0]);
    await pass(8_000); // 16 s from the goal, 8 s from the answer
    expect(pad.server.posts, "still on hold").toEqual([]);

    pad.answer(helper);
    await pass(0);
    expect(pad.asks()).toBeNull();
    expect(pad.server.posts.map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: sport.goal, payload: expect.objectContaining(sport.assisted(sport.scored(goal, scorer), helper)) }]);
    await pass(60_000);
    expect(pad.server.posts, "once").toHaveLength(1);
    expect(pad.refusal()).toBeNull();
  });
});

describe("the question's other ways out", () => {
  it("skip sends the goal at once, as it stands: at the first question, and at the second with the first answer", async () => {
    const first = await mount();
    first.key("goal-home");
    await pass(400);
    first.skip();
    await pass(0);
    expect([first.asks(), first.server.posts.map((p) => p.payload)]).toEqual([null, [expect.objectContaining(GOAL)]]);
    expect(first.server.posts[0]!.payload).not.toHaveProperty("scorer");

    const second = await mount();
    second.key("goal-home");
    await pass(400);
    second.answer(SCORER);
    await pass(400);
    second.skip();
    await pass(0);
    expect([second.asks(), second.server.posts.map((p) => p.payload)]).toEqual([null, [expect.objectContaining({ ...GOAL, scorer: SCORER })]]);
    expect(second.server.posts[0]!.payload).not.toHaveProperty("assist");
  });

  it("a tap outside leaves the goal on hold, and Add detail opens the same question; with the hold gone Add detail is too", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    pad.outside();
    await pass(400);
    expect([pad.sheet(), pad.server.posts.length, (await pad.queue()).length]).toEqual([null, 0, 1]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks(), "where it was left").toBe(HELP);
    pad.outside();
    await pass(HOLD_MS);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ ...GOAL, scorer: SCORER })]);
    expect([pad.has("data-role", "phone-add-detail"), pad.asks()]).toEqual([false, null]);
  });

  it("More closes the question and opens More; the goal stays on hold, and its hold runs on", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(4_000);
    pad.more();
    await pass(400);
    expect([pad.asks(), pad.sheet()]).toEqual([null, en("pad.host.moreTitle")]);
    expect(pad.has("data-more", "spare"), "rig: a tile that is no key is in More").toBe(true);
    await pass(5_000);
    expect(pad.server.posts, "9.4 s").toEqual([]);
    await pass(600);
    expect(pad.server.posts, "10 s").toHaveLength(1);
    pad.outside();
    await pass(400);
    expect(pad.sheet(), "it does not come back once More is closed").toBeNull();
  });

  it("nothing in More: no link", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    const links = (over: Partial<PhonePadProps>) => pad.markup(over).filter((e) => propsOf(e)["data-role"] === "phone-follow-up-more").length;
    expect([links({}), links({ moreActions: [], tiles: [] })]).toEqual([1, 0]);
  });

  it("a switch goes both ways and the question stays: on, then off, and the goal is what it was", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    const before = (await pad.queue())[0]!.payload;
    pad.flip("penalty");
    await pass(400);
    expect([pad.asks(), pad.on("penalty"), (await pad.queue())[0]!.payload]).toEqual([WHO, true, { ...(before as Payload), penalty: true }]);
    pad.flip("penalty");
    await pass(400);
    expect([pad.asks(), pad.on("penalty"), (await pad.queue())[0]!.payload]).toEqual([WHO, false, before]);
  });
});

describe("Undo in the question takes the goal back", () => {
  it("while it is on hold: nothing was sent, and the question closes", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    pad.undo();
    await pass(HOLD_MS * 4);
    expect([pad.asks(), pad.mine(), pad.server.posts, await pad.queue()]).toEqual([null, [], [], []]);
  });

  it("after it was sent: it is voided, and the question closes", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    expect([pad.asks(), pad.server.posts.length], "rig: sent, and still asked").toEqual([WHO, 1]);
    pad.undo();
    await pass(400);
    expect([pad.asks(), pad.mine(), pad.server.standing()]).toEqual([null, [], []]);
    expect(pad.server.posts.map((p) => p.type)).toEqual(["football.goal", "core.void"]);
  });

  // The scorer cannot see that the hold ran out. The answer is part of the goal, before that and after it.
  it.each([
    ["in the next question", async () => {}],
    ["on the pad, with the question closed", async (pad: Awaited<ReturnType<typeof mount>>) => (pad.outside(), await pass(400))],
  ])("after a late answer: the goal goes, not the answer alone: %s", async (_name, first) => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.mine()], "rig").toEqual([HELP, [expect.objectContaining({ scorer: SCORER })]]);
    await first(pad);
    if (pad.asks() === null) pad.key("undo");
    else pad.undo();
    await pass(400);
    expect([pad.asks(), pad.mine(), pad.board().score]).toEqual([null, [], scoreAfter(FOOTBALL, [["core.start"]])]);
    expect(pad.server.standing(), "for everybody, at once").toEqual([]);
    await pass(HOLD_MS * 4);
    expect([pad.server.standing(), pad.refusal(), await pad.queue()]).toEqual([[], null, []]);
  });
});

describe("the hold runs out with the question open", () => {
  it("the goal is sent and the question stays; an answer then corrects it, once, by the server's id", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([WHO, [expect.objectContaining(GOAL)]]);
    expect(pad.server.posts[0]!.payload).not.toHaveProperty("scorer");
    const sent = pad.server.rows.at(-1)!.id;

    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.server.posts.length, pad.mine()]).toEqual([HELP, 1, [expect.objectContaining({ scorer: SCORER })]]);
    pad.answer(HELPER);
    await pass(0);
    expect(pad.asks()).toBeNull();
    await pass(HOLD_MS * 4);
    expect(pad.server.posts.slice(1).map((p) => [p.type, p.replaces_event_id, p.payload])).toEqual([["football.goal", sent, expect.objectContaining({ ...GOAL, scorer: SCORER, assist: HELPER })]]);
    expect(pad.server.standing()).toHaveLength(1);
    expect(pad.refusal()).toBeNull();
  });

  it("and it can run out again after a late answer: the next one corrects the correction", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    pad.answer(SCORER);
    await pass(HOLD_MS + 400);
    expect([pad.asks(), pad.server.posts.length]).toEqual([HELP, 2]);
    pad.answer(HELPER);
    await pass(HOLD_MS + 400);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: SCORER, assist: HELPER })]);
    expect([pad.server.posts.length, pad.asks(), pad.refusal()]).toEqual([3, null, null]);
  });

  it("skip then sends nothing more", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    pad.skip();
    await pass(HOLD_MS * 4);
    expect([pad.asks(), pad.server.posts.length, pad.server.standing().length]).toEqual([null, 1, 1]);
  });

  it("between the tap on an answer and its way into the entry: the answer still goes, once, and is no double press", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS - 5);
    pad.answer(SCORER);
    vi.setSystemTime(Date.now() + 10); // a busy page: the answer is written after the hold's end, before its timer has run
    await pass(400);
    expect([pad.asks(), pad.mine(), pad.refusal()]).toEqual([HELP, [expect.objectContaining({ scorer: SCORER })], null]);
    pad.answer(HELPER);
    await pass(HOLD_MS * 4);
    expect(pad.server.posts.map((p) => [p.replaces_event_id === undefined, p.payload.scorer, p.payload.assist])).toEqual([[true, undefined, undefined], [false, SCORER, HELPER]]);
    expect([pad.server.standing().length, pad.refusal()]).toEqual([1, null]);
  });

  it("with no signal: the goal and the late answers wait on the phone, and land as one goal", async () => {
    const pad = await mount();
    pad.server.offline = true;
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    expect([pad.asks(), pad.server.rows.length], "rig: nothing reached the server").toEqual([WHO, 1]);
    pad.answer(SCORER);
    await pass(400);
    pad.answer(HELPER);
    await pass(400);
    expect(pad.mine()).toEqual([expect.objectContaining({ scorer: SCORER, assist: HELPER })]);
    pad.server.offline = false;
    page.focus();
    await pass(400);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: SCORER, assist: HELPER })]);
    expect([await pad.queue(), pad.refusal()]).toEqual([[], null]);
  });

  // With another scorer in the match a goal with a time is not held, so its name is a correction: three rows in the queue for one goal.
  it("with no signal and another scorer in the match: the goal and its name are one entry that waits, and the last line says the goal", async () => {
    const pad = await mount();
    pad.clock();
    await pass(60_000);
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    pad.server.offline = true;
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    pad.skip();
    await pass(400);
    expect((await pad.queue()).map((e) => e.type), "rig: the goal, the goal with its name, and the goal it replaces taken out").toEqual(["football.goal", "football.goal", "core.void"]);
    const waiting = pad.says();
    expect(waiting.sync).toBe(en("pad.phone.sync.offlinePending", { count: 1 }));
    pad.server.offline = false;
    page.focus();
    await pass(400);
    expect(pad.server.standing().filter((e) => e.type === "football.goal").map((e) => [e.payload.by, e.payload.scorer])).toEqual([["A", undefined], ["H", SCORER]]);
    expect(pad.says(), "what it says of the goal is what it said while it waited").toEqual({ sync: en("pad.phone.sync.synced"), last: waiting.last });
  });

  it("while an answer is still being written: the goal waits for it, whoever asks the queue to send", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS - 100);
    storage.writeMs = 900;
    pad.answer(SCORER);
    await pass(300); // the hold it was tapped under is over, the answer not yet in storage
    page.focus();
    await pass(200);
    expect(pad.server.posts, "not without the answer").toEqual([]);
    await pass(2_000);
    storage.writeMs = 0;
    expect([pad.asks(), pad.server.posts.length], "the answer holds it for longer").toEqual([HELP, 0]);
    await pass(HOLD_MS);
    expect(pad.server.posts.map((p) => p.payload.scorer)).toEqual([SCORER]);
  });
});

describe("while an answer is on its way into the entry, on slow storage", () => {
  /** An answer half written: on hold, or as the correction of a goal that was sent. */
  const answering = async (when: "on hold" | "sent") => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(when === "sent" ? HOLD_MS + 400 : 400);
    storage.writeMs = 900;
    pad.answer(SCORER);
    await pass(300);
    expect(pad.asks(), "rig: not through yet").toBe(WHO);
    return pad;
  };
  const settled = async () => {
    await pass(3_000);
    storage.writeMs = 0;
    await pass(HOLD_MS * 4);
  };

  it.each([
    ["on hold", "another answer", (pad: Awaited<ReturnType<typeof mount>>) => pad.answer(OTHER)],
    ["sent", "another answer", (pad: Awaited<ReturnType<typeof mount>>) => pad.answer(OTHER)],
    ["on hold", "skip", (pad: Awaited<ReturnType<typeof mount>>) => pad.skip()],
    ["sent", "skip", (pad: Awaited<ReturnType<typeof mount>>) => pad.skip()],
  ] as const)("%s: %s waits for it, and is not taken", async (when, _name, press) => {
    const pad = await answering(when);
    press(pad);
    await pass(3_000);
    expect([pad.asks(), pad.mine()]).toEqual([HELP, [expect.objectContaining({ scorer: SCORER })]]);
    await settled();
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: SCORER })]);
  });

  it.each(["on hold", "sent"] as const)("Undo takes the goal, and the answer does not bring it or its question back: %s", async (when) => {
    const pad = await answering(when);
    pad.undo();
    await pass(0);
    expect(pad.asks()).toBeNull();
    await settled();
    expect([pad.asks(), pad.mine(), pad.server.standing(), await pad.queue(), pad.refusal()]).toEqual([null, [], [], [], null]);
  });

  it("Undo of a goal that was sent does not wait for the hold of the answer", async () => {
    const pad = await answering("sent");
    pad.undo();
    await pass(HOLD_MS - 2_000);
    expect([pad.server.standing(), pad.has("data-role", "phone-add-detail")]).toEqual([[], false]);
  });

  it.each(["on hold", "sent"] as const)("a tap outside closes the question for good, and the answer counts: %s", async (when) => {
    const pad = await answering(when);
    pad.outside();
    await pass(3_000);
    expect([pad.asks(), pad.mine()]).toEqual([null, [expect.objectContaining({ scorer: SCORER })]]);
    await settled();
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: SCORER })]);
  });

  it("storage has no room for it: the pad says so, and the question takes another", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => logged.mockRestore());
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    storage.full = true;
    pad.answer(SCORER);
    await pass(400);
    storage.full = false;
    expect([pad.asks(), pad.refusal(), logged.mock.calls.length]).toEqual([WHO, en("scorepad.rejection.fallback"), 1]);
    pad.answer(HELPER);
    await pass(400);
    expect([pad.asks(), pad.mine()]).toEqual([HELP, [expect.objectContaining({ scorer: HELPER })]]);
  });

  it("storage has no room for it once the goal was sent: the pad says so, and the server's goal stands as it was", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    undo.push(() => logged.mockRestore());
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    storage.full = true;
    pad.answer(SCORER);
    await pass(400);
    storage.full = false;
    expect([pad.refusal(), logged.mock.calls.length]).toEqual([en("scorepad.rejection.fallback"), 1]);
    await pass(HOLD_MS * 4);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([GOAL]);
  });

  it("the hold is over and the server refuses the goal: the answer does not bring it back", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS - 100);
    storage.writeMs = 900;
    pad.server.refusing = true;
    await pass(200); // let go, and that is being written: the answer waits behind it
    expect([pad.asks(), pad.server.posts.length], "rig").toEqual([WHO, 0]);
    pad.answer(SCORER);
    await settled();
    expect([pad.asks(), pad.mine(), pad.server.standing(), await pad.queue()]).toEqual([null, [], [], []]);
    expect(pad.refusal()).toEqual(expect.any(String));
  });
});

describe("the server refuses the goal while the scorer answers", () => {
  const ONLY_THE_GOAL = (post: { replaces_event_id?: string; payload: Payload }) => post.replaces_event_id === undefined && !("scorer" in post.payload);
  /** The goal is on its way, and the server, which will refuse it, takes 400 ms. */
  const onItsWay = async () => {
    const pad = await mount();
    pad.server.refusing = ONLY_THE_GOAL;
    pad.server.answerMs = 400;
    pad.key("goal-home");
    await pass(HOLD_MS + 100);
    expect([pad.asks(), pad.server.posts.length], "rig: asked, not answered yet").toEqual([WHO, 1]);
    return pad;
  };
  const nothingLeft = async (pad: Awaited<ReturnType<typeof mount>>) => {
    const refused = [pad.asks(), pad.mine(), pad.refusal(), pad.has("data-role", "phone-add-detail")];
    storage.writeMs = 0;
    await pass(HOLD_MS * 4);
    expect([pad.server.posts.length, pad.server.standing(), await pad.queue(), pad.mine()]).toEqual([1, [], [], []]);
    expect([pad.asks(), pad.refusal()]).toEqual([null, expect.any(String)]);
    return refused;
  };

  it("a name given meanwhile goes nowhere: the question closes, and no new goal is made of it", async () => {
    const pad = await onItsWay();
    pad.answer(SCORER);
    await pass(100);
    expect([pad.asks(), pad.mine()], "rig: taken").toEqual([HELP, [expect.objectContaining({ scorer: SCORER })]]);
    await pass(400);
    expect(await nothingLeft(pad)).toEqual([null, [], expect.any(String), false]);
  });

  it("nor when it is still being written as the refusal comes", async () => {
    const pad = await onItsWay();
    storage.writeMs = 900;
    pad.answer(SCORER);
    await pass(2_000);
    expect(await nothingLeft(pad)).toEqual([null, [], expect.any(String), false]);
  });

  it("nor both of two answers, the goal still waiting for a signal", async () => {
    const pad = await mount();
    pad.server.refusing = ONLY_THE_GOAL;
    pad.server.offline = true;
    pad.key("goal-home");
    await pass(HOLD_MS + 100);
    pad.answer(SCORER);
    await pass(HOLD_MS + 100);
    pad.answer(HELPER);
    await pass(400);
    expect(pad.mine(), "rig: an answer to an answer, all three in the queue").toEqual([expect.objectContaining({ scorer: SCORER, assist: HELPER })]);
    pad.server.offline = false;
    await pass(30_000);
    expect((await nothingLeft(pad)).slice(0, 2)).toEqual([null, []]);
  });

  // The goal is there, so an answer to a refused answer must not become a goal beside it.
  it("the goal is taken and the name refused: what was answered after the name goes with it, and one goal stands", async () => {
    const pad = await mount();
    pad.server.refusing = (post) => post.payload.scorer !== undefined && post.payload.assist === undefined;
    pad.server.answerMs = 400;
    pad.key("goal-home");
    await pass(HOLD_MS + 1_000);
    pad.answer(SCORER);
    await pass(HOLD_MS + 100);
    expect([pad.asks(), pad.server.posts.length], "rig: the name is on its way").toEqual([HELP, 2]);
    pad.answer(HELPER);
    await pass(1_000);
    expect(pad.mine()).toEqual([expect.not.objectContaining({ scorer: SCORER })]);
    await pass(HOLD_MS * 4);
    expect([pad.server.posts.length, await pad.queue(), pad.server.standing().map((e) => [e.payload.by, e.payload.scorer])]).toEqual([2, [], [["H", undefined]]]);
    // Told that the goal was not recorded, he would enter it again.
    expect(pad.refusal()).toBe("A change to an entry was refused (Goal). That action isn't valid here.");
  });

  it("and Undo right after the name: nothing stands, and nothing comes back", async () => {
    const pad = await onItsWay();
    pad.answer(SCORER);
    await pass(50);
    pad.undo();
    await pass(1_000);
    await pass(HOLD_MS * 4);
    expect([pad.server.standing(), await pad.queue(), pad.mine(), pad.asks()]).toEqual([[], [], [], null]);
  });

  it("it takes the goal: the name given meanwhile is its name, once", async () => {
    const pad = await mount();
    pad.server.answerMs = 400;
    pad.key("goal-home");
    await pass(HOLD_MS + 100);
    pad.answer(SCORER);
    await pass(HOLD_MS + 2_000);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: SCORER })]);
  });
});

// The clock is football's own, and every screen of the match follows it.
describe("another device's entry comes in during the hold: the goal goes at once", () => {
  const MINUTE = 60;
  /** One minute into the match, a goal by the pad with the clock. */
  const goalAtOneMinute = async () => {
    const pad = await mount();
    pad.clock();
    await pass(MINUTE * 1_000);
    pad.key("goal-home");
    await pass(0);
    expect(pad.server.posts.map((p) => p.type), "rig: the clock went, the goal waits").toEqual(["football.clock"]);
    return pad;
  };
  /** The goals the pad has sent. One whose place in the list was taken is asked for twice, under one key. */
  const goals = (pad: Awaited<ReturnType<typeof mount>>) => [...new Map(pad.server.posts.filter((p) => p.type === "football.goal").map((p) => [p.idempotency_key, p.payload])).values()];
  const standing = (pad: Awaited<ReturnType<typeof mount>>) => pad.server.standing().filter((e) => e.type === "football.goal").map((e) => e.payload);
  const paused = (pad: Awaited<ReturnType<typeof mount>>, elapsed: number) => pad.server.theirs("football.clock", { at: { period: "H1", elapsed }, running: false });
  /** How it gets here: a read of the pad's own, or the page's. */
  const WAYS = [
    ["the pad's own read", async () => pass(7_000)],
    ["the page", async (pad: Awaited<ReturnType<typeof mount>>) => pad.refresh()],
  ] as const;

  it.each(WAYS)("so what that device does next no longer refuses it, and its time is the tap's: %s", async (_name, arrives) => {
    const pad = await goalAtOneMinute();
    // Answered at 8 s: the pad reads every 15 s, and that read is to fall into the hold.
    await pass(4_000);
    pad.flip("penalty");
    await pass(4_000);
    pad.flip("penalty");
    await pass(0);
    pad.server.theirs("football.goal", { by: "A" });
    await arrives(pad);
    expect(goals(pad)).toEqual([expect.objectContaining({ by: "H", at: { period: "H1", elapsed: MINUTE } })]);
    paused(pad, 95);
    await pad.refresh();
    await pass(HOLD_MS * 4);
    expect(standing(pad).map((p) => p.by)).toEqual(["A", "H"]);
    expect(pad.refusal()).toBeNull();
  });

  it("the question goes on, and a name is a correction of the goal", async () => {
    const pad = await goalAtOneMinute();
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    await pass(400);
    expect([pad.asks(), goals(pad).length]).toEqual([WHO, 1]);
    pad.answer(SCORER);
    await pass(400);
    pad.skip();
    await pass(400);
    expect(standing(pad).map((p) => [p.by, p.scorer])).toEqual([["A", undefined], ["H", SCORER]]);
  });

  // The other device was at the server first. Its later time stands, and the goal's is not changed to fit.
  it("a pause that is later than the goal: the goal is refused, and the scorer is told at once, not when the hold would have ended", async () => {
    const pad = await goalAtOneMinute();
    await pass(8_000);
    pad.answer(SCORER);
    await pass(4_000);
    expect([pad.board().score, goals(pad).length], "rig: 12 s, on hold until 18 s").toEqual([scoreAfter(FOOTBALL, [["core.start"], ["football.goal", GOAL]]), 0]);
    paused(pad, 72);
    await pad.refresh();
    await pass(0);
    expect(goals(pad)).toEqual([expect.objectContaining({ scorer: SCORER, at: { period: "H1", elapsed: MINUTE } })]);
    expect([pad.refusal(), pad.asks(), pad.board().score]).toEqual([en("engineError.NON_MONOTONIC_TIME"), null, scoreAfter(FOOTBALL, [["core.start"]])]);
    await pass(HOLD_MS * 4);
    expect([goals(pad).length, standing(pad), pad.refusal()]).toEqual([1, [], en("engineError.NON_MONOTONIC_TIME")]);
  });

  it("while an answer is being written: the goal goes after it, with the answer", async () => {
    const pad = await goalAtOneMinute();
    await pass(400);
    storage.writeMs = 900;
    pad.answer(SCORER);
    await pass(300);
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    expect(goals(pad), "not without it").toEqual([]);
    await pass(3_000);
    expect(goals(pad)).toEqual([expect.objectContaining({ scorer: SCORER })]);
    expect(pad.asks()).toBe(HELP);
  });

  it("while the goal itself is being written: it goes as soon as it is", async () => {
    const pad = await mount();
    pad.clock();
    await pass(MINUTE * 1_000);
    storage.writeMs = 900;
    pad.key("goal-home");
    await pass(300);
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    await pass(2_500);
    expect(goals(pad)).toHaveLength(1);
  });

  it("this scorer's own entry before it, coming home while the second is on hold, ends nothing", async () => {
    const pad = await goalAtOneMinute();
    await pass(400);
    pad.skip();
    await pass(400);
    expect(goals(pad), "rig: the first is there").toHaveLength(1);
    pad.key("goal-away");
    await pass(400);
    await pad.refresh();
    await pass(8_000);
    expect([pad.asks(), goals(pad).length]).toEqual([WHO, 1]);
    await pass(2_000);
    expect(goals(pad)).toHaveLength(2);
  });

  it("nor does it when the page brings it before the server's answer to it", async () => {
    const pad = await goalAtOneMinute();
    await pass(400);
    pad.server.answerMs = 3_000;
    pad.skip();
    await pass(400);
    pad.key("goal-away");
    await pass(400);
    await pad.refresh();
    await pass(8_000);
    expect(goals(pad), "10 s are not over").toHaveLength(1);
    await pass(2_000);
    expect(goals(pad)).toHaveLength(2);
  });
});

// Their next entry can carry a later time than the goal's, and the server refuses a time that goes back. So nothing of this pad's that has a time waits
// here while they are at it. The server below refuses as the product's does, and a time is never changed to fit.
describe.each([[FOOTBALL, "H1"], [HOCKEY, "P1"]] as const)("another device has written in this match: $key", (sport, period) => {
  const [scorer, helper] = starters(sport, "home") as [string, string];
  const goal = { by: sport.lineups.home.entrantId };
  const TAPPED = { period, elapsed: 60 };
  const clock = (elapsed: number, running: boolean): [string, Payload] => [`${sport.key}.clock`, { at: { period, elapsed }, running }];
  type Pad = Awaited<ReturnType<typeof mount>>;
  const goals = (pad: Pad) => pad.server.standing().filter((e) => e.type === sport.goal).map((e) => e.payload);
  /** The other device started the clock; a minute later a goal on this pad, its first entry. */
  const goalAtOneMinute = async () => {
    const pad = await mount({ sport });
    pad.server.theirs(...clock(0, true));
    await pad.refresh();
    await pass(60_000);
    pad.key("goal-home");
    await pass(0);
    return pad;
  };

  it.each([
    ["no name, their pause after 4 s", null, 4, goal, null],
    ["a name after 3 s, their pause after 5 s", 3, 5, sport.scored(goal, scorer), null],
    ["a name after 8 s, their pause after 12 s", 8, 12, sport.scored(goal, scorer), null],
    ["their pause after 3 s, a name after 5 s", 5, 3, goal, "engineError.NON_MONOTONIC_TIME"],
  ] as const)("the goal stands, and a name given before their pause: %s", async (_name, named, pausedAt, stands, refused) => {
    const pad = await goalAtOneMinute();
    for (let second = 1; second <= 12; second += 1) {
      await pass(1_000);
      if (second === named) pad.answer(scorer);
      if (second === pausedAt) pad.server.theirs(...clock(60 + second, false));
      await pass(0);
    }
    await pad.refresh();
    await pass(HOLD_MS * 4);
    expect(goals(pad)).toEqual([{ ...stands, at: TAPPED }]);
    expect(pad.refusal(), "the goal stands, so it is not called lost").toBe(refused === null ? null : `A change to an entry was refused (Goal). ${en(refused)}`);
    expect([pad.asks(), await pad.queue()], "nothing is left open").toEqual([null, []]);
  });

  it("the goal goes at once, and each answer at once, as a correction of what is there; then nothing more", async () => {
    const pad = await goalAtOneMinute();
    expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([WHO, [{ ...goal, at: TAPPED }]]);
    const before = pad.server.rows.at(-1)!.id;
    await pass(400);
    pad.answer(scorer);
    await pass(0);
    const after = pad.server.rows.at(-1)!.id;
    expect([pad.asks(), goals(pad)]).toEqual([HELP, [{ ...sport.scored(goal, scorer), at: TAPPED }]]);
    await pass(400);
    pad.answer(helper);
    await pass(0);
    expect([pad.asks(), goals(pad)]).toEqual([null, [{ ...sport.assisted(sport.scored(goal, scorer), helper), at: TAPPED }]]);
    await pass(HOLD_MS * 4);
    expect(pad.server.posts.map((p) => p.replaces_event_id)).toEqual([undefined, before, after]);
    expect([pad.refusal(), pad.mine().length], "their clock and one goal").toEqual([null, 2]);
  });

  it.each([["before an answer", 0], ["after one", 1], ["after both", 2]])("Undo is a void of what is there, and it takes the goal whole: %s", async (_name, answers) => {
    const pad = await goalAtOneMinute();
    const score = pad.board().score;
    await pass(400);
    for (const id of [scorer, helper].slice(0, answers)) {
      pad.answer(id);
      await pass(400);
    }
    expect([goals(pad).length, pad.server.posts.length], "rig").toEqual([1, 1 + answers]);
    if (pad.asks() === null) pad.key("undo");
    else pad.undo();
    await pass(0);
    expect([pad.server.posts.at(-1)!.type, goals(pad), pad.asks()]).toEqual(["core.void", [], null]);
    expect(pad.board().score).not.toBe(score);
    await pass(HOLD_MS * 4);
    expect([goals(pad), pad.server.posts.length, pad.refusal(), await pad.queue()]).toEqual([[], 2 + answers, null, []]);
  });
});

describe("which matches have another device in them", () => {
  type Pad = Awaited<ReturnType<typeof mount>>;
  /** Sent by this pad. One whose place in the list was taken is asked for twice, under one key. */
  const goals = (pad: Pad) => new Set(pad.server.posts.filter((p) => p.type === "football.goal").map((p) => p.idempotency_key)).size;
  const theirGoal = (pad: Pad) => pad.server.theirs("football.goal", { by: "A" });
  /** One device, its clock running, and a goal with all that is known of it. */
  const alone = async () => {
    const pad = await mount();
    pad.clock();
    await pass(60_000);
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    pad.skip();
    await pass(400);
    expect(goals(pad), "rig: it is there").toBe(1);
    return pad;
  };
  /** Another goal: has it gone at once, or is it on hold for its 10 s? */
  const next = async (pad: Pad) => {
    const before = goals(pad);
    pad.key("goal-away");
    await pass(HOLD_MS - 100);
    const waited = goals(pad) === before;
    await pass(200);
    expect(goals(pad), "sent in the end, once").toBe(before + 1);
    return waited ? "on hold" : "at once";
  };

  it("one device: the next goal is held, and after a reload too", async () => {
    const pad = await alone();
    const reloaded = await pad.again("this phone");
    expect(await next(reloaded)).toBe("on hold");
    expect(await next(await reloaded.again("this phone"))).toBe("on hold");
  });

  it("the same match on another phone: what is there was written by another device", async () => {
    expect(await next(await (await alone()).again("another phone"))).toBe("at once");
  });

  it("two devices, and a reload: their entry is still not this pad's", async () => {
    const pad = await alone();
    theirGoal(pad);
    await pad.refresh();
    expect(await next(await pad.again("this phone"))).toBe("at once");
  });

  it("their only entry was taken back: they are still there", async () => {
    const pad = await alone();
    const { id } = theirGoal(pad);
    pad.server.takeBack(id);
    await pad.refresh();
    expect(await next(pad)).toBe("at once");
  });

  // The start is in every match, and the page around the pad writes voids of its own, on this very phone.
  it("the start, and this pad's own goal taken back on the page: no other device", async () => {
    const pad = await alone();
    pad.server.takeBack(pad.server.rows.at(-1)!.id);
    await pad.refresh();
    expect(await next(pad)).toBe("on hold");
  });

  it("more entries than a phone remembers, all its own: no other device after a reload", async () => {
    const opened: Spec[] = [["core.start"], ...Array.from({ length: OWN_ENTRIES_MAX + 20 }, (_, i): Spec => ["football.clock", { at: { period: "H1", elapsed: i }, running: false }])];
    const pad = await mount({ opened });
    storage.local.set(ownEntriesKey("fx-1", { recordedBy: null, deviceLinkId: "dl-1" })!, JSON.stringify(pad.server.rows.slice(1).map(({ id }) => id).slice(-OWN_ENTRIES_MAX)));
    expect(await next(await pad.again("this phone"))).toBe("on hold");
  });

  // A goal put right from the activity is on hold again, and so is its question.
  it("a name given in a Correct goes at once too", async () => {
    const pad = await mount({ skin: { dock: NOBODY_NAMED } });
    pad.clock();
    await pass(60_000);
    theirGoal(pad);
    await pad.refresh();
    pad.key("goal-home");
    await pass(400);
    pad.skip();
    await pass(400);
    pad.openActivity();
    await pass(400);
    pad.amend(pad.server.rows.at(-1)!.id);
    await pass(400);
    expect([pad.asks(), goals(pad)], "rig: asked again, nothing sent yet").toEqual([WHO, 1]);
    pad.answer(SCORER);
    await pass(0);
    expect([pad.asks(), pad.server.standing().at(-1)!.payload]).toEqual([HELP, { ...GOAL, at: { period: "H1", elapsed: 60 }, scorer: SCORER }]);
  });

  // Only a time can be refused for being late. Without one the entry is held as ever, and the answers go into it.
  it("an entry without a time is held, whoever else is there", async () => {
    const pad = await mount();
    theirGoal(pad);
    await pad.refresh();
    pad.key("goal-home");
    await pass(8_000);
    pad.answer(SCORER);
    await pass(8_000);
    expect(goals(pad)).toBe(0);
    pad.answer(HELPER);
    await pass(0);
    expect(pad.server.posts.map((p) => p.payload)).toEqual([{ ...GOAL, scorer: SCORER, assist: HELPER }]);
  });

  it("nor does an entry of theirs that comes in then end its hold", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    theirGoal(pad);
    await pad.refresh();
    await pass(HOLD_MS - 500);
    expect([pad.asks(), goals(pad)]).toEqual([WHO, 0]);
    await pass(200);
    expect(goals(pad), "10 s").toBe(1);
  });
});

describe("Undo pressed just as the hold ends", () => {
  const theirs = async (pad: Awaited<ReturnType<typeof mount>>) => {
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
  };
  it.each([
    ["with another device's entry", 400, theirs, 0],
    ["30 ms after it", 400, theirs, 30],
    ["with the 10 s", HOLD_MS - 5, async () => {}, 20],
  ])("the goal is on its way, and is taken back all the same: %s", async (_name, wait, ends, later) => {
    const pad = await mount();
    pad.clock();
    await pass(60_000);
    pad.key("goal-home");
    await pass(wait);
    expect([pad.asks(), pad.mine().filter((p) => p.by === "H").length], "rig").toEqual([WHO, 1]);
    storage.writeMs = 60;
    await ends(pad);
    await pass(later);
    pad.undo();
    await pass(5_000);
    storage.writeMs = 0;
    await pass(HOLD_MS * 4);
    expect(pad.server.standing().filter((e) => e.type === "football.goal" && e.payload.by === "H")).toEqual([]);
    expect([pad.mine().filter((p) => p.by === "H"), pad.asks(), pad.refusal(), await pad.queue()]).toEqual([[], null, null, []]);
  });
});

describe("Undo of a goal that is on its way and is refused", () => {
  it("takes nothing else, and nothing is said: he had taken the goal back himself", async () => {
    const pad = await mount();
    pad.key("goal-away");
    await pass(400);
    pad.skip();
    await pass(400);
    pad.server.refusing = (post) => post.type === "football.goal";
    pad.server.answerMs = 500;
    pad.key("goal-home");
    await pass(HOLD_MS - 5);
    storage.writeMs = 60;
    await pass(20);
    pad.undo();
    await pass(HOLD_MS);
    expect(pad.server.posts.filter((p) => p.type === "football.goal"), "rig: it was sent").toHaveLength(2);
    expect([pad.server.standing().map((e) => e.payload.by), pad.mine().map((p) => p.by), await pad.queue()]).toEqual([["A"], ["A"], []]);
    expect(pad.refusal()).toBeNull();
  });
});

describe("this pad's own correction comes home with the page, before the answer to it", () => {
  it("ends no hold: it is two entries, and both are its own", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 1_000);
    pad.answer(SCORER);
    await pass(400);
    pad.server.answerMs = 3_000;
    pad.skip();
    await pass(400);
    pad.key("goal-away");
    await pass(400);
    expect(pad.server.posts.length, "rig: the goal, and the name on its way").toBe(2);
    await pad.refresh();
    await pass(8_000);
    expect(pad.server.posts.length, "10 s are not over").toBe(2);
    await pass(2_000);
    expect(pad.server.posts.length).toBe(3);
  });
});

describe("the hold has an end", () => {
  it("a switch turned on and off again and again does not keep the goal on the phone; it goes 30 s after the key", async () => {
    const pad = await mount();
    pad.key("goal-home");
    for (let times = 0; times < 3; times += 1) {
      await pass(9_000);
      pad.flip("penalty");
      await pass(0);
      expect(pad.server.posts).toEqual([]);
    }
    await pass(2_900);
    expect(pad.server.posts, "29.9 s").toEqual([]);
    await pass(200);
    expect(pad.server.posts.map((p) => p.payload.penalty), "30.1 s").toEqual([true]);
    expect(pad.asks()).toBe(WHO);
    pad.flip("penalty");
    await pass(HOLD_MS * 4);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining(GOAL)]);
    expect(pad.server.standing()[0]!.payload).not.toHaveProperty("penalty");
  });
});

describe("the question belongs to its own goal", () => {
  it("another scorer's entry after it, once it was sent: the question closes and nothing more goes out", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(HOLD_MS + 400);
    expect(pad.asks(), "rig").toBe(WHO);
    pad.server.theirs("football.goal", { by: "A", scorer: THEIR_SCORER });
    await pad.refresh();
    expect(pad.asks()).toBeNull();
    await pass(HOLD_MS * 4);
    expect([pad.server.posts.length, pad.asks(), pad.server.standing().map((e) => e.payload.scorer)]).toEqual([1, null, [undefined, THEIR_SCORER]]);
  });

  it("another scorer's entry while it is on hold: the question goes on, and the answer is this goal's", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    pad.server.theirs("football.goal", { by: "A", scorer: THEIR_SCORER });
    await pad.refresh();
    expect(pad.asks()).toBe(WHO);
    pad.answer(SCORER);
    await pass(400);
    pad.answer(HELPER);
    await pass(400);
    expect(pad.server.standing().map((e) => [e.payload.by, e.payload.scorer, e.payload.assist])).toEqual([["A", THEIR_SCORER, undefined], ["H", SCORER, HELPER]]);
  });

  it("the server refuses the goal: the question closes, and the goal before it is left alone", async () => {
    const pad = await mount();
    pad.key("goal-home");
    await pass(400);
    pad.skip();
    await pass(400);
    pad.key("goal-home");
    await pass(400);
    expect(pad.asks(), "rig: the second goal's").toBe(WHO);
    pad.server.refusing = true;
    await pass(HOLD_MS);
    pad.server.refusing = false;
    expect([pad.asks(), pad.refusal()]).toEqual([null, expect.any(String)]);
    await pass(HOLD_MS * 4);
    expect([pad.server.posts.length, pad.server.standing().map((e) => e.payload)]).toEqual([2, [expect.objectContaining(GOAL)]]);
    expect(pad.server.standing()[0]!.payload).not.toHaveProperty("scorer");
  });

  it("two goals before the first question is up, on slow storage: the question is the second one's", async () => {
    const pad = await mount();
    storage.writeMs = 1_000;
    pad.key("goal-home");
    await pass(400);
    pad.key("goal-away");
    await pass(3_000);
    await pass(400);
    storage.writeMs = 0;
    expect([pad.asks(), pad.has("data-answer", THEIR_SCORER), pad.has("data-answer", SCORER)]).toEqual([WHO, true, false]);
    pad.answer(THEIR_SCORER);
    await pass(400);
    pad.skip();
    await pass(HOLD_MS);
    expect(pad.server.standing().map((e) => [e.payload.by, e.payload.scorer])).toEqual([["H", undefined], ["A", THEIR_SCORER]]);
  });

  it("an entry with nothing to ask, the goal still on hold: both go out, the goal first, and Add detail does not stand beside the later one", async () => {
    const ask = followUpOf(FOOTBALL);
    const pad = await mount({ skin: { phoneFollowUp: (type, view, payload) => (payload.by === "A" ? null : ask(type, view as PadHostView, payload)) } });
    pad.key("goal-home");
    await pass(400);
    pad.outside();
    await pass(400);
    expect([pad.server.posts.length, pad.has("data-role", "phone-add-detail")], "rig: it waits").toEqual([0, true]);
    pad.key("goal-away");
    await pass(400);
    expect(pad.server.standing().map((e) => [e.payload.by, e.payload.scorer])).toEqual([["H", undefined], ["A", undefined]]);
    expect([pad.asks(), pad.has("data-role", "phone-add-detail")]).toEqual([null, false]);
  });

  it("the skin has no question left, for something that happened elsewhere: closed, and it does not open again by itself", async () => {
    const ask = followUpOf(FOOTBALL);
    const theirs = (view: PadHostView) => view.events.filter((e) => e.type === "football.goal" && e.payload !== null && (e.payload as Payload).by === "A" && !view.events.some((v) => v.voids === e.id));
    const pad = await mount({ skin: { phoneFollowUp: (type, view, payload) => (theirs(view as PadHostView).length > 0 ? null : ask(type, view as PadHostView, payload)) } });
    pad.key("goal-home");
    await pass(400);
    const { id } = pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    expect(pad.asks()).toBeNull();
    pad.server.takeBack(id);
    await pad.refresh();
    await pass(400);
    expect(pad.asks()).toBeNull();
    expect(pad.has("data-role", "phone-add-detail"), "the goal is on hold, and there is a way back to its question").toBe(true);
  });

  const onPitch = (view: PadHostView) => (view.state as { squads: Record<"home", { onPitch: string[] }> }).squads.home.onPitch;
  // A red card takes him off the pitch at once. The list is of the match in which he was shown it.
  it.each([
    ["on hold", 400, async () => {}],
    ["sent", HOLD_MS + 400, async () => {}],
    ["sent, and his name too", HOLD_MS + 400, async () => pass(HOLD_MS + 400)],
    ["sent, the question closed and opened again", HOLD_MS + 400, async (pad: Awaited<ReturnType<typeof mount>>) => (pad.outside(), await pass(400), pad.addDetail(), await pass(400))],
  ])("the player just named is still in the next question's list: %s", async (_name, wait, then) => {
    const pad = await mount({
      skin: {
        tiles: () => [tile("goal-home", "football.card", { by: "H", color: "red" })],
        phoneFollowUp: (_type, view, payload) =>
          payload.reason !== undefined ? null : { id: payload.person === undefined ? "who" : "why", title: "Red card", note: null, switches: [], skip: "No reason", groups: [{ rows: onPitch(view as PadHostView).map((id) => ({ id, label: id, answer: (p: Payload) => (p.person === undefined ? { ...p, person: id } : { ...p, reason: "violent_conduct" }) })) }] },
      },
    });
    pad.key("goal-home");
    await pass(wait);
    pad.answer(SCORER);
    await pass(400);
    await then(pad);
    expect([pad.mine(), pad.has("data-answer", SCORER), pad.has("data-answer", HELPER)]).toEqual([[expect.objectContaining({ person: SCORER })], true, true]);
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.server.standing().map((e) => e.payload)]).toEqual([null, [expect.objectContaining({ person: SCORER, reason: "violent_conduct" })]]);
  });

  it("the phone turned with the question open: the wide pad's dock is about the next card, whose player stays in its list", async () => {
    const people = (view: unknown, payload: Payload | undefined) => onPitch(view as PadHostView).map((id) => ({ id, label: "history.undo" as const, on: payload?.person === id, mutate: (p: Payload) => ({ ...p, person: id }) }));
    const pad = await mount({
      skin: {
        tiles: () => [tile("goal-home", "football.card", { by: "H", color: "red" })],
        dock: (_type, view, payload) => ({ title: "", chips: people(view, payload) }),
        phoneFollowUp: (_type, view, payload) => ({ id: "card", title: "Red card", note: null, switches: [], skip: "No reason", groups: [{ rows: people(view, payload).map(({ id, mutate }) => ({ id, label: id, answer: mutate })) }] }),
      },
    });
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    expect(pad.asks(), "rig").toBe("Red card");
    const wide = await pad.turn();
    const grid = propsOf(wide.tree().find((e) => e.type === TileGrid)!) as unknown as { onAction: (action: TileSpec["action"]) => void };
    page.press(now(), () => grid.onAction({ event: { type: "football.card", payload: { by: "H", color: "red" } } } as TileSpec["action"]));
    await pass(400);
    const dock = () => propsOf(wide.tree().find((e) => e.type === DetailDock)!) as unknown as { heldId: string; store: DockStore; spec: { chips: { id: string }[] } };
    const offered = () => dock().spec.chips.map((c) => c.id);
    expect([offered().includes(HELPER), offered().includes(SCORER)], "about the second card: the first one's man is off").toEqual([true, false]);
    await dock().store.mutateHeld(dock().heldId, (p) => ({ ...p, person: HELPER }));
    await pass(0);
    expect(offered()).toContain(HELPER);
  });

  it("the next goal has a question of its own, and nothing of the first one's", async () => {
    const pad = await mount();
    for (const [scorer, helper] of [[SCORER, HELPER], [HELPER, OTHER]] as const) {
      pad.key("goal-home");
      await pass(400);
      expect(pad.asks()).toBe(WHO);
      pad.answer(scorer);
      await pass(400);
      pad.answer(helper);
      await pass(400);
    }
    expect(pad.server.standing().map((e) => [e.payload.scorer, e.payload.assist])).toEqual([[SCORER, HELPER], [HELPER, OTHER]]);
    expect(pad.server.posts).toHaveLength(2);
  });

  it("skipped, and named later from the activity: the same question, and one goal in the end", async () => {
    const pad = await mount({ skin: { dock: NOBODY_NAMED } });
    pad.key("goal-home");
    await pass(400);
    pad.skip();
    await pass(400);
    pad.openActivity();
    await pass(400);
    pad.amend(pad.server.rows.at(-1)!.id);
    await pass(400);
    expect(pad.asks()).toBe(WHO);
    pad.answer(HELPER);
    await pass(400);
    pad.skip();
    await pass(400);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([expect.objectContaining({ scorer: HELPER })]);
  });
});

describe("the entry ends the match", () => {
  const cfg = footballCfg({ shootout: true });
  /** Up to the kick that decides it, which the engine says is home's: away scores its first, or its third miss would be the end. */
  const opened = ((): Spec[] => {
    const engine = builtinModules.find((m) => m.key === "football")!;
    const specs: Spec[] = [["core.start"], ["football.goal", { by: "H" }], ["football.goal", { by: "A" }], ["football.period", { phase: "HT" }], ["football.period", { phase: "FT" }]];
    const decided = (list: Spec[]) => engine.outcome(foldMatch(engine, cfg, FOOTBALL.lineups, list.map(([type, payload], i) => ({ id: `x-${i}`, fixtureId: "f", seq: i + 1, type, payload: payload ?? {}, recordedAt: "2026-12-24T10:00:00.000Z", recordedBy: null }))) as never) !== null;
    for (let kick = 0; kick < 20; kick += 1) {
      const by = kick % 2 === 0 ? "H" : "A";
      const next: Spec = ["football.shootout.kick", { by, scored: by === "H" || kick === 1 }];
      if (by === "H" && decided([...specs, next])) return specs;
      specs.push(next);
    }
    throw new Error("rig: the shoot-out never ended on a home kick");
  })();
  const decide = async () => {
    const pad = await mount({ cfg, opened });
    expect(pad.board().result, "rig: not over yet").toBeNull();
    pad.key("kick-home");
    await pass(400);
    expect([pad.board().result, pad.asks()], "the question stands over the result").toEqual([RESULT, TAKER]);
    return pad;
  };

  it("an answer goes in while it is on hold", async () => {
    const pad = await decide();
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.board().result, pad.server.standing().map((e) => e.payload)]).toEqual([null, RESULT, [expect.objectContaining({ by: "H", scored: true, person: SCORER })]]);
    expect(pad.server.posts).toHaveLength(1);
  });

  it("and as a correction after it", async () => {
    const pad = await decide();
    await pass(HOLD_MS);
    expect([pad.asks(), pad.server.posts.length], "rig: sent").toEqual([TAKER, 1]);
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.board().result, pad.server.standing().map((e) => e.payload.person)]).toEqual([null, RESULT, [SCORER]]);
    expect(pad.refusal()).toBeNull();
  });

  it("a tap outside leaves the result, with Add detail", async () => {
    const pad = await decide();
    pad.outside();
    await pass(400);
    expect([pad.sheet(), pad.board().result, pad.has("data-role", "phone-add-detail")]).toEqual([null, RESULT, true]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks()).toBe(TAKER);
  });

  it.each([["on hold", 0], ["sent", HOLD_MS]])("Undo in the question brings the match back: %s", async (_name, wait) => {
    const pad = await decide();
    await pass(wait);
    pad.undo();
    await pass(400);
    expect([pad.asks(), pad.board().result, pad.server.standing()]).toEqual([null, null, []]);
  });
});

describe("a double tap", () => {
  it("on the goal, the second made 200 ms after the first and handled 900 ms after it, names nobody", async () => {
    const pad = await mount();
    const first = now();
    pad.key("goal-home");
    await pass(0);
    expect(pad.asks(), "rig: the names are under the finger").toBe(WHO);
    await pass(900); // the page is busy; by now the glass is gone
    page.press(first + 200, pad.press("data-answer", SCORER));
    await pass(0);
    expect([pad.asks(), pad.mine()]).toEqual([WHO, [expect.not.objectContaining({ scorer: SCORER })]]);
    pad.answer(SCORER);
    await pass(0);
    expect(pad.asks(), "a tap of its own does").toBe(HELP);
  });

  // 280 ms: too late for the check that two answers are not one press, and still too soon for a screen that has just come up.
  it.each([200, 280])("on a name, %i ms apart, answers one question, not the next one too, though it is called the same", async (apart) => {
    const ask = followUpOf(FOOTBALL);
    const same = (question: PhoneFollowUp | null) => question && { ...question, title: "Who?" };
    const pad = await mount({ skin: { phoneFollowUp: (type, view, payload) => same(ask(type, view as PadHostView, payload)) } });
    pad.key("goal-home");
    await pass(400);
    const first = now();
    pad.answer(SCORER);
    await pass(900);
    page.press(first + apart, pad.press("data-answer", SCORER));
    await pass(0);
    expect([pad.asks(), pad.mine()]).toEqual(["Who?", [expect.not.objectContaining({ assist: expect.anything() })]]);
    pad.answer(HELPER);
    await pass(0);
    expect(pad.server.posts.map((p) => [p.payload.scorer, p.payload.assist]), "rig: the second question was up").toEqual([[SCORER, HELPER]]);
  });
});

// The same match for the first question as for the ones after it, or a skin that looks for its entry there never asks.
it.each([
  ["on hold", 0],
  ["sent", HOLD_MS],
] as const)("the match the skin is shown has the entry in it from the first time it is asked, as its key made it: %s", async (_name, wait) => {
  const ask = followUpOf(FOOTBALL);
  const seen: string[] = [];
  /** The goals that count: a correction leaves the one it replaces in the list, voided. */
  const goalsOf = (events: PadHostView["events"]) => events.filter((e) => e.type === "football.goal" && !events.some((v) => v.voids === e.id)).map((e) => (e.payload as Payload).scorer ?? null);
  const pad = await mount({
    skin: { phoneFollowUp: (type, view, payload) => {
      const v = view as PadHostView;
      seen.push(JSON.stringify([summaryHeadline(v.summary), goalsOf(v.events), goalsOf(v.foldedEvents ?? [])]));
      return ask(type, v, payload);
    } },
  });
  pad.key("goal-home");
  await pass(400);
  const withGoal = JSON.stringify([scoreAfter(FOOTBALL, [["core.start"], ["football.goal", GOAL]]), [null], [null]]);
  expect([...new Set(seen)]).toEqual([withGoal]);
  await pass(wait);
  seen.length = 0; // the harness draws the server's row and the end of the pad's own as two steps: React draws them as one
  storage.writeMs = 100;
  pad.answer(SCORER);
  await pass(400);
  expect(pad.asks(), "rig").toBe(HELP);
  expect([...new Set(seen)], "nor with the answer in it").toEqual([withGoal]);
});

it("Add detail keeps its place under the question, for an entry whose panel has nothing to ask", async () => {
  const pad = await mount({ skin: { dock: () => null } });
  pad.key("goal-home");
  await pass(400);
  expect([pad.asks(), pad.has("data-role", "phone-add-detail")]).toEqual([WHO, true]);
  pad.outside();
  await pass(400);
  expect([pad.asks(), pad.has("data-role", "phone-add-detail")]).toEqual([null, true]);
});

it("the engine refuses the tap: it is not asked about", async () => {
  const pad = await mount({ skin: { tiles: () => [tile("goal-home", "football.goal", { by: "nobody" })] } });
  pad.key("goal-home");
  await pass(400);
  expect([pad.asks(), pad.mine().length]).toEqual([null, 0]);
  expect(pad.refusal()).toEqual(expect.any(String));
});

it("a new question starts at its top; a switch leaves the list where it is", async () => {
  const pad = await mount();
  pad.key("goal-home");
  await pass(400);
  const who = pad.list();
  pad.flip("penalty");
  await pass(400);
  expect(pad.list()).toBe(who);
  pad.answer(SCORER);
  await pass(400);
  expect([pad.asks(), pad.list() === who]).toEqual([HELP, false]);
});

// The press says it was made right after the key, and it changes nothing: one entry, pressed twice.
it("a late answer the pad takes for the key's double press: it says so, and the question waits for another", async () => {
  const ask = followUpOf(FOOTBALL);
  const pad = await mount({
    skin: { phoneFollowUp: (type, view, payload) => {
      const question = ask(type, view as PadHostView, payload);
      return question && { ...question, switches: [{ id: "nothing", label: "Nothing", on: false, answer: (p: Payload) => p }] };
    } },
  });
  const key = now();
  pad.key("goal-home");
  await pass(HOLD_MS + 400);
  page.press(key + 100, pad.press("data-switch", "nothing"));
  await pass(400);
  expect([pad.asks(), pad.server.posts.length, pad.refusal()]).toEqual([WHO, 1, en("scorepad.rejection.doublePress")]);
  pad.answer(SCORER);
  await pass(400);
  expect([pad.asks(), pad.mine()]).toEqual([HELP, [expect.objectContaining({ scorer: SCORER })]]);
});

describe("what the sheet shows", () => {
  const drawnWith = async (spec: Partial<PhoneFollowUp>) => {
    const ask = followUpOf(FOOTBALL);
    const pad = await mount({ skin: { phoneFollowUp: (type, view, payload) => ({ ...ask(type, view as PadHostView, payload)!, ...spec }) } });
    pad.key("goal-home");
    await pass(400);
    return { pad, el: (attribute: string, value: string) => pad.markup().find((e) => propsOf(e)[attribute] === value)! };
  };

  it("the note, a group's heading, a number, a remark, and who may not be picked with the reason", async () => {
    const rows = [
      { id: "a", label: "Nowak", lead: "9", note: "on a yellow", answer: (p: Payload) => ({ ...p, scorer: SCORER }) },
      { id: "b", label: "Aydın Öztürk-Montgomery van der Westhuizen", blocked: "Sent off", answer: (p: Payload) => ({ ...p, scorer: HELPER }) },
    ];
    const { pad, el } = await drawnWith({ groups: [{ rows: [] }, { heading: "Bench", rows }] });
    const all = textOf(el("data-role", "phone-follow-up"));
    for (const said of ["The goal is recorded.", "Bench", "Penalty", "Don't know"]) expect(all).toContain(said);
    const sheet = pad.dialog();
    expect(sheet["aria-label"]).toBe(WHO);
    expect(textOf(el("id", sheet["aria-describedby"] as string)), "a screen reader has the note too").toBe("The goal is recorded.");
    expect(textOf(el("data-answer", "a")).replace(/\s+/g, " ")).toBe("9 Nowak on a yellow");
    expect(renderToStaticMarkup(el("data-answer", "b"))).toMatch(/^<button[^>]*disabled=""[\s\S]*Sent off/);
    pad.answer("b");
    await pass(0);
    expect(pad.asks(), "a tap on it does nothing").toBe(WHO);
    expect(propsOf(el("data-switch", "penalty")).role).toBe("switch");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// A question with a number to step, on a penalty: the sport whose entry has one. Who had it is asked first, and who serves it once nobody knows.

const PENALTY = { by: HOCKEY.lineups.home.entrantId, class: "minor" };
const SERVES = "Who serves it?";
const [SERVER, SERVER_2] = starters(HOCKEY, "home") as [string, string];
describe("a number to step", () => {
  /** A minor is two minutes, and the entry has a number only while it is another one. */
  const minutes = (payload: Payload) => ({
    label: "Minutes", value: (payload.minutes as number | undefined) ?? 2, min: 1, max: 4, usual: payload.minutes === undefined ? "The usual time" : "Usually 2 min",
    answer: (value: number) => (entry: Payload) => ({ ...Object.fromEntries(Object.entries(entry).filter(([field]) => field !== "minutes")), ...(value === 2 ? {} : { minutes: value }) }),
  });
  const alone = (payload: Payload): PhoneFollowUp => ({ id: "minutes", title: "Minutes", note: null, switches: [], groups: [], skip: "Done", stepper: minutes(payload) });
  const row = (id: string, field: string) => ({ id, label: `Name of ${id}`, answer: (payload: Payload) => ({ ...payload, [field]: id }) });
  /** Who had it, and after *Don't know* who serves it, with the minutes. */
  const who = (): PhoneFollowUp => ({
    id: "had", title: "Who had it?", note: null, switches: [], groups: [{ rows: [row(SERVER, "person")] }], skip: "Don't know",
    // The list is made from the match it is given, as the skin's own question is.
    afterSkip: (payload, view) => ("servedBy" in payload ? null : { id: "serves", title: SERVES, note: null, switches: [], groups: [{ rows: view.squads.home.members.map(({ personId }) => row(personId, "servedBy")) }], skip: "Not known", stepper: minutes(payload) }),
  });
  const asks = (question: (payload: Payload) => PhoneFollowUp | null): Partial<SkinDefV3> => ({
    tiles: () => [tile("penalty", "icehockey.suspension.start", PENALTY), tile("spare", "icehockey.goal", { by: PENALTY.by })],
    phoneFollowUp: (type, _view, payload) => (type === "icehockey.suspension.start" && !("person" in payload) ? question(payload) : null),
  });
  const opened = async (question: (payload: Payload) => PhoneFollowUp | null) => {
    const pad = await mount({ sport: HOCKEY, skin: asks(question) });
    pad.key("penalty");
    await pass(400);
    return pad;
  };
  type Pad = Awaited<ReturnType<typeof mount>>;
  const entry = async (pad: Pad) => (await pad.queue()).map((e) => e.payload);
  const stepperOf = (pad: Pad) => pad.markup().find((e) => propsOf(e)["data-role"] === "phone-follow-up-stepper")!;
  const says = (pad: Pad) => textOf(stepperOf(pad)).replace(/\s+/g, " ").trim();
  const off = (pad: Pad) => (["less", "more"] as const).map((to) => propsOf(pad.markup().find((e) => propsOf(e)["data-step"] === to)!).disabled === true);

  it("each press changes the one entry and starts its hold again, and the question stays; at the least and the most there is no further", async () => {
    const pad = await opened(alone);
    const before = (await entry(pad))[0];
    expect([pad.asks(), off(pad), before], "rig").toEqual(["Minutes", [false, false], PENALTY]);
    const seen: unknown[] = [];
    for (const to of ["more", "more", "more"] as const) {
      await pass(7_600);
      pad.step(to);
      await pass(400);
      seen.push([pad.asks(), pad.server.posts.length, off(pad), ...(await entry(pad))]);
    }
    // 24 s after the key, and none of the presses let its own 10 s run out. The third changes nothing: four is the most.
    expect(seen).toEqual([["Minutes", 0, [false, false], { ...PENALTY, minutes: 3 }], ["Minutes", 0, [false, true], { ...PENALTY, minutes: 4 }], ["Minutes", 0, [false, true], { ...PENALTY, minutes: 4 }]]);
    pad.step("less");
    await pass(400);
    pad.step("less");
    await pass(400);
    expect(await entry(pad), "at its first number the entry is what it was").toEqual([before]);
    pad.step("less");
    await pass(400);
    expect([off(pad), await entry(pad)]).toEqual([[true, false], [{ ...PENALTY, minutes: 1 }]]);
    pad.skip();
    await pass(HOLD_MS * 4);
    expect([pad.asks(), pad.server.posts.map((p) => p.payload)], "one entry").toEqual([null, [{ ...PENALTY, minutes: 1 }]]);
  });

  it("alone it draws no empty list; the number is between its two keys, with the usual one under it", async () => {
    const pad = await opened(alone);
    const sheet = renderToStaticMarkup(pad.markup().find((e) => propsOf(e)["data-role"] === "phone-follow-up")!);
    expect(sheet).not.toMatch(/<ul|<section|data-answer/);
    expect(says(pad)).toBe("−1 2 The usual time +1");
    const { role, "aria-label": name } = propsOf(stepperOf(pad));
    expect([role, name]).toEqual(["group", "Minutes"]);
    pad.step("more");
    await pass(400);
    expect(says(pad)).toBe("−1 3 Usually 2 min +1");
    expect(renderToStaticMarkup(stepperOf(pad)), "a new number is read out").toMatch(/<p aria-live="polite"[^>]*>.*3.*Usually 2 min.*<\/p>/);
  });

  it("with the skin's own words on the two keys and for the number", async () => {
    const pad = await opened((payload) => ({ ...alone(payload), stepper: { ...minutes(payload), words: { less: "−1 min", value: `${minutes(payload).value} min`, more: "+1 min" } } }));
    expect(says(pad)).toBe("−1 min 2 min The usual time +1 min");
  });

  // As in the correction of the clock: + is tapped quickly on purpose, and what it did is seen.
  it("three quick presses are three steps; one that comes while the last is still written is none, and says so", async () => {
    const pad = await opened((payload) => ({ ...alone(payload), stepper: { ...minutes(payload), max: 9 } }));
    for (let i = 0; i < 3; i++) {
      pad.step("more");
      await pass(120);
    }
    expect([await entry(pad), pad.refusal()]).toEqual([[{ ...PENALTY, minutes: 5 }], null]);
    storage.writeMs = 900;
    pad.step("more");
    await pass(400);
    pad.step("less");
    await pass(0);
    expect(pad.refusal()).toBe(en("scorepad.rejection.doublePress"));
    await pass(3_000);
    expect([await entry(pad), says(pad)]).toEqual([[{ ...PENALTY, minutes: 6 }], "−1 6 Usually 2 min +1"]);
  });

  // Each correction is a take-back and a new entry in the match's history, so the number goes out once, when the scorer is done with it.
  describe.each([["its hold is over", false], ["another device writes too, so it went at once", true]] as const)("the penalty was sent: %s", (_when, others) => {
    const AT = { at: { period: "P1", elapsed: 60 } };
    const SENT = others ? { ...PENALTY, ...AT } : PENALTY;
    /** The minutes, and who had it. */
    const both = (payload: Payload): PhoneFollowUp => ({ ...alone(payload), groups: [{ rows: [row(SERVER, "person")] }], stepper: { ...minutes(payload), max: 9 } });
    const sent = async (question: (payload: Payload) => PhoneFollowUp | null = both, skin: Partial<SkinDefV3> = {}) => {
      const pad = await mount({ sport: HOCKEY, skin: { ...asks(question), ...skin } });
      if (others) {
        pad.server.theirs("icehockey.clock", { at: { period: "P1", elapsed: 0 }, running: true });
        await pad.refresh();
        await pass(60_000);
      }
      pad.key("penalty");
      await pass(others ? 400 : HOLD_MS + 400);
      expect([pad.asks() !== null, pad.server.posts.map((p) => p.payload), await pad.queue()], "rig: it was sent").toEqual([true, [SENT], []]);
      return pad;
    };
    const steps = async (pad: Pad, ...to: ("less" | "more")[]) => {
      for (const one of to) {
        pad.step(one);
        await pass(300);
      }
    };
    const FIVE = ["more", "more", "more", "more", "more"] as const;
    const five = async (...more: Parameters<typeof sent>) => {
      const pad = await sent(...more);
      await steps(pad, ...FIVE);
      return pad;
    };
    const penalties = (pad: Pad) => pad.server.standing().filter((e) => e.type === "icehockey.suspension.start").map((e) => e.payload);
    const voids = (pad: Pad) => pad.server.rows.filter((e) => e.type === "core.void").length;
    const settled = async (pad: Pad) => {
      await pass(HOLD_MS * 4);
      return [penalties(pad), voids(pad), pad.server.posts.length, await pad.queue()];
    };
    /** One correction, with this. */
    const once = (payload: Payload) => [[{ ...SENT, ...payload }], 1, 2, []];
    const NOTHING = [[SENT], 0, 1, []];

    it("five steps change the number on the sheet, and nothing goes out for as long as it is open", async () => {
      const pad = await five();
      expect([pad.asks(), says(pad), pad.server.posts.length, await pad.queue(), pad.refusal()]).toEqual(["Minutes", "−1 7 Usually 2 min +1", 1, [], null]);
      expect([await settled(pad), says(pad)]).toEqual([NOTHING, "−1 7 Usually 2 min +1"]);
    });

    it("then an answer: one correction, with both", async () => {
      const pad = await five();
      pad.answer(SERVER);
      await pass(0);
      expect([pad.asks(), penalties(pad)]).toEqual([null, [{ ...SENT, minutes: 7, person: SERVER }]]);
      expect(await settled(pad)).toEqual(once({ minutes: 7, person: SERVER }));
    });

    it.each([
      ["skip", (pad: Pad) => pad.skip()],
      ["a tap outside", (pad: Pad) => pad.outside()],
      ["More", (pad: Pad) => pad.more()],
    ] as const)("then %s: one correction, at once", async (_name, press) => {
      const pad = await five();
      press(pad);
      await pass(0);
      expect([pad.asks(), penalties(pad)]).toEqual([null, [{ ...SENT, minutes: 7 }]]);
      expect([await settled(pad), pad.refusal()]).toEqual([once({ minutes: 7 }), null]);
    });

    it("then Back: one correction, at once, and the question is still there when the pad is opened again", async () => {
      const pad = await five();
      await pad.back();
      expect(penalties(pad)).toEqual([{ ...SENT, minutes: 7 }]);
      expect(await settled(pad)).toEqual(once({ minutes: 7 }));
      await pad.reopened();
      expect([pad.asks(), says(pad)]).toEqual(["Minutes", "−1 7 Usually 2 min +1"]);
      pad.answer(SERVER);
      await pass(400);
      expect(penalties(pad)).toEqual([{ ...SENT, minutes: 7, person: SERVER }]);
    });

    it("then the pad is gone from the page: one correction, at once", async () => {
      const pad = await five();
      pad.gone();
      await vi.advanceTimersByTimeAsync(0);
      expect(penalties(pad)).toEqual([{ ...SENT, minutes: 7 }]);
      expect(await settled(pad)).toEqual(once({ minutes: 7 }));
    });

    // A page that is closed gets no answer from its storage any more: what is not asked for inside the event is not sent.
    it("then the page is closed: it is asked for inside the event, once, though the page says a second time that it goes", async () => {
      const pad = await five();
      page.closing();
      expect(pad.server.posts.map((p) => p.payload)).toEqual([SENT, { ...SENT, minutes: 7 }]);
      page.hidden(true);
      page.closing();
      await pass(0);
      expect([await settled(pad), pad.refusal()]).toEqual([once({ minutes: 7 }), null]);
    });

    it("then another app: one correction, at once; back on the pad the question goes on, and what is stepped there is one more", async () => {
      const pad = await five();
      page.hidden(true);
      await pass(0);
      expect(penalties(pad)).toEqual([{ ...SENT, minutes: 7 }]);
      expect(await settled(pad)).toEqual(once({ minutes: 7 }));
      page.hidden(false);
      await pass(400);
      expect([pad.asks(), says(pad)]).toEqual(["Minutes", "−1 7 Usually 2 min +1"]);
      page.hidden(true);
      await pass(400);
      page.hidden(false);
      expect(pad.server.posts, "nothing new, nothing sent").toHaveLength(2);
      await steps(pad, "less", "less");
      pad.skip();
      expect(await settled(pad)).toEqual([[{ ...SENT, minutes: 5 }], 2, 3, []]);
    });

    it.each([
      ["skip", (pad: Pad) => pad.skip()],
      ["a tap outside", (pad: Pad) => pad.outside()],
      ["Back", (pad: Pad) => pad.back()],
      ["another app", () => page.hidden(true)],
      ["the page is closed", () => page.closing()],
      ["the pad is gone", (pad: Pad) => pad.gone()],
    ] as const)("up and back to the first number, then %s: nothing goes out", async (_name, press) => {
      const pad = await sent();
      await steps(pad, "more", "more", "less", "less");
      expect(says(pad)).toBe("−1 2 The usual time +1");
      await press(pad);
      expect(await settled(pad)).toEqual(NOTHING);
    });

    it("another scorer's entry between two steps: the penalty is not the last any more, so it keeps its minutes, and the scorer is told", async () => {
      const pad = await sent();
      await steps(pad, "more", "more");
      pad.server.theirs("icehockey.goal", { by: "A", kind: "pp", ...(others ? { at: { period: "P1", elapsed: 90 } } : {}) });
      await pad.refresh();
      expect([pad.asks(), pad.refusal()]).toEqual([null, en("scorepad.rejection.fallback")]);
      await pass(HOLD_MS * 4);
      expect([penalties(pad), pad.server.posts.length, await pad.queue()]).toEqual([[SENT], 1, []]);
    });

    it("without a step before it, that entry closes the question and there is nothing to tell", async () => {
      const pad = await sent();
      pad.server.theirs("icehockey.goal", { by: "A", kind: "pp", ...(others ? { at: { period: "P1", elapsed: 90 } } : {}) });
      await pad.refresh();
      expect([pad.asks(), pad.refusal()]).toEqual([null, null]);
    });

    it("the question goes for something that happened elsewhere, and the penalty is still the last: one correction", async () => {
      let nothingMore = false;
      const pad = await five((payload) => (nothingMore ? null : both(payload)));
      nothingMore = true;
      await pad.refresh();
      expect([pad.asks(), penalties(pad)]).toEqual([null, [{ ...SENT, minutes: 7 }]]);
      expect([await settled(pad), pad.refusal()]).toEqual([once({ minutes: 7 }), null]);
    });

    it("Undo between two steps takes the penalty back, and its number does not bring it back", async () => {
      const pad = await sent();
      await steps(pad, "more", "more");
      pad.undo();
      await pass(400);
      expect([pad.asks(), penalties(pad)]).toEqual([null, []]);
      page.hidden(true);
      expect([await settled(pad), pad.refusal()]).toEqual([[[], 1, 2, []], null]);
    });

    it("another scorer takes it back between two steps: the question closes, and nothing goes out or is said", async () => {
      const pad = await sent();
      await steps(pad, "more");
      pad.server.takeBack(pad.server.rows.at(-1)!.id);
      await pad.refresh();
      expect([pad.asks(), await settled(pad), pad.refusal()]).toEqual([null, [[], 1, 1, []], null]);
    });

    it("the server refuses the number: the penalty stands as it was, and the scorer is told, on the pad and beside a closed one", async () => {
      const pad = await five();
      pad.server.refusing = true;
      pad.skip();
      await pass(400);
      expect([pad.asks(), penalties(pad), pad.refusal()]).toEqual([null, [SENT], expect.stringMatching(/^A change to an entry was refused \([^)]+\)\. That action isn't valid here\.$/)]);
      const closed = await five();
      closed.server.refusing = true;
      const line = await closed.back();
      await pass(400);
      expect([penalties(closed), line()]).toEqual([[SENT], pad.refusal()]);
    });

    it.each([
      ["a tap outside", (pad: Pad) => pad.outside()],
      ["another app", () => (page.hidden(true), page.hidden(false))],
    ] as const)("the phone has no room for the correction, %s: it says so, and the penalty stands as it was", async (_name, press) => {
      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      undo.push(() => said.mockRestore());
      const pad = await five();
      storage.full = true;
      press(pad);
      await pass(400);
      expect([pad.asks(), pad.refusal(), penalties(pad)]).toEqual([null, en("scorepad.rejection.fallback"), [SENT]]);
      await pass(HOLD_MS);
      expect([pad.server.posts.length, said.mock.calls.length], "and it does not try again by itself").toEqual([1, 1]);
    });

    if (others) it("a question that was asked for: once its number has gone out, Add detail has the entry as it is now", async () => {
      const pad = await mount({ sport: HOCKEY, skin: asks((payload) => ({ ...both(payload), onRequest: true })) });
      pad.server.theirs("icehockey.clock", { at: { period: "P1", elapsed: 0 }, running: true });
      await pad.refresh();
      await pass(60_000);
      pad.key("penalty");
      await pass(400);
      pad.addDetail();
      await pass(400);
      await steps(pad, ...FIVE);
      pad.outside();
      await pass(400);
      expect([pad.asks(), penalties(pad)]).toEqual([null, [{ ...PENALTY, ...AT, minutes: 7 }]]);
      pad.addDetail();
      await pass(400);
      expect(says(pad)).toBe("−1 7 Usually 2 min +1");
      pad.answer(SERVER);
      expect(await settled(pad)).toEqual([[{ ...PENALTY, ...AT, minutes: 7, person: SERVER }], 2, 3, []]);
    });

    it("a second entry from the question's own row: the number goes first, then that entry", async () => {
      const pad = await five((payload) => ({ ...both(payload), adds: { label: "Add another", event: { type: "icehockey.suspension.start", payload: { ...PENALTY, by: HOCKEY.lineups.away.entrantId } }, asks: false } }));
      pad.add();
      await pass(HOLD_MS * 2);
      expect([pad.asks(), penalties(pad), voids(pad)]).toEqual([null, [{ ...SENT, minutes: 7 }, expect.objectContaining({ by: HOCKEY.lineups.away.entrantId, class: "minor" })], 1]);
    });

    it("skip on to another question: the number goes, and that question's answer after it", async () => {
      const pad = await five((payload) => ({ ...both(payload), afterSkip: who().afterSkip }));
      pad.skip();
      await pass(400);
      expect(pad.asks()).toBe(SERVES);
      pad.answer(SERVER_2);
      await pass(400);
      // Alone the number waits for that answer on its new hold, and they go as one.
      expect(await settled(pad)).toEqual([[{ ...SENT, minutes: 7, servedBy: SERVER_2 }], others ? 2 : 1, others ? 3 : 2, []]);
    });
  });

  it("the hold ends during a step: the penalty goes as it was, and the number waits on the sheet like any after it", async () => {
    const pad = await opened(alone);
    await pass(HOLD_MS - 400 - 100);
    storage.writeMs = 300;
    // The queue is at work when the hold ends, and the step comes behind it.
    await pass(100);
    pad.step("more");
    await pass(2_000);
    storage.writeMs = 0;
    expect([pad.asks(), says(pad), pad.server.posts.map((p) => p.payload)]).toEqual(["Minutes", "−1 3 Usually 2 min +1", [PENALTY]]);
    pad.outside();
    await pass(HOLD_MS);
    expect(pad.server.posts.map((p) => p.payload)).toEqual([PENALTY, { ...PENALTY, minutes: 3 }]);
  });

  it("and the question is closed before the step is through: the number goes all the same", async () => {
    const pad = await opened(alone);
    await pass(HOLD_MS - 400 - 100);
    storage.writeMs = 300;
    await pass(100);
    pad.step("more");
    await pass(100);
    pad.outside();
    await pass(3_000);
    storage.writeMs = 0;
    await pass(HOLD_MS);
    expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([null, [PENALTY, { ...PENALTY, minutes: 3 }]]);
  });

  describe("a question after Don't know", () => {
    it("skip sends nothing and opens it, and the hold runs on as it was; an answer after the hold is a correction, once", async () => {
      const pad = await opened(who);
      await pass(3_600);
      pad.skip();
      await pass(400);
      expect([pad.asks(), pad.has("data-answer", SERVER_2), pad.server.posts.length]).toEqual([SERVES, true, 0]);
      await pass(5_500);
      expect(pad.server.posts, "9.9 s from the key").toEqual([]);
      await pass(200);
      expect([pad.asks(), pad.server.posts.map((p) => p.payload)], "10.1 s").toEqual([SERVES, [PENALTY]]);
      pad.answer(SERVER_2);
      await pass(HOLD_MS * 2);
      expect([pad.asks(), pad.server.posts.length, pad.server.standing().map((e) => e.payload)]).toEqual([null, 2, [{ ...PENALTY, servedBy: SERVER_2 }]]);
    });

    it("its number is stepped without the first question coming back, and each step starts the hold again; the answer goes with it, as one entry", async () => {
      const pad = await opened(who);
      pad.skip();
      await pass(400);
      for (const value of [3, 4]) {
        await pass(7_000);
        pad.step("more");
        await pass(400);
        expect([pad.asks(), says(pad).startsWith(`−1 ${value} `), await entry(pad), pad.server.posts.length], `${value}`).toEqual([SERVES, true, [{ ...PENALTY, minutes: value }], 0]);
      }
      pad.answer(SERVER);
      await pass(HOLD_MS * 4);
      expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([null, [{ ...PENALTY, minutes: 4, servedBy: SERVER }]]);
    });

    it("skip in both: the penalty goes once, as it was made", async () => {
      const pad = await opened(who);
      pad.skip();
      await pass(400);
      pad.skip();
      await pass(0);
      expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([null, [PENALTY]]);
      await pass(HOLD_MS * 4);
      expect(pad.server.posts).toHaveLength(1);
    });

    it("none after all: the penalty goes at once", async () => {
      const pad = await opened(() => ({ ...who(), afterSkip: () => null }));
      pad.skip();
      await pass(0);
      expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([null, [PENALTY]]);
    });

    it("the second half of a double press on skip does not skip it too", async () => {
      const pad = await opened(who);
      const first = now();
      pad.skip();
      await pass(900); // the page is busy; by now the glass is gone
      page.press(first + 200, pad.press("data-role", "phone-follow-up-skip"));
      await pass(400);
      expect([pad.asks(), pad.server.posts.length]).toEqual([SERVES, 0]);
      pad.skip();
      await pass(0);
      expect([pad.asks(), pad.server.posts.length], "a press of its own does").toEqual([null, 1]);
    });
  });

  it("More from the question: it closes, and the penalty stays on hold with its new number", async () => {
    const pad = await opened(alone);
    pad.step("more");
    await pass(400);
    pad.more();
    await pass(400);
    expect([pad.asks(), pad.sheet(), pad.server.posts.length, await entry(pad)]).toEqual([null, en("pad.host.moreTitle"), 0, [{ ...PENALTY, minutes: 3 }]]);
    await pass(HOLD_MS);
    expect(pad.server.posts.map((p) => p.payload)).toEqual([{ ...PENALTY, minutes: 3 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// A question with a row that records an entry of its own: here a goal by the other team, with the time of the first.

describe("a row that records a second entry", () => {
  const ADD = "Add the goal";
  /** The home team's goal is asked about, and the row adds one of the away team. */
  const adding = (asks: boolean, question: Partial<PhoneFollowUp> = {}): Partial<SkinDefV3> => ({
    phoneFollowUp: (type, view, payload) =>
      payload.by === "H"
        ? { id: "add", title: "Add the goal too?", note: null, switches: [], groups: [], skip: "Not now", adds: { label: ADD, event: { type: "football.goal", payload: { by: "A", ...("at" in payload ? { at: payload.at } : {}) } }, asks }, ...question }
        : followUpOf(FOOTBALL)(type, view as PadHostView, payload),
  });
  const opened = async (asks: boolean, question?: Partial<PhoneFollowUp>, wait = 0) => {
    const pad = await mount({ skin: adding(asks, question) });
    pad.key("goal-home");
    await pass(400 + wait);
    expect([pad.asks(), pad.server.posts.length], "rig").toEqual(["Add the goal too?", wait === 0 ? 0 : 1]);
    return pad;
  };
  const both = scoreAfter(FOOTBALL, [["core.start"], ["football.goal", { by: "H" }], ["football.goal", { by: "A" }]]);
  const scorers = (pad: Awaited<ReturnType<typeof mount>>) => pad.server.standing().map((e) => [e.payload.by, e.payload.scorer]);

  it.each([["on hold", 0], ["sent", HOLD_MS]])("one press: both count, the first is first in the list, and nothing more is asked: %s", async (_name, wait) => {
    const pad = await opened(false, {}, wait);
    expect(textOf(pad.markup().find((e) => propsOf(e)["data-role"] === "phone-follow-up-adds")!)).toBe(ADD);
    pad.add();
    await pass(0);
    expect([pad.sheet(), pad.board().score, scorers(pad)]).toEqual([null, both, [["H", undefined], ["A", undefined]]]);
    await pass(HOLD_MS * 4);
    expect([pad.sheet(), pad.server.posts.length, pad.refusal()]).toEqual([null, 2, null]);
  });

  it("where the second is asked about, its own question opens, and the first goes meanwhile", async () => {
    const pad = await opened(true);
    pad.add();
    await pass(400);
    expect([pad.asks(), pad.has("data-answer", THEIR_SCORER), pad.board().score, scorers(pad)]).toEqual([WHO, true, both, [["H", undefined]]]);
    pad.answer(THEIR_SCORER);
    await pass(400);
    pad.skip();
    await pass(HOLD_MS * 4);
    expect([scorers(pad), pad.server.posts.length]).toEqual([[["H", undefined], ["A", THEIR_SCORER]], 2]);
  });

  it("its question is closed at the press, and does not wait for the phone's storage", async () => {
    const pad = await opened(true);
    storage.writeMs = 900;
    pad.add();
    await pass(300);
    expect([pad.sheet(), pad.board().score]).toEqual([null, both]);
    await pass(1_000);
    expect([pad.asks(), pad.has("data-answer", THEIR_SCORER)], "then the second one's").toEqual([WHO, true]);
    await pass(HOLD_MS * 4);
    expect(scorers(pad)).toEqual([["H", undefined], ["A", undefined]]);
  });

  it("its time is the one it was given, and not that of the press", async () => {
    const pad = await mount({ skin: adding(false) });
    pad.clock();
    await pass(60_000);
    pad.key("goal-home");
    await pass(7_000);
    pad.add();
    await pass(400);
    const at = { period: "H1", elapsed: 60 };
    expect(pad.server.standing().filter((e) => e.type === "football.goal").map((e) => e.payload)).toEqual([{ by: "H", at }, { by: "A", at }]);
  });

  it.each([[false, 80, 0], [false, 200, 900], [true, 80, 0], [true, 200, 900]])("a double press adds one goal and names nobody (asked about: %s, %i ms apart, the page busy for %i)", async (asks, apart, busy) => {
    const pad = await opened(asks);
    const first = now();
    pad.add();
    await pass(busy === 0 ? apart : busy);
    // Where the finger was there is now a name of the next question, or the row again.
    const under = pad.has("data-answer", THEIR_SCORER) ? pad.press("data-answer", THEIR_SCORER) : pad.has("data-role", "phone-follow-up-adds") ? pad.press("data-role", "phone-follow-up-adds") : () => {};
    page.press(busy === 0 ? now() : first + apart, under);
    await pass(400);
    if (asks) pad.skip();
    await pass(HOLD_MS * 4);
    expect(scorers(pad)).toEqual([["H", undefined], ["A", undefined]]);
  });

  it("skip adds nothing, and so does More", async () => {
    const skipped = await opened(false);
    skipped.skip();
    await pass(HOLD_MS * 4);
    expect(scorers(skipped)).toEqual([["H", undefined]]);
    const more = await opened(true);
    more.more();
    await pass(400);
    expect([more.asks(), more.sheet(), more.server.posts.length, (await more.queue()).length]).toEqual([null, en("pad.host.moreTitle"), 0, 1]);
    await pass(HOLD_MS * 4);
    expect(scorers(more)).toEqual([["H", undefined]]);
  });

  it.each([false, true])("Undo takes back the second one first, and then the first (asked about: %s)", async (asks) => {
    const pad = await opened(asks);
    pad.add();
    await pass(400);
    if (asks) pad.undo();
    else pad.key("undo");
    await pass(400);
    expect([pad.asks(), scorers(pad)]).toEqual([null, [["H", undefined]]]);
    pad.key("undo");
    await pass(HOLD_MS * 4);
    expect([scorers(pad), pad.board().score]).toEqual([[], scoreAfter(FOOTBALL, [["core.start"]])]);
  });

  it("stands with the question's own answers", async () => {
    const pad = await opened(false, { groups: [{ rows: [{ id: SCORER, label: "Him", answer: (p) => ({ ...p, scorer: SCORER }) }] }] });
    expect([pad.has("data-answer", SCORER), pad.has("data-role", "phone-follow-up-adds")]).toEqual([true, true]);
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.has("data-role", "phone-follow-up-adds")], "the same question again, with its row").toEqual(["Add the goal too?", true]);
    pad.add();
    await pass(400);
    expect(scorers(pad)).toEqual([["H", SCORER], ["A", undefined]]);
  });

  it("pressed while an answer is still being written it adds nothing, and says so; after it, it does", async () => {
    const pad = await opened(false, { groups: [{ rows: [{ id: SCORER, label: "Him", answer: (p) => ({ ...p, scorer: SCORER }) }] }] });
    storage.writeMs = 900;
    pad.answer(SCORER);
    await pass(300);
    pad.add();
    await pass(0);
    expect(pad.refusal()).toBe(en("scorepad.rejection.doublePress"));
    await pass(3_000);
    expect([pad.asks(), pad.mine()]).toEqual(["Add the goal too?", [{ by: "H", scorer: SCORER }]]);
    storage.writeMs = 0;
    pad.add();
    await pass(400);
    expect(scorers(pad)).toEqual([["H", SCORER], ["A", undefined]]);
  });
});

describe("a question that waits to be asked for", () => {
  const waiting = (over: Partial<SkinDefV3> = {}): Partial<SkinDefV3> => ({
    phoneFollowUp: (type, view, payload) => {
      const question = followUpOf(FOOTBALL)(type, view as PadHostView, payload);
      return question && { ...question, onRequest: true };
    },
    ...over,
  });

  it.each([["none", () => null], ["one", NOBODY_NAMED]])("the key opens no sheet and the goal is held; Add detail opens the question, and not the panel (the skin has %s)", async (_name, dock) => {
    const pad = await mount({ skin: waiting({ dock: dock as SkinDefV3["dock"] }) });
    pad.key("goal-home");
    await pass(3_000);
    expect([pad.sheet(), pad.server.posts.length, (await pad.queue()).length, pad.has("data-role", "phone-add-detail")]).toEqual([null, 0, 1, true]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks()).toBe(WHO);
    // The scorer has asked for it, so it stays through its own switches and goes on to the next.
    pad.flip("penalty");
    await pass(400);
    expect([pad.asks(), pad.on("penalty")]).toEqual([WHO, true]);
    pad.answer(SCORER);
    await pass(400);
    expect(pad.asks()).toBe(HELP);
    pad.skip();
    await pass(400);
    expect(pad.server.standing().map((e) => e.payload)).toEqual([{ ...GOAL, penalty: true, scorer: SCORER }]);
  });

  it("left alone, the goal goes when its hold is over", async () => {
    const pad = await mount({ skin: waiting() });
    pad.key("goal-home");
    await pass(HOLD_MS + 100);
    expect([pad.sheet(), pad.server.posts.map((p) => p.payload), pad.has("data-role", "phone-add-detail")]).toEqual([null, [GOAL], false]);
  });

  it("with another device in the match, but no time in the goal: nothing can come before it, so it waits", async () => {
    const pad = await mount({ skin: waiting() });
    pad.server.theirs("football.goal", { by: "A" });
    await pad.refresh();
    pad.key("goal-home");
    await pass(HOLD_MS - 100);
    expect([pad.server.posts.length, (await pad.queue()).length, pad.has("data-role", "phone-add-detail")]).toEqual([0, 1, true]);
  });
});

// The server takes no entry with an earlier time than the last one. What waits here while they record something later is lost.
describe.each([[FOOTBALL, "H1"], [HOCKEY, "P1"]] as const)("an entry that opens no question, with another device in the match: $key", (sport, period) => {
  const [scorer, helper] = starters(sport, "home") as [string, string];
  const goal = { by: sport.lineups.home.entrantId, at: { period, elapsed: 60 } };
  const their = { by: sport.lineups.away.entrantId, at: goal.at };
  const pause = (elapsed: number): [string, Payload] => [`${sport.key}.clock`, { at: { period, elapsed }, running: false }];
  type Pad = Awaited<ReturnType<typeof mount>>;
  const goals = (pad: Pad) => pad.server.standing().filter((e) => e.type === sport.goal).map((e) => e.payload);
  const canAdd = (pad: Pad) => pad.has("data-role", "phone-add-detail");
  const atOneMinute = async (skin: Partial<SkinDefV3>) => {
    const pad = await mount({ sport, skin });
    pad.server.theirs(`${sport.key}.clock`, { at: { period, elapsed: 0 }, running: true });
    await pad.refresh();
    await pass(60_000);
    pad.key("goal-home");
    await pass(0);
    return pad;
  };
  const question = followUpOf(sport);
  const waiting: Partial<SkinDefV3> = {
    phoneFollowUp: (type, view, payload) => {
      const spec = question(type, view as PadHostView, payload);
      return spec && { ...spec, onRequest: true };
    },
  };

  it.each([["none", () => null], ["one", NOBODY_NAMED]])("it goes at once, so it stands when they pause 4 s later (the skin has a panel: %s)", async (_name, dock) => {
    const pad = await atOneMinute({ ...waiting, dock: dock as SkinDefV3["dock"] });
    expect([goals(pad), pad.sheet(), await pad.queue()]).toEqual([[goal], null, []]);
    await pass(4_000);
    pad.server.theirs(...pause(64));
    await pass(HOLD_MS * 4);
    await pad.refresh();
    expect([goals(pad), pad.refusal(), pad.server.posts.length]).toEqual([[goal], null, 1]);
    expect(canAdd(pad), "an answer would go behind their pause").toBe(false);
  });

  it("Add detail stays for as long as it is the last entry; each answer is a correction, at once", async () => {
    const pad = await atOneMinute(waiting);
    await pass(HOLD_MS * 2);
    expect([pad.sheet(), canAdd(pad)]).toEqual([null, true]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks()).toBe(WHO);
    pad.answer(scorer);
    await pass(0);
    expect([pad.asks(), goals(pad)]).toEqual([HELP, [sport.scored(goal, scorer)]]);
    await pass(400);
    // Left half way, it is there again, about the goal as it is now.
    pad.outside();
    await pass(HOLD_MS);
    expect([pad.asks(), canAdd(pad)]).toEqual([null, true]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks()).toBe(HELP);
    pad.answer(helper);
    await pass(400);
    expect([pad.asks(), canAdd(pad), goals(pad)], "nothing is left to add").toEqual([null, false, [sport.assisted(sport.scored(goal, scorer), helper)]]);
    await pass(HOLD_MS * 4);
    expect([pad.server.posts.length, pad.refusal(), await pad.queue()]).toEqual([3, null, []]);
  });

  it("Add detail is about the last entry: not about one that was taken back, and not about the one before a later key", async () => {
    const pad = await atOneMinute(waiting);
    await pass(400);
    pad.key("undo");
    await pass(400);
    expect([goals(pad), canAdd(pad)]).toEqual([[], false]);
    pad.key("goal-home");
    await pass(1_000);
    pad.key("goal-away");
    await pass(400);
    pad.addDetail();
    await pass(400);
    pad.answer(starters(sport, "away")[0]!);
    await pass(HOLD_MS);
    const [first, second] = goals(pad);
    expect([first, second]).toEqual([{ by: goal.by, at: expect.anything() }, sport.scored({ by: their.by, at: expect.anything() as unknown as object }, starters(sport, "away")[0]!)]);
  });

  // On the phone as on the wide pad: a panel can only change what is on hold.
  it("one with a panel and no question about it waits for the panel, as ever", async () => {
    const pad = await atOneMinute({ dock: NOBODY_NAMED as SkinDefV3["dock"], phoneFollowUp: () => null });
    await pass(HOLD_MS - 100);
    expect([goals(pad), (await pad.queue()).length, canAdd(pad)]).toEqual([[], 1, true]);
    await pass(200);
    expect([goals(pad), canAdd(pad)]).toEqual([[goal], false]);
  });

  it("the one a question's own row records, with nothing asked about it: it goes at once, and stands when they pause 3 s later", async () => {
    const pad = await atOneMinute({
      dock: NOBODY_NAMED as SkinDefV3["dock"],
      phoneFollowUp: (type, view, payload) =>
        type === sport.goal && payload.by === goal.by ? { ...question(type, view as PadHostView, payload)!, adds: { label: "Add the other", event: { type: sport.goal, payload: their }, asks: false } } : null,
    });
    await pass(400);
    expect(pad.asks(), "rig").toBe(WHO);
    pad.add();
    await pass(0);
    expect([goals(pad), pad.sheet(), await pad.queue()]).toEqual([[goal, their], null, []]);
    await pass(3_000);
    pad.server.theirs(...pause(64));
    await pass(HOLD_MS * 4);
    await pad.refresh();
    expect([goals(pad), pad.refusal()]).toEqual([[goal, their], null]);
  });
});

it("a skin that asks nothing: the goal is sent at once, as before, and no sheet opens", async () => {
  const pad = await mount({ skin: { phoneFollowUp: undefined } });
  pad.key("goal-home");
  await pass(0);
  expect([pad.sheet(), pad.server.posts.map((p) => [p.type, p.payload])]).toEqual([null, [["football.goal", expect.objectContaining(GOAL)]]]);
  expect(await pad.queue()).toEqual([]);
});

it("a screen with room for the wide pad: the skin is not asked, and the goal goes as its dock says", async () => {
  storage.mode = null;
  const asked = vi.fn(() => null);
  const engine = resolveModuleClient("football", builtinModules.find((m) => m.key === "football")!.version);
  const server = ledger(engine, FOOTBALL.cfg, FOOTBALL.lineups, [["core.start"]]);
  const host = renderIsland(PadHostV3, {
    module: engine, cfg: FOOTBALL.cfg, stageKind: null, canOrganise: false, entrantNames: { home: "Riverside", away: "Summit" }, sideWords: {}, fixtureId: "fx-1", lineups: FOOTBALL.lineups,
    identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn: server.fetchFn }), entitlements: {},
    initialEvents: server.rows.map(envelopeOf), queueDbName: `follow-up-${++n}`, skin: skinOf(FOOTBALL, { phoneFollowUp: asked }), auth: { kind: "device_link", token: "dl_secret" },
    phone: { open: true, onBack: () => {} },
  } satisfies PadHostV3Props);
  undo.push(() => host.unmount());
  await pass(400);
  const grid = propsOf(host.tree().find((e) => e.type === TileGrid)!) as unknown as { onAction: (action: TileSpec["action"]) => void };
  page.press(now(), () => grid.onAction({ event: { type: "football.goal", payload: GOAL } } as TileSpec["action"]));
  await pass(0);
  expect([asked.mock.calls.length, server.posts.length]).toEqual([0, 1]);
});

it("a skin that asks nothing about this entry: the same", async () => {
  const pad = await mount({ skin: { phoneFollowUp: () => null } });
  pad.key("goal-home");
  await pass(0);
  expect([pad.sheet(), pad.server.posts.length, await pad.queue()]).toEqual([null, 1, []]);
});

describe("an entry a skin has nothing to ask about, though its wide pad has a panel for it", () => {
  const silent = (over: Partial<SkinDefV3> = {}): Partial<SkinDefV3> => ({ dock: NOBODY_NAMED, phoneFollowUp: () => null, phoneAsksNothing: () => true, ...over });

  it("goes at once; no sheet, no Add detail, and the list of entries does not call it unfinished", async () => {
    const pad = await mount({ skin: silent() });
    pad.key("goal-home");
    await pass(0);
    expect([pad.sheet(), pad.server.posts.map((p) => p.payload), await pad.queue(), pad.has("data-role", "phone-add-detail")]).toEqual([null, [GOAL], [], false]);
    await pass(400);
    expect(pad.unfinished("football.goal", GOAL)).toBe(false);
    const other = await mount({ skin: silent({ phoneAsksNothing: () => false }) });
    expect(other.unfinished("football.goal", GOAL), "the panel is there for it").toBe(true);
  });

  it("is unfinished on the wide pad, which has the panel: the same entry, before and after the phone is turned", async () => {
    const pad = await mount({ skin: silent() });
    expect(pad.unfinished("football.goal", GOAL), "on the phone").toBe(false);
    const wide = await pad.turn();
    const { isPartial } = propsOf(wide.tree().find((e) => e.type === ActivityPanel)!) as unknown as { isPartial: (type: string, payload: Payload) => boolean };
    expect([isPartial("football.goal", GOAL), isPartial("football.goal", { ...GOAL, scorer: SCORER })], "on the wide pad").toEqual([true, false]);
  });

  it("two in a row are two entries, and Undo takes the last one back", async () => {
    const pad = await mount({ skin: silent() });
    pad.key("goal-home");
    await pass(1_000);
    pad.key("goal-away");
    await pass(1_000);
    expect(pad.mine()).toEqual([GOAL, { by: "A" }]);
    pad.key("undo");
    await pass(400);
    expect([pad.mine(), pad.has("data-role", "phone-add-detail")]).toEqual([[GOAL], false]);
  });

  it("a question comes first, and once it is answered the panel does not follow it", async () => {
    const asks: SkinDefV3["phoneFollowUp"] = (type, view, payload) => ("scorer" in payload ? null : followUpOf(FOOTBALL)(type, view as PadHostView, payload));
    const pad = await mount({ skin: silent({ phoneFollowUp: asks, phoneAsksNothing: (_type, _view, payload) => "scorer" in payload }) });
    pad.key("goal-home");
    await pass(400);
    pad.answer(SCORER);
    await pass(400);
    expect([pad.asks(), pad.server.posts.map((p) => p.payload)]).toEqual([null, [{ ...GOAL, scorer: SCORER }]]);
  });
});
