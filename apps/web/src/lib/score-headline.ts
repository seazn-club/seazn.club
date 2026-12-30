// The device page's LED headline (device-score-pad.tsx's header), laid out in unbreakable runs. A headline is " · "
// groups ("1 — 0 · 21-18 (16-12)": sets won, then the open game), and a group may name both sides apart with " — ". A
// group is drawn whole, never broken inside (a number split across lines is unreadable), and lines break only between
// groups.
//
// Except a group too long for one line on the narrowest phone (sign-off qmc14a, quick match cricket, 2026-11-14): a
// cricket headline is the two innings, "10/0 (1) — 9/0 (1)", one group of 18 characters, which at the LED size ran off
// the header card at 320 and 390. Such a group is drawn as one run per side, the side dash kept on the left, so the line
// may break between the two sides and nowhere else. A group that fits stays one run, so a set-score sport's header is
// exactly as before.
//
// And a list of sets that is too long, "4–2, 0–3, 3–0, 0–3, 3–0" (table tennis and volleyball play five) or, in tennis,
// "7–6(5) 4–6 6–3 3–6 [10–7]": one run per set, so the line may break between two sets and never in one. The cut is at the
// space, which both lists have. A comma stays with the set on its left.

const GROUP = " · ";
const SIDES = " — ";
const SETS = " ";

/** The longest group drawn as one run: the characters of the LED's monospace numerals (about 0.6em each at 8.5vw, so
 *  27.2px at 320) that fit the header card's text box on a 320px phone (320 less the page's 16px gutters and the card's
 *  12px padding each side: 264px). A longer group splits at its side dash, or between its sets. */
export const LED_ONE_LINE_CHARS = 16;

/** `text` as it is when it fits a line, else cut at each `mark`, which stays at the end of every part but the last. */
function cut(text: string, mark: string): string[] {
  if (text.length <= LED_ONE_LINE_CHARS) return [text];
  const parts = text.split(mark);
  return parts.map((part, i) => (i < parts.length - 1 ? `${part}${mark.trimEnd()}` : part));
}

/** The headline's groups, each as its runs: one run for a group that fits a line, else one per side with the side dash
 *  kept at the end of every run but the last, and a side that is still too long one per set in the same way. Joined back
 *  (runs by a space, groups by " · ") they are the headline exactly. */
export function headlineRuns(headline: string): string[][] {
  return headline.split(GROUP).map((group) => cut(group, SIDES).flatMap((side) => cut(side, SETS)));
}
