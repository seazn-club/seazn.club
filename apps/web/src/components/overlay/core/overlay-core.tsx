"use client";
// The overlay's core (per-sport overlay plan T1). Its body moved here verbatim from `overlay-stage.tsx` in Step 3
// (d256ec3e5d); since then it is where the core DECIDES — the scene, the one item on air and its phase, the match
// timer's reading (R25) — builds the `OverlayFrame` (`build-frame.ts`), and draws the scene backdrop, the Seazn
// watermark (R14, `watermark.tsx`), `<design.Component frame />` for the sport's design (`designs/index.ts`), and
// the scene carousel. Both stages — the OBS/compositor one and the phone's — build their source and hand it here
// through `useStageElement`; this module draws from the source alone.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
// Every design's own stylesheet, on the routes that draw one and no others (`design-sheets.ts`).
import "./design-sheets";
import { sportThemeAttr, sportThemeStyle } from "@/components/v2/scorepad/v3/sport-theme";
import {
  nextBaselines,
  nextFaces,
  stageIncoming,
  stageRead,
  type StageBaselines,
  type StageFaces,
} from "@/lib/overlay-incoming";
import { momentIdOf } from "../moment-queue";
import { MATCH_TAG_ON_LOAD_MS } from "./match-tag";
import { useMomentQueue } from "../use-moment-queue";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { overlayModel, type OverlayModel, type OverlayMsg } from "@/lib/overlay-model";
import { useOverlayClockReading } from "../use-overlay-clock";
import { CLOCK_SPORT_KEYS, useMatchElapsed } from "../use-match-elapsed";
import { OverlayWatermark } from "./watermark";
import { overlayServerOffsetMs } from "@/components/public-site/overlay-server-offset";
import { t } from "@/lib/i18n-runtime";
import { overlayTossOf } from "@/lib/overlay-toss";
// Per-sport overlay T1: the core knows the design TABLE, never a design. A new design is one row in `designs/index.ts`
// and never an edit here.
import { designFor } from "../designs";
import { cardRegionBeside, cardRegionFor, staleMarkerBoxFor, type CanvasBox } from "../canvas-geometry";
import { sponsorSlotVars } from "../sponsor-slot-vars";
import { buildFrame } from "./build-frame";
import { useSponsorLogoPreload } from "./use-sponsor-logo-preload";
import { slateStateOf } from "../overlay-slate";
import { forfeitCopyOf } from "@/lib/forfeit-tag";
import { COMPOSITOR_HOST } from "@/lib/overlay-compositor";
import { SPONSOR_CAROUSEL_SCENES, momentsFireIn } from "../overlay-scenes";
import { OverlaySceneBackdrop, phaseForScene, sceneFor } from "../overlay-scene";
import type { SlateState } from "../overlay-slate";
import type { HealthState } from "../live/overlay-health";
import type { OverlayChannelState } from "../live/use-overlay-live";
import type { OverlayHost } from "../live/overlay-live-transport";
import { RESULT_TO_FINAL_MS, endedForMsOf, nextEndedSince, overlayPhaseFor, reconnectingFeedFor, sceneBackdropFor, staleScoreDecision } from "./phase";
import { OverlayStaleMarker, staleMarkerBandsOf } from "./stale-marker";
import { useProgrammePhase } from "../use-programme-phase";
import { useCompositorSignals } from "../use-compositor-signals";
import { SponsorCarousel, carouselMemoryStore } from "../sponsor-card";
import { consoleSink, phoneSink } from "../sponsor-airing-sink";
import { createAiringReporter, fetchAiringTransport } from "../live/overlay-airing-report";
import type { TitleChannel } from "../live/overlay-title-queue";
import type { OverlayStageProps } from "../overlay-stage";

/** The card layout's inputs, as the inline custom properties `.ovl-slate-content` reads (R2007 step 9b, decision G2):
 *  the design's declared box and the region `cardRegionFor` leaves beside it, in canvas px. The slate carries no brand mark of its
 *  own (owner, 2026-11-17): the core's watermark is the one mark (R14), so no `--ovl-brand-*` is written. */
function cardLayoutVars(box: CanvasBox, region: CanvasBox | null): Record<string, string> {
  const px = (n: number) => `${n}px`;
  return {
    "--ovl-safe-x": px(box.x),
    "--ovl-safe-y": px(box.y),
    "--ovl-safe-w": px(box.width),
    "--ovl-safe-h": px(box.height),
    ...(region === null
      ? {}
      : {
          "--ovl-card-x": px(region.x),
          "--ovl-card-y": px(region.y),
          "--ovl-card-w": px(region.width),
          "--ovl-card-h": px(region.height),
        }),
  };
}

/**
 * SSR-safe `prefers-reduced-motion`, live if the viewer flips it.
 *
 * A second copy of the one in `components/v2/board/ai-trace.tsx`, and stated as
 * such: that one is a v2 board internal, not exported, and reaching into
 * another wave's component from the overlay to save ten lines buys a coupling
 * worth more than the duplication. Worth unifying into `lib/` when something
 * else needs a third.
 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    // Guarded for TWO no-DOM callers, not one: the server render, and this
    // repo's own unit tests — `apps/web` vitest is `environment: "node"` and
    // the hook harness really does run effects, so an unguarded
    // `window.matchMedia` here reddened eight stage tests with
    // `ReferenceError: window is not defined`.
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/** How the page's score arrives (`data-transport`): the realtime channel, CI's e2e bridge in its place, or neither yet
 *  (no grant, or not joined) — the page then holds its one read. There is no poll on any host (per-sport overlay T2). */
export type OverlayTransport = "realtime" | "bridge" | "none";

/** Where the stage's score comes from: every host's live module (`live/use-overlay-live.ts`), behind the presentation
 *  delay on a host that has one, or a preview's static snapshot. The stage body below reads only this shape. */
export interface StageSource {
  /** The snapshot to draw (the delayed one under `?delay=`). */
  data: OverlayLiveData;
  /** The newest RECEIVED snapshot, before any delay: the compositor's programme phase reads it (fallback B). */
  latest: OverlayLiveData;
  transport: OverlayTransport;
  presentationNowOffsetMs: number;
  awaitingDelay: boolean;
  health: HealthState["phase"];
  channel: OverlayChannelState;
  /** The phone's title channel (`useOverlayLive().titles`), set by `PhoneOverlayStage` alone: with it and the phone's key
   *  the stage reports its sponsor showings (the phone sink). Absent on every other host. */
  titles?: TitleChannel;
}

/** The core's `host` for the phase rules: the page's `host` prop, a browser source (OBS, YoloBox) without one. */
function overlayHostOf(host: OverlayStageProps["host"]): OverlayHost {
  if (host === COMPOSITOR_HOST) return "compositor";
  if (host === "phone") return "phone";
  return "browser";
}

/** `endedForMs` for the phase rules (§6.3a's Result hold, R17): how long this page has seen the fixture ended — held at
 *  once when it MOUNTED on an ended fixture, reset when the slate leaves `ended` (R40's undo) — re-rendered once when
 *  the hold runs out. */
function useEndedHold(slate: SlateState): number | null {
  const [since, setSince] = useState<number | null>(() => nextEndedSince(null, slate, Date.now(), true));
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    // On the next turn, not in the effect body (react-hooks/set-state-in-effect): the phase reads `endedForMs` only
    // while the slate is `ended`, so the one render in between answers what it would have.
    const id = setTimeout(() => {
      const now = Date.now();
      setSince((prev) => nextEndedSince(prev, slate, now, false));
      setNowMs(now);
    }, 0);
    return () => clearTimeout(id);
  }, [slate]);
  useEffect(() => {
    if (since === null || !Number.isFinite(since)) return;
    const wait = since + RESULT_TO_FINAL_MS - Date.now();
    if (wait <= 0) return;
    const id = setTimeout(() => setNowMs(Date.now()), wait);
    return () => clearTimeout(id);
  }, [since]);
  return endedForMsOf(since, nowMs);
}

export function useStageElement(props: OverlayStageProps, source: StageSource) {
  const { data, latest, transport, presentationNowOffsetMs, awaitingDelay, health, channel, titles } = source;
  const compositor = props.host === COMPOSITOR_HOST && !props.snapshotOnly;
  // Sponsor airtime T4b (R61): where this host's sponsor showings go, picked ONCE by host — the strategy. The compositor's
  // (dormant) sink prints the console line it always has. The phone's reports each showing to the airing route (Bearer = the
  // phone's door key) and writes the card word through the page's one title queue; it needs both that queue (only
  // `PhoneOverlayStage` passes one) and the key. A browser source (OBS), a preview and a static render get no sink: they
  // rotate and report nothing, as before.
  //
  // ONE guard decides it, and its two halves are each a fact the other cannot stand in for: the stage owns a title channel (only
  // `PhoneOverlayStage` passes one: it IS the phone's stage, so a `host` check beside it was the same fact twice) and the page
  // holds the phone's door key. The reporter and the channel are made together, so the sink never has one without the other.
  const [phone] = useState(() =>
    titles !== undefined && props.overlayKey
      ? {
          titles,
          // A monotonic clock (T4b review M3): the backoff is a duration, and a wall clock that steps back would park a retry.
          reporter: createAiringReporter({
            transport: fetchAiringTransport({ fixtureId: props.fixtureId, key: props.overlayKey }),
            now: () => performance.now(),
          }),
        }
      : null,
  );
  useEffect(() => {
    if (phone === null) return;
    phone.reporter.start();
    return () => phone.reporter.stop();
  }, [phone]);
  const sink = useMemo(
    () => (compositor ? consoleSink() : phone !== null ? phoneSink({ report: phone.reporter.report, titles: phone.titles }) : null),
    [compositor, phone],
  );
  // R2005 change 6: the programme phase — loopback first, fallback B off the newest RECEIVED snapshot (the phase is
  // the compositor's now, so it never waits out the score's presentation delay). No request without the host.
  const programme = useProgrammePhase({ enabled: compositor, webPhase: latest.programmePhase ?? null });
  // R2005 changes 2 and 10: ready, the alive beat and score stale. HERE, at the stage's top level and never under the
  // scene or card subtree — a scene change must never unmount the beat (compositor PR #22 review G3). Score stale is
  // the live module's health (T2).
  useCompositorSignals({ enabled: compositor, contentReady: !awaitingDelay, health });
  // The ONE timer in the overlay (Step 8a; _THEMES.md §6; owner 2026-09-06:
  // the clock TICKS). Formatted here, handed to the pure model as a string.
  // S2-5 ruling 110: a football clock reads the server's time, measured off the overlay's own polls
  // (`fetchOverlayFixture` samples each answer's `Date` header), whatever this machine's clock says. A preview polls
  // nothing itself: it reads through what this page's overlay polls have measured, or this machine's clock before any.
  // Groups 1-2 (G1): the SAME one timer, now handing out the READING too, and the label in the DESIGN's direction
  // (`design.clock`: ice hockey counts down). The pure model keeps reading `clockLabel`, always the `up` spelling, so the
  // legacy bug's header and the match timer's "has a clock" gate are unchanged whichever way a design counts.
  // The sport's design: the ONE place its component, card box and sponsor slots are read (per-sport overlay T1).
  const design = designFor(props.sportKey);
  const {
    reading: clockReading,
    label: designClockLabel,
    modelLabel: clockLabel,
  } = useOverlayClockReading(data.clock, data.status, presentationNowOffsetMs, overlayServerOffsetMs, design.clock);
  // The match timer (owner, 2026-11-17; in the bug header since R25, T1 Step 9a): time since the match started, for a
  // sport whose scorebug has no clock of its own — one timer per picture. A clock sport never gets it, started or not
  // (`CLOCK_SPORT_KEYS`).
  const matchElapsed = useMatchElapsed(
    data.matchStartedAtMs,
    data.status,
    CLOCK_SPORT_KEYS.has(props.sportKey) || clockLabel !== null,
    presentationNowOffsetMs,
    overlayServerOffsetMs,
  );

  // ONE dictionary channel (Task 5e fix round). The projection and the theme
  // read the SAME resolver over the SAME `props.dict` — a theme that resolved
  // its own copy would be a second authority for the same fact, and the two
  // could disagree about the locale mid-broadcast.
  const msg: OverlayMsg = (key, vars) => t(props.dict, key, vars);

  /**
   * W2 — the moments the slab raises, and the rules that stop it lying.
   *
   * THE BASELINES ARE THE MOUNT'S (per-sport overlay T3, R40 rule 7; `nextBaselines`). OBS opens a browser source
   * mid-broadcast; without them the whole window would replay the last eight events at whoever just went live. The
   * moment baseline is the mount snapshot's `lastSeq` — the ROW's, which no fold, window or cricket fallback touches —
   * so a page that mounted on a fallback replays nothing once it recovers. The closed-over baseline is taken from the
   * first snapshot whose cricket source is known, and LOWERED when an over that closed before the mount is undone, so
   * its redo airs once.
   *
   * THE FACES ARE THE LAST GOOD ONES (round 12, r9-I1; `nextFaces`): a sponsor kept on air across a read whose plan
   * fell back is drawn from the last plan that was known, never from the read that fell back.
   *
   * Both are adjusted DURING RENDER from each newly presented snapshot (React's "adjusting state when a prop changes";
   * no effect, so the first paint after a read already reads them). The mount snapshot is `props.initial`.
   *
   * AND NOTHING IS RAISED WHILE THE DELAYED TRANSPORT IS CATCHING UP
   * (`awaitingDelay`, W2-F11). Under `?delay=`, `initial` is the UNDELAYED
   * server render while `data` walks forward from further back — so the
   * baseline already sits ahead of the delayed tip and nothing fires until the
   * stream genuinely passes it. The gate is belt and braces on top of that: a
   * burst of history arriving in one frame is exactly what it must not do.
   *
   * Repeats are the QUEUE's problem, not this one: a read re-sends the whole window and `momentQueueReducer` remembers
   * what it has shown.
   */
  const read = stageRead(data, props.sportKey);
  const [stage, setStage] = useState<{ data: OverlayLiveData; baselines: StageBaselines; faces: StageFaces }>(() => {
    const mountRead = stageRead(props.initial, props.sportKey);
    const mount = { baselines: nextBaselines(null, props.initial, mountRead), faces: nextFaces(null, props.initial, mountRead) };
    return {
      data,
      baselines: data === props.initial ? mount.baselines : nextBaselines(mount.baselines, data, read),
      faces: data === props.initial ? mount.faces : nextFaces(mount.faces, data, read),
    };
  });
  let { baselines, faces } = stage;
  if (stage.data !== data) {
    baselines = nextBaselines(stage.baselines, data, read);
    faces = nextFaces(stage.faces, data, read);
    setStage({ data, baselines, faces });
  }
  // T4 (R57): every on-stream sponsor's logo downloads at load, and again when a read adds one — from the LAST GOOD plan,
  // so a plan fallback neither drops nor repeats one.
  useSponsorLogoPreload(faces.plan);
  // R9: the match tag's on-load showing — up for the page's first `MATCH_TAG_ON_LOAD_MS`, then down for good.
  const [tagOnLoad, setTagOnLoad] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setTagOnLoad(false), MATCH_TAG_ON_LOAD_MS);
    return () => clearTimeout(id);
  }, []);
  // Step 9b (G2): cards are laid out beside the design's DECLARED box. No region big enough ⇒ no card at all — a
  // card squeezed over the scorebug is the defect this replaced.
  const cardRegion = cardRegionFor(design.sceneCardSafeArea);
  const reducedMotion = usePrefersReducedMotion();

  const model: OverlayModel = overlayModel({
    sportKey: props.sportKey,
    data,
    sides: props.sides,
    startLabel: props.startLabel,
    clockLabel,
    msg,
    decidedTemplates: props.decidedTemplates,
    // W2b T13 review M-4: the forfeit sentences come from the public dictionary this stage already holds.
    forfeitCopy: forfeitCopyOf((key) => props.dict[key] ?? key),
    slateMeta: props.slateMeta,
  });

  // R2005 change 5, per-sport overlay T2 (§6.3a): the scene layer and the one card on screen. The phase is the
  // preview's override, else this host's (`overlayPhaseFor`: the compositor's programme phase; on the phone and a
  // browser source, the page's own slate, health and channel). A static preview has no host phase: null, today's card
  // layer — `sceneFor`'s first row.
  const slate = slateStateOf(model);
  const endedForMs = useEndedHold(slate);
  const hostPhase = props.snapshotOnly
    ? null
    : overlayPhaseFor({ host: overlayHostOf(props.host), programmePhase: programme.phase, slate, health, channel, endedForMs });
  const scenePhase = props.sceneOverride !== undefined ? phaseForScene(props.sceneOverride) : hostPhase;
  // G10 F2: on a host with live video and a stale SCORE (the phone, a browser source) the Reconnecting card is not drawn — the
  // design keeps the last panel and the core marks it stale (`staleScoreDecision`); the compositor keeps its card.
  const { decision, stale } = staleScoreDecision(sceneFor(scenePhase, slate), reconnectingFeedFor(overlayHostOf(props.host)));
  const showMatchCard = decision.card !== null && cardRegion !== null;

  // R4 S7 — the sponsor plan (S5's, on the payload). The carousel shows the TICKED cards only: `plan.cards` also carries
  // an unticked card an airing still names (S4), and `onStream` is the one thing that tells them apart.
  const sponsorPlan = data.sponsorPlan ?? null;
  const ticked = (sponsorPlan?.cards ?? []).filter((c) => c.onStream === true);
  // A cancelled fixture's scene gets no carousel (T2, m1): no match will be played to sponsor.
  const cancelled = data.status === "cancelled";
  const carouselScene =
    !cancelled && decision.scene !== null && SPONSOR_CAROUSEL_SCENES.includes(decision.scene) ? decision.scene : null;
  // The carousel's banner shares the scene with the match card, so the card moves into the region beside the banner
  // (`cardRegionBeside`). No room for the card there ⇒ no carousel: the match card outranks it.
  const carouselRegion =
    showMatchCard && cardRegion !== null ? cardRegionBeside(cardRegion, design.sponsorSlots.banner) : cardRegion;
  const showCarousel = carouselScene !== null && ticked.length > 0 && (!showMatchCard || carouselRegion !== null);
  const layoutRegion = showCarousel ? carouselRegion : cardRegion;
  // Fix round 1 (I1): the carousel unmounts whenever its scene leaves or a poll carries no plan, so ITS reducer cannot
  // remember the rotation. The stage is mounted for the page's life: it holds the memory, and each mount resumes from
  // it — the next card, and never a start inside a 10 s bucket a showing on this page already used (one id, one card).
  const [carouselMemory] = useState(carouselMemoryStore);

  // The ONE incoming list — moments, MATCH WON, break cards, end-of-over, innings and batter cards, toss, sponsor cards, behind the mount's tip and inside the delay gate.
  // Its order and filters live in `stageIncoming` (lib/overlay-incoming.ts), which the sponsor seam test runs too.
  const sideShorts: [string, string] = [model.sides[0].short, model.sides[1].short];
  const sideNames: [string, string] = [model.sides[0].name, model.sides[1].name];
  // Group 3 (H5, C7 / R44): what a slab needs to NAME a side as the designs do — the side's name, entrant kind and masking decision.
  const sideLabels = [model.sides[0], model.sides[1]] as const;
  const incoming = stageIncoming({
    sportKey: props.sportKey,
    recent: data.recent,
    lastClosedOver: data.lastClosedOver,
    // Groups 1-2 (G1, P21): the generic toss — the wire's own cricket / carrom / tennis field, whichever the sport has.
    toss: overlayTossOf(data),
    scoringStarted: data.scoringStarted === true,
    sponsorPlan,
    momentBaseline: baselines.moment,
    sponsorsAtMount: baselines.sponsorsAtMount,
    closedOverBaseline: baselines.closedOver,
    // Per-sport overlay T5: the innings and batter cards' inputs (staged only where the design draws them).
    cricketLive: data.cricketLive,
    cricketInningsBreak: data.cricketInningsBreak,
    inningsBreaksAtMount: baselines.inningsBreaksAtMount,
    batterBaseline: baselines.batter,
    overCard: design.overCard,
    draws: design.draws,
    // Groups 1-2 (G3): the break card's kinds and MATCH WON's gate are the DESIGN's (`breakCards`, `outcomeMoments`, C14); the
    // decision is the PRESENTED snapshot's; a departed side (either) airs no MATCH WON (C9).
    breakCards: design.breakCards,
    outcomeMoments: design.outcomeMoments,
    decision: data,
    departed: props.sides.some((side) => side.departed !== undefined),
    read,
    msg,
    sideShorts,
    sideLabels,
    sideNames,
    showMatchCard,
    awaitingDelay,
  });

  // R2005 change 7 (spec §4.8, D14): the active scene's own `momentsFire` decides — Final discards, so nothing it drops
  // can ever replay. Read off the declaration (`momentsFireIn`), never off a scene id.
  // R4 S7, T4b: proof of play to the host's sink — the compositor's console line or the phone's report (never an OBS page,
  // never a preview).
  const queued = useMomentQueue(incoming, read, {
    reducedMotion,
    breakOrder: design.breakOrder,
    discard: !momentsFireIn(decision.scene),
    sink,
    // Ruling m4: no break card over a match card (a scene's or the slate's); the carousel is the scene's sponsor path.
    // G10 F2: a stale score drew a match card before the marker replaced it, and rule 4 (sponsor cards wait under a match card)
    // held then — it still holds, so no break card airs over a page whose score is old.
    holdSponsors: showMatchCard || (stale && cardRegion !== null),
  });
  // A pinned moment (the gallery's moment cells) replaces the queue's, held in the fully-shown phase.
  const moment = props.pinnedMoment ?? queued.current;
  const phase = props.pinnedMoment ? "hold" : queued.phase;

  // Score tick: the ONE `big` that changed, and only that one (R13). The
  // previous pair lives in a ref that is read AND written only inside this
  // effect — never during render (`react-hooks/refs` forbids reading
  // `ref.current` in the render body; a separate `usePrevious(value)` hook
  // returning `ref.current` synchronously, as first drafted, tripped it).
  // Held in state and cleared on a 300 ms timer so re-adding the class
  // re-triggers the animation; a bare CSS class on a value that changes twice
  // inside 300 ms would not restart it.
  const previousBigRef = useRef<[string, string] | undefined>(undefined);
  const [tick, setTick] = useState<[boolean, boolean]>([false, false]);
  useEffect(() => {
    const current: [string, string] = [model.sides[0].big, model.sides[1].big];
    const previous = previousBigRef.current;
    previousBigRef.current = current;
    if (previous === undefined) return; // never on mount — OBS shows the page mid-stream
    const next: [boolean, boolean] = [previous[0] !== current[0], previous[1] !== current[1]];
    if (!next[0] && !next[1]) return;
    setTick(next);
    const timer = setTimeout(() => setTick([false, false]), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.sides[0].big, model.sides[1].big]);

  // Canvas scale. useLayoutEffect so the first paint is already at the right
  // size — a visible resize would be an entrance animation, which R13 forbids.
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    if (!props.fit) return;
    const measure = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [props.fit]);

  // Everything above, handed to the design as ONE frame (per-sport overlay T1). The design draws; the core decided.
  const frame = buildFrame({
    sportKey: props.sportKey,
    live: data,
    model,
    tick,
    decision,
    showMatchCard,
    moment,
    phase,
    faces,
    slateMeta: props.slateMeta ?? null,
    sinceMountMs: tagOnLoad ? 0 : MATCH_TAG_ON_LOAD_MS,
    matchElapsed,
    clock: { label: designClockLabel, reading: clockReading },
    reducedMotion,
    msg,
  });
  const canvasStyle = {
    ...sportThemeStyle(props.sportKey),
    ...cardLayoutVars(design.sceneCardSafeArea, layoutRegion),
    transform: `scale(${scale})`,
  } as React.CSSProperties;

  // I1 (2026-09-10). Under `?delay=`, the transport presents nothing until the
  // delay has elapsed — the snapshot in hand at t=0 was taken at t=0 and says
  // nothing about t−delayMs, so painting it puts the score AHEAD of the
  // picture, which is the one failure the parameter exists to prevent. The
  // stage therefore draws no theme meanwhile.
  //
  // The root still mounts: `.ovl-canvas` and `.ovl-fit` carry no background of
  // their own, so an empty canvas is transparent — the browser source shows
  // the picture with no scorebug, not a black rectangle over it, and OBS gets
  // a document rather than an empty body. Nothing model-derived is emitted:
  // `data-led` would put who-is-leading in the DOM even with nothing drawn.
  //
  // Reached only when `props.delayMs` is set. Every pre-Task-5d caller — the
  // overlay route without `?delay=`, and the console preview — has
  // `awaitingDelay === false` for the life of the island and never sees this.
  if (awaitingDelay) {
    return (
      <div className={props.fit ? "ovl-fit" : undefined}>
        <div
          data-testid="ovl-root"
          data-design={design.id}
          data-sport-theme={sportThemeAttr(props.sportKey)}
          data-transport={transport}
          data-awaiting-delay="1"
          data-led="none"
          className="ovl-canvas ovl-label ovl-static"
          style={canvasStyle}
        />
      </div>
    );
  }

  return (
    <div className={props.fit ? "ovl-fit" : undefined}>
      <div
        data-testid="ovl-root"
        data-design={design.id}
        data-sport-theme={sportThemeAttr(props.sportKey)}
        data-transport={transport}
        data-onair={moment === null ? "" : momentIdOf(moment)}
        data-onair-phase={moment === null ? "" : phase}
        data-led={model.sides[0].led ? "home" : model.sides[1].led ? "away" : "none"}
        className={`ovl-canvas ovl-label${model.live ? "" : " ovl-static"}`}
        style={canvasStyle}
      >
        {/* R2005: the scene's opaque backdrop, FIRST — below the template, so the score bug paints over every scene. */}
        {decision.scene !== null ? (
          <OverlaySceneBackdrop scene={decision.scene} backdrop={sceneBackdropFor(overlayHostOf(props.host))} />
        ) : null}
        {/* R14 + R24: the one Seazn mark, top-right, on every design and scene — above the backdrop, below every card
            (a scene card carrying its own Seazn logo covers it). */}
        <OverlayWatermark alt={msg("overlay.watermark.alt")} />
        {/* The sport's design draws the frame: the match card, the scorebug, the item on air (per-sport overlay T1). */}
        <design.Component frame={frame} />
        {/* G10 F2: the stale marker — the score is old, the picture is not (see `stale-marker.tsx`). */}
        {stale ? (
          <OverlayStaleMarker box={staleMarkerBoxFor(staleMarkerBandsOf(design))} text={msg("overlay.scene.reconnecting.scoreLine")} />
        ) : null}
        {/* R4 S7 (spec §3.4): the scene carousel, in the banner slot. It steps aside while any moment is on air — one
            card at a time — and logs its showings only at the compositor host. */}
        {showCarousel && carouselScene !== null ? (
          <div
            data-testid="ovl-sponsor-slot"
            data-slot="banner"
            data-carousel=""
            className="ovl-sponsor-slot"
            style={sponsorSlotVars(design.sponsorSlots.banner)}
          >
            <SponsorCarousel
              cards={ticked}
              scene={carouselScene}
              sink={sink}
              yielding={moment !== null}
              memory={carouselMemory}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
