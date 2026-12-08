// How wide a side's name is in em, so a screen can shrink it to fit instead of cutting it. A neutral home (the hall TV designs and
// the slideshow both read it): the slideshow may not import the TV tree (the scoring-QR isolation, `components/tv/__tests__`).
// Moved verbatim from `components/tv/designs/shared/names.ts` (2026-12-08).

/** A character's advance in em of the TV's face, rounded up from Chrome's measure of Archivo at weight 700 (2026-12-07; the names'
 *  other weights and the condensed width are narrower). */
function advance(ch: string): number {
  if (ch === " ") return 0.2;
  if (/[ijlI'’ł!|]/.test(ch)) return 0.31;
  if (/[frt.,:;\-()[\]/]/.test(ch)) return 0.39;
  if (/[mMW@%]/.test(ch)) return 0.98;
  if (ch === "w" || ch === "&") return 0.81;
  if (/[\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)) return 1.3;
  if (/\p{Lu}/u.test(ch)) return 0.77;
  return 0.62;
}

/** The name's width on one line, in em. Never zero: the sheet divides by it. */
export function nameEm(name: string): number {
  let em = 0;
  for (const ch of name) em += advance(ch);
  return Math.max(1, Math.round(em * 100) / 100);
}
