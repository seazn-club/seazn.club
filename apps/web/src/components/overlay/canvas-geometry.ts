// The 1920×1080 canvas's geometry: the box type every declared region uses, the card frame's inset and clearance,
// and the two card-region solvers (the corner badge's box went with the badge, R14 — the watermark declares its own). Moved verbatim out of the old template registry (per-sport overlay
// plan T1 Step 3, MODULARIZATION rule 2): the geometry belongs to whatever declares a box — a design, from T1 on. PURE: no
// React, no server import.
/** A box on the 1920×1080 canvas, in canvas px. */
export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// Step 9b (coordinator decision G2) — cards are laid out from the registry.
//
// The match card used to be centred on the whole canvas with a bottom padding that cleared only the BAR, so on the bug
// it sat under the scorebug (painted over at z-index 3 vs 1). Now the stage asks `cardRegionFor(def.sceneCardSafeArea)`
// for the canvas region a card may use, and a new template's box moves every card with no other edit.
// ---------------------------------------------------------------------------------------------------------------------

const CANVAS_W = 1920;
const CANVAS_H = 1080;

/** The card's frame inset from the canvas edges: the `.ovl-slate-content` padding before R2007 (72px 96px). */
export const CARD_INSET = { top: 72, right: 96, bottom: 72, left: 96 } as const;
/** The gap a card keeps from the template's box: the gap above the bar stack before R2007. */
export const CARD_CLEARANCE_PX = 24;
/** Design rule: a card region narrower than a third of the canvas width is not a card region. */
export const CARD_MIN_W = 640;
/** Design rule: a card region shorter than a third of the canvas height is not a card region. */
export const CARD_MIN_H = 360;

/**
 * The canvas region where scene and match cards are laid out: the largest, by area, of the four inset-canvas strips
 * beside `box` (right, above, left, below; ties in that order), kept `CARD_CLEARANCE_PX` clear of it. `null` when none
 * is at least `CARD_MIN_W × CARD_MIN_H`, in which case no card renders.
 */
export function cardRegionFor(box: CanvasBox): CanvasBox | null {
  const left = CARD_INSET.left;
  const top = CARD_INSET.top;
  const right = CANVAS_W - CARD_INSET.right;
  const bottom = CANVAS_H - CARD_INSET.bottom;
  const strip = (x0: number, y0: number, x1: number, y1: number): CanvasBox => ({
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
  });
  const candidates: CanvasBox[] = [
    strip(Math.max(left, box.x + box.width + CARD_CLEARANCE_PX), top, right, bottom), // right
    strip(left, top, right, Math.min(bottom, box.y - CARD_CLEARANCE_PX)), // above
    strip(left, top, Math.min(right, box.x - CARD_CLEARANCE_PX), bottom), // left
    strip(left, Math.max(top, box.y + box.height + CARD_CLEARANCE_PX), right, bottom), // below
  ];
  let best: CanvasBox | null = null;
  for (const c of candidates) {
    if (c.width < CARD_MIN_W || c.height < CARD_MIN_H) continue;
    if (best === null || c.width * c.height > best.width * best.height) best = c;
  }
  return best;
}

/**
 * R4 S7: the card region left once a sponsor slot shares the canvas with the match card (the scene carousel's banner on
 * Starting soon / Reconnecting): the largest, by area, of the four strips of `region` beside the slot (left, above,
 * right, below; ties in that order), each kept `CARD_CLEARANCE_PX` clear of it; `null` when none is at least
 * `CARD_MIN_W × CARD_MIN_H` — the stage then mounts no carousel, because the match card outranks it. A slot already
 * `CARD_CLEARANCE_PX` clear of the region needs no case of its own: the strip on that side IS the whole region.
 */
export function cardRegionBeside(region: CanvasBox, slot: CanvasBox): CanvasBox | null {
  const g = CARD_CLEARANCE_PX;
  const x0 = region.x;
  const y0 = region.y;
  const x1 = region.x + region.width;
  const y1 = region.y + region.height;
  const strip = (a: number, b: number, c: number, d: number): CanvasBox => ({ x: a, y: b, width: c - a, height: d - b });
  const candidates: CanvasBox[] = [
    strip(x0, y0, Math.min(x1, slot.x - g), y1), // left
    strip(x0, y0, x1, Math.min(y1, slot.y - g)), // above
    strip(Math.max(x0, slot.x + slot.width + g), y0, x1, y1), // right
    strip(x0, Math.max(y0, slot.y + slot.height + g), x1, y1), // below
  ];
  let best: CanvasBox | null = null;
  for (const c of candidates) {
    if (c.width < CARD_MIN_W || c.height < CARD_MIN_H) continue;
    if (best === null || c.width * c.height > best.width * best.height) best = c;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// G10 F2 (capture finding 2, 2026-12-02): the stale marker. On the phone and a browser source a Reconnecting score no longer
// draws the centred match card over the picture; the design keeps the last panel and the core adds ONE small line beside it.
// ---------------------------------------------------------------------------------------------------------------------

/** The stale marker's box: wide enough for the longest Reconnecting line in the four locales at the 30 px floor (it ellipsises
 *  past it, never wraps), one line tall. */
export const STALE_MARKER_SIZE = { width: 720, height: 56 } as const;

/** The air the marker keeps from every band: half the house card clearance (the legacy bug's lower third ends 22 px above the
 *  inset floor, which a full clearance would refuse). */
export const STALE_MARKER_GAP_PX = CARD_CLEARANCE_PX / 2;

const intersects = (a: CanvasBox, b: CanvasBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where the stale marker sits (G10 review I-1/I-2): in the inset canvas's left column, at a height that keeps `STALE_MARKER_GAP_PX`
 * clear of EVERY band the screen can paint an on-air item into (`bands`: the design's panel, lockup, sponsor slots, the slots its
 * slabs, cards and toss air in, and the core's watermark). The marker never covers a banner, a slab or a card, because a free
 * height is the only height it takes. Candidates are the inset canvas's top and bottom edges and each band's far edge (above or
 * below it); the free one nearest an edge of the canvas wins, the bottom before the top on a tie. That keeps the line out of the
 * picture's middle, and it lands where the design's own items are not: under a top panel it is the floor, over a bottom panel it
 * is the top of the frame.
 *
 * Total: with nothing free (a design `stale-marker-bands.test.ts` refuses) it falls back to the inset floor.
 */
export function staleMarkerBoxFor(bands: readonly CanvasBox[]): CanvasBox {
  const { width, height } = STALE_MARKER_SIZE;
  const gap = STALE_MARKER_GAP_PX;
  const x = CARD_INSET.left;
  const top = CARD_INSET.top;
  const floor = CANVAS_H - CARD_INSET.bottom - height;
  const heights = new Set<number>([top, floor]);
  for (const b of bands) {
    heights.add(b.y + b.height + gap);
    heights.add(b.y - gap - height);
  }
  const free = (y: number): boolean => bands.every((b) => !intersects({ x, y, width, height }, { x: b.x - gap, y: b.y - gap, width: b.width + 2 * gap, height: b.height + 2 * gap }));
  const fromEdge = (y: number): number => Math.min(y - top, floor - y);
  const best = [...heights]
    .filter((y) => y >= top && y <= floor && free(y))
    .sort((a, b) => fromEdge(a) - fromEdge(b) || b - a)[0];
  return { x, y: best ?? floor, width, height };
}
