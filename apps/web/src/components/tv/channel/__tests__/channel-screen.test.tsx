// The channel screen's shell (hall TV slideshow, Task 6): what it mounts, in what words, what its keys do, how a change of scene is
// drawn, and the join between each feed (a page re-rendered, or the `/tv/{code}` read) and the one shell. Draws no sport rules of its
// own: the scenes are `scenes.test.tsx`'s and the timing is `use-rotation.test.tsx`'s; what is proven here is the JOIN, through the
// real producers (the rotation, the live clock, the feeds), so a seam declared and never wired reds here.
// The kiosk chrome's own tap, wake lock and note are `kiosk-controls`' suite; the old board's kiosk, keys-after-refresh and clock
// cases (`v2/__tests__/slideshow-{kiosk,keys-after-refresh,clock}.test.tsx`) are ported below. The channel is verified at 1920x1080
// and nothing here measures a size (owner, 2026-12-12).
// Sports: badminton (a count of minutes) and football (a sport clock with facts) for the live slot; the shell itself is sport-free.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@/components/ui/use-prefers-reduced-motion", () => ({ usePrefersReducedMotion: () => motion.reduced }));

const rt = vi.hoisted(() => {
  const log: string[] = [];
  const client = {
    realtime: { setAuth: async (token: string) => void log.push(`setAuth ${token}`) },
    channel: (name: string) => {
      log.push(`channel ${name}`);
      const ch = { on: () => ch, subscribe: (cb: (s: string) => void) => (cb("SUBSCRIBED"), ch), unsubscribe: async () => "ok" };
      return ch;
    },
  };
  return { log, client };
});
vi.mock("@/lib/supabase-browser", () => ({ realtimeClient: () => rt.client }));

import { footballFull } from "@/components/overlay/designs/clock-goal/__tests__/_break-frames";
import { liveOf as ledgerLiveOf } from "@/components/overlay/designs/clock-goal/__tests__/_group1-frames";
import { KioskControls, REVEAL_MS } from "@/components/kiosk/kiosk-controls";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { _resetDivisionRealtimeAuth, _setDivisionAuthRandom } from "@/lib/division-realtime-auth";
import { LOCALES } from "@/lib/i18n-constants";
import { tvClockFactsOf } from "@/server/tv/match-clock";
import { channelWords } from "@/server/slideshow-labels";
import { IDLE_POLL_MS } from "../../core/use-tv-live";
import { designFor } from "../../designs";
import { SCORING_URL, countOf, frameOf, keyLabels } from "../../designs/__tests__/_frame";
import { clockText, MIN_READ_GAP_MS, SAFETY_READ_MS, PAGE_IDLE_MS, PAGE_LIVE_MS, PUBLIC_REFRESH_MS, type ChannelFeed } from "../channel-clock";
import { ChannelScreen, ChannelShell, LiveSlot, PageFedChannel, TurnScene, TvFedChannel, UnavailableChannel, type ChannelScreenProps, type PageFedProps, type TvFedProps } from "../channel-screen";
import { BracketScene } from "../bracket-scene";
import { ChampionScene } from "../champion-scene";
import { ChannelFrame } from "../frame";
import { HoldingScene } from "../holding-scene";
import { playlistOf } from "../playlist";
import { ResultsScene } from "../results-scene";
import { TableScene } from "../table-scene";
import { UpNextScene } from "../up-next-scene";
import { NET_MS } from "../use-rotation";
import type { LiveClock } from "../use-live-clock";
import type { ChannelData, ChannelLive } from "../types";
import { bracket, channel, deck, list, onCourt, table } from "./_data";

const WORDS = channelWords("en");
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const TABLE = "a:table:s1:-:1";
const UPNEXT = "a:upnext";
const RESULTS = "a:results";
const LIVE = "live:f1";

const three = (name = "Spring Open") => channel([deck("a", [table("s1"), list("upnext"), list("results")])], [], { competitionName: name });
const withMatch = (data: ChannelData): ChannelData => ({ ...data, live: [onCourt("f1", "a")] });

// ── the keyboard the shell listens on ─────────────────────────────────────────────────────────────────────────────────────
const keydown = new Set<(e: { key: string }) => void>();
const quiet = () => () => {};
const vis = { hidden: false, listeners: new Set<() => void>() };
const SEAMS = {
  activity: quiet,
  rotation: {
    visibility: {
      hidden: () => vis.hidden,
      subscribe: (cb: () => void) => (vis.listeners.add(cb), () => void vis.listeners.delete(cb)),
    },
  },
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-08T10:00:00.000Z") });
  router.push.mockClear();
  router.refresh.mockClear();
  motion.reduced = false;
  keydown.clear();
  vis.hidden = false;
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: (e: { key: string }) => void) => void (type === "keydown" && keydown.add(fn)),
    removeEventListener: (type: string, fn: (e: { key: string }) => void) => void (type === "keydown" && keydown.delete(fn)),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type ShellProps = Parameters<typeof ChannelShell>[0];
const shellProps = (data: ChannelData, over: Partial<ShellProps> = {}): ShellProps => ({
  data,
  health: "live",
  words: WORDS,
  tvLabels: keyLabels,
  clockLocale: "en-GB",
  chrome: WORDS.kiosk,
  backHref: "/back",
  matchTime: true,
  seams: SEAMS,
  ...over,
});
function shell(data: ChannelData, over: Partial<ShellProps> = {}) {
  const island = renderIsland<ShellProps>(ChannelShell, shellProps(data, over), undefined, { hydrate: true });
  const layers = () => island.tree().filter((e) => propsOf(e)["data-testid"] === "tvc-turn");
  const byId = (id: string) => island.tree().filter((e) => propsOf(e)["data-testid"] === id);
  return {
    ...island,
    layers,
    byId,
    turn: () => {
      expect(layers(), "exactly one current layer").toHaveLength(1);
      return propsOf(layers()[0]!)["data-turn"] as string;
    },
    refresh: (next: ChannelData, over2: Partial<ShellProps> = {}) => island.rerender(shellProps(next, over2)),
    frame: () => propsOf(island.tree().find((e) => e.type === ChannelFrame)!),
  };
}
function press(key: string) {
  expect(keydown.size, "premise: the screen listens once").toBe(1);
  // A snapshot: a press re-renders, and a listener re-subscribed mid-iteration would be pressed again.
  for (const fn of [...keydown]) fn({ key });
}

describe("the kiosk chrome and the root", () => {
  it.each([
    { why: "with scenes", data: three() },
    { why: "with nothing to show yet", data: channel([]) },
  ])("mounts the hall TV's chrome once, in the screen's words - $why", ({ data }) => {
    const screen = shell(data, { chrome: channelWords("nl").kiosk });
    const found = screen.tree().filter((e) => e.type === KioskControls);
    expect(found).toHaveLength(1);
    expect(propsOf(found[0]!).chrome).toEqual(channelWords("nl").kiosk);
    screen.unmount();
  });

  it("follows the idle clock: up at load, away after it, and the pointer rule with it", () => {
    let idle: (() => void) | null = null;
    const screen = shell(three(), {
      seams: {
        ...SEAMS,
        activity: (cb) => {
          idle = cb;
          return () => {};
        },
      },
    });
    const root = () => propsOf(screen.byId("tvc-screen")[0]!);
    const controls = () => propsOf(screen.tree().find((e) => e.type === KioskControls)!);
    expect([controls().revealed, root()["data-revealed"]]).toEqual([true, "true"]);
    vi.advanceTimersByTime(REVEAL_MS);
    expect([controls().revealed, root()["data-revealed"]]).toEqual([false, "false"]);
    expect(idle, "premise: the activity source was subscribed").not.toBeNull();
    screen.unmount();
  });

  it("puts the TV face on its root, in the screen's language, so every address gets Archivo", () => {
    const screen = shell(channel([deck("a", [table("s1")])], [], { locale: "fr" }));
    const root = propsOf(screen.byId("tvc-screen")[0]!);
    expect(String(root.className).split(" ")).toEqual(expect.arrayContaining(["font-tv-sentinel", "tv-screen"]));
    expect(root.lang).toBe("fr");
    screen.unmount();
  });

  it("has ONE main landmark: the root is a plain div around the frame's own main (axe fails a nested one)", () => {
    const screen = shell(three());
    const root = screen.byId("tvc-screen");
    expect(root, "premise: the root was found").toHaveLength(1);
    expect(root[0]!.type).toBe("div");
    screen.unmount();
    const markup = renderToStaticMarkup(<ChannelShell {...shellProps(three())} />);
    expect(markup.match(/<main[\s>]/g) ?? [], "main landmarks in the whole screen").toHaveLength(1);
    expect(markup).toMatch(/^<div [^>]*data-testid="tvc-screen"/);
  });

  it("a way back for a pointer, only where there is a place to go back to", () => {
    const withBack = shell(three());
    // It is the frame's own header item (`back`), not a sibling of the screen's frame.
    expect(withBack.byId("tvc-back"), "not a loose child of the screen").toHaveLength(0);
    const link = (withBack.frame() as { back?: ReactElement }).back;
    expect(link, "premise: the frame was handed a way back").toBeDefined();
    expect(propsOf(link!)).toMatchObject({ href: "/back", "aria-label": WORDS.exit, "data-testid": "tvc-back" });
    withBack.unmount();
    const none = shell(three(), { backHref: null });
    expect((none.frame() as { back?: unknown }).back, "no place to go back to, no way back").toBeUndefined();
    none.unmount();
  });
});

// The way back is up for a few seconds after any input, over a screen a hall reads from a distance. It once lay over the crest and the
// competition's name (capture review, 2026-12-13). It is now a flow item of the header, between the names and the rail, so it has a
// room of its own. Pinned two ways: the markup puts it in that place, and the stylesheet gives it no way to leave it (no position of
// its own, no offsets). A browser's own measure of the boxes (none overlaps) is `e2e/kiosk-board.spec.ts`.
describe("the way back has a place of its own in the frame's header", () => {
  const css = readFileSync(new URL("../channel.css", import.meta.url), "utf8");
  /** The declarations of the rule whose selector is exactly `selector`. */
  const ruleOf = (selector: string): string => {
    const start = css.split("\n").findIndex((line) => line === `${selector} {`);
    expect(start, `channel.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
    const rest = css.split("\n").slice(start + 1);
    return rest.slice(0, rest.indexOf("}")).join("\n");
  };

  it("in the markup: inside the header, after the names and before the rail", () => {
    const markup = renderToStaticMarkup(<ChannelShell {...shellProps(three())} />);
    const header = markup.slice(markup.indexOf('<header class="tvc-bar">'), markup.indexOf("</header>"));
    expect(header.length, "premise: the header was found").toBeGreaterThan(0);
    const at = (needle: string) => header.indexOf(needle);
    expect(at('class="tvc-bug"'), "the names").toBeGreaterThanOrEqual(0);
    expect(at('data-testid="tvc-back"'), "the way back is in the header").toBeGreaterThan(at('class="tvc-bug"'));
    expect(at('class="tvc-rail"'), "and the rail follows it").toBeGreaterThan(at('data-testid="tvc-back"'));
    expect(markup.match(/data-testid="tvc-back"/g) ?? [], "one way back in the whole screen").toHaveLength(1);
    const without = renderToStaticMarkup(<ChannelShell {...shellProps(three(), { backHref: null })} />);
    expect(without, "the pair: no place to go back to, no way back").not.toContain('data-testid="tvc-back"');
  });

  it("in the stylesheet: a flex item of the header's row with no position and no offsets, so it cannot lie over anything", () => {
    const back = ruleOf(".tvc .tvc-back");
    const bar = ruleOf(".tvc .tvc-bar");
    expect(bar, "the header is a row it is an item of").toMatch(/display:\s*flex;/);
    expect(back).toMatch(/flex:\s*none;/);
    // A declared property, not a word: `position`, and every offset that would move it out of its place.
    const properties = [...back.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]!);
    expect(properties.length, "anti-vacuity: the rule's properties were read").toBeGreaterThan(8);
    for (const forbidden of ["position", "top", "left", "right", "bottom", "inset", "translate", "transform"]) {
      expect(properties, `the way back declares no ${forbidden}`).not.toContain(forbidden);
    }
    // Not hidden away with `display: none` either: it keeps its room, so the header does not move as it comes and goes.
    const hidden = ruleOf('.tv-screen[data-revealed="false"] .tvc .tvc-back:not(:focus-visible)');
    expect(hidden, "hidden by opacity").toMatch(/opacity:\s*0;/);
    expect(hidden, "never taken out of the flow").not.toMatch(/display:|visibility:|position:/);
  });
});

// The keep-awake note ("this browser cannot keep the screen awake...") is up for a few seconds after any input, on a browser with no wake
// lock. In the chrome's own bottom row it lay over the sponsors' strip (capture review, 2026-12-13): the strip fills the frame's foot, so
// there is no free line there. The header is no home either (measured in Chrome at 1920, Spanish: with the way back and the rail there
// are 207px of room for a sentence). It is the FRAME's: drawn by the frame from what the chrome REPORTS (`reportAwake`), laid on the
// frame's own bottom edge, one line above the sponsors' strip, whose height it reads from the strip's own token. Pinned three ways: what
// the shell hands the frame (through the real chrome's own report), where the markup puts it, and a stylesheet that ties its place to
// the frame and the strip, never the viewport. A browser's own measure of the boxes is `e2e/kiosk-board.spec.ts`.
describe("the keep-awake note is the frame's, on its bottom edge above the strip", () => {
  const css = readFileSync(new URL("../channel.css", import.meta.url), "utf8");
  const ruleOf = (selector: string): string => {
    const start = css.split("\n").findIndex((line) => line === `${selector} {`);
    expect(start, `channel.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
    const rest = css.split("\n").slice(start + 1);
    return rest.slice(0, rest.indexOf("}")).join("\n");
  };
  const noteOf = (screen: ReturnType<typeof shell>) => (screen.frame() as { note?: ReactElement }).note;
  const reporter = (screen: ReturnType<typeof shell>) => {
    const report = propsOf(screen.tree().find((e) => e.type === KioskControls)!)["reportAwake"];
    expect(report, "premise: the shell asked the chrome to report").toBeTypeOf("function");
    return report as (state: "on" | "unsupported" | null) => void;
  };

  it("EMPTY FIRST: before the wake lock has said anything the frame has no note, and the chrome is asked to leave it to the screen", () => {
    const screen = shell(three());
    expect(noteOf(screen), "nothing said yet: no note, and no room for one").toBeUndefined();
    reporter(screen);
    screen.unmount();
  });

  it("a browser that cannot hold the screen hands the frame the note, in the chrome's words, in every language; held, silent or held again takes it away", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const words = channelWords(locale).kiosk;
      const screen = shell(three(), { chrome: words });
      const report = reporter(screen);
      report("unsupported");
      const note = noteOf(screen);
      expect(note, `${locale}: the frame was handed a note`).toBeDefined();
      expect(propsOf(note!)).toMatchObject({ "data-testid": "tv-wake-note", role: "status", children: words.wakeLockUnsupported });
      expect(words.wakeLockUnsupported, `${locale}: there are words`).toBeTruthy();
      // The sequence: held (a tap won the lock) takes it away, a lock taken back brings it again, a tab that started hidden says nothing.
      report("on");
      expect(noteOf(screen), `${locale}: held`).toBeUndefined();
      report("unsupported");
      expect(noteOf(screen), `${locale}: taken back`).toBeDefined();
      report(null);
      expect(noteOf(screen), `${locale}: silence is not 'unsupported'`).toBeUndefined();
      screen.unmount();
      checked++;
    }
    expect(checked, "anti-vacuity: every language").toBe(LOCALES.length);
  });

  it("the REAL chrome reaches the frame: a browser with no wake lock puts the note in the header, one that holds the lock leaves it out", async () => {
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    };
    const noFullscreen = { supported: () => false, active: () => false, request: async () => {}, exit: async () => {}, subscribe: () => () => {} };
    const drive = async (wakeLock: boolean) => {
      const screen = shell(three());
      const report = reporter(screen);
      // The chrome as the shell mounted it, run for real: its own wake-lock hook is the producer, the shell's state the consumer.
      const chrome = renderIsland(
        KioskControls,
        {
          chrome: WORDS.kiosk,
          revealed: true,
          fullscreenEnv: noFullscreen,
          wakeLockEnv: () => ({
            ...(wakeLock ? { wakeLock: { request: async () => ({ release: async () => {}, addEventListener: () => {} }) } } : {}),
            visible: () => true,
            onVisible: () => () => {},
          }),
          reportAwake: report,
        },
        (n) => walk(n),
        { hydrate: true },
      );
      await settle();
      const note = noteOf(screen);
      chrome.unmount();
      screen.unmount();
      return note;
    };
    expect(await drive(false), "no wake lock: the frame has the note").toBeDefined();
    expect(await drive(true), "the lock is held: no note").toBeUndefined();
  });

  it("in the markup: a child of the frame itself, after the scene and before the strip, once, and not in the header or the chrome's row", () => {
    const sponsored = { ...three(), sponsors: [{ id: "s1", name: "Northfield Sports", url: null, logo: null, poster: null, tier: "title" as const }] };
    let checked = 0;
    for (const data of [three(), sponsored]) {
      const screen = shell(data);
      reporter(screen)("unsupported");
      const markup = renderToStaticMarkup(<ChannelFrame {...(screen.frame() as Parameters<typeof ChannelFrame>[0])} />);
      const at = (needle: string) => markup.indexOf(needle);
      const header = markup.slice(at('<header class="tvc-bar">'), at("</header>"));
      expect(header.length, "premise: the header was found").toBeGreaterThan(0);
      expect(header, "not in the header's row").not.toContain("tv-wake-note");
      expect(markup.match(/data-testid="tv-wake-note"/g) ?? [], "one note in the whole frame").toHaveLength(1);
      expect(at('data-testid="tv-wake-note"'), "after the scene, so it is painted over it").toBeGreaterThan(at("</main>"));
      if (data.sponsors.length > 0) expect(at('class="tvc-strip"'), "and the strip follows it").toBeGreaterThan(at('data-testid="tv-wake-note"'));
      else expect(markup, "no sponsors, no strip to clear").not.toContain('class="tvc-strip"');
      expect(markup, "the frame says whether it has a strip, which the stylesheet reads").toContain(`data-strip="${data.sponsors.length > 0 ? "on" : "off"}"`);
      screen.unmount();
      checked++;
    }
    expect(checked, "anti-vacuity: with a strip and without").toBe(2);
  });

  it("the other screens that mount the chrome keep its own note: the unavailable screen has no frame to put one in", () => {
    const island = renderIsland(UnavailableChannel, { labels: keyLabels, health: "live", lang: "en", chrome: WORDS.kiosk, seams: SEAMS }, undefined, { hydrate: true });
    const chrome = island.tree().find((e) => e.type === KioskControls);
    expect(chrome, "premise: the chrome is mounted").toBeDefined();
    expect(propsOf(chrome!)["reportAwake"], "it draws its own note").toBeUndefined();
    island.unmount();
  });

  it("in the stylesheet: placed in the frame's own units on its bottom edge, clear of the strip by a gap read from the strip's own height token", () => {
    const note = ruleOf(".tvc .tvc-note");
    const struck = ruleOf('.tvc[data-strip="on"] .tvc-note');
    const frame = ruleOf(".tvc");
    const strip = ruleOf(".tvc .tvc-strip");
    const page = ruleOf(".tvc .tvc-strip-page");
    const scene = ruleOf('.tvc[data-strip="on"] .tvc-scene');
    const prop = (rule: string, name: string) => new RegExp(`^\\s*${name}:\\s*(.+?);`, "m").exec(rule)?.[1];
    // Inside the frame, in its own unit: never the viewport's corner, so a letterboxed screen moves it with the frame.
    expect(prop(note, "position"), "laid on the frame (the frame is the containing block)").toBe("absolute");
    expect(ruleOf(".tvc"), "the frame is the containing block").toMatch(/position:\s*relative;/);
    for (const name of ["left", "bottom", "max-width"]) expect(prop(note, name), `${name} is in the frame's unit`).toMatch(/^[\d.]+cqw$/);
    expect(parseFloat(prop(note, "max-width")!), "never wider than the frame").toBeLessThan(100);
    const forbidden = ["fixed", "vw", "vh", "dvh"];
    for (const name of ["position", "left", "bottom", "max-width"]) for (const word of forbidden) expect(prop(note, name), `${name} is not ${word}`).not.toContain(word);
    // The strip's height is ONE token, read by the strip, its pages, the scene that stops above it, and the note.
    const token = /^\s*--tvc-strip-h:\s*([\d.]+)cqw;/m.exec(frame);
    expect(token, "the frame declares the strip's height once").not.toBeNull();
    for (const [what, rule, name] of [["the strip", strip, "height"], ["its pages", page, "height"], ["the scene", scene, "bottom"]] as const) {
      expect(prop(rule, name), `${what} reads the token`).toBe("var(--tvc-strip-h)");
    }
    const lift = /^calc\(var\(--tvc-strip-h\) \+ ([\d.]+)cqw\)$/.exec(prop(struck, "bottom") ?? "");
    expect(lift, "above a strip, the note's bottom is the token plus a gap").not.toBeNull();
    const [stripH, gap, bare] = [Number(token![1]), Number(lift![1]), parseFloat(prop(note, "bottom")!)];
    expect(gap, "a gap, so it does not touch the strip").toBeGreaterThan(0);
    expect(stripH + gap, "its bottom edge is above the strip's top edge").toBeGreaterThan(stripH);
    expect(bare, "with no strip it keeps to the foot of the frame, the chrome's own row").toBeLessThan(stripH);
    // Hidden by opacity alone: the header and the scene never move as it comes and goes, and it is never in the way of a pointer.
    expect(prop(note, "pointer-events")).toBe("none");
    const hidden = ruleOf('.tv-screen[data-revealed="false"] .tvc .tvc-note');
    expect(hidden, "hidden by opacity").toMatch(/opacity:\s*0;/);
    expect(hidden, "never taken out of the flow").not.toMatch(/display:|visibility:|position:/);
  });
});

describe("the keys (the old board's own, over the channel's turns)", () => {
  it("Escape leaves the screen, but not while it is full, where the key means leave full screen", () => {
    const doc: { fullscreenElement: object | null } = { fullscreenElement: {} };
    vi.stubGlobal("document", doc);
    shell(three());
    press("Escape");
    expect(router.push, "full screen: the screen stays").not.toHaveBeenCalled();
    doc.fullscreenElement = null;
    press("Escape");
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/back");
  });

  it("with nowhere to go back to, Escape does nothing", () => {
    shell(three(), { backHref: null });
    press("Escape");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("the arrows walk the plain cycle", () => {
    const screen = shell(three());
    expect(screen.turn()).toBe(TABLE);
    press("ArrowRight");
    expect(screen.turn()).toBe(UPNEXT);
    press("ArrowRight");
    expect(screen.turn()).toBe(RESULTS);
    press("ArrowRight");
    expect(screen.turn()).toBe(TABLE);
    press("ArrowLeft");
    expect(screen.turn()).toBe(RESULTS);
    screen.unmount();
    expect(keydown.size, "the listener went with the screen").toBe(0);
  });

  it("after a refresh puts a match in play, the arrows follow the turns the screen has NOW (the live one takes its turn)", () => {
    const right = shell(three());
    expect(right.turn()).toBe(TABLE);
    right.refresh(withMatch(three("two")));
    press("ArrowRight");
    expect(right.turn(), "forward from a scene goes to the live match the refresh brought").toBe(LIVE);
    right.unmount();
    keydown.clear();

    const left = shell(three());
    left.refresh(withMatch(three("two")));
    press("ArrowLeft");
    expect(left.turn(), "back from the first scene goes to the live match, not round the old list").toBe(LIVE);
    left.unmount();
  });
});

describe("the wall clock, in the screen's language (the old board's own cases)", () => {
  it("is written in each locale's clock, and is on the frame", () => {
    const seen: unknown[] = [];
    const real = Date.prototype.toLocaleTimeString;
    vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      seen.push(locales);
      return real.call(this, locales, options);
    });
    let checked = 0;
    for (const locale of LOCALES) {
      seen.length = 0;
      const words = channelWords(locale);
      const screen = shell(three(), { words, clockLocale: words.clockLocale, chrome: words.kiosk });
      // Non-vacuous first: a screen that never ran its clock would satisfy "every call used the right locale" trivially.
      expect(seen.length, `${locale}: the clock formatted the time`).toBeGreaterThan(0);
      expect(seen.every((l) => l === words.clockLocale), `${locale}: locales seen ${JSON.stringify(seen)}`).toBe(true);
      expect(screen.frame().clock).toBe(clockText(new Date(), words.clockLocale));
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("ticks on, and leaves no timer behind", async () => {
    const screen = shell(three());
    const before = screen.frame().clock;
    await advance(10 * 60_000);
    expect(screen.frame().clock, "ten minutes later").not.toBe(before);
    screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a change of scene", () => {
  it("draws the net line and the old scene under it for NET_MS, then neither; reduced motion draws no net line at all", async () => {
    let checked = 0;
    for (const reduced of [false, true]) {
      motion.reduced = reduced;
      const screen = shell(three());
      expect(screen.byId("tvc-net"), `reduced=${reduced}: the first paint is no change`).toHaveLength(0);
      await advance(9_000);
      expect(screen.turn()).toBe(UPNEXT);
      const [out, net] = [screen.byId("tvc-turn-out"), screen.byId("tvc-net")];
      expect([out.length, net.length], `reduced=${reduced}: during the change`).toEqual(reduced ? [0, 0] : [1, 1]);
      if (!reduced) {
        expect(propsOf(out[0]!)["data-turn"], "the old scene stays under the line").toBe(TABLE);
        expect(propsOf(out[0]!)["aria-hidden"]).toBe("true");
        expect(String(propsOf(screen.layers()[0]!).className)).toContain("tvc-turn-in");
      } else {
        expect(String(propsOf(screen.layers()[0]!).className)).not.toContain("tvc-turn-in");
      }
      await advance(NET_MS);
      expect([screen.byId("tvc-turn-out").length, screen.byId("tvc-net").length], `reduced=${reduced}: after`).toEqual([0, 0]);
      expect(screen.frame().reducedMotion).toBe(reduced);
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a refresh that takes the scene away keeps drawing the old slide until its turn ends, then draws the new list's", async () => {
    const first = three("one");
    const screen = shell(first);
    await advance(4_000);
    const without = channel([deck("a", [list("upnext"), list("results")])], [], { competitionName: "two" });
    screen.refresh(without);
    // What the CURRENT layer's scene is drawn from: the TurnScene element's own props (an old scene still going out is the other layer).
    const drawnFrom = () => {
      const scenes = walk(screen.layers()[0]!).filter((e) => e.type === TurnScene);
      expect(scenes, "one scene in the layer").toHaveLength(1);
      return propsOf(scenes[0]!) as { turn: { key: string }; data: ChannelData };
    };
    expect(screen.turn()).toBe(TABLE);
    expect(drawnFrom().data, "the old slide is still drawn: from the answer that held it").toBe(first);
    expect(screen.frame().data, "and so is the frame").toBe(first);
    await advance(5_000);
    expect(screen.turn()).toBe(UPNEXT);
    expect(drawnFrom().data).toBe(without);
    expect((screen.frame().data as ChannelData).competitionName).toBe("two");
    screen.unmount();
  });
});

describe("what each turn draws", () => {
  const NOW: LiveClock = { lead: 0, kickoffs: {}, now: () => Date.now() };
  const drawn = (data: ChannelData, turn: ReturnType<typeof playlistOf>["main"][number]) =>
    walk(TurnScene({ turn, data, words: WORDS, tvLabels: keyLabels, health: "live", reducedMotion: false, liveClock: NOW, matchTime: true }));

  it("every kind of turn is its own scene, from the slide, crown, match or start it is a turn of", () => {
    const upnext = list("upnext");
    const results = list("results");
    const crown = { kind: "champion", name: "Asha Rao" } as const;
    const full = channel(
      [deck("a", [table("s1"), upnext, bracket("k"), results], { crown, timeZone: "Europe/London", divisionName: "Open" })],
      [onCourt("f1", "a")],
    );
    const waiting = channel([deck("a", [table("s1")], { started: false, firstStartsAt: "2026-12-12T09:00:00.000Z" })]);
    const find = (data: ChannelData, kind: string) => {
      const list = playlistOf(data);
      const turn = [...list.main, ...list.live].find((t) => t.kind === kind);
      expect(turn, `premise: a ${kind} turn`).toBeDefined();
      return drawn(data, turn!);
    };
    const kinds: [string, ChannelData, unknown, (p: Record<string, unknown>) => unknown][] = [
      ["champion", full, ChampionScene, (p) => [p.crown, p.divisionName]],
      ["table", full, TableScene, (p) => p.slide],
      ["upnext", full, UpNextScene, (p) => [p.slide, p.timeZone]],
      ["bracket", full, BracketScene, (p) => (p.turn as { title: string }).title],
      ["results", full, ResultsScene, (p) => p.slide],
      ["live", full, LiveSlot, (p) => (p.live as ChannelLive).match.fixtureId],
      ["holding", waiting, HoldingScene, (p) => [p.competitionName, p.startsAt]],
    ];
    const want: Record<string, unknown> = {
      champion: [crown, "Open"],
      table: full.divisions[0]!.slides[0],
      upnext: [upnext, "Europe/London"],
      bracket: "k",
      results,
      live: "f1",
      holding: ["Spring Open", "2026-12-12T09:00:00.000Z"],
    };
    let checked = 0;
    for (const [kind, data, component, read] of kinds) {
      const scene = find(data, kind).find((e) => e.type === component);
      expect(scene, `${kind}: its scene is drawn`).toBeDefined();
      expect(read(propsOf(scene!)), kind).toEqual(want[kind]);
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("a turn whose slide a refresh took away draws nothing (the screen keeps the old answer for it, so this is the guard)", () => {
    const first = three();
    const gone = channel([deck("a", [list("upnext")])]);
    const turn = playlistOf(first).main[0]!;
    expect(turn.key).toBe(TABLE);
    expect(TurnScene({ turn, data: gone, words: WORDS, tvLabels: keyLabels, health: "live", reducedMotion: false, liveClock: NOW, matchTime: true })).toBeNull();
  });
});

describe("no scoring link in any turn", () => {
  const crowned = (): ChannelData =>
    channel(
      [
        deck("a", [table("s1"), list("upnext"), bracket("k"), list("results")], { crown: { kind: "champion", name: "Asha Rao" } }),
        deck("b", [table("s2")], { crown: { kind: "joint", names: ["Asha Rao", "Beth Iyer"] } }),
      ],
      [onCourt("f1", "a"), onCourt("f2", "b", { sportKey: "football" })],
    );
  const NOW: LiveClock = { lead: 0, kickoffs: {}, now: () => Date.now() };
  const html = (data: ChannelData, turn: ReturnType<typeof playlistOf>["main"][number]) =>
    renderToStaticMarkup(
      <TurnScene turn={turn} data={data} words={WORDS} tvLabels={keyLabels} health="live" reducedMotion={false} liveClock={NOW} matchTime />,
    );

  it("draws every turn of a full channel with no QR, no scoring path and no sponsor strip of its own", () => {
    const data = crowned();
    const { main, live } = playlistOf(data);
    const turns = [...main, ...live];
    expect(turns.length, "premise: a champion, tables, up next, a bracket, results and two live matches").toBeGreaterThanOrEqual(8);
    expect(new Set(turns.map((t) => t.kind))).toEqual(new Set(["champion", "table", "upnext", "bracket", "results", "live"]));
    let checked = 0;
    for (const turn of turns) {
      const markup = html(data, turn);
      expect(markup.length, turn.key).toBeGreaterThan(0);
      expect(countOf(markup, "tv-qr"), `${turn.key}: no QR`).toBe(0);
      expect(markup, `${turn.key}: no scoring path`).not.toMatch(/\/score\/|dl_[A-Za-z0-9]/);
      checked++;
    }
    expect(checked).toBe(turns.length);
  });

  it("positive pair: the same boards DO draw a QR when handed a scoring link, so the absence above means something", () => {
    for (const key of ["badminton", "football"]) {
      const full = renderToStaticMarkup(<>{designFor(key).Board({ frame: frameOf({ sportKey: key, qr: { scoring: SCORING_URL } }) })}</>);
      expect(countOf(full, "tv-qr"), key).toBe(1);
    }
  });
});

describe("the live slot: the running time and the sport's own clock", () => {
  const SERVER = Date.parse("2026-12-08T10:00:00.000Z");
  const slot = (live: ChannelLive, over: Partial<Parameters<typeof LiveSlot>[0]> = {}, serverMs = SERVER) => {
    const data = channel([deck("a", [table("s1")])], [live], { generatedAt: new Date(serverMs).toISOString() });
    const clock: LiveClock = { lead: serverMs - Date.now(), kickoffs: {}, now: () => Date.now() };
    return renderIsland(LiveSlot, {
      live,
      data,
      liveClock: clock,
      matchTime: true,
      words: WORDS,
      tvLabels: keyLabels,
      health: "live",
      reducedMotion: false,
      ...over,
    } as Parameters<typeof LiveSlot>[0]);
  };
  const scene = (island: ReturnType<typeof slot>) => propsOf(island.tree().find((e) => propsOf(e).Board !== undefined)!) as { live: ChannelLive; matchClock: unknown };

  const rig = footballFull();
  const facts = tvClockFactsOf("fx-ledger", rig.inputs(), rig.events.length);
  const ledgerAnchor = ledgerLiveOf(rig).clock!.anchorAtWallMs;
  const FOOTBALL: ChannelLive = (() => {
    const base = onCourt("fx-ledger", "a", { sportKey: "football" });
    return { ...base, match: { ...base.match, elapsed: 100, clock: facts } };
  })();
  const BADMINTON: ChannelLive = (() => {
    const base = onCourt("f1", "a");
    return { ...base, match: { ...base.match, elapsed: 100 } };
  })();

  it("PREMISE: the football fixture carries clock facts and the anchor is a real instant", () => {
    expect(facts).not.toBeNull();
    expect(Number.isFinite(ledgerAnchor)).toBe(true);
  });

  it("a public screen (matchTime false) hands the scene no clock facts, no elapsed and no sport clock, in either sport; and arms no timer", async () => {
    let checked = 0;
    for (const live of [BADMINTON, FOOTBALL]) {
      const island = slot(live, { matchTime: false });
      const drawn = scene(island);
      expect([drawn.live.match.elapsed, drawn.live.match.clock, drawn.matchClock], live.sportKey).toEqual([null, null, null]);
      expect(drawn.live.match.fixtureId).toBe(live.match.fixtureId);
      await advance(5_000);
      expect(scene(island).live.match.elapsed, "still none after time passes").toBeNull();
      expect(vi.getTimerCount(), "nothing ticks on a screen that draws no time").toBe(0);
      island.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a signed-in screen counts the running time on, a second at a time, from the server's own number", async () => {
    const island = slot(BADMINTON);
    expect(scene(island).live.match.elapsed).toBe(100);
    await advance(5_000);
    expect(scene(island).live.match.elapsed, "five seconds on").toBe(105);
    island.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a sport with a clock draws the sport's own reading, from the facts, and a sport without facts draws none", () => {
    // 90 s into the first half by the server's clock: the court-clock suite's own case for the same ledger reads "1:30".
    const withClock = scene(slot(FOOTBALL, {}, ledgerAnchor + 90_000));
    expect(withClock.matchClock, "football: facts in, the sport's reading out").toMatchObject({ reading: "1:30" });
    expect(withClock.live.match.clock).toBe(facts);
    const without = scene(slot(BADMINTON));
    expect(without.matchClock, "badminton: no facts, no sport clock").toBeNull();
  });

  it("draws the sport's own court board for the sport", () => {
    const drawn = scene(slot(FOOTBALL));
    expect((drawn as unknown as { Board: unknown }).Board).toBe(designFor("football").Board);
    expect((scene(slot(BADMINTON)) as unknown as { Board: unknown }).Board).toBe(designFor("badminton").Board);
  });
});

describe("the feeds join the one shell", () => {
  const FEED_PAGE: Extract<ChannelFeed, { kind: "page" }> = { kind: "page", realtime: false, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS };
  const base = {
    data: three(),
    words: WORDS,
    tvLabels: keyLabels,
    clockLocale: "en-GB",
    chrome: WORDS.kiosk,
    backHref: "/back",
    matchTime: true,
    seams: SEAMS,
  } satisfies Omit<ChannelScreenProps, "feed">;
  const pageProps = (over: Partial<PageFedProps> = {}): PageFedProps => ({ ...base, feed: FEED_PAGE, ...over });
  const tvProps = (over: Partial<TvFedProps> = {}): TvFedProps => ({ ...base, feed: TV_FEED, ...over });
  const TV_FEED: Extract<ChannelFeed, { kind: "tv" }> = { kind: "tv", code: "ABCDEFGH", realtime: true, serverTime: "2026-12-08T10:00:00.000Z", lang: "en" };

  it("a page feed mounts the page-fed screen and a tv feed the tv-fed one", () => {
    const page = renderIsland(ChannelScreen, pageProps());
    expect(page.tree()[0]!.type).toBe(PageFedChannel);
    const tv = renderIsland(ChannelScreen, tvProps());
    expect(tv.tree()[0]!.type).toBe(TvFedChannel);
  });

  describe("a page feed", () => {
    it("is the screen's shell itself, handed the page's data, its back page and the feed's health", () => {
      const data = channel([deck("a", [table("s1")])], [], { themeStyle: { "--ps-accent": "#123456" } });
      const island = renderIsland(PageFedChannel, pageProps({ data }));
      expect(island.tree()[0]!.type, "the first thing drawn is the shell").toBe(ChannelShell);
      expect(propsOf(island.tree()[0]!)).toMatchObject({ health: "live", data, backHref: "/back", matchTime: true });
      island.unmount();
    });

    it("refreshes the page on its own pace, through the router (the old board's whole refresh)", async () => {
      const island = renderIsland(PageFedChannel, pageProps({ data: channel([deck("a", [table("s1")])], [onCourt("f1", "a")]) }));
      await advance(PAGE_LIVE_MS);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      island.unmount();
      await advance(60_000);
      expect(router.refresh, "none after it is gone").toHaveBeenCalledTimes(1);
    });

    it("the public screen reads on its 45 s", async () => {
      const feed: PageFedProps["feed"] = { kind: "page", realtime: false, liveMs: PUBLIC_REFRESH_MS, idleMs: PUBLIC_REFRESH_MS, safetyMs: SAFETY_READ_MS };
      const island = renderIsland(PageFedChannel, pageProps({ feed, matchTime: false }));
      await advance(PUBLIC_REFRESH_MS - 1);
      expect(router.refresh).not.toHaveBeenCalled();
      await advance(1);
      expect(router.refresh).toHaveBeenCalledTimes(1);
      island.unmount();
    });

    // The JWT is a credential (spec §1 "Security"): it reaches the realtime client and nowhere a page can print it.
    it("the door's token reaches the realtime client and no props or rendered output of the screen", async () => {
      const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwdWJsaWMtY29tcGV0aXRpb24ifQ.SENTINEL-signature";
      const priorEnv = process.env.NEXT_PUBLIC_SUPABASE_URL;
      process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
      _resetDivisionRealtimeAuth();
      _setDivisionAuthRandom(() => 0.5);
      rt.log.length = 0;
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, data: { token: TOKEN, divisionIds: ["a"], expiresAt: 0, url: "u", apikey: "k" } }), { status: 200 }));
      try {
        const island = renderIsland(PageFedChannel, pageProps({ feed: { ...FEED_PAGE, realtime: true } }));
        await advance(0);
        expect(rt.log, "premise: the client was handed the token and joined the division").toEqual([`setAuth ${TOKEN}`, "channel division:a"]);
        const rendered = JSON.stringify(island.tree().map((el) => propsOf(el)), (_k, v) => (typeof v === "function" ? undefined : v));
        expect(rendered.length).toBeGreaterThan(0);
        expect(rendered).not.toContain("SENTINEL");
        expect(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+/.test(rendered)).toBe(false);
        island.unmount();
      } finally {
        _resetDivisionRealtimeAuth();
        if (priorEnv === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        else process.env.NEXT_PUBLIC_SUPABASE_URL = priorEnv;
      }
    });
  });

  describe("a tv feed", () => {
    function liveRig() {
      let answered = 0;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
      const read = vi.fn(async (_code: string, _signal?: AbortSignal) => {
        answered += 1;
        return { view: three(`read ${answered}`), scoring: null, serverTime: new Date().toISOString() };
      });
      const channels: { target: unknown; on: { joined: () => void; changed: () => void; heard: () => void; left: () => void } }[] = [];
      const connect = vi.fn(async (target: unknown, on: never) => {
        channels.push({ target, on });
        return () => {};
      });
      const visibility = { hidden: () => false, subscribe: () => () => {} };
      return { read, connect, channels, deps: { read, connect, visibility, now: () => Date.now(), random: () => 0.5 } };
    }

    it("is wrapped in the board's own box, and listens to the competition's divisions", async () => {
      const rig = liveRig();
      const island = renderIsland(TvFedChannel, tvProps({ seams: { ...SEAMS, live: rig.deps as never } }));
      await advance(0);
      expect(propsOf(island.tree()[0]!)["data-testid"]).toBe("kiosk-board");
      expect(rig.connect).toHaveBeenCalledTimes(1);
      expect(rig.channels[0]!.target).toEqual({ kind: "divisions", competitionId: "c1", divisionIds: ["a"] });
      island.unmount();
    });

    it("a joined channel makes one safety read a minute, ten nudges inside 2 s make at most two reads, and what it reads reaches the shell", async () => {
      const rig = liveRig();
      const island = renderIsland(TvFedChannel, tvProps({ seams: { ...SEAMS, live: rig.deps as never } }));
      await advance(0);
      rig.channels[0]!.on.joined();
      await advance(0);
      expect(rig.read, "the join's read").toHaveBeenCalledTimes(1);
      await advance(SAFETY_READ_MS);
      expect(rig.read, "the safety read, 60 s on").toHaveBeenCalledTimes(2);
      const before = rig.read.mock.calls.length;
      for (let i = 0; i < 10; i++) {
        rig.channels[0]!.on.changed();
        await advance(150);
      }
      await advance(MIN_READ_GAP_MS);
      expect(rig.read.mock.calls.length - before, "ten nudges, at most two reads").toBeLessThanOrEqual(2);
      expect(rig.read.mock.calls.length - before).toBeGreaterThanOrEqual(1);
      const shown = propsOf(island.tree().find((e) => e.type === ChannelShell)!).data as ChannelData;
      expect(shown.competitionName, "the newest read is what the shell draws").toBe(`read ${rig.read.mock.calls.length}`);
      island.unmount();
    });

    it("a holding screen on push has no division to listen to, so it reads every PAGE_IDLE_MS like the signed-in one, not once a minute: a division the hall starts shows within ten seconds", async () => {
      expect(IDLE_POLL_MS, "premise: the court screens' idle cadence is slower than the channel's").toBeGreaterThan(PAGE_IDLE_MS);
      const rig = liveRig();
      const holding = channel([], [], { competitionName: "Holding" });
      let begun = false;
      rig.read.mockImplementation(async () => ({ view: begun ? three("Started") : holding, scoring: null, serverTime: new Date().toISOString() }));
      const island = renderIsland(TvFedChannel, tvProps({ data: holding, seams: { ...SEAMS, live: rig.deps as never } }));
      await advance(0);
      expect(rig.connect, "premise: a channel with no division has nothing to listen to").not.toHaveBeenCalled();
      begun = true;
      await advance(PAGE_IDLE_MS - 1);
      expect(rig.read, "not before its cadence").not.toHaveBeenCalled();
      await advance(1);
      expect(rig.read, "the read that finds the started division").toHaveBeenCalledTimes(1);
      const shown = propsOf(island.tree().find((e) => e.type === ChannelShell)!).data as ChannelData;
      expect(shown.competitionName, "and what it read is what the shell draws").toBe("Started");
      expect(rig.connect, "now it has divisions: it listens to them, and the idle read is done with").toHaveBeenCalledTimes(1);
      expect(rig.channels[0]!.target).toEqual({ kind: "divisions", competitionId: "c1", divisionIds: ["a"] });
      island.unmount();
    });

    it("a read slower than a court's 8 s deadline still lands (the channel builds decks)", async () => {
      const rig = liveRig();
      rig.read.mockImplementation(async (_code: string, signal?: AbortSignal) => {
        await new Promise((done) => setTimeout(done, 15_000));
        if (signal?.aborted) throw new Error("abandoned");
        return { view: three("slow"), scoring: null, serverTime: new Date().toISOString() };
      });
      const island = renderIsland(TvFedChannel, tvProps({ seams: { ...SEAMS, live: rig.deps as never } }));
      await advance(0);
      rig.channels[0]!.on.joined();
      await advance(15_000);
      expect((propsOf(island.tree().find((e) => e.type === ChannelShell)!).data as ChannelData).competitionName).toBe("slow");
      island.unmount();
    });

    // ── the language the poll asks in, and a link that stops opening (hall TV slideshow, Task 7) ─────────────────────────────────────
    /** The deps with NO read of their own: the real `readTvView` runs, over a stubbed `fetch`. */
    const deps = (rig: ReturnType<typeof liveRig>) => {
      const { read: _read, ...rest } = rig.deps;
      void _read;
      return rest;
    };
    const neutral = (): ChannelData => channel([], [], { state: "unavailable", competitionId: "", competitionName: "", generatedAt: "1970-01-01T00:00:00.000Z" });
    const REPLACED = { unavailableTitle: "⟦replacedTitle⟧", unavailableBody: "⟦replacedBody⟧" };

    it("the poll asks in the language the page was drawn in: ?lang= on every read, whichever language it is", async () => {
      let checked = 0;
      for (const lang of ["es", "nl"]) {
        const urls: string[] = [];
        vi.stubGlobal("fetch", async (url: string) => {
          urls.push(url);
          return new Response(JSON.stringify({ ok: true, data: { view: three("read"), scoring: null, serverTime: new Date().toISOString() }, requestId: "r" }), { status: 200 });
        });
        const island = renderIsland(TvFedChannel, tvProps({ feed: { ...TV_FEED, realtime: false, lang }, seams: { ...SEAMS, live: deps(liveRig()) as never } }));
        await advance(PAGE_IDLE_MS);
        expect(urls, `${lang}: the poll read`).toEqual([`/api/tv/ABCDEFGH/view?lang=${lang}`]);
        island.unmount();
        checked++;
      }
      expect(checked, "anti-vacuity").toBe(2);
    });

    it("a link that stops opening draws the court screens' Link replaced screen in place of the shell, and the holding scene is nowhere", async () => {
      const rig = liveRig();
      rig.read.mockImplementation(async () => ({ view: neutral(), scoring: null, serverTime: new Date().toISOString() }));
      const island = renderIsland(TvFedChannel, tvProps({ feed: { ...TV_FEED, realtime: false }, replacedLabels: REPLACED, seams: { ...SEAMS, live: rig.deps as never } }));
      const drawn = () => island.tree().map((e) => e.type);
      expect(drawn(), "premise: the first paint is the channel").toContain(ChannelShell);
      expect(drawn()).not.toContain(UnavailableChannel);
      await advance(PAGE_IDLE_MS);
      expect(rig.read, "premise: the poll read").toHaveBeenCalled();
      expect(drawn()).toContain(UnavailableChannel);
      expect(drawn(), "the shell, whose empty channel would draw the holding scene, is gone").not.toContain(ChannelShell);
      const gone = propsOf(island.tree().find((e) => e.type === UnavailableChannel)!);
      expect(gone.labels, "it was a screen, so it says the link was replaced").toMatchObject(REPLACED);
      island.unmount();
    });

    it("a screen that never opened says the plain unavailable words, not 'replaced'", () => {
      const island = renderIsland(TvFedChannel, tvProps({ data: neutral(), replacedLabels: REPLACED, seams: { ...SEAMS, live: liveRig().deps as never } }));
      const gone = propsOf(island.tree().find((e) => e.type === UnavailableChannel)!);
      expect(gone.labels).toEqual(keyLabels);
      island.unmount();
    });

    it("the Link replaced screen is the court board's own unavailable screen: the words, no QR, no holding scene, no net, in the page's language", () => {
      const markup = renderToStaticMarkup(
        <UnavailableChannel labels={{ ...keyLabels, ...REPLACED }} health="live" lang="es" chrome={WORDS.kiosk} seams={SEAMS} />,
      );
      expect(markup).toContain("⟦replacedTitle⟧");
      expect(markup).toContain("⟦replacedBody⟧");
      expect(markup, "the plain words are swapped, not added to").not.toContain(keyLabels.unavailableTitle);
      expect(markup).toContain('lang="es"');
      expect(markup).not.toContain("tvc-holding");
      expect(markup).not.toMatch(/tv-qr|data-qr="on"/);
    });
  });
});

