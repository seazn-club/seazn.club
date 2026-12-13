// The client shell of a hall TV WALL (hall TV court screens, Task 8): `WallScreen` joins the first paint the server handed it, the live feed
// (`useWallLive`, the REAL hook here, on fake timers with a fake read and a fake channel), the wall stage and the kiosk chrome. The rules
// come from the dispatch and the spec, never from the shell:
//  - the wall follows the feed: a court that goes live, a court added, a sponsor that arrives, changes or is taken down are all drawn after
//    the next read, and a feed that goes quiet says "reconnecting" and then "offline" in the caller's words;
//  - the wall's page clock survives the poll: every read hands over a NEW view object, and the 15 s turn still lands 15 s after the load;
//  - a wall that WAS shown and now is not says "replaced or switched off"; one that never was says the plain words (the pair);
//  - the org's `realtime` reaches the hook: push opens one channel for the divisions its courts touch and polls nothing, no push polls;
//  - the dictionary's locale (not the browser's) sets the wall's words and its cells' clock; the viewer's reduced-motion query reaches the cells;
//  - the pointer and the chrome follow one idle clock, as the court board's do; the shell never draws the code, and no scoring link exists.
// `apps/web` vitest has no DOM: the shell is mounted with `renderIsland` and its stage drawn with `renderToStaticMarkup`.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import type { ChannelEvents } from "@/components/overlay/live/overlay-live-transport";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { unavailableCourtView, unavailableWallView, type CourtView, type WallView } from "@/server/tv/court-view";
import { countOf, matchOf, partOf, partsOf, textOf } from "../../designs/__tests__/_frame";
import { KioskControls, REVEAL_MS, type ActivitySource } from "@/components/kiosk/kiosk-controls";
import { healthThresholds } from "../tv-health";
import { kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { TV_WALL_DICT_KEYS, tvLabelsFrom, tvReplacedLabelsFrom, tvWallWordsFrom } from "../tv-labels";
import type { TvTarget } from "../tv-transport";
import { IDLE_POLL_MS, LIVE_POLL_MS, POLL_MS, type TvLiveDeps } from "../use-tv-live";
import { WALL_PAGE_MS } from "../wall-layout";
import { WallStage } from "../wall-stage";
import { WallScreen, type WallScreenProps } from "../wall-screen";

const NOW = Date.parse("2026-12-07T10:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const DICT_DIR = resolve(__dirname, "../../../../dictionaries");
const FILES = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(readFileSync(resolve(DICT_DIR, l, "public.json"), "utf8")) as Record<string, string>]),
) as Record<Locale, Record<string, string>>;
const EN = FILES.en;
const CODE = "W4LL2XQ9";

const courtOf = (i: number, over: Partial<CourtView> = {}): CourtView => ({
  state: "live",
  sportKey: "badminton",
  courtName: `Court ${i}`,
  match: matchOf({
    fixtureId: `fx-${i}`,
    sides: [
      { name: `Home ${i}`, colour: null },
      { name: `Away ${i}`, colour: null },
    ],
  }),
  realtime: false,
  palette: { sportKey: "badminton" },
  scoringQr: { enabled: false, fixtureId: null },
  competitionId: "co-1",
  divisionIds: ["dv-1"],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  ...over,
});
const wallOf = (n: number, over: Partial<WallView> = {}): WallView => ({
  state: "ready",
  courts: Array.from({ length: n }, (_, i) => courtOf(i + 1)),
  competitionId: "co-1",
  competitionName: "Spring Open",
  realtime: false,
  divisionIds: ["dv-b", "dv-a"],
  nextRefreshAt: null,
  sponsor: null,
  ...over,
});
/** The neutral answer a revoked wall link gets, as the server builds it (`neutral()` in view-endpoint.ts: a court's unavailable view and a wall's spread into one). */
const GONE = (): WallView =>
  ({
    ...unavailableCourtView(),
    ...unavailableWallView(),
    // The slideshow channel's own fields of the same neutral answer (`unavailableChannel`, written out).
    ...{ locale: "en", crestUrl: null, themeStyle: null, sponsors: [], divisions: [], live: [], generatedAt: "1970-01-01T00:00:00.000Z" },
    state: "unavailable",
  }) as unknown as WallView;
const SPONSOR = { name: "Northfield Sports", logoUrl: null, colour: "#ff8a5c" };

/** A fake server: every read answers a FRESH copy (as a real poll does), so a shell that keys anything on the view's identity would see it change. */
function rig() {
  const server = { view: wallOf(4), fail: false };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const read = vi.fn(async (_code: string, _signal?: AbortSignal) => {
    if (server.fail) throw new Error("offline");
    return { view: structuredClone(server.view), scoring: null, serverTime: new Date(Date.now()).toISOString() };
  });
  const channels: { target: TvTarget; on: ChannelEvents }[] = [];
  const connect = vi.fn(async (target: TvTarget, on: ChannelEvents) => {
    channels.push({ target, on });
    return vi.fn();
  });
  const deps: Partial<TvLiveDeps<WallView>> = {
    read,
    connect,
    visibility: { hidden: () => false, subscribe: () => () => {} },
    now: () => Date.now(),
    random: () => 0.5,
  };
  return { server, read, connect, channels, deps };
}

function props(over: Partial<WallScreenProps> & { view?: WallView; deps?: Partial<TvLiveDeps<WallView>> } = {}): WallScreenProps {
  const { view, deps, ...rest } = over;
  return {
    code: CODE,
    init: { view: view ?? wallOf(4), serverTime: new Date(NOW).toISOString() },
    realtime: false,
    locale: "en",
    labels: tvLabelsFrom(EN),
    replacedLabels: tvReplacedLabelsFrom(EN),
    words: tvWallWordsFrom(EN),
    chrome: kioskWordsFrom(EN),
    seams: { live: deps ?? rig().deps, activity: () => () => {} },
    ...rest,
  };
}

/** Mount the shell; `page()` is the page the stage was last handed, `markup()` the stage drawn from its props. */
function mount(p: WallScreenProps, options: { clientMount?: boolean } = {}) {
  const island = renderIsland(WallScreen, p, undefined, options);
  const stageEl = (): ReactElement => island.tree().find((e) => e.type === WallStage)!;
  const stageProps = () => propsOf(stageEl());
  const pageIndex = () => stageProps()["page"] as number;
  const markup = () => renderToStaticMarkup(createElement(WallStage, stageProps() as never));
  return { ...island, stageProps, pageIndex, markup, root: () => island.tree()[0]! };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const names = (markup: string) => partsOf(markup, "tv-cell-name").map(textOf);

describe("WallScreen: the first paint", () => {
  it("is one <main> in the screen's language, drawing the wall in the stage, then the chrome, with the first view's courts", () => {
    const s = mount(props({ locale: "nl" }));
    expect(s.root().type).toBe("main");
    expect(propsOf(s.root())["lang"]).toBe("nl");
    expect(propsOf(s.root())["data-testid"]).toBe("tv-screen");
    const kinds = (propsOf(s.root())["children"] as ReactElement[]).map((c) => (typeof c.type === "string" ? c.type : c.type.name));
    expect(kinds, "stage then chrome").toEqual(["WallStage", "KioskControls"]);
    // The bottom of a wall is the cells' own names, so its chrome sits over the header band (kiosk-controls.css).
    expect(propsOf(s.tree().find((e) => e.type === KioskControls)!)["placement"]).toBe("top");
    expect(names(s.markup())).toEqual(["Court 1", "Court 2", "Court 3", "Court 4"]);
    expect(countOf(s.markup(), "tv-cell")).toBe(4);
  });

  it("hands the stage the feed's health, the dictionary's locale and the caller's words (a sentinel dictionary proves the join, not the words)", () => {
    const labels = { ...tvLabelsFrom(EN), brand: "⟦BRAND-WORD⟧" };
    const words = { page: "⟦PAGE⟧ {n}/{total}", emptyTitle: "⟦T⟧", emptyBody: "⟦B⟧" };
    const s = mount(props({ labels, words, locale: "fr", view: wallOf(12) }));
    expect(s.stageProps()["health"]).toBe("live");
    expect(s.stageProps()["locale"]).toBe("fr");
    expect(/<img[^>]*data-testid="tv-wall-mark"[^>]*>/.exec(s.markup())?.[0]).toContain('alt="⟦BRAND-WORD⟧"');
    expect(textOf(partOf(s.markup(), "tv-wall-page")!)).toBe("⟦PAGE⟧ 1/2");
  });

  it("neither the code nor any scoring path is anywhere in the page, and no QR is drawn (a wall has no link to score from)", () => {
    const markup = mount(props()).markup();
    expect(countOf(markup, "tv-cell"), "premise: cells are drawn, so a leak would have somewhere to be").toBe(4);
    for (const secret of [CODE, "/score/", "dl_", "tv-qr", "ph-no-capture"]) expect(markup, secret).not.toContain(secret);
  });
});

describe("WallScreen: the wall follows the feed", () => {
  it("a read that changes a court (live to idle), adds one and a sponsor is drawn at the next read; and takes the sponsor away again", async () => {
    const r = rig();
    const s = mount(props({ deps: r.deps }));
    expect(countOf(s.markup(), "tv-strip"), "none at first").toBe(0);
    expect(countOf(s.markup(), "tv-cell")).toBe(4);
    r.server.view = wallOf(5, { sponsor: SPONSOR });
    r.server.view.courts[0] = courtOf(1, { state: "upnext", match: matchOf({ fixtureId: "fx-9", status: "scheduled", elapsed: null }) });
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-cell"), "a court was added").toBe(5);
    expect(partsOf(s.markup(), "tv-cell")[0], "court 1 went idle").toContain('data-idle="true"');
    expect(textOf(partOf(s.markup(), "tv-strip")!)).toContain("Northfield Sports");
    r.server.view = wallOf(5, { sponsor: { ...SPONSOR, name: "Harbour Bank" } });
    await advance(POLL_MS);
    expect(textOf(partOf(s.markup(), "tv-strip")!)).toContain("Harbour Bank");
    r.server.view = wallOf(5, { sponsor: null });
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-strip"), "taken down").toBe(0);
    s.unmount();
  });

  it("the page clock survives the poll: a 12-court wall read every 10 s (a NEW object each read) still turns at 15 s, then at 30 s, wrapping", async () => {
    const r = rig();
    r.server.view = wallOf(12);
    const s = mount(props({ view: wallOf(12), deps: r.deps }));
    expect(s.pageIndex()).toBe(0);
    await advance(POLL_MS); // t = 10 s: a read lands (a new view object)
    expect(s.pageIndex(), "10 s: not yet").toBe(0);
    await advance(WALL_PAGE_MS - POLL_MS); // t = 15 s
    expect(s.pageIndex(), "15 s: turned").toBe(1);
    await advance(POLL_MS); // t = 25 s, a second read landed at 20 s
    expect(s.pageIndex(), "25 s: still on page 2").toBe(1);
    await advance(WALL_PAGE_MS - POLL_MS);
    expect(s.pageIndex(), "30 s: wrapped").toBe(0);
    expect(r.read.mock.calls.length, "premise: the feed really did read meanwhile").toBeGreaterThanOrEqual(3);
    s.unmount();
  });

  it("a feed silent for two polls says 'reconnecting', for three says 'offline', and a read that lands takes the marker away", async () => {
    const r = rig();
    r.server.fail = true;
    const { staleMs, offlineMs } = healthThresholds(POLL_MS);
    const labels = tvLabelsFrom(EN);
    const s = mount(props({ deps: r.deps }));
    expect(countOf(s.markup(), "tv-health"), "live at first").toBe(0);
    await advance(staleMs + 1);
    expect(textOf(partOf(s.markup(), "tv-health")!)).toBe(labels.reconnecting);
    await advance(offlineMs - staleMs);
    expect(textOf(partOf(s.markup(), "tv-health")!)).toBe(labels.offline);
    r.server.fail = false;
    await advance(POLL_MS);
    expect(countOf(s.markup(), "tv-health"), "back").toBe(0);
    s.unmount();
  });
});

describe("WallScreen: a link that stops opening", () => {
  it("a wall that WAS shown and is now unavailable says it was replaced or switched off; one that never was says the plain words (the pair)", async () => {
    const replacedWords = tvReplacedLabelsFrom(EN);
    const plain = tvLabelsFrom(EN);
    const r = rig();
    const s = mount(props({ deps: r.deps }));
    expect(countOf(s.markup(), "tv-cell"), "premise: a wall").toBe(4);
    r.server.view = GONE();
    await advance(POLL_MS);
    expect(textOf(partOf(s.markup(), "tv-wall-message")!)).toBe(`${replacedWords.unavailableTitle} ${replacedWords.unavailableBody}`);
    expect(countOf(s.markup(), "tv-cell"), "no court of the organisation is left on screen").toBe(0);
    expect(countOf(s.markup(), "tv-wall-title")).toBe(0);
    s.unmount();

    const never = mount(props({ view: GONE(), deps: rig().deps }));
    expect(textOf(partOf(never.markup(), "tv-wall-message")!)).toBe(`${plain.unavailableTitle} ${plain.unavailableBody}`);
    never.unmount();
  });

  it("a wall that comes back (the link was only switched off for a moment) draws its courts again", async () => {
    const r = rig();
    r.server.view = GONE();
    const s = mount(props({ deps: r.deps }));
    r.server.view = wallOf(3);
    await advance(IDLE_POLL_MS); // a screen showing nothing reads on the slow cadence
    expect(countOf(s.markup(), "tv-cell")).toBe(3);
    s.unmount();
  });
});

describe("WallScreen: transport and the dictionary's locale", () => {
  it("the org's `realtime` reaches the hook: push opens ONE channel for the divisions its courts touch and polls nothing; its absence polls and opens none (the pair)", async () => {
    const push = rig();
    push.server.view = wallOf(4);
    const a = mount(props({ realtime: true, deps: push.deps }));
    await settle();
    expect(push.connect, "push: a channel was asked for").toHaveBeenCalledTimes(1);
    expect(push.channels[0]!.target).toEqual({ kind: "divisions", competitionId: "co-1", divisionIds: ["dv-a", "dv-b"] });
    push.channels[0]!.on.joined();
    await settle();
    const afterJoin = push.read.mock.calls.length;
    await advance(POLL_MS * 3);
    expect(push.read.mock.calls.length, "a joined push wall reads nothing on a timer").toBe(afterJoin);
    a.unmount();

    const poll = rig();
    const b = mount(props({ realtime: false, deps: poll.deps }));
    await advance(LIVE_POLL_MS * 3);
    expect(poll.connect, "poll: no channel").not.toHaveBeenCalled();
    expect(poll.read, "poll: a screen with a match live is read each 5 s").toHaveBeenCalledTimes(3);
    expect(poll.read.mock.calls[0]![0], "the wall's code is the poll's key").toBe(CODE);
    b.unmount();
  });

  it("every dictionary's wall words reach the screen: an empty wall says each locale's own words, a wall of two pages its own page marker (counted)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const words = tvWallWordsFrom(FILES[locale]);
      const empty = mount(props({ locale, view: wallOf(0), labels: tvLabelsFrom(FILES[locale]), words }));
      expect(textOf(partOf(empty.markup(), "tv-wall-message")!), locale).toBe(
        `${FILES[locale][TV_WALL_DICT_KEYS.emptyTitle]} ${FILES[locale][TV_WALL_DICT_KEYS.emptyBody]}`,
      );
      const paged = mount(props({ locale, view: wallOf(12), labels: tvLabelsFrom(FILES[locale]), words }));
      expect(textOf(partOf(paged.markup(), "tv-wall-page")!), locale).toBe(FILES[locale][TV_WALL_DICT_KEYS.page]!.replace("{n}", "1").replace("{total}", "2"));
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  });

  it("a cell's clock is the VENUE's clock written in the dictionary's locale, not the browser's: the same instant reads 14:50 in Amsterdam and 22:50 in Tokyo", () => {
    const at = "2026-12-07T13:50:00.000Z";
    let checked = 0;
    for (const [zone, clock] of [
      ["Europe/Amsterdam", "14:50"],
      ["Asia/Tokyo", "22:50"],
    ] as const) {
      const next = courtOf(1, { state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }), nextAt: at, timeZone: zone });
      const s = mount(props({ view: wallOf(1, { courts: [next] }) }));
      expect(textOf(partOf(s.markup(), "tv-cell-next")!), zone).toContain(clock);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the viewer's reduced-motion query reaches the cells, and no query reads as motion allowed (the pair)", () => {
    vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: q.includes("reduce"), addEventListener: () => {}, removeEventListener: () => {} }) });
    const reduced = mount(props(), { clientMount: true });
    expect(partsOf(reduced.markup(), "tv-cell")[0]).toContain('data-motion="reduced"');
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
    const allowed = mount(props(), { clientMount: true });
    expect(partsOf(allowed.markup(), "tv-cell")[0]).toContain('data-motion="on"');
  });
});

describe("WallScreen: the idle clock reaches the page (the pointer and the chrome follow ONE clock)", () => {
  it("both the <main> (the pointer's rule) and the chrome are up at load, down REVEAL_MS later, up on input", async () => {
    const listeners = new Set<() => void>();
    const source: ActivitySource = (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    };
    const p = props();
    const s = mount({ ...p, seams: { ...p.seams, activity: source } });
    const mainUp = () => propsOf(s.root())["data-revealed"];
    const chromeUp = () => propsOf(s.tree().find((e) => e.type === KioskControls)!)["revealed"];
    expect([mainUp(), chromeUp()], "at load").toEqual(["true", true]);
    await advance(REVEAL_MS);
    expect([mainUp(), chromeUp()], "at the deadline: pointer hidden AND chrome hidden").toEqual(["false", false]);
    [...listeners].forEach((cb) => cb());
    expect([mainUp(), chromeUp()], "an input brings both back").toEqual(["true", true]);
    s.unmount();
    expect(listeners.size, "closed: nothing listens").toBe(0);
  });
});
