// The phase rules wired through the REAL stage and core (per-sport overlay T2, I13): `phase.test.ts` proves
// `overlayPhaseFor` on its own; this proves the core hands it the live module's health and channel. A browser host
// (OBS), the socket faked through `liveDeps`, the read answering a live score, a fake clock.
//  - connect rejects (no grant, no socket): the page has its one read; after `STALE_AFTER_MS` the title is stale and
//    NO scene is drawn — a page that never joined never shows Reconnecting (C4).
//  - joined, then left and silent for `STALE_AFTER_MS`: `data-scene="reconnecting"` — the positive pair of the above.
//  - a cancelled fixture's Starting soon carries no sponsor carousel (T2 m1); a scheduled one's does (the pair).
//  - mounted on an ENDED fixture → Final on the first render, no clock (§6.3a / R17: `useEndedHold` seeds the hold as
//    "mounting"); mounted live and then ended → the Result card until RESULT_TO_FINAL_MS (the pair). Phone and browser.
//    `phase.test.ts` pins `nextEndedSince` on its own; only a row through the core can see the call site's `true`
//    (T2 review I4: the mutant `true` → `false` survived every other test).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { planSponsors, type SponsorCard } from "@/lib/sponsor-plan";
import en from "@/dictionaries/en/public.json";
import { STALE_AFTER_MS, initialHealth, nextHealth } from "../../live/overlay-health";
import type { ChannelEvents } from "../../live/overlay-live-transport";
import type { OverlayLiveDeps } from "../../live/use-overlay-live";
import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { RESULT_TO_FINAL_MS } from "../phase";
import { SponsorCarousel } from "../../sponsor-card";
import { GALLERY_CAROUSEL_SPORTS } from "../../gallery-matrix";
import { expandDesigns } from "../../__tests__/_design-tree";

const T0 = Date.parse("2026-11-30T12:00:00.000Z");
const live = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: null,
  outcome: null,
  lastSeq: 1,
  venueTz: "UTC",
  ...over,
});
const props = (over: Partial<OverlayStageProps>): OverlayStageProps => ({
  fixtureId: "f1",
  initial: live(),
  realtime: false,
  // A sport still on the legacy bug (carrom): these tests read the LEGACY match card (`ovl-slate`, `data-slate-state`) and its Reconnecting score line; badminton drew
  // it as an interim until G6 and now draws its own signed cards, with no Reconnecting card on the phone / browser (the core's stale marker, G10).
  sportKey: "carrom",
  sides: [
    { id: "home", name: "Ines Varga" },
    { id: "away", name: "Kofi Mensah" },
  ],
  startLabel: null,
  dict: en as Record<string, string>,
  decidedTemplates: decidedOutcomeTemplates((k) => k),
  overlayKey: "OBS-K",
  ...over,
});

/** Stage A's stale title, from its own rules: drawn, then the silence. */
const STALE_TITLE = (() => {
  const a = nextHealth(initialHealth(0), { kind: "drawn" });
  return nextHealth(a.state, { kind: "silence" }).title;
})();

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no loopback here", { status: 404 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const html = (island: { tree: () => unknown[] }) => renderToStaticMarkup(island.tree()[0] as ReactElement);
const sceneOf = (markup: string) => /data-testid="ovl-scene" data-scene="([^"]+)"/.exec(markup)?.[1] ?? null;

describe("the core draws the phase from the live module's health and channel", () => {
  it("connect rejects → after STALE_AFTER_MS the title is stale and no scene is drawn (C4)", async () => {
    const titles: string[] = [];
    const deps: Partial<OverlayLiveDeps> = {
      connect: async () => {
        throw new Error("not entitled");
      },
      read: async () => live(),
      setTitle: (t) => void titles.push(t),
    };
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ liveDeps: deps }));
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1_000);
    expect(STALE_TITLE, "premise: Stage A has a stale title").not.toBeNull();
    expect(titles.at(-1), "the page went stale").toBe(STALE_TITLE);
    expect(sceneOf(html(island)), "never joined: no Reconnecting, no scene").toBeNull();
    island.unmount();
  });

  it("joined, then left and silent for STALE_AFTER_MS → data-scene=\"reconnecting\" (the positive pair)", async () => {
    const titles: string[] = [];
    let on: ChannelEvents | null = null;
    const deps: Partial<OverlayLiveDeps> = {
      connect: async (_t, events) => {
        on = events;
        return () => {};
      },
      read: async () => live(),
      setTitle: (t) => void titles.push(t),
    };
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ liveDeps: deps }));
    await vi.advanceTimersByTimeAsync(0);
    on!.joined();
    on!.heard();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sceneOf(html(island)), "joined and heard: the live camera, no scene").toBeNull();
    on!.left();
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1_000);
    expect(titles.at(-1)).toBe(STALE_TITLE);
    expect(sceneOf(html(island))).toBe("reconnecting");
    // Step 8b through the real core, after G10 F2: this page is a browser host (`?key=`), which keeps its video and loses the score, so
    // the score line is the stale MARKER's (its own element, `ovl-stale`), not a card's.
    const dict = en as Record<string, string>;
    expect(html(island), "the stale marker is up").toContain('data-testid="ovl-stale"');
    expect(html(island), "and it says the score line").toContain(dict["overlay.scene.reconnecting.scoreLine"]);
    island.unmount();
  });
});

describe("a cancelled fixture's scene carries no sponsor carousel (T2 m1)", () => {
  const CARD: SponsorCard = { id: "card-1", sponsorId: "sponsor-1", name: "Harbour Bakery", logoUrl: null, tier: "gold", onStream: true };
  const plan = () =>
    planSponsors({
      breaks: [],
      windowSeqs: [],
      settings: { enabled: true, frequency: "busy" },
      cards: [CARD],
      assignedCards: [],
      assigned: [],
      operatorLog: [],
      nextPosition: 0,
      titleCursor: 0,
      now: Date.now(),
      complete: true,
    }).plan;
  // A sport whose design carries the carousel's banner (the gallery's carousel pair).
  const sportKey = GALLERY_CAROUSEL_SPORTS[0]!;
  const carouselOn = (status: string) => {
    const island = renderIsland<OverlayStageProps>(
      OverlayStage,
      props({ sportKey, snapshotOnly: true, sceneOverride: "starting", initial: live({ status, sponsorPlan: plan() }) }),
      expandDesigns,
    );
    const on = island.tree().some((el) => (el as ReactElement).type === SponsorCarousel);
    island.unmount();
    return on;
  };

  it("scheduled: the Starting soon carousel shows the ticked card (the pair)", () => {
    expect(carouselOn("scheduled")).toBe(true);
  });

  it("cancelled: none", () => {
    expect(carouselOn("cancelled")).toBe(false);
  });
});

describe("an ended fixture's hold, through the core's call site (§6.3a / R17; T2 review I4)", () => {
  const ENDED: Partial<OverlayLiveData> = {
    status: "decided",
    summary: { perSide: [{ entrantId: "home", line: "21" }, { entrantId: "away", line: "15" }] },
    outcome: { kind: "win", winner: "home" } as never,
    lastSeq: 9,
  };
  // The phone's own door (R53) and an OBS browser source: the two hosts whose phase is the page's own slate.
  const HOSTS = [
    { name: "phone", Stage: PhoneOverlayStage, over: { host: "phone", overlayKey: "PHONE-K" } as Partial<OverlayStageProps> },
    { name: "browser", Stage: OverlayStage, over: { overlayKey: "OBS-K" } as Partial<OverlayStageProps> },
  ] as const;
  /** A joined channel whose read answers `answer()` as it is when the read is MADE. */
  const joinedDeps = (answer: () => OverlayLiveData) => {
    let on: ChannelEvents | null = null;
    const deps: Partial<OverlayLiveDeps> = {
      connect: async (_t, events) => {
        on = events;
        return () => {};
      },
      read: async () => answer(),
      setTitle: () => {},
    };
    return { deps, channel: () => on! };
  };
  let hosts = 0;
  afterAll(() => {
    expect(hosts, "every host was driven, twice").toBe(HOSTS.length * 2);
  });

  for (const { name, Stage, over } of HOSTS) {
    it(`${name}: MOUNTED on an ended fixture → Final on the first render, before any clock (held at once)`, async () => {
      const { deps } = joinedDeps(() => live(ENDED));
      const island = renderIsland<OverlayStageProps>(Stage, props({ ...over, initial: live(ENDED), liveDeps: deps }));
      expect(sceneOf(html(island)), "the first render, no timer run: Final").toBe("final");
      await vi.advanceTimersByTimeAsync(0); // the join read lands, same ended answer
      expect(sceneOf(html(island)), "settled, still no time passed: Final").toBe("final");
      island.unmount();
      hosts++;
    });

    it(`${name}: mounted LIVE, then ended → the Result card until RESULT_TO_FINAL_MS, then Final (the pair)`, async () => {
      let ended = false;
      const { deps, channel } = joinedDeps(() => live(ended ? ENDED : { lastSeq: 1 }));
      const island = renderIsland<OverlayStageProps>(Stage, props({ ...over, liveDeps: deps }));
      await vi.advanceTimersByTimeAsync(0);
      channel().joined();
      channel().heard();
      await vi.advanceTimersByTimeAsync(0);
      expect(sceneOf(html(island)), "premise: live, no scene").toBeNull();
      ended = true;
      channel().changed();
      await vi.advanceTimersByTimeAsync(0);
      expect(html(island), "premise: the ended answer was applied (the ended slate card is up)").toContain('data-slate-state="ended"');
      expect(sceneOf(html(island)), "seen ending on this page: the Result card, not Final").toBeNull();
      await vi.advanceTimersByTimeAsync(RESULT_TO_FINAL_MS - 1_000);
      expect(sceneOf(html(island)), "a second before the hold runs out: still no Final").toBeNull();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sceneOf(html(island)), "the hold ran out: Final").toBe("final");
      island.unmount();
      hosts++;
    });
  }
});
