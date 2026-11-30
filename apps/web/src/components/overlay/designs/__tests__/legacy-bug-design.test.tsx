// T1 (per-sport overlay plan, Batch 1): the legacy bug design draws, from a frame, exactly what the stage drew before
// the seam (overlay-stage.tsx:447-528 at cb03490fcc) — the match card, the bug inside its `ovl-template` wrapper, the
// toss card, the sponsor slot and the moment slot, in that order, as one fragment (`.ovl-scene ~ .ovl-moment-slot`
// needs the slot to stay a SIBLING of the core's backdrop). Each expected fragment is the markup of the real component
// the stage mounted, rendered here on its own — never a string typed into the test.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayBug } from "../../overlay-bug";
import { OverlayMatchCard } from "../../overlay-slate";
import { OverlayMomentSlab } from "../../overlay-moment";
import { OverlayEndOfOverCard } from "../../overlay-end-of-over";
import { OverlayTossCard } from "../../overlay-toss-card";
import { SponsorCardView } from "../../sponsor-card";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { LEGACY_BUG_DESIGN } from "../index";
import { BREAK_ITEM_KINDS, type OverlayFrame } from "../types";
import { END_OF_OVER_HOLD_MS } from "@/lib/overlay-end-of-over";
import { BASE_MODEL, ON_AIR_SAMPLES, SPONSOR_STYLES, frameOf, keyMsg, sponsorOnAir } from "./_frame";

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(LEGACY_BUG_DESIGN.Component, { frame }));
const markup = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const SLOT_OPEN = `<div data-testid="ovl-moment-slot" class="ovl-moment-slot ovl-moment-slot--bug" style="--ovl-slab-fold:${OVERLAY_MOMENT_FOLD_MS}ms">`;

describe("LEGACY_BUG_DESIGN — the bug as the stage drew it", () => {
  it("the bug renders from a frame exactly as the stage drew it", () => {
    const frame = frameOf({ tick: [true, false] });
    const html = draw(frame);
    const bug = markup(<OverlayBug model={frame.model} tick={frame.tick} msg={keyMsg} />);
    expect(html.startsWith(`<div data-testid="ovl-template" data-design="default" style="display:contents">${bug}</div>`), html).toBe(true);
    // bug-clock-and-brand.test.tsx's I3 assertions, on the frame's model: the clock is its own token, never the brand's.
    expect(html).toContain(`class="ovl-bug-clock ovl-display">${BASE_MODEL.header.clock}<`);
    expect(html).not.toContain("ovl-bug-brand");
    // Nothing on air: the slot is drawn, empty; no card, no toss, no sponsor slot.
    expect(html.endsWith(`${SLOT_OPEN}</div>`), html).toBe(true);
    for (const absent of ["ovl-toss-card", "ovl-sponsor-slot", "ovl-slate"]) expect(html, absent).not.toContain(absent);
  });

  it("the match card is drawn FIRST, before the bug, whenever the frame names one; with a scene it carries the scene's card", () => {
    const cases: [OverlayFrame["scene"], boolean][] = [
      [{ scene: null, card: "upcoming" }, false],
      [{ scene: "reconnecting", card: "reconnecting" }, true],
    ];
    let checked = 0;
    for (const [scene, carriesCard] of cases) {
      const frame = frameOf({ scene });
      const card = markup(
        <OverlayMatchCard
          model={frame.model}
          msg={keyMsg}
          sportKey={frame.sportKey}
          cricketToss={frame.live.cricketToss}
          carromToss={frame.live.carromToss}
          tennisToss={frame.live.tennisToss}
          {...(carriesCard ? { card: scene.card } : {})}
        />,
      );
      const html = draw(frame);
      expect(html.startsWith(card), `${JSON.stringify(scene)}: the card leads`).toBe(true);
      expect(html.indexOf('data-testid="ovl-template"'), "then the bug").toBeGreaterThan(card.length - 1);
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(draw(frameOf({ scene: { scene: "starting", card: null } })), "no card named: none drawn").not.toContain("ovl-slate");
  });

  it("a moment draws the bug's slab IN the moment slot; the over card draws in the same slot", () => {
    const moment = ON_AIR_SAMPLES.moment!;
    const over = ON_AIR_SAMPLES["over-card"]!;
    if (moment.kind !== "moment" || over.kind !== "over-card") throw new Error("PREMISE: sample kinds");
    const slab = markup(<OverlayMomentSlab moment={moment.moment} phase="hold" placement="bug" />);
    expect(draw(frameOf({ onAir: moment })).endsWith(`${SLOT_OPEN}${slab}</div>`)).toBe(true);
    const card = markup(<OverlayEndOfOverCard moment={over.moment} phase="in" msg={keyMsg} />);
    expect(draw(frameOf({ onAir: over, phase: "in" })).endsWith(`${SLOT_OPEN}${card}</div>`)).toBe(true);
  });

  it("the toss is a CENTRE card, outside the moment slot, which stays empty", () => {
    const toss = ON_AIR_SAMPLES.toss!;
    if (toss.kind !== "toss") throw new Error("PREMISE: sample kind");
    const html = draw(frameOf({ onAir: toss, phase: "out" }));
    expect(html.endsWith(`${markup(<OverlayTossCard moment={toss.moment} phase="out" />)}${SLOT_OPEN}</div>`), html).toBe(true);
  });

  it("a sponsor draws its card in the slot the design declares for its look, before the moment slot", () => {
    let checked = 0;
    for (const style of SPONSOR_STYLES) {
      const item = sponsorOnAir(style);
      if (item.kind !== "sponsor") throw new Error("PREMISE: sample kind");
      const box = LEGACY_BUG_DESIGN.sponsorSlots[style];
      const vars = `--ovl-sponsor-x:${box.x}px;--ovl-sponsor-y:${box.y}px;--ovl-sponsor-w:${box.width}px;--ovl-sponsor-h:${box.height}px;--ovl-slab-fold:${OVERLAY_MOMENT_FOLD_MS}ms`;
      const slot = `<div data-testid="ovl-sponsor-slot" data-slot="${style}" class="ovl-sponsor-slot" style="${vars}">${markup(
        <SponsorCardView card={item.card} style={style} phase="hold" />,
      )}</div>`;
      expect(draw(frameOf({ onAir: item })).endsWith(`${slot}${SLOT_OPEN}</div>`), style).toBe(true);
      checked++;
    }
    expect(checked).toBe(SPONSOR_STYLES.length);
  });

  it("its timing is the end-of-over card's own and its break order the declared kinds' order", () => {
    expect(LEGACY_BUG_DESIGN.overCard).toEqual({ holdMs: END_OF_OVER_HOLD_MS, beats: 2 });
    expect(LEGACY_BUG_DESIGN.breakOrder).toEqual(BREAK_ITEM_KINDS);
  });

  it("its boxes are the template registry's `bug` entry, verbatim (cb03490fcc template-registry.ts:112-131)", () => {
    expect(LEGACY_BUG_DESIGN.sceneCardSafeArea).toEqual({ x: 60, y: 54, width: 560, height: 296 });
    expect(LEGACY_BUG_DESIGN.sponsorSlots).toEqual({
      lower_third: { x: 60, y: 810, width: 1000, height: 120 },
      banner: { x: 60, y: 374, width: 560, height: 480 },
    });
  });
});
