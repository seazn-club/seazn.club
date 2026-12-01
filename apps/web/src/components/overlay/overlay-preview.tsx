"use client";
// The shared preview render (R2007; spec 2026-10-15 §4.8): the ONE path a non-broadcast surface draws an overlay
// through. The staff gallery uses it now and R2006's template picker must use it too, so what a staff member signs off
// and what an organiser picks are the same render.
//
// It lifts the organiser console's preview pattern (`fixture-stream-panel/panel.tsx`'s strip): the authored 1920×1080 canvas,
// scaled from the top-left into a box whose height is width × 1080 / 1920, so the whole frame is visible at every size
// and never a crop. It renders THE stage — not a picture of it — with `snapshotOnly`, so no request ever leaves the page
// (a sample snapshot's fixture id does not exist), and `realtime={false}` with no purpose or key, so no token is minted.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { COMPOSITOR_HOST } from "@/lib/overlay-compositor";
import { sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { DecidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import { OverlayStage } from "./overlay-stage";
import type { OverlayHost } from "./live/overlay-live-transport";
import type { SceneId } from "./overlay-scenes";
import { designFor } from "./designs";

const CANVAS_W = 1920;
const CANVAS_H = 1080;

export interface OverlayPreviewProps {
  /** The sport picks the design (per-sport overlay T1): there is no template to choose. */
  sportKey: string;
  scene: SceneId;
  snapshot: OverlayLiveData;
  sides: [OverlaySideInput, OverlaySideInput];
  startLabel: string | null;
  dict: Record<string, string>;
  decidedTemplates: DecidedOutcomeTemplates;
  /** The card's context pill (competition · stage), as the broadcast page passes it. */
  slateMeta?: { competition?: string; stage?: string };
  /** A slab to show statically (gallery moment cells). */
  moment?: OverlayMoment;
  /** The host whose picture this draws (per-sport overlay T7, m5-5): it reaches the core, so the scene backdrop and the
   *  Reconnecting card's line are the core's own `sceneBackdropFor(host)` / `reconnectingFeedFor(host)`, never a copy
   *  here. Absent: `browser`, which is what the gallery draws. */
  host?: OverlayHost;
  /** A sponsor pinned the way the gallery pins one (`gallerySponsorPlan`): its plan rides the snapshot, and its airing
   *  for `cardId` is the item on air — unless `moment` names another. */
  sponsor?: { plan: SponsorPlan; cardId: string };
  /** Rendered frame width in CSS px; the height is width × 1080 / 1920. */
  frameWidth: number;
}

/** The stage's `host` prop for a preview host: the page's own `host=` values, a browser source with none. */
function stageHostOf(host: OverlayHost): "phone" | typeof COMPOSITOR_HOST | undefined {
  if (host === "phone") return "phone";
  if (host === "compositor") return COMPOSITOR_HOST;
  return undefined;
}

export function OverlayPreview(props: OverlayPreviewProps) {
  const scale = props.frameWidth / CANVAS_W;
  const design = designFor(props.sportKey);
  const host = props.host ?? "browser";
  const { snapshot: base, sponsor } = props;
  // The pin, as the gallery makes it (`overlay-gallery.tsx`'s `cellData`): the plan on the snapshot and the plan's airing for
  // the card as the moment. No hook: a gallery cell builds its pin on every render too, and the stage seeds from `initial` once.
  const pinned = (() => {
    if (sponsor === undefined) return { snapshot: base, moment: undefined };
    const airing = sponsorMoments(sponsor.plan).find((m) => m.sponsor?.cardId === sponsor.cardId);
    if (airing === undefined) throw new Error(`overlay preview: the plan holds no airing of card ${sponsor.cardId}`);
    return { snapshot: { ...base, sponsorPlan: sponsor.plan }, moment: airing };
  })();
  const moment = props.moment ?? pinned.moment;
  return (
    <div
      data-testid="ovl-preview"
      data-design={design.id}
      data-scene={props.scene}
      data-host={host}
      className="relative overflow-hidden"
      style={{ width: props.frameWidth, height: (props.frameWidth * CANVAS_H) / CANVAS_W }}
    >
      <div
        data-testid="ovl-preview-canvas"
        className="absolute left-0 top-0"
        style={{ width: CANVAS_W, height: CANVAS_H, transform: `scale(${scale})`, transformOrigin: "top left" }}
      >
        <OverlayStage
          // The fixture id names the cell, never a real fixture: `snapshotOnly` means it is never fetched.
          fixtureId={`preview-${design.id}-${props.sportKey}`}
          initial={pinned.snapshot}
          realtime={false}
          snapshotOnly
          {...(stageHostOf(host) !== undefined ? { host: stageHostOf(host)! } : {})}
          sportKey={props.sportKey}
          sides={props.sides}
          startLabel={props.startLabel}
          dict={props.dict}
          decidedTemplates={props.decidedTemplates}
          // R2005: the cell's scene reaches the stage (preview-only prop; the overlay page never sets it).
          sceneOverride={props.scene}
          {...(props.slateMeta ? { slateMeta: props.slateMeta } : {})}
          {...(moment ? { pinnedMoment: moment } : {})}
        />
      </div>
    </div>
  );
}
