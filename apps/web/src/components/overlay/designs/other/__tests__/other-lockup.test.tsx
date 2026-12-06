// Per-sport overlay group 3 H6/H7 - the title sponsor's "presented by" lockup of the "other" design, for every sport that draws it (carrom, generic): drawn in the box
// the design DECLARES (`lockupBox`, canvas coordinates), with the sponsor's name and the dictionary's own words, and absent with no title sponsor.
//
// The declared box is a CANVAS box, so the slot must sit where its `left`/`top` are canvas coordinates: a child of the canvas-sized root, never of `.ot-stack` (which is
// `position: absolute; top: 901px` - a slot nested in it lands 901 px lower, off the 1080 canvas: the lockup of every titled match drawn below the picture). Node tests cannot
// see layout, so the nesting is read off the markup; the gallery's check 4 (`e2e/overlay-gallery.spec.ts`, the declared `sceneCardSafeArea` against the measured box) is the
// layout proof.
import { describe, expect, it } from "vitest";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { newLedger } from "@/server/overlay/__tests__/_ledgers";
import { drawOf, msgOf, setFrame } from "./_other-frames";
import { OTHER_CARROM, OTHER_GENERIC } from "../other-design";
import { LOCKUP_BOX } from "../geometry";

const TITLE = { ...GALLERY_SPONSOR_CARDS[0]!, tier: SPONSOR_TIERS[0] };
const esc = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const len = (n: number): string => (n === 0 ? "0" : `${n}px`);

/** The index just past the `</div>` that closes the `<div ...class="<cls>"...>` opened at `open` (a depth count over the markup's div tags). */
function closeOf(html: string, open: number): number {
  let depth = 0;
  for (const m of html.slice(open).matchAll(/<div\b|<\/div>/g)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return open + m.index! + m[0].length;
  }
  throw new Error("premise: the stack's div is closed in the markup");
}

const DESIGNS = [
  { sport: "carrom", design: OTHER_CARROM, rig: () => newLedger("carrom") },
  { sport: "generic", design: OTHER_GENERIC, rig: () => newLedger("generic", { variant: "score" }) },
] as const;

describe("the title lockup of the other design (R10): in the declared canvas box, outside the positioned stack", () => {
  it("every sport: the slot is drawn at lockupBox with the sponsor's name and the dictionary's words, as a sibling of the stack; absent with no title sponsor", () => {
    let checked = 0;
    const msg = msgOf("en");
    for (const { sport, design, rig } of DESIGNS) {
      const r = rig();
      r.add("core.start", {});
      const withTitle = drawOf(design, setFrame(r, { over: { titleSponsor: TITLE } }));
      const slot = withTitle.indexOf('data-testid="ovl-lockup-slot"');
      expect(slot, `${sport}: the lockup slot is drawn`).toBeGreaterThan(-1);
      expect(withTitle, `${sport}: the sponsor's name`).toContain(esc(TITLE.name));
      expect(withTitle, `${sport}: the dictionary's own words`).toContain(msg("overlay.sponsor.presentedBy"));
      const { x, y, width, height } = design.lockupBox;
      expect(design.lockupBox, `${sport}: the box is the design's own geometry`).toEqual(LOCKUP_BOX);
      expect(withTitle, `${sport}: placed in the declared box`).toContain(`style="left:${len(x)};top:${len(y)};width:${len(width)};height:${len(height)}"`);
      // The nesting: the slot opens AFTER the stack has closed (a sibling), so its canvas `top` is a canvas coordinate.
      const stack = withTitle.indexOf('class="ot-stack"');
      expect(stack, `${sport}: the stack is drawn`).toBeGreaterThan(-1);
      expect(slot, `${sport}: the lockup is not inside the stack (its top is a canvas coordinate)`).toBeGreaterThan(closeOf(withTitle, withTitle.lastIndexOf("<div", stack)));
      // The empty case.
      expect(drawOf(design, setFrame(r, { over: { titleSponsor: null } })), `${sport}: no title sponsor, no lockup`).not.toContain("ovl-lockup-slot");
      checked++;
    }
    expect(checked, "every other-design sport drawn").toBe(DESIGNS.length);
  });
});
