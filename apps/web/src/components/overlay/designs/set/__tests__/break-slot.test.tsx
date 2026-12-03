// Groups 1-2 G5b - the core's BANNER card in the set design's 1200 x 142 break slot (the clock-and-goal sheet's review I-B, for this design).
// A gold-tier sponsor at any break, and a title sponsor at a MINOR break (a change of ends, an interval, a timeout), draw the core card
// (`SponsorCardView`, style `banner`) in the banner slot `set-design.tsx` declares - and the core's banner style is a column panel (logo over
// name over link, ~455 px) sized for a tall slot, so it clipped to its plate in 142 px. `set-cards.css` rearranges it in `.st-bslot` to the
// carousel's one-row form. `sponsor-card.test.tsx` fits the CAROUSEL's card only; this fits the BREAK slot's, read through the same cascade (the
// design's own rule where it declares one, the core's otherwise), from the sheets the page loads, with the real glyph advances for the name.
// Counted: every figure prints how many it checked, and zero fails.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredValue, parseCss, readGlobalsCss } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { GALLERY_SPONSOR_CARDS, GALLERY_SPONSOR_WITNESS_ID } from "../../../gallery-matrix";
import { designSheetsText } from "../../__tests__/_design-sheets";
import { setDesign } from "../set-design";
import { sponsorOnSet } from "./_set-card-frames";
import { SET_SPORTS } from "./_set-frames";

const RULES = parseCss([readGlobalsCss(), designSheetsText()].join("\n"));
const value = (selector: string, prop: string): string | undefined =>
  RULES.filter((r) => r.selector === selector).map((r) => declaredValue(r, prop)).filter((v) => v !== undefined).at(-1);

const CORE = '.ovl-sponsor-card[data-style="banner"]';
const OWN = `.st .st-bslot ${CORE}`;
const resolve = (prefix: string, tail: string, prop: string): string => {
  const v = value(`${prefix}${tail}`, prop) ?? (prefix === OWN ? value(`${CORE}${tail}`, prop) : undefined) ?? value(tail === "" ? ".ovl-sponsor-card" : tail.trim(), prop);
  if (v === undefined) throw new Error(`premise: the banner card${tail} declares no ${prop} the reader can see`);
  return v;
};
const fourOf = (padding: string) => {
  const [top, right = top, bottom = top, left = right] = padding.split(/\s+/).map(parseFloat);
  return { top: top!, right: right!, bottom: bottom!, left: left! };
};
function box(prefix: string, slotW: number) {
  const px = (tail: string, prop: string) => parseFloat(resolve(prefix, tail, prop));
  const line = (tail: string) => px(tail, "font-size") * Number(resolve(prefix, tail, "line-height"));
  const pad = fourOf(resolve(prefix, "", "padding"));
  const row = resolve(prefix, "", "flex-direction") === "row";
  const lines = resolve(prefix, " .ovl-sponsor-name", "white-space") === "nowrap" ? 1 : Number(resolve(prefix, " .ovl-sponsor-name", "-webkit-line-clamp"));
  const text = lines * line(" .ovl-sponsor-name") + px(" .ovl-sponsor-text", "gap") + line(" .ovl-sponsor-link");
  const plate = px(" .ovl-sponsor-logo", "height");
  const stack = pad.top + (row ? Math.max(plate, text) : plate + px("", "gap") + text) + pad.bottom;
  const column = slotW - pad.left - pad.right - (row ? px(" .ovl-sponsor-logo", "width") + px("", "gap") : 0);
  return { row, stack, column, lines, plate, size: px(" .ovl-sponsor-name", "font-size") };
}

describe("the core banner card in the 1200 x 142 break slot", () => {
  it("premise: the core's own column arrangement does NOT fit the slot - the differential the rearrangement exists for", () => {
    for (const sport of SET_SPORTS) {
      const slot = setDesign(sport).sponsorSlots.banner;
      expect(slot.height, "the declared banner slot").toBe(142);
      expect(box(CORE, slot.width).stack, "the core's column stack is taller than the slot").toBeGreaterThan(slot.height);
    }
  });

  it("the rearranged card's stack fits the slot, one row, the name on one line - for every sport (counted)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const slot = setDesign(sport).sponsorSlots.banner;
      const b = box(OWN, slot.width);
      expect(b.row, `${sport}: one row`).toBe(true);
      expect(b.lines, `${sport}: the name on one line`).toBe(1);
      expect(b.stack, `${sport}: the stack fits the slot`).toBeLessThanOrEqual(slot.height);
      expect(b.plate, `${sport}: the plate fits inside the slot's padding`).toBeLessThanOrEqual(slot.height - 2 * fourOf(resolve(OWN, "", "padding")).top);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });

  it("from the font: the 43-character name fits the break slot's name column WHOLE; the longest name an organiser can enter is cut by the ellipsis (not wrapped)", () => {
    const FONTS = join(dirname(fileURLToPath(import.meta.url)), "../../../../../../assets/fonts");
    const face = openFace(join(FONTS, "BarlowCondensed-Bold.ttf"), "Barlow Condensed Bold");
    const NAME = ".ovl-sponsor-name";
    expect(face.weightClass, "the face the name declares").toBe(Number(resolve(OWN, ` ${NAME}`, "font-weight")));
    const tracking = parseFloat(resolve(OWN, ` ${NAME}`, "letter-spacing"));
    const witness = GALLERY_SPONSOR_CARDS.find((c) => c.id === GALLERY_SPONSOR_WITNESS_ID)!;
    const title = GALLERY_SPONSOR_CARDS[0]!;
    expect([...title.name], "the brief's realistic name").toHaveLength(43);
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const b = box(OWN, setDesign(sport).sponsorSlots.banner.width);
      const width = (t: string) => textWidth(face, t, b.size, tracking);
      expect(width(title.name), `${sport}: the 43-char name fits the column (${b.column}px) whole`).toBeLessThan(b.column);
      expect(width(witness.name), `${sport}: the witness is longer than the column: the ellipsis cuts it`).toBeGreaterThan(b.column);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });

  it("the markup the design draws is the one the rule names: `.st-bslot` inside the `.st` root, the core card with banner style (counted)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const html = renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: sponsorOnSet(sport, "gold", "timeout", { name: "Kestrel & Finch Roofing" }) }));
      expect(html).toMatch(/^<div data-testid="ovl-design-set"[^>]* class="st[ "]/);
      expect(html).toMatch(/data-slot="banner" class="ovl-sponsor-slot st-bslot"/);
      expect(html).toContain('data-style="banner"');
      checked++;
    }
    expect(checked).toBe(4);
  });
});
