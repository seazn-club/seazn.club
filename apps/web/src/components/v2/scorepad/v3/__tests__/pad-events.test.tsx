// What the scoring pad tells analytics: `scoring_pad_opened`, `scoring_pad_first_entry` and `scoring_pad_action`. The REAL pad host and
// phone pad (queue, transport, fold, skins), the real `track` and the real consent rules. Stood in are PostHog's client, which hears an
// event only while it is opted in, as the SDK does, so nothing is ever sent; and the two things that need a screen: which layout this
// width gets, and the height measured on it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { recordConsentChoice } from "@/components/cookie-consent";
import type { SideInfo } from "@/components/v2/fixture-console";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "@/lib/consent";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../module-client";
import { enqueue, HOLD_MS } from "../../queue";
import { indexedDbQueueStore, type QueueStore } from "../../queue-store";
import { lineupPairFrom, personNamesFrom } from "../../registry";
import { deviceLinkTransport } from "../../transport";
import { HUMAN_FASTEST_REPEAT_MS } from "../../use-pad-pipeline";
import { ActionFormList } from "../action-form";
import { GuidedSheet } from "../guided-sheet";
import { PadHostV3, type PadHostV3Props } from "../pad-host";
import { ClockBoard } from "../phone/clock-board";
import { fitBoard } from "../phone/fit-board";
import { InningsBoard } from "../phone/innings-board";
import { PhonePad, type PhonePadProps } from "../phone/phone-pad";
import { PhoneSheet } from "../phone/phone-sheet";
import { PhoneShell } from "../phone/phone-shell";
import { PlayersSheet } from "../phone/players-sheet";
import { QuestionSheet } from "../phone/question-sheet";
import { hasPhoneBoard, resolvePad } from "../registry";
import { icehockeySpec } from "../skins/icehockey";
import { icehockeyPhoneFacts } from "../skins/icehockey-phone";
import { makePeriodPhone } from "../skins/period-phone";
import { makePeriodSkin } from "../skins/period-shared";
import { TileGrid } from "../tile-grid";
import { MORE_SHEET_KEY, type SkinDefV3, type TileSpec } from "../types";

const posthog = vi.hoisted(() => {
  const client = {
    __loaded: true,
    on: false,
    broken: false,
    heard: [] as { event: string; properties?: Record<string, unknown> }[],
    capture: (event: string, properties?: Record<string, unknown>): void => {
      if (client.broken) throw new Error("the tracker is broken");
      if (client.on) client.heard.push({ event, properties });
    },
    opt_in_capturing: (): void => void (client.on = true),
    opt_out_capturing: (): void => void (client.on = false),
  };
  return client;
});
vi.mock("posthog-js", () => ({ default: posthog }));

const screen = vi.hoisted(() => ({ mode: "wide" as "unknown" | "phone" | "wide", height: 844 as number | null }));
vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("../phone/fit-board", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../phone/fit-board")>()),
  useUsableHeight: () => ({ height: screen.height, beyond: 0, probe: { current: null }, above: { current: null }, result: { current: null }, last: { current: null } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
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
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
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

// ------------------------------------------------------------------------------------------------------------------------ the rig

const local = new Map<string, string>();
const undo: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers(); // no test waits for a real clock, so none depends on how fast the machine is
  screen.mode = "wide";
  screen.height = 844;
  Object.assign(posthog, { on: false, broken: false });
  posthog.heard.length = 0;
  local.clear();
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) };
  const page = new EventTarget();
  const events = { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), dispatchEvent: page.dispatchEvent.bind(page) };
  vi.stubGlobal("localStorage", storage);
  for (const [name, method] of Object.entries(events)) vi.stubGlobal(name, method);
  vi.stubGlobal("window", { localStorage: storage, location: new URL("https://seaznsports.com/score/dl_secret"), matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), ...events });
  vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
});
afterEach(async () => {
  for (const f of undo.splice(0).reverse()) f();
  await settle(); // a pad that leaves sends what it still holds, and needs the page for it
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** The choice an earlier page left behind. */
const accepted = () => {
  local.set(CONSENT_KEY, "accepted");
  local.set(CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION);
  posthog.on = true;
};
/** Lets everything that is not waiting for the clock finish. The clock stands still. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
};
const heard = (event: string) => posthog.heard.filter((said) => said.event === `scoring_pad_${event}`).map(({ properties }) => properties!);
const actions = () => heard("action").map(({ action, from }) => (from === undefined ? action : `${action} from ${from}`));

const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const player = (side: string, i: number) => `${side.slice(0, 8)}-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`;
const A = (i: number) => player(AWAY, i);
const side = (id: string, name: string, p: string): SideInfo => {
  const members = Array.from({ length: 11 }, (_, i) => ({ person_id: player(id, i + 1), full_name: `${p} ${i + 1}` }));
  return { id, name, members, lineup: members.map((m, i) => ({ ...m, slot: "starting", order_no: i + 1, roles: [], position_key: null })) } as unknown as SideInfo;
};
const SIDES = [side(HOME, "Riverside", "Hana"), side(AWAY, "Summit", "Aden")] as const;
const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({ id: `e-${seq}`, fixtureId: "fx", seq, type, payload, recordedAt: "2026-12-22T10:00:00.000Z", recordedBy: null });

const POINT: TileSpec = { id: "one", label: "history.undo", labelText: "One", kind: "primary", phases: ["live"], action: { event: { type: "generic.score", payload: { by: HOME, points: 1 } } } } as TileSpec;
const TWO: TileSpec = { ...POINT, id: "two", action: { event: { type: "generic.score", payload: { by: AWAY, points: 2 } } } } as TileSpec;
/** The generic pad with keys that record a point, and a phone board of its own: nothing here is a sport's. */
const plainSkin = (over: Partial<SkinDefV3> = {}): SkinDefV3 => ({
  ...resolvePad("generic", en),
  tiles: () => [POINT, TWO, { ...POINT, id: "spare" }],
  dock: () => null,
  phoneBoard: () => ({
    board: { kind: "innings", title: "Riverside", big: "0", bigNote: "", lines: [], people: [], strip: null, previous: null, facts: [], notice: null },
    rows: [{ height: "action", keys: [{ tile: "one", look: "run" }, { tile: "two", look: "run" }, { control: "undo" }, { control: "more" }] }],
    undo: "key",
    question: null,
    result: null,
    extraActions: [],
    players: [{ heading: "Riverside", people: [{ id: player(HOME, 1), name: "Hana 1", figures: "" }] }],
  }),
  ...over,
});
const generic = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };

let n = 0;
interface Rig {
  sport?: string;
  cfg?: unknown;
  over?: Partial<PadHostV3Props>;
  /** Asked for each entry, with what it is. */
  refuse?: (payload: Record<string, unknown>) => boolean;
  /** What it says when it refuses one. */
  code?: string;
  /** The server answers an entry only after this. */
  answer?: () => Promise<void>;
}
/** A server that keeps an entry waiting until it is told to answer. */
function slowServer() {
  let release = () => {};
  let wait = Promise.resolve();
  return { answer: () => wait, hold: () => void (wait = new Promise<void>((r) => (release = r))), release: () => release() };
}
/** The host of one match. Every match is a new one unless `over.fixtureId` says otherwise. */
function mount({ sport = "generic", cfg, over = {}, refuse = () => false, code = "ILLEGAL_EVENT", answer = async () => {} }: Rig = {}) {
  const sent: string[] = [];
  const ledger = (over.initialEvents ?? [env(1, "core.start", {})]).map(({ id, seq, type, payload, recordedAt }) => ({ id, fixture_id: "fx", seq, type, payload, recorded_at: recordedAt, recorded_by: null, device_link_id: null as string | null, voids_event_id: null as string | null }));
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    if (init?.method === "POST") {
      const { type, payload } = JSON.parse(String(init.body));
      sent.push(type);
      await answer();
      if (refuse(payload)) return new Response(JSON.stringify({ ok: false, error: { code, message: "raw" } }), { status: 422 });
      const row = { ...ledger[0]!, id: `s-${ledger.length + 1}`, seq: ledger.length + 1, type, payload, device_link_id: "dl-1", voids_event_id: type === "core.void" ? payload.event_id : null };
      ledger.push(row);
      return reply({ event_id: row.id, seq: row.seq, state_summary: null, outcome: null, status: "in_play" });
    }
    const url = new URL(String(input), "http://test");
    if (url.pathname.endsWith("/state")) return reply({ status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null });
    return reply(ledger.filter(({ seq }) => seq > Number(url.searchParams.get("since_seq") ?? 0)));
  }) as typeof fetch;
  const found = builtinModules.find((m) => m.key === sport)!;
  const engine = resolveModuleClient(sport, found.version);
  const id = ++n;
  const props: PadHostV3Props = {
    module: engine,
    cfg: engine.configSchema.parse(cfg ?? (sport === "generic" ? generic : Object.values(found.variants)[0])),
    stageKind: null,
    canOrganise: false,
    entrantNames: { home: "Riverside", away: "Summit" },
    sideWords: {},
    fixtureId: `fx-${id}`,
    lineups: lineupPairFrom(...SIDES),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    entitlements: {},
    initialEvents: [env(1, "core.start", {})],
    queueDbName: `pad-events-${id}`,
    skin: sport === "generic" ? plainSkin() : resolvePad(sport, en),
    auth: { kind: "device_link", token: "dl_secret" },
    personNames: personNamesFrom(...SIDES),
    phone: { open: true, onBack: () => {} },
    ...over,
  };
  const island = renderIsland(PadHostV3, props, undefined, { hydrate: true });
  undo.push(() => island.unmount());
  const host = (type: unknown) => island.tree().find((e) => e.type === type);
  return { sent, hostProps: props, island, host, tap: (tile: TileSpec) => (propsOf(host(TileGrid) ?? host(PhonePad)!).onAction as (a: TileSpec["action"]) => void)(tile.action) };
}

/** The same on a phone, with the phone pad's own state live over the host's newest props. */
function mountPhone(rig: Rig = {}) {
  screen.mode = "phone";
  const pad = mount(rig);
  const props = () => propsOf(pad.host(PhonePad)!) as unknown as PhonePadProps;
  const phone = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, props());
  undo.push(() => phone.unmount());
  const tree = () => (phone.rerender(props()), phone.tree());
  const find = (type: unknown) => tree().find((e) => e.type === type);
  const inside = (type: unknown): ReactElement[] => {
    const own = renderIsland(type as (p: never) => ReactNode, propsOf(find(type)!) as never);
    undo.push(() => own.unmount());
    return own.tree();
  };
  const key = (id: string) => press(by(tree(), "data-key", id));
  /** The row of an engine action in More's own list, which the host draws. */
  const openMore = (type: string) => (propsOf(props().moreList(() => {}) as ReactElement).onOpenSheet as (type: string) => boolean)(type);
  return { ...pad, phone, props, tree, find, inside, key, openMore };
}
/** One press read as two, before the pad is drawn again and with no time between them. */
const pressTwice = (pad: Pick<ReturnType<typeof mount>, "host">, tile: TileSpec) => {
  const onAction = propsOf(pad.host(TileGrid)!).onAction as (a: TileSpec["action"]) => void;
  onAction(tile.action);
  onAction(tile.action);
};
const press = (el: ReactElement | undefined) => {
  expect(el, "there is something to tap").toBeDefined();
  expect(propsOf(el!).disabled ?? false, "and it can be tapped").toBe(false);
  (propsOf(el!).onClick as () => void)();
};
const by = (tree: readonly ReactElement[], attr: string, value: string) => tree.find((e) => propsOf(e)[attr] === value);

const STANDARD = { sport_key: "generic", layout: "standard", surface: "courtside" };
const PHONE = { ...STANDARD, layout: "phone" };

// --------------------------------------------------------------------------------------------------------------------- the events

describe("scoring_pad_opened", () => {
  it("every sport's pad, in the standard layout: once, with the sport, the layout and the surface and nothing else", () => {
    accepted();
    let checked = 0;
    for (const { key } of builtinModules) {
      for (const [surface, auth] of [["courtside", { kind: "device_link", token: "dl_secret" }], ["console", { kind: "session" }]] as const) {
        posthog.heard.length = 0;
        mount({ sport: key, over: { auth } });
        expect(posthog.heard, `${key}, ${surface}`).toEqual([{ event: "scoring_pad_opened", properties: { sport_key: key, layout: "standard", surface } }]);
        checked += 1;
      }
    }
    expect(checked, "sports by surfaces").toBeGreaterThan(20);
  });

  it("every sport with a phone board, on a phone: once, with the height the board gets as well", () => {
    accepted();
    const sports = builtinModules.filter(({ key }) => hasPhoneBoard(key));
    expect(sports.length, "sports with a phone board").toBeGreaterThan(0);
    for (const { key } of sports) {
      posthog.heard.length = 0;
      mountPhone({ sport: key });
      expect(posthog.heard, key).toEqual([{ event: "scoring_pad_opened", properties: { sport_key: key, layout: "phone", surface: "courtside", height: "810_up" } }]);
    }
  });

  it("the bands of height are the board's own: each name holds exactly the heights with the same detail", () => {
    accepted();
    const bands = [["under_748", 0, 747], ["748_809", 748, 809], ["810_up", 810, 1200]] as const;
    const detail = (height: number) => JSON.stringify([fitBoard(height).previous, fitBoard(height).facts]);
    const steps = Array.from({ length: 801 }, (_, i) => 400 + i).filter((height) => detail(height) !== detail(height - 1));
    expect(steps, "where the board gains a part").toEqual(bands.slice(1).map(([, from]) => from));
    let checked = 0;
    for (const [height, from, to] of bands) {
      for (const at of [Math.max(from, 440), to]) {
        screen.height = at;
        posthog.heard.length = 0;
        mountPhone();
        expect(heard("opened"), `${at}px`).toEqual([{ ...PHONE, height }]);
        checked += 1;
      }
    }
    expect(checked).toBe(6);
  });

  it("not again on a re-render, on a phone turned on its side and back, or when the pad is mounted again; another match is its own", () => {
    accepted();
    const pad = mountPhone();
    pad.tree();
    screen.height = 700;
    pad.tree();
    screen.mode = "wide";
    pad.island.rerender({ ...pad.hostProps, phone: { open: true, onBack: () => {} } });
    screen.mode = "phone";
    pad.island.rerender({ ...pad.hostProps });
    pad.tree();
    const { fixtureId } = pad.hostProps;
    pad.island.unmount();
    mountPhone({ over: { fixtureId } });
    screen.mode = "wide";
    mount({ over: { fixtureId } });
    expect(heard("opened")).toEqual([{ ...PHONE, height: "810_up" }]);
    mount();
    expect(heard("opened")).toHaveLength(2);
  });

  it("waits until the pad is on the screen: the layout known, the height measured, the phone pad open", () => {
    accepted();
    screen.mode = "unknown";
    const pad = mount();
    expect(posthog.heard).toEqual([]);
    screen.mode = "phone";
    pad.island.rerender({ ...pad.hostProps, phone: { open: false, onBack: () => {} } });
    expect(posthog.heard, "closed: only the button that opens it is there").toEqual([]);

    screen.height = null;
    const phone = mountPhone();
    expect(posthog.heard).toEqual([]);
    screen.height = 747;
    phone.tree();
    expect(heard("opened")).toEqual([{ ...PHONE, height: "under_748" }]);
  });
});

describe("consent", () => {
  it.each([["standard", mount], ["phone", mountPhone]] as const)("%s: nothing before the Accept; opened is sent at it, what was done before it never", async (layout, open) => {
    const pad = open();
    await settle();
    pad.tap(POINT);
    await settle();
    expect(pad.sent, "premise: the point is recorded").toEqual(["generic.score"]);
    expect(posthog.heard).toEqual([]);
    recordConsentChoice("accepted");
    if (layout === "phone") (pad as ReturnType<typeof mountPhone>).tree();
    expect(posthog.heard.map(({ event }) => event)).toEqual(["scoring_pad_opened"]);
    expect(heard("opened")[0]).toMatchObject({ layout });
    pad.tap(TWO);
    await settle();
    expect(pad.sent).toHaveLength(2);
    expect(heard("first_entry"), "the second entry is not the first").toEqual([]);
  });

  it("declined: nothing, ever", async () => {
    const pad = mountPhone();
    recordConsentChoice("rejected");
    pad.key("one");
    await settle();
    pad.key("undo");
    await settle();
    pad.key("more");
    expect(pad.sent).toEqual(["generic.score", "core.void"]);
    expect(posthog.heard).toEqual([]);
  });
});

describe("scoring_pad_first_entry", () => {
  it.each([["standard", mount, STANDARD], ["phone", mountPhone, PHONE]] as const)("%s: once, for the first entry recorded, and never one a ball", async (_layout, open, fields) => {
    accepted();
    const pad = open();
    await settle();
    expect(heard("first_entry")).toEqual([]);
    for (const tile of [POINT, TWO, POINT]) {
      pad.tap(tile);
      await settle();
    }
    expect(pad.sent, "premise: three entries").toHaveLength(3);
    expect(heard("first_entry")).toEqual([fields]);
    expect(posthog.heard, "opened, first entry, and nothing for the other two").toHaveLength(2);
  });

  it("a tap that waits for its detail counts when the pad takes it, not when it is sent", async () => {
    accepted();
    const chip = { id: "bonus", label: "history.undo", mutate: (p: Record<string, unknown>) => p } as const;
    const pad = mount({ over: { skin: plainSkin({ dock: () => ({ title: "Who?", chips: [chip] }) }) } });
    await settle();
    pad.tap(POINT);
    await settle();
    expect(pad.sent, "premise: held").toEqual([]);
    expect(heard("first_entry")).toEqual([STANDARD]);
  });

  it("a key pressed twice at once is one entry, and it counts although the second press is refused", async () => {
    accepted();
    const server = slowServer();
    server.hold();
    const pad = mount({ answer: server.answer });
    await settle();
    pressTwice(pad, POINT);
    server.release();
    await settle();
    expect(pad.sent).toEqual(["generic.score"]);
    expect(by(pad.island.tree(), "data-role", "v3-rejection"), "premise: the second press is on the screen as not recorded").toBeDefined();
    expect(heard("first_entry")).toEqual([STANDARD]);
  });

  it("a refused key pressed twice at once sends nothing, before the answer or after it; the next good one is the first", async () => {
    accepted();
    let refuse = true;
    const server = slowServer();
    server.hold();
    const pad = mount({ refuse: () => refuse, answer: server.answer });
    await settle();
    pressTwice(pad, POINT);
    await settle();
    expect(pad.sent, "premise: sent, not answered yet").toEqual(["generic.score"]);
    expect(by(pad.island.tree(), "data-role", "v3-rejection"), "premise: the pad says the second press was not recorded").toBeDefined();
    expect(heard("first_entry"), "before the answer").toEqual([]);
    server.release();
    await settle();
    expect(pad.sent, "premise: there was no second entry").toHaveLength(1);
    expect(heard("first_entry"), "after it").toEqual([]);
    refuse = false;
    pad.tap(TWO);
    await settle();
    expect(heard("first_entry")).toEqual([STANDARD]);
  });

  it("a good entry with a refused one behind it is reported, once, with no later entry needed", async () => {
    accepted();
    const server = slowServer();
    server.hold();
    const pad = mount({ refuse: ({ points }) => points === 2, answer: server.answer });
    await settle();
    pad.tap(POINT);
    pad.tap(TWO);
    await settle();
    expect(heard("first_entry"), "nobody has answered yet").toEqual([]);
    server.release();
    await settle();
    expect(pad.sent, "premise: both were sent, one after the other").toEqual(["generic.score", "generic.score"]);
    expect(by(pad.island.tree(), "data-role", "v3-rejection"), "premise: the second was refused").toBeDefined();
    expect(heard("first_entry")).toEqual([STANDARD]);
  });

  it("says the layout it was tapped in, though the phone is turned before the server answers", async () => {
    accepted();
    const server = slowServer();
    server.hold();
    const pad = mountPhone({ answer: server.answer });
    await settle();
    pad.key("one");
    await settle();
    screen.mode = "wide";
    pad.island.rerender({ ...pad.hostProps });
    expect(pad.host(TileGrid), "premise: turned").toBeDefined();
    server.release();
    await settle();
    expect(heard("first_entry")).toEqual([PHONE]);
  });

  it.each([
    ["sent at once", {}],
    ["held for its detail", { dock: () => ({ title: "Who?", chips: [{ id: "bonus", label: "history.undo", mutate: (p: Record<string, unknown>) => p }] }) }],
  ] as const)("a tap the phone could not store (%s) does not silence the pad for good", async (_how, over) => {
    accepted();
    const pad = mount({ over: { skin: plainSkin(over as Partial<SkinDefV3>) } });
    await settle();
    vi.spyOn(indexedDbQueueStore(pad.hostProps.queueDbName!), "put").mockRejectedValueOnce(new Error("the storage is full"));
    pad.tap(POINT);
    await settle();
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(pad.sent, "premise: lost before it was sent").toEqual([]);
    pad.tap(POINT);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(pad.sent, "premise: the next one is sent").toHaveLength(1);
    expect(heard("first_entry")).toEqual([STANDARD]);
  });

  it("a refused tap is not an entry: the next one the server takes is the first", async () => {
    accepted();
    let refuse = true;
    const pad = mount({ refuse: () => refuse });
    await settle();
    pad.tap(POINT);
    await settle();
    expect(pad.sent, "premise: sent, and refused").toHaveLength(1);
    expect(heard("first_entry")).toEqual([]);
    refuse = false;
    pad.tap(TWO);
    await settle();
    expect(pad.sent).toHaveLength(2);
    expect(heard("first_entry"), "with the refusal of the other still on the screen").toEqual([STANDARD]);
  });

  it("nor is a tap the pad itself refuses, one the open question turns away, or an entry left in the queue before a reload", async () => {
    accepted();
    const chip = { id: "kind", label: "history.undo", mutate: (p: Record<string, unknown>) => ({ ...p, kind: "x" }) } as const;
    // A point for nobody in the match. The pad takes it and waits for its detail, so no server has said anything; its own rules refuse it.
    const folded = mount({ over: { skin: plainSkin({ dock: () => ({ title: "Who?", chips: [chip] }) }) } });
    await settle();
    expect(by(folded.island.tree(), "data-role", "v3-rejection")).toBeUndefined();
    folded.tap({ ...POINT, action: { event: { type: "generic.score", payload: { by: "nobody", points: 1 } } } } as TileSpec);
    await settle();
    expect(folded.sent).toEqual([]);
    expect(by(folded.island.tree(), "data-role", "v3-dock"), "premise: the pad took it").toBeDefined();
    expect(by(folded.island.tree(), "data-role", "v3-rejection"), "premise: and says it was not recorded").toBeDefined();
    expect(heard("first_entry")).toEqual([]);

    const asking = mount({ over: { skin: plainSkin({ dock: () => ({ title: "Which?", chips: [chip], requires: "kind" }) }) } });
    await settle();
    asking.tap(POINT);
    asking.tap(TWO);
    await settle();
    expect(asking.sent, "premise: the question is open").toEqual([]);
    expect(heard("first_entry")).toEqual([]);

    const queueDbName = "pad-events-left";
    await enqueue(indexedDbQueueStore(queueDbName), { localId: "l", idempotencyKey: "k", type: "generic.score", payload: { by: HOME, points: 1 }, expectedSeq: 1, createdAt: "2026-12-22T10:00:01.000Z", attempts: 0 });
    const left = mount({ over: { queueDbName } });
    await settle();
    expect(left.sent, "premise: sent now").toEqual(["generic.score"]);
    expect(heard("first_entry")).toEqual([]);
  });
});

describe("scoring_pad_action", () => {
  it("undo: once for each use, in both layouts", async () => {
    accepted();
    const wide = mount();
    await settle();
    wide.tap(POINT);
    await settle();
    press(by(wide.island.tree(), "data-role", "v3-ribbon-undo"));
    await settle();
    expect(wide.sent).toEqual(["generic.score", "core.void"]);
    expect(heard("action")).toEqual([{ ...STANDARD, action: "undo" }]);

    const pad = mountPhone();
    await settle();
    pad.key("one");
    await settle();
    pad.key("two");
    await settle();
    for (let back = 0; back < 2; back++) {
      pad.key("undo");
      await settle();
      await vi.advanceTimersByTimeAsync(HUMAN_FASTEST_REPEAT_MS); // any closer and the two are one double press
    }
    expect(pad.sent.filter((type) => type === "core.void")).toHaveLength(2);
    expect(heard("action").slice(1)).toEqual([{ ...PHONE, action: "undo" }, { ...PHONE, action: "undo" }]);
    expect(heard("first_entry"), "a take-back is not an entry").toHaveLength(2);
  });

  it("players and More, from a sport that names no action of its own", () => {
    accepted();
    const pad = mountPhone();
    press(by(pad.inside(InningsBoard), "data-role", "phone-open-players"));
    expect(pad.find(PlayersSheet)).toBeDefined();
    (propsOf(pad.find(PhoneSheet)!).onDismiss as () => void)();
    pad.key("more");
    expect(heard("action")).toEqual([{ ...PHONE, action: "players_opened" }, { ...PHONE, action: "more_opened" }]);
  });

  it("the two buttons of the bar: counted when they open their sheet, and once for a double tap", () => {
    accepted();
    const pad = mountPhone();
    const bar = () => propsOf(pad.find(PhoneShell)!) as unknown as Parameters<typeof PhoneShell>[0];
    bar().onDetails!();
    bar().onActivity!();
    bar().onActivity!();
    expect(heard("action")).toEqual([{ ...PHONE, action: "details_opened" }, { ...PHONE, action: "activity_opened" }]);
  });

  describe("the bowler, in real cricket", () => {
    // Cricket only: the one skin that names actions of its own.
    const CRICKET = { sport_key: "cricket", layout: "phone", surface: "courtside" };
    /** Before the bowler's first ball of an over; after it the change is an engine action, in More's own list. */
    const change = (pad: ReturnType<typeof mountPhone>) => {
      pad.key("more");
      press(by(pad.tree(), "data-more", "changeBowler"));
    };
    const changeMidOver = (pad: ReturnType<typeof mountPhone>) => {
      pad.key("more");
      pad.openMore("cricket.bowler.change");
    };
    const answer = (pad: ReturnType<typeof mountPhone>, attr: string, value: string) => press(by(pad.inside(QuestionSheet), attr, value));
    /** The sheet of the change that counts as an entry: who, and why. */
    const confirm = (pad: ReturnType<typeof mountPhone>, who: string) => {
      const own = renderIsland(GuidedSheet as (p: never) => ReactNode, propsOf(pad.find(GuidedSheet)!) as never);
      undo.push(() => own.unmount());
      press(by(own.tree(), "data-candidate-id", who));
      press(by(own.tree(), "data-choice-option-id", "incapacitated"));
    };
    async function openersAndBowler(rig: Rig = {}) {
      accepted();
      const pad = mountPhone({ sport: "cricket", ...rig });
      await settle();
      answer(pad, "data-role", "phone-question-confirm");
      answer(pad, "data-candidate-id", A(11));
      expect(heard("action"), "the pad's own questions are not a control somebody chose").toEqual([]);
      return pad;
    }

    it("before the first ball: picked from More, and from Players", async () => {
      const pad = await openersAndBowler();
      change(pad);
      expect(actions(), "opened is not picked").toEqual(["more_opened"]);
      answer(pad, "data-candidate-id", A(10));
      expect(heard("action").at(-1)).toEqual({ ...CRICKET, action: "bowler_picked", from: "more" });

      press(by(pad.inside(InningsBoard), "data-role", "phone-open-players"));
      const { picks } = propsOf(pad.find(PlayersSheet)!) as unknown as Parameters<typeof PlayersSheet>[0];
      const pick = propsOf(picks as ReactElement).onSelect as PhonePadProps["onSelect"];
      pick("bowler", A(9));
      pick("striker", player(HOME, 2));
      expect(actions(), "the striker is no bowler").toEqual(["more_opened", "bowler_picked from more", "players_opened", "bowler_picked from players"]);
      expect(pad.props().context!.spec.slots.find(({ id }) => id === "bowler")!.personId, "and the pick is the pad's").toBe(A(9));
    });

    it("mid-over: changed from More, when it is confirmed and not when it is opened", async () => {
      const pad = await openersAndBowler();
      pad.key("run1");
      await settle();
      changeMidOver(pad);
      (propsOf(pad.find(GuidedSheet)!).onCancel as () => void)();
      expect(actions(), "left without a change").toEqual(["more_opened"]);
      changeMidOver(pad);
      confirm(pad, A(9));
      await settle();
      expect(actions().slice(1)).toEqual(["more_opened", "bowler_changed from more"]);
      pad.key("run0");
      await settle();
      changeMidOver(pad);
      confirm(pad, A(8));
      await settle();
      expect(actions().slice(3)).toEqual(["more_opened", "bowler_changed from more"]);
      expect(pad.sent).toEqual(["cricket.ball", "cricket.bowler.change", "cricket.ball", "cricket.bowler.change"]);
      expect(heard("first_entry")).toEqual([CRICKET]);
    });

    it("says where it was reached from, though More is opened before the server answers", async () => {
      const server = slowServer();
      const pad = await openersAndBowler({ answer: server.answer });
      pad.key("run1");
      await settle();
      server.hold();
      changeMidOver(pad);
      confirm(pad, A(9));
      await settle();
      expect(actions(), "not answered yet").toEqual(["more_opened"]);
      pad.key("more");
      server.release();
      await settle();
      expect(pad.sent).toEqual(["cricket.ball", "cricket.bowler.change"]);
      expect(actions()).toEqual(["more_opened", "more_opened", "bowler_changed from more"]);
    });

    it("in the standard layout it is an entry like any other", async () => {
      const pad = await openersAndBowler();
      pad.key("run1");
      await settle();
      screen.mode = "wide";
      pad.island.rerender({ ...pad.hostProps });
      (propsOf(pad.host(TileGrid)!).onOpenSheet as (key: string) => void)(MORE_SHEET_KEY);
      (propsOf(pad.host(ActionFormList)!).onOpenSheet as (type: string) => boolean)("cricket.bowler.change");
      const own = renderIsland(GuidedSheet as (p: never) => ReactNode, propsOf(pad.host(GuidedSheet)!) as never);
      undo.push(() => own.unmount());
      press(by(own.tree(), "data-candidate-id", A(9)));
      press(by(own.tree(), "data-choice-option-id", "incapacitated"));
      await settle();
      expect(pad.sent).toEqual(["cricket.ball", "cricket.bowler.change"]);
      expect(actions()).toEqual([]);
    });

    it("a change the server refuses is not one", async () => {
      let refuse = false;
      const pad = await openersAndBowler({ refuse: () => refuse });
      pad.key("run1");
      await settle();
      refuse = true;
      changeMidOver(pad);
      confirm(pad, A(9));
      await settle();
      expect(pad.sent).toEqual(["cricket.ball", "cricket.bowler.change"]);
      expect(actions()).toEqual(["more_opened"]);
    });
  });
});

describe("football's pad on a phone", () => {
  // Football only: the first sport with keys in its columns, which are not tiles of the pad.
  const FOOTBALL = { sport_key: "football", layout: "phone", surface: "courtside" };

  it("opened once, the first entry once, More once; the entries themselves, the names and the link are in none of it", async () => {
    accepted();
    const pad = mountPhone({ sport: "football" });
    await settle();
    const tap = async (side: 0 | 1) => {
      const { board, off, onPress } = propsOf(pad.find(ClockBoard)!) as unknown as Parameters<typeof ClockBoard>[0];
      const key = board.columns[side].main!;
      expect(off(key), "it can be tapped").toBe(false);
      onPress(key);
      await settle();
      // Who scored? Nobody knows.
      pad.props().followUp!.onSkip();
      await vi.advanceTimersByTimeAsync(400); // a second answer at the same moment would be a double press
      await settle();
    };
    await tap(0);
    await tap(1);
    pad.key("more");
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    await settle();
    expect(pad.sent, "premise: two goals were recorded").toEqual(["football.goal", "football.goal"]);
    expect(posthog.heard).toEqual([
      { event: "scoring_pad_opened", properties: { ...FOOTBALL, height: "810_up" } },
      { event: "scoring_pad_first_entry", properties: FOOTBALL },
      { event: "scoring_pad_action", properties: { ...FOOTBALL, action: "more_opened" } },
    ]);
  });
});

describe("field hockey's pad on a phone", () => {
  // Field hockey only: the first whose goal and card ask before they are recorded, so what was answered is at hand when the entry is counted.
  const HOCKEY = { sport_key: "hockey", layout: "phone", surface: "courtside" };

  it("opened once, the first entry once, More once; the goal, the card, the player and the link are in none of it", async () => {
    accepted();
    const pad = mountPhone({ sport: "hockey" });
    await settle();
    const pressKey = async (side: 0 | 1, id: string) => {
      const { board, off, onPress } = propsOf(pad.find(ClockBoard)!) as unknown as Parameters<typeof ClockBoard>[0];
      const { main, small } = board.columns[side];
      const key = [main, ...small].find((one) => one?.id === id)!;
      expect(off(key), "it can be tapped").toBe(false);
      onPress(key);
      await settle();
    };
    /** The steps of the open sheet, answered as a finger does. */
    const answer = async (attribute: string, ...values: string[]) => {
      const sheet = renderIsland(GuidedSheet as (p: never) => ReactNode, propsOf(pad.find(GuidedSheet)!) as never);
      for (const value of values) press(by(sheet.tree(), attribute, value) ?? by(sheet.tree(), "data-candidate-id", value));
      sheet.unmount();
      await vi.advanceTimersByTimeAsync(400);
      await settle();
    };
    await pressKey(0, "goal-home");
    await answer("data-choice-option-id", "fg");
    pad.props().followUp!.onSkip();
    await vi.advanceTimersByTimeAsync(400);
    await pressKey(1, "card-away");
    await answer("data-choice-option-id", "green", A(3));
    pad.props().followUp!.onSkip();
    await vi.advanceTimersByTimeAsync(400);
    pad.key("more");
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    await settle();
    expect(pad.sent, "premise: a goal and a card were recorded").toEqual(["hockey.goal", "hockey.suspension.start"]);
    expect(posthog.heard).toEqual([
      { event: "scoring_pad_opened", properties: { ...HOCKEY, height: "810_up" } },
      { event: "scoring_pad_first_entry", properties: HOCKEY },
      { event: "scoring_pad_action", properties: { ...HOCKEY, action: "more_opened" } },
    ]);
  });
});

describe("ice hockey's pad on a phone", () => {
  // Its goal is recorded at the tap and asks afterwards, so the names come with the answers. The board is handed in: ice hockey's own skin gets it once all
  // of it is built.
  const ICE = { sport_key: "icehockey", layout: "phone", surface: "courtside" };

  it("opened once, the first entry once, More once; the goal, the penalty, the scorer and the link are in none of it", async () => {
    accepted();
    const pad = mountPhone({ sport: "icehockey", over: { skin: makePeriodSkin(icehockeySpec, makePeriodPhone(icehockeySpec, icehockeyPhoneFacts))(en) as SkinDefV3 } });
    await settle();
    const pressKey = async (side: 0 | 1, id: string) => {
      const { board, off, onPress } = propsOf(pad.find(ClockBoard)!) as unknown as Parameters<typeof ClockBoard>[0];
      const { main, small } = board.columns[side];
      const key = [main, ...small].find((one) => one?.id === id)!;
      expect(off(key), "it can be tapped").toBe(false);
      onPress(key);
      await settle();
    };
    /** The questions about an entry one after the other, each without an answer. */
    const skipTheRest = async () => {
      for (let asked = 0; pad.props().followUp !== null; asked++) {
        expect(asked, "the questions come to an end").toBeLessThan(5);
        pad.props().followUp!.onSkip();
        await vi.advanceTimersByTimeAsync(400);
        await settle();
      }
    };
    await pressKey(0, "goal-home");
    const { spec: whoScored, onAnswer } = pad.props().followUp!;
    onAnswer(whoScored.groups[0]!.rows[2]!.answer);
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    await skipTheRest();
    await pressKey(1, "card-away");
    const sheet = renderIsland(GuidedSheet as (p: never) => ReactNode, propsOf(pad.find(GuidedSheet)!) as never);
    press(by(sheet.tree(), "data-choice-option-id", "minor"));
    sheet.unmount();
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    await skipTheRest();
    pad.key("more");
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    await settle();
    expect(pad.sent, "premise: a goal and a penalty were recorded").toEqual(["icehockey.goal", "icehockey.suspension.start"]);
    expect(posthog.heard).toEqual([
      { event: "scoring_pad_opened", properties: { ...ICE, height: "810_up" } },
      { event: "scoring_pad_first_entry", properties: ICE },
      { event: "scoring_pad_action", properties: { ...ICE, action: "more_opened" } },
    ]);
  });
});

describe("a tracker that throws", () => {
  it("leaves the tap, the undo and the sheets as they were", async () => {
    accepted();
    posthog.broken = true;
    const pad = mountPhone();
    await settle();
    pad.key("one");
    await settle();
    pad.key("two");
    await settle();
    pad.key("undo");
    await settle();
    expect(pad.sent).toEqual(["generic.score", "generic.score", "core.void"]);
    expect(pad.props().refusal).toBeNull();
    pad.key("more");
    expect(pad.props().openSheet).toEqual({ kind: "action" });
  });
});

// Not analytics: here because this is the rig that has the whole pad on a phone.
describe("a match that already has a result refuses a tap", () => {
  const says = (control: string) => en("scorepad.refusal.alreadyDecidedDevice", { control });
  const decided = (over: Partial<PadHostV3Props> = {}) => {
    let refuse = false;
    return { pad: mountPhone({ code: "ALREADY_DECIDED", refuse: () => refuse, over }), over: () => void (refuse = true) };
  };

  // The same refusal, each time after an entry of this phone's own, so that Undo is there to press.
  const doors: { who: string; over: Partial<PadHostV3Props>; sentence: string }[] = [
    { who: "a scorer on a scoring link is told of Undo", over: {}, sentence: says(en("history.undo")) },
    { who: "a quick match's guest is told of Undo", over: { quickMatch: true }, sentence: en("scorepad.refusal.alreadyDecidedGuest", { control: en("history.undo") }) },
    {
      // That sentence sends its reader to the match console, the page behind the pad, which has a button of its own and no Undo.
      who: "the organiser is told of the match console's own button",
      over: { auth: { kind: "session" }, identity: { recordedBy: "u-1", deviceLinkId: null }, canOrganise: true },
      sentence: en("engineError.ALREADY_DECIDED", { control: en("score.voidLast") }),
    },
  ];
  it.each(doors)("$who", async ({ over: door, sentence }) => {
    const { pad, over } = decided(door);
    pad.key("one");
    await settle();
    over();
    pad.key("two");
    await settle();
    expect(pad.sent, "premise: one taken, one refused").toHaveLength(2);
    expect(propsOf(by(pad.tree(), "data-key", "undo")!).disabled, "Undo has the first one to take back").toBe(false);
    expect(pad.props().refusal!.text).toBe(sentence);
  });

  it("with nothing for Undo to take back it names the button above the activity", async () => {
    const { pad, over } = decided();
    over();
    pad.key("one");
    await settle();
    expect(propsOf(by(pad.tree(), "data-key", "undo")!).disabled, "Undo is greyed").toBe(true);
    expect(pad.props().refusal!.text).toBe(says(`⟲ ${en("device.undoMine")}`));
  });
});
