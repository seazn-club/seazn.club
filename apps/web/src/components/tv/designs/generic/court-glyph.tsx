// The generic design's playing surface: a sport-NEUTRAL court, a plain rectangle with its halfway line and centre circle. A sport's
// own design draws its own surface (badminton's lines, a pitch, a ground); the generic design is what an unknown sport and every
// sport without a design of its own gets, so it draws no line a sport would have to answer for. The same 134 by 61 box every
// design's surface fits, so a sport's design swaps its glyph in without moving a figure.
import type { ReactElement } from "react";

/** A playing surface as a screen draws it: into the 134 by 61 box, in the class the screen gives it (the board's court, the wall cell's, the
 *  between-matches screens' ghost). A sport's design passes its own to the shared screens, which place and size it the same way. */
export type CourtDrawing = (p: { className: string }) => ReactElement;

export function CourtGlyph({ className }: { className: string }): ReactElement {
  return (
    <svg className={className} viewBox="0 0 134 61" aria-hidden="true" focusable="false">
      <rect x=".3" y=".3" width="133.4" height="60.4" rx="1.4" />
      <line x1="67" x2="67" y1="0" y2="61" />
      <circle cx="67" cy="30.5" r="8.4" />
    </svg>
  );
}
