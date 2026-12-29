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
import { PhoneNotice } from "../phone-notice";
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
  vi.useFakeTimers({ toFake: ["Date", "performance"], now: NOON });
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

  it("whatever cuts a long name off leaves room for the tail of a g, and takes that room back from the line under it", () => {
    const names = buttons(draw()).flatMap(({ inside }) => [...inside.split('data-role="phone-serving"')[0]!.split('data-role="phone-points"')[0]!.matchAll(/class="([^"]*)"/g)].map((m) => m[1]!.split(" ")));
    const cut = names.filter((c) => c.some((name) => name === "overflow-hidden" || name === "truncate" || name.startsWith("line-clamp-")));
    // Each side's box, the one name of the first and the two of the second.
    expect(cut).toHaveLength(5);
    for (const c of cut) expect(c).toEqual(expect.arrayContaining(["pb-[3px]", "-mb-[3px]"]));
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

/** `BOARD` as it was drawn when a half had only its names, its server, its points, the finished games and a card. The names have room for the tail of a "g"
 *  since. */
const BEFORE = [
  '<div class="flex min-w-0 flex-1 flex-col gap-2 px-3 [@media(max-height:600px)]:gap-1.5">',
  '<p class="flex min-w-0 shrink-0 justify-between gap-3 text-[13.5px] leading-[18px] text-phone-ink-2"><span class="shrink-0">Game 2 of 3</span>',
  '<span class="min-w-0 truncate">Interval at 11</span></p>',
  '<button type="button" data-half="home" class="relative isolate flex min-w-0 flex-1 basis-0 flex-col rounded-xl border-l-[6px] bg-phone-surface px-3.5 py-3 text-left font-phone transition-colors active:enabled:bg-phone-raised [@media(max-height:600px)]:px-3 [@media(max-height:600px)]:py-2 [@media(max-height:500px)]:py-1 border-phone-led">',
  '<span class="flex min-h-6 w-full min-w-0 shrink-0 items-start justify-between gap-2">',
  '<span data-role="phone-half-names" class="flex max-h-[45px] min-w-0 flex-1 flex-wrap overflow-hidden text-[19px] font-semibold leading-[21px] -mb-[3px] pb-[3px]">',
  '<span class="line-clamp-2 min-w-0 break-words -mb-[3px] pb-[3px]">Asha Sharma</span></span>',
  '<span data-role="phone-serving" class="shrink-0 bg-phone-led px-2 py-[3px] text-[15px] font-bold leading-[17px] text-phone-ground">Serving, left</span></span>',
  '<span class="flex min-h-8 w-full flex-1 items-center justify-center [container-type:size] [@media(max-height:500px)]:min-h-6">',
  '<span data-role="phone-points" class="text-[length:min(180px,90cqh)] font-bold leading-none text-phone-led" style="font-variant-numeric:tabular-nums">19</span></span>',
  '<span class="flex h-[26px] w-full shrink-0 items-center gap-1.5"><span class="sr-only">Games</span>',
  '<span data-role="phone-period" class="h-[26px] min-w-8 border-[1.5px] px-1 text-center text-[17px] font-semibold leading-[23px] border-phone-led text-phone-led" style="font-variant-numeric:tabular-nums">21',
  '</span><span class="ml-auto font-sans text-[13px] text-phone-ink-2"><span aria-hidden="true">Tap</span><span class="sr-only">Tap to award the rally</span></span></span>',
  '</button>',
  '<button type="button" data-half="away" class="relative isolate flex min-w-0 flex-1 basis-0 flex-col rounded-xl border-l-[6px] bg-phone-surface px-3.5 py-3 text-left font-phone transition-colors active:enabled:bg-phone-raised [@media(max-height:600px)]:px-3 [@media(max-height:600px)]:py-2 [@media(max-height:500px)]:py-1 border-phone-line">',
  '<span class="flex min-h-6 w-full min-w-0 shrink-0 items-start justify-between gap-2">',
  '<span data-role="phone-half-names" class="flex max-h-[45px] min-w-0 flex-1 flex-wrap overflow-hidden text-[19px] font-semibold leading-[21px] -mb-[3px] pb-[3px]">',
  '<span class="flex min-w-0 max-w-full"><span class="min-w-0 truncate -mb-[3px] pb-[3px]">Venkataraghavan Subramaniam Ramakrishnan</span><span class="shrink-0 whitespace-pre"> / </span>',
  '</span><span class="flex min-w-0 max-w-full"><span class="min-w-0 truncate -mb-[3px] pb-[3px]">Mei Wong</span></span></span>',
  '<span data-role="phone-card" class="pad-tone-caution mt-[3px] h-[17px] w-3 shrink-0 rounded-sm border border-phone-line bg-[var(--pad-tone)]">',
  '<span class="sr-only">Warning</span></span></span>',
  '<span class="flex min-h-8 w-full flex-1 items-center justify-center [container-type:size] [@media(max-height:500px)]:min-h-6">',
  '<span data-role="phone-points" class="text-[length:min(180px,90cqh)] font-bold leading-none text-phone-led" style="font-variant-numeric:tabular-nums">17</span></span>',
  '<span class="flex h-[26px] w-full shrink-0 items-center gap-1.5"><span class="sr-only">Games</span>',
  '<span data-role="phone-period" class="h-[26px] min-w-8 border-[1.5px] px-1 text-center text-[17px] font-semibold leading-[23px] border-phone-line text-phone-ink-2" style="font-variant-numeric:tabular-nums">18',
  '</span><span class="ml-auto font-sans text-[13px] text-phone-ink-2"><span aria-hidden="true">Tap</span><span class="sr-only">Tap to award the rally</span></span></span>',
  '</button></div>',
].join("");

// Tennis's words on the board, but any sport can have these parts: who of the pair serves, the games of this set, a break point, the state of the game.
const PAIR_HOME: PhoneHalf = { ...HALF, names: ["Asha Sharma", "Mei Wong"], big: "40", won: 71, periods: [{ value: "6", won: false }, { value: "3", won: false }], periodsWord: "Sets", count: { label: "Games", value: "4" }, server: null, call: "Break point" };
const PAIR_AWAY: PhoneHalf = { ...PAIR_HOME, side: "away", names: ["Lin Chen", "Rosa Fernandez"], big: "30", serving: "Serving, right", lit: true, periods: [{ value: "4", won: false }, { value: "6", won: false }], server: "Rosa Fernandez serves", call: null };
const SETS: Partial<PhoneHalvesBoard> = { tally: "1:1", periodsLabel: "Sets", left: "Set 3 of 3", middle: "Deuce", right: "Ends changed", halves: [PAIR_HOME, PAIR_AWAY] };
/** What is in the element of this role, once for each there is. */
const inRole = (html: string, role: string) => [...html.matchAll(new RegExp(`<span data-role="${role}"[^>]*>(.*?)</span>`, "g"))].map((m) => m[1]!);
/** The words nobody sees. */
const hiddenWords = (html: string) => [...html.matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1]!);

describe("what a sport with more to say adds to the halves", () => {
  it("who serves under the names, the word before the finished sets, the games after them, the point call at the bottom, and a middle place over them all", () => {
    const html = draw(SETS);
    const [home, away] = buttons(html);
    expect(words(html).slice(0, 3)).toEqual(["Set 3 of 3", "Deuce", "Ends changed"]);
    expect(words(home!.inside)).toEqual(["Asha Sharma", "/", "Mei Wong", "40", "Sets", "6", "3", "Games", "4", "Tap", "Tap to award the rally", "Break point"]);
    expect(words(away!.inside)).toEqual(["Lin Chen", "/", "Rosa Fernandez", "Serving, right", "Rosa Fernandez serves", "30", "Sets", "4", "6", "Games", "4", "Tap", "Tap to award the rally"]);
    expect(buttons(html), "each half is still one button").toHaveLength(2);
    expect(hiddenWords(html), "the words can be seen").toEqual(["Tap to award the rally", "Tap to award the rally"]);
    expect(html.match(/font-size:clamp\(15px, [\d.]+cqw, 19px\)/g), "each name gets smaller before it is cut").toHaveLength(4);
  });

  it("a middle place and a point call with nothing to say keep their room; without them there is none", () => {
    const quiet = draw({ ...SETS, middle: null, halves: [{ ...PAIR_HOME, call: null }, PAIR_AWAY] });
    expect(inRole(quiet, "phone-middle")).toEqual([""]);
    expect(inRole(quiet, "phone-call")).toEqual(["", ""]);
    expect(words(quiet).slice(0, 2)).toEqual(["Set 3 of 3", "Ends changed"]);
    const place = (html: string, role: string) => html.match(new RegExp(`<span data-role="${role}"[^>]*>`))![0];
    for (const role of ["phone-middle", "phone-call"]) expect(place(quiet, role), `${role}: the same place, full or empty`).toBe(place(draw(SETS), role));
    expect(draw()).not.toMatch(/phone-(middle|call|server|count|final)/);
  });

  it("on a short screen the points beside the rows are no wider than their column, or they lie over the games; only a half with a line for a call has them there", () => {
    const points = (html: string) => [...html.matchAll(/data-role="phone-points" class="([^"]*)"/g)].map((m) => m[1]!.split(" ").filter((name) => name.includes("cqw")));
    const capped = ["[@media(max-height:500px)]:text-[length:min(180px,90cqh,80cqw)]"];
    expect(points(draw(SETS)), "with a call and with none to say").toEqual([capped, capped]);
    expect(points(draw())).toEqual([[], []]);
  });

  it("from four finished sets on, the words Sets and Games are only read out", () => {
    const sets = (count: number) => Array.from({ length: count }, () => ({ value: "6", won: false }));
    const drawn = (count: number) => draw({ ...SETS, halves: [{ ...PAIR_HOME, hint: null, periods: sets(count) }, { ...PAIR_AWAY, hint: null }] });
    expect(hiddenWords(drawn(3))).toEqual([]);
    expect(hiddenWords(drawn(4))).toEqual(["Sets", "Games"]);
    expect(words(buttons(drawn(4))[0]!.inside), "and the figures stay").toEqual(["Asha Sharma", "/", "Mei Wong", "40", "Sets", "6", "6", "6", "6", "Games", "4", "Break point"]);
  });

  it("the final score takes the place of the figures: a box for each set, the loser's tie-break points in brackets, and the sets won last", () => {
    const over = { ...PAIR_HOME, tap: null, hint: null, server: null, call: null };
    const html = draw({
      ...SETS,
      left: "Final",
      halves: [
        { ...over, serving: "Won", lit: true, final: { boxes: [{ label: "Set 1", value: "6", won: true }, { label: "Set 2", value: "7", won: true }], total: { label: "Sets", value: "2", won: true } } },
        { ...over, side: "away", names: ["Lin Chen"], final: { boxes: [{ label: "Set 1", value: "4", won: false }, { label: "Set 2", value: "6", note: "5", won: false }], total: { label: "Sets", value: "0", won: false } } },
      ],
    });
    const [home, away] = buttons(html);
    expect(words(home!.inside)).toEqual(["Asha Sharma", "/", "Mei Wong", "Won", "Set 1", "6", "Set 2", "7", "Sets", "2"]);
    expect(words(away!.inside)).toEqual(["Lin Chen", "Set 1", "4", "Set 2", "6", "(5)", "Sets", "0"]);
    expect(html).not.toMatch(/phone-(points|period|count|call)"/);
    const looks = (inside: string) => [...inside.matchAll(/data-role="phone-final-box" class="([^"]*)"/g)].map(([, names]) => (/\bbg-phone-led\b/.test(names!) ? "total" : /\btext-phone-led\b/.test(names!) ? "won" : "plain"));
    expect(looks(home!.inside), "its sets in the bright colour, the winner's total a bright box").toEqual(["won", "won", "total"]);
    expect(looks(away!.inside)).toEqual(["plain", "plain", "plain"]);
    expect([home, away].map((half) => / disabled=""/.test(half!.attributes))).toEqual([true, true]);
  });

  it("the hint in the corner: one with a name in it is cut where the half ends, one beside a point call gives way on a short screen, and any other is as it was", () => {
    const hint = (html: string) => [...html.matchAll(/<span class="ml-auto ([^"]*)"><span aria-hidden="true"(?: class="([^"]*)")?>/g)].map((m) => ({ gives: m[1]!.split(" ").includes("min-w-0"), words: m[2] ?? null }));
    const winner = (half: PhoneHalf): PhoneHalf => ({ ...half, tap: null, opens: "win", hint: { text: `${LONG} won`, says: `${LONG} won` } });
    const [cut, short, plain] = [{ gives: true, words: "block truncate" }, { gives: false, words: "[@media(max-height:500px)]:hidden" }, { gives: false, words: null }];
    expect(hint(draw({ halves: [winner(BOARD.halves[0]), winner(BOARD.halves[1])] }))).toEqual([cut, cut]);
    expect(hint(draw(SETS)), "with a call and with none to say").toEqual([short, short]);
    expect(hint(draw())).toEqual([plain, plain]);
  });

  it("a half without them is drawn as it was before there were any", () => {
    expect(draw()).toBe(BEFORE);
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
  // Milliseconds since the tap before. Under 250 the desktop pad drops a second tap on the same side. The server it names by itself in
  // singles makes no difference: the scorer pressed the same thing twice.
  const QUICK: readonly (readonly [Which, after: number])[] = [["home", 0], ["away", 80], ["home", 80], ["home", 80], ["home", 80], ["home", 400]];
  const COUNTED = ["home", "away", "home", "home"]; // the fourth and the fifth repeat the third

  it.each([["singles", SINGLES], ["doubles", DOUBLES]] as const)("%s: every deliberate tap counts, and one is dropped only where the desktop pad drops it too", async (_, sides) => {
    const wonBy = ({ sent }: ReturnType<typeof mount>) => sent.filter(({ type }) => type === "badminton.rally").map(({ payload }) => (payload.wonBy === HOME ? "home" : "away"));
    const desktop = mount(sides, "wide");
    await settle();
    for (const [which, after] of QUICK) {
      vi.advanceTimersByTime(after);
      desktopTap(desktop, which);
      await settle();
    }
    const phone = mountPhone(sides);
    await settle();
    for (const [which, after] of QUICK) {
      vi.advanceTimersByTime(after);
      phone.tap(which);
      await settle();
    }
    expect(phone.points(), "each counted on the board at once, sent or still held").toEqual([COUNTED.filter((which) => which === "home").length, 1]);
    // In doubles the last tap waits on this device for the player's name.
    const still = sides === DOUBLES ? 1 : 0;
    expect(wonBy(phone)).toEqual(COUNTED.slice(0, COUNTED.length - still));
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

describe("a notice", () => {
  /** Everything drawn but the notice, the words of the last tap (it may stand in their place) and the colour of that line. */
  const still = (html: string): string => {
    const cut = html
      .replace(/<div data-role="phone-notice"[\s\S]*?<\/div>/, "")
      .replace(/<p data-role="v3-rejection"[\s\S]*?<\/p>/, "")
      .replace(/<button[^>]*data-testid="pad-rejection-dismiss"[\s\S]*?<\/button>/, "")
      .replace(/<p aria-live="polite"[\s\S]*?<\/p>/, "");
    return cut.replace(/(<div data-role="phone-last" class="[^"]*?) (?:bg-phone-warn|text-phone-ink-2)\b/, "$1");
  };
  const classes = (html: string, role: string) => html.match(new RegExp(`data-role="${role}"[^>]*class="([^"]*)"`))![1]!.split(" ");
  const GAME = ["badminton.game.summary", { home: 21, away: 18 }] as const;

  it("the border between the halves and every key stay where they are, with none, a short one and a long one, in the match and after it", async () => {
    const checked: string[] = [];
    for (const [match, played] of [["live", [GAME, ["badminton.rally", { wonBy: HOME }]]], ["over", [GAME, GAME]], ["over, with a More key", [GAME, GAME]]] as const) {
      const over = match !== "live";
      const pad = mountPhone(SINGLES, played);
      await settle();
      const more = match.endsWith("More key") ? { moreActions: [{ type: "core.note", labelKey: { key: "scorepad.skin.more", label: "More" }, fields: [], attribution: "none" }] as unknown as PhonePadProps["moreActions"] } : {};
      const drawn = (text: string | null) => renderToStaticMarkup(<PhonePad {...pad.props()} {...more} refusal={text === null ? null : { text, onDismiss: () => {} }} />);
      const none = drawn(null);
      expect(none.includes('data-key="more"'), "rig: which of them has the key").toBe("moreActions" in more);
      const halves = buttons(none).filter(({ attributes }) => attributes.includes("data-half"));
      expect(halves.map(({ attributes }) => /\sdisabled=/.test(attributes)), "rig: only a match that is over has halves that take no tap").toEqual([over, over]);
      for (const key of ["doublePress", "undoMissing", "queueStalled", "alreadyDecidedDevice"]) {
        const text = en(key === "doublePress" ? "scorepad.rejection.doublePress" : `scorepad.refusal.${key}`);
        const html = drawn(text);
        expect(still(html), `${match}: ${key}`).toBe(still(none));
        expect(html, "all of it is said").toContain(`>${renderToStaticMarkup(<>{text}</>)}</p>`);
        expect(classes(html, "v3-rejection").filter((name) => /clamp|truncate|overflow/.test(name)), "and nothing cuts it").toEqual([]);
        // A long one lies under the halves, over the line and the keys. After the match it lies over the halves, which take no tap then.
        const place = html.includes('data-role="phone-notice"') ? classes(html, "phone-notice").filter((name) => /^(absolute|top-0|bottom-full)$/.test(name)) : ["in the line"];
        expect(place).toEqual(over ? ["absolute", "bottom-full"] : key === "doublePress" ? ["in the line"] : ["absolute", "top-0"]);
        checked.push(`${match} ${key}`);
      }
      // The line is as high as its Undo key and no words can make it higher: the halves share what it leaves.
      expect(classes(none, "phone-last")).toEqual(expect.arrayContaining(["h-12", "[@media(max-height:500px)]:h-11"]));
      expect(none, "44 px on the shortest screens: two lines of words, no third").toMatch(/<p aria-live="polite" class="line-clamp-2 /);
    }
    expect(checked).toHaveLength(12);

    // A real one: the same half twice in one moment. The cross takes it away and gives nobody a point.
    const pad = mountPhone();
    await settle();
    pad.tap("home");
    await settle();
    pad.tap("home");
    await settle();
    const said = pad.find(PhoneNotice)!;
    expect(propsOf(said).text).toBe(en("scorepad.rejection.doublePress"));
    const cross = by(renderIsland(PhoneNotice, propsOf(said) as Parameters<typeof PhoneNotice>[0]).tree(), "data-testid", "pad-rejection-dismiss")!;
    expect(String(propsOf(cross).className).split(" ")).toContain("size-11");
    press(cross);
    await settle();
    expect([pad.find(PhoneNotice), pad.points()]).toEqual([undefined, [1, 0]]);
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
    vi.advanceTimersByTime(1000);
    pad.tap("home");
    await settle();
    expect(pad.points()).toEqual([2, 0]);
    expect(keys(), "no greyed key and no hole").toEqual({ ids: CARDS, columns: "repeat(2, minmax(0, 1fr))" });
    const line = pad.tree().find((e) => propsOf(e)["data-role"] === "phone-last")!;
    expect(textOf(line)).toContain(en("pad.badminton.ribbon.rally"));
    expect(renderToStaticMarkup(line)).toContain('data-key="undo"');
    for (const left of [[1, 0], [0, 0]]) {
      vi.advanceTimersByTime(1000);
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
    vi.advanceTimersByTime(1000);
    press(undoKey());
    await settle();
    expect([pad.points(), result(), off()]).toEqual([[20, 0], false, [false, false]]);
    expect(pad.board().board.tally).toBe("1:0");
    vi.advanceTimersByTime(1000);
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
      vi.advanceTimersByTime(1000);
      pad.tap(which);
      await settle();
    }
    pad.tree();
    expect(pad.sent).toHaveLength(4);
    expect(posthog.heard.map(({ event }) => event)).toEqual(["scoring_pad_opened", "scoring_pad_first_entry"]);
    for (const { properties } of posthog.heard) expect(properties).toMatchObject({ sport_key: "badminton", layout: "phone", surface: "courtside" });
  });
});
