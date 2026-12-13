// Which bracket-shaped stages earn a slideshow slide, and whether the shape actually lays out. Pure: shared by the server slide
// builder (`server/slideshow-data.ts`) and its unit tests (a stepladder always lays out: the rung list IS the shape).
//
// Leaf import, not the barrel (Task 11 fix): the barrel breaks `next build` for a client bundle, see bracket-panel.tsx's comment.
import {
  doubleElimBracket,
  pagePlayoffBracket,
  twoSidedBracket,
} from "@seazn/engine/scheduling/bracket-layout";

export const BRACKET_SLIDE_KINDS = new Set(["knockout", "double_elim", "stepladder", "page_playoff"]);

export function bracketSlideLaysOut(
  kind: string,
  refs: { id: string; round_no: number; seq_in_round: number }[],
): boolean {
  if (kind === "double_elim") return doubleElimBracket(refs).ok;
  if (kind === "stepladder") return true;
  if (kind === "page_playoff") return pagePlayoffBracket(refs).ok;
  return twoSidedBracket(refs).ok;
}
