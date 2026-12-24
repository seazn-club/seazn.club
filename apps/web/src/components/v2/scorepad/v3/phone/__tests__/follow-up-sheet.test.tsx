// The question that opens by itself after an entry, through the REAL host: queue, holds, transport, fold, corrections. The skin is a small one with two
// questions of its own over a real sport's engine, and the server below folds every entry with that engine too, so nothing is recorded here that the
// product would refuse. A press goes the way a finger's does: through the glass, then the sheet's guard, then the button.
//
// Neither the host nor the sheet asks which sport it is. The first sequence runs on two sports; the rest on one, because only the skin differs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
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
import { TileGrid } from "../../tile-grid";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import type { PadHostView, SkinDefV3, TileSpec } from "../../types";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { TapGuard } from "../tap-guard";
import type { PhoneBoardSpec, PhoneFollowUp } from "../types";

/** `writeMs`: how long the phone's storage takes to write an entry. `full`: it cannot. `mode`: which pad the screen has room for. */
const storage = vi.hoisted(() => ({ writeMs: 0, full: false, stores: new Map<string, unknown>(), mode: "phone" as "phone" | null }));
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
type Payload = Record<string, unknown>;
type Spec = readonly [type: string, payload?: Payload];

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The server: a ledger, one entry a request, each folded by the engine before it is taken.

interface Row {
  id: string;
  seq: number;
  type: string;
  payload: Payload;
  recorded_at: string;
  recorded_by: null;
  device_link_id: string;
  voids_event_id: string | null;
  idempotency_key: string | null;
}
type Post = { type: string; payload: Payload; expected_seq: number; idempotency_key: string; replaces_event_id?: string };
const envelopeOf = (row: Row): EventEnvelope => ({
  id: row.id, fixtureId: "fx-1", seq: row.seq, type: row.type, payload: row.payload, recordedAt: row.recorded_at, recordedBy: null,
  ...(row.voids_event_id === null ? {} : { voids: row.voids_event_id }),
});

function ledger(sport: AnySportModule, cfg: unknown, lineups: LineupPair, opened: readonly Spec[]) {
  const rows: Row[] = [];
  const add = (type: string, payload: Payload, more: Partial<Row> = {}): Row => {
    const seq = rows.length + 1;
    const row: Row = { id: `srv-${seq}`, seq, type, payload, recorded_at: "2026-12-24T10:00:00.000Z", recorded_by: null, device_link_id: "dl-1", voids_event_id: null, idempotency_key: null, ...more };
    foldMatch(sport, cfg, lineups, [...rows, row].map(envelopeOf)); // throws what the server would refuse
    rows.push(row);
    return row;
  };
  for (const [type, payload] of opened) add(type, payload ?? {});
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const server = {
    rows,
    /** What the pad asked for, in order. A request that never arrived is not in it. */
    posts: [] as Post[],
    offline: false,
    refusing: false,
    /** An entry by another scorer. */
    theirs: (type: string, payload: Payload) => add(type, payload, { device_link_id: "dl-2" }),
    takeBack: (id: string) => add("core.void", { event_id: id }, { voids_event_id: id, device_link_id: "dl-2" }),
    /** The entries that count, less those the match opened with. */
    standing: () => rows.slice(opened.length).filter((row) => row.type !== "core.void" && !rows.some((v) => v.voids_event_id === row.id)).map(({ type, payload }) => ({ type, payload })),
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (server.offline) throw new TypeError("offline");
      const url = new URL(String(input), "http://pad.test");
      if (init?.method !== "POST") {
        if (url.pathname.endsWith("/state")) return json(200, { ok: true, data: { status: "in_play", last_seq: rows.length, state: null, summary: null, outcome: null } });
        return json(200, { ok: true, data: rows.filter((row) => row.seq > Number(url.searchParams.get("since_seq") ?? 0)) });
      }
      const body = JSON.parse(String(init.body)) as Post;
      server.posts.push(body);
      if (server.refusing) return json(422, { ok: false, error: { code: "VALIDATION", message: "raw" } });
      if (body.expected_seq !== rows.length) return json(409, { ok: false, error: { code: "SEQ_CONFLICT", message: "raw", current_seq: rows.length } });
      const target = body.type === "core.void" ? String(body.payload.event_id) : body.replaces_event_id;
      if (target !== undefined && !rows.some((row) => row.id === target)) return json(409, { ok: false, error: { code: "UNDO_TARGET_MISSING", message: target } });
      const struck = target === undefined ? null : add("core.void", { event_id: target }, { voids_event_id: target });
      const row = body.type === "core.void" ? struck! : add(body.type, body.payload, { idempotency_key: body.idempotency_key });
      return json(201, {
        ok: true,
        data: { seq: row.seq, state_summary: null, outcome: null, status: "in_play", event_id: row.id, ...(struck === null || struck === row ? {} : { void_event: { seq: struck.seq, event_id: struck.id } }) },
      });
    }) as typeof fetch,
  };
  return server;
}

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
let page: { press: (madeAt: number, handler: () => void) => void; focus: () => void };
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { event: undefined as Event | undefined });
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
  };
  await pass(10_000); // a page that has been open for a while, so no press falls at the clock's zero
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  drawn.clear();
  storage.writeMs = 0;
  storage.full = false;
  storage.mode = "phone";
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
    rows: [{ height: "action", keys: [{ tile: "goal-home", look: "plain" }, { tile: "goal-away", look: "plain" }, { tile: "kick-home", look: "plain" }] }, { height: "action", keys: [{ control: "undo" }, { control: "more" }] }],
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

async function mount({ sport = FOOTBALL, cfg = sport.cfg, opened = [["core.start"]], skin = {} }: { sport?: Sport; cfg?: unknown; opened?: readonly Spec[]; skin?: Partial<SkinDefV3> } = {}) {
  const engine = resolveModuleClient(sport.key, builtinModules.find((m) => m.key === sport.key)!.version);
  const server = ledger(engine, cfg, sport.lineups, opened);
  const queueDbName = `follow-up-${++n}`;
  let events: readonly EventEnvelope[] = [];
  const props: PadHostV3Props = {
    module: engine, cfg, stageKind: null, canOrganise: false, entrantNames: { home: "Riverside", away: "Summit" }, sideWords: {}, fixtureId: "fx-1", lineups: sport.lineups,
    identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn: server.fetchFn }), entitlements: {},
    initialEvents: server.rows.map(envelopeOf), queueDbName, skin: skinOf(sport, skin), auth: { kind: "device_link", token: "dl_secret" },
    phone: { open: true, onBack: () => {} }, onEvents: (list) => void (events = list),
  };
  const host = renderIsland(PadHostV3, props);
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
  undo.push(() => (host.unmount(), pad.unmount(), glass?.pane.unmount(), sheet?.unmount()));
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
    press,
    key: (id: string) => tap("data-key", id),
    answer: (id: string) => tap("data-answer", id),
    flip: (id: string) => tap("data-switch", id),
    skip: () => tap("data-role", "phone-follow-up-skip"),
    undo: () => tap("data-role", "phone-follow-up-undo"),
    more: () => tap("data-role", "phone-follow-up-more"),
    addDetail: () => tap("data-role", "phone-add-detail"),
    outside: () => page.press(now(), propsOf(find(PhoneSheet)!).onDismiss as () => void),
    /** The title of the question that is open, or null. */
    asks: () => (deep(pad.tree()[0]).some((e) => propsOf(e)["data-role"] === "phone-follow-up") ? (propsOf(find(PhoneSheet)!).title as string) : null),
    sheet: () => (find(PhoneSheet) === undefined ? null : (propsOf(find(PhoneSheet)!).title as string)),
    has: (attribute: string, value: string) => button(attribute, value) !== undefined,
    /** Which list the sheet scrolls: another key is another one, at its top. */
    list: () => sheet!.tree().find((e) => String(propsOf(e).className).includes("overflow-y-auto"))!.key,
    on: (id: string) => propsOf(button("data-switch", id)!)["aria-checked"],
    /** What the board says the score is, and the result over it. */
    board: () => ({ score: (fromHost().spec!.board as { big: string }).big, result: fromHost().spec!.result }),
    /** What counts on this phone's own copy of the match, beyond what it opened with. */
    mine: () => stands().map((e) => e.payload as Payload),
    refusal: () => fromHost().refusal?.text ?? null,
    /** The page hands the pad the server's list again, as it does when another scorer has recorded something. */
    async refresh() {
      props.initialEvents = server.rows.map(envelopeOf);
      host.rerender({ ...props });
      await pass(0);
    },
    openActivity: () => (propsOf(deep(pad.tree()[0]).find((e) => propsOf(e).onActivity !== undefined)!).onActivity as () => void)(),
    amend: (id: string) => page.press(now(), () => (propsOf(find(ActivityPanel)!).onAmend as (id: string) => void)(id)),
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

  it("an entry with no question after it, the goal still on hold: Add detail asks about the goal, and its answer goes in", async () => {
    const ask = followUpOf(FOOTBALL);
    const pad = await mount({ skin: { phoneFollowUp: (type, view, payload) => (payload.by === "A" ? null : ask(type, view as PadHostView, payload)) } });
    pad.key("goal-home");
    await pass(400);
    pad.outside();
    await pass(400);
    pad.key("goal-away");
    await pass(400);
    expect([pad.asks(), pad.mine().length], "rig: both on the phone").toEqual([null, 2]);
    pad.addDetail();
    await pass(400);
    expect(pad.asks()).toBe(WHO);
    pad.answer(SCORER);
    await pass(400);
    pad.skip();
    await pass(400);
    expect(pad.server.standing().map((e) => [e.payload.by, e.payload.scorer])).toEqual([["H", SCORER], ["A", undefined]]);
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
    expect([pad.asks(), pad.has("data-role", "phone-add-detail")]).toEqual([null, true]);
  });

  // A red card takes him off the pitch at once. The list is of the match in which he was shown it.
  it.each([
    ["on hold", 400, async () => {}],
    ["sent", HOLD_MS + 400, async () => {}],
    ["sent, and his name too", HOLD_MS + 400, async () => pass(HOLD_MS + 400)],
    ["sent, the question closed and opened again", HOLD_MS + 400, async (pad: Awaited<ReturnType<typeof mount>>) => (pad.outside(), await pass(400), pad.addDetail(), await pass(400))],
  ])("the player just named is still in the next question's list: %s", async (_name, wait, then) => {
    const onPitch = (view: PadHostView) => (view.state as { squads: Record<"home", { onPitch: string[] }> }).squads.home.onPitch;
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
    const chips = (payload: Payload | undefined) => (payload?.scorer === undefined ? [{ id: "s", label: "history.undo" as const, mutate: (p: Payload) => ({ ...p, scorer: SCORER }) }] : []);
    const pad = await mount({ skin: { dock: (_type, _view, payload) => ({ title: "", chips: chips(payload) }) } });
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
    expect(textOf(el("data-answer", "a")).replace(/\s+/g, " ")).toBe("9 Nowak on a yellow");
    expect(renderToStaticMarkup(el("data-answer", "b"))).toMatch(/^<button[^>]*disabled=""[\s\S]*Sent off/);
    pad.answer("b");
    await pass(0);
    expect(pad.asks(), "a tap on it does nothing").toBe(WHO);
    expect(propsOf(el("data-switch", "penalty")).role).toBe("switch");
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
