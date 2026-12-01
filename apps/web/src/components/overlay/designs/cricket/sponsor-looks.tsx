// Per-sport overlay T6b (slice 3) — the cricket design's SPONSOR LOOKS (spec §6.5, R10, R11, R21, R23; mock v4 §3 "Sponsors by
// tier", v5 §5 "Long names").
//
// The on-air `sponsor` item is drawn in the look its card's TIER sets:
//   title   → the TITLE BANNER at a MAJOR break (the innings break): a full-width bar, left 0 / bottom 185 / 180 tall, with
//             a TITLE SPONSOR kicker. At a MINOR break a title card is also in the rotation (§6.5) and draws in the GOLD
//             banner's size and slot — the banner slot every banner look shares — STILL WITH the kicker (R76, owner "A",
//             2026-12-01): the full-width banner is the major break's alone, and the title sponsor always reads as the title
//             sponsor. So the kicker follows the card's TIER, never the look; in the gold box it rides the line under the name
//             (`cricket.css`, `.cx-sp-slot--kick`), which keeps the box the declared 142 tall.
//   gold    → the gold banner: left 48 / bottom 192, sized by its content up to the declared banner slot's width (R23).
//   silver  → the lower third: a fixed 648 × 101 box at the same corner.
//   partner → the chip: a fixed 516 × 77 box at the same corner.
// The boxes live in `cricket.css` (`.cx-sp-slot--<look>`) and are pinned against `CRICKET_DESIGN.sponsorSlots` by the
// looks suite; a unit test has no layout, so the browser rows measure them.
//
// WHAT IS MAJOR. The frame carries no break size, so the design reads the break KIND off the airing's own moment id
// (`<seq>:sponsor.<breakKind>`, the grammar's one authority `lib/sponsor-moment-id.ts`) and knows which of cricket's declared
// kinds the engine calls major (`CRICKET_MAJOR_BREAKS`). That one table is pinned against the engine's own declaration
// (`cricket.naturalBreaks`) by the looks suite, so a kind the engine adds fails there by name. Never timing: a hold's length
// says nothing about the break's size here.
//
// WHAT IT DOES NOT DO. It logs no proof-of-play line and writes nothing: those lines are the core's, fired from the moment
// queue's `current` (`sponsorQueueLines`, keyed on the moment id and its phase), never from this design's DOM. The core's
// scene carousel draws its own card in the declared banner slot; this file is only the break card.
//
// A sponsor whose card `frame.faces.plan` does not hold draws NOTHING, not a blank box (Calls R40 rule 3): the core already
// hands a design only cards the plan holds (`onAirOf`), and this is the design's own guard on that invariant.
import type { CSSProperties, ReactNode } from "react";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";
import { breakKindOfMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";

/** Cricket's declared MAJOR break kinds (the engine's `naturalBreaks.kinds`, size "major": the interval between innings).
 *  Pinned against the engine's own declaration by `cricket-sponsor-looks.test.tsx`. */
export const CRICKET_MAJOR_BREAKS: ReadonlySet<string> = new Set(["innings_break"]);

export type SponsorLook = "title" | "gold" | "silver" | "partner";

/** Is the airing a MAJOR break's? Its kind from the moment id, never from how long it holds. A malformed id names no break. */
export function isMajorBreak(momentId: string): boolean {
  const kind = breakKindOfMomentId(momentId);
  return kind !== null && CRICKET_MAJOR_BREAKS.has(kind);
}

/** The look a card draws in (R10, §6.5, R76). The slot style is the planner's own table (`SPONSOR_STYLE_BY_TIER`); only the
 *  title banner's split from the gold one needs the tier and the break's size. A title card at a minor break is the GOLD look
 *  (the gold banner's size and slot); its kicker is `hasKicker`'s, not the look's. */
export function lookOf(card: SponsorCard, major: boolean): SponsorLook {
  switch (SPONSOR_STYLE_BY_TIER[card.tier]) {
    case "banner":
      return card.tier === "title" && major ? "title" : "gold";
    case "lower_third":
      return "silver";
    case "chip":
      return "partner";
  }
}

/** R76: the TITLE SPONSOR kicker belongs to the title TIER — at every break, in whichever look the card draws. The title sponsor
 *  always reads as the title sponsor; no other tier ever carries the word. */
export const hasKicker = (card: SponsorCard): boolean => card.tier === "title";

/** A logo-less sponsor gets its name's first letter on a plate — never a broken-image box on a broadcast. The same rule as
 *  `SponsorCardView`'s (`sponsor-card.tsx`), which does not export it; the looks suite compares the two on odd names. */
const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? "").toUpperCase();

export function CricketSponsor({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "sponsor") return null;
  const card = onAir.card;
  // Calls R40 rule 3: a card the plan does not hold is never drawn (the core's `onAirOf` already refuses one; this is the
  // design's own guard on that invariant, and nothing replaces it with a blank box).
  if (!(frame.faces.plan?.cards.some((c) => c.id === card.id) ?? false)) return null;
  const look = lookOf(card, isMajorBreak(onAir.momentId));
  const kicker = hasKicker(card);
  const style = SPONSOR_STYLE_BY_TIER[card.tier];
  const link = sponsorShortLinkText(card.shortCode);
  return (
    // Keyed on the airing, so the next card mounts afresh and its entry plays; `cx-phase-*` folds the shell out (the cards').
    <div
      key={onAir.momentId}
      data-testid="ovl-sponsor-slot"
      data-slot={style}
      className={`cx-sp-slot cx-sp-slot--${look}${kicker ? " cx-sp-slot--kick" : ""} cx-phase-${phase}`}
      style={{ "--cx-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      <div data-testid="ovl-sponsor-card" data-style={style} data-tier={card.tier} data-phase={phase} data-look={look} className="cx-sp">
        {card.logoUrl ? (
          // A sponsor's logo URL is any https host the organiser uploaded to; decorative, the name beside it says who it is.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="ovl-sponsor-logo cx-sp-logo" src={card.logoUrl} alt="" />
        ) : (
          <span className="ovl-sponsor-mono cx-sp-mono" aria-hidden="true">
            {initialOf(card.name)}
          </span>
        )}
        <div className="cx-sp-text">
          {kicker ? (
            <small data-testid="cricket-sponsor-kicker" className="cx-sp-kick">
              {msg("overlay.sponsor.titleSponsor")}
            </small>
          ) : null}
          {/* FIT measures the fractional widths (`Fit`'s `exact`): the rounded `scrollWidth` lets a line up to a pixel over its box read as
              fitting, and the browser then ellipsises its last letters with room left to shrink. */}
          <Fit className={`cx-sp-name-${look}`} testId="cricket-sponsor-name" exact>
            {card.name}
          </Fit>
          {link !== null ? (
            <span data-testid="ovl-sponsor-link" className="ovl-sponsor-link cx-sp-link">
              {link}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
