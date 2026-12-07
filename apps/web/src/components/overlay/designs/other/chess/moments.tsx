// Per-sport overlay group 3 H8 - the chess SLAB: the ONE end moment chess airs (C3, R46; chess lists no outcome producer, so MATCH WON and DRAW the producer never stage - P18). The
// rule `boardgame.result` (`lib/overlay-moments.ts`, H5) decides what airs and in which words; this file draws what it raised.
//
//   a decisive result : lime. The word is the METHOD's ("CHECKMATE"), the line the winner (R44: initial + surname), the figures the engine's two lines, home first ("1 – 0").
//                       With no method the rule's headline IS the engine's score text ("1 — 0"): the slab then draws the name alone and does not repeat the figures;
//   a draw            : orange, the caution tone - nobody won. The word is DRAW, the line the drawn method's ("THREEFOLD REPETITION"), the figures "½ – ½". A game sent to a
//                       tie-break airs the same one slab (R46); the tie-break's own decision raises none.
//
// The figures are the frame's ROWS (the model's two lines), never a fold- or window-sourced field, so the slab keeps its face across a fold fallback. A kind this design has no
// layout for draws its headline alone (`slab.tsx`).
import { CHESS_METHOD_KEYS, type OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayFrame } from "../../types";
import { baseKindOf, type OtherSlab } from "../slab";
import { NO_FIGURE } from "./rows";

/** The two sides' lines as the slab's figure, home first, or null where the engine states no figure for both. */
function figuresOf(frame: OverlayFrame): string | null {
  const [a, b] = frame.model.sides;
  const lines = [a, b].map((s) => (s.sub === undefined ? s.big : `${s.big} ${s.sub}`));
  return lines.every((l) => l !== "" && l !== "—" && l !== NO_FIGURE) ? `${lines[0]} – ${lines[1]}` : null;
}

export function chessSlabOf(frame: OverlayFrame, moment: OverlayMoment): OtherSlab {
  if (baseKindOf(moment) !== "result") return { word: moment.headline, colour: "lime", text: null, value: null, queen: false, big: false };
  const { msg } = frame;
  // The headline is a WORD (a method's, or DRAW) unless the rule had no method and put the engine's score text there: only a word is followed by the figures.
  const drawWord = msg("overlay.moment.draw");
  const isWord = moment.headline === drawWord || Object.values(CHESS_METHOD_KEYS).some((key) => msg(key) === moment.headline);
  return {
    word: moment.headline,
    colour: moment.tone === "caution" ? "orange" : "lime",
    text: moment.line ?? null,
    value: isWord ? figuresOf(frame) : null,
    queen: false,
    big: false,
  };
}
