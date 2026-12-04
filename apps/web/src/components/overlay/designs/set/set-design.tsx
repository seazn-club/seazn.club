// Groups 1-2 G5a — the SET design (tennis, badminton, table tennis, volleyball; mock g2 option A, "TV score box"): the box flush left in
// the corner the sport's picture leaves free, its columns and live cell, the serve marker, the header timer, the slabs, MATCH WON and
// (tennis only) the toss card. One FACTORY (`setDesign(sport)`), one design per sport, because the four differ in exactly the things
// declared per sport — the corner, whether the sport has a toss arm, and the break kinds a card airs for (`SET_BREAK_CARDS`, G5b) —
// and share every pixel.
//
// G5a drew the box, the slabs, MATCH WON, the toss, the title sponsor's lockup under the box and a break sponsor's card in its slot. G5b
// adds the break CARDS (`break-card.tsx`: `breakCards = SET_BREAK_CARDS[sport]`, a card declared with the component that draws every
// one), the match tag and the sponsor looks (`sponsor-look.tsx`), their own sheet (`set-cards.css`), and switches `designs/index.ts`
// to this factory.
//
// The corner is the sport's (mock): tennis and table tennis bottom-left (the picture's floor is the empty part), badminton and
// volleyball top-left (filmed from behind the baseline / the net and the rally fill the lower frame). Pinned placements, 1920 canvas
// (the compact footprint of `box-scale.ts`): flush left, 36 off the edge, lime top rule 3, two rows of 31 with a 2 px divider, the lockup 38 under the box
// (the mocks pin no lockup width: it takes the band's, see `LOCKUP_W`). Everything
// else the screen draws (the core's watermark top-right, the scene's card) keeps clear of the box through `sceneCardSafeArea`.
//
// R14 / R25: the core draws the one Seazn mark; this design draws no logo. The match timer is the box header's (the sports have no
// game clock: `clock: "up"` is inert, and no clock cell is ever drawn). The top component is HOOKLESS — a pure function of the
// frame — and `prefers-reduced-motion` reaches it as `frame.reducedMotion`, one class, the same DOM.
import type { ReactNode } from "react";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import { declaresToss } from "@/lib/overlay-toss";
import { CARD_MIN_H, type CanvasBox } from "../../canvas-geometry";
import { TitleLockup } from "../../sponsor-card";
import type { OverlayFrame, SportDesign } from "../types";
import { SetBox, type SetSport } from "./box";
import { BOX_DIV_H, BOX_ROW_H, BOX_RULE_H, LOCKUP_H } from "./box-scale";
import { SetBreakCard } from "./break-card";
import { SET_BREAK_CARDS } from "./break-cards";
import { SetMatchTag } from "./match-tag";
import { SetMoment } from "./moments";
import { SetScene } from "./scenes";
import { SetSponsor } from "./sponsor-look";
import { SetToss } from "./toss";

const CANVAS_H = 1080;

/** The box's pinned geometry (px, 1920 canvas). The heights are the SIZE TOKENS' (`box-scale.ts`: the owner's compact scorebug, 2026-12-04 - every text 30 px,
 *  so a 31 px row, a 3 px rule and a 2 px divider, no header strip; they were 6 / 42 / 78 / 42 at the mock's 1.5x); the stylesheet's `--st-*` values and
 *  `set.css` are held to them by `set-css.test.ts` and `set-box-scale.test.ts`, which read the sheet. */
export const EDGE_INSET = 36;
export { BOX_DIV_H, BOX_ROW_H, BOX_RULE_H, LOCKUP_H };
export const BOX_H = BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H;
/** The box and the lockup under it. */
export const STACK_H = BOX_H + LOCKUP_H;
/** The widest the box draws (the label cap, five columns, the tab and the lime cell; a decided match's longest sentence in the header):
 *  `set-css.test.ts` measures every one against the face. */
export const SAFE_W = 1250;
/** The title lockup's slot: the band's whole width. The lockup hangs UNDER the box and nothing else shares that row - the slabs, the toss
 *  card and the break items sit on the stack's free edge, the scene cards keep clear of the whole band - so the only thing a narrower
 *  slot bought was a cut sponsor name ("PRESENTED BY ... ACME BUILDING SUP..." in nl and es at 720). The lockup bar itself is as wide as
 *  its content (a flex item), never the slot; the slot is the room the NAME may take before it ellipsises. */
export const LOCKUP_W = SAFE_W;
/** A break item's gap to the box (`CARD_CLEARANCE_PX`) and a slab's (a slab rises from the box's edge: 6). */
export const ITEM_GAP = 24;
export const SLAB_GAP = 6;
export const SLAB_H = 96;
/** The toss card's height: the coin (114) with 21 px above and below. It rises from the same edge a slab does. */
export const TOSS_H = 156;

export type SetCorner = "top" | "bottom";
/** The corner each sport's picture leaves free (mock). */
export const SET_CORNER: Readonly<Record<SetSport, SetCorner>> = { tennis: "bottom", tabletennis: "bottom", badminton: "top", volleyball: "top" };

/** The stack (box + lockup) top edge on the canvas. */
const stackTop = (corner: SetCorner): number => (corner === "top" ? EDGE_INSET : CANVAS_H - EDGE_INSET - STACK_H);

/** The box scene and match cards keep clear: the box and the lockup under it. */
export const safeAreaOf = (corner: SetCorner): CanvasBox => ({ x: 0, y: stackTop(corner), width: SAFE_W, height: STACK_H });
/** The presented-by lockup, attached under the box. */
export const lockupBoxOf = (corner: SetCorner): CanvasBox => ({ x: 0, y: stackTop(corner) + BOX_H, width: LOCKUP_W, height: LOCKUP_H });
/** Where a slab or the toss card sits: flush against the stack's free edge. */
export const slabSlotOf = (corner: SetCorner): CanvasBox => ({
  x: 0,
  y: corner === "top" ? stackTop(corner) + STACK_H + SLAB_GAP : stackTop(corner) - SLAB_GAP - SLAB_H,
  width: 1344,
  height: SLAB_H,
});

/** Where the toss card sits: one slab-gap off the stack's free edge. */
export const tossBoxOf = (corner: SetCorner): CanvasBox => ({
  x: 48,
  y: corner === "top" ? stackTop(corner) + STACK_H + SLAB_GAP : stackTop(corner) - SLAB_GAP - TOSS_H,
  width: 1050,
  height: TOSS_H,
});

const SLOT_LEFT = 48;
const SLOT_SIZE: Readonly<Record<keyof SportDesign["sponsorSlots"], { width: number; height: number }>> = {
  // The shared card's own fit (`sponsor-card.test.tsx`; G4b's measured slots): a 43-character name needs the 1000 and the 142.
  banner: { width: 1200, height: 142 },
  lower_third: { width: 1000, height: 120 },
  chip: { width: 560, height: 96 },
};
/** A break item's box: one clearance off the stack's free edge, left 48. */
export function sponsorSlotsOf(corner: SetCorner): SportDesign["sponsorSlots"] {
  const at = (height: number): number => (corner === "top" ? stackTop(corner) + STACK_H + ITEM_GAP : stackTop(corner) - ITEM_GAP - height);
  const slot = (k: keyof typeof SLOT_SIZE): CanvasBox => ({ x: SLOT_LEFT, y: at(SLOT_SIZE[k].height), ...SLOT_SIZE[k] });
  return { banner: slot("banner"), lower_third: slot("lower_third"), chip: slot("chip") };
}

/** The match tag's box on a BOTTOM-corner design (`.st--bottom > .st-mt`, set-cards.css): left 48, top 36, 900 wide at most, its padding (9 + 9)
 *  round a 48 px sides line and a 36 px stage line. A TOP-corner design's tag is inside its stack (the safe area). */
export const MATCH_TAG_BOX: CanvasBox = { x: 48, y: 36, width: 900, height: 9 + 48 + 36 + 9 };
/** The title banner at its widest (`.st-tb`, set-cards.css: 1440) at the banner slot's top, as tall as the banner slot. */
const TITLE_BANNER_W = 1440;
/** The break card's width (`.st-bc`, set-cards.css). */
const BREAK_CARD_W = 1050;

/** G10 I-1/I-2: where this corner's design airs an item besides the panel, the lockup and the slots — the slab slot, the toss card, the break
 *  card (the slot's left and width, up to the slab slot's far side) and the title banner; and the match tag when the corner is the bottom's.
 *  `stale-marker-bands.test.ts` and `set-css.test.ts` hold them to the stylesheet. */
export function airBandsOf(corner: SetCorner, drawsToss: boolean): readonly CanvasBox[] {
  const banner = sponsorSlotsOf(corner).banner;
  // The break card's height is its content's; it airs inside a card region, so the region's minimum height bounds it. It starts where a
  // sponsor item does (one `ITEM_GAP` off the stack's free edge), and grows away from it.
  const breakY = corner === "top" ? banner.y : banner.y + banner.height - CARD_MIN_H;
  const bands: CanvasBox[] = [slabSlotOf(corner), { ...banner, width: TITLE_BANNER_W }, { x: banner.x, y: breakY, width: BREAK_CARD_W, height: CARD_MIN_H }];
  if (drawsToss) bands.push(tossBoxOf(corner));
  if (corner === "bottom") bands.push(MATCH_TAG_BOX);
  return bands;
}

function drawSet(frame: OverlayFrame, sport: SetSport, drawsToss: boolean): ReactNode {
  const { titleSponsor, msg, scene } = frame;
  const corner = SET_CORNER[sport];
  const lockup = lockupBoxOf(corner);
  const slots = sponsorSlotsOf(corner);
  return (
    <div data-testid="ovl-design-set" data-sport={frame.sportKey} className={`st st--${corner}${frame.reducedMotion ? " st-frozen" : ""}`}>
      {/* The scene's match card (Starting soon, Result, Stream ended; Reconnecting on the compositor), G6: the signed cards, alone on their own plate in
          the core's card region beside the box's band. The core names a card only when it has a region to lay it out in. */}
      <SetScene frame={frame} />
      <div className="st-stack">
        <SetBox frame={frame} sport={sport} />
        {/* G5b: beside a TOP box (in flow, so the tag starts where the box ends); a BOTTOM box leaves the picture's top-left for it. */}
        {corner === "top" ? <SetMatchTag frame={frame} /> : null}
      </div>
      {/* A BOTTOM box leaves the picture's top-left for the tag, which is where the scene card's region starts (y 72): the tag stands down while
          a card is up — the card names the same two sides and the stage (G6, the clearance G5b's review owed). */}
      {corner === "bottom" && scene.card === null ? <SetMatchTag frame={frame} /> : null}
      {/* G5b: the break card (the one item a break airs before its sponsor, R11), where the corner leaves room: `set-cards.css`. */}
      <SetBreakCard frame={frame} />
      <SetMoment frame={frame} />
      <SetToss frame={frame} drawsToss={drawsToss} />
      {/* R10 / §6.5: the title sponsor's "presented by" lockup is ALWAYS on, attached under the box. Draws only — not an airing. */}
      {titleSponsor !== null ? (
        <div
          data-testid="ovl-lockup-slot"
          className="ovl-lockup-slot st-lockup-slot"
          style={{ left: lockup.x, top: lockup.y, width: lockup.width, height: lockup.height }}
        >
          <TitleLockup card={titleSponsor} msg={msg} />
        </div>
      ) : null}
      {/* A break's sponsor after its card (G5b): the title banner at a major break, else T4's card in its declared slot (`sponsor-look.tsx`). */}
      <SetSponsor frame={frame} slots={slots} />
    </div>
  );
}

const BY_SPORT = new Map<SetSport, SportDesign>();

/**
 * The design for one set sport. Memoised per sport, so `DESIGN_BY_SPORT` (G5b) and the contract sweep hold ONE object per sport — the
 * same identity every call, never a copy that drifts. The Component is a per-sport closure over `drawSet` (a plain function that returns
 * the tree, not a child component, so a stage test reads the box and the slab where the design draws them).
 */
export function setDesign(sport: SetSport): SportDesign {
  const cached = BY_SPORT.get(sport);
  if (cached !== undefined) return cached;
  const corner = SET_CORNER[sport];
  // The kinds this design draws: slabs (and MATCH WON, which arrives as a `moment`) and the break's sponsor; `toss` iff the ENGINE
  // declares a toss for the sport (`declaresToss`: tennis only, P11) — the contract holds it to the engine's own list.
  const drawsToss = declaresToss(sport);
  const Component: SportDesign["Component"] = ({ frame }) => drawSet(frame, sport, drawsToss);
  const design: SportDesign = {
    id: "default",
    sports: [sport],
    Component,
    draws: drawsToss ? ["moment", "toss", "break-card", "sponsor"] : ["moment", "break-card", "sponsor"],
    // A sponsor never airs while a break card of the same break is queued (R11); no set sport has an over or innings card.
    breakOrder: ["break-card", "sponsor", "over-card", "innings-card"],
    // The engine's own declared kinds this design airs a card for (`SET_BREAK_CARDS`, held to `naturalBreaks` by `break-mapping.test.ts`),
    // with the component that draws every one (`break-card.tsx`: a card declared and undrawn is an inert seam).
    breakCards: SET_BREAK_CARDS[sport]!,
    // The set sports have no game clock; the field is required and inert (no clock cell is ever drawn, `frame.clock` unread).
    clock: "up",
    // MATCH WON (C14): the core stages it for this design; `moments.tsx` draws it.
    outcomeMoments: ["matchWon"],
    // No set sport has an end-of-over card; the field is required, its hold unused (no `over-card` in `draws`).
    overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
    sceneCardSafeArea: safeAreaOf(corner),
    sponsorSlots: sponsorSlotsOf(corner),
    airBands: airBandsOf(corner, drawsToss),
    lockupBox: lockupBoxOf(corner),
    // The lockup hangs under the box and is the bottom (or top) of the band the design reserves, so it lies inside it.
    lockupInsideSafeArea: true,
  };
  BY_SPORT.set(sport, design);
  return design;
}

/** One design per sport as a NAMED CONSTANT: `designs/index.ts` spells each table row `<sport>: CONSTANT,` (the smoke suite reads the row
 *  as text), never a call. The factory memoises, so each is the same object `setDesign` returns. */
export const SET_TENNIS: SportDesign = setDesign("tennis");
export const SET_BADMINTON: SportDesign = setDesign("badminton");
export const SET_TABLETENNIS: SportDesign = setDesign("tabletennis");
export const SET_VOLLEYBALL: SportDesign = setDesign("volleyball");
