// The client shell of a hall TV screen (hall TV court screens, Task 7): `TvScreen` joins the first paint the server handed it, the live
// feed (`useCourtLive`, the REAL hook here, on fake timers with a fake read and a fake channel), the frame builder and the stage. The
// rules under test come from the dispatch and the spec, never from the shell:
//  - the scoring QR is drawn only for the match the read model says can be scored, and decodes to `origin + path` (the seam is proven
//    the way the design's own test proves it: rasterised by a real renderer, read by a real decoder) - and the pair: none without a link,
//    none for another match's link, none when the view says the switch is off;
//  - the code and the scoring path are never text in the page;
//  - a screen that WAS a board and now is not says "replaced or switched off"; one that never was says the plain words (the pair);
//  - a feed that goes quiet says "reconnecting" and then "offline", in the caller's words;
//  - the dictionary's locale (not the browser's) sets the words and the clock; the viewer's reduced-motion query reaches the frame;
//  - every engine sport draws (counted).
// The shell is mounted with `renderIsland` and its stage drawn with `renderToStaticMarkup`: `apps/web` vitest has no DOM, so what a
// browser PAINTS (the 16:9 fit, the fade, the cursor) is the e2e spec's and the visual pass's, not proven here.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import jsQR from "jsqr";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { MATCH_ELAPSED_CAP_MS } from "@/components/overlay/use-match-elapsed";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { SEAZN_QR_LOGO_PATH, seaznQrModules } from "@/lib/seazn-qr";
import { unavailableCourtView, unavailableWallView, type CourtView } from "@/server/tv/court-view";
import { readTvAnswer, type TvScoring } from "@/server/tv/view-endpoint";
import { STANDINGS, countOf, matchOf, partOf, textOf } from "../../designs/__tests__/_frame";
import type { TvFrame } from "../../designs/types";
import { TvStage } from "../tv-stage";
import { healthThresholds } from "../tv-health";
import { KIOSK_DICT_KEYS, kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { tvClockWordsFrom, tvLabelsFrom, tvReplacedLabelsFrom } from "../tv-labels";
import { KioskControls, REVEAL_MS, type ActivitySource } from "@/components/kiosk/kiosk-controls";
import { labelsFor, scoringUrlOf, TvScreen, type TvScreenProps } from "../tv-screen";
import type { ChannelEvents } from "@/components/overlay/live/overlay-live-transport";
import type { TvTarget } from "../tv-transport";
import { IDLE_POLL_MS, LIVE_POLL_MS, POLL_MS, type TvLiveDeps } from "../use-tv-live";

const NOW = Date.parse("2026-12-07T10:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const DICT_DIR = resolve(__dirname, "../../../../dictionaries");
const FILES = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(readFileSync(resolve(DICT_DIR, l, "public.json"), "utf8")) as Record<string, string>])) as Record<Locale, Record<string, string>>;
const publicFile = (path: string) => readFileSync(resolve(__dirname, "../../../../../public", `.${path}`));
const LOGO = `data:image/png;base64,${publicFile(SEAZN_QR_LOGO_PATH).toString("base64")}`;

const CODE = "K7M2QX9P";
const ORIGIN = "https://seazn.example";
const PATH = `/score/dl_${"aB3-_x9Zq".repeat(5).slice(0, 43)}`;
const SCORING: TvScoring = { fixtureId: "fx-1", path: PATH };

const viewOf = (over: Partial<CourtView> = {}): CourtView => ({
  state: "live",
  sportKey: "badminton",
  courtName: "Court 3",
  match: matchOf(),
  realtime: true,
  palette: { sportKey: "badminton" },
  scoringQr: { enabled: true, fixtureId: "fx-1" },
  competitionId: "",
  divisionIds: [],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  ...over,
});
/** The slideshow channel's own fields of that neutral answer (`unavailableChannel`, written out): it carries `divisions: []` and a `locale` too, so a
 *  guard keyed on `divisions` alone reads it as a channel (the same trap as the wall's `courts`). */
const CHANNEL_NEUTRAL = {
  locale: "en",
  crestUrl: null,
  themeStyle: null,
  sponsors: [],
  divisions: [],
  live: [],
  generatedAt: "1970-01-01T00:00:00.000Z",
};
/** The neutral answer a code that opens nothing gets, built the way the server builds it (`neutral()` in view-endpoint.ts: the court's AND the
 *  wall's unavailable view spread into one). It is the one object a revoked, regenerated or archived link's poll returns, so it carries a
 *  wall's `courts: []` too: a fixture without it cannot see a guard that mistakes it for a wall (the Task 8 reload guard did). */
const UNAVAILABLE = (): CourtView =>
  ({ ...unavailableCourtView(), ...unavailableWallView(), ...CHANNEL_NEUTRAL, state: "unavailable" }) as unknown as CourtView;

/** A fake server and the deps the hook is handed: a read that answers `server.view`, a channel that opens, a tab that is visible. */
function rig() {
  const server = { view: viewOf(), scoring: SCORING as TvScoring | null, fail: false };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const read = vi.fn(async (_code: string, _signal?: AbortSignal) => {
    if (server.fail) throw new Error("offline");
    return { view: server.view, scoring: server.scoring, serverTime: new Date(Date.now()).toISOString() };
  });
  const channels: { target: TvTarget; on: ChannelEvents }[] = [];
  const connect = vi.fn(async (target: TvTarget, on: ChannelEvents) => {
    channels.push({ target, on });
    return vi.fn();
  });
  const deps: Partial<TvLiveDeps<CourtView>> = { read, connect, visibility: { hidden: () => false, subscribe: () => () => {} }, now: () => Date.now(), random: () => 0.5 };
  return { server, read, connect, channels, deps };
}

const EN = FILES.en;
function props(over: Partial<TvScreenProps> & { view?: CourtView; scoring?: TvScoring | null; deps?: Partial<TvLiveDeps<CourtView>> } = {}): TvScreenProps {
  const { view, scoring, deps, ...rest } = over;
  return {
    code: CODE,
    init: { view: view ?? viewOf(), scoring: scoring === undefined ? SCORING : scoring, serverTime: new Date(NOW).toISOString() },
    realtime: false,
    origin: ORIGIN,
    locale: "en",
    labels: tvLabelsFrom(EN),
    replacedLabels: tvReplacedLabelsFrom(EN),
    clockWords: tvClockWordsFrom(EN),
    chrome: kioskWordsFrom(EN),
    // Every mount has fake deps: the hook's own would read `document`, which this environment does not have.
    seams: { live: deps ?? rig().deps, activity: () => () => {} },
    ...rest,
  };
}

/** Mount the shell; `frame()` is the frame the stage was last handed, `markup()` the stage drawn from it. */
function mount(p: TvScreenProps, options: { clientMount?: boolean } = {}) {
  const island = renderIsland(TvScreen, p, undefined, options);
  const stageEl = (): ReactElement => island.tree().find((e) => e.type === TvStage)!;
  const frame = (): TvFrame => propsOf(stageEl())["frame"] as TvFrame;
  return { ...island, frame, markup: () => renderToStaticMarkup(createElement(TvStage, { frame: frame() })), root: () => island.tree()[0]! };
}

/** The inline `<svg>` the design drew for the QR symbol, or null when none is drawn. */
function symbolOf(markup: string): string | null {
  const slot = partOf(markup, "tv-qr-symbol");
  return slot === null ? null : (/<svg[\s\S]*<\/svg>/.exec(slot)?.[0] ?? null);
}
async function decode(svg: string): Promise<string | null> {
  const px = seaznQrModules(`${ORIGIN}${PATH}`) * 8;
  const { data, info } = await sharp(Buffer.from(svg.replace(`href="${SEAZN_QR_LOGO_PATH}"`, `href="${LOGO}"`))).resize(px, px).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height)?.data ?? null;
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("scoringUrlOf: the origin put in front of the path the endpoint hands", () => {
  it("is origin + path with the fixture it was minted for, however the origin ends", () => {
    expect(scoringUrlOf("https://seazn.example", SCORING)).toEqual({ fixtureId: "fx-1", url: `https://seazn.example${PATH}` });
    expect(scoringUrlOf("https://seazn.example/", SCORING)?.url, "a trailing slash").toBe(`https://seazn.example${PATH}`);
    expect(scoringUrlOf("http://localhost:3000", SCORING)?.url, "a dev origin with a port").toBe(`http://localhost:3000${PATH}`);
  });

  it("is nothing for no link, and nothing for a path that is not a site path (a protocol-relative one would name another site)", () => {
    expect(scoringUrlOf(ORIGIN, null)).toBeNull();
    let refused = 0;
    for (const path of ["", "score/dl_x", "//evil.example/score/dl_x", "https://evil.example/score/dl_x"]) {
      expect(scoringUrlOf(ORIGIN, { fixtureId: "fx-1", path }), JSON.stringify(path)).toBeNull();
      refused++;
    }
    expect(refused, "anti-vacuity: four refusals").toBe(4);
  });
});

describe("labelsFor: the words an unavailable screen swaps in once its link was replaced", () => {
  const labels = tvLabelsFrom(EN);
  const replacedLabels = tvReplacedLabelsFrom(EN);
  it("a screen that is not replaced keeps its words as they are; a replaced one changes the two unavailable words and ONLY those", () => {
    expect(labelsFor(labels, replacedLabels, false)).toBe(labels);
    const replaced = labelsFor(labels, replacedLabels, true);
    expect(replaced.unavailableTitle).toBe(replacedLabels.unavailableTitle);
    expect(replaced.unavailableBody).toBe(replacedLabels.unavailableBody);
    const changed = (Object.keys(labels) as (keyof typeof labels)[]).filter((k) => replaced[k] !== labels[k]);
    expect(changed.sort()).toEqual(["unavailableBody", "unavailableTitle"]);
    expect(replaced, "a copy: the plain labels are not touched").not.toBe(labels);
    expect(labels.unavailableTitle).not.toBe(replacedLabels.unavailableTitle);
  });
});

describe("TvScreen: the first paint", () => {
  it("is one <main> in the screen's language, drawing the board the sport's row names, with the chrome beside it", () => {
    const s = mount(props({ locale: "nl" }));
    expect(s.root().type).toBe("main");
    expect(propsOf(s.root()).lang).toBe("nl");
    expect(propsOf(s.root())["data-testid"]).toBe("tv-screen");
    const html = s.markup();
    expect(countOf(html, "tv-stage")).toBe(1);
    expect(partOf(html, "tv-board")).toContain('data-sport="badminton"');
    expect(partOf(html, "tv-board")).toContain('data-state="live"');
    expect(textOf(html), "the court's name").toContain("Court 3");
  });

  it("hands the stage the frame's health as `live`, the dictionary's locale and the caller's words (a sentinel proves the join, not the words)", () => {
    const labels = { ...tvLabelsFrom(EN), live: "⟦LIVE-WORD⟧" };
    const s = mount(props({ labels }));
    expect(s.frame().health).toBe("live");
    expect(s.frame().labels.live).toBe("⟦LIVE-WORD⟧");
    expect(textOf(s.markup()), "the design drew the caller's word, not its own").toContain("⟦LIVE-WORD⟧");
  });

  it("the cursor rule follows the reveal clock: shown at load, and the chrome sits inside the same <main>", () => {
    const s = mount(props());
    expect(propsOf(s.root())["data-revealed"]).toBe("true");
    const kinds = (propsOf(s.root()).children as ReactElement[]).map((c) => (typeof c.type === "string" ? c.type : c.type.name));
    expect(kinds, "stage then chrome").toEqual(["TvStage", "KioskControls"]);
  });
});

describe("TvScreen: the scoring QR (isolation seam)", () => {
  it("draws a QR that DECODES to origin + path for the match the view says can be scored", async () => {
    const svg = symbolOf(mount(props()).markup());
    expect(svg, "a symbol is drawn").not.toBeNull();
    expect(await decode(svg!)).toBe(`${ORIGIN}${PATH}`);
  });

  it("draws NONE without a link, none for another match's link, and none when the view says the switch is off (the negative half of the pair)", () => {
    expect(symbolOf(mount(props({ scoring: null })).markup()), "no link").toBeNull();
    expect(symbolOf(mount(props({ scoring: { fixtureId: "fx-OTHER", path: PATH } })).markup()), "another match's link").toBeNull();
    expect(symbolOf(mount(props({ view: viewOf({ scoringQr: { enabled: false, fixtureId: null } }) })).markup()), "the switch is off").toBeNull();
    expect(symbolOf(mount(props({ scoring: { fixtureId: "fx-1", path: "//evil.example/x" } })).markup()), "a path naming another site").toBeNull();
  });

  it("the QR follows the feed: the link a poll hands over replaces the first paint's, and a view that turns the switch off takes it away", async () => {
    const r = rig();
    const s = mount(props({ scoring: null, deps: r.deps }));
    expect(symbolOf(s.markup()), "no link at first paint").toBeNull();
    r.server.scoring = SCORING;
    await advance(POLL_MS);
    expect(await decode(symbolOf(s.markup())!), "the link arrived with a read").toBe(`${ORIGIN}${PATH}`);
    r.server.view = viewOf({ scoringQr: { enabled: false, fixtureId: null } });
    r.server.scoring = null;
    await advance(POLL_MS);
    expect(symbolOf(s.markup()), "the organiser turned it off").toBeNull();
    s.unmount();
  });

  it("a feed that stays silent takes the QR away when the screen goes offline, keeps it while it is only reconnecting, and gives it back with the feed (the pair)", async () => {
    const r = rig();
    r.server.fail = true;
    const { staleMs, offlineMs } = healthThresholds(POLL_MS);
    const s = mount(props({ deps: r.deps }));
    expect(symbolOf(s.markup()), "live: drawn").not.toBeNull();
    await advance(staleMs + 1);
    expect(partOf(s.markup(), "tv-health"), "premise: reconnecting").toContain('data-health="stale"');
    expect(await decode(symbolOf(s.markup())!), "reconnecting keeps the QR").toBe(`${ORIGIN}${PATH}`);
    await advance(offlineMs - staleMs);
    expect(partOf(s.markup(), "tv-health"), "premise: offline").toContain('data-health="offline"');
    expect(symbolOf(s.markup()), "offline draws no QR").toBeNull();
    r.server.fail = false;
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-health"), "premise: back").toBe(0);
    expect(await decode(symbolOf(s.markup())!), "the QR is back with the feed").toBe(`${ORIGIN}${PATH}`);
    s.unmount();
  });

  it("neither the code nor the scoring path (nor its secret) is text or an attribute anywhere in the page", () => {
    const html = mount(props()).markup();
    expect(symbolOf(html), "premise: a QR is drawn, so a leak would have somewhere to be").not.toBeNull();
    for (const secret of [CODE, PATH, PATH.slice(-12), "dl_", ORIGIN]) expect(html, secret).not.toContain(secret);
  });
});

describe("TvScreen: the idle clock reaches the page (the pointer and the chrome follow ONE clock)", () => {
  /** An input source the test fires by hand. */
  function fakeInput() {
    const listeners = new Set<() => void>();
    const source: ActivitySource = (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    };
    return { source, fire: () => [...listeners].forEach((cb) => cb()), listenerCount: () => listeners.size };
  }

  it(`both the <main> (the pointer's rule) and the chrome are up at load, down REVEAL_MS later, up on input, and down a deadline after the LAST input`, async () => {
    const input = fakeInput();
    const p = props();
    const s = mount({ ...p, seams: { ...p.seams, activity: input.source } });
    const mainUp = () => propsOf(s.root())["data-revealed"];
    const chromeUp = () => propsOf(s.tree().find((e) => e.type === KioskControls)!)["revealed"];
    expect(input.listenerCount(), "premise: the shell listens to the source it was given").toBe(1);
    expect([mainUp(), chromeUp()], "at load").toEqual(["true", true]);
    await advance(REVEAL_MS - 1);
    expect([mainUp(), chromeUp()], "one tick before the deadline").toEqual(["true", true]);
    await advance(1);
    expect([mainUp(), chromeUp()], "at the deadline: pointer hidden AND chrome hidden").toEqual(["false", false]);
    input.fire();
    expect([mainUp(), chromeUp()], "an input brings both back").toEqual(["true", true]);
    await advance(REVEAL_MS - 100);
    input.fire(); // a second input moves the deadline
    await advance(REVEAL_MS - 100);
    expect([mainUp(), chromeUp()], "the second input's deadline, not the first's").toEqual(["true", true]);
    await advance(100);
    expect([mainUp(), chromeUp()], "a deadline after the last input").toEqual(["false", false]);
    s.unmount();
    expect(input.listenerCount(), "closed: nothing listens").toBe(0);
  });
});

describe("TvScreen: a link that stops opening, and a feed that goes quiet", () => {
  it("a screen that WAS a board and is now unavailable says it was replaced or switched off; one that never was says the plain words (the pair)", async () => {
    const replacedWords = tvReplacedLabelsFrom(EN);
    const plain = tvLabelsFrom(EN);
    const r = rig();
    const s = mount(props({ deps: r.deps }));
    expect(s.frame().state).toBe("live");
    r.server.view = UNAVAILABLE();
    r.server.scoring = null;
    await advance(POLL_MS);
    expect(s.frame().state).toBe("unavailable");
    expect(textOf(s.markup()), "the replaced title").toContain(replacedWords.unavailableTitle);
    expect(textOf(s.markup())).not.toContain(plain.unavailableTitle);
    s.unmount();

    const never = mount(props({ view: UNAVAILABLE(), scoring: null, deps: rig().deps }));
    expect(textOf(never.markup()), "a screen that was never a board").toContain(plain.unavailableTitle);
    expect(textOf(never.markup())).not.toContain(replacedWords.unavailableTitle);
    never.unmount();
  });

  it("a feed silent for two polls says 'reconnecting', for three says 'offline', and a read that lands takes the marker away", async () => {
    const r = rig();
    r.server.fail = true;
    const { staleMs, offlineMs } = healthThresholds(POLL_MS);
    const labels = tvLabelsFrom(EN);
    const s = mount(props({ deps: r.deps }));
    expect(countOf(s.markup(), "tv-health"), "live at first").toBe(0);
    await advance(staleMs + 1);
    expect(partOf(s.markup(), "tv-health")).toContain('data-health="stale"');
    expect(textOf(partOf(s.markup(), "tv-health")!)).toBe(labels.reconnecting);
    await advance(offlineMs - staleMs);
    expect(textOf(partOf(s.markup(), "tv-health")!)).toBe(labels.offline);
    r.server.fail = false;
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-health"), "back").toBe(0);
    s.unmount();
  });
});

describe("TvScreen: transport and the dictionary's locale", () => {
  it("the org's `realtime` reaches the hook: push opens a channel and polls nothing; its absence polls and opens no channel (the pair)", async () => {
    const push = rig();
    const court = viewOf({ competitionId: "co-1", divisionIds: ["dv-1"] });
    push.server.view = court; // the server answers what the first paint showed: the same court, so the channel is not re-targeted
    const a = mount(props({ realtime: true, view: court, deps: push.deps }));
    await settle();
    expect(push.connect, "push: a channel was asked for").toHaveBeenCalledTimes(1);
    expect(push.channels[0]!.target, "for the fixture on the court and its divisions").toMatchObject({ kind: "court", fixtureId: "fx-1" });
    push.channels[0]!.on.joined();
    await settle();
    const afterJoin = push.read.mock.calls.length;
    await advance(POLL_MS * 3);
    expect(push.read.mock.calls.length, "a joined push screen reads nothing on a timer").toBe(afterJoin);
    a.unmount();

    const poll = rig();
    const b = mount(props({ realtime: false, deps: poll.deps }));
    await advance(LIVE_POLL_MS * 3);
    expect(poll.connect, "poll: no channel").not.toHaveBeenCalled();
    expect(poll.read, "poll: a screen with a match live is read each 5 s").toHaveBeenCalledTimes(3);
    expect(poll.read.mock.calls[0]![0], "the screen's code is the poll's key").toBe(CODE);
    b.unmount();
  });

  it("every dictionary's words reach the board: a live screen in each locale draws that locale's own `Live` word and its court", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const s = mount(props({ locale, labels: tvLabelsFrom(FILES[locale]), replacedLabels: tvReplacedLabelsFrom(FILES[locale]) }));
      expect(textOf(s.markup()), locale).toContain(FILES[locale]["overlay.header.live"]);
      expect(propsOf(s.root()).lang).toBe(locale);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("the clock up next is the VENUE's clock, written by the dictionary's locale (not the browser's): the same instant reads 14:50 in Amsterdam and 22:50 in Tokyo, 24-hour, in every locale", () => {
    const at = "2026-12-07T13:50:00.000Z"; // 14:50 in Amsterdam in winter (CET, UTC+1), 22:50 in Tokyo (UTC+9)
    let checked = 0;
    for (const [zone, clock] of [["Europe/Amsterdam", "14:50"], ["Asia/Tokyo", "22:50"]] as const) {
      for (const locale of LOCALES) {
        const next = viewOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }), scoringQr: { enabled: false, fixtureId: null }, nextAt: at, timeZone: zone });
        const s = mount(props({ view: next, scoring: null, locale, labels: tvLabelsFrom(FILES[locale]) }));
        expect(s.frame().nextAt, `${locale} in ${zone}`).toBe(new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(new Date(at)));
        expect(s.frame().nextAt, `${locale} in ${zone}: the venue's clock`).toContain(clock);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two venues x four locales").toBe(8);
  });

  it("the locale PROP is the one the clock is written in: a locale with its own digits (here Persian, a probe the product does not ship) reads in them, not in the Latin ones", () => {
    const at = "2026-12-07T13:50:00.000Z";
    const next = viewOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }), scoringQr: { enabled: false, fixtureId: null }, nextAt: at, timeZone: "Europe/Amsterdam" });
    const persian = new Intl.DateTimeFormat("fa", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(new Date(at));
    const latin = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Amsterdam" }).format(new Date(at));
    expect(persian, "premise: Persian writes the same time in other digits").not.toBe(latin);
    const s = mount(props({ view: next, scoring: null, locale: "fa" as Locale }));
    expect(s.frame().nextAt).toBe(persian);
  });

  it("the viewer's reduced-motion query reaches the frame, and no query reads as motion allowed (the pair)", () => {
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }) });
    const reduced = mount(props(), { clientMount: true });
    expect(reduced.frame().reducedMotion).toBe(true);
    expect(partOf(reduced.markup(), "tv-board")).toContain('data-motion="reduced"');
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    const allowed = mount(props(), { clientMount: true });
    expect(allowed.frame().reducedMotion).toBe(false);
    expect(partOf(allowed.markup(), "tv-board")).toContain('data-motion="on"');
  });
});

describe("TvScreen: the other screens a court shows", () => {
  it("the day-over table draws, in the caller's words, with no QR (nothing to score)", () => {
    const labels = tvLabelsFrom(EN);
    const s = mount(props({ view: viewOf({ state: "standings", match: null, standings: STANDINGS, scoringQr: { enabled: true, fixtureId: null } }), scoring: null }));
    const text = textOf(s.markup());
    expect(text).toContain(labels.standingsTitle);
    expect(text).toContain("R. Kumar / S. Lee");
    expect(symbolOf(s.markup())).toBeNull();
  });

  it("a court with nothing on it today says so in the idle words, with no QR and no stale names", () => {
    const labels = tvLabelsFrom(EN);
    const s = mount(props({ view: viewOf({ state: "upnext", match: null, scoringQr: { enabled: true, fixtureId: null } }), scoring: SCORING }));
    expect(s.frame().match).toBeNull();
    expect(textOf(s.markup())).toContain(labels.free);
    expect(symbolOf(s.markup()), "no match, so a link has nothing to be for").toBeNull();
  });

  it("every engine sport draws its board and a QR that decodes, counted", async () => {
    let drawn = 0;
    const keys: string[] = [];
    forEachSport(({ key }) => void keys.push(key));
    for (const key of keys) {
      const s = mount(props({ view: viewOf({ sportKey: key, palette: { sportKey: key } }) }));
      const html = s.markup();
      expect(partOf(html, "tv-board"), key).toContain(`data-sport="${key}"`);
      expect(await decode(symbolOf(html)!), `${key}: the QR decodes`).toBe(`${ORIGIN}${PATH}`);
      drawn++;
    }
    expect(drawn, "anti-vacuity: the registry's sports were drawn").toBe(keys.length);
    expect(drawn).toBeGreaterThan(0);
  });
});

describe("the chrome words come from the same dictionaries as the board", () => {
  it("the shell's chrome props are the three control strings, and every locale has its own (counted)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const chrome = kioskWordsFrom(FILES[locale]);
      for (const key of Object.keys(KIOSK_DICT_KEYS) as (keyof typeof KIOSK_DICT_KEYS)[]) {
        expect(chrome[key], `${locale}.${key}`).toBe(FILES[locale][KIOSK_DICT_KEYS[key]]);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });
});

describe("TvScreen: the sponsor lockup (Task 8: the view's `sponsor` reaches the frame and the strip)", () => {
  const SPONSOR = { name: "Northfield Sports", logoUrl: null, colour: "#ff8a5c" };

  it("a view that carries a sponsor draws the strip in the caller's `Presented by` words; one that carries none draws NO strip (the pair), on a live board and an idle one", () => {
    const labels = { ...tvLabelsFrom(EN), presentedBy: "⟦BY⟧" };
    const withSponsor = mount(props({ view: viewOf({ sponsor: SPONSOR }), labels }));
    expect(withSponsor.frame().sponsor).toEqual(SPONSOR);
    const strip = partOf(withSponsor.markup(), "tv-strip");
    expect(strip, "premise: the strip is drawn").not.toBeNull();
    expect(textOf(strip!)).toBe("⟦BY⟧ Northfield Sports");
    const without = mount(props({ view: viewOf({ sponsor: null }), labels }));
    expect(without.frame().sponsor, "no sponsor: no frame field").toBeUndefined();
    expect(countOf(without.markup(), "tv-strip")).toBe(0);
    const idle = mount(props({ view: viewOf({ state: "upnext", match: null, sponsor: SPONSOR, scoringQr: { enabled: false, fixtureId: null } }), scoring: null, labels }));
    expect(textOf(partOf(idle.markup(), "tv-strip")!), "the idle screen holds it too").toBe("⟦BY⟧ Northfield Sports");
  });

  it("the lockup follows the feed: a sponsor that arrives with a read is drawn, a changed one is redrawn, and one the organiser took down is gone (three reads)", async () => {
    const r = rig();
    const s = mount(props({ deps: r.deps }));
    expect(countOf(s.markup(), "tv-strip"), "none at first").toBe(0);
    r.server.view = viewOf({ sponsor: SPONSOR });
    await advance(POLL_MS);
    expect(textOf(partOf(s.markup(), "tv-strip")!)).toContain("Northfield Sports");
    r.server.view = viewOf({ sponsor: { ...SPONSOR, name: "Harbour Bank" } });
    await advance(POLL_MS);
    expect(textOf(partOf(s.markup(), "tv-strip")!)).toContain("Harbour Bank");
    r.server.view = viewOf({ sponsor: null });
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-strip"), "taken down").toBe(0);
    s.unmount();
  });

  it("a view from a server a deploy behind (no `sponsor` key at all) draws no strip and does not crash", () => {
    const old = viewOf();
    delete (old as Partial<CourtView>).sponsor;
    const s = mount(props({ view: old }));
    expect(s.frame().sponsor).toBeUndefined();
    expect(countOf(s.markup(), "tv-strip")).toBe(0);
  });

  it("a replaced screen draws no sponsor even when its last view had one (the org's data is not for a link that opens nothing)", async () => {
    const r = rig();
    r.server.view = viewOf({ sponsor: SPONSOR });
    const s = mount(props({ view: viewOf({ sponsor: SPONSOR }), deps: r.deps }));
    expect(countOf(s.markup(), "tv-strip"), "premise: drawn while live").toBe(1);
    r.server.view = UNAVAILABLE();
    r.server.scoring = null;
    await advance(POLL_MS);
    expect(s.frame().state).toBe("unavailable");
    expect(countOf(s.markup(), "tv-strip")).toBe(0);
    expect(textOf(s.markup())).not.toContain("Northfield");
    s.unmount();
  });
});

describe("TvScreen: a code that turns out to be a slideshow's (a throttled first paint cannot know its kind either)", () => {
  const CHANNEL = { ...CHANNEL_NEUTRAL, state: "on_air", competitionId: "co-1", competitionName: "Spring Open", nextRefreshAt: null, generatedAt: "2026-12-08T10:00:00.000Z" };

  it("a read that answers a slideshow's channel asks the page to load again, ONCE, and the screen keeps drawing the neutral screen it was handed (never a court-shaped drawing of a channel)", async () => {
    const reload = vi.fn();
    const r = rig();
    const s = mount(props({ view: UNAVAILABLE(), scoring: null, deps: r.deps, seams: { live: r.deps, activity: () => () => {}, reload } }));
    expect(reload, "nothing yet").not.toHaveBeenCalled();
    r.server.view = CHANNEL as unknown as CourtView;
    r.server.scoring = null;
    await advance(IDLE_POLL_MS);
    expect(reload, "the channel arrived").toHaveBeenCalledTimes(1);
    expect(s.frame().state, "still the neutral screen").toBe("unavailable");
    await advance(IDLE_POLL_MS * 3);
    expect(reload, "asked once, not on every read").toHaveBeenCalledTimes(1);
    s.unmount();
  });
});

describe("TvScreen: a code that turns out to be a WALL's (a throttled first paint cannot know its kind)", () => {
  const WALL = { state: "ready", courts: [], competitionId: "co-1", competitionName: "Spring Open", realtime: false, divisionIds: [], nextRefreshAt: null, sponsor: null };

  it("a read that answers a wall's view asks the page to load again, ONCE, and the screen keeps drawing the neutral screen it was handed (never a court-shaped drawing of a wall)", async () => {
    const reload = vi.fn();
    const r = rig();
    const neutral = UNAVAILABLE();
    const s = mount(props({ view: neutral, scoring: null, deps: r.deps, seams: { live: r.deps, activity: () => () => {}, reload } }));
    expect(reload, "nothing yet").not.toHaveBeenCalled();
    r.server.view = WALL as unknown as CourtView;
    r.server.scoring = null;
    await advance(IDLE_POLL_MS); // a neutral screen has nothing to hear: it reads on the slow idle cadence
    expect(reload, "the wall's view arrived").toHaveBeenCalledTimes(1);
    expect(s.frame().state, "still the neutral screen").toBe("unavailable");
    expect(s.frame().sportKey).toBe("generic");
    await advance(IDLE_POLL_MS * 3);
    expect(reload, "asked once, not on every read").toHaveBeenCalledTimes(1);
    s.unmount();
  });

  it("a court's own views never ask for a reload: a live board, a view that goes unavailable and one that comes back (the pair)", async () => {
    const reload = vi.fn();
    const r = rig();
    const s = mount(props({ deps: r.deps, seams: { live: r.deps, activity: () => () => {}, reload } }));
    await advance(POLL_MS);
    r.server.view = UNAVAILABLE();
    r.server.scoring = null;
    await advance(POLL_MS);
    expect(s.frame().state, "premise: it went unavailable").toBe("unavailable");
    r.server.view = viewOf();
    r.server.scoring = SCORING;
    await advance(IDLE_POLL_MS);
    expect(s.frame().state, "and came back").toBe("live");
    expect(reload).not.toHaveBeenCalled();
    s.unmount();
  });

  it("the fixture IS the neutral answer the server hands a code that opens nothing, and that object holds a wall's `courts: []` (the trap: a guard keyed on `courts` alone reads it as a wall)", async () => {
    // A code that is not shaped like one opens nothing without a query, so the REAL reader answers here with no database.
    const { answer, link } = await readTvAnswer("nope", new Date(NOW));
    expect(link, "premise: it opened nothing").toBeNull();
    expect(answer.view).toEqual(UNAVAILABLE());
    expect((answer.view as unknown as { courts: unknown }).courts, "the neutral answer carries a wall's field").toEqual([]);
    expect(answer.view.state).toBe("unavailable");
  });

  it("a court board whose link is revoked mid-session says the link was replaced, NEVER asks for a reload, keeps reading on the slow cadence and comes back with its link (the neutral answer holds `courts: []`)", async () => {
    const reload = vi.fn();
    const replaced = tvReplacedLabelsFrom(EN);
    const r = rig();
    const s = mount(props({ deps: r.deps, seams: { live: r.deps, activity: () => () => {}, reload } }));
    await advance(POLL_MS);
    expect(s.frame().state, "premise: a live board").toBe("live");
    r.server.view = UNAVAILABLE();
    r.server.scoring = null;
    await advance(POLL_MS);
    expect(s.frame().state, "revoked: the unavailable screen").toBe("unavailable");
    expect(textOf(s.markup()), "in the replaced words").toContain(replaced.unavailableTitle);
    const reads = r.read.mock.calls.length;
    await advance(IDLE_POLL_MS * 3);
    expect(reload, "never a reload of a revoked board's page (that is a static 404 that never reads again)").not.toHaveBeenCalled();
    expect(r.read.mock.calls.length - reads, "it keeps reading: three slow reads").toBeGreaterThanOrEqual(3);
    expect(s.frame().state, "still the unavailable screen").toBe("unavailable");
    r.server.view = viewOf();
    r.server.scoring = SCORING;
    await advance(IDLE_POLL_MS);
    expect(s.frame().state, "the link came back and so did the board").toBe("live");
    expect(textOf(s.markup())).not.toContain(replaced.unavailableTitle);
    expect(reload).not.toHaveBeenCalled();
    s.unmount();
  });

  it("a READY wall asks the page to load again, once, whether it holds courts or none (the pair of the neutral answer, which never does)", async () => {
    let asked = 0;
    for (const courts of [[], [viewOf()]] as CourtView[][]) {
      const reload = vi.fn();
      const r = rig();
      const s = mount(props({ view: UNAVAILABLE(), scoring: null, deps: r.deps, seams: { live: r.deps, activity: () => () => {}, reload } }));
      r.server.view = { ...WALL, courts } as unknown as CourtView;
      r.server.scoring = null;
      await advance(IDLE_POLL_MS * 3);
      expect(reload, `a ready wall with ${courts.length} courts`).toHaveBeenCalledTimes(1);
      s.unmount();
      asked++;
    }
    expect(asked, "anti-vacuity: both walls").toBe(2);
  });

  it("the reload seam is read once, at the start: a new function every render is the first one's (the minifier inlines a default parameter as a fresh function per render)", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const r = rig();
    const p = props({ view: UNAVAILABLE(), scoring: null, deps: r.deps });
    const s = mount({ ...p, seams: { ...p.seams, reload: first } });
    r.server.view = WALL as unknown as CourtView;
    await advance(IDLE_POLL_MS);
    expect(first).toHaveBeenCalledTimes(1);
    s.rerender({ ...p, seams: { ...p.seams, reload: second } });
    await advance(IDLE_POLL_MS * 2);
    expect(first, "re-rendering with another function does not re-ask").toHaveBeenCalledTimes(1);
    expect(second, "and the new function is never the one asked (the effect is not keyed on a seam's identity)").not.toHaveBeenCalled();
    s.unmount();
  });
});


// Owner defect (2026-12-07): the court board's match clock only moved when an update arrived or somebody tapped the screen. The view
// carries `elapsed` as whole seconds AT THE READ; the screen must count on from there: `elapsed + time since THAT answer arrived`, a
// duration on the device's own clock. Expected clock strings are written out from that rule (872 s is 14:32), never read off the code.
describe("TvScreen: the match clock runs between answers", () => {
  const clockOf = (s: ReturnType<typeof mount>): string | null => {
    const part = partOf(s.markup(), "tv-clock");
    return part === null ? null : textOf(part);
  };
  const ticking = (elapsed: number, over: Partial<CourtView> = {}): CourtView => viewOf({ match: matchOf({ elapsed }), ...over });
  /** A screen whose feed gives NO new answer: every read fails, so only the screen's own clock can move the board. */
  const silent = (view: CourtView) => {
    const r = rig();
    r.server.view = view;
    r.server.fail = true;
    return { r, s: mount(props({ view, deps: r.deps })) };
  };

  it("counts up one second a second with no update at all, from the number the answer carried", async () => {
    const { r, s } = silent(ticking(872));
    expect(clockOf(s), "first paint: the answer's own number").toBe("14:32");
    await advance(999);
    expect(clockOf(s)).toBe("14:32");
    await advance(1);
    expect(clockOf(s)).toBe("14:33");
    await advance(4_000);
    expect(clockOf(s)).toBe("14:37");
    await advance(55_000);
    expect(clockOf(s), "past the minute, and past the 20 s that marks the feed stale").toBe("15:32");
    expect(r.read.mock.calls.length, "premise: the polls were tried and every one failed").toBeGreaterThan(0);
    s.unmount();
    expect(vi.getTimerCount(), "closed: no timer left behind").toBe(0);
  });

  it("a new answer re-bases the clock on its number and on the moment it arrived", async () => {
    const r = rig();
    r.server.view = ticking(900);
    const s = mount(props({ view: ticking(872), deps: r.deps }));
    await advance(LIVE_POLL_MS - 1_000);
    expect(clockOf(s), "before the read: counted from the first paint").toBe("14:36");
    await advance(1_000);
    expect(clockOf(s), "the read landed: its number, not the counted one").toBe("15:00");
    r.server.fail = true;
    await advance(3_000);
    expect(clockOf(s), "and it counts on from there").toBe("15:03");
    s.unmount();
  });

  it("an answer with the SAME number re-bases too (a second call is not ignored)", async () => {
    const r = rig();
    r.server.view = ticking(872);
    const s = mount(props({ view: ticking(872), deps: r.deps }));
    await advance(LIVE_POLL_MS - 1_000);
    expect(clockOf(s)).toBe("14:36");
    await advance(1_000);
    expect(clockOf(s), "the server still says 872: so does the board").toBe("14:32");
    await advance(2_000);
    expect(clockOf(s)).toBe("14:34");
    await advance(LIVE_POLL_MS - 2_000);
    expect(clockOf(s), "and again at the next read").toBe("14:32");
    s.unmount();
  });

  it("measures a duration on the device's clock: a TV whose date is decades wrong counts the same", async () => {
    vi.setSystemTime(Date.parse("2001-01-01T00:00:00.000Z")); // the server's answer still says 2026
    const { s } = silent(ticking(872));
    expect(clockOf(s)).toBe("14:32");
    await advance(5_000);
    expect(clockOf(s)).toBe("14:37");
    s.unmount();
  });

  it("re-rendering the screen neither re-bases nor stalls the clock", async () => {
    const view = ticking(872);
    const r = rig();
    r.server.fail = true;
    const p = props({ view, deps: r.deps });
    const s = mount(p);
    await advance(5_500);
    s.rerender({ ...p, seams: { ...p.seams } });
    expect(clockOf(s)).toBe("14:37");
    await advance(500);
    expect(clockOf(s), "the next second falls where it did").toBe("14:38");
    s.unmount();
  });

  it("draws no clock, and runs none, for a match with no kick-off, an up-next court and a day-over court (counted)", async () => {
    const quiet: [string, CourtView][] = [
      ["live with no kick-off", viewOf({ match: matchOf({ elapsed: null }) })],
      ["up next", viewOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) })],
      ["up next carrying a stray number", viewOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: 872 }) })],
      ["day over", viewOf({ state: "standings", match: null, standings: STANDINGS })],
    ];
    /** The timers a mounted screen holds right after its first paint. */
    const timersOf = (view: CourtView) => {
      const { s } = silent(view);
      const held = vi.getTimerCount();
      s.unmount();
      return held;
    };
    const counting = timersOf(ticking(872));
    let checked = 0;
    for (const [what, view] of quiet) {
      expect(timersOf(view), `${what}: one timer fewer than a screen that is counting`).toBe(counting - 1);
      const { s } = silent(view);
      await advance(3_000);
      expect(clockOf(s), what).toBeNull();
      s.unmount();
      expect(vi.getTimerCount(), what).toBe(0);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(4);
  });

  it("follows the court: a match that ends takes the clock away, and the next one starts from its own number", async () => {
    const r = rig();
    r.server.view = viewOf({ state: "standings", match: null, standings: STANDINGS });
    const s = mount(props({ view: ticking(872), deps: r.deps }));
    expect(clockOf(s)).toBe("14:32");
    await advance(POLL_MS);
    expect(s.frame().state, "premise: the day is over").toBe("standings");
    expect(clockOf(s)).toBeNull();
    r.server.view = viewOf({ match: matchOf({ fixtureId: "fx-2", elapsed: 5 }) });
    await advance(POLL_MS);
    expect(clockOf(s)).toBe("00:05");
    r.server.fail = true;
    await advance(2_000);
    expect(clockOf(s)).toBe("00:07");
    s.unmount();
  });

  it("stops at the overlay's cap: it reads the last second the cap allows, then shows nothing and runs no timer", async () => {
    const cap = MATCH_ELAPSED_CAP_MS / 1000;
    expect(cap, "premise: six hours").toBe(21_600);
    const { s } = silent(ticking(cap - 2));
    expect(clockOf(s)).toBe("359:58");
    await advance(2_000);
    expect(clockOf(s), "the cap itself still reads, as the overlay's does").toBe("360:00");
    const before = vi.getTimerCount();
    await advance(1_000);
    expect(clockOf(s), "past it: nothing").toBeNull();
    expect(vi.getTimerCount(), "and the clock's own timer is gone").toBeLessThan(before);
    await advance(60_000);
    expect(clockOf(s)).toBeNull();
    s.unmount();

    const { s: stale } = silent(ticking(cap + 3_600));
    expect(clockOf(stale), "an answer already past the cap (a match nobody ended)").toBeNull();
    stale.unmount();
  });

  it("every engine sport's board counts on (counted)", async () => {
    const keys: string[] = [];
    forEachSport(({ key }) => void keys.push(key));
    let checked = 0;
    for (const key of keys) {
      const { s } = silent(ticking(872, { sportKey: key, palette: { sportKey: key } }));
      await advance(3_000);
      expect(clockOf(s), key).toBe("14:35");
      s.unmount();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(keys.length);
    expect(checked).toBeGreaterThan(0);
  });
});
