// Groups 1-2 G5b — the set design's SPONSOR LOOK at a break (R11, R21, §6.5): the same two looks the clock-and-goal design draws, in this
// design's corner.
//
//   title sponsor at a MAJOR break → the TITLE BANNER (`shared/title-banner.tsx`, the plate, the caption "TITLE SPONSOR · SET BREAK", the
//                                    sponsor's name large and apart, the link): content-sized up to 1440, R23 fit on the name;
//   every other card               → T4's shared card (`SponsorCardView`) in the declared slot for its style (`sponsorSlotsOf`, the design's
//                                    own): the gold banner in a 1200 x 142 break slot ARRANGED IN ONE ROW (`set-cards.css`, the same
//                                    arrangement `clock-goal.css` gives it, G4b review I-B: the core's column form is ~455 px tall and
//                                    clipped to its plate), the silver lower third 1000 x 120 and the partner chip 560 x 96 as the core draws them.
//
// WHAT IS MAJOR is the engine's declaration, never timing: `SET_MAJOR_BREAKS` names, per sport, the kind its `naturalBreaks` declares
// `major` (`break-mapping.test.ts` holds the table to the engine's own sizes), read against the break the airing's own moment id names
// (`<seq>:sponsor.<breakKind>`, `lib/sponsor-moment-id.ts`). The set sports card MINOR kinds too (a change of ends, an interval, a timeout),
// so unlike the clock-and-goal design "a kind this design cards" is not "major".
//
// A sponsor whose card `frame.faces.plan` does not hold draws NOTHING (the core already hands a design only cards the plan holds; this is the
// design's own guard on that invariant). Writes nothing, logs nothing: proof of play is the core's.
import type { ReactNode } from "react";
import { breakKindOfMomentId } from "@/lib/sponsor-moment-id";
import { SponsorCardView } from "../../sponsor-card";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import { TitleBanner } from "../shared/title-banner";
import type { OverlayFrame, SportDesign } from "../types";

/** The break kind each set sport's engine declares MAJOR (`module.naturalBreaks.kinds`, size `major`): its set or game end. */
export const SET_MAJOR_BREAKS: Readonly<Record<string, readonly string[]>> = {
  tennis: ["set_end"],
  badminton: ["game_end"],
  tabletennis: ["game_end"],
  volleyball: ["set_end"],
};

/** One literal key per MAJOR break kind a set design cards (C12): the dictionary gate scans for literals, never a template. */
export const SET_BREAK_CAPTION_KEYS: Readonly<Record<string, string>> = {
  set_end: "overlay.breakCaption.set_end",
  game_end: "overlay.breakCaption.game_end",
};

/** The caption of the title banner at `breakKind`: "{tier} · {break}", or null when the kind has no caption word. */
export function setTitleCaptionOf(breakKind: string, msg: OverlayFrame["msg"]): string | null {
  if (!Object.hasOwn(SET_BREAK_CAPTION_KEYS, breakKind)) return null;
  return msg("overlay.sponsor.atBreak", { tier: msg("overlay.sponsor.titleSponsor"), break: msg(SET_BREAK_CAPTION_KEYS[breakKind]!) });
}

/** Is the airing a MAJOR break's of THIS sport — the engine's declared major kind? */
export function isMajorSetBreak(sportKey: string, momentId: string): boolean {
  const kind = breakKindOfMomentId(momentId);
  return kind !== null && Object.hasOwn(SET_MAJOR_BREAKS, sportKey) && SET_MAJOR_BREAKS[sportKey]!.includes(kind);
}

export function SetSponsor({ frame, slots }: { frame: OverlayFrame; slots: SportDesign["sponsorSlots"] }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "sponsor") return null;
  const card = onAir.card;
  if (!(frame.faces.plan?.cards.some((c) => c.id === card.id) ?? false)) return null;
  const breakKind = breakKindOfMomentId(onAir.momentId);
  const caption = card.tier === "title" && breakKind !== null && isMajorSetBreak(frame.sportKey, onAir.momentId) ? setTitleCaptionOf(breakKind, msg) : null;
  if (caption !== null) return <TitleBanner key={onAir.momentId} prefix="st" card={card} caption={caption} phase={phase} />;
  // A break's sponsor, in the declared slot for its look (R4 S7); the slot clips so the card slides out from under its edge.
  return (
    <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot st-bslot" style={sponsorSlotVars(slots[onAir.style])}>
      <SponsorCardView card={onAir.card} style={onAir.style} phase={phase} />
    </div>
  );
}
