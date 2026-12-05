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
import { builtinModules } from "@seazn/engine/sports";
import { overlayTossOf } from "@/lib/overlay-toss";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../index";
import { CRICKET_DESIGN } from "../cricket/cricket-design";
import { clockGoalDesign } from "../clock-goal/clock-goal-design";
import { setDesign } from "../set/set-design";
import { BREAK_ITEM_KINDS, type OnAirItem, type OutcomeMoment, type OverlayFrame, type SportDesign } from "../types";
import { matchDrawnMoment } from "@/lib/overlay-match-drawn";
import { ON_AIR_SAMPLES, SPONSOR_STYLES, frameOf } from "./_frame";
import { idleOf, sampleFrameFor, sponsorFrameFor } from "./_samples";
import { OVERLAY_SCENES } from "../../overlay-scenes";
import { phaseForScene, sceneFor } from "../../overlay-scene";
import { designSheetsText } from "./_design-sheets";

/** Groups 1-2 G4a: the clock-and-goal designs, one per sport. G4b switches the table to them; until then they are swept from their
 *  own factory (which memoises, so once the table holds them the set below dedupes them to the SAME objects). */
const CLOCK_GOAL_DESIGNS: readonly SportDesign[] = (["football", "hockey", "icehockey"] as const).map(clockGoalDesign);
/** Groups 1-2 G5a: the set designs, one per sport (tennis, badminton, table tennis, volleyball). G5b switches the table to them; until then
 *  they are swept from their own factory, which memoises, so once the table holds them the set below dedupes them to the SAME objects. */
const SET_DESIGNS: readonly SportDesign[] = (["tennis", "badminton", "tabletennis", "volleyball"] as const).map(setDesign);
const DESIGNS: readonly SportDesign[] = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN, ...CLOCK_GOAL_DESIGNS, ...SET_DESIGNS])];

/** A permutation: same length, every member present once. */
function isPermutation(order: readonly string[], of: readonly string[]): boolean {
  if (order.length !== of.length) return false;
  const seen = new Set(order);
  return seen.size === of.length && of.every((k) => seen.has(k));
}

const GLOBALS = join(dirname(fileURLToPath(import.meta.url)), "../../../../app/globals.css");
const CSS = readFileSync(GLOBALS, "utf8");
/** globals.css and every design sheet the overlay core loads (`core/design-sheets.ts`): the CSS a page that draws a design gets. */
const STYLESHEETS = [CSS, designSheetsText()].join("\n");

/** Every outcome producer the union names — a `Record` over the union, so tsc refuses a producer added to it and left off this list. */
const KNOWN_OUTCOME_MOMENTS: Record<OutcomeMoment, true> = { matchWon: true, matchDrawn: true };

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
    for (const d of CLOCK_GOAL_DESIGNS) expect(DESIGNS, `the sweep covers the clock-and-goal design for ${d.sports.join(",")}`).toContain(d);
    expect(CLOCK_GOAL_DESIGNS.length, "football, hockey, ice hockey").toBe(3);
    for (const d of SET_DESIGNS) expect(DESIGNS, `the sweep covers the set design for ${d.sports.join(",")}`).toContain(d);
    expect(SET_DESIGNS.length, "tennis, badminton, table tennis, volleyball").toBe(4);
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

  it("every design draws every SponsorStyle and every kind in its own draws", () => {
    expect(SPONSOR_STYLES.length, "PREMISE: the planner airs at least one style").toBeGreaterThan(0);
    // T6b Step 5: each sample is a whole FRAME (`_samples.ts`: the cricket cards draw from the cricket face, a sponsor look
    // only a card the plan holds), and "draws something" is its markup against the SAME frame with nothing on air.
    let checked = 0;
    for (const d of DESIGNS) {
      for (const kind of d.draws) {
        if (kind === "sponsor") continue;
        const frame = sampleFrameFor(kind);
        expect(frame, `${d.id}: no on-air sample for "${kind}" — add one to _frame.ts or _samples.ts`).toBeDefined();
        expect(draw(d, frame!), `${d.id}: "${kind}" on air draws something`).not.toBe(draw(d, idleOf(frame!)));
        checked++;
      }
      for (const style of SPONSOR_STYLES) {
        expect(d.sponsorSlots[style], `${d.id}: declares a ${style} slot`).toBeDefined();
        const frame = sponsorFrameFor(style);
        expect(draw(d, frame), `${d.id}: a ${style} sponsor draws something`).not.toBe(draw(d, idleOf(frame)));
        checked++;
      }
    }
    const expected = DESIGNS.reduce((n, d) => n + d.draws.filter((k) => k !== "sponsor").length + SPONSOR_STYLES.length, 0);
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBe(expected);
  });

  // Groups 1-2 (G1, review I3): T1's "every design draws moment, toss, over-card and sponsor" was cricket's own contract —
  // it would fail a set or clock-goal design, and the likely "fix" is declaring kinds a design does not draw. The rule is
  // per design, from facts the code already declares:
  //   - `moment` and `sponsor` always;
  //   - `toss` iff one of the design's sports has a toss arm in `overlayTossOf` (the toss sports are the ENGINE's, every
  //     registry module whose `eventSchemas` holds `<key>.toss`, each proven to have its arm by feeding its wire field);
  //   - `over-card` / `innings-card` iff the design's Component draws them (the sweep's own render check);
  //   - `break-card` iff the design declares `breakCards`.
  const TOSS_SPORTS = builtinModules.filter((m) => Object.hasOwn(m.eventSchemas ?? {}, `${m.key}.toss`)).map((m) => m.key);
  const TOSS_WIRE: Record<string, Parameters<typeof overlayTossOf>[0]> = {
    cricket: { cricketToss: { wonBySide: 0, elected: "bat" } },
    carrom: { carromToss: { firstBreakSide: 0 } },
    tennis: { tennisToss: { servesFirstSide: 0 } },
  };
  /** Does the overlay have an arm that builds a toss for this sport? Read by feeding the sport's wire field to `overlayTossOf`. */
  const hasTossArm = (sport: string): boolean => TOSS_SPORTS.includes(sport) && overlayTossOf(TOSS_WIRE[sport] ?? {})?.sport === sport;
  /** The violations of the `draws` rule for one design (empty = the design keeps it). */
  function drawsViolations(d: SportDesign): string[] {
    const out: string[] = [];
    for (const k of ["moment", "sponsor"] as const) if (!d.draws.includes(k)) out.push(`draws omits ${k}`);
    const arm = d.sports.some(hasTossArm);
    if (arm && !d.draws.includes("toss")) out.push(`a sport of the design has a toss arm but draws omits toss`);
    if (!arm && d.draws.includes("toss")) out.push(`draws toss though no sport of the design has a toss arm`);
    for (const kind of ["over-card", "innings-card"] as const) {
      const frame = sampleFrameFor(kind);
      if (frame === undefined) throw new Error(`premise: a ${kind} sample`);
      const drawn = draw(d, frame) !== draw(d, idleOf(frame));
      if (drawn && !d.draws.includes(kind)) out.push(`its Component draws ${kind} but draws omits it`);
      if (!drawn && d.draws.includes(kind)) out.push(`draws lists ${kind} but its Component draws nothing for it`);
    }
    const carded = d.breakCards.length > 0;
    if (carded && !d.draws.includes("break-card")) out.push(`declares breakCards but draws omits break-card`);
    if (!carded && d.draws.includes("break-card")) out.push(`draws break-card but declares no breakCards`);
    return out;
  }
  /** A design that draws nothing of its own: the two stubs below differ from it only in the sport they claim. */
  const stub = (sport: string): SportDesign => ({
    ...LEGACY_BUG_DESIGN,
    id: "default",
    sports: [sport],
    Component: () => null,
    draws: ["moment", "sponsor"],
    breakCards: [],
  });

  it("the toss sports are the engine's and each has an arm in overlayTossOf (the rule below leans on it; a toss sport with no arm FAILS by name)", () => {
    expect(TOSS_SPORTS.filter((k) => !(k in TOSS_WIRE)), "toss sports with no wire sample here").toEqual([]);
    let checked = 0;
    for (const k of TOSS_SPORTS) {
      expect(hasTossArm(k), `${k} declares a toss but overlayTossOf has no arm for it`).toBe(true);
      checked++;
    }
    expect(checked, "cricket, carrom, tennis").toBeGreaterThanOrEqual(3);
    expect(hasTossArm("football"), "football has no toss").toBe(false);
  });

  it("every design keeps the draws rule — designs × kinds, counted — and a design with no toss arm is not forced to draw one", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      expect(drawsViolations(d), `${d.id} [${d.sports.join(",")}]`).toEqual([]);
      checked += 6; // moment, sponsor, toss, over-card, innings-card, break-card
    }
    expect(checked).toBe(DESIGNS.length * 6);
    expect(checked).toBeGreaterThan(0);
    // The legacy bug keeps `toss`: it airs carrom's and, until G5b, tennis's toss card (C13, P21; temporary).
    expect(LEGACY_BUG_DESIGN.draws).toContain("toss");
    expect(CRICKET_DESIGN.draws).toContain("toss");
  });

  it("a stub declaring {moment, sponsor} for badminton is ACCEPTED; the same for tennis is REFUSED (tennis has a toss arm)", () => {
    expect(hasTossArm("badminton"), "premise: badminton has no toss arm").toBe(false);
    expect(drawsViolations(stub("badminton")), "badminton").toEqual([]);
    expect(hasTossArm("tennis"), "premise: tennis has a toss arm").toBe(true);
    const refused = drawsViolations(stub("tennis"));
    expect(refused.length, "tennis is refused").toBeGreaterThan(0);
    expect(refused.join("; ")).toMatch(/toss arm but draws omits toss/);
  });

  it("the rule has teeth both ways: a stub drawing toss for a sport with no arm, or omitting sponsor, is refused", () => {
    expect(drawsViolations({ ...stub("badminton"), draws: ["moment", "sponsor", "toss"] }).join("; ")).toMatch(/no sport of the design has a toss arm/);
    expect(drawsViolations({ ...stub("badminton"), draws: ["moment"] }).join("; ")).toMatch(/omits sponsor/);
    expect(drawsViolations({ ...stub("badminton"), draws: ["moment", "sponsor", "break-card"] }).join("; ")).toMatch(/declares no breakCards/);
    expect(drawsViolations({ ...stub("badminton"), breakCards: ["interval"] }).join("; ")).toMatch(/declares breakCards but draws omits break-card/);
  });

  // G1: the three new declarations exist on every design, in their closed value sets.
  it("every design declares `clock` (up | down), `breakCards` (an array) and `outcomeMoments` (an array of known producers); the bug and cricket declare none (C14)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      expect(["up", "down"], `${d.id}: clock`).toContain(d.clock);
      expect(Array.isArray(d.breakCards), `${d.id}: breakCards`).toBe(true);
      expect(Array.isArray(d.outcomeMoments), `${d.id}: outcomeMoments`).toBe(true);
      expect(d.outcomeMoments.filter((m) => !(m in KNOWN_OUTCOME_MOMENTS)), `${d.id}: outcomeMoments names only known producers`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
    expect(LEGACY_BUG_DESIGN.outcomeMoments).toEqual([]);
    expect(CRICKET_DESIGN.outcomeMoments).toEqual([]);
  });

  // Group 3 (H1): the DRAW slab (`graphic "matchDrawn"`) is raised by `matchDrawnMoment` for a design that lists it. No registered design
  // lists it yet (H6-H8 switch them, each with its own drawing), so what every design owes TODAY is that the slab, handed to its
  // Component on air, renders: no throw, a markup that differs from the idle one, and the headline the producer worded. The moment is
  // the REAL producer's (a fixture on both ends would prove the fixture).
  it("every design renders a `matchDrawn` moment on air without throwing — designs counted, markup differs from idle, the headline is drawn", () => {
    const moment = matchDrawnMoment({ live: { outcome: { kind: "draw" }, decidedSeq: 41, decidedType: "football.period" }, baselineSeq: 0, departed: false, msg: (k) => `<${k}>` })!;
    expect(moment, "premise: the producer raised the slab").toMatchObject({ kind: "matchDrawn", graphic: "matchDrawn" });
    let checked = 0;
    for (const d of DESIGNS) {
      if (!d.draws.includes("moment")) continue;
      const idle = draw(d, frameOf());
      const html = draw(d, frameOf({ onAir: { kind: "moment", moment } }));
      expect(html, `${d.id} [${d.sports.join(",")}]: a DRAW on air changes what is drawn`).not.toBe(idle);
      expect(html, `${d.id}: the slab's headline is drawn`).toContain(renderToStaticMarkup(createElement("i", null, moment.headline)).slice(3, -4));
      checked++;
    }
    expect(checked, "every design that draws moments").toBe(DESIGNS.filter((d) => d.draws.includes("moment")).length);
    expect(checked).toBeGreaterThan(0);
  });

  it("no design emits <a>, <audio>, <video>, <iframe> or an on* navigation", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const samples: OverlayFrame[] = [
        frameOf(),
        ...d.draws.filter((k) => k !== "sponsor").flatMap((k) => sampleFrameFor(k) ?? []),
        ...SPONSOR_STYLES.map(sponsorFrameFor),
      ];
      for (const sample of samples) {
        const onAir: OnAirItem | null = sample.onAir;
        const frame: OverlayFrame = { ...sample, scene: { scene: null, card: "upcoming" } };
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

  // T6b Step 5: a design's moment is not always the bug's slab — cricket draws its own banner (`cx-event--<look>`), styled
  // by its own sheet, which reaches the page through `core/design-sheets.ts` (`import-boundary.test.ts`). So every
  // modifier class (`block--modifier`) a design's moment draws must be defined in the app's stylesheets: globals.css and
  // every sheet it imports. The legacy bug keeps its own floor: a placed slab AND its slot.
  it("every modifier class a design's moment draws is one the app's stylesheets define (no unstyled moment)", () => {
    const moment = ON_AIR_SAMPLES.moment;
    expect(moment, "PREMISE: a moment sample").toBeDefined();
    let checked = 0;
    for (const d of DESIGNS) {
      const html = draw(d, frameOf({ onAir: moment! }));
      const classes = [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(/\s+/));
      const mods = [...new Set(classes.filter((c) => /^[a-z][a-z0-9-]*--[a-z0-9-]+$/.test(c)))];
      expect(mods.length, `${d.id}: its moment draws a modifier class`).toBeGreaterThanOrEqual(1);
      if (d === LEGACY_BUG_DESIGN) {
        expect(mods.filter((c) => /^(ovl-slab|ovl-moment-slot)--/.test(c)).length, `${d.id}: draws a placed slab and slot`).toBeGreaterThanOrEqual(2);
      }
      for (const cls of mods) {
        expect(STYLESHEETS, `${d.id}: .${cls} is defined`).toMatch(new RegExp(`\\.${cls}[\\s,{:.]`));
        checked++;
      }
    }
    console.log(`moment modifier classes checked: ${checked}`);
    expect(checked).toBeGreaterThan(0);
  });
});
