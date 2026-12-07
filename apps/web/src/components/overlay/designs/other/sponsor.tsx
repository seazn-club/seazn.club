// Per-sport overlay group 3 H6/H9 - a break's SPONSOR in the "other" design's declared slot for its look (R4 S7): T4's shared card (`SponsorCardView`), the slot clipping so
// the card slides out from under its edge; and, for the TITLE sponsor at a MAJOR break, the title banner (`shared/title-banner.tsx`, the plate, the caption "TITLE SPONSOR . GAME
// BREAK", the sponsor's name large and apart, the link) the two group 1-2 designs draw too. Carrom declares two natural breaks (H9: `board_end` minor, `game_end` major);
// chess and generic declare none, so the only sponsor a page of THEIR design airs is one a plan names in a slot; the slot is the contract's.
//
// WHAT IS MAJOR is the engine's declaration, never timing: `OTHER_MAJOR_BREAKS` names, per sport, the kind its `naturalBreaks` declares `major` (`carrom-cards.test.tsx` holds
// the table to the engine's own sizes), read against the break the airing's own moment id names (`<seq>:sponsor.<breakKind>`, `lib/sponsor-moment-id.ts`) - the same read the set
// design takes (`set/sponsor-look.tsx`).
//
// A sponsor whose card `frame.faces.plan` does not hold draws NOTHING (the core already hands a design only cards the plan holds; this is the design's own guard on that
// invariant). Writes nothing, logs nothing: proof of play is the core's.
import type { ReactNode } from "react";
import { breakKindOfMomentId } from "@/lib/sponsor-moment-id";
import { SponsorCardView } from "../../sponsor-card";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import { TitleBanner } from "../shared/title-banner";
import type { OverlayFrame, SportDesign } from "../types";

/** The break kind each "other" sport's engine declares MAJOR (`module.naturalBreaks.kinds`, size `major`): carrom's game end. Chess and generic declare no natural break. */
export const OTHER_MAJOR_BREAKS: Readonly<Record<string, readonly string[]>> = {
  carrom: ["game_end"],
};

/** One literal key per MAJOR break kind this design captions (C12): the dictionary gate scans for literals, never a template. */
export const OTHER_BREAK_CAPTION_KEYS: Readonly<Record<string, string>> = {
  game_end: "overlay.breakCaption.game_end",
};

/** The caption of the title banner at `breakKind`: "{tier} . {break}", or null when the kind has no caption word. */
export function otherTitleCaptionOf(breakKind: string, msg: OverlayFrame["msg"]): string | null {
  if (!Object.hasOwn(OTHER_BREAK_CAPTION_KEYS, breakKind)) return null;
  return msg("overlay.sponsor.atBreak", { tier: msg("overlay.sponsor.titleSponsor"), break: msg(OTHER_BREAK_CAPTION_KEYS[breakKind]!) });
}

/** Is the airing a MAJOR break's of THIS sport - the engine's declared major kind? */
export function isMajorOtherBreak(sportKey: string, momentId: string): boolean {
  const kind = breakKindOfMomentId(momentId);
  return kind !== null && Object.hasOwn(OTHER_MAJOR_BREAKS, sportKey) && OTHER_MAJOR_BREAKS[sportKey]!.includes(kind);
}

export function OtherSponsor({ frame, slots }: { frame: OverlayFrame; slots: SportDesign["sponsorSlots"] }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "sponsor") return null;
  const card = onAir.card;
  if (!(frame.faces.plan?.cards.some((c) => c.id === card.id) ?? false)) return null;
  const breakKind = breakKindOfMomentId(onAir.momentId);
  const caption = card.tier === "title" && breakKind !== null && isMajorOtherBreak(frame.sportKey, onAir.momentId) ? otherTitleCaptionOf(breakKind, msg) : null;
  if (caption !== null) return <TitleBanner key={onAir.momentId} prefix="ot" card={card} caption={caption} phase={phase} />;
  return (
    <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot ot-bslot" style={sponsorSlotVars(slots[onAir.style])}>
      <SponsorCardView card={card} style={onAir.style} phase={phase} />
    </div>
  );
}
