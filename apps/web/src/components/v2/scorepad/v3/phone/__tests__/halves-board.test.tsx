// The halves board: first what it draws from plain data, then real badminton through the REAL host (queue, transport, fold, skin), on
// the phone and on the desktop pad with the same taps at the same moments, so a tap counts here exactly when it counts there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "@/lib/consent";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { lineupPairFrom, personNamesFrom } from "../../../registry";
import { deviceLinkTransport } from "../../../transport";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { Scorebug } from "../../scorebug";
import type { ScorebugSpec, TapEvent } from "../../types";
import { HalvesBoard } from "../halves-board";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { TapGuard } from "../tap-guard";
import type { PhoneHalf, PhoneHalvesBoard } from "../types";

const posthog = vi.hoisted(() => {
  const heard: { event: string; properties?: Record<string, unknown> }[] = [];
  return { __loaded: true, heard, capture: (event: string, properties?: Record<string, unknown>) => void heard.push({ event, properties }), opt_in_capturing: () => {}, opt_out_capturing: () => {} };
});
vi.mock("posthog-js", () => ({ default: posthog }));
const screen = vi.hoisted(() => ({ mode: "phone" as "phone" | "wide" }));
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("../fit-board", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fit-board")>()),
  useUsableHeight: () => ({ height: 600, beyond: 0, probe: { current: null }, above: { current: null }, result: { current: null }, last: { current: null } }),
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

const NOON = Date.parse("2026-12-23T12:00:00.000Z");
const undo: (() => void)[] = [];
beforeEach(() => {
  // The clock stands still between taps, so how fast this machine is decides nothing. Timers are real.
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  screen.mode = "phone";
  posthog.heard.length = 0;
  const stored = new Map([[CONSENT_KEY, "accepted"], [CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION]]);
  const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) };
  const page = new EventTarget();
  const events = { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page), dispatchEvent: page.dispatchEvent.bind(page) };
  vi.stubGlobal("localStorage", storage);
  for (const [name, method] of Object.entries(events)) vi.stubGlobal(name, method);
  vi.stubGlobal("window", { localStorage: storage, location: new URL("https://seaznsports.com/score/dl_secret"), matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), ...events });
});
afterEach(() => {
  for (const f of undo.splice(0).reverse()) f();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setTimeout(r, 0));
};
const by = (tree: readonly ReactElement[], attr: string, value: string) => tree.find((e) => propsOf(e)[attr] === value);
const press = (el: ReactElement | undefined) => {
  expect(el, "there is something to tap").toBeDefined();
  expect(propsOf(el!).disabled ?? false, "and it can be tapped").toBe(false);
  (propsOf(el!).onClick as () => void)();
};

// ---------------------------------------------------------------------------------------------------------------- the board alone

const LONG = "Venkataraghavan Subramaniam Ramakrishnan"; // 40 characters
const HOME_TAP: TapEvent = { type: "badminton.rally", payload: { wonBy: "H" } };
const HALF: PhoneHalf = { side: "home", names: ["Asha Sharma"], big: "19", won: 40, serving: null, lit: false, periods: [], card: null, tap: HOME_TAP, hint: { text: "Tap", says: "Tap to award the rally" } };
const BOARD: PhoneHalvesBoard = {
  kind: "halves",
  tally: "1:0",
  periodsLabel: "Games",
  left: "Game 2 of 3",
  right: "Interval at 11",
  halves: [
    { ...HALF, serving: "Serving, left", lit: true, periods: [{ value: "21", won: true }] },
    { ...HALF, side: "away", names: [LONG, "Mei Wong"], big: "17", won: 35, periods: [{ value: "18", won: false }], card: { tone: "caution", label: "Warning" }, tap: { ...HOME_TAP, payload: { wonBy: "A" } } },
  ],
};
const draw = (board: Partial<PhoneHalvesBoard> = {}, over: Partial<Parameters<typeof HalvesBoard>[0]> = {}) =>
  renderToStaticMarkup(<HalvesBoard board={{ ...BOARD, ...board }} result={null} covered={false} onTap={() => {}} {...over} />);
/** The two buttons, each with its attributes and its markup. */
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ attributes: m[1]!, inside: m[2]! }));
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").split("|").map((word) => word.trim()).filter((word) => word !== "");

/** One half with its own state live, as the board mounts it. */
function mountHalf(half: PhoneHalf) {
  const el = (h: PhoneHalf) => HalvesBoard({ board: { ...BOARD, halves: [h, BOARD.halves[1]] }, result: null, covered: false, onTap: () => {} }) as ReactElement;
  const first = (h: PhoneHalf) => (propsOf(el(h)).children as ReactNode[]).flat().find((child) => (child as ReactElement | null)?.key === "home") as ReactElement;
  const island = renderIsland(first(half).type as (p: Record<string, unknown>) => ReactNode, propsOf(first(half)));
  undo.push(() => island.unmount());
  return {
    /** Which flash this is. Null: none is drawn. */
    flash: () => island.tree().find((e) => propsOf(e)["data-role"] === "phone-half-flash")?.key ?? null,
    flashClass: () => String(propsOf(by(island.tree(), "data-role", "phone-half-flash")!).className),
    won: (won: number) => island.rerender(propsOf(first({ ...half, won }))),
  };
}

describe("the halves board", () => {
  it("home above away, each of them one button, with who it is, who serves, the points, the finished games and the card", () => {
    const [home, away] = buttons(draw());
    expect(buttons(draw())).toHaveLength(2);
    expect(home!.attributes).toContain('data-half="home"');
    expect(words(home!.inside)).toEqual(["Asha Sharma", "Serving, left", "19", "Games", "21", "Tap", "Tap to award the rally"]);
    expect(away!.attributes).toContain('data-half="away"');
    expect(words(away!.inside)).toEqual([LONG, "/", "Mei Wong", "Warning", "17", "Games", "18", "Tap", "Tap to award the rally"]);
    expect(words(draw()).slice(0, 2)).toEqual(["Game 2 of 3", "Interval at 11"]);
  });

  it("a tap anywhere on a half is that side's; a covered board and a half with no tap take none", () => {
    const tapped: TapEvent[] = [];
    const tree = renderIsland(HalvesBoard, { board: BOARD, result: null, covered: false, onTap: (tap: TapEvent) => void tapped.push(tap) });
    undo.push(() => tree.unmount());
    const halves = tree.tree().filter((e) => propsOf(e).half !== undefined);
    expect(halves).toHaveLength(2);
    for (const half of halves) {
      const own = renderIsland(half.type as (p: Record<string, unknown>) => ReactNode, propsOf(half));
      undo.push(() => own.unmount());
      press(own.tree()[0]);
    }
    expect(tapped).toEqual([HOME_TAP, { ...HOME_TAP, payload: { wonBy: "A" } }]);

    const disabled = (html: string) => buttons(html).map(({ attributes }) => / disabled=""/.test(attributes));
    expect(disabled(draw())).toEqual([false, false]);
    expect(disabled(draw({}, { covered: true }))).toEqual([true, true]);
    expect(disabled(draw({ halves: [{ ...HALF, tap: null, hint: null }, BOARD.halves[1]] }))).toEqual([true, false]);
  });

  it("the result stands between the strip and the halves", () => {
    const html = draw({ right: null }, { result: <p>Sharma won</p> });
    expect(words(html).slice(0, 3)).toEqual(["Game 2 of 3", "Sharma won", "Asha Sharma"]);
  });

  it("a point just counted lights the half, once for each; one taken back, or a whole game entered at once, does not", () => {
    const half = mountHalf(HALF);
    expect(half.flash(), "what was there when it was drawn is not news").toBeNull();
    half.won(41);
    const first = half.flash();
    expect(first).not.toBeNull();
    half.won(41);
    expect(half.flash(), "the same point").toBe(first);
    half.won(42);
    const second = half.flash();
    expect(second).not.toBe(first);
    half.won(41);
    expect(half.flash(), "taken back").toBe(second);
    half.won(62);
    expect(half.flash(), "21 at once").toBe(second);
    expect(half.flashClass(), "none with reduced motion").toMatch(/(?:^| )motion-reduce:transition-none(?= |$)/);
  });

  it("a phone turned on its side and back: points scored meanwhile do not light up, and the next one does", () => {
    mountHalf(HALF).won(41);
    const back = mountHalf({ ...HALF, won: 45 });
    expect(back.flash()).toBeNull();
    back.won(46);
    expect(back.flash()).not.toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------- badminton through the real host

const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const en = (key: string, params?: Record<string, string | number>) => tRuntime(messages, key as MessageKey, params);
const side = (id: string, name: string, people: readonly string[]): SideInfo => {
  const members = people.map((full_name, i) => ({ person_id: `${id.slice(0, 8)}-0000-4000-8000-00000000000${i + 1}`, full_name }));
  return { id, name, members, lineup: members.map((m, i) => ({ ...m, slot: "starting", order_no: i + 1, roles: [], position_key: null })) } as unknown as SideInfo;
};
const SINGLES = [side(HOME, "Sharma", ["Asha Sharma"]), side(AWAY, "Chen", ["Lin Chen"])] as const;
const DOUBLES = [side(HOME, "Sharma / Wong", ["Asha Sharma", "Mei Wong"]), side(AWAY, "Chen / Fernandez", ["Lin Chen", "Rosa Fernandez"])] as const;
const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({ id: `e-${seq}`, fixtureId: "fx", seq, type, payload, recordedAt: "2026-12-23T11:00:00.000Z", recordedBy: null });

let n = 0;
type Which = "home" | "away";
type Entry = readonly [type: string, payload: unknown];
/** One match on a phone or on the desktop pad, with a server that keeps what it is sent. `played` is on its ledger already, from elsewhere. */
function mount(sides: readonly [SideInfo, SideInfo] = SINGLES, mode: "phone" | "wide" = "phone", played: readonly Entry[] = []) {
  screen.mode = mode;
  const sent: { type: string; payload: Record<string, unknown> }[] = [];
  const initialEvents = [env(1, "core.start", {}), ...played.map(([type, payload], i) => env(i + 2, type, payload))];
  const ledger = initialEvents.map(({ id, seq, type, payload, recordedAt }) => ({ id, fixture_id: "fx", seq, type, payload, recorded_at: recordedAt, recorded_by: null, device_link_id: null as string | null, voids_event_id: null as string | null }));
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    if (init?.method === "POST") {
      const { type, payload } = JSON.parse(String(init.body));
      sent.push({ type, payload });
      const row = { ...ledger[0]!, id: `s-${ledger.length + 1}`, seq: ledger.length + 1, type, payload, device_link_id: "dl-1", voids_event_id: type === "core.void" ? payload.event_id : null };
      ledger.push(row);
      return reply({ event_id: row.id, seq: row.seq, state_summary: null, outcome: null, status: "in_play" });
    }
    const url = new URL(String(input), "http://test");
    if (url.pathname.endsWith("/state")) return reply({ status: "in_play", last_seq: ledger.length, state: null, summary: null, outcome: null });
    return reply(ledger.filter(({ seq }) => seq > Number(url.searchParams.get("since_seq") ?? 0)));
  }) as typeof fetch;
  const sport = resolveModuleClient("badminton", builtinModules.find((m) => m.key === "badminton")!.version);
  const id = ++n;
  const props: PadHostV3Props = {
    module: sport,
    cfg: sport.configSchema.parse({}),
    stageKind: null,
    canOrganise: false,
    entrantNames: { home: sides[0].name, away: sides[1].name },
    sideWords: { home: sides[0].name, away: sides[1].name },
    fixtureId: `fx-halves-${id}`,
    lineups: lineupPairFrom(...sides),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    entitlements: {},
    initialEvents,
    queueDbName: `halves-${id}`,
    skin: resolvePad("badminton", en),
    auth: { kind: "device_link", token: "dl_secret" },
    personNames: personNamesFrom(...sides),
    phone: { open: true, onBack: () => {} },
  };
  const island = renderIsland(PadHostV3, props, undefined, { hydrate: true });
  undo.push(() => island.unmount());
  const desktop = () => propsOf(island.tree().find((e) => e.type === Scorebug)!) as unknown as { spec: ScorebugSpec; onTap: (event: TapEvent) => void };
  return { sent, island, desktop };
}
function mountPhone(sides?: readonly [SideInfo, SideInfo], played?: readonly Entry[]) {
  const pad = mount(sides, "phone", played);
  const props = () => propsOf(pad.island.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const phone = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, props());
  undo.push(() => phone.unmount());
  const tree = () => (phone.rerender(props()), phone.tree());
  const find = (type: unknown) => tree().find((e) => e.type === type);
  const board = () => propsOf(find(HalvesBoard)!) as unknown as Parameters<typeof HalvesBoard>[0];
  /** The button of one half, as it is on the screen now. */
  const half = (which: Which): ReactElement => {
    const el = renderIsland(HalvesBoard, board()).tree().find((e) => (propsOf(e).half as PhoneHalf | undefined)?.side === which)!;
    const own = renderIsland(el.type as (p: Record<string, unknown>) => ReactNode, propsOf(el));
    undo.push(() => own.unmount());
    return own.tree()[0]!;
  };
  const points = () => board().board.halves.map(({ big }) => Number(big));
  return { ...pad, props, tree, find, board, half, points, tap: (which: Which) => press(half(which)), key: (id: string) => press(by(tree(), "data-key", id)) };
}

/** A tap on the desktop scorebug's half, by the same rule its button has (scorebug.tsx). */
const desktopTap = (pad: ReturnType<typeof mount>, which: Which) => {
  const { spec, onTap } = pad.desktop();
  onTap(spec.halves[which === "home" ? 0 : 1].tapEvent!);
};

describe("taps close together", () => {
  // Milliseconds since the tap before. Under 250 the desktop pad drops a second entry that is the same in every part. In singles an
  // entry names its server, so a side's first point and its second are not the same; in doubles nobody is named, so they are.
  const QUICK: readonly (readonly [Which, after: number])[] = [["home", 0], ["away", 80], ["home", 80], ["home", 80], ["home", 80], ["home", 400]];
  const SINGLES_COUNTED = ["home", "away", "home", "home", "home"]; // the fifth tap repeats the fourth
  const DOUBLES_COUNTED = ["home", "away", "home", "home"]; // the fourth and the fifth repeat the third

  it.each([["singles", SINGLES, SINGLES_COUNTED], ["doubles", DOUBLES, DOUBLES_COUNTED]] as const)("%s: every deliberate tap counts, and one is dropped only where the desktop pad drops it too", async (_, sides, counted) => {
    const wonBy = ({ sent }: ReturnType<typeof mount>) => sent.filter(({ type }) => type === "badminton.rally").map(({ payload }) => (payload.wonBy === HOME ? "home" : "away"));
    const desktop = mount(sides, "wide");
    await settle();
    for (const [which, after] of QUICK) {
      vi.setSystemTime(Date.now() + after);
      desktopTap(desktop, which);
      await settle();
    }
    const phone = mountPhone(sides);
    await settle();
    for (const [which, after] of QUICK) {
      vi.setSystemTime(Date.now() + after);
      phone.tap(which);
      await settle();
    }
    expect(phone.points(), "each counted on the board at once, sent or still held").toEqual([counted.filter((which) => which === "home").length, 1]);
    // In doubles the last tap waits on this device for the player's name.
    const still = sides === DOUBLES ? 1 : 0;
    expect(wonBy(phone)).toEqual(counted.slice(0, counted.length - still));
    expect(phone.sent, "what the desktop pad sent for the same taps").toEqual(desktop.sent);
  });

  it("nothing lies over the halves between two rallies: the guard is put up again for a sheet only", async () => {
    const pad = mountPhone();
    await settle();
    const guard = () => pad.find(TapGuard)!.key;
    const resting = guard();
    pad.tap("home");
    pad.tap("away");
    await settle();
    expect(guard(), "the same one, which came down after the pad opened").toBe(resting);
    pad.key("sanction-home");
    expect(guard(), "a sheet opened: a new one").not.toBe(resting);
    expect(["home", "away"].map((which) => propsOf(pad.half(which as Which)).disabled), "and the halves under it are off").toEqual([true, true]);
    const open = guard();
    (propsOf(pad.find(PhoneSheet)!).onDismiss as () => void)();
    expect(pad.find(PhoneSheet)).toBeUndefined();
    expect(guard(), "it closed: a new one again").not.toBe(open);
    expect(propsOf(pad.half("home")).disabled).toBe(false);
  });
});

describe("the sheets of two keys with one name", () => {
  const LONG_PAIRS = [side(HOME, `${LONG} / Mei Wong`, [LONG, "Mei Wong"]), side(AWAY, "Lin Chen / Rosa Fernandez", ["Lin Chen", "Rosa Fernandez"])] as const;

  it("a sanction sheet says whose it is, on two lines at most on the screen and in full to a screen reader", async () => {
    const pad = mountPhone(LONG_PAIRS);
    await settle();
    const opened = (key: string) => {
      pad.key(key);
      const sheet = pad.find(PhoneSheet)!;
      const html = renderToStaticMarkup(sheet);
      (propsOf(sheet).onDismiss as () => void)();
      return { label: html.match(/role="dialog"[^>]*aria-label="([^"]*)"/)![1], heading: html.match(/<h2 class="([^"]*)">([^<]*)<\/h2>/)! };
    };
    const sanction = en("pad.badminton.action.sanction");
    for (const [key, { name }] of [["sanction-home", LONG_PAIRS[0]], ["sanction-away", LONG_PAIRS[1]]] as const) {
      const { label, heading } = opened(key);
      expect(label).toBe(`${sanction} ${name}`);
      expect(heading[2]).toBe(`${sanction} ${name}`);
      expect(heading[1]!.split(" ")).toContain("line-clamp-2");
    }
    expect(opened("setScore").label, "one key, nobody's").toBe(en("pad.badminton.action.setScore"));
  });
});

describe("a match on the phone", () => {
  it("Undo is beside the last tap, and takes rallies back one by one; Set score is there before the first of them only", async () => {
    const pad = mountPhone();
    await settle();
    const row = () => pad.tree().find((e) => propsOf(e)["data-role"] === "phone-key-row")!;
    const keys = () => ({ ids: ([propsOf(row()).children].flat() as ReactElement[]).map((e) => propsOf(e)["data-key"]), columns: (propsOf(row()).style as { gridTemplateColumns: string }).gridTemplateColumns });
    const CARDS = ["sanction-home", "sanction-away"];
    const OPEN = { ids: [...CARDS, "setScore"], columns: "repeat(3, minmax(0, 1fr))" };
    const undoKey = () => by(pad.tree(), "data-key", "undo")!;
    expect(propsOf(undoKey()).disabled, "nothing to take back").toBe(true);
    expect(keys()).toEqual(OPEN);
    pad.tap("home");
    await settle();
    vi.setSystemTime(Date.now() + 1000);
    pad.tap("home");
    await settle();
    expect(pad.points()).toEqual([2, 0]);
    expect(keys(), "no greyed key and no hole").toEqual({ ids: CARDS, columns: "repeat(2, minmax(0, 1fr))" });
    const line = pad.tree().find((e) => propsOf(e)["data-role"] === "phone-last")!;
    expect(textOf(line)).toContain(en("pad.badminton.ribbon.rally"));
    expect(renderToStaticMarkup(line)).toContain('data-key="undo"');
    for (const left of [[1, 0], [0, 0]]) {
      vi.setSystemTime(Date.now() + 1000);
      press(undoKey());
      await settle();
      expect(pad.points()).toEqual(left);
    }
    expect(keys()).toEqual(OPEN);
  });

  it("the winning point can be taken back from the finished board, and the match goes on", async () => {
    // One game won, and 20 points of the next: the rulebook's 21st wins game and match. All of it came from elsewhere.
    const pad = mountPhone(SINGLES, [["badminton.game.summary", { home: 21, away: 18 }], ...Array.from({ length: 20 }, () => ["badminton.rally", { wonBy: HOME }] as const)]);
    await settle();
    const undoKey = () => by(pad.tree(), "data-key", "undo")!;
    const result = () => pad.board().result !== null && pad.board().result !== false;
    const off = () => (["home", "away"] as const).map((which) => propsOf(pad.half(which)).disabled);
    expect([pad.points(), result(), off()]).toEqual([[20, 0], false, [false, false]]);
    expect(propsOf(undoKey()).disabled, "none of it is this phone's to take back").toBe(true);

    pad.tap("home");
    await settle();
    expect([pad.points(), result(), off()], "won: the halves are finished").toEqual([[21, 0], true, [true, true]]);
    expect(pad.board().board.tally).toBe("2:0");
    vi.setSystemTime(Date.now() + 1000);
    press(undoKey());
    await settle();
    expect([pad.points(), result(), off()]).toEqual([[20, 0], false, [false, false]]);
    expect(pad.board().board.tally).toBe("1:0");
    vi.setSystemTime(Date.now() + 1000);
    pad.tap("away");
    await settle();
    expect(pad.points()).toEqual([20, 1]);
    expect(pad.sent.map(({ type }) => type)).toEqual(["badminton.rally", "core.void", "badminton.rally"]);
  });

  it("analytics hear that it opened and that a first entry came, once each, and nothing for the rallies after it", async () => {
    const pad = mountPhone();
    await settle();
    expect(posthog.heard.map(({ event }) => event)).toEqual(["scoring_pad_opened"]);
    for (const which of ["home", "away", "home", "away"] as const) {
      vi.setSystemTime(Date.now() + 1000);
      pad.tap(which);
      await settle();
    }
    pad.tree();
    expect(pad.sent).toHaveLength(4);
    expect(posthog.heard.map(({ event }) => event)).toEqual(["scoring_pad_opened", "scoring_pad_first_entry"]);
    for (const { properties } of posthog.heard) expect(properties).toMatchObject({ sport_key: "badminton", layout: "phone", surface: "courtside" });
  });
});
