// The phone pad's frame and the host's branch to it. Everything goes through the REAL host (queue, transport, fold, holds), on the
// generic module with a small skin of its own, so nothing here depends on a sport that has a phone board. The host hands `PhonePad`
// its props; the markup is what a scorer's phone draws from them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { lineupPairFrom } from "../../../registry";
import { deviceLinkTransport } from "../../../transport";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { MORE_SHEET_KEY, type SkinDefV3, type TileSpec } from "../../types";
import { ownEntriesKey } from "../own-entries";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { PhoneShell, type PhoneHostProps } from "../phone-shell";
import type { PhoneBoardSpec } from "../types";

let mode: "unknown" | "phone" | "wide" = "phone";
vi.mock("../use-phone-pad", () => ({ usePhonePad: () => mode }));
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

const en = (key: MessageKey, params?: Record<string, string | number>) => tRuntime(messages, key, params);
const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const side = (id: string): SideInfo => ({ id, name: id === HOME ? "Riverside" : "Summit", members: [], lineup: [] });
const at = "2026-12-21T10:00:00.000Z";
const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({ id: `e-${seq}`, fixtureId: "fx-1", seq, type, payload, recordedAt: at, recordedBy: null });
const START = env(1, "core.start", {});
const MODULE = builtinModules.find((m) => m.key === "generic")!;

const PLUS_ONE: TileSpec = { id: "plus-one", label: "history.undo", labelText: "One", sublabelText: "Riverside", kind: "primary", phases: ["live"], action: { event: { type: "generic.score", payload: { by: HOME, points: 1 } } } } as TileSpec;
const PLUS_TWO: TileSpec = { ...PLUS_ONE, id: "plus-two", labelText: "Two", disabled: true };
const UNPLACED: TileSpec = { ...PLUS_ONE, id: "plus-three", labelText: "Three" };
const MORE_TILE: TileSpec = { ...PLUS_ONE, id: "more-tile", labelText: "Desktop more", action: { sheet: MORE_SHEET_KEY } };

const BOARD: PhoneBoardSpec = {
  board: { kind: "innings", title: "Riverside", big: "0", bigNote: "", lines: [], people: [], strip: null, notice: null },
  rows: [
    { height: "run", keys: [{ tile: "plus-one", look: "run" }, { tile: "plus-two", look: "boundary" }] },
    { height: "extra", keys: [{ tile: "not-offered", look: "extra" }] },
    { height: "action", keys: [{ control: "undo" }, { tile: "gone", look: "out", standIn: { label: "scorepad.skin.more" } }, { control: "more" }] },
  ],
  undo: "key",
  question: null,
  result: null,
  extraActions: [],
  players: null,
};

const CHIP = { id: "bonus", label: "history.undo", mutate: (p: Record<string, unknown>) => p } as const;
function fakeSkin(over: Partial<SkinDefV3> = {}): SkinDefV3 {
  const base = resolvePad("generic", (key, vars) => en(key as MessageKey, vars));
  return { ...base, tiles: () => [PLUS_ONE, PLUS_TWO, UNPLACED, MORE_TILE], dock: () => null, phoneBoard: () => BOARD, ...over } as SkinDefV3;
}

let n = 0;
const undo: (() => void)[] = [];
afterEach(() => {
  for (const f of undo.splice(0)) f();
  mode = "phone";
});
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

const PHONE: PhoneHostProps = { open: true, exit: null };
function hostProps(over: Partial<PadHostV3Props> = {}, refuse = false): PadHostV3Props {
  const initialEvents = over.initialEvents ?? [START];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" && refuse) return new Response(JSON.stringify({ ok: false, error: { code: "ILLEGAL_EVENT", message: "raw" } }), { status: 422 });
    const data = String(input).endsWith("/state") ? { status: "in_play", last_seq: initialEvents.length, state: null, summary: null, outcome: null } : [];
    return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
  }) as typeof fetch;
  const sport = resolveModuleClient("generic", MODULE.version);
  return {
    module: sport,
    cfg: sport.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false }),
    stageKind: null,
    canOrganise: false,
    entrantNames: { home: "Riverside", away: "Summit" },
    sideWords: {},
    fixtureId: "fx-1",
    lineups: lineupPairFrom(side(HOME), side(AWAY)),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    entitlements: {},
    initialEvents,
    queueDbName: `phone-pad-${++n}`,
    skin: fakeSkin(),
    auth: { kind: "device_link", token: "dl_secret" },
    phone: PHONE,
    ...over,
  };
}

function mountHost(over: Partial<PadHostV3Props> = {}, refuse = false) {
  const props = hostProps(over, refuse);
  const island = renderIsland(PadHostV3, props);
  undo.push(() => island.unmount());
  const pad = () => {
    const el = island.tree().find((e) => e.type === PhonePad);
    expect(el, "the host drew the phone pad").toBeDefined();
    return propsOf(el!) as unknown as PhonePadProps;
  };
  return { island, props, pad, html: () => renderToStaticMarkup(createElement(PhonePad, pad())) };
}
/** `PhonePad` with its own state live, for what a tap on its bar or its last-tap line opens. */
function mountPad(props: PhonePadProps) {
  const island = renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, props);
  undo.push(() => island.unmount());
  return { island, html: () => renderToStaticMarkup(island.tree()[0] as ReactElement), props: (type: unknown) => propsOf(island.tree().find((e) => e.type === type)!) };
}

/** Every key drawn: its id, its text and whether it can be tapped. */
function keysOf(html: string): Record<string, { text: string; disabled: boolean }> {
  const found = [...html.matchAll(/<button([^>]*)data-key="([^"]+)"([^>]*)>([\s\S]*?)<\/button>/g)];
  return Object.fromEntries(found.map((m) => [m[2]!, { text: m[4]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), disabled: /\sdisabled=""/.test(m[1]! + m[3]!) }]));
}
/** The markup from one `data-role` on, up to the next role of the frame. */
function section(html: string, role: string): string {
  const from = html.indexOf(`data-role="${role}"`);
  if (from === -1) return "";
  const next = html.slice(from + 1).search(/data-role="phone-(board|last|keys|sheet)"/);
  return next === -1 ? html.slice(from) : html.slice(from, from + 1 + next);
}

describe("the phone pad draws the skin's tiles as keys", () => {
  it("each key has its tile's label and its tile's disabled, in the rows the board asks for; an empty row is not drawn", () => {
    const { html } = mountHost();
    const keys = keysOf(html());
    expect(keys["plus-one"]).toEqual({ text: "One Riverside", disabled: false });
    expect(keys["plus-two"]).toEqual({ text: "Two Riverside", disabled: true });
    expect(keys["gone"], "a stand-in keeps its place, disabled").toEqual({ text: en("scorepad.skin.more"), disabled: true });
    expect(keys["undo"]!.text).toBe(en("history.undo"));
    expect(keys["more"]).toEqual({ text: en("scorepad.skin.more"), disabled: false });
    expect(Object.keys(keys), "the frame's own More key replaces the skin's More tile, and an unplaced tile is not a key").toEqual(["plus-one", "plus-two", "undo", "gone", "more"]);
    expect(html().match(/data-role="phone-key-row"/g), "three rows asked for, one of them left empty by the skin").toHaveLength(2);
  });

  it("a key does what its tile does: the event is recorded and the last-tap line says so", async () => {
    const { pad, html } = mountHost();
    await settle();
    const before = section(html(), "phone-last");
    pad().onAction(PLUS_ONE.action);
    await settle();
    expect(section(html(), "phone-last")).not.toBe(before);
    expect(keysOf(html())["undo"]!.disabled, "this scorer's own tap can be taken back").toBe(false);
  });

  it("Undo is disabled before this scorer has recorded anything", () => {
    expect(keysOf(mountHost().html())["undo"]!.disabled).toBe(true);
  });

  it("a board that puts Undo beside the last-tap line gets it there, once", () => {
    const { html } = mountHost({ skin: fakeSkin({ phoneBoard: () => ({ ...BOARD, undo: "line", rows: BOARD.rows.slice(0, 1) }) }) });
    expect(html().match(/data-key="undo"/g)).toHaveLength(1);
    expect(section(html(), "phone-last")).toContain('data-key="undo"');
  });

  it("no board right now (the skin answers null): the frame alone, with neither board nor keys", () => {
    const { html } = mountHost({ skin: fakeSkin({ phoneBoard: () => null }) });
    expect(html()).toContain('data-role="phone-pad"');
    expect(html()).not.toContain('data-role="phone-board"');
    expect(html()).not.toContain('data-role="phone-keys"');
  });

  it("a finished match: the result, no keys, and Undo still in reach", () => {
    const { html } = mountHost({ skin: fakeSkin({ phoneBoard: () => ({ ...BOARD, rows: [], result: "Riverside won" }) }) });
    expect(html()).toContain("Riverside won");
    expect(html()).not.toContain('data-role="phone-keys"');
    expect(section(html(), "phone-last")).toContain('data-key="undo"');
  });
});

describe("the last-tap line", () => {
  it("a refusal shows there with Dismiss, and Dismiss clears it", async () => {
    const { pad, html } = mountHost({}, true);
    await settle();
    pad().onAction(PLUS_ONE.action);
    await settle();
    const line = section(html(), "phone-last");
    expect(pad().refusal, "the server refused the tap").not.toBeNull();
    expect(line).toContain('role="alert"');
    expect(line).toContain(renderToStaticMarkup(<>{pad().refusal!.text}</>));
    expect(line).toContain(en("scorepad.rejection.dismiss"));
    pad().refusal!.onDismiss();
    expect(section(html(), "phone-last")).not.toContain('role="alert"');
  });

  it("a held tap shows Add detail and no dock; Add detail opens the dock in a sheet", async () => {
    const { pad, html } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) });
    await settle();
    expect(section(html(), "phone-last")).not.toContain(en("pad.phone.addDetail"));
    pad().onAction(PLUS_ONE.action);
    await settle();
    expect(section(html(), "phone-last")).toContain(en("pad.phone.addDetail"));
    expect(html()).not.toContain("Who scored?");
    expect(html()).not.toContain('data-role="phone-sheet"');

    const own = mountPad(pad());
    const add = own.island.tree().find((e) => propsOf(e)["data-role"] === "phone-add-detail")!;
    (propsOf(add).onClick as () => void)();
    expect(own.html()).toContain('data-role="phone-sheet"');
    expect(own.html()).toContain("Who scored?");
    own.island.rerender({ ...pad(), held: null, detail: null });
    expect(own.html(), "the hold ran out, so the sheet closes with it").not.toContain('data-role="phone-sheet"');
  });
});

describe("sheets", () => {
  const allDisabled = (html: string) => {
    const keys = section(html, "phone-keys");
    const drawn = Object.values(keysOf(keys));
    expect(drawn.length, "rig: there are keys to check").toBeGreaterThan(3);
    return drawn.every((key) => key.disabled);
  };

  it("More opens a sheet with every tile no key took, and an open sheet disables every key; closing it gives them back", () => {
    const { pad, html } = mountHost();
    expect(allDisabled(html())).toBe(false);
    pad().onOpenSheet(MORE_SHEET_KEY);
    const sheet = section(html(), "phone-sheet");
    expect(sheet).toMatch(/role="dialog"[^>]*aria-modal="true"/);
    expect(sheet).toContain("Three");
    expect(sheet, "the skin's own More tile is not a row in More").not.toContain("Desktop more");
    expect(allDisabled(html())).toBe(true);
    pad().onCloseSheet();
    expect(html()).not.toContain('data-role="phone-sheet"');
    expect(allDisabled(html())).toBe(false);
  });

  it("More is disabled when it has nothing to show", () => {
    const base = mountHost().pad();
    const html = renderToStaticMarkup(<PhonePad {...base} tiles={[PLUS_ONE, PLUS_TWO]} moreActions={[]} />);
    expect(keysOf(html)["more"]!.disabled).toBe(true);
    const pick = { ...BOARD, extraActions: [{ id: "swap", label: "Swap ends", select: { slotId: "s", personId: "p" } }] };
    expect(keysOf(renderToStaticMarkup(<PhonePad {...base} spec={pick} tiles={[PLUS_ONE, PLUS_TWO]} moreActions={[]} />))["more"]!.disabled).toBe(false);
  });

  it("the menu opens from the bar with the activity, the recording level and what the page adds", () => {
    const pad = mountPad({ ...mountHost().pad(), menu: <p>Page extra</p> });
    expect(pad.html()).not.toContain("Page extra");
    (pad.props(PhoneShell).onMenu as () => void)();
    const sheet = section(pad.html(), "phone-sheet");
    expect(sheet).toContain('data-role="v3-activity"');
    expect(sheet).toContain('data-role="v3-recording"');
    expect(sheet).toContain("Page extra");
    expect(allDisabled(pad.html())).toBe(true);
  });

  it("a row reopened for its missing detail closes the menu and opens the detail of the tap that replaces it", async () => {
    const base = { ...mountHost().pad(), held: { id: "again" }, detail: <p>Who scored?</p> };
    const amend = vi.fn(async () => "again");
    const pad = mountPad({ ...base, onAmend: amend, activity: (onAmend) => <button data-testid="partial" onClick={() => onAmend("e-7")} /> });
    (pad.props(PhoneShell).onMenu as () => void)();
    const row = pad.island.tree().find((e) => propsOf(e)["data-testid"] === "partial")!;
    (propsOf(row).onClick as () => void)();
    await settle();
    expect(amend).toHaveBeenCalledWith("e-7");
    expect(section(pad.html(), "phone-sheet")).toContain("Who scored?");
    expect(pad.html()).not.toContain('data-testid="partial"');
  });

  it("a required question and an ending cannot be dismissed from outside; the ending goes first", () => {
    const base = mountHost().pad();
    const question = { title: "Which card?", body: <p>Question body</p> };
    const ending = { title: "Record the ending", body: <p>Ending body</p> };
    const both = mountPad({ ...base, ending, choice: question });
    expect(both.html()).toContain("Ending body");
    expect(both.html()).not.toContain("Question body");
    expect(both.props(PhoneSheet).onDismiss).toBeNull();
    const one = mountPad({ ...base, choice: question });
    expect(one.html()).toContain("Question body");
    expect(one.props(PhoneSheet).onDismiss).toBeNull();
    expect(allDisabled(one.html())).toBe(true);
  });
});

describe("Undo after a reload", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes back this scorer's sent entry, which the pad remembers for this link and no other", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    const POINT = env(2, "generic.score", { by: HOME, points: 1 });
    /** A fresh page over the ledger the server holds: the point is in it, and the pipeline does not know who sent it. */
    const undoAfterReload = async (deviceLinkId: string) => {
      const island = renderIsland(PadHostV3, hostProps({ initialEvents: [START, POINT], identity: { recordedBy: null, deviceLinkId } }), undefined, { clientMount: true });
      await settle();
      const { onUndo } = propsOf(island.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
      island.unmount();
      return onUndo;
    };
    expect(await undoAfterReload("dl-1"), "never recorded here").toBeNull();
    store.set(ownEntriesKey("fx-1", { recordedBy: null, deviceLinkId: "dl-1" })!, JSON.stringify([POINT.id]));
    expect(await undoAfterReload("dl-1")).not.toBeNull();
    expect(await undoAfterReload("dl-2"), "another link's memory").toBeNull();
    expect([...store.entries()].join(), "the link's token is never stored").not.toContain("dl_secret");
  });
});

describe("the host's branch", () => {
  const ROOT = /<div data-role="pad-v3" class="([^"]*)"/;
  const today = () => renderToStaticMarkup(createElement(PadHostV3, hostProps({ phone: undefined, queueDbName: "same" })));

  it("`phone` absent, or a skin with no phone board, draws today's pad", () => {
    expect(today()).toMatch(ROOT);
    expect(today()).not.toContain('data-role="phone-pad"');
    const noBoard = renderToStaticMarkup(createElement(PadHostV3, hostProps({ skin: fakeSkin({ phoneBoard: undefined }), queueDbName: "same" })));
    expect(noBoard).toBe(today());
  });

  it("a wide screen draws today's pad, the same to the character", () => {
    mode = "wide";
    expect(renderToStaticMarkup(createElement(PadHostV3, hostProps({ queueDbName: "same" })))).toBe(today());
  });

  it("before the width is known, today's pad is drawn but hidden below 768 only", () => {
    mode = "unknown";
    const html = renderToStaticMarkup(createElement(PadHostV3, hostProps({ queueDbName: "same" })));
    expect(html.match(ROOT)![1]).toBe(`${today().match(ROOT)![1]} max-md:invisible`);
  });

  it("closed on a phone: nothing on the screen, and the pad is still there with its entry when it opens again", async () => {
    const { island, props, pad, html } = mountHost();
    await settle();
    pad().onAction(PLUS_ONE.action);
    await settle();
    const line = section(html(), "phone-last");
    island.rerender({ ...props, phone: { open: false, exit: null } });
    expect(island.tree()).toHaveLength(0);
    island.rerender({ ...props, phone: PHONE });
    expect(section(html(), "phone-last")).toBe(line);
  });

  it("the way out carries the page's own words, and is absent when the page gives none", () => {
    expect(mountHost().html()).not.toContain('data-role="phone-exit"');
    const { html } = mountHost({ phone: { open: true, exit: { label: "Close", onExit: () => {} } } });
    expect(html()).toMatch(/data-role="phone-exit"[^>]*>Close</);
  });
});
