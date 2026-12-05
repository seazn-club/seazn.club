"use client";

// The Overlay preview card (per-sport overlay plan T7; spec 2026-11-29 R26; mock 2026-11-29_stream-menu-overlay-preview).
// ONE card, mounted on exactly two surfaces and never a third: the match panel's OBS overlay tab, and the org's Streaming
// page. It REPLACES the Broadcast bar / Corner bug picker: a sport has one design now (R1), so there is nothing to choose,
// nothing to save and no request — the card only SHOWS what the design draws, which is why it holds no `fetch`, no `apiV1`
// and no saved state.
//
//  - Six chips (a radiogroup), each a scene and a state of the match: Live, Break, Starting soon, Reconnecting, Result and
//    Stream ended. `PREVIEW_CHIPS` is the one declared table; the frame is the REAL stage (`OverlayPreview`) fed the
//    gallery's own snapshots (real engine folds, `gallerySnapshots`) — never a picture, never a typed payload.
//  - Break steps through the items the sport's design draws at a break, in `design.breakOrder`, ONE at a time and looping
//    (R11: never two at once). `prefers-reduced-motion` holds the first. The over card comes from the producer the live
//    stream uses (`endOfOverMoment`), the sponsor from the planner's own plan (`gallerySponsorPlan`, which the gallery pins
//    its cells with); the title sponsor's lockup rides every chip, as on air.
//  - The frame's host is `browser` on the OBS tab and `phone` on the club page, over a fixed stand-in camera (a CSS
//    gradient): the see-through scenes read as see-through, and Reconnecting carries the score line on both (R20, R28) — in every
//    sport's own frame, the core's stale-score marker (groups 1-2 G10), since no design draws a centred card for a stale feed.
//  - Keyboard: the chip group is ONE tab stop (the checked chip is tabbable); the arrows and Home/End move and select,
//    wrapping — the WAI-ARIA radio group pattern, moved here from the picker it replaces.
//  - Layout: chips are 44 px tall on a phone and 36 from 768, and WRAP onto a second row below 768 — never a sideways rail
//    (so the clipping scan has nothing to exempt, AGENTS.md class 23). The frame's width is MEASURED, never typed: the
//    card's content width below 768, 560 px from 768, left-aligned.
//  - ONE footer line, by surface (I5-6), handed in as a prop: the card never decides which surface it is on.
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { gallerySponsorPlan, type PreviewStateKind } from "@/components/overlay/gallery-matrix";
import { designFor } from "@/components/overlay/designs";
import type { BreakItemKind } from "@/components/overlay/designs/types";
import { OverlayPreview } from "@/components/overlay/overlay-preview";
import type { SceneId } from "@/components/overlay/overlay-scenes";
import type { OverlayHost } from "@/components/overlay/live/overlay-live-transport";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import Link from "@/components/ui/console-link";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { BREAK_CARD_HOLD_MS, breakCardMoment } from "@/lib/overlay-break-card";
import { CLOSED_OVER_BASELINE_NONE, endOfOverMoment } from "@/lib/overlay-end-of-over";
import type { OverlayMsg, OverlaySideInput } from "@/lib/overlay-model";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { routes } from "@/lib/routes";
import { decidedOutcomeTemplates, sportLabel } from "@/lib/scoring-vocab";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";

/** One sport's states, as the gallery draws them — before the match, during it and after it — plus an ABANDONED fixture (WBR I2): the
 *  Stream ended chip's, the one `final` picture a phone or a browser source can reach on a match that is not decided. */
export type OverlayPreviewStates = Record<PreviewStateKind, OverlayLiveData>;

/** The chip ids, in R26's order. */
export const PREVIEW_CHIP_IDS = ["live", "break", "starting", "reconnecting", "result", "ended"] as const;
export type PreviewChipId = (typeof PREVIEW_CHIP_IDS)[number];

interface PreviewChip {
  id: PreviewChipId;
  /** `ui` namespace; 4 locales. */
  labelKey: string;
  /** Which of the sport's gallery states the frame draws. */
  state: PreviewStateKind;
  /** The scene the stage is held in. `live` is NO scene (the card layer); the rest are the compositor's scenes. */
  scene: SceneId;
}

/** R26's chip → frame table, the ONE declaration: live → state `live`, scene `live`; break → `live` plus the design's break
 *  items; starting → `warming`, scene `starting`; reconnecting → `live`, scene `reconnecting` (the host's line, R28); result →
 *  `ended` (Result A); ended → `abandoned`, scene `final` (Stream ended, mock cms29c01 §5c). The card draws what a viewer on a
 *  phone or a browser source can actually reach: those hosts cannot tell when the stream stops, so `overlayPhaseFor` gives them
 *  `final` only on an ENDED slate, 60 s after the Result card (R17) — a match that is decided (the Result chip's own picture, to
 *  the pixel, in every sport) or one that was abandoned, which `sceneFor("final", "ended")` draws as the Result card with no
 *  result. The compositor's undecided "Stream ended" card (case b) is never reached on these hosts, so it has no chip here (a
 *  live match on `final` was this chip's picture before WBR I2, and no viewer ever saw it). The scene id `final` stays — it is
 *  `data-scene` on every host — and its LABEL is the chip's name. */
export const PREVIEW_CHIPS: readonly PreviewChip[] = [
  { id: "live", labelKey: "stream.scene.live", state: "live", scene: "live" },
  { id: "break", labelKey: "stream.scene.break", state: "live", scene: "live" },
  { id: "starting", labelKey: "stream.scene.starting", state: "warming", scene: "starting" },
  { id: "reconnecting", labelKey: "stream.scene.reconnecting", state: "live", scene: "reconnecting" },
  { id: "result", labelKey: "stream.scene.result", state: "ended", scene: "live" },
  { id: "ended", labelKey: "stream.scene.ended", state: "abandoned", scene: "final" },
];

/** A frame's width before it has been measured (a server render, or the first paint). The box clips it, and the first
 *  observation replaces it with the box's own width. */
export const FRAME_FALLBACK_W_PX = 240;
/** From 768 the frame is this wide (the mock's §1–3), left-aligned; below it, the card's content width. */
export const FRAME_MD_MAX_W_PX = 560;
/** The stand-in camera the see-through scenes read against (a fixed CSS gradient, the picker's own). */
const STAND_IN_CAMERA = "linear-gradient(180deg, #3d7a3a, #2e6a2d)";

/**
 * WAI-ARIA radio group keys: the arrows move AND select, wrapping at both ends; Home/End jump to the ends; any other key
 * is the browser's (so Tab still leaves the group). `index` is the checked radio's (-1: none checked, as the first is
 * then the tab stop). Null: not a key the group handles. Pure, so it is testable without a DOM.
 */
export function radioIndexForKey(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  const at = index < 0 ? 0 : index;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return index < 0 ? 0 : (at + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return index < 0 ? count - 1 : (at - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** The group's key handler: picks the radio the key lands on and moves DOM focus to it — focus must follow the
 *  selection, or the ring stays on a radio that is no longer checked while another carries `tabIndex` 0. */
export function radioGroupKeys(index: number, count: number, pick: (next: number) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const next = radioIndexForKey(e.key, index, count);
    if (next === null) return;
    e.preventDefault();
    pick(next);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
}

/** The frame box's measured content width — a callback ref, so the observer follows the node that exists. */
function useBoxWidth(): [(el: HTMLElement | null) => (() => void) | undefined, number | null] {
  const [w, setW] = useState<number | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box && box.width > 0) setW(Math.floor(box.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** One item of a break, as the stage draws it: the over card or the break card (a pinned moment) or the sponsor (a pinned plan). */
type BreakStep =
  | { kind: "over-card"; moment: OverlayMoment; holdMs: number }
  | { kind: "break-card"; moment: OverlayMoment; holdMs: number }
  | { kind: "sponsor"; plan: NonNullable<SponsorPlan>; cardId: string; holdMs: number };

/** The break's sponsor: the first on-stream card that is NOT the title sponsor — the title already rides every chip as its
 *  lockup — or the title card when it is all there is. Cards arrive in tier order (the card source's), so this is the top
 *  of the rotation the lockup leaves free. Null with no card on stream. */
export function breakSponsorOf(cards: readonly SponsorCard[]): SponsorCard | null {
  return cards.find((c) => c.tier !== "title") ?? cards[0] ?? null;
}

/** The items the sport's design draws at a break, in ITS order (`design.breakOrder`), each once. The innings card is a
 *  different break's; an item with nothing to show (no closed over, no sponsor on stream) is left out. */
function breakStepsOf(args: {
  sportKey: string;
  live: OverlayLiveData;
  /** The match at its first carded break (`PreviewStateKind` "break"): the window the break card's producer reads. */
  breakLive: OverlayLiveData;
  sponsors: readonly SponsorCard[];
  msg: OverlayMsg;
}): BreakStep[] {
  const design = designFor(args.sportKey);
  const out: BreakStep[] = [];
  const card = breakSponsorOf(args.sponsors);
  for (const kind of design.breakOrder satisfies readonly BreakItemKind[]) {
    if (kind === "over-card") {
      const moment = endOfOverMoment({
        closed: args.live.lastClosedOver,
        since: CLOSED_OVER_BASELINE_NONE,
        msg: args.msg,
        holdMs: design.overCard.holdMs,
        beats: design.overCard.beats,
      })?.[0];
      if (moment !== undefined) out.push({ kind, moment, holdMs: design.overCard.holdMs });
    } else if (kind === "break-card") {
      // Groups 1-2 G4b: the break card of the clock-and-goal design, from the REAL producer over the window of the match at its first
      // carded break. A design that cards no break (`breakCards` empty) raises none; a sport whose break state is its live one holds none.
      const moment = breakCardMoment({ recent: args.breakLive.recent, baselineSeq: 0, breakCards: design.breakCards, msg: args.msg })[0];
      if (moment !== undefined) out.push({ kind, moment, holdMs: moment.holdMs ?? BREAK_CARD_HOLD_MS });
    } else if (kind === "sponsor" && card !== null) {
      // The planner's own airing for this card, in the look its tier gives (`SPONSOR_STYLE_BY_TIER`); the plan then carries
      // the REAL cards, so the card draws in its own tier's look and the title lockup rides it as on air.
      const planned = gallerySponsorPlan(SPONSOR_STYLE_BY_TIER[card.tier], card.id, args.sponsors);
      const airing = planned?.airings[0];
      // `gallerySponsorPlan` refuses by name when the planner airs nothing for a styled card, so this is its own guard's echo.
      if (planned === null || airing === undefined) throw new Error(`overlay preview: the planner aired nothing for ${card.id}`);
      out.push({ kind, plan: { airings: planned.airings, cards: [...args.sponsors] }, cardId: card.id, holdMs: airing.holdMs });
    }
  }
  return out;
}

export interface OverlayPreviewCardProps {
  sportKey: string;
  /** The sport's three states (`gallerySnapshots`). */
  states: OverlayPreviewStates;
  sides: [OverlaySideInput, OverlaySideInput];
  startLabel: string | null;
  /** The overlay's own dictionary slice (`overlayDictOf`). */
  dict: Record<string, string>;
  /** The sponsors the Break and the lockup draw — the org's real on-stream ones, or the club page's made-up four. */
  sponsors: readonly SponsorCard[];
  /** The host whose picture this draws: `browser` on the OBS tab, `phone` on the club page. */
  host: Extract<OverlayHost, "browser" | "phone">;
  /** The ONE footer line the surface owns (I5-6): the match panel's sponsors hint, or the club page's sample note. */
  footer: ReactNode;
  /** Scopes the DOM ids (two cards on one page never share one). */
  idPrefix: string;
}

export function OverlayPreviewCard(p: OverlayPreviewCardProps) {
  const msg = useMsg();
  const reduced = usePrefersReducedMotion();
  const [chip, setChip] = useState<PreviewChipId>(PREVIEW_CHIPS[0]!.id);
  const [step, setStep] = useState(0);
  const [boxRef, boxW] = useBoxWidth();
  const overlayMsg: OverlayMsg = useCallback((key, vars) => t(p.dict, key, vars), [p.dict]);

  const def = PREVIEW_CHIPS.find((c) => c.id === chip)!;
  const chipAt = PREVIEW_CHIPS.findIndex((c) => c.id === chip);
  const live = p.states.live;
  const steps = useMemo(
    () => breakStepsOf({ sportKey: p.sportKey, live, breakLive: p.states.break, sponsors: p.sponsors, msg: overlayMsg }),
    [p.sportKey, live, p.states.break, p.sponsors, overlayMsg],
  );
  // The plan every non-sponsor frame carries: the cards, no airing — what a real stream's snapshot holds between breaks, so
  // the title lockup is on and the scenes' carousel has its cards. With nobody on stream there is no plan at all.
  const carousel = useMemo(
    () => (p.sponsors.length === 0 ? null : gallerySponsorPlan(null, p.sponsors[0]!.id, p.sponsors)),
    [p.sponsors],
  );
  // Break: one item at a time, each for its declared hold, looping; reduced motion holds the first.
  const current = chip === "break" && steps.length > 0 ? steps[step % steps.length]! : null;
  // The break card is drawn over the match AT its break (the engine's own half-time / end of a quarter, with its clock word and
  // score); every other item, and every other chip, over the chip's own state.
  const stateOf = current?.kind === "break-card" ? "break" : def.state;
  const baseState = p.states[stateOf];
  const snapshot = useMemo<OverlayLiveData>(
    () => (carousel === null ? baseState : { ...baseState, sponsorPlan: carousel }),
    [baseState, carousel],
  );
  useEffect(() => {
    if (chip !== "break" || steps.length < 2 || reduced) return;
    const at = steps[step % steps.length]!;
    const timer = setTimeout(() => setStep((i) => (i + 1) % steps.length), at.holdMs);
    return () => clearTimeout(timer);
  }, [chip, step, steps, reduced]);

  const pick = (id: PreviewChipId) => {
    setChip(id);
    setStep(0);
  };
  const design = designFor(p.sportKey);
  const titleId = `${p.idPrefix}-title`;
  const chipLabel = msg(def.labelKey as MessageKey);
  return (
    <div role="group" aria-labelledby={titleId} data-testid="overlay-preview-card" data-design={design.id} className="min-w-0">
      <p id={titleId} className="text-sm font-medium text-slate-800">
        {msg("stream.overlayPreview.title")}
      </p>
      <p data-testid="overlay-preview-design" className="mt-0.5 text-xs text-slate-600">
        {msg("stream.overlayPreview.design", { sport: sportLabel(p.sportKey, msg) })}
      </p>
      <div
        role="radiogroup"
        aria-label={msg("stream.overlayPreview.scenes")}
        data-testid="overlay-preview-chips"
        onKeyDown={radioGroupKeys(chipAt, PREVIEW_CHIPS.length, (i) => pick(PREVIEW_CHIPS[i]!.id))}
        className="mt-2 flex min-w-0 flex-wrap gap-1 rounded-lg bg-slate-100 p-1 md:w-fit"
      >
        {PREVIEW_CHIPS.map((c, i) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={chip === c.id}
            tabIndex={i === (chipAt < 0 ? 0 : chipAt) ? 0 : -1}
            data-testid={`overlay-preview-chip-${c.id}`}
            onClick={() => pick(c.id)}
            className={`min-h-11 min-w-11 rounded-md px-3 text-xs font-medium leading-tight md:min-h-9 ${
              chip === c.id ? "bg-white text-purple-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {msg(c.labelKey as MessageKey)}
          </button>
        ))}
      </div>
      <div
        ref={boxRef}
        role="img"
        aria-label={msg("stream.overlayPreview.frame", { scene: chipLabel })}
        data-testid="overlay-preview-frame"
        data-chip={chip}
        data-host={p.host}
        data-step={current?.kind ?? ""}
        className="mt-3 block w-full min-w-0 overflow-hidden rounded-md md:max-w-[560px]"
        style={{ aspectRatio: "1920 / 1080", background: STAND_IN_CAMERA }}
      >
        <OverlayPreview
          // A new stage per chip and per break item: what is on the frame is exactly that chip's state, never the last one's.
          key={`${chip}:${current?.kind ?? "-"}`}
          sportKey={p.sportKey}
          scene={def.scene}
          snapshot={snapshot}
          sides={p.sides}
          startLabel={p.startLabel}
          dict={p.dict}
          decidedTemplates={decidedOutcomeTemplates(msg, p.sportKey)}
          host={p.host}
          frameWidth={boxW ?? FRAME_FALLBACK_W_PX}
          {...(current?.kind === "over-card" || current?.kind === "break-card" ? { moment: current.moment } : {})}
          {...(current?.kind === "sponsor" ? { sponsor: { plan: current.plan, cardId: current.cardId } } : {})}
        />
      </div>
      <div className="mt-3 min-w-0 text-xs text-slate-600">{p.footer}</div>
    </div>
  );
}

/** The `{link}` slot of a sentence, filled by an element — a locale may put it anywhere, so the slot is found in the
 *  translated text itself. */
function withLink(text: string, link: ReactNode): ReactNode[] {
  return text.split(/(\{link\})/).map((part, i) => (part === "{link}" ? <span key={i}>{link}</span> : part));
}

/** The match panel's footer (I5-6): where the Break's sponsor comes from, linking to the org's Sponsors page — or, with
 *  nobody ticked onto the stream, the line that says to add one. */
export function SponsorsHint({ orgSlug, hasSponsors }: { orgSlug: string; hasSponsors: boolean }) {
  const msg = useMsg();
  const link = (
    <Link
      href={routes.orgSponsors(orgSlug)}
      data-testid="overlay-preview-sponsors-link"
      className="font-medium text-purple-700 underline underline-offset-2"
    >
      {msg("stream.overlayPreview.sponsorsLink")}
    </Link>
  );
  return (
    <p data-testid="overlay-preview-sponsors" data-has-sponsors={hasSponsors ? "yes" : "no"}>
      {withLink(msg(hasSponsors ? "stream.overlayPreview.sponsors" : "stream.overlayPreview.noSponsors"), link)}
    </p>
  );
}

/** The club page's footer (I5-6): the match and its sponsors are made up, and the line says so. */
export function SampleNote() {
  const msg = useMsg();
  return <p data-testid="overlay-preview-sample">{msg("streaming.club.preview.sample")}</p>;
}
