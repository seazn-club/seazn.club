// Groups 1-2 G4b — the clock-and-goal design's SPONSOR LOOKS: how a break's sponsor draws after its card (R11, R21, §6.5).
//
//   title sponsor at a MAJOR break → the TITLE BANNER (mock `.ttl`): the plate, a caption "TITLE SPONSOR · HALF-TIME" (C12 — the tier
//                                    and the break, in ONE key with the break's word as its own element), the sponsor's name large
//                                    and apart, the short link; left 48, top 198, content-sized up to 1440 wide (R23).
//   every other card               → T4's shared card (`SponsorCardView`) in the declared slot for its style: gold banner 1200 × 142,
//                                    silver lower third 1000 × 120, partner chip 560 × 96 (`sponsor-slots.ts` says why those, not the
//                                    plan's cricket sizes). The title tier at a MINOR break (the goal's
//                                    `after_goal` rotation) is a banner-style card like any other.
// WHAT IS MAJOR: the break the airing's own moment id names (`<seq>:sponsor.<breakKind>`, `lib/sponsor-moment-id.ts`), read against the
// kinds this design draws a break CARD for — every kind the engine declares major for these sports (`CLOCK_GOAL_BREAK_CARDS`; the
// engine's own sizes pin it in `cards.test.tsx`). Never timing: a hold's length says nothing about the break's size.
//
// A sponsor whose card `frame.faces.plan` does not hold draws NOTHING (the core already hands a design only cards the plan holds; this
// is the design's own guard on that invariant). Writes nothing, logs nothing: proof of play is the core's.
import type { ReactNode } from "react";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";
import { breakKindOfMomentId } from "@/lib/sponsor-moment-id";
import { SponsorCardView } from "../../sponsor-card";
import { Fit } from "../cricket/fit";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import type { OverlayFrame } from "../types";
import { CLOCK_GOAL_BREAK_CARDS } from "./break-cards";
import { SPONSOR_SLOTS } from "./sponsor-slots";

/** One literal key per MAJOR break kind a group 1 design cards (C12): the dictionary gate scans for literals, never a template. */
export const BREAK_CAPTION_KEYS: Readonly<Record<string, string>> = {
  half_time: "overlay.breakCaption.half_time",
  period_end: "overlay.breakCaption.period_end",
  quarter_end: "overlay.breakCaption.quarter_end",
  shootout_break: "overlay.breakCaption.shootout_break",
};

/** The caption of the title banner at `breakKind`: "{tier} · {break}", or null when the kind has no caption word. */
export function titleCaptionOf(breakKind: string, msg: OverlayFrame["msg"]): string | null {
  if (!Object.hasOwn(BREAK_CAPTION_KEYS, breakKind)) return null;
  return msg("overlay.sponsor.atBreak", { tier: msg("overlay.sponsor.titleSponsor"), break: msg(BREAK_CAPTION_KEYS[breakKind]!) });
}

/** A logo-less sponsor gets its name's first letter on a plate — the same rule as `SponsorCardView`'s (which does not export it). */
const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? "").toUpperCase();

/** Is the airing a MAJOR break's — a kind this sport's design draws a card for? */
export function isMajorBreakOf(sportKey: string, momentId: string): boolean {
  const kind = breakKindOfMomentId(momentId);
  return kind !== null && Object.hasOwn(CLOCK_GOAL_BREAK_CARDS, sportKey) && CLOCK_GOAL_BREAK_CARDS[sportKey]!.includes(kind);
}

export function ClockGoalSponsor({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "sponsor") return null;
  const card = onAir.card;
  if (!(frame.faces.plan?.cards.some((c) => c.id === card.id) ?? false)) return null;
  const breakKind = breakKindOfMomentId(onAir.momentId);
  const caption = card.tier === "title" && breakKind !== null && isMajorBreakOf(frame.sportKey, onAir.momentId) ? titleCaptionOf(breakKind, msg) : null;
  if (caption !== null) {
    const link = sponsorShortLinkText(card.shortCode);
    return (
      <div key={onAir.momentId} data-testid="ovl-sponsor-slot" data-slot="banner" data-look="title" className={`cg-tb cg-tb--${phase}`}>
        <div data-testid="ovl-sponsor-card" data-style="banner" data-tier="title" data-phase={phase} className="cg-tb-card">
          {card.logoUrl ? (
            // A sponsor's logo URL is any https host the organiser uploaded to; decorative, the name beside it says who it is.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="cg-tb-logo" src={card.logoUrl} alt="" />
          ) : (
            <span className="cg-tb-mono" aria-hidden="true">
              {initialOf(card.name)}
            </span>
          )}
          <div className="cg-tb-text">
            <small data-testid="ovl-sponsor-caption" className="cg-tb-caption">
              {caption}
            </small>
            <Fit className="cg-tb-name" testId="ovl-sponsor-name">
              {card.name}
            </Fit>
            {link !== null ? (
              <span data-testid="ovl-sponsor-link" className="cg-tb-link">
                {link}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );
  }
  // A break's sponsor, in the declared slot for its look (R4 S7); the slot clips so the card slides out from under its edge.
  return (
    <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot cg-bslot" style={sponsorSlotVars(SPONSOR_SLOTS[onAir.style])}>
      <SponsorCardView card={onAir.card} style={onAir.style} phase={phase} />
    </div>
  );
}
