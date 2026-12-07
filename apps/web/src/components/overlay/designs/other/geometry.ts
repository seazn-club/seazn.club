// The "other" design's PINNED PLACEMENTS (carrom, generic, chess), 1920 x 1080 canvas: the box flush left in the BOTTOM-left corner, 36 off the floor, its
// lockup hanging under it (the mocks' bottom-left, `g3o29e05`). Every number is derived from the size tokens (`box-scale.ts`) - a retune of a token moves the
// safe area, the slab slot, the toss card and the sponsor slots with it - and `other-css.test.ts` holds `other.css` to these.
//
// All of the design's geometry in one pure module, so the design factory, the tests and the gallery spec read one set of boxes (nothing here imports React).
import type { SportDesign } from "../types";
import type { CanvasBox } from "../../canvas-geometry";
import { BOX_DIV_H, BOX_HEAD_H, BOX_ROW_H, BOX_RULE_H, LOCKUP_H, TOSS_COIN_PX } from "./box-scale";

const CANVAS_H = 1080;
/** The box's distance from the canvas edge (the 5 % title-safe inset's bottom, 36). */
export const EDGE_INSET = 36;
export const BOX_H = BOX_RULE_H + BOX_HEAD_H + 2 * BOX_ROW_H + BOX_DIV_H;
/** The box and the lockup under it. */
export const STACK_H = BOX_H + LOCKUP_H;
/** The widest the box draws: the label cap, a few columns, the header strip's longest line. `other-css.test.ts` measures every one against the face. */
export const SAFE_W = 1250;
/** The title lockup's slot: the band's whole width (the lockup bar is as wide as its content, the slot is the room the NAME may take before it ellipsises). */
export const LOCKUP_W = SAFE_W;
/** A slab sits one gap off the stack's top edge; a break item (a sponsor card) one clearance. */
export const SLAB_GAP = 6;
export const ITEM_GAP = 24;
export const SLAB_H = 96;
/** The toss card's height: the coin (114) with 21 px above and below. */
export const TOSS_H = 156;
const SLOT_LEFT = 48;

/** The stack's (box + lockup) top edge on the canvas. */
export const STACK_TOP = CANVAS_H - EDGE_INSET - STACK_H;

/** The box scene and match cards keep clear: the box and the lockup under it. */
export const SAFE_AREA: CanvasBox = { x: 0, y: STACK_TOP, width: SAFE_W, height: STACK_H };
/** The presented-by lockup, attached under the box. */
export const LOCKUP_BOX: CanvasBox = { x: 0, y: STACK_TOP + BOX_H, width: LOCKUP_W, height: LOCKUP_H };
/** Where a slab sits: flush against the stack's top edge, rising away from it. */
export const SLAB_SLOT: CanvasBox = { x: 0, y: STACK_TOP - SLAB_GAP - SLAB_H, width: 1344, height: SLAB_H };
/** Where the toss card sits: one slab-gap off the stack's top edge. */
export const TOSS_BOX: CanvasBox = { x: SLOT_LEFT, y: STACK_TOP - SLAB_GAP - TOSS_H, width: 1050, height: TOSS_H };
/** The room the toss title has inside that card: its width less the lime edge (6), the padding (21 / 48), the coin and the gap between (30). The title is at its true size
 *  up to this, then `Fit` shrinks it, then it ends in an ellipsis. */
const TOSS_EDGE = 6;
const TOSS_PAD_L = 21;
const TOSS_PAD_R = 48;
const TOSS_GAP = 30;
export const TOSS_TEXT_W = TOSS_BOX.width - TOSS_EDGE - TOSS_PAD_L - TOSS_COIN_PX - TOSS_GAP - TOSS_PAD_R;

/** The break card (carrom's board end and game end, `carrom/break-card.tsx`): left 48, 1050 wide, pinned by its BOTTOM edge one clearance over the stack's top edge (a break
 *  item's clearance, as a sponsor card's) and growing upward, so its box is the TALLEST card the sheet can paint: a two-line title and two rows of cells (`other-css.test.ts`
 *  sums the sheet's own paddings and line heights and holds this to it). The sheet pins the bottom edge as `bottom`, measured from the canvas floor. */
export const BREAK_CARD_H = 450;
export const BREAK_CARD_BOX: CanvasBox = { x: SLOT_LEFT, y: STACK_TOP - ITEM_GAP - BREAK_CARD_H, width: 1050, height: BREAK_CARD_H };
export const BREAK_CARD_BOTTOM = CANVAS_H - (STACK_TOP - ITEM_GAP);

/** The title banner (the title sponsor at carrom's MAJOR break, `shared/title-banner.tsx`): left 48, content-sized up to 1440, pinned by its BOTTOM edge one clearance over the stack's
 *  top edge as every break item is. Its height is the sheet's own (a 6 px rule, 24 px of padding either side and the text column: caption, name, link - taller than the 156 px plate);
 *  `other-css.test.ts` sums it from the stylesheet. */
export const TITLE_BANNER_W = 1440;
export const TITLE_BANNER_H = 252;
export const TITLE_BANNER_BOX: CanvasBox = { x: SLOT_LEFT, y: STACK_TOP - ITEM_GAP - TITLE_BANNER_H, width: TITLE_BANNER_W, height: TITLE_BANNER_H };

const SLOT_SIZE: Readonly<Record<keyof SportDesign["sponsorSlots"], { width: number; height: number }>> = {
  // The shared card's own fit (`sponsor-card.test.tsx`; G4b's measured slots): a 43-character name needs the 1000 and the 142.
  banner: { width: 1200, height: 142 },
  lower_third: { width: 1000, height: 120 },
  chip: { width: 560, height: 96 },
};
/** A break item's box: one clearance off the stack's top edge, left 48. */
export const SPONSOR_SLOTS: SportDesign["sponsorSlots"] = {
  banner: { x: SLOT_LEFT, y: STACK_TOP - ITEM_GAP - SLOT_SIZE.banner.height, ...SLOT_SIZE.banner },
  lower_third: { x: SLOT_LEFT, y: STACK_TOP - ITEM_GAP - SLOT_SIZE.lower_third.height, ...SLOT_SIZE.lower_third },
  chip: { x: SLOT_LEFT, y: STACK_TOP - ITEM_GAP - SLOT_SIZE.chip.height, ...SLOT_SIZE.chip },
};

/** The match tag's box (top-left, the picture's free corner; it stands down while a scene's card is up): left 48, top 36, one 30 px line in a strip a row high. */
export const MATCH_TAG_BOX: CanvasBox = { x: 48, y: 36, width: 900, height: BOX_ROW_H };

/** G10 I-1/I-2: where this design airs an item besides the panel, the lockup and the sponsor slots - the slab slot, the toss card, the break card and the title banner (where the sport draws
 *  them) and the match tag. `stale-marker-bands.test.ts` holds each to the stylesheet. */
export function airBandsOf(drawsToss: boolean, drawsBreakCard: boolean, drawsTitleBanner: boolean): readonly CanvasBox[] {
  const bands: CanvasBox[] = [SLAB_SLOT, MATCH_TAG_BOX];
  if (drawsToss) bands.push(TOSS_BOX);
  if (drawsBreakCard) bands.push(BREAK_CARD_BOX);
  if (drawsTitleBanner) bands.push(TITLE_BANNER_BOX);
  return bands;
}
