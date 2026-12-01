"use client";
// The overlay's one client island: transport + projection + the three motions.
//
// Authored at a fixed 1920×1080 canvas and scaled with
// `transform: scale(min(vw/1920, vh/1080))` from the top-left (R15), so OBS at
// 1080p renders 1:1 and the organiser panel's preview renders THE SAME
// COMPONENT at a smaller scale rather than a picture of it.
import { useState } from "react";
import { useOverlayLive, type OverlayLive, type OverlayLiveDeps } from "./live/use-overlay-live";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { DecidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { COMPOSITOR_HOST } from "@/lib/overlay-compositor";
import type { SceneId } from "./overlay-scenes";
import { useStageElement, type OverlayTransport, type StageSource } from "./core/overlay-core";
import { usePresentationDelay } from "./core/use-presentation-delay";

export interface OverlayStageProps {
  fixtureId: string;
  /** The overlay endpoint's payload (Task 0, design §3.2) — the SAME shape the
   *  stage polls, so first paint and every refresh render one contract. */
  initial: OverlayLiveData;
  /** The org's plan-wide `realtime` entitlement, as the page read it. Not read by the stage since the per-sport overlay
   *  T2: every host asks the token route, which decides (`overlayEarnsRealtime`). */
  realtime: boolean;
  sportKey: string;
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
   *  `usePresentationDelay`, never re-validates it. `undefined`/0 behaves exactly
   *  like every pre-Task-5d caller (no delay). The phone presents at once.
   *
   *  Non-zero means the stage draws NO theme for its first `delayMs` — see
   *  the core's `awaitingDelay` branch and I1 in `core/use-presentation-delay.ts`. */
  delayMs?: number;
  /** True on the overlay route: fill the viewport. False in the console
   *  preview, which sets its own scale on the wrapper. */
  fit?: boolean;
  /** RT (lane-close fix, ruled 2026-09-29): the signed key the OBS page read off the URL the organiser copied (the
   *  phone's door key on `host=phone`). The live module mints with it under the overlay purpose (`mintOverlayToken`). */
  overlayKey?: string;
  /** R2007, preview-only (`OverlayPreview`): a static snapshot — the live module reads `initial` and never connects, so
   *  no request ever leaves the page (a preview over sample data names a fixture id that does not exist). */
  snapshotOnly?: boolean;
  /** TEST-ONLY (per-sport overlay T2, r7-I4): the live module's I/O edges, handed to `useOverlayLive`. No production
   *  caller passes it. */
  liveDeps?: Partial<OverlayLiveDeps>;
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

/** `data-transport`: the channel the page joined — CI's e2e bridge when the build swapped it in — or none yet. */
const JOINED_TRANSPORT: OverlayTransport = process.env.NEXT_PUBLIC_E2E_REALTIME_BRIDGE === "1" ? "bridge" : "realtime";
function transportOf(live: OverlayLive): OverlayTransport {
  return live.channel === "none" ? "none" : JOINED_TRANSPORT;
}

/** A static preview's I/O: no channel, and a "read" that hands back the snapshot it was given. */
function previewDeps(initial: OverlayLiveData): Partial<OverlayLiveDeps> {
  return {
    connect: () => Promise.reject(new Error("preview: no channel")),
    read: async () => initial,
    setTitle: () => {},
  };
}

/** The OBS / YoloBox page (`browser`) and the compositor's (`host=compositor`, dormant): the live module — one read per
 *  join and per change, no poll (per-sport overlay T2) — behind the presentation delay (`?delay=`). Reads by the relay
 *  door with `sid` + `st`, else by the public one; mints with the key or the relay access it was given. */
export function OverlayStage(props: OverlayStageProps) {
  const host = props.host === COMPOSITOR_HOST ? "compositor" : "browser";
  const live = useOverlayLive(
    {
      fixtureId: props.fixtureId,
      host,
      ...(props.overlayKey ? { overlayKey: props.overlayKey } : {}),
      ...(props.relay ? { relay: props.relay } : {}),
      seedLastSeq: props.initial.lastSeq,
    },
    props.snapshotOnly ? previewDeps(props.initial) : props.liveDeps,
  );
  // The delay's clock starts at the mount: the server render is the first arrival (M2: no read at mount is needed).
  const [mountedAtMs] = useState(() => Date.now());
  // A static preview draws the snapshot it is handed, render by render; a page draws its newest applied read.
  const latest = props.snapshotOnly ? props.initial : (live.data ?? props.initial);
  const delayed = usePresentationDelay({ data: latest, receivedAt: live.receivedAt ?? mountedAtMs }, props.delayMs ?? 0);
  const source: StageSource = {
    data: delayed.data ?? props.initial,
    latest,
    transport: transportOf(live),
    presentationNowOffsetMs: delayed.presentationNowOffsetMs,
    awaitingDelay: delayed.awaitingDelay,
    health: live.health,
    channel: live.channel,
  };
  return useStageElement(props, source);
}

/** Stage A: the phone's page. The score comes from the sport-free live module (`live/use-overlay-live.ts`): one read on
 *  load and after each reconnect, a realtime nudge for every change, no poll and no presentation delay. Until the first
 *  read lands it draws `initial`, the server's own first paint. A page with no key has no phone door, so none reaches here. */
export function PhoneOverlayStage(props: OverlayStageProps) {
  const live = useOverlayLive(
    {
      fixtureId: props.fixtureId,
      overlayKey: props.overlayKey ?? "",
      host: "phone",
      seedLastSeq: props.initial.lastSeq,
    },
    props.liveDeps,
  );
  const data = live.data ?? props.initial;
  const source: StageSource = {
    data,
    latest: data,
    transport: transportOf(live),
    presentationNowOffsetMs: 0,
    awaitingDelay: false,
    health: live.health,
    channel: live.channel,
    // Sponsor airtime T4b: the phone's one title writer, so the stage's sponsor sink writes its card words through the
    // queue that carries the health words. No other host has a sink that writes a title.
    titles: live.titles,
  };
  return useStageElement(props, source);
}
