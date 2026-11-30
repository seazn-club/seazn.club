// T1 (per-sport overlay plan, Batch 1; I17, N6, M10): the contract EVERY design keeps, swept over every design the
// table can hand out (its rows plus the fallback), counted. A design added later inherits these by being registered.
//
// "Draws" is proven design-agnostically: the markup with the item on air differs from the markup with nothing on air.
// What each design draws for a kind is that design's own test (`legacy-bug-design.test.tsx`).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../index";
import { BREAK_ITEM_KINDS, type OnAirItem, type OverlayFrame, type SportDesign } from "../types";
import { ON_AIR_SAMPLES, SPONSOR_STYLES, frameOf, sponsorOnAir } from "./_frame";
import { OVERLAY_SCENES } from "../../overlay-scenes";
import { phaseForScene, sceneFor } from "../../overlay-scene";

const DESIGNS: readonly SportDesign[] = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN])];

/** A permutation: same length, every member present once. */
function isPermutation(order: readonly string[], of: readonly string[]): boolean {
  if (order.length !== of.length) return false;
  const seen = new Set(order);
  return seen.size === of.length && of.every((k) => seen.has(k));
}

const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../app/globals.css"), "utf8");

const draw = (d: SportDesign, frame: OverlayFrame): string => renderToStaticMarkup(createElement(d.Component, { frame }));

/** Every element the design's OWN output holds (its children's internals are theirs). */
function elementsOf(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const c of node) elementsOf(c, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  return elementsOf((node.props as { children?: ReactNode }).children, out);
}

describe("the design contract", () => {
  it("PREMISE: the sweep has designs to sweep, and the permutation check refuses the empty and short orders", () => {
    expect(DESIGNS.length).toBeGreaterThan(0);
    expect(isPermutation([], BREAK_ITEM_KINDS), "[] is refused").toBe(false);
    expect(isPermutation(BREAK_ITEM_KINDS.slice(1), BREAK_ITEM_KINDS), "a missing kind is refused").toBe(false);
    expect(isPermutation([BREAK_ITEM_KINDS[0]!, BREAK_ITEM_KINDS[0]!, BREAK_ITEM_KINDS[1]!], BREAK_ITEM_KINDS), "a repeat is refused").toBe(false);
    expect(isPermutation([...BREAK_ITEM_KINDS].reverse(), BREAK_ITEM_KINDS), "any order is a permutation").toBe(true);
  });

  // T1 review m1 (Global Constraints): a design only DRAWS its frame — every timer, fetch and piece of state is the core's.
  // React throws on a hook called outside a render, so calling each design's top Component as a plain function, over
  // one frame per scene, proves it holds none. Its children are components React renders; they are theirs.
  it("every design's top Component is hookless", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      for (const s of OVERLAY_SCENES) {
        const frame = frameOf({ scene: sceneFor(phaseForScene(s.id), "live") });
        const call = d.Component as unknown as (p: { frame: OverlayFrame }) => unknown;
        expect(() => call({ frame }), `${d.id} × ${s.id}`).not.toThrow();
        checked++;
      }
    }
    expect(checked, "designs × scenes, read from the table").toBe(DESIGNS.length * OVERLAY_SCENES.length);
    expect(checked, "0 checked is a failure").toBeGreaterThan(0);
  });

  it("every design's breakOrder is a permutation of BREAK_ITEM_KINDS", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      expect(isPermutation(d.breakOrder, BREAK_ITEM_KINDS), `${d.id} [${d.sports.join(",")}]: ${d.breakOrder.join(",")}`).toBe(true);
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
  });

  it("every design draws every SponsorStyle and every kind in its own draws, and draws contains moment, toss, over-card, sponsor", () => {
    expect(SPONSOR_STYLES.length, "PREMISE: the planner airs at least one style").toBeGreaterThan(0);
    let checked = 0;
    for (const d of DESIGNS) {
      for (const k of ["moment", "toss", "over-card", "sponsor"] as const) expect(d.draws, `${d.id}: draws ${k}`).toContain(k);
      const idle = draw(d, frameOf());
      for (const kind of d.draws) {
        if (kind === "sponsor") continue;
        const item = ON_AIR_SAMPLES[kind];
        expect(item, `${d.id}: no on-air sample for "${kind}" — add one to _frame.ts`).toBeDefined();
        expect(draw(d, frameOf({ onAir: item! })), `${d.id}: "${kind}" on air draws something`).not.toBe(idle);
        checked++;
      }
      for (const style of SPONSOR_STYLES) {
        expect(d.sponsorSlots[style], `${d.id}: declares a ${style} slot`).toBeDefined();
        expect(draw(d, frameOf({ onAir: sponsorOnAir(style) })), `${d.id}: a ${style} sponsor draws something`).not.toBe(idle);
        checked++;
      }
    }
    const expected = DESIGNS.reduce((n, d) => n + d.draws.filter((k) => k !== "sponsor").length + SPONSOR_STYLES.length, 0);
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBe(expected);
  });

  it("no design emits <a>, <audio>, <video>, <iframe> or an on* navigation", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const items: (OnAirItem | null)[] = [
        null,
        ...d.draws.filter((k) => k !== "sponsor").map((k) => ON_AIR_SAMPLES[k] ?? null),
        ...SPONSOR_STYLES.map(sponsorOnAir),
      ];
      for (const onAir of items) {
        const frame = frameOf({ onAir, scene: { scene: null, card: "upcoming" } });
        const html = draw(d, frame);
        expect(html, `${d.id} ${onAir?.kind ?? "idle"}`).not.toMatch(/<(a|audio|video|iframe)[\s>]/i);
        for (const el of elementsOf(d.Component({ frame }))) {
          const handlers = Object.keys(el.props as object).filter((p) => /^on[A-Z]/.test(p));
          expect(handlers, `${d.id} ${onAir?.kind ?? "idle"}: ${String(el.type)}`).toEqual([]);
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("every slab and moment-slot modifier a design draws is one the stylesheet defines (no unstyled slab)", () => {
    const moment = ON_AIR_SAMPLES.moment;
    expect(moment, "PREMISE: a moment sample").toBeDefined();
    let checked = 0;
    for (const d of DESIGNS) {
      const html = draw(d, frameOf({ onAir: moment! }));
      const mods = [...html.matchAll(/\b(ovl-slab|ovl-moment-slot)--([a-z-]+)/g)]
        .map((m) => `${m[1]}--${m[2]}`)
        .filter((c) => !/--(in|hold|out)$/.test(c));
      expect(mods.length, `${d.id}: draws a placed slab and slot`).toBeGreaterThanOrEqual(2);
      for (const cls of mods) {
        expect(CSS, `${d.id}: .${cls} is defined`).toMatch(new RegExp(`\\.${cls}\\s*\\{`));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
