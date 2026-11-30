"use client";
// The overlay's one client island: transport + projection + the three motions.
//
// Authored at a fixed 1920×1080 canvas and scaled with
// `transform: scale(min(vw/1920, vh/1080))` from the top-left (R15), so OBS at
// 1080p renders 1:1 and the organiser panel's preview renders THE SAME
// COMPONENT at a smaller scale rather than a picture of it.
import { useLiveFixture } from "@/components/public-site/match-centre/use-live-fixture";
import { useOverlayLive } from "./live/use-overlay-live";
import { fetchOverlayFixture, type OverlayLiveData, type RealtimePurpose } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { DecidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { TemplateId } from "./template-registry";
import { COMPOSITOR_HOST } from "@/lib/overlay-compositor";
import { STREAM_POLL_MS } from "@/lib/stream-session-view";
import type { SceneId } from "./overlay-scenes";
import { useStageElement, type StageSource } from "./core/overlay-core";

export interface OverlayStageProps {
  fixtureId: string;
  /** The overlay endpoint's payload (Task 0, design §3.2) — the SAME shape the
   *  stage polls, so first paint and every refresh render one contract. */
  initial: OverlayLiveData;
  realtime: boolean;
  sportKey: string;
  /** A registry id, already resolved server-side by `resolveTemplate` (Step 6c;
   *  R2007 kept the prop's NAME — `?style=` is the alias forever, and the DOM's
   *  `data-style` is what e2e and OBS-facing tests read). The stage never
   *  validates: by the time a value reaches this prop it has been through the
   *  resolver, and a `TemplateId` that is not a registry key is a compile error. */
  style: TemplateId;
  sides: [OverlaySideInput, OverlaySideInput];
  startLabel: string | null;
  /** Competition / stage for the slate card meta pill. */
  slateMeta?: { competition?: string; stage?: string } | null;
  /** The `public` namespace, en-merged server-side. A plain object, so the
   *  island carries only the active locale. */
  dict: Record<string, string>;
  decidedTemplates: DecidedOutcomeTemplates;
  /** Presentation delay in ms — Task 5d's `?delay=`, already parsed and
   *  bounded server-side by `resolveDelayMs` (`lib/overlay-delay.ts`) before
   *  it ever reaches this prop; the stage passes it straight through to
   *  `useLiveFixture`, never re-validates it. `undefined`/0 behaves exactly
   *  like every pre-Task-5d caller (no delay).
   *
   *  Non-zero means the stage draws NO theme for its first `delayMs` — see
   *  the `awaitingDelay` branch below and I1 in `use-live-fixture.ts`. */
  delayMs?: number;
  /** True on the overlay route: fill the viewport. False in the console
   *  preview, which sets its own scale on the wrapper. */
  fit?: boolean;
  /** RT (lane-close fix, ruled 2026-09-29): the realtime purpose and signed key the OBS page read off the URL the
   *  organiser copied. Both or neither: the OBS page passes both when its URL carries a key, and the Phone tab's preview
   *  passes NEITHER — so the preview never mints a token and its `realtime={false}` means what it says. Passed straight
   *  to `useLiveFixture`; the stage declares nothing of its own. */
  realtimePurpose?: RealtimePurpose;
  overlayKey?: string;
  /** R2007, preview-only (`OverlayPreview`): the transport's fetcher returns `initial`, so no request ever leaves the
   *  page — a preview over sample data would otherwise poll a fixture id that does not exist, every `POLL_MS`. */
  snapshotOnly?: boolean;
  /** R2007, preview-only (the gallery's moment cells): a slab shown statically in the slot, in the queue's fully-shown
   *  phase (`hold`). A static render never raises one from the queue — the baseline is the mount's tip. */
  pinnedMoment?: OverlayMoment;
  /** R2005: the page's `?host=compositor` — the composed session's `overlayUrl` is its only producer. It turns on the
   *  compositor's console signals (ready, alive, score stale), the phase channel and the scene layer. Absent on every
   *  OBS page, which therefore logs, fetches and shows nothing new. Ignored under `snapshotOnly`. */
  host?: typeof COMPOSITOR_HOST | "phone";
  /** R2005: the relay page access (`sid` + `st`) the page verified, passed on with every poll so the overlay route
   *  answers through the same check (fallback B's `programmePhase`, and a fixture that is not public). Absent on the
   *  public path. */
  relay?: { sid: string; st: string };
  /** R2005, PREVIEW-ONLY (`OverlayPreview`, review I6): the scene the gallery cell or the picker's toggle names. The
   *  overlay PAGE never sets it, so an OBS URL shows no scene. `live` means no scene, whatever the phase. */
  sceneOverride?: SceneId;
}

export function OverlayStage(props: OverlayStageProps) {
  // One transport, two payloads (Task 1): the overlay endpoint is this
  // stage's fetcher; `MatchCentre` keeps the public JSON. `presentationNowOffsetMs`
  // is `props.delayMs` (Task 5d's `?delay=`, resolved server-side in
  // page.tsx) — 0 when absent, exactly as before Task 5d; the clock
  // subtracts it either way. RT (lane-close fix): the purpose and key are the
  // CALLER's — the OBS page's, off the URL the organiser copied — so a
  // community org's overlay asks for realtime on a signed key and a refusal
  // leaves it on the poll; the console preview passes neither and never asks.
  // R2005: the compositor host. Never in a preview: a preview has no compositor and must not touch the network.
  const compositor = props.host === COMPOSITOR_HOST && !props.snapshotOnly;
  const relay = props.relay;
  const source = useLiveFixture(props.fixtureId, props.initial, props.realtime, {
    // R2007: a preview (`snapshotOnly`) never touches the network — its fetcher hands back the snapshot it was given.
    // The hook holds its fetcher in a ref, so a fresh closure per render is harmless. R2005: a relay page polls with
    // its own access, so the route can answer for a fixture that is not public and add the programme phase.
    fetcher: props.snapshotOnly
      ? async () => props.initial
      : relay
        ? (id: string) => fetchOverlayFixture(id, relay)
        : fetchOverlayFixture,
    delayMs: props.delayMs,
    realtimePurpose: props.realtimePurpose,
    overlayKey: props.overlayKey,
    // R2005 change 2: every tier's own interval (15 s, 60 s, never) is longer than the 10 s score-stale rule, so the
    // compositor host polls at the stream panel's STREAM_POLL_MS (5 s) whatever the status. Recorded choice.
    ...(compositor ? { steadyPollMs: STREAM_POLL_MS } : {}),
  });
  return useStageElement(props, source);
}

/** Stage A: the phone's page. The score comes from the sport-free live module (`live/use-overlay-live.ts`): one read on
 *  load and after each reconnect, a realtime nudge for every change, no poll and no presentation delay. Until the first
 *  read lands it draws `initial`, the server's own first paint. A page with no key has no phone door, so none reaches here. */
export function PhoneOverlayStage(props: OverlayStageProps) {
  const live = useOverlayLive({ fixtureId: props.fixtureId, overlayKey: props.overlayKey ?? "", host: "phone" });
  const data = live.data ?? props.initial;
  const source: StageSource = {
    data,
    transport: "realtime",
    presentationNowOffsetMs: 0,
    awaitingDelay: false,
    received: { at: 0, snapshot: data },
  };
  return useStageElement(props, source);
}
