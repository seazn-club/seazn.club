// A minimal TrueType reader: the advance widths of the house face (Barlow Condensed, `assets/fonts/`), so a test can size a word
// the way the browser lays it out - glyph advances at a font size plus the letter-spacing per code point - without a browser.
// The overlay is a fixed 1920 canvas whose words are set in this face (`font-family: var(--font-barlow)`), so these numbers are
// the page's own, not an estimate. Only the BMP `cmap` (format 4) and `hmtx` are read: Latin text, which is all the cell draws.
//
// Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FONTS = join(dirname(fileURLToPath(import.meta.url)), "../../../../../../assets/fonts");

export interface Face {
  /** The advance width of `text` set at `size` px with `letterSpacing` px after every code point (the CSS `letter-spacing`). */
  width(text: string, size: number, letterSpacing: number): number;
  /** The code points of `text` the face has no glyph for (a fallback face would set them, and this reader cannot measure that). */
  missing(text: string): string[];
  /** The height of a line set at `size` px with `line-height: normal` - the face's own ascent + descent + line gap (`hhea`). */
  lineHeightNormal(size: number): number;
  /** The height of a capital (and a lining digit) set at `size` px: `OS/2` `sCapHeight` - what a score digit's glyph occupies of its cell. */
  capHeight(size: number): number;
  /** The face asks for its typographic (`OS/2` typo) metrics (fsSelection bit 7), so every platform's `normal` is the `hhea` one measured here. */
  useTypoMetrics: boolean;
}

export function loadFace(file: string): Face {
  const b = readFileSync(join(FONTS, file));
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = dv.getUint16(4);
  const tables: Record<string, { off: number; len: number }> = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    tables[String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!)] = { off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) };
  }
  const upm = dv.getUint16(tables.head!.off + 18);
  const numHMetrics = dv.getUint16(tables.hhea!.off + 34);
  const hhea = tables.hhea!.off;
  const lineBox = (dv.getInt16(hhea + 4) - dv.getInt16(hhea + 6) + dv.getInt16(hhea + 8)) / upm;
  const os2 = tables["OS/2"]!.off;
  const useTypoMetrics = (dv.getUint16(os2 + 62) & 128) !== 0;
  // `sCapHeight` exists from `OS/2` version 2 (offset 88): a named premise, never a silent 0.
  if (dv.getUint16(os2) < 2) throw new Error(`premise: ${file} has an OS/2 table of version 2 or later (sCapHeight)`);
  const capHeightEm = dv.getInt16(os2 + 88) / upm;
  const advance = (glyph: number): number => dv.getUint16(tables.hmtx!.off + 4 * Math.min(glyph, numHMetrics - 1));
  const cmap = tables.cmap!.off;
  const subtables = dv.getUint16(cmap + 2);
  let sub = -1;
  for (let i = 0; i < subtables; i++) {
    const platform = dv.getUint16(cmap + 4 + i * 8);
    const offset = dv.getUint32(cmap + 8 + i * 8);
    if (dv.getUint16(cmap + offset) === 4 && (platform === 3 || platform === 0)) sub = cmap + offset;
  }
  if (sub < 0) throw new Error(`premise: ${file} has a format 4 cmap`);
  const segX2 = dv.getUint16(sub + 6);
  const segments = segX2 / 2;
  const endO = sub + 14;
  const startO = endO + segX2 + 2;
  const deltaO = startO + segX2;
  const rangeO = deltaO + segX2;
  const glyphOf = (cp: number): number => {
    for (let s = 0; s < segments; s++) {
      if (cp > dv.getUint16(endO + 2 * s)) continue;
      if (cp < dv.getUint16(startO + 2 * s)) return 0;
      const delta = dv.getInt16(deltaO + 2 * s);
      const rangeOffset = dv.getUint16(rangeO + 2 * s);
      if (rangeOffset === 0) return (cp + delta) & 0xffff;
      const g = dv.getUint16(rangeO + 2 * s + rangeOffset + 2 * (cp - dv.getUint16(startO + 2 * s)));
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
  return {
    width: (text, size, letterSpacing) => Array.from(text).reduce((w, ch) => w + (advance(glyphOf(ch.codePointAt(0)!)) / upm) * size + letterSpacing, 0),
    missing: (text) => Array.from(text).filter((ch) => glyphOf(ch.codePointAt(0)!) === 0),
    lineHeightNormal: (size) => lineBox * size,
    capHeight: (size) => capHeightEm * size,
    useTypoMetrics,
  };
}

/** Barlow Condensed Bold: the weight the clock cell (700) and the slab words (800 -> the heaviest the page loads) are set in. */
export const barlowBold: Face = loadFace("BarlowCondensed-Bold.ttf");

/** Barlow Condensed SemiBold: the weight the break card's cell labels (600) are set in. */
export const barlowSemiBold: Face = loadFace("BarlowCondensed-SemiBold.ttf");
