// Per-sport overlay group 3 H6/H7 - the "other" design's MOMENT SLABS (carrom, generic): a coloured word block, a line (a side, an offender, a scorer), the figure
// at the right end - BOARD 6 | I. VARGA (queen) | +7, FOUL | A. NG | -1, GAME 2 WON | I. VARGA | 1 - 1, MATCH WON | I. VARGA | 2 - 1, DRAW | 1 - 1. The one
// DRAWING the sports share; each sport reads its own moments into an `OtherSlab` (`carrom/moments.tsx`, `generic/moments.tsx`) and this draws it. Driven by the
// moment rules in `lib/overlay-moments.ts` and the outcome producers (`matchWonMoment`, `matchDrawnMoment`): the design reads the moment the queue put on air and
// DRAWS it; it decides nothing about what airs. Every word is the rule's own `headline` (R62: from the dictionary, in the org's language) - this file holds no literal.
//
// A kind this design has NO LAYOUT for draws its headline alone: the rule's own `line` is free text, and only a layout that has validated what it may carry draws it
// (a goal slab's line is the SCORER'S NAME, R36/R37).
//
// Hookless: the queue's phase arrives as `frame.phase`, reduced motion as `frame.reducedMotion` (one class on the root).
import type { CSSProperties, ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

export type OtherSlabColour = "lime" | "orange";

/** What a slab draws, resolved. Exported for the tests, which read these facts without parsing markup. */
export interface OtherSlab {
  word: string;
  colour: OtherSlabColour;
  /** The line under the word (a side, an offender), or null for none. */
  text: string | null;
  /** The figure at the right end, or null. */
  value: string | null;
  /** The board's queen counted: the mark beside the line. */
  queen: boolean;
  /** MATCH WON / DRAW: the whole slab one colour, the word on ink. */
  big: boolean;
}

/** The moment's kind without the second beat's `.bis`. */
export const baseKindOf = (moment: OverlayMoment): string => moment.kind.replace(/\.bis$/, "");

/** The side the model names the winner, or null: ONLY once the match is decided (`model.led` is the SERVING side while it is not, so a MATCH WON read before
 *  the status says so must not name the server as the winner - never a winner on a guess). */
export function winnerOf(frame: OverlayFrame): 0 | 1 | null {
  if (!frame.model.decided) return null;
  const i = frame.model.sides.findIndex((s) => s.led);
  return i === 0 || i === 1 ? i : null;
}

/** MATCH WON and DRAW, the two outcome slabs (`graphic "matchWon"` / `"matchDrawn"`): a CARD FACE (Batch B) - the moment's headline and the frame's ROW fields only
 *  (the model's sides), never a fold- or window-sourced field, so it keeps its face across a fold fallback. `tallyOf` is the sport's figure: its two sides' figures
 *  with the WINNER first (home first when nobody won), or null where the sport states none. MATCH WON names the winner; DRAW names nobody (no tick, no name). */
export function outcomeSlabOf(frame: OverlayFrame, moment: OverlayMoment, tallyOf: (frame: OverlayFrame, first: 0 | 1) => string | null): OtherSlab | null {
  if (moment.graphic === "matchWon") {
    const winner = winnerOf(frame);
    return { word: moment.headline, colour: "lime", text: winner === null ? null : sideName(frame.model.sides[winner]), value: tallyOf(frame, winner ?? 0), queen: false, big: true };
  }
  if (moment.graphic === "matchDrawn") return { word: moment.headline, colour: "orange", text: null, value: tallyOf(frame, 0), queen: false, big: true };
  return null;
}

function Queen(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" fill="#e11d48" stroke="#fda4af" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="5" fill="none" stroke="#fda4af" strokeWidth="1.2" />
    </svg>
  );
}

function SlabView({ moment, slab, phase }: { moment: OverlayMoment; slab: OtherSlab; phase: OverlayFrame["phase"] }): ReactNode {
  return (
    <div
      data-testid="overlay-moment"
      data-kind={moment.kind}
      data-tone={moment.tone}
      data-phase={phase}
      data-seq={moment.seq}
      className={`ot-slab ot-slab--${slab.colour} ot-slab--${phase}${slab.big ? " ot-slab--big" : ""}${slab.text === null && slab.value === null ? " ot-slab--solo" : ""}`}
    >
      <b data-testid="overlay-moment-word" className="ot-slab-word">
        {slab.word}
      </b>
      {slab.text !== null ? (
        <Fit className="ot-slab-text" testId="overlay-moment-side">
          {slab.text}
        </Fit>
      ) : null}
      {slab.queen ? (
        <span data-testid="overlay-moment-queen" className="ot-slab-queen">
          <Queen />
        </span>
      ) : null}
      {slab.value !== null ? (
        <em data-testid="overlay-moment-score" className="ot-slab-score">
          {slab.value}
        </em>
      ) : null}
    </div>
  );
}

/** The slab's slot: it CLIPS, so a slab slides out from under the box's edge rather than appearing beside it. `slabOf` is the sport's reader. */
export function OtherMomentSlot({ frame, slabOf }: { frame: OverlayFrame; slabOf: (frame: OverlayFrame, moment: OverlayMoment) => OtherSlab }): ReactNode {
  const { onAir, phase } = frame;
  const moment = onAir?.kind === "moment" ? onAir.moment : null;
  return (
    <div data-testid="ovl-moment-slot" className="ovl-moment-slot ot-moment-slot" style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}>
      {moment === null ? null : <SlabView moment={moment} slab={slabOf(frame, moment)} phase={phase} />}
    </div>
  );
}
