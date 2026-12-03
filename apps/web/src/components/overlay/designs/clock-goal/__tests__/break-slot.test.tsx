// Groups 1-2 G4b review I-B: the core's BANNER card in this design's 1200 x 142 break slot. A gold-tier sponsor at any break, and a title
// sponsor at a MINOR break (the goal's `after_goal` rotation), draw the core card (`SponsorCardView`, style `banner`) in the banner slot
// `sponsor-slots.ts` declares - and the core's banner style is a column panel (logo over name over link, ~455 px) sized for a tall slot,
// so it clipped to its plate in 142 px. `clock-goal.css` rearranges it in `.cg-bslot` to the carousel's one-row form. `sponsor-card.test.tsx`
// fits the CAROUSEL's card only; this fits the BREAK slot's, read through the same cascade (the design's own rule where it declares one,
// the core's otherwise), from the sheets the page loads, with the real glyph advances for the name.
// Counted: every figure prints how many it checked, and zero fails.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredValue, parseCss, readGlobalsCss } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { GALLERY_SPONSOR_CARDS, GALLERY_SPONSOR_WITNESS_ID } from "../../../gallery-matrix";
import { designSheetsText } from "../../__tests__/_design-sheets";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { group1Frame } from "./_group1-frames";
import { SPORTS, started } from "./_break-frames";

const RULES = parseCss([readGlobalsCss(), designSheetsText()].join("\n"));
const value = (selector: string, prop: string): string | undefined =>
  RULES.filter((r) => r.selector === selector).map((r) => declaredValue(r, prop)).filter((v) => v !== undefined).at(-1);

const CORE = '.ovl-sponsor-card[data-style="banner"]';
const OWN = `.cg .cg-bslot ${CORE}`;
/** A declaration of the banner card (`tail` "" or " .ovl-sponsor-x"): `own` reads this design's break-slot rule, else the core's cascade. */
const resolve = (prefix: string, tail: string, prop: string): string => {
  const v = value(`${prefix}${tail}`, prop) ?? (prefix === OWN ? value(`${CORE}${tail}`, prop) : undefined) ?? value(tail === "" ? ".ovl-sponsor-card" : tail.trim(), prop);
  if (v === undefined) throw new Error(`premise: the banner card${tail} declares no ${prop} the reader can see`);
  return v;
};
const fourOf = (padding: string) => {
  const [top, right = top, bottom = top, left = right] = padding.split(/\s+/).map(parseFloat);
  return { top: top!, right: right!, bottom: bottom!, left: left! };
};

/** The banner card's arrangement under `prefix`: its stack height, its name column, its name lines. */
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

const card = (tier: SponsorCard["tier"], name: string): SponsorCard => ({ ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, sponsorId: `s-${tier}`, tier, name });
function sponsorOn(sport: ClockGoalSport, c: SponsorCard, breakKind: string) {
  const base = group1Frame(started(sport));
  return {
    ...base,
    onAir: { kind: "sponsor" as const, momentId: sponsorMomentId(7, breakKind), card: c, style: SPONSOR_STYLE_BY_TIER[c.tier] },
    faces: { ...base.faces, plan: { cards: [c], airings: [] } },
  };
}
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));

describe("the core banner card in the 1200 x 142 break slot (I-B)", () => {
  it("premise: the core's own column arrangement does NOT fit the slot - the differential the rearrangement exists for", () => {
    const slot = SPORTS.map((s) => clockGoalDesign(s).sponsorSlots.banner);
    expect(slot.length).toBe(3);
    for (const s of slot) {
      expect(s.height, "the declared banner slot").toBe(142);
      expect(box(CORE, s.width).stack, "the core's column stack is taller than the slot").toBeGreaterThan(s.height);
    }
  });

  it("the rearranged card's stack fits the slot, one row, the name on one line - for every sport (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const slot = clockGoalDesign(sport).sponsorSlots.banner;
      const b = box(OWN, slot.width);
      expect(b.row, `${sport}: one row`).toBe(true);
      expect(b.lines, `${sport}: the name on one line`).toBe(1);
      expect(b.stack, `${sport}: the stack fits the slot`).toBeLessThanOrEqual(slot.height);
      expect(b.plate, `${sport}: the plate fits inside the slot's padding`).toBeLessThanOrEqual(slot.height - 2 * fourOf(resolve(OWN, "", "padding")).top);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("the real markup the design draws matches the rule: a gold card, and a title card at a MINOR break, in a `.cg-bslot` inside the `.cg` root (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const [tier, breakKind] of [["gold", "half_time"], ["title", "after_goal"]] as const) {
        const html = draw(sport, sponsorOn(sport, card(tier, "Kestrel & Finch Roofing"), breakKind));
        expect(html, `${sport}/${tier}@${breakKind}: the design root`).toMatch(/^<div data-testid="ovl-design-clock-goal"[^>]* class="cg[ "]/);
        expect(html, `${sport}/${tier}@${breakKind}: the break slot`).toMatch(/data-slot="banner" class="ovl-sponsor-slot cg-bslot"/);
        expect(html, `${sport}/${tier}@${breakKind}: the core card, banner style`).toContain('class="ovl-sponsor-card ');
        expect(html, `${sport}/${tier}@${breakKind}: banner style`).toContain('data-style="banner"');
        expect(html, `${sport}/${tier}@${breakKind}: not the title banner`).not.toContain('data-look="title"');
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * 2);
  });

  it("from the font: the 43-character name fits the break slot's name column WHOLE; the longest name an organiser can enter is cut by the ellipsis (not wrapped)", () => {
    const FONTS = join(dirname(fileURLToPath(import.meta.url)), "../../../../../../assets/fonts");
    const face = openFace(join(FONTS, "BarlowCondensed-Bold.ttf"), "Barlow Condensed Bold");
    const NAME = ".ovl-sponsor-name";
    expect(face.weightClass, "the face the name declares").toBe(Number(resolve(OWN, ` ${NAME}`, "font-weight")));
    expect(resolve(OWN, ` ${NAME}`, "letter-spacing")).toMatch(/em$/);
    const tracking = parseFloat(resolve(OWN, ` ${NAME}`, "letter-spacing"));
    const witness = GALLERY_SPONSOR_CARDS.find((c) => c.id === GALLERY_SPONSOR_WITNESS_ID)!;
    const title = GALLERY_SPONSOR_CARDS[0]!;
    expect([...title.name], "the brief's realistic name").toHaveLength(43);
    let checked = 0;
    for (const sport of SPORTS) {
      const b = box(OWN, clockGoalDesign(sport).sponsorSlots.banner.width);
      const width = (t: string) => textWidth(face, t, b.size, tracking);
      expect(width(title.name), `${sport}: the 43-char name fits the column (${b.column}px) whole`).toBeLessThan(b.column);
      expect(width(witness.name), `${sport}: the witness is longer than the column: the ellipsis cuts it`).toBeGreaterThan(b.column);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});
