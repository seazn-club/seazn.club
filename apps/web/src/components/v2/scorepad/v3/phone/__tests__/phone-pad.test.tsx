// The phone pad's frame and the host's branch to it. Everything goes through the REAL host (queue, transport, fold, holds), on the
// generic module with a small skin of its own, so nothing here depends on a sport that has a phone board. The host hands `PhonePad`
// its props; the markup is what a scorer's phone draws from them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../../../module-client";
import type { QueueStore } from "../../../queue-store";
import { lineupPairFrom } from "../../../registry";
import { deviceLinkTransport } from "../../../transport";
import { PadHostV3, queueIsSaved, queueStatusAttention, queueStatusShort, type PadHostV3Props } from "../../pad-host";
import { resolvePad } from "../../registry";
import { SwapSheet, type SwapSheetProps } from "../../swap-sheet";
import { TileGrid } from "../../tile-grid";
import { MORE_SHEET_KEY, type SkinDefV3, type SwapSlot, type TileSpec } from "../../types";
import { ownEntriesKey } from "../own-entries";
import { AnswerRow } from "../answer-row";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { PhoneShell, type PhoneHostProps } from "../phone-shell";
import { TapGuard } from "../tap-guard";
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
  board: { kind: "innings", title: "Riverside", big: "0", bigNote: "", lines: [], people: [], strip: null, previous: null, facts: [], notice: null },
  rows: [
    { height: "run", keys: [{ tile: "plus-one", look: "run" }, { tile: "plus-two", look: "boundary" }] },
    { height: "extra", keys: [{ tile: "not-offered", look: "extra" }] },
    { height: "action", keys: [{ control: "undo" }, { tile: "gone", look: "out" }, { control: "more" }] },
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
  return { ...base, tiles: () => [PLUS_ONE, PLUS_TWO, UNPLACED, MORE_TILE], dock: () => null, phoneFollowUp: undefined, phoneAsksNothing: undefined, phoneBoard: () => BOARD, ...over } as SkinDefV3;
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
/** Stops the clock a double press is judged on, so how fast this machine is decides nothing. */
const twoTapsAreOne = () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  undo.push(() => vi.useRealTimers());
};

const PHONE: PhoneHostProps = { open: true, onBack: () => {} };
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

/** The sports whose rules let a sanction end the match, from the engine's own declaration. Each fills in an empty config. */
const DECLARING = builtinModules.filter((m) => (m.sanctionEnding?.endLevels.length ?? 0) > 0);
/** The host over a ledger whose last entry, `e-2`, is such a sanction, so the ending prompt is up. */
function endingProps(m: (typeof DECLARING)[number], over: Partial<PadHostV3Props> = {}): Partial<PadHostV3Props> {
  const sport = resolveModuleClient(m.key, m.version);
  const { eventType, endLevels } = m.sanctionEnding!;
  return {
    module: sport,
    cfg: sport.configSchema.parse({}),
    skin: { ...resolvePad(m.key, (key, vars) => en(key as MessageKey, vars)), phoneBoard: () => ({ ...BOARD, rows: BOARD.rows.slice(2) }) },
    initialEvents: [START, env(2, eventType, { by: HOME, level: endLevels[0] })],
    ...over,
  };
}
const EVERY_ENDING = DECLARING.map((m) => [m.key, m] as const);
it("rig: the engine declares sports whose sanction ends the match", () => expect(EVERY_ENDING.length).toBeGreaterThan(1));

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
    expect(keys["undo"]!.text).toBe(en("history.undo"));
    expect(keys["more"]).toEqual({ text: en("scorepad.skin.more"), disabled: false });
    expect(Object.keys(keys), "the frame's own More key replaces the skin's More tile, and an unplaced tile is not a key").toEqual(["plus-one", "plus-two", "undo", "more"]);
    expect(html().match(/data-role="phone-key-row"/g), "three rows asked for, one of them left empty by the skin").toHaveLength(2);
  });

  it("the keys left in a row share all of it, and an empty row that stays keeps its height with nothing in it", () => {
    const at = (rows: PhoneBoardSpec["rows"]) => mountHost({ skin: fakeSkin({ phoneBoard: () => ({ ...BOARD, rows }) }) }).html().match(/<div[^>]*data-role="phone-key-row"[^>]*>/g)!;
    const [first, second] = at([
      { height: "action", keys: [{ tile: "plus-one", look: "plain" }, { tile: "gone", look: "plain" }, { tile: "plus-two", look: "plain" }] },
      { height: "action", keys: [{ tile: "gone", look: "plain" }], stays: true },
    ]);
    expect(first).toContain("repeat(2, minmax(0, 1fr))");
    expect(second).toMatch(/aria-hidden="true"/);
    expect(second!.match(/class="([^"]*)"/)![1]).toContain("h-[var(--phone-key-action,52px)]");
  });

  it("a key does what its tile does: the event is recorded and the last-tap line says so", async () => {
    const { pad, html } = mountHost();
    await settle();
    const before = section(html(), "phone-last");
    pad().onAction(PLUS_ONE.action);
    await settle();
    expect(section(html(), "phone-last")).not.toBe(before);
    expect(before, "a board without a clock: two lines of words").toMatch(/<p aria-live="polite" class="line-clamp-2 /);
    expect(keysOf(html())["undo"]!.disabled, "this scorer's own tap can be taken back").toBe(false);
  });

  it("Undo is disabled before this scorer has recorded anything", () => {
    expect(keysOf(mountHost().html())["undo"]!.disabled).toBe(true);
  });

  it("the bar draws the sync state in a few words and reads all of it out", async () => {
    const { pad, html } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) });
    await settle();
    const status = () => html().match(/data-role="v3-queue-status"[\s\S]*?<\/span><\/span>/)![0];
    const drawn = (whole: string, short: string) => [`<span aria-hidden="true" class="min-w-0">${short}</span>`, `<span class="sr-only">${whole}</span>`];
    for (const part of drawn("All saved", "All saved")) expect(status()).toContain(part);
    pad().onAction(PLUS_ONE.action);
    await settle();
    for (const part of drawn("1 waiting to send", "1 waiting")) expect(status()).toContain(part);
  });

  it("the bar draws a tick when all is saved, and a dot in every other state, in Updating too", async () => {
    const { pad, html } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) });
    await settle();
    const marks = (markup: string) => {
      const status = section(markup, "v3-queue-status");
      return { ticks: status.match(/<svg[^>]*lucide-check/g)?.length ?? 0, dots: status.match(/rounded-full/g)?.length ?? 0 };
    };
    expect(marks(html()), "saved").toEqual({ ticks: 1, dots: 0 });
    pad().onAction(PLUS_ONE.action);
    await settle();
    expect(marks(html()), "one waiting").toEqual({ ticks: 0, dots: 1 });
    const calm = { offline: false, resyncing: false, queueDepth: 0, throttled: false, slow: false };
    for (const busy of [{ resyncing: true }, { offline: true }, { slow: true, queueDepth: 1 }, { throttled: true, queueDepth: 1 }]) {
      const now = { ...calm, ...busy };
      const sync = { ...pad().sync, short: queueStatusShort(now, en), attention: queueStatusAttention(now), saved: queueIsSaved(now) };
      expect(marks(renderToStaticMarkup(createElement(PhonePad, { ...pad(), sync }))), sync.short).toEqual({ ticks: 0, dots: 1 });
    }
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

  it("a finished match: the result, no scoring key, and Undo still in reach", () => {
    const { html } = mountHost({ skin: fakeSkin({ tiles: () => [], phoneBoard: () => ({ ...BOARD, rows: [], result: "Riverside won" }) }) });
    expect(html()).toContain("Riverside won");
    expect(html()).not.toContain('data-role="phone-keys"');
    expect(section(html(), "phone-last")).toContain('data-key="undo"');
    // Out of the match, in words, beside Undo. While it is played the bar has the only one.
    expect(section(html(), "phone-last")).toMatch(/data-role="phone-result-back"[^>]*>Back</);
    expect(mountHost().html()).not.toContain("phone-result-back");
  });

  it("over, with the last tap still held: Add detail in Back's place; when Back comes where it was a glass is over it, and not over Undo", async () => {
    const { pad } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }), phoneBoard: () => ({ ...BOARD, rows: [], result: "Riverside won" }) }) });
    await settle();
    pad().onAction(PLUS_ONE.action);
    await settle();
    const own = mountPad(pad());
    const glass = () => own.island.tree().find((e) => e.type === TapGuard)!.key;
    const buttons = () => [...section(own.html(), "phone-last").matchAll(/data-(?:role|key)="(phone-add-detail|phone-result-back|undo)"/g)].map(([, name]) => name);
    expect(buttons()).toEqual(["phone-add-detail", "undo"]);
    own.island.rerender({ ...pad(), refusal: { text: "Not recorded", onDismiss: () => {} } });
    expect(buttons(), "a refusal has the line, so Add detail is not there").toEqual(["phone-result-back", "undo"]);
    own.island.rerender(pad());
    const before = glass();
    own.island.rerender({ ...pad(), held: null, detail: null });
    expect(buttons()).toEqual(["phone-result-back", "undo"]);
    expect(glass(), "Undo is where it was, so it takes a tap at once").toBe(before);
    expect(section(own.html(), "phone-last")).toMatch(/data-role="phone-result-back"[^>]*>Back<\/button><div[^>]*data-role="phone-tap-guard"/);
    // One that was sent at once keeps Add detail for as long as it is the last, so Back does not wait for that to go.
    own.island.rerender({ ...pad(), held: null, detail: null, onAsk: () => {} });
    expect(buttons()).toEqual(["phone-add-detail", "phone-result-back", "undo"]);
  });
});

describe("what only some boards say", () => {
  const end = (over: object = {}) => ({ id: "end", label: "End the act", says: "End the act", press: { event: { type: "generic.score", payload: { by: HOME, points: 1 } } }, ...over });
  const phoneMarkup = (skin: Partial<SkinDefV3>) => mountHost({ skin: fakeSkin(skin) }).html();
  const keyTag = (html: string, id: string) => html.match(new RegExp(`<button[^>]*data-key="${id}"[^>]*>`))![0];
  const withEnd = (over: object = {}): PhoneBoardSpec => ({ ...BOARD, rows: [{ height: "action", keys: [{ board: end(over) }, { control: "more" }] }] });

  it("a key that is lit, once what it ends is played out: another look, in the same place and as large", () => {
    const [calm, lit] = [withEnd(), withEnd({ lit: true })].map((spec) => keyTag(phoneMarkup({ phoneBoard: () => spec }), "end"));
    expect(calm).not.toBe(lit);
    const size = (tag: string) => tag.match(/class="([^"]*)"/)![1]!.split(" ").filter((name) => /^(h-|w-|min-|max-|p[xytb]?-|\[@media)/.test(name) || name.includes("]:h-"));
    expect(size(lit!)).toEqual(size(calm!));
    expect(size(lit!).length).toBeGreaterThan(2);
    // More than a colour: a heavier outline and bolder words.
    expect([/border-\[2\.5px\] border-phone-led/.test(lit!), /font-bold/.test(lit!), /text-phone-led/.test(lit!)]).toEqual([true, true, true]);
  });

  it("the one thing to do now is a filled key: its words are as large as on the keys beside it, and larger on a board that fills the screen", () => {
    const squares: PhoneBoardSpec["board"] = { kind: "squares", title: "In play", line: "Draws allowed", columns: [{ side: "home", name: "Riverside", score: "3", main: null }, { side: "away", name: "Hillcrest", score: "1", main: null }] };
    const looks = [BOARD.board, squares].map((board) => {
      const [filled, plain] = [{ filled: true }, {}].map((over) => keyTag(phoneMarkup({ phoneBoard: () => ({ ...withEnd(over), board }) }), "end").match(/class="([^"]*)"/)![1]!.split(" "));
      return filled!.filter((name) => !plain!.includes(name)).sort();
    });
    expect(looks).toEqual([
      ["active:enabled:brightness-90", "bg-phone-led!", "text-phone-ground"],
      ["active:enabled:bg-phone-led!", "active:enabled:opacity-80", "bg-phone-led", "font-bold", "text-phone-ground", "text-xl"],
    ]);
  });

  it("an empty place in a row is as wide and as high as a key, so the keys beside it stay where they are, and there is nothing to press", () => {
    const row = (keys: PhoneBoardSpec["rows"][number]["keys"]) => phoneMarkup({ phoneBoard: () => ({ ...BOARD, rows: [{ height: "action", keys }] }) }).match(/<div data-role="phone-key-row"[\s\S]*?<\/div>/)![0];
    const [full, empty] = [row([{ board: end() }, { board: end({ id: "again" }) }, { control: "more" }]), row([{ gap: "a" }, { gap: "b" }, { control: "more" }])];
    const columns = (html: string) => html.match(/grid-template-columns:([^"]*)"/)![1];
    expect([columns(empty), empty.match(/<button/g)?.length, full.match(/<button/g)?.length]).toEqual([columns(full), 1, 3]);
    const places = [...empty.matchAll(/<span([^>]*data-role="phone-key-gap"[^>]*)><\/span>/g)].map((m) => m[1]!);
    expect(places).toHaveLength(2);
    const heights = (tag: string) => tag.match(/class="([^"]*)"/)![1]!.split(" ").filter((name) => name.includes("h-["));
    for (const place of places) expect([heights(place), place.includes('aria-hidden="true"')]).toEqual([heights(keyTag(full, "end")), true]);
    expect(empty.indexOf("phone-key-gap"), "in their order").toBeLessThan(empty.indexOf('data-key="more"'));
  });

  it("a second line under the result, inside it; none without a result, and without one the result is as it was", () => {
    const line = (over: Partial<PhoneBoardSpec>) => phoneMarkup({ phoneBoard: () => ({ ...BOARD, rows: [], ...over }) }).match(/<p data-role="phone-result"[^>]*>.*?<\/p>/)?.[0] ?? null;
    expect(line({ result: "Riverside won 3–2" })).toMatch(/>Riverside won 3–2<\/p>$/);
    expect(line({ result: "Riverside won 3–2", resultNote: "Shoot-out 2–1" })).toMatch(/>Riverside won 3–2<span data-role="phone-result-note" class="block [^"]*">Shoot-out 2–1<\/span><\/p>$/);
    expect(line({ resultNote: "Shoot-out 2–1" })).toBeNull();
  });

  it("the scores after a result: on its line, and no line ends inside one of them", () => {
    const { html } = mountHost({ skin: fakeSkin({ phoneBoard: () => ({ ...BOARD, rows: [], result: "Riverside won", resultScores: ["6–4", "7–6(5)"] }) }) });
    const said = html().match(/<p data-role="phone-result"[^>]*>(.*?)<\/p>/)![1]!;
    expect(said.replace(/<[^>]+>/g, "")).toBe("Riverside won 6–4 7–6(5)");
    expect([...said.matchAll(/<span class="whitespace-nowrap">([^<]*)<\/span>/g)].map(([, score]) => score)).toEqual(["6–4", "7–6(5)"]);
  });

  it("an answer in the keys' place: a long name is as large as lets it have two lines, broken where it breaks best", () => {
    const size = (label: string) =>
      renderToStaticMarkup(<AnswerRow spec={{ id: "who", title: "Who?", note: null, switches: [], skip: "Don't know", groups: [{ rows: [{ id: "a", label, answer: (payload) => payload }] }] }} covered={false} className="" style={undefined} keyClass="" rowRef={null} onAnswer={() => {}} />).match(/font-size:clamp\(13px, ([\d.]+)cqw, 18px\)/)![1];
    // "Bartholomew Featherstonehaugh-" has 30 letters, of 0.42 em at most: 100 / 12.6.
    expect(size("Bartholomew Featherstonehaugh-Cholmondeley")).toBe("7.9");
    expect(size("Winner"), "one word is on one line: 100 / 2.52").toBe("39.6");
  });

  it("a row of words: no key is narrower than its longest word, and the letters are smaller on the narrowest phones; the row is as high as any", () => {
    const row = (over: object) => phoneMarkup({ phoneBoard: () => ({ ...BOARD, rows: [{ height: "action", keys: [{ board: end() }, { board: end({ id: "again" }) }], ...over }] }) }).match(/<div data-role="phone-key-row"[\s\S]*?<\/div>/)![0];
    const [words, plain] = [row({ words: true }), row({})];
    expect([words, plain].map((html) => html.match(/grid-template-columns:([^"]*)"/)![1])).toEqual(["repeat(2, minmax(min-content, 1fr))", "repeat(2, minmax(0, 1fr))"]);
    const classesOf = (html: string) => keyTag(html, "end").match(/class="([^"]*)"/)![1]!.split(" ");
    expect(classesOf(words).filter((name) => !classesOf(plain).includes(name))).toEqual(["[@media(max-width:359px)]:text-base"]);
    expect(classesOf(plain).filter((name) => !classesOf(words).includes(name))).toEqual([]);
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

  it("a refusal has the whole width where Undo is on the line too, with Dismiss and Undo under it; elsewhere it shares the line", async () => {
    const refused = async (skin?: SkinDefV3) => {
      const { pad, html } = mountHost(skin ? { skin } : {}, true);
      await settle();
      pad().onAction(PLUS_ONE.action);
      await settle();
      const line = section(html(), "phone-last");
      return { line, words: line.match(/<p data-role="v3-rejection"[^>]*class="([^"]*)"/)![1]!.split(" "), order: [...line.matchAll(/data-testid="(pad-rejection-dismiss)"|data-key="(undo)"/g)].map((m) => m[1] ?? m[2]) };
    };
    const across = await refused(fakeSkin({ phoneBoard: () => ({ ...BOARD, undo: "line", rows: BOARD.rows.slice(0, 1) }) }));
    expect(across.words).toContain("basis-full");
    expect(across.line).toMatch(/^data-role="phone-last" class="[^"]*\bflex-wrap\b/);
    expect(across.order).toEqual(["pad-rejection-dismiss", "undo"]);
    const beside = await refused();
    expect(beside.words).not.toContain("basis-full");
    expect(beside.order).toEqual(["pad-rejection-dismiss"]);
  });

  it("a tap an open question refused is said in place of the notice about a double press", async () => {
    twoTapsAreOne();
    // Hockey: its Next period is sent at once, and its goal asks a question that has to be answered.
    const hockey = resolveModuleClient("hockey", builtinModules.find((m) => m.key === "hockey")!.version);
    const skin = { ...resolvePad("hockey", (key, vars) => en(key as MessageKey, vars)), phoneBoard: () => BOARD } as SkinDefV3;
    const { pad, html } = mountHost({ module: hockey, cfg: hockey.configSchema.parse({}), skin });
    await settle();
    const tap = (id: string) => pad().onAction(pad().tiles.find((tile) => tile.id === id)!.action);
    tap("advance");
    tap("advance");
    await settle();
    expect(pad().refusal!.text, "rig: a double press").toBe(en("scorepad.rejection.doublePress"));
    tap("goal-home");
    await settle();
    expect(pad().choice, "rig: the goal asks its question").not.toBeNull();
    tap("goal-away");
    await settle();
    expect(pad().refusal!.text).toBe(en("pad.dock.choice.blocked"));
    expect(section(html(), "phone-sheet")).toContain(renderToStaticMarkup(<>{en("pad.dock.choice.blocked")}</>));
    expect(html()).not.toContain(en("scorepad.rejection.doublePress"));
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

  /** A button of the bar, by its icon's role. */
  const inBar = (pad: ReturnType<typeof mountPad>, role: string) => new RegExp(`<button[^>]*data-role="${role}"[^>]*>`).exec(pad.html())![0];

  it("the bar has two buttons at its right, 44 by 44 and named: the match details, then the activity", () => {
    const pad = mountPad(mountHost().pad());
    expect(pad.html().indexOf('data-role="phone-details"')).toBeLessThan(pad.html().indexOf('data-role="phone-activity"'));
    for (const [role, name] of [["phone-details", "Match details"], ["phone-activity", "Activity"]] as const) {
      expect(inBar(pad, role)).toContain(`aria-label="${name}"`);
      expect(inBar(pad, role)).toContain('aria-haspopup="dialog"');
      expect(inBar(pad, role)).toMatch(/\bh-11 w-11\b/);
    }
  });

  it("each opens its own sheet: the details with the recording level, the activity with what the page puts above it", () => {
    const pad = mountPad({ ...mountHost().pad(), details: <p>Page details</p>, activityTop: <p>Page activity</p> });
    const open = (name: "onDetails" | "onActivity") => (pad.props(PhoneShell)[name] as () => void)();
    const sheet = () => section(pad.html(), "phone-sheet");
    open("onDetails");
    expect(pad.props(PhoneSheet).title).toBe("Match details");
    expect(sheet()).toContain("Page details");
    expect(sheet()).toContain('data-role="v3-recording"');
    for (const other of ["Page activity", "v3-activity"]) expect(sheet()).not.toContain(other);
    expect(allDisabled(pad.html())).toBe(true);
    // Straight to the other one. The second tap of a double leaves it open.
    open("onActivity");
    expect(pad.props(PhoneSheet).title).toBe("Activity");
    expect(sheet().indexOf("Page activity")).toBeLessThan(sheet().indexOf('data-role="v3-activity"'));
    expect(sheet().indexOf("Page activity")).toBeGreaterThan(-1);
    for (const other of ["Page details", "v3-recording"]) expect(sheet()).not.toContain(other);
    expect(sheet().match(/>Activity</g), "the sheet has the title, and the list no second one").toHaveLength(1);
    open("onActivity");
    expect(pad.props(PhoneSheet).title).toBe("Activity");
    (pad.props(PhoneSheet).onDismiss as () => void)();
    expect(pad.html()).not.toContain('data-role="phone-sheet"');
  });

  it("a button of the bar puts away a sheet that can be put away, so closing its own is back at the keys", () => {
    const { pad } = mountHost();
    const own = mountPad(pad());
    own.island.rerender({ ...pad(), openSheet: { kind: "guided", key: MORE_SHEET_KEY }, onCloseSheet: () => own.island.rerender(pad()) });
    expect(own.props(PhoneSheet).title).toBe(en("pad.host.moreTitle"));
    (own.props(PhoneShell).onActivity as () => void)();
    expect(own.props(PhoneSheet).title).toBe("Activity");
    (own.props(PhoneSheet).onDismiss as () => void)();
    expect(own.html()).not.toContain('data-role="phone-sheet"');
  });

  it("More has a key where the skin gives it none, as after the result, and only while there is something in it", () => {
    const base = mountHost().pad();
    const over = { ...BOARD, rows: [], result: "Riverside won" };
    const keys = (props: Partial<PhonePadProps>) => {
      const html = renderToStaticMarkup(<PhonePad {...base} spec={over} {...props} />);
      return html.includes('data-role="phone-keys"') ? Object.keys(keysOf(section(html, "phone-keys"))) : [];
    };
    expect(keys({})).toEqual(["more"]);
    expect(keys({ tiles: [], moreActions: [] })).toEqual([]);
    expect(keys({ spec: BOARD }).filter((key) => key === "more"), "never a second one").toHaveLength(1);
  });

  it("a row reopened for its missing detail closes the activity and opens the detail of the tap that replaces it", async () => {
    const base = { ...mountHost().pad(), held: { id: "again" }, detail: <p>Who scored?</p> };
    const amend = vi.fn(async () => "again");
    const pad = mountPad({ ...base, onAmend: amend, activity: (onAmend) => <button data-testid="partial" onClick={() => onAmend("e-7")} /> });
    (pad.props(PhoneShell).onActivity as () => void)();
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
    const ending = { title: "Record the ending", body: <p>Ending body</p>, answerable: true };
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

describe("the guard against the second tap of a double", () => {
  it("covers the pad right after a sheet opens and right after it closes, and is gone after 300 ms", () => {
    const pad = mountPad(mountHost().pad());
    const guard = () => pad.island.tree().find((e) => e.type === TapGuard)!.key;
    const keys = [guard()];
    (pad.props(PhoneShell).onDetails as () => void)();
    keys.push(guard());
    (pad.props(PhoneShell).onActivity as () => void)();
    keys.push(guard());
    (pad.props(PhoneSheet).onDismiss as () => void)();
    keys.push(guard());
    for (const [at, when] of ["it opens", "it gives way to another", "it closes"].entries()) expect(keys[at + 1], `a new guard when ${when}`).not.toBe(keys[at]);

    vi.useFakeTimers();
    undo.push(() => vi.useRealTimers());
    const fresh = renderIsland(TapGuard, {});
    undo.push(() => fresh.unmount());
    const up = () => fresh.tree().some((e) => propsOf(e)["data-role"] === "phone-tap-guard");
    expect(up()).toBe(true);
    vi.advanceTimersByTime(299);
    expect(up()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(up()).toBe(false);
  });
});

describe("a change of players", () => {
  const NAMES = { p1: "Silva", p2: "Hughes", p3: "Kaya", p4: "Reid" };
  const buildEvent = vi.fn(() => ({ type: "generic.score", payload: { by: HOME, points: 1 } }));
  const SLOT: SwapSlot = {
    id: "bench",
    offLabel: "history.undo",
    onLabel: "history.redo",
    side: "home",
    eventType: "generic.score",
    policyOk: true,
    offCandidates: ["p1", "p2"],
    candidates: ["p3"],
    blockedCandidates: { p4: "Already substituted off" },
    buildEvent,
  };
  /** The sheet the pad draws now, mounted with its own state. */
  const mountSheet = (tree: ReactElement[]) => {
    const sheet = renderIsland(SwapSheet, propsOf(tree.find((e) => e.type === SwapSheet)!) as unknown as SwapSheetProps);
    undo.push(() => sheet.unmount());
    const row = (id: string) => sheet.tree().find((e) => propsOf(e)["data-candidate-id"] === id);
    return { row, pick: (id: string) => (propsOf(row(id)!).onClick as () => void)() };
  };
  const open = () => {
    const host = mountHost({ skin: fakeSkin({ swap: () => [SLOT] }), personNames: NAMES });
    (mode === "phone" ? host.pad().onAction : (propsOf(host.island.tree().find((e) => e.type === TileGrid)!).onAction as PhonePadProps["onAction"]))({ swap: "bench" });
    return host;
  };

  it("picking who comes off puts a new guard over who comes on, and the second tap of the double names nobody", () => {
    const pad = mountPad(open().pad());
    const guards = () => [pad.island.tree().find((e) => e.type === TapGuard)!.key, pad.props(PhoneSheet).shown];
    const [before, title] = [guards(), pad.props(PhoneSheet).title];
    const sheet = mountSheet(pad.island.tree());
    sheet.pick("p1");
    expect(sheet.row("p3"), "rig: it asks who comes on").toBeDefined();
    expect(pad.props(PhoneSheet).title, "rig: the title cannot tell").toBe(title);
    for (const [i, guard] of guards().entries()) expect(guard).not.toBe(before[i]);
    expect(buildEvent).not.toHaveBeenCalled();
  });

  it("the phone shows who may not come on, grey, with the reason; a wider screen leaves him out", () => {
    const phone = mountSheet(mountPad(open().pad()).island.tree());
    phone.pick("p1");
    expect(textOf(phone.row("p4")!)).toBe("Reid Already substituted off");
    expect(propsOf(phone.row("p4")!).disabled).toBe(true);
    mode = "wide";
    const wide = mountSheet(open().island.tree());
    wide.pick("p1");
    expect([wide.row("p3") !== undefined, wide.row("p4")]).toEqual([true, undefined]);
  });
});

describe("a form in More", () => {
  it("has a new guard over it when it takes its row's place", () => {
    const pad = mountPad({ ...mountHost().pad(), tiles: [], openSheet: { kind: "action" }, guided: null, moreList: (onStep) => <button data-testid="row" onClick={onStep} /> });
    const guards = () => [pad.island.tree().find((e) => e.type === TapGuard)!.key, pad.props(PhoneSheet).shown];
    const before = guards();
    (propsOf(pad.island.tree().find((e) => propsOf(e)["data-testid"] === "row")!).onClick as () => void)();
    for (const [i, guard] of guards().entries()) expect(guard).not.toBe(before[i]);
  });
});

describe("a double tap on what closes a sheet", () => {
  it("reaches no key under it, also when a busy page gets round to the second one late", () => {
    const props = { ...mountHost().pad(), swap: () => null, openSwapId: "bench" };
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { event: undefined as Event | undefined });
    vi.stubGlobal("window", page);
    vi.advanceTimersByTime(5_000);
    const pad = mountPad(props);
    undo.push(() => (vi.unstubAllGlobals(), vi.useRealTimers())); // after the pad has gone: it stops listening to the page then
    vi.advanceTimersByTime(5_000);
    pad.island.rerender({ ...props, swap: null, openSwapId: null });
    expect(pad.island.tree().some((e) => e.type === PhoneSheet), "rig: the sheet has closed").toBe(false);
    /** A press made at `madeAt`: does it get as far as the keys? */
    const lets = (madeAt: number) => {
      page.event = Object.defineProperties(new Event("click"), { timeStamp: { value: madeAt }, detail: { value: 0 } });
      let stopped = false;
      const over = pad.island.tree().filter((e) => propsOf(e).onClickCapture !== undefined && walk(e).some((inner) => propsOf(inner)["data-role"] === "phone-keys"));
      for (const e of over) (propsOf(e).onClickCapture as (event: object) => void)({ preventDefault() {}, stopPropagation: () => void (stopped = true) });
      return !stopped;
    };
    const up = performance.now();
    vi.advanceTimersByTime(500);
    expect([lets(up + 80), lets(up + 400)]).toEqual([false, true]);
  });
});

describe("a refusal while a sheet is open", () => {
  const alerts = (html: string) => html.match(/role="alert"/g)?.length ?? 0;

  it.each(EVERY_ENDING)("%s: a refused ending says why inside the prompt that comes back, with Dismiss, and nowhere else", async (_key, m) => {
    const { pad, html } = mountHost(endingProps(m), true);
    await settle();
    expect(alerts(html())).toBe(0);
    (propsOf(pad().ending!.body as ReactElement).onRecord as () => void)();
    await settle();
    const sheet = section(html(), "phone-sheet");
    expect(sheet, "the prompt is back").toContain('data-testid="pad-ending-record"');
    expect(sheet).toContain('role="alert"');
    expect(sheet).toContain(renderToStaticMarkup(<>{pad().refusal!.text}</>));
    expect(sheet).toContain(en("scorepad.rejection.dismiss"));
    expect(alerts(html()), "drawn once").toBe(1);
    pad().refusal!.onDismiss();
    expect(alerts(html())).toBe(0);
    expect(html()).toContain('data-testid="pad-ending-record"');
  });

  it.each(["onDetails", "onActivity"] as const)("a sheet of the bar (%s) shows it too, and it goes back to the last-tap line when that closes", (name) => {
    const pad = mountPad({ ...mountHost().pad(), refusal: { text: "Refused for a reason", onDismiss: () => {} } });
    expect(section(pad.html(), "phone-last")).toContain("Refused for a reason");
    (pad.props(PhoneShell)[name] as () => void)();
    expect(section(pad.html(), "phone-sheet")).toContain("Refused for a reason");
    expect(alerts(pad.html())).toBe(1);
    (pad.props(PhoneSheet).onDismiss as () => void)();
    expect(section(pad.html(), "phone-last")).toContain("Refused for a reason");
    expect(alerts(pad.html())).toBe(1);
  });
});

describe("an ending this scorer can neither record nor void", () => {
  it.each(EVERY_ENDING)("%s: the prompt has a button to the activity, and closing that returns to the prompt", (_key, m) => {
    // A court screen's scan never records an ending, and this one did not record the sanction either.
    const pad = mountPad(mountHost(endingProps(m, { screenScan: true })).pad());
    const prompt = pad.html();
    expect(section(prompt, "phone-sheet")).toContain(renderToStaticMarkup(<>{en("pad.ending.body.screen.neither")}</>));
    const way = pad.island.tree().find((e) => propsOf(e)["data-role"] === "phone-ending-activity")!;
    (propsOf(way).onClick as () => void)();
    expect(section(pad.html(), "phone-sheet")).toContain('data-role="v3-activity"');
    (pad.props(PhoneSheet).onDismiss as () => void)();
    expect(pad.html()).toBe(prompt);
  });

  it.each(EVERY_ENDING)("%s: a prompt with an answer of its own has no such button", (_key, m) => {
    const html = mountHost(endingProps(m)).html();
    expect(html).toContain('data-testid="pad-ending-record"');
    expect(html).not.toContain('data-role="phone-ending-activity"');
  });
});

describe("after a reload", () => {
  const POINT = env(2, "generic.score", { by: HOME, points: 1 });
  const store = new Map<string, string>();
  const remember = (id: string) => store.set(ownEntriesKey("fx-1", { recordedBy: null, deviceLinkId: "dl-1" })!, JSON.stringify([id]));
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** A fresh page over the ledger the server holds: its entries are there, and the pipeline does not know who sent them. */
  async function reloaded<T>(read: (tree: ReactElement[]) => T, over: Partial<PadHostV3Props> = {}): Promise<T> {
    const island = renderIsland(PadHostV3, hostProps({ initialEvents: [START, POINT], queueDbName: `reload-${++n}`, ...over }), undefined, { clientMount: true });
    await settle();
    const answer = read(island.tree());
    island.unmount();
    return answer;
  }
  const phonePad = (tree: ReactElement[]) => propsOf(tree.find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const VOID = 'data-role="v3-activity-void"';

  it("Undo takes back this scorer's sent entry, which the pad remembers for this link and no other", async () => {
    const undoOf = (deviceLinkId: string) => reloaded((tree) => phonePad(tree).onUndo, { identity: { recordedBy: null, deviceLinkId } });
    expect(await undoOf("dl-1"), "never recorded here").toBeNull();
    remember(POINT.id);
    expect(await undoOf("dl-1")).not.toBeNull();
    expect(await undoOf("dl-2"), "another link's memory").toBeNull();
    expect([...store.entries()].join(), "the link's token is never stored").not.toContain("dl_secret");
  });

  it("the phone pad's list and its ending prompt offer Void for that entry too", async () => {
    const list = () => reloaded((tree) => renderToStaticMarkup(<>{phonePad(tree).activity(() => {})}</>));
    expect(await list(), "never recorded here").not.toContain(VOID);
    remember(POINT.id);
    expect((await list()).split(VOID), "the point, and not the start of the match").toHaveLength(2);
    for (const m of DECLARING) {
      const prompt = () => reloaded((tree) => renderToStaticMarkup(<>{phonePad(tree).ending!.body}</>), endingProps(m));
      store.clear();
      expect(await prompt(), m.key).not.toContain('data-testid="pad-ending-void"');
      remember("e-2");
      expect(await prompt(), m.key).toContain('data-testid="pad-ending-void"');
    }
  });

  it("today's pad does not use the memory: its markup is the same with and without it", async () => {
    const cases: Partial<PadHostV3Props>[] = [{}, ...DECLARING.map((m) => endingProps(m))];
    for (const width of ["wide", "unknown"] as const) {
      mode = width;
      for (const over of cases) {
        const today = () => reloaded((tree) => renderToStaticMarkup(tree[0]!), over);
        store.clear();
        const without = await today();
        remember("e-2");
        const label = `${width} ${over.module?.key ?? "generic"}`;
        expect(without, `${label}: today's pad, with its list`).toMatch(/data-role="pad-v3"[\s\S]*data-role="v3-activity-row"/);
        expect(without, label).not.toContain(VOID);
        expect(await today(), label).toBe(without);
      }
    }
  });
});

describe("rules corrected while the pad is open", () => {
  it("the page is told the version and the line that now stand, for its match details", async () => {
    const cfg = hostProps().cfg;
    const refusal = { ok: false, error: { code: "FIXTURE_RULES_CHANGED", message: "raw", details: { rules_version: 4 } } };
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return new Response(JSON.stringify(refusal), { status: 409 });
      const url = String(input);
      const data = url.endsWith("/rules")
        ? { cfg, rules_version: 4, format_line: "First to 5" }
        : url.endsWith("/state")
          ? { status: "in_play", last_seq: 1, state: null, summary: null, outcome: null }
          : [];
      return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
    }) as typeof fetch;
    const onRulesChanged = vi.fn();
    const { pad } = mountHost({ rulesVersion: 3, onRulesChanged, transport: deviceLinkTransport("dl_secret", { fetchFn }) });
    await settle();
    expect(onRulesChanged, "nothing was corrected yet").not.toHaveBeenCalled();
    pad().onAction(PLUS_ONE.action);
    await settle();
    expect(onRulesChanged.mock.calls).toEqual([[4, "First to 5"]]);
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

  it("closed on a phone: nothing on the screen but a word on a tap still waiting, and the pad has its entry when it opens again", async () => {
    const { island, props, pad, html } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) });
    await settle();
    const closed = { ...props, phone: { open: false, onBack: () => {} } };
    island.rerender(closed);
    expect(island.tree(), "nothing waits").toHaveLength(0);
    island.rerender(props);
    pad().onAction(PLUS_ONE.action);
    await settle();
    const line = section(html(), "phone-last");
    const status = pad().sync.label;
    island.rerender(closed);
    expect(island.tree().map((el) => [propsOf(el)["data-role"], textOf(el)])).toEqual([["phone-unsent", status]]);
    expect(status, "the pad's own words").toBe("1 waiting to send");
    island.rerender(props);
    expect(section(html(), "phone-last")).toBe(line);
  });

  it("closed on a phone just after a double press, the word is on the entry that waits, and there is none when nothing does", async () => {
    twoTapsAreOne();
    const twice = en("scorepad.rejection.doublePress");
    for (const [over, says] of [[{ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) }, ["1 waiting to send"]], [{}, []]] as const) {
      const { island, props, pad } = mountHost(over);
      await settle();
      pad().onAction(PLUS_ONE.action);
      pad().onAction(PLUS_ONE.action);
      await settle();
      expect(pad().refusal!.text, "rig: a double press").toBe(twice);
      island.rerender({ ...props, phone: { open: false, onBack: () => {} } });
      expect(island.tree().map(textOf)).toEqual(says);
    }
  });

  it("closed on a phone, a refused tap says why, in the pad's words", async () => {
    const { island, props, pad } = mountHost({}, true);
    await settle();
    pad().onAction(PLUS_ONE.action);
    await settle();
    const { text } = pad().refusal!;
    island.rerender({ ...props, phone: { open: false, onBack: () => {} } });
    expect(island.tree().map(textOf)).toEqual([text]);
  });

  it("closed on a phone, a page with a screen of its own for that place is given the same word, and draws it", async () => {
    const { island, props, pad } = mountHost({ skin: fakeSkin({ dock: () => ({ title: "Who scored?", chips: [CHIP] }) }) });
    await settle();
    const closed = vi.fn((unsent: string | null) => createElement("i", null, unsent));
    const away = { ...props, phone: { ...PHONE, open: false, closed } };
    island.rerender(away);
    expect(closed).toHaveBeenLastCalledWith(null);
    island.rerender(props);
    pad().onAction(PLUS_ONE.action);
    await settle();
    const status = pad().sync.label;
    island.rerender(away);
    expect(island.tree().map((el) => [el.type, textOf(el)])).toEqual([["i", status]]);
    expect(status, "premise: the tap waits").toBe("1 waiting to send");
  });

  it("Back is in the bar, by name, at 44 by 44, also with a question open", () => {
    const onBack = vi.fn();
    const base = mountHost({ phone: { open: true, onBack } }).pad();
    for (const pad of [mountPad(base), mountPad({ ...base, choice: { title: "Which card?", body: <p>Question body</p> } })]) {
      const shell = propsOf(pad.island.tree().find((el) => el.type === PhoneShell)!) as unknown as Parameters<typeof PhoneShell>[0];
      const back = /<button[^>]*data-role="phone-back"[^>]*>/.exec(pad.html())![0];
      expect(back).toContain(`aria-label="${en("pad.sheet.back" as MessageKey)}"`);
      expect(back).toMatch(/\bh-11 w-11\b/);
      expect(back).not.toMatch(/ disabled/);
      shell.onBack!();
    }
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});
