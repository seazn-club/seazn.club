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
  /** The face's ascent and descent at `size` px (`hhea`, which the typo metrics equal here): where a line's baseline sits is
   *  `(lineHeight - (ascent + descent)) / 2 + ascent` from the line's top, so where a digit's ink sits in a cell is computable. */
  ascent(size: number): number;
  descent(size: number): number;
  /** The vertical extent of the ten digits' INK at `size` px, over every digit's outline as the page draws it (the tabular forms): `above` is how far
   *  the highest digit rises over the baseline (the 8's top, a touch over the capitals' 700) and `below` how far the lowest drops under it (the 0's
   *  overshoot). `OS/2` `sCapHeight` is the flat digits' height, so a guard that spends its room on it alone lets a round digit's curve through. */
  digitInk(size: number): { above: number; below: number };
  /** The advance of ONE digit set TABULAR - what `font-variant-numeric: tabular-nums` (on `.st` and `.cg`) turns the figures into, via the
   *  `tnum` feature of `GSUB`. Every digit has the same width then, asserted here (a face whose tabular digits differ is a named premise). */
  tabularDigitWidth(size: number): number;
  /** The face asks for its typographic (`OS/2` typo) metrics (fsSelection bit 7), so every platform's `normal` is the `hhea` one measured here. */
  useTypoMetrics: boolean;
}

export function loadFace(file: string, dir: string = FONTS): Face {
  const b = readFileSync(join(dir, file));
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
  // The `tnum` feature: the glyphs a single-substitution lookup (GSUB type 1, or type 7's extension of one) turns into their tabular forms.
  const tabularOf = (): Map<number, number> => {
    const gsub = tables.GSUB?.off;
    if (gsub === undefined) throw new Error(`premise: ${file} has a GSUB table (the tnum feature)`);
    const featureList = gsub + dv.getUint16(gsub + 6);
    const lookupList = gsub + dv.getUint16(gsub + 8);
    const coverage = (o: number): number[] => {
      if (dv.getUint16(o) === 1) return Array.from({ length: dv.getUint16(o + 2) }, (_, i) => dv.getUint16(o + 4 + 2 * i));
      const out: number[] = [];
      for (let i = 0; i < dv.getUint16(o + 2); i++) for (let g = dv.getUint16(o + 4 + 6 * i); g <= dv.getUint16(o + 6 + 6 * i); g++) out.push(g);
      return out;
    };
    const lookups = new Set<number>();
    for (let i = 0; i < dv.getUint16(featureList); i++) {
      const tag = String.fromCharCode(b[featureList + 2 + 6 * i]!, b[featureList + 3 + 6 * i]!, b[featureList + 4 + 6 * i]!, b[featureList + 5 + 6 * i]!);
      if (tag !== "tnum") continue;
      const feature = featureList + dv.getUint16(featureList + 6 + 6 * i);
      for (let j = 0; j < dv.getUint16(feature + 2); j++) lookups.add(dv.getUint16(feature + 4 + 2 * j));
    }
    if (lookups.size === 0) throw new Error(`premise: ${file} has a tnum feature`);
    const map = new Map<number, number>();
    for (const l of lookups) {
      const lookup = lookupList + dv.getUint16(lookupList + 2 + 2 * l);
      for (let k = 0; k < dv.getUint16(lookup + 4); k++) {
        let subtable = lookup + dv.getUint16(lookup + 6 + 2 * k);
        if (dv.getUint16(lookup) === 7) subtable += dv.getUint32(subtable + 4); // an extension lookup points at the real subtable
        const glyphs = coverage(subtable + dv.getUint16(subtable + 2));
        if (dv.getUint16(subtable) === 1) glyphs.forEach((g) => map.set(g, (g + dv.getInt16(subtable + 4)) & 0xffff));
        else glyphs.forEach((g, i) => map.set(g, dv.getUint16(subtable + 6 + 2 * i)));
      }
    }
    return map;
  };
  // A glyph's outline box (`glyf` header: xMin, yMin, xMax, yMax), through `loca`.
  const boxOf = (g: number): { yMin: number; yMax: number } => {
    const long = dv.getInt16(tables.head!.off + 50) === 1;
    const loca = tables.loca!.off;
    const from = long ? dv.getUint32(loca + 4 * g) : dv.getUint16(loca + 2 * g) * 2;
    const to = long ? dv.getUint32(loca + 4 * g + 4) : dv.getUint16(loca + 2 * g + 2) * 2;
    if (from === to) throw new Error(`premise: ${file} glyph ${g} has an outline`);
    const o = tables.glyf!.off + from;
    return { yMin: dv.getInt16(o + 4), yMax: dv.getInt16(o + 8) };
  };
  return {
    width: (text, size, letterSpacing) => Array.from(text).reduce((w, ch) => w + (advance(glyphOf(ch.codePointAt(0)!)) / upm) * size + letterSpacing, 0),
    missing: (text) => Array.from(text).filter((ch) => glyphOf(ch.codePointAt(0)!) === 0),
    lineHeightNormal: (size) => lineBox * size,
    capHeight: (size) => capHeightEm * size,
    ascent: (size) => (dv.getInt16(hhea + 4) / upm) * size,
    descent: (size) => (-dv.getInt16(hhea + 6) / upm) * size,
    digitInk: (size) => {
      const tnum = tabularOf();
      const boxes = [..."0123456789"].map((d) => {
        const g = glyphOf(d.codePointAt(0)!);
        return boxOf(tnum.get(g) ?? g);
      });
      return { above: (Math.max(...boxes.map((b) => b.yMax)) / upm) * size, below: (-Math.min(...boxes.map((b) => b.yMin)) / upm) * size };
    },
    tabularDigitWidth: (size) => {
      const tnum = tabularOf();
      const advances = [..."0123456789"].map((d) => {
        const g = glyphOf(d.codePointAt(0)!);
        if (!tnum.has(g)) throw new Error(`premise: ${file} has a tabular form of the digit ${d}`);
        return advance(tnum.get(g)!);
      });
      if (new Set(advances).size !== 1) throw new Error(`premise: ${file}'s tabular digits share one width (got ${advances.join(", ")})`);
      return (advances[0]! / upm) * size;
    },
    useTypoMetrics,
  };
}

/** Barlow Condensed Bold: the weight the clock cell (700) and the slab words (800 -> the heaviest the page loads) are set in. */
export const barlowBold: Face = loadFace("BarlowCondensed-Bold.ttf");

/** Barlow Condensed ExtraBold (800): the weight the set box's live POINTS cell is set in. `assets/fonts` does not hold it (the app gets it from
 *  next/font), so the same OFL design lives beside the digit guards as a test-only fixture (`shared/__tests__/fonts/README.txt`). */
export const barlowExtraBold: Face = loadFace("BarlowCondensed-ExtraBold.ttf", join(dirname(fileURLToPath(import.meta.url)), "../../shared/__tests__/fonts"));

/** Barlow Condensed SemiBold: the weight the break card's cell labels (600) are set in. */
export const barlowSemiBold: Face = loadFace("BarlowCondensed-SemiBold.ttf");
