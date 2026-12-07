"use client";
// The staff overlay gallery's grid (R2007; spec 2026-10-15 §4.8). One `OverlayPreview` per cell — the same render the
// organiser's picker uses — over a checkerboard, so the overlay's transparency reads as transparency. Every cell
// carries its coordinates and its sport's design's declared geometry as data attributes: the gallery e2e reads them to
// check the text floor, the safe area and the sponsor slots against the rendered page.
import Link from "@/components/ui/console-link";
import { t } from "@/lib/i18n-runtime";
import { momentsFor, sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import type { SponsorStyle } from "@/lib/sponsor-plan";
import { overlaySideCodes, type OverlayMsg, type OverlaySideInput } from "@/lib/overlay-model";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import type { DecidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OverlayPreview } from "@/components/overlay/overlay-preview";
import { OVERLAY_SCENES } from "@/components/overlay/overlay-scenes";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { designFor } from "@/components/overlay/designs";
import {
  breakCardSampleId,
  GALLERY_CARD_SAMPLES,
  GALLERY_MOMENT_SAMPLES,
  GALLERY_SIDE_VARIANTS,
  GALLERY_SPONSOR_CARDS,
  GALLERY_SPONSOR_WITNESS_ID,
  GALLERY_STATE_SAMPLES,
  gallerySponsorPlan,
  type GalleryCardKind,
  type GalleryCell,
  type GallerySideVariantId,
  type GallerySnapshotKind,
  type GalleryStateKind,
} from "@/components/overlay/gallery-matrix";
import { SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { galleryCardMoment } from "@/components/overlay/gallery-cards";
import { GALLERY_ALL_SPORTS } from "./gallery-stress";

export type GalleryFrame = "full" | "844" | "390";

export interface OverlayGalleryProps {
  cells: GalleryCell[];
  snapshots: Record<string, Record<GallerySnapshotKind, OverlayLiveData>>;
  /** T8: the state each card sample is drawn from, keyed by sample id (`galleryCardSnapshots`). */
  cardSnapshots: Record<string, OverlayLiveData>;
  /** G7: the state each state sample is drawn from, keyed by sample id (`galleryStateSnapshots`). */
  stateSnapshots: Record<string, OverlayLiveData>;
  /** Keyed `${status}:${sportKey}`. */
  variantSnapshots: Record<string, OverlayLiveData>;
  sides: [OverlaySideInput, OverlaySideInput];
  slateMeta: { competition: string; stage: string };
  startLabel: string | null;
  publicDict: Record<string, string>;
  uiDict: Record<string, string>;
  decidedTemplates: DecidedOutcomeTemplates;
  sport: string | null;
  frame: GalleryFrame;
  frameWidth: number;
}

/** R4 S7: the caption for each sponsor look. */
const SPONSOR_SLOT_LABEL: Readonly<Record<SponsorStyle, string>> = {
  lower_third: "admin.overlayGallery.sponsorSlot.lowerThird",
  banner: "admin.overlayGallery.sponsorSlot.banner",
  chip: "admin.overlayGallery.sponsorSlot.chip",
};

/** T8: the caption for each card a design can draw. */
const CARD_LABEL: Readonly<Record<GalleryCardKind, string>> = {
  "over-card": "admin.overlayGallery.card.overCard",
  "batter-card": "admin.overlayGallery.card.batterCard",
  "innings-card": "admin.overlayGallery.card.inningsCard",
  toss: "admin.overlayGallery.card.toss",
  "break-card": "admin.overlayGallery.card.breakCard",
};

/** G7: the caption for each state a cell can draw (an `interval` adds its break kind). */
const STATE_LABEL: Readonly<Record<GalleryStateKind, string>> = {
  interval: "admin.overlayGallery.state.interval",
  "shootout-running": "admin.overlayGallery.state.shootoutRunning",
  "shootout-sudden-death": "admin.overlayGallery.state.shootoutSuddenDeath",
  "shootout-decided": "admin.overlayGallery.state.shootoutDecided",
  suspension: "admin.overlayGallery.state.suspension",
  "power-play": "admin.overlayGallery.state.powerPlay",
  tiebreak: "admin.overlayGallery.state.tiebreak",
  deuce: "admin.overlayGallery.state.deuce",
  advantage: "admin.overlayGallery.state.advantage",
  "match-won": "admin.overlayGallery.state.matchWon",
  "match-won-away": "admin.overlayGallery.state.matchWonAway",
  "match-won-shootout": "admin.overlayGallery.state.matchWonShootout",
  draw: "admin.overlayGallery.state.draw",
  credited: "admin.overlayGallery.state.credited",
  "black-home": "admin.overlayGallery.state.blackHome",
  "method-decisive": "admin.overlayGallery.state.methodDecisive",
  "method-drawn": "admin.overlayGallery.state.methodDrawn",
  "method-none": "admin.overlayGallery.state.methodNone",
  "tiebreak-pending": "admin.overlayGallery.state.tiebreakPending",
  "tiebreak-decided": "admin.overlayGallery.state.tiebreakDecided",
  "extra-board": "admin.overlayGallery.state.extraBoard",
  tally: "admin.overlayGallery.state.tally",
  "win-loss": "admin.overlayGallery.state.winLoss",
  "win-loss-decided": "admin.overlayGallery.state.winLossDecided",
};

/** G7: the caption for each side variant. */
const SIDE_VARIANT_LABEL: Readonly<Record<GallerySideVariantId, string>> = {
  "long-names": "admin.overlayGallery.sides.longNames",
  "label-8cp": "admin.overlayGallery.sides.label8cp",
  "label-code": "admin.overlayGallery.sides.labelCode",
  "masked-youth": "admin.overlayGallery.sides.maskedYouth",
  "label-pair": "admin.overlayGallery.sides.labelPair",
};

/** The sides a cell draws: its side variant's own pair, or the gallery's (stress mode's) pair. Refused by name when a variant id is unknown. */
function sidesOf(cell: GalleryCell, props: OverlayGalleryProps): OverlayGalleryProps["sides"] {
  if (cell.sideVariant === null) return props.sides;
  const variant = GALLERY_SIDE_VARIANTS.find((v) => v.id === cell.sideVariant);
  if (variant === undefined) throw new Error(`overlay gallery: no side variant ${cell.sideVariant}`);
  return [{ ...variant.sides[0] }, { ...variant.sides[1] }];
}

const FRAME_LABEL: Readonly<Record<GalleryFrame, string>> = {
  full: "admin.overlayGallery.frameFull",
  "844": "admin.overlayGallery.framePhoneLandscape",
  "390": "admin.overlayGallery.framePhonePortrait",
};

/** The data a cell renders. A cell whose key finds no snapshot, or a moment sample that raises no slab, is refused by
 *  name: a cell is never drawn from the wrong data, and a blank cell would read as a template defect. */
function cellData(
  cell: GalleryCell,
  props: OverlayGalleryProps,
  msg: OverlayMsg,
): { snapshot: OverlayLiveData; moment: OverlayMoment | undefined } {
  const sides = sidesOf(cell, props);
  // A card cell reads its own state (`cardSnapshots`): the innings break and the pre-ball toss are in no snapshot kind.
  const snapshot =
    cell.cardSampleId !== null
      ? props.cardSnapshots[cell.cardSampleId]
      : cell.stateSampleId !== null
        ? props.stateSnapshots[cell.stateSampleId]
        : cell.sponsorBreakKind !== null
          ? props.cardSnapshots[breakCardSampleId(cell.sportKey, cell.sponsorBreakKind)]
          : cell.resultStatus !== null
        ? props.variantSnapshots[`${cell.resultStatus}:${cell.sportKey}`]
        : props.snapshots[cell.sportKey]?.[cell.snapshot];
  if (snapshot === undefined) throw new Error(`overlay gallery: no snapshot for cell ${cell.key}`);
  // T8: a card cell pins the moment the stage's own producer raises over its state (`galleryCardMoment`), in the design's beat.
  if (cell.cardSampleId !== null) {
    const sample = GALLERY_CARD_SAMPLES.find((s) => s.id === cell.cardSampleId);
    if (sample === undefined) throw new Error(`overlay gallery: no card sample ${cell.cardSampleId}`);
    const moment = galleryCardMoment(sample, snapshot, {
      msg,
      sideNames: [sides[0].name, sides[1].name],
      overCard: designFor(cell.sportKey).overCard,
      breakCards: designFor(cell.sportKey).breakCards,
    });
    if (moment === null) throw new Error(`overlay gallery: sample ${sample.id} raises no card`);
    return { snapshot, moment };
  }
  // G7: a state cell is the sport's own scripted ledger. MATCH WON is staged by the stage's own producer over the decided snapshot (the slab a page
  // open at the decision airs); every other state is the snapshot alone — its tracker, countdown, clock reading or Result card.
  if (cell.stateSampleId !== null) {
    const sample = GALLERY_STATE_SAMPLES.find((x) => x.id === cell.stateSampleId);
    if (sample === undefined) throw new Error(`overlay gallery: no state sample ${cell.stateSampleId}`);
    if (sample.kind === "match-won" || sample.kind === "match-won-away" || sample.kind === "match-won-shootout") {
      const moment = matchWonMoment({ live: snapshot, baselineSeq: 0, departed: false, msg });
      if (moment === null) throw new Error(`overlay gallery: sample ${sample.id} raises no MATCH WON`);
      return { snapshot, moment };
    }
    return { snapshot, moment: undefined };
  }
  // G7: a sponsor-at-break cell is the REAL planner's airing for the tier's look at the break's own kind, over the match standing at that break; the
  // title banner's caption (C12) rides that kind (the airing's moment id), never the break's size, so none is passed.
  if (cell.sponsorTier !== null && cell.sponsorBreakKind !== null) {
    const plan = gallerySponsorPlan(SPONSOR_STYLE_BY_TIER[cell.sponsorTier], undefined, undefined, {
      tier: cell.sponsorTier,
      breakKind: cell.sponsorBreakKind,
    });
    const moment = sponsorMoments(plan)[0];
    if (moment === undefined) throw new Error(`overlay gallery: no sponsor moment for cell ${cell.key}`);
    return { snapshot: { ...snapshot, sponsorPlan: plan }, moment };
  }
  // T8: the lockup cell is the live frame with the title sponsor's plan and no airing — the lockup alone.
  if (cell.lockup) return { snapshot: { ...snapshot, sponsorPlan: gallerySponsorPlan(null) }, moment: undefined };
  // R4 S7: a sponsor cell pins the card the REAL planner airs in that slot; a carousel cell carries the cards only, and
  // the stage's carousel shows them. Both on the cell's own snapshot, so the scene and the scorebug are the real ones.
  if (cell.sponsorSlot !== null) {
    const plan = gallerySponsorPlan(cell.sponsorSlot, cell.sponsorCard ?? undefined);
    const moment = sponsorMoments(plan)[0];
    if (moment === undefined) throw new Error(`overlay gallery: no sponsor moment for cell ${cell.key}`);
    return { snapshot: { ...snapshot, sponsorPlan: plan }, moment };
  }
  if (cell.carousel) return { snapshot: { ...snapshot, sponsorPlan: gallerySponsorPlan(null) }, moment: undefined };
  if (cell.momentSampleId === null) return { snapshot, moment: undefined };
  const sample = GALLERY_MOMENT_SAMPLES.find((s) => s.id === cell.momentSampleId);
  if (sample === undefined) throw new Error(`overlay gallery: no moment sample ${cell.momentSampleId}`);
  // The REAL derivation, over the stage's own side codes (the pair, `overlaySideCodes`): the slab a broadcast would
  // raise for this event.
  const codes = overlaySideCodes(props.sides);
  const moment = momentsFor(sample.sportKey, [sample.event], sample.event.seq - 1, msg, codes)[0];
  if (moment === undefined) throw new Error(`overlay gallery: sample ${sample.id} raises no moment`);
  return { snapshot, moment };
}

/**
 * Which side a cell's decided-result sentence names — its outcome's winner, when the result templates word it (a
 * credited result reads the forfeit copy instead, which the stress mode does not force). Read off the cell's SNAPSHOT —
 * the fold's own outcome — never off the overlay model the cell renders: gallery check 4c counts the Result cards the
 * forced sentence must reach by it, and reads the code of THAT side, so a short rung naming the wrong side reds.
 */
function decidedWinnerIndex(snapshot: OverlayLiveData, sides: OverlayGalleryProps["sides"]): 0 | 1 | null {
  const outcome = snapshot.outcome as { kind?: unknown; winner?: unknown } | null | undefined;
  if (!outcome || (outcome.kind !== "win" && outcome.kind !== "award") || typeof outcome.winner !== "string") return null;
  if (forfeitTag(outcome, NO_LEDGER, { home_entrant_id: sides[0].id, away_entrant_id: sides[1].id }) !== null) return null;
  const at = sides.findIndex((s) => s.id === outcome.winner);
  return at === 0 || at === 1 ? at : null;
}

/** Which face a sponsor cell's card shows — what gallery check 9 holds it to: `full` (a logo and a short link), `plain`
 *  (the monogram, no link), `witness` (a full face whose name cannot fit the slot: cut, cleanly), or "" off the sponsor
 *  cells. */
function sponsorFaceOf(cell: GalleryCell): "full" | "plain" | "witness" | "" {
  const c = GALLERY_SPONSOR_CARDS.find((x) => x.id === cell.sponsorCard);
  if (c === undefined) return "";
  if (c.id === GALLERY_SPONSOR_WITNESS_ID) return "witness";
  return c.logoUrl !== null && c.shortCode !== undefined ? "full" : "plain";
}

function cellState(cell: GalleryCell, ui: Record<string, string>, moment: OverlayMoment | undefined): string {
  if (cell.sponsorSlot !== null) {
    const slot = t(ui, SPONSOR_SLOT_LABEL[cell.sponsorSlot]);
    // The plain face (fix round 1, m3): the card with no logo and no short code. The witness (round 2): the longest name.
    const face = sponsorFaceOf(cell);
    if (face === "plain") return t(ui, "admin.overlayGallery.sponsorCardPlain", { slot });
    if (face === "witness") return t(ui, "admin.overlayGallery.sponsorCardLongest", { slot });
    return t(ui, "admin.overlayGallery.sponsorCard", { slot });
  }
  if (cell.carousel) return t(ui, "admin.overlayGallery.sponsorCarousel");
  if (cell.sponsorTier !== null && cell.sponsorBreakKind !== null) {
    return t(ui, "admin.overlayGallery.sponsorBreak", { tier: cell.sponsorTier, kind: cell.sponsorBreakKind.replace(/_/g, " ") });
  }
  if (cell.stateSampleId !== null) {
    const sample = GALLERY_STATE_SAMPLES.find((x) => x.id === cell.stateSampleId);
    if (sample === undefined) throw new Error(`overlay gallery: no state sample ${cell.stateSampleId}`);
    return t(ui, STATE_LABEL[sample.kind], { kind: (sample.breakKind ?? "").replace(/_/g, " ") });
  }
  if (cell.sideVariant !== null) return t(ui, SIDE_VARIANT_LABEL[cell.sideVariant]);
  if (cell.lockup) return t(ui, "admin.overlayGallery.lockup");
  if (cell.cardSampleId !== null) {
    const sample = GALLERY_CARD_SAMPLES.find((s) => s.id === cell.cardSampleId);
    if (sample === undefined) throw new Error(`overlay gallery: no card sample ${cell.cardSampleId}`);
    if (sample.kind === "break-card" && sample.breakKind !== undefined) {
      return t(ui, "admin.overlayGallery.card.breakCardKind", { kind: sample.breakKind.replace(/_/g, " ") });
    }
    return t(ui, CARD_LABEL[sample.kind]);
  }
  if (cell.resultStatus !== null) return t(ui, `score.status.${cell.resultStatus}`);
  if (moment !== undefined) return `${t(ui, "admin.overlayGallery.moments")}: ${moment.headline}`;
  return t(ui, `admin.overlayGallery.snapshot.${cell.snapshot}`);
}

export function OverlayGallery(props: OverlayGalleryProps) {
  const ui = props.uiDict;
  const msg: OverlayMsg = (key, vars) => t(props.publicDict, key, vars);
  const href = (over: { sport?: string | null; frame?: GalleryFrame }) => {
    const sport = over.sport === undefined ? props.sport : over.sport;
    const frame = over.frame ?? props.frame;
    const q = new URLSearchParams();
    // Every sport is asked for by name (`all`): no `sport` at all is the default sport (`resolveGallerySports`).
    q.set("sport", sport ?? GALLERY_ALL_SPORTS);
    if (frame !== "full") q.set("frame", frame);
    const s = q.toString();
    return `/admin/overlay-gallery?${s}`;
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 ${
      active
        ? "border-purple-400 bg-purple-900/60 text-white"
        : "border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white"
    }`;
  // One section per sport, cells in the matrix's own order within it.
  const sports = OVERLAY_SPORT_KEYS.filter((s) => props.cells.some((c) => c.sportKey === s));

  return (
    <div data-testid="overlay-gallery" data-cell-count={props.cells.length} className="space-y-8">
      <div className="space-y-4">
        <h1 className="text-xl font-bold text-white">{t(ui, "admin.overlayGallery.title")}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-16 text-slate-400">{t(ui, "admin.overlayGallery.sport")}</span>
          <Link href={href({ sport: null })} className={chip(props.sport === null)} aria-current={props.sport === null ? "page" : undefined}>
            {t(ui, "admin.overlayGallery.allSports")}
          </Link>
          {OVERLAY_SPORT_KEYS.map((s) => (
            <Link key={s} href={href({ sport: s })} className={chip(props.sport === s)} aria-current={props.sport === s ? "page" : undefined}>
              {t(ui, `sport.${s}`)}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-16 text-slate-400">{t(ui, "admin.overlayGallery.frame")}</span>
          {(Object.keys(FRAME_LABEL) as GalleryFrame[]).map((f) => (
            <Link key={f} href={href({ frame: f })} className={chip(props.frame === f)} aria-current={props.frame === f ? "page" : undefined}>
              {t(ui, FRAME_LABEL[f])}
            </Link>
          ))}
        </div>
      </div>

      {sports.map((sport) => (
        <section key={sport} className="space-y-3" aria-labelledby={`gallery-${sport}`}>
          <h2 id={`gallery-${sport}`} className="border-b border-slate-800 pb-1 text-base font-semibold text-white">
            {t(ui, `sport.${sport}`)}
          </h2>
          <div
            className="grid gap-x-6 gap-y-5"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${props.frameWidth}px, max-content))` }}
          >
            {props.cells
              .filter((cell) => cell.sportKey === sport)
              .map((cell) => {
                const def = designFor(cell.sportKey);
                if (def.id !== cell.designId) throw new Error(`overlay gallery: ${cell.key} names design ${cell.designId}, ${cell.sportKey} draws ${def.id}`);
                const { snapshot, moment } = cellData(cell, props, msg);
                const scene = OVERLAY_SCENES.find((s) => s.id === cell.scene);
                const sides = sidesOf(cell, props);
                const winner = decidedWinnerIndex(snapshot, sides);
                return (
                  <figure
                    key={cell.key}
                    data-gallery-cell={cell.key}
                    data-design={cell.designId}
                    data-sport={cell.sportKey}
                    data-scene={cell.scene}
                    data-snapshot={cell.snapshot}
                    data-moment={cell.momentSampleId ?? ""}
                    data-result-status={cell.resultStatus ?? ""}
                    data-result-winner={winner ?? ""}
                    data-safe-area={JSON.stringify(def.sceneCardSafeArea)}
                    data-sponsor-slot={cell.sponsorSlot ?? ""}
                    data-sponsor-card={cell.sponsorCard ?? ""}
                    data-sponsor-face={sponsorFaceOf(cell)}
                    data-sponsor-carousel={cell.carousel ? "1" : ""}
                    data-gallery-card={GALLERY_CARD_SAMPLES.find((s) => s.id === cell.cardSampleId)?.kind ?? ""}
                    data-lockup={cell.lockup ? "1" : ""}
                    data-state={cell.stateSampleId === null ? "" : (GALLERY_STATE_SAMPLES.find((x) => x.id === cell.stateSampleId)?.kind ?? "")}
                    data-side-variant={cell.sideVariant ?? ""}
                    data-sponsor-tier={cell.sponsorTier ?? ""}
                    data-break-kind={cell.sponsorBreakKind ?? GALLERY_STATE_SAMPLES.find((x) => x.id === cell.stateSampleId)?.breakKind ?? GALLERY_CARD_SAMPLES.find((x) => x.id === cell.cardSampleId)?.breakKind ?? ""}
                    data-sponsor-slots={JSON.stringify(def.sponsorSlots)}
                    className="m-0 space-y-1.5"
                  >
                    <figcaption className="flex flex-wrap items-baseline gap-x-3 text-sm">
                      <span className="font-semibold text-white">{cellState(cell, ui, moment)}</span>
                      {/* "Scene: Live", never a bare "Live" beside the snapshot's own "Live" (review, PR #974): the
                          snapshot's state and the scene are two axes, and the caption must say which is which. */}
                      {scene && (
                        <span className="text-xs text-slate-500">
                          {t(ui, "admin.overlayGallery.sceneCaption", { scene: t(ui, scene.labelKey) })}
                        </span>
                      )}
                    </figcaption>
                    <div
                      className="w-fit rounded-sm ring-1 ring-slate-700"
                      style={{
                        // Transparency must read as transparency: the overlay paints only its own boxes.
                        // The house palette's own slate-700/800 (Tailwind theme tokens), not hex copies of them.
                        background:
                          "repeating-conic-gradient(var(--color-slate-700) 0% 25%, var(--color-slate-800) 0% 50%) 0 0 / 24px 24px",
                      }}
                    >
                      <OverlayPreview
                        sportKey={cell.sportKey}
                        scene={cell.scene}
                        snapshot={snapshot}
                        sides={sides}
                        slateMeta={props.slateMeta}
                        startLabel={props.startLabel}
                        dict={props.publicDict}
                        decidedTemplates={props.decidedTemplates}
                        frameWidth={props.frameWidth}
                        {...(moment ? { moment } : {})}
                      />
                    </div>
                  </figure>
                );
              })}
          </div>
        </section>
      ))}
    </div>
  );
}
