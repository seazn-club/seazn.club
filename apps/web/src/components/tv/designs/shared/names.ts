// How wide a side's name is, so a TV sheet can shrink it to fit instead of cutting it (owner defect, 2026-12-07). Pure and total; no DOM
// is measured. The sheet divides the room a name has by its width in em and clamps the result between a floor and the design's own size
// (`generic.css`), so an estimate that is a little over draws a little small, and one that is under cuts the name: it rounds up.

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

/** A pair's players, one to a line when the name cannot sit on one: the product writes a pair "A / B" (the rotating formats) or "A & B",
 *  and the separator stays with the first, so the name still reads as it was written. A name with no spaced separator, or with nobody on
 *  one side of it, is one line. */
export function playerLines(name: string): string[] {
  // The captured separators land at the odd places. (No lookbehind: an older TV browser cannot parse one.)
  const bits = name.split(/ +([/&]) +/);
  if (bits.some((b) => b === "")) return [name];
  const lines: string[] = [];
  for (let i = 0; i < bits.length; i += 2) lines.push(i + 1 < bits.length ? `${bits[i]} ${bits[i + 1]}` : bits[i]!);
  return lines;
}

/** The widest line a name needs where it may take two: a pair's longer player; else the longest word, or a little over half the name
 *  when its words would not otherwise fit in two lines. */
export function twoLineEm(name: string): number {
  const players = playerLines(name);
  if (players.length > 1) return Math.max(...players.map(nameEm));
  return Math.max(...name.split(/\s+/).map(nameEm), Math.round(nameEm(name) * 55) / 100);
}

/** What half of the up-next row holds, in em, at that screen's own size: the sheet's half-row of words (36cqw) over its size (5.6cqw),
 *  the condensed face taking about 1.15 times the estimate's room. */
export const HALF_ROW_EM = 7.35;

/** The up-next row: two names side by side at one size. While each fits its half, the halves stay even (`share` null) and the size is
 *  the screen's own. When one needs more, it takes what the other leaves: each side needs its whole name if that fits a half, else its
 *  longest line; `share` is the left side's part of the row and `em` half of what the two need together, which is what the sheet divides
 *  a half-row by. */
export function versusFit(a: string, b: string): { em: number; share: number | null } {
  const need = (name: string): number => (nameEm(name) <= HALF_ROW_EM ? nameEm(name) : twoLineEm(name));
  const left = need(a);
  const right = need(b);
  if (Math.max(left, right) <= HALF_ROW_EM) return { em: Math.max(left, right), share: null };
  return { em: Math.round((left + right) * 50) / 100, share: Math.round((left / (left + right)) * 1000) / 1000 };
}
