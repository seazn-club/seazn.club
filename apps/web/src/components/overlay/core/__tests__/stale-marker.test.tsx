// G10 F2 (capture finding 2, owner 2026-12-03 "all 3 in this PR"): a Reconnecting SCORE keeps the last panel and says so.
//
// The finding: after the phone's uplink came back, the recording showed the large centred match card ("<team> VS <team>" …
// "Live score reconnecting…") over the middle of the picture, while the video was live — in a broadcast layer it covers the
// play. R63 (phone / browser: video live, score stale; compositor: camera / stream lost) is the case. The rule built:
//   * phone and browser hosts: no Reconnecting CARD; the design keeps drawing the last known score, and the core adds one small
//     line beside the panel (`ovl-stale`, the card's own words from the dictionary — no new copy);
//   * the compositor is unchanged (its solid plate has no play to cover): its card, its stream line, no marker;
//   * a decided match's Result card is not a Reconnecting card: it stays (and no marker rides beside it).
// This file drives it three ways: the pure decision against the ruling's table, the marker's box against every registered
// design, and the REAL stage (the live module's health and channel through `OverlayStage` / `PhoneOverlayStage`), for every
// sport's design, on both hosts that keep video, in the four locales — and back again on recovery.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { AWAY, HOME, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { point, points, setScript, startedLedger } from "../../designs/set/__tests__/_set-frames";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import type { ProgrammePhaseWire } from "@/lib/relay-phase";
import { DESIGN_BY_SPORT } from "../../designs";
import type { SportKey } from "../../designs/types";
import { WATERMARK_BOX } from "../watermark";
import { CARD_INSET, STALE_MARKER_SIZE, staleMarkerBoxFor, type CanvasBox } from "../../canvas-geometry";
import { STALE_AFTER_MS } from "../../live/overlay-health";
import type { ChannelEvents, OverlayHost } from "../../live/overlay-live-transport";
import type { OverlayLiveDeps } from "../../live/use-overlay-live";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { MATCH_TAG_ON_LOAD_MS } from "../match-tag";
import { reconnectingFeedFor, staleScoreDecision } from "../phase";
import { sceneFor, type SceneCard, type SceneDecision } from "../../overlay-scene";
import type { SlateState } from "../../overlay-slate";

const KEY = "overlay.scene.reconnecting.scoreLine";
const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;
/** R63's words (owner 2026-11-30), typed from the ruling: the marker says what the card said on these hosts. */
const R63_SCORE_LINE = "Live score reconnecting…";
const HOSTS: readonly OverlayHost[] = ["phone", "browser", "compositor"];
const OVERLAP = (a: CanvasBox, b: CanvasBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("the decision: a Reconnecting CARD is dropped on the hosts that keep their video, and nowhere else", () => {
  it("the table, typed from the ruling — across every phase × slate × host (the stale flag and the card)", () => {
    const PHASES: readonly (ProgrammePhaseWire | null)[] = [null, "live", "frozen", "waiting", "reconnecting", "final"];
    const SLATES: readonly SlateState[] = ["warming", "live", "ended"];
    let checked = 0;
    let stales = 0;
    for (const phase of PHASES) {
      for (const slate of SLATES) {
        for (const host of HOSTS) {
          const base = sceneFor(phase, slate);
          const got = staleScoreDecision(base, reconnectingFeedFor(host));
          // The ruling: stale ⇔ the scene is Reconnecting, the match is not decided, and the host keeps its video.
          const wantStale = phase === "reconnecting" && slate !== "ended" && host !== "compositor";
          expect(got.stale, `${phase} × ${slate} × ${host}: stale`).toBe(wantStale);
          if (wantStale) {
            expect(got.decision, `${phase} × ${slate} × ${host}: only the card goes, the scene stays`).toEqual({ scene: "reconnecting", card: null });
            stales++;
          } else {
            expect(got.decision, `${phase} × ${slate} × ${host}: untouched`).toEqual(base);
          }
          checked++;
        }
      }
    }
    expect(checked, "phases × slates × hosts").toBe(6 * 3 * 3);
    expect(stales, "the stale rows: Reconnecting × not-ended × two hosts").toBe(4);
  });

  it("every card value is judged, so a new SceneCard cannot slip past the rule", () => {
    const CARDS: readonly (SceneCard | null)[] = [null, "upcoming", "result", "reconnecting", "ended"];
    let checked = 0;
    for (const card of CARDS) {
      for (const feed of ["camera", "score"] as const) {
        const d: SceneDecision = { scene: "reconnecting", card };
        const got = staleScoreDecision(d, feed);
        expect(got.stale, `${String(card)} × ${feed}`).toBe(card === "reconnecting" && feed === "score");
        checked++;
      }
    }
    expect(checked).toBe(10);
  });
});

// The marker's box against every design's bands lives in `stale-marker-bands.test.ts` (G10 review I-1/I-2).

// ── the REAL stage ───────────────────────────────────────────────────────────────────────────────────────────────────
const T0 = Date.parse("2026-12-03T12:00:00.000Z");
const live: OverlayLiveData = { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" };
const STAGES = { phone: PhoneOverlayStage, browser: OverlayStage } as const;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no loopback here", { status: 404 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const html = (island: { tree: () => unknown[] }) => renderToStaticMarkup(island.tree()[0] as ReactElement);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;
/** The page with the two Reconnecting-only layers taken out: the scene's backdrop and the stale marker. */
const withoutReconnectingLayers = (markup: string) =>
  markup.replace(/<div data-testid="ovl-scene"[^>]*><\/div>/g, "").replace(/<div data-testid="ovl-stale".*?<\/div>/g, "");

async function runStage(
  host: "phone" | "browser",
  sportKey: SportKey,
  dict: Record<string, string>,
  opts: { initial?: OverlayLiveData; sides?: OverlayStageProps["sides"] } = {},
) {
  let on: ChannelEvents | null = null;
  const first = opts.initial ?? live;
  let answer: OverlayLiveData = first;
  const deps: Partial<OverlayLiveDeps> = {
    connect: async (_t, events) => {
      on = events;
      return () => {};
    },
    read: async () => answer,
    setTitle: () => {},
  };
  const Stage = STAGES[host];
  const island = renderIsland<OverlayStageProps>(Stage, {
    fixtureId: "f1",
    initial: first,
    realtime: false,
    sportKey,
    sides: opts.sides ?? [
      { id: "home", name: "Ines Varga" },
      { id: "away", name: "Kofi Mensah" },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: "K",
    ...(host === "phone" ? { host: "phone" as const } : {}),
    liveDeps: deps,
  });
  await vi.advanceTimersByTimeAsync(0);
  on!.joined();
  on!.heard();
  // Past the match tag's on-load showing, inside the stale window: the page as a viewer sees it live.
  await vi.advanceTimersByTimeAsync(MATCH_TAG_ON_LOAD_MS + 1_000);
  return {
    island,
    stale: async () => {
      on!.left();
      await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1_000);
    },
    /** The channel rejoins and the page reads `next` — and has NOT yet heard a heartbeat, so the score is still stale (a join is not proof of life). */
    rejoinReading: async (next: OverlayLiveData) => {
      answer = next;
      on!.joined();
      await vi.advanceTimersByTimeAsync(100);
    },
    recover: async () => {
      answer = { ...live, lastSeq: 2 };
      // A join reads but never lifts stale (a join is not proof of life); the heartbeat reply after it does.
      on!.joined();
      await vi.advanceTimersByTimeAsync(100);
      on!.heard();
      await vi.advanceTimersByTimeAsync(1_000);
    },
  };
}

describe("the real stage: a stale score keeps the last panel and says so (phone and browser, every sport, four locales)", () => {
  it("every sport × both hosts: the panel stays, the card is gone, the marker carries the dictionary's line — and recovery takes it away", async () => {
    let checked = 0;
    for (const sportKey of Object.keys(DESIGN_BY_SPORT) as SportKey[]) {
      for (const host of ["phone", "browser"] as const) {
        const where = `${sportKey} × ${host}`;
        const run = await runStage(host, sportKey, en as Record<string, string>);
        const liveHtml = html(run.island);
        expect(count(liveHtml, 'data-testid="ovl-stale"'), `${where}: no marker while the score is fresh`).toBe(0);
        expect(liveHtml, `${where}: premise — the live page draws no scene`).not.toContain('data-testid="ovl-scene"');
        await run.stale();
        const staleHtml = html(run.island);
        expect(staleHtml, `${where}: the scene is Reconnecting`).toContain('data-scene="reconnecting"');
        expect(count(staleHtml, 'data-testid="ovl-stale"'), `${where}: exactly one marker`).toBe(1);
        expect(staleHtml, `${where}: the marker's line is the dictionary's`).toContain((en as Record<string, string>)[KEY]!);
        expect(staleHtml, `${where}: R63's words`).toContain(R63_SCORE_LINE);
        expect(staleHtml, `${where}: never the compositor's stream line`).not.toContain((en as Record<string, string>)["overlay.scene.reconnecting.line"]!);
        expect(staleHtml, `${where}: no centred Reconnecting card`).not.toMatch(/data-(?:scene-)?card="reconnecting"/);
        // The last panel is kept: the page minus the two Reconnecting layers is the live page, byte for byte.
        expect(withoutReconnectingLayers(staleHtml), `${where}: the design's panel is the live one`).toBe(liveHtml);
        await run.recover();
        const back = html(run.island);
        expect(count(back, 'data-testid="ovl-stale"'), `${where}: recovered — the marker is gone`).toBe(0);
        expect(back, `${where}: recovered — no scene`).not.toContain('data-testid="ovl-scene"');
        run.island.unmount();
        checked++;
      }
    }
    expect(checked, "every sport's design × the two hosts").toBe(Object.keys(DESIGN_BY_SPORT).length * 2);
  });

  it("the marker speaks the org's language in all four locales, and the three non-English lines are not the English one", async () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries(LOCALES)) {
      expect(dict[KEY], `${locale} has ${KEY}`).toBeTruthy();
      if (locale !== "en") expect(dict[KEY], `${locale}: an English-run check — not the English line`).not.toBe(en[KEY as keyof typeof en]);
      const run = await runStage("phone", "badminton", dict);
      await run.stale();
      const markup = html(run.island);
      expect(markup, `${locale}: the marker draws ${locale}'s line`).toContain(dict[KEY]!);
      expect(count(markup, 'data-testid="ovl-stale"')).toBe(1);
      run.island.unmount();
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a stale page that was never joined draws no marker (C4: a page that never joined shows the score, never Reconnecting)", async () => {
    const island = renderIsland<OverlayStageProps>(OverlayStage, {
      fixtureId: "f1",
      initial: live,
      realtime: false,
      sportKey: "football",
      sides: [
        { id: "home", name: "Ines Varga" },
        { id: "away", name: "Kofi Mensah" },
      ],
      startLabel: null,
      dict: en as Record<string, string>,
      decidedTemplates: decidedOutcomeTemplates((k) => k),
      overlayKey: "K",
      liveDeps: {
        connect: async () => {
          throw new Error("not entitled");
        },
        read: async () => live,
        setTitle: () => {},
      },
    });
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1_000);
    expect(count(html(island), 'data-testid="ovl-stale"'), "no join, no Reconnecting, no marker").toBe(0);
    island.unmount();
  });

  it("a decided match that goes stale keeps its Result card and draws no marker (the card is not a Reconnecting card)", async () => {
    const decided: OverlayLiveData = { ...live, status: "decided" };
    let on: ChannelEvents | null = null;
    const island = renderIsland<OverlayStageProps>(PhoneOverlayStage, {
      fixtureId: "f1",
      initial: decided,
      realtime: false,
      sportKey: "badminton",
      sides: [
        { id: "home", name: "Ines Varga" },
        { id: "away", name: "Kofi Mensah" },
      ],
      startLabel: null,
      dict: en as Record<string, string>,
      decidedTemplates: decidedOutcomeTemplates((k) => k),
      overlayKey: "K",
      host: "phone",
      liveDeps: {
        connect: async (_t, events) => {
          on = events;
          return () => {};
        },
        read: async () => decided,
        setTitle: () => {},
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    on!.joined();
    on!.heard();
    await vi.advanceTimersByTimeAsync(1_000);
    on!.left();
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1_000);
    expect(count(html(island), 'data-testid="ovl-stale"'), "an ended match under a stale link: no marker").toBe(0);
    island.unmount();
  });
});

// ── I-2 (G10 review): a slab on air UNDER the stale marker ───────────────────────────────────────────────────────────────
// The recovery order the review named: the channel rejoins, the first read carries a goal / a point, and the heartbeat that lifts the
// stale has not landed yet - so the slab airs while Reconnecting is still up. The first build's marker hung where the slab's slot
// is (clock-goal 180-276, set 288-384 / 696-792) and the opaque pill covered the slab. The wire is the engine's own (the ledger's
// fold through `wireOf`), the stage the real one, and the marker's box is read from the MARKUP the stage drew.
const SIDES: OverlayStageProps["sides"] = [
  { id: HOME, name: "Harbour Hawks" },
  { id: AWAY, name: "Riverside Royals" },
];
const boxOfMarker = (markup: string): CanvasBox => {
  const m = /data-testid="ovl-stale"[^>]*style="left:(-?[\d.]+)px;top:(-?[\d.]+)px;width:(-?[\d.]+)px;height:(-?[\d.]+)px"/.exec(markup);
  if (m === null) throw new Error("premise: the stage drew the marker with its inline box");
  return { x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), height: Number(m[4]) };
};
const OVERLAPS_BOX = (a: CanvasBox, b: CanvasBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("I-2: a goal or a point that airs while the score is still stale is never covered by the marker", () => {
  /** [sport, the slab's testid word the design draws, the marker's top as worked from the design's own geometry]. */
  const CASES = [
    // Clock-goal: panel + lockup + every item from the top; the floor 1080 - 72 - 56 = 952 is free.
    { sport: "football" as const, expectTop: 952 },
    { sport: "hockey" as const, expectTop: 952 },
    // Set, TOP corner: the floor is free. BOTTOM corner (tennis): under the match tag, 36 + 9 + 48 + 36 + 9 + the 12 px gap = 150.
    { sport: "badminton" as const, expectTop: 952 },
    { sport: "tennis" as const, expectTop: 150 },
  ];

  /** The wire before the event and after it, from the engine's own ledger. */
  function wires(sport: (typeof CASES)[number]["sport"]): { before: OverlayLiveData; after: OverlayLiveData } {
    if (sport === "football") {
      const rig = newLedger("football");
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      const before = wireOf(rig);
      rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
      return { before, after: wireOf(rig) };
    }
    if (sport === "hockey") {
      const rig = newLedger("hockey", { variant: "fih-shootout" });
      rig.add("core.start", {});
      rig.add("hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
      const before = wireOf(rig);
      rig.add("hockey.goal", { by: HOME, kind: "fg", person: "H-p4", at: { period: "Q1", elapsed: 100 } });
      return { before, after: wireOf(rig) };
    }
    const rig = startedLedger(sport);
    points(rig, setScript(rig, 0).slice(0, -1));
    const before = wireOf(rig);
    point(rig, 0);
    return { before, after: wireOf(rig) };
  }

  for (const host of ["phone", "browser"] as const) {
    for (const { sport, expectTop } of CASES) {
      it(`${sport} x ${host}: the slab is on air, the page is still Reconnecting, and the marker sits clear of the slab's slot at its pinned height`, async () => {
        const { before, after } = wires(sport);
        const run = await runStage(host, sport, en as Record<string, string>, { initial: before, sides: SIDES });
        await run.stale();
        expect(html(run.island), `${host}/${sport}: premise - stale before the read`).toContain('data-testid="ovl-stale"');
        await run.rejoinReading(after);
        let markup = "";
        let aired = false;
        for (let t = 0; t <= 4_000 && !aired; t += 250) {
          markup = html(run.island);
          aired = /data-testid="overlay-moment-word"/.test(markup);
          if (!aired) await vi.advanceTimersByTimeAsync(250);
        }
        expect(aired, `${host}/${sport}: the event's slab reached the screen through the real queue`).toBe(true);
        expect(count(markup, 'data-testid="ovl-stale"'), `${host}/${sport}: and the page is STILL stale - the slab airs under a marker`).toBe(1);
        expect(markup, `${host}/${sport}: the scene is Reconnecting`).toContain('data-scene="reconnecting"');
        const marker = boxOfMarker(markup);
        expect(marker.y, `${host}/${sport}: the marker's top, worked from the design's own geometry`).toBe(expectTop);
        const design = DESIGN_BY_SPORT[sport]!;
        // The design's slab slot is its FIRST declared air band (the sweep in stale-marker-bands.test.ts holds it to the stylesheet).
        const slot = design.airBands[0]!;
        expect(slot.height, `${host}/${sport}: premise - the slab slot is the 96 px band`).toBe(96);
        expect(OVERLAPS_BOX(marker, slot), `${host}/${sport}: the marker ${JSON.stringify(marker)} is clear of the slab slot ${JSON.stringify(slot)}`).toBe(false);
        run.island.unmount();
      });
    }
  }
});
