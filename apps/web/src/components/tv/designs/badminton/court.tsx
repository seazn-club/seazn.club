// Badminton's playing surface (hall TV Task 5): the doubles court with its singles and service lines, the same 134 by 61 box every
// design's surface fits (the court at ten units to the metre, 13.40 m by 6.10 m). Drawn from the Laws of Badminton, Appendix 1, and the
// numbers are the owner-signed mock's `bcourt` symbol; `__tests__/badminton-design.test.tsx` rebuilds every line from the Laws in metres.
//
//   boundary         the doubles court (the outer rectangle; the half-unit inset keeps its stroke inside the box)
//   singles lines    0.46 m inside each doubles sideline (y 4.6 and 56.4), running the full length
//   short service    1.98 m either side of the net (x 47.2 and 86.8), across the full width
//   long service     the DOUBLES long service line, 0.76 m inside each back boundary (x 7.6 and 126.4)
//   centre lines     the half-way line of the width, from each back boundary to its short service line (y 30.5)
//   the net          x 67, drawn heavier
//
// One drawing serves singles and doubles: the singles court is inside the same lines (its back boundary is the outer rectangle's end,
// its sidelines the singles lines), which is why the serving dot rests where both courts agree (`serve.ts`, `badminton.css`).
import type { ReactElement } from "react";
import type { CourtDrawing } from "../generic/court-glyph";

export const BadmintonCourt: CourtDrawing = ({ className }: { className: string }): ReactElement => (
  <svg className={className} data-court="badminton" viewBox="0 0 134 61" aria-hidden="true" focusable="false">
    <rect x=".3" y=".3" width="133.4" height="60.4" />
    <line x1="0" x2="134" y1="4.6" y2="4.6" />
    <line x1="0" x2="134" y1="56.4" y2="56.4" />
    <line x1="47.2" x2="47.2" y1="0" y2="61" />
    <line x1="86.8" x2="86.8" y1="0" y2="61" />
    <line x1="7.6" x2="7.6" y1="0" y2="61" />
    <line x1="126.4" x2="126.4" y1="0" y2="61" />
    <line x1="0" x2="47.2" y1="30.5" y2="30.5" />
    <line x1="86.8" x2="134" y1="30.5" y2="30.5" />
    <line x1="67" x2="67" y1="0" y2="61" strokeWidth="1.6" />
  </svg>
);
