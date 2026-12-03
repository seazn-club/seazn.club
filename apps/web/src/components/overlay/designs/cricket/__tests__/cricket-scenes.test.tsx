// Per-sport overlay T6b, slice 2: the cricket design's SCENE CARDS — Starting soon, Result, Stream ended and Reconnecting
// (plan Task 6b Step 2; mock match-screens v2, owner picks "apply rec" 2026-11-29; R20 + R53: the phone is the primary
// host, so a scene's card sits alone on its own plate and nothing covers the frame beyond it).
//
// Every frame is the page's own: a REAL ledger through the loader's steps (`_cricket-frame.ts`), the slate's state from the
// real model, the decision from the core's own `sceneFor`, the whole through `buildFrame` (`_scene-frames.ts`). Every
// expected value is the dictionary's, the engine's (the scorecard and outcome of the same ledger), or the plain reading
// of the countdown (`ceil(remaining / 1 s)`, HH:MM:SS) — never the design's output (TEST-STRATEGY rule 2).
// Single sport: these are cricket's own scene cards.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import { parseCss, declaredValue, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { CARD_CLEARANCE_PX, cardRegionBeside, cardRegionFor } from "../../../canvas-geometry";
import { OverlayStage, type OverlayStageProps } from "../../../overlay-stage";
import { OverlaySceneBackdrop } from "../../../overlay-scene";
import { OverlayStaleMarker } from "../../../core/stale-marker";
import { resultLadderTexts, RESULT_RUNG_NAMES } from "../../../result-ladder";
import { manualChannel } from "../../../__tests__/_live-harness";
import type { OverlayFrame } from "../../types";
import { CRICKET_DESIGN, PLATE_RAISE_PX, SCENE_FLOOR_PX, SCENE_TAG_GAP_PX, TAG_BOTTOM_PX } from "../cricket-design";
import { CountdownFace } from "../countdown";
import { MAX_COUNT_SECONDS, REEL_SPECS, SHORTLY_AFTER_MS, countdownOf, reelDigitAt } from "../countdown-math";
import { NAMES, SIDES, STRESS_NAMES, STRESS_SIDES, dictOf, msgOf } from "./_cricket-frame";
import {
  chaseWon,
  endedFrame,
  inPlay,
  reconnectingFrame,
  resultFrame,
  sceneFrame,
  startingFrame,
  voidFrame,
} from "./_scene-frames";
import { attrOf, byTestId, classesOf, oneByTestId, textOf } from "./_markup";

// The stage's design lookup answers CRICKET_DESIGN for cricket for this file (the switch is Step 5, last): the R20 rows
// drive the REAL core, whose card the page would then draw is this design's.
vi.mock("../../index", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../index")>();
  const { CRICKET_DESIGN: cricketDesign } = await import("../cricket-design");
  return {
    ...orig,
    DESIGN_BY_SPORT: { ...orig.DESIGN_BY_SPORT, cricket: cricketDesign },
    designFor: (sportKey: string) => (sportKey === "cricket" ? cricketDesign : orig.designFor(sportKey)),
  };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS_TEXT = readFileSync(join(HERE, "../cricket.css"), "utf8");
const CSS: CssRule[] = parseCss(CSS_TEXT);
const EN = dictOf("en");
const en_ = msgOf("en");

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }));
/** The scene card's plate (the one element marked as the card), whole. */
const plateOf = (html: string): string => oneByTestId(html, "cricket-scene-card");
/** R22's form, from the ruling's own definition (the first token's first letter, a full stop, every other token). */
const ruled = (name: string): string => {
  const [first, ...rest] = name.trim().split(/\s+/);
  return `${first![0]}. ${rest.join(" ")}`;
};
/** The score as the mock draws it: the engine's "181/6" line as "181-6". */
const dashed = (big: string): string => big.replace("/", "-");
const cssValue = (selector: string, prop: string): string | undefined => {
  let found: string | undefined;
  for (const r of CSS.filter((x) => x.selector === selector)) found = declaredValue(r, prop) ?? found;
  return found;
};
const px = (v: string | undefined): number => Number(/^(-?\d+(?:\.\d+)?)px$/.exec(v ?? "")?.[1]);

const START = Date.parse("2026-12-01T19:30:00.000Z");
const META = { competition: "Summer T20 Cup", stage: "Semi-final" };

// =====================================================================================================================
describe("the scene card's place: one plate, alone, above the strip's plate (R20, R53)", () => {
  it("no scene card is drawn when the frame names none (the empty case)", () => {
    const live = sceneFrame(inPlay(), null);
    expect(live.scene).toEqual({ scene: null, card: null });
    const html = draw(live);
    expect(byTestId(html, "cricket-scene")).toEqual([]);
    expect(html).not.toContain("data-cover");
    // The core's own region check: a card the core could not lay out is never drawn, even when `sceneFor` named one.
    const named = { ...startingFrame(START), scene: { scene: "starting" as const, card: null } };
    expect(byTestId(draw(named), "cricket-scene")).toEqual([]);
  });

  it("exactly one plate per card kind, marked as the card, never a full-frame panel — and the strip is still drawn (counted 4)", () => {
    const frames: [string, OverlayFrame][] = [
      ["upcoming", startingFrame(START)],
      ["result", resultFrame()],
      ["ended", endedFrame()],
      ["reconnecting", reconnectingFrame("phone")],
    ];
    let checked = 0;
    for (const [kind, frame] of frames) {
      expect(frame.scene.card, `premise: the core names the ${kind} card`).toBe(kind);
      const html = draw(frame);
      const plates = byTestId(html, "cricket-scene-card");
      expect(plates, `${kind}: one plate`).toHaveLength(1);
      expect(attrOf(plates[0]!, "data-cover"), `${kind}: marked as the card`).toBe("card");
      expect(attrOf(oneByTestId(html, "cricket-scene"), "data-scene-card"), `${kind}: the wrapper names its card`).toBe(kind);
      expect(html, `${kind}: no scene panel`).not.toContain("cricket-scene-panel");
      expect(byTestId(html, "cricket-strip"), `${kind}: the score bug stays`).toHaveLength(1);
      checked++;
    }
    expect(checked).toBe(4);
    expect(readFileSync(join(HERE, "../scenes.tsx"), "utf8")).not.toContain("cricket-scene-panel");
  });

  it("R14: no scene card draws a Seazn word, mark or watermark — the core's watermark is the one mark (counted 7 frames)", () => {
    const frames = [
      startingFrame(START),
      startingFrame(null),
      resultFrame(),
      voidFrame("abandoned", { kind: "no_result" }),
      endedFrame(),
      reconnectingFrame("phone"),
      reconnectingFrame("compositor"),
    ];
    for (const frame of frames) {
      const html = draw(frame);
      const card = oneByTestId(html, "cricket-scene");
      expect(card, `${frame.scene.card}: no Seazn word`).not.toMatch(/seazn/i);
      expect(card, `${frame.scene.card}: no image at all`).not.toContain("<img");
      expect(html, `${frame.scene.card}: no watermark from the design`).not.toContain("ovl-watermark");
    }
    expect(frames.length).toBe(7);
  });

  it("the plate paints in its own box only: the wrapper takes the core's card region and paints nothing, no rule is full-frame", () => {
    const wrapper = CSS.filter((r) => r.selector === ".cx-scene");
    expect(wrapper.length, "the scene wrapper is styled").toBeGreaterThan(0);
    for (const prop of ["left", "width"]) {
      expect(cssValue(".cx-scene", prop), `.cx-scene ${prop} reads the core's region`).toMatch(/var\(--ovl-card-(x|w)\)/);
    }
    // The top is the region's, or the match tag's bottom where that is lower (`--cx-scene-top`, T6b review nit).
    expect(cssValue(".cx-scene", "top"), "the top is the box's own start").toBe("var(--cx-scene-top)");
    expect(cssValue(".cx-scene", "--cx-scene-top"), "the start is the lower of the region's top and the tag's bottom").toMatch(/^max\(var\(--ovl-card-y\), var\(--cx-tag-bottom\)\)$/);
    expect(cssValue(".cx-scene", "height"), "the height is the region's, trimmed to the floor").toMatch(/var\(--ovl-card-h\)/);
    const sceneRules = CSS.filter((r) => /^\.cx-(scene|sn)(?![a-z0-9])/.test(r.selector));
    expect(sceneRules.length, "anti-vacuity: the scene rules were found").toBeGreaterThanOrEqual(12);
    for (const r of sceneRules) {
      expect(declaredValue(r, "inset"), `${r.selector}: never inset`).toBeUndefined();
    }
    // The wrapper has no fill, no shadow and no border: only the plate (`.cx-sn`) is painted.
    for (const prop of ["background", "background-color", "box-shadow", "filter", "border", "backdrop-filter"]) {
      expect(cssValue(".cx-scene", prop), `.cx-scene ${prop}`).toBeUndefined();
    }
    expect(cssValue(".cx-sn", "background"), "the plate is the one fill").toBeDefined();
    // The plate is content-sized and centred in its region, not stretched across it.
    expect(cssValue(".cx-sn", "width")).not.toMatch(/100%/);
    expect(cssValue(".cx-scene", "z-index"), "below the strip").toBeDefined();
    expect(Number(cssValue(".cx-scene", "z-index"))).toBeLessThan(Number(cssValue(".cx-strip", "z-index")));
  });

  it("the scene floor is the strip plate's top less the card clearance, derived from the strip's declared numbers", () => {
    const strip = CRICKET_DESIGN.sceneCardSafeArea;
    // The plate sits on the strip's content floor: strip bottom less the inner padding, `plate height` tall.
    const plateTop = strip.y + strip.height - px(cssValue(".cx-inner", "padding")?.split(/\s+/)[2]) - px(cssValue(".cx-plate", "height"));
    expect(plateTop, "the plate's top, from the CSS").toBeCloseTo(897.6, 6);
    expect(strip.y - plateTop, "it rises above the strip by the declared raise").toBeCloseTo(PLATE_RAISE_PX, 6);
    expect(SCENE_FLOOR_PX).toBeCloseTo(plateTop - CARD_CLEARANCE_PX, 6);
    expect(SCENE_FLOOR_PX).toBeCloseTo(873.6, 6);
    // The core's region ends BELOW the floor (strip top less the clearance = 912), so the trim is real: the card is cut
    // back to the floor by the design, the core's region and slot-clearance invariant staying as they are.
    const region = cardRegionFor(strip)!;
    expect(region.y + region.height).toBeGreaterThan(SCENE_FLOOR_PX);
    expect(cssValue(".cx-scene", "height"), "the trim is in the CSS").toMatch(/--cx-scene-floor/);
  });

  it("with a sponsor carousel the card has the region beside the banner, which ends above the floor too", () => {
    const region = cardRegionFor(CRICKET_DESIGN.sceneCardSafeArea)!;
    const beside = cardRegionBeside(region, CRICKET_DESIGN.sponsorSlots.banner);
    expect(beside, "the carousel leaves the card a region").not.toBeNull();
    expect(beside!.y + beside!.height).toBeLessThanOrEqual(SCENE_FLOOR_PX);
  });

  it("the scene box starts below the match tag: the tag's bottom is the stylesheet's own sum, sits lower than the core's region top, and reaches `.cx` as a variable", () => {
    const pad = cssValue(".cx-tag", "padding")!.split(/\s+/);
    const fromCss = px(cssValue(".cx-tag", "top")) + px(pad[0]) + px(cssValue(".cx-tag-text", "line-height")) + px(pad[0]);
    expect(TAG_BOTTOM_PX, "the declared bottom is top + padding + one line + padding, read from the CSS").toBeCloseTo(fromCss, 6);
    const full = cardRegionFor(CRICKET_DESIGN.sceneCardSafeArea)!;
    const beside = cardRegionBeside(full, CRICKET_DESIGN.sponsorSlots.banner)!;
    for (const region of [full, beside]) {
      expect(TAG_BOTTOM_PX, `premise: the tag reaches below the region's top ${region.y}, or the max() in the CSS is dead`).toBeGreaterThan(region.y);
    }
    expect(draw(startingFrame(START))).toContain(`--cx-tag-bottom:${TAG_BOTTOM_PX}px`);
  });

  it("R77: the plate keeps a gap below the tag: the design declares it, writes it on `.cx`, and `.cx-sn` takes it as its top margin and gives it back from its max-height", () => {
    expect(SCENE_TAG_GAP_PX, "a real gap, not zero").toBeGreaterThan(0);
    expect(draw(startingFrame(START))).toContain(`--cx-tag-gap:${SCENE_TAG_GAP_PX}px`);
    expect(cssValue(".cx-sn", "margin-top"), "the gap is the plate's top margin").toBe("var(--cx-tag-gap)");
    expect(cssValue(".cx-sn", "max-height"), "the plate gives the margin back, so a plate that fills its box still ends with it").toBe("calc(100% - var(--cx-tag-gap))");
  });

  it("the top component stays hookless: a scene frame draws when the design is called as a plain function (counted 4)", () => {
    const frames = [startingFrame(START), resultFrame(), endedFrame(), reconnectingFrame("compositor")];
    for (const frame of frames) {
      expect(() => CRICKET_DESIGN.Component({ frame }), frame.scene.card ?? "").not.toThrow();
    }
    expect(frames.length).toBe(4);
  });
});

// =====================================================================================================================
describe("Starting soon (Option A)", () => {
  it("no start time: STARTING SOON, the pairing, and neither a countdown nor a Scheduled line", () => {
    const frame = startingFrame(null, { slateMeta: META });
    expect(frame.live.scheduledAtMs, "premise: the fixture carries no start").toBeUndefined();
    const plate = plateOf(draw(frame));
    expect(textOf(oneByTestId(plate, "cricket-scene-headline"))).toBe(EN["overlay.scene.startingSoon"]);
    expect(byTestId(plate, "cricket-scene-countdown")).toEqual([]);
    expect(textOf(plate)).not.toContain("Scheduled");
    expect(textOf(plate)).not.toContain(EN["overlay.scene.startsIn"]!);
    expect(textOf(oneByTestId(plate, "cricket-scene-context"))).toBe(`${META.competition} · ${META.stage}`);
    const names = byTestId(plate, "cricket-scene-name").map(textOf);
    expect(names, "both teams, drawn in full").toEqual([SIDES[0].name, SIDES[1].name]);
    expect(byTestId(plate, "cricket-scene-code").map(textOf)).toEqual(frame.model.sides.map((s) => s.short));
  });

  it("with a start: the countdown (pending until a clock is read), and the Scheduled line in the page's own start label", () => {
    const frame = startingFrame(START, { startLabel: "Sun 19:30" });
    expect(frame.live.scheduledAtMs, "premise: the wire carries the raw start").toBe(START);
    const plate = plateOf(draw(frame));
    const count = oneByTestId(plate, "cricket-scene-countdown");
    // A server render (and the first client frame) has no clock: the face is pending, never a guessed number.
    expect(attrOf(count, "data-count-state")).toBe("pending");
    expect(byTestId(plate, "cricket-scene-reel"), "six columns").toHaveLength(6);
    expect(byTestId(plate, "cricket-scene-headline"), "a countdown replaces the STARTING SOON line").toEqual([]);
    expect(textOf(oneByTestId(plate, "cricket-scene-scheduled"))).toBe(en_("overlay.scene.scheduled", { time: "Sun 19:30" }));
    expect(textOf(plate)).toContain(EN["overlay.scene.startsIn"]!);
    expect(textOf(plate), "no shortly phrase before the start").not.toContain(EN["overlay.scene.startingShortly"]!);
  });

  it("a start with no label (the model's own 'Not started' fallback) draws the countdown and no Scheduled line", () => {
    const frame = startingFrame(START, { startLabel: null });
    expect(frame.model.header.context, "premise: the model fell back to its own word").toBe(EN["overlay.header.notStarted"]);
    const plate = plateOf(draw(frame));
    expect(byTestId(plate, "cricket-scene-countdown")).toHaveLength(1);
    expect(byTestId(plate, "cricket-scene-scheduled")).toEqual([]);
    expect(textOf(plate)).not.toContain(EN["overlay.header.notStarted"]!);
  });

  it("a cancelled status is the card's word, with no countdown (a frame the core routes to Result, drawn defensively here)", () => {
    const base = startingFrame(START);
    const frame = { ...base, live: { ...base.live, status: "cancelled" } };
    const plate = plateOf(draw(frame));
    expect(textOf(oneByTestId(plate, "cricket-scene-headline"))).toBe(EN["overlay.status.cancelled"]);
    expect(byTestId(plate, "cricket-scene-countdown")).toEqual([]);
    expect(byTestId(plate, "cricket-scene-scheduled")).toEqual([]);
  });

  it("the faces: counting draws six columns and the shortly phrase waiting; due and far draw one phrase each", () => {
    const counting = countdownOf(65_500);
    const face = (state: Parameters<typeof CountdownFace>[0]["state"]) => renderToStaticMarkup(createElement(CountdownFace, { state, msg: en_ }));
    const c = face(counting);
    expect(attrOf(oneByTestId(c, "cricket-scene-countdown"), "data-count-state")).toBe("counting");
    expect(byTestId(c, "cricket-scene-reel")).toHaveLength(6);
    expect(textOf(oneByTestId(c, "cricket-scene-shortly"))).toBe(EN["overlay.scene.startingShortly"]);
    for (const key of ["hours", "minutes", "seconds"]) expect(textOf(c)).toContain(EN[`overlay.scene.count.${key}`]!);
    const due = face({ kind: "due" });
    expect(attrOf(oneByTestId(due, "cricket-scene-countdown"), "data-count-state")).toBe("due");
    expect(byTestId(due, "cricket-scene-reel")).toEqual([]);
    expect(textOf(due)).toBe(EN["overlay.scene.startingShortly"]);
    const far = face({ kind: "far" });
    expect(attrOf(oneByTestId(far, "cricket-scene-countdown"), "data-count-state")).toBe("far");
    expect(textOf(far)).toBe(EN["overlay.scene.startingSoon"]);
    const pending = face("pending");
    expect(attrOf(oneByTestId(pending, "cricket-scene-countdown"), "data-count-state")).toBe("pending");
    expect(byTestId(pending, "cricket-scene-reel")).toHaveLength(6);
    expect(textOf(pending), "pending draws no phrase of the wrong moment").not.toContain(EN["overlay.scene.startingShortly"]!);
  });
});

// =====================================================================================================================
describe("the countdown: never negative, no timer, the right number at every instant (R-pin: the value it OPENS at)", () => {
  it("countdownOf: due at or past the start, far beyond 99:59:59, otherwise counting from ceil(remaining) seconds", () => {
    expect(countdownOf(0).kind, "exactly due").toBe("due");
    expect(countdownOf(-1).kind).toBe("due");
    expect(countdownOf(-86_400_000).kind, "long past").toBe("due");
    expect(countdownOf(Number.NaN).kind, "an unreadable start is never a countdown").toBe("due");
    const rows: [number, number][] = [
      [1, 1],
      [999, 1],
      [1000, 1],
      [1001, 2],
      [2500, 3],
      [59_000, 59],
      [3_600_000, 3600],
      [MAX_COUNT_SECONDS * 1000, MAX_COUNT_SECONDS],
    ];
    for (const [remaining, seconds] of rows) {
      const c = countdownOf(remaining);
      expect(c.kind, `${remaining} ms`).toBe("counting");
      if (c.kind === "counting") {
        expect(c.seconds, `${remaining} ms`).toBe(seconds);
        expect(c.swapMs, "the phrase replaces the numbers a second after the start").toBe(remaining + SHORTLY_AFTER_MS);
        expect(c.reels.map((r) => r.id), "six columns, hours to seconds").toEqual(["h10", "h1", "m10", "m1", "s10", "s1"]);
        for (const r of c.reels) {
          expect(r.delayMs, `${r.id}: a start part-way through, never after`).toBeLessThanOrEqual(0);
          expect(-r.delayMs, `${r.id}: within one cycle`).toBeLessThan(r.cycleMs);
        }
      }
    }
    expect(countdownOf(MAX_COUNT_SECONDS * 1000 + 1).kind, "one past 99:59:59").toBe("far");
    expect(rows.length).toBe(8);
  });

  it("every quarter-second of every countdown reads the plain HH:MM:SS, and the phrase takes over a second after the start (counted)", () => {
    // The plain reading, from the card's own ruling: whole seconds remaining, rounded UP, never below zero.
    const plain = (remainingMs: number): string => {
      const s = Math.max(0, Math.ceil(remainingMs / 1000));
      const two = (n: number) => String(n).padStart(2, "0");
      return `${two(Math.floor(s / 3600))}${two(Math.floor((s % 3600) / 60))}${two(s % 60)}`;
    };
    const starts = [1, 400, 999, 1000, 1001, 2500, 3999, 59_999, 60_000, 61_250, 599_000, 3_599_750, 3_600_000, 36_000_500, 90_061_500, MAX_COUNT_SECONDS * 1000, MAX_COUNT_SECONDS * 1000 - 250];
    /** The instants worth reading: mount and the first ticks, the last two minutes and the second after the start, and every
     *  minute boundary (where a tens or an hours column turns over) with a tick either side. */
    const instants = (remaining: number): number[] => {
      const at = new Set<number>();
      const add = (t: number) => {
        if (t >= 0 && t <= remaining + SHORTLY_AFTER_MS - 1) at.add(Math.round(t));
      };
      for (let t = 0; t <= 5000; t += 250) add(t);
      for (let left = -999; left <= 130_000; left += 250) add(remaining - left);
      for (let minute = 60_000; minute <= remaining + 1000; minute += 60_000) {
        for (const tick of [-1000, 0, 1000]) for (const off of [-250, 0, 250]) add(remaining - (minute + tick + off));
      }
      return [...at];
    };
    let checked = 0;
    for (const remaining of starts) {
      const c = countdownOf(remaining);
      if (c.kind !== "counting") throw new Error(`${remaining}: premise — a counting state`);
      for (const t of instants(remaining)) {
        const shown = c.reels.map((r) => reelDigitAt(r, t)).join("");
        // A column's rest, once the start has passed and before the phrase takes over, is 00:00:00 (the mock's last second).
        expect(shown, `remaining ${remaining} ms, t = ${t} ms`).toBe(plain(remaining - t));
        checked++;
      }
      expect(c.swapMs, "the phrase never appears before the numbers reach zero").toBeGreaterThan(remaining);
    }
    console.log(`[T6b s2] countdown instants checked: ${checked}`);
    expect(checked, "anti-vacuity: the grid ran").toBeGreaterThan(3000);
    // The tens of minutes and seconds stop at 5; the units run 0-9 (the table is the face's, read off the engine of it).
    expect(REEL_SPECS.map((r) => r.digits)).toEqual([10, 10, 6, 10, 6, 10]);
  });

  it("the countdown module holds no timer, interval or frame loop, and the scene files read the clock nowhere but the mount", () => {
    let checked = 0;
    for (const file of ["../countdown-math.ts", "../countdown.tsx", "../scenes.tsx", "../result-card.tsx"]) {
      const src = readFileSync(join(HERE, file), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      for (const banned of ["setTimeout", "setInterval", "requestAnimationFrame", "fetch(", "console."]) {
        expect(src.includes(banned), `${file}: ${banned}`).toBe(false);
      }
      expect(src.includes("Date.now"), `${file}: the clock is read in the mount's layout effect only`).toBe(file === "../countdown.tsx");
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("reduced motion keeps the digits counting: the frozen rule is exempted for the countdown's own animations, by specificity", () => {
    const frozenAll = CSS.find((r) => r.selector === ".cx-frozen *");
    expect(frozenAll, "premise: the freeze rule exists").toBeDefined();
    expect(declaredValue(frozenAll!, "animation-duration")).toMatch(/0s !important/);
    for (const selector of [".cx-frozen .cx-count .cx-reel-strip", ".cx-frozen .cx-count .cx-swap"]) {
      const rule = CSS.find((r) => r.selector === selector);
      expect(rule, `${selector} is declared`).toBeDefined();
      expect(declaredValue(rule!, "animation-duration"), selector).toMatch(/var\(--cx-(dur|swap-dur)\) !important/);
      expect(declaredValue(rule!, "animation-delay"), selector).toMatch(/var\(--cx-(delay|swap)\) !important/);
    }
  });
});

// =====================================================================================================================
describe("Result (Option A): the ladder's headline, both totals, the highlights", () => {
  it("a decided match: the result sentence, the first paint on the FULL rung, and the ladder's probes OUTSIDE the plate", () => {
    const frame = resultFrame({ slateMeta: META });
    const sentence = frame.model.result!;
    expect(sentence, "premise: the model's sentence names the winner, not a key").toContain(SIDES[1].name);
    expect(sentence).not.toMatch(/fixture\.decidedBy/);
    const html = draw(frame);
    const plate = plateOf(html);
    const head = oneByTestId(plate, "cricket-scene-headline");
    expect(textOf(head)).toBe(sentence);
    expect(attrOf(head, "data-result-rung")).toBe(RESULT_RUNG_NAMES[0]);
    expect(attrOf(head, "data-result-ladder-settled"), "a server render is never settled").toBeUndefined();
    const probes = byTestId(oneByTestId(html, "cricket-scene"), "cricket-scene-probe");
    expect(probes.map(textOf), "the three rungs, measured").toEqual(resultLadderTexts(sentence, frame.model.resultShort));
    expect(byTestId(plate, "cricket-scene-probe"), "the probes are outside the plate (its own fit is never measured against them)").toEqual([]);
    expect(textOf(oneByTestId(plate, "cricket-scene-context"))).toBe(`${EN["overlay.slate.pillResult"]} · ${META.competition} · ${META.stage}`);
  });

  it("both totals as the engine reports them, the winner marked and only the winner, the codes in the tiles", () => {
    const l = chaseWon();
    const frame = resultFrame();
    const sc = l.scorecard();
    const plate = plateOf(draw(frame));
    const boxes = byTestId(plate, "cricket-scene-score-box");
    expect(boxes).toHaveLength(2);
    // The engine's innings totals (the scorecard), as `runs-wickets`: home batted first, away chased.
    const totals = SIDES.map((side) => {
      const innings = sc.innings.find((i) => i.side === side.id);
      return `${innings!.total.runs}-${innings!.total.wickets}`;
    });
    expect(sc.innings, "premise: two innings").toHaveLength(2);
    expect(boxes.map((b) => textOf(oneByTestId(b, "cricket-scene-score")))).toEqual(totals);
    expect(boxes.map((b) => textOf(oneByTestId(b, "cricket-scene-code")))).toEqual(frame.model.sides.map((s) => s.short));
    // The overs are the ENGINE's scorecard's for each side's innings, in the line's own "(overs)" form — never the model's `sub`,
    // which is the code under test's input and writes a whole over BARE ("(4)"). A whole over reads N.0 on every overs surface
    // (the strip pill, the innings card, the over card, mock v4/v5 and the marketing demo: T9, found by the seam walkthrough).
    const oversOf = SIDES.map((side) => sc.innings.find((i) => i.side === side.id)!.total.overs);
    expect(oversOf[0], "premise: the side that batted first closed its whole quota - a whole number of overs, which the engine writes N.0").toMatch(/^\d+\.0$/);
    expect(frame.model.sides[0]!.sub, "premise: the model's own line writes that whole over bare, so the right answer differs from it").not.toBe(`(${oversOf[0]})`);
    expect(oversOf[1], "premise: the chase is a PART over, which the engine and the line write alike (the positive pair)").toMatch(/^\d+\.[1-9]$/);
    expect(boxes.map((b) => textOf(oneByTestId(b, "cricket-scene-overs")))).toEqual(oversOf.map((o) => `(${o})`));
    const outcome = l.state().outcome as { kind: string; winner?: string } | null;
    expect(outcome?.winner, "premise: the engine names the chasing side the winner").toBe(SIDES[1].id);
    expect(boxes.map((b) => attrOf(b, "data-led"))).toEqual(["false", "true"]);
  });

  it("the top batter and bowler: the loader's names in R22's form, the engine's figures, and never its English detail", () => {
    const l = chaseWon();
    const frame = resultFrame();
    const hl = frame.faces.cricket!.highlights!;
    const sc = l.scorecard();
    const plate = plateOf(draw(frame));
    const boxes = byTestId(plate, "cricket-scene-highlight");
    expect(boxes.map((b) => attrOf(b, "data-role"))).toEqual(["batter", "bowler"]);
    const [batterBox, bowlerBox] = boxes as [string, string];
    expect(textOf(oneByTestId(batterBox, "cricket-scene-highlight-name"))).toBe(ruled(hl.batter!.name));
    expect(textOf(oneByTestId(bowlerBox, "cricket-scene-highlight-name"))).toBe(ruled(hl.bowler!.name));
    expect(textOf(oneByTestId(batterBox, "cricket-scene-highlight-line"))).toBe(hl.batter!.line);
    expect(textOf(oneByTestId(bowlerBox, "cricket-scene-highlight-line"))).toBe(hl.bowler!.line);
    expect(textOf(batterBox)).toContain(EN["overlay.slate.topBatter"]!);
    expect(textOf(bowlerBox)).toContain(EN["overlay.slate.topBowler"]!);
    // The figures are rows of the engine's own scorecard (membership, not a re-ranking).
    const batting = sc.innings.flatMap((i) => i.batting);
    const bowling = sc.innings.flatMap((i) => i.bowling);
    expect(batting.some((b) => NAMES[b.person] === hl.batter!.name && `${b.runs} (${b.balls})` === hl.batter!.line)).toBe(true);
    expect(bowling.some((b) => NAMES[b.person] === hl.bowler!.name && `${b.wickets}/${b.runs}` === hl.bowler!.line)).toBe(true);
    // `detail` is an English literal from the loader ("SR 600.0", "Econ 0.0"): the card routes it, never draws it.
    expect(hl.batter!.detail, "premise: the wire carries an English detail").toMatch(/^SR /);
    expect(textOf(plate)).not.toMatch(/\bSR \d|Econ \d/);
  });

  it("a masked name is drawn as the consent layer sent it (R22 would turn 'Kit M.' into 'K. M.'); one highlight alone fills the row; none, no row", () => {
    const base = resultFrame();
    const hl = base.faces.cricket!.highlights!;
    const masked = { ...hl, batter: { ...hl.batter!, name: "Kit M.", masked: true as const } };
    const withMask: OverlayFrame = { ...base, faces: { ...base.faces, cricket: { ...base.faces.cricket!, highlights: masked } } };
    expect(byTestId(plateOf(draw(withMask)), "cricket-scene-highlight-name").map(textOf)[0], "the masked batter").toBe("Kit M.");
    const alone: OverlayFrame = { ...base, faces: { ...base.faces, cricket: { ...base.faces.cricket!, highlights: { bowler: hl.bowler } } } };
    expect(byTestId(plateOf(draw(alone)), "cricket-scene-highlight").map((b) => attrOf(b, "data-role"))).toEqual(["bowler"]);
    const none: OverlayFrame = { ...base, faces: { ...base.faces, cricket: { ...base.faces.cricket!, highlights: null } } };
    const plate = plateOf(draw(none));
    expect(byTestId(plate, "cricket-scene-highlight")).toEqual([]);
    expect(byTestId(plate, "cricket-scene-score-box"), "the totals still draw").toHaveLength(2);
  });

  it("no result / abandoned: the status word, then the dictionary's no-result line, and the score as it stood — no sentence, no winner", () => {
    const noResult = { kind: "no_result" };
    const cases: [string, ReturnType<typeof voidFrame>, string | null, string][] = [
      ["abandoned, no_result", voidFrame("abandoned", noResult), EN["overlay.status.abandoned"]!, EN["matchCentre.result.no_result"]!],
      ["cancelled, no outcome", voidFrame("cancelled"), EN["overlay.status.cancelled"]!, EN["matchCentre.result.no_result"]!],
      // A held fixture (a level result awaiting the organiser) is NOT a no-result: its word is the headline, never a false claim.
      ["held (needs_decision)", voidFrame("needs_decision"), null, EN["overlay.status.held"]!],
    ];
    // The guards below are only tested if the frame GIVES them something to refuse. The real model never marks a side led once
    // a match ended with no verdict (`ledEntrantId`), and a void ledger carries no highlights, so both are put on the frame by
    // hand — a stale `led` on a side and a decided frame's top batter and bowler — and the premises below state it. The card's
    // own `markWinner` and `decided` guards are what keep them off the screen.
    const withHighlights = (frame: ReturnType<typeof voidFrame>): ReturnType<typeof voidFrame> => {
      const hl = resultFrame().faces.cricket!.highlights;
      expect(hl?.batter !== undefined && hl?.bowler !== undefined, "premise: a decided frame carries both highlights").toBe(true);
      const sides = frame.model.sides.map((side, i) => (i === 0 ? { ...side, led: true } : side)) as typeof frame.model.sides;
      return { ...frame, model: { ...frame.model, sides }, faces: { ...frame.faces, cricket: { ...frame.faces.cricket!, highlights: hl } } };
    };
    let checked = 0;
    for (const [name, plain, kicker, headline] of cases) {
      const frame = withHighlights(plain);
      expect(frame.model.sides.some((s) => s.led), `${name}: premise — a side is marked led, which the card must not draw`).toBe(true);
      expect(frame.faces.cricket!.highlights, `${name}: premise — highlights are on the face`).not.toBeNull();
      const plate = plateOf(draw(frame));
      expect(textOf(oneByTestId(plate, "cricket-scene-headline")), `${name}: headline`).toBe(headline);
      const k = byTestId(plate, "cricket-scene-kicker");
      if (kicker === null) expect(k, `${name}: no kicker`).toEqual([]);
      else expect(textOf(k[0]!), `${name}: kicker`).toBe(kicker);
      expect(byTestId(plate, "cricket-scene-score-box"), `${name}: the score as it stood`).toHaveLength(2);
      expect(byTestId(plate, "cricket-scene-score-box").map((b) => attrOf(b, "data-led")), `${name}: no winner`).toEqual(["false", "false"]);
      expect(byTestId(plate, "cricket-scene-highlight"), `${name}: no highlights`).toEqual([]);
      expect(byTestId(oneByTestId(draw(frame), "cricket-scene"), "cricket-scene-probe"), `${name}: no ladder`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a forfeit is not a no-result: the card never says 'no result' for the third void status, only for the two that have none", () => {
    // `OVERLAY_VOID_STATUSES` is cancelled / abandoned / forfeited; the card derives its no-result set from it MINUS the forfeit
    // (which holds an award, a verdict). A set typed as the whole list would draw the no-result line over a forfeit's own word.
    const line = EN["matchCentre.result.no_result"]!;
    const cases: [string, "abandoned" | "cancelled" | "forfeited", boolean][] = [
      ["abandoned", "abandoned", true],
      ["cancelled", "cancelled", true],
      ["forfeited", "forfeited", false],
    ];
    let checked = 0;
    for (const [name, status, isNoResult] of cases) {
      const headline = textOf(oneByTestId(plateOf(draw(voidFrame(status))), "cricket-scene-headline"));
      if (isNoResult) expect(headline, `${name}: the no-result line`).toBe(line);
      else expect(headline, `${name}: not the no-result line`).not.toBe(line);
      checked++;
    }
    expect(checked, "anti-vacuity: every void status drawn").toBe(cases.length);
  });
});

// =====================================================================================================================
describe("Stream ended (Option A): the score as it stands, never a winner (compositor, dormant path)", () => {
  it("undecided: STREAM ENDED, both scores, 'Match not finished' — nothing else, no farewell, no lime marker", () => {
    const frame = endedFrame();
    expect(frame.model.decided || frame.model.voided, "premise: the match is not over").toBe(false);
    expect(frame.model.sides.some((s) => s.led), "premise: the model marks the batting side as led — the card must not").toBe(true);
    const plate = plateOf(draw(frame));
    expect(textOf(oneByTestId(plate, "cricket-scene-kicker"))).toBe(EN["overlay.scene.ended.title"]);
    expect(byTestId(plate, "cricket-scene-score-box").map((b) => attrOf(b, "data-led"))).toEqual(["false", "false"]);
    expect(textOf(oneByTestId(plate, "cricket-scene-line"))).toBe(EN["overlay.scene.matchNotFinished"]);
    // The whole card's words: the title, each side's code and score, the line — no result sentence, no goodbye. The overs are
    // the engine's scorecard's (N.0 for a whole over), as the Result card's boxes draw them.
    const scorecard = inPlay().scorecard();
    const overs = SIDES.map((side) => `(${scorecard.innings.find((i) => i.side === side.id)!.total.overs})`);
    const words = [
      EN["overlay.scene.ended.title"],
      ...frame.model.sides.flatMap((s, i) => [s.short, dashed(s.big), overs[i]]),
      EN["overlay.scene.matchNotFinished"],
    ].join(" ");
    expect(textOf(plate)).toBe(words);
  });

  it("sequence: the winning ball takes it to Result, the same ball undone brings the Stream ended card back (the core's decision both ways)", () => {
    const won = chaseWon();
    const before = sceneFrame(won, "final", { upTo: won.tip - 1, row: { status: "in_play" } });
    expect(before.scene.card).toBe("ended");
    expect(attrOf(oneByTestId(draw(before), "cricket-scene"), "data-scene-card")).toBe("ended");
    const after = resultFrame();
    expect(attrOf(oneByTestId(draw(after), "cricket-scene"), "data-scene-card")).toBe("result");
    // After a void (the undo): the ledger's last ball voided, the fixture live again — the Result card is gone.
    const undone = won.fork();
    undone.undo(won.tip);
    const back = sceneFrame(undone, "final", { row: { status: "in_play" } });
    expect(back.scene.card, "premise: the engine no longer states an outcome").toBe("ended");
    expect(byTestId(draw(back), "cricket-scene-highlight")).toEqual([]);
  });
});

// =====================================================================================================================
describe("Reconnecting (Option A): the line the frame's feed names (I-2)", () => {
  it("one row per host: the card draws the line key frame.reconnectingFeed names, from the dictionary (counted 3)", () => {
    // The ruling (R63): phone and browser keep their video and lose the SCORE; the compositor loses the camera / stream.
    const want = { phone: "overlay.scene.reconnecting.scoreLine", browser: "overlay.scene.reconnecting.scoreLine", compositor: "overlay.scene.reconnecting.line" } as const;
    let checked = 0;
    for (const host of ["phone", "browser", "compositor"] as const) {
      const frame = reconnectingFrame(host, { slateMeta: META });
      expect(frame.reconnectingFeed, `${host}: the core's feed`).toBe(host === "compositor" ? "camera" : "score");
      const plate = plateOf(draw(frame));
      expect(textOf(oneByTestId(plate, "cricket-scene-line")), host).toBe(EN[want[host]]);
      expect(byTestId(plate, "cricket-scene-lamp"), `${host}: the signal lamp`).toHaveLength(1);
      expect(byTestId(plate, "cricket-scene-name").map(textOf), `${host}: the pairing in full`).toEqual([SIDES[0].name, SIDES[1].name]);
      expect(textOf(oneByTestId(plate, "cricket-scene-context")), host).toBe(`${META.competition} · ${META.stage}`);
      expect(textOf(plate), `${host}: no score on the card (the strip has it)`).not.toContain(dashed(frame.model.sides[0].big));
      checked++;
    }
    expect(checked).toBe(3);
  });
});

// =====================================================================================================================
describe("long names: FIT on every name the cards draw (Batch 3 stress data)", () => {
  it("the pairing, the totals' tiles and the highlights' names sit in FIT boxes, drawn in full (counted)", () => {
    const stress = { names: STRESS_NAMES, sides: STRESS_SIDES };
    const frames: [string, OverlayFrame][] = [
      ["starting", startingFrame(START, stress)],
      ["reconnecting", reconnectingFrame("phone", stress)],
    ];
    let checked = 0;
    for (const [kind, frame] of frames) {
      const html = plateOf(draw(frame));
      for (const side of STRESS_SIDES) {
        const at = html.indexOf(side.name.replace(/&/g, "&amp;").replace(/'/g, "&#x27;"));
        expect(at, `${kind}: ${side.name} is drawn whole`).toBeGreaterThan(0);
        expect(html.slice(html.lastIndexOf("<", at), at), `${kind}: ${side.name} in a FIT box`).toMatch(/\bcx-fit\b/);
        checked++;
      }
    }
    const result = resultFrame(stress);
    const hl = result.faces.cricket!.highlights!;
    const long: OverlayFrame = {
      ...result,
      faces: {
        ...result.faces,
        cricket: {
          ...result.faces.cricket!,
          highlights: { batter: { ...hl.batter!, name: STRESS_NAMES["H-1"]! }, bowler: { ...hl.bowler!, name: STRESS_NAMES["A-11"]! } },
        },
      },
    };
    const boxes = byTestId(plateOf(draw(long)), "cricket-scene-highlight");
    expect(boxes).toHaveLength(2);
    expect(boxes.map((b) => textOf(oneByTestId(b, "cricket-scene-highlight-name")))).toEqual([ruled(STRESS_NAMES["H-1"]!), ruled(STRESS_NAMES["A-11"]!)]);
    for (const box of boxes) {
      expect(classesOf(oneByTestId(box, "cricket-scene-highlight-name")), "a highlight's name").toContain("cx-fit");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2 * 2 + 2);
  });
});

// =====================================================================================================================
describe("D9: every scene text is 30 px or more at 1920 (FIT-shrunk text at least 75 % of its base)", () => {
  it("every font-size the scene's rules declare is ≥ 30 px, a FIT box's base too (counted)", () => {
    const rules = CSS.filter((r) => /^\.cx-(sn|count|reel|shortly|scene)(?![a-z0-9])/.test(r.selector));
    let checked = 0;
    const small: string[] = [];
    for (const r of rules) {
      const size = declaredValue(r, "font-size");
      if (size === undefined) continue;
      const num = Number(/^(?:calc\()?(\d+(?:\.\d+)?)(?:px|em)/.exec(size)?.[1]);
      expect(Number.isFinite(num), `${r.selector}: ${size} is a px size`).toBe(true);
      // An `em` size is relative to a parent in px (the reel's digits, the figure's parts): read it as its own size only when px.
      if (/px/.test(size) && num < 30) small.push(`${r.selector} ${size}`);
      checked++;
    }
    console.log(`[T6b s2 D9] scene font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the scene rules declare sizes").toBeGreaterThanOrEqual(15);
    expect(small, "no scene text under the 30 px floor").toEqual([]);
  });
});

// =====================================================================================================================
// R20 + I-1: the REAL core, each host. The backdrop is the core's (`solid` on the compositor, `see-through` elsewhere);
// the scene's card is the design's, alone, whichever host. Phone rows lead (R53).
describe("through the real core: scene × host (R20, I-1 — counted 9)", () => {
  const HOSTS = ["phone", "browser", "compositor"] as const;
  const SCENES = ["starting", "reconnecting", "final"] as const;
  /** What each scene's data and the card it must draw, from `sceneFor`'s table (R2005): starting → Upcoming on a scheduled
   *  fixture, reconnecting → Reconnecting on a live one, final → Stream ended on an undecided one. */
  const CARD = { starting: "upcoming", reconnecting: "reconnecting", final: "ended" } as const;

  function props(scene: (typeof SCENES)[number], host: (typeof HOSTS)[number]): OverlayStageProps {
    const frame = scene === "starting" ? startingFrame(START) : scene === "final" ? endedFrame() : reconnectingFrame("phone");
    return {
      fixtureId: "f1",
      initial: frame.live,
      realtime: false,
      sportKey: "cricket",
      sides: [SIDES[0], SIDES[1]],
      startLabel: scene === "starting" ? "Sun 19:30" : null,
      dict: en as Record<string, string>,
      decidedTemplates: decidedOutcomeTemplates((k) => k),
      liveDeps: manualChannel().deps,
      snapshotOnly: true,
      sceneOverride: scene,
      ...(host === "phone" ? { host: "phone" as const } : host === "compositor" ? { host: "compositor" as const } : { overlayKey: "OBS-K" }),
    };
  }

  /** Every element of the stage's tree, with the design's own component expanded in place (it is hookless). */
  function expand(node: unknown, out: ReactElement[] = []): ReactElement[] {
    if (Array.isArray(node)) {
      for (const child of node) expand(child, out);
      return out;
    }
    if (!isValidElement(node)) return out;
    out.push(node);
    if (node.type === CRICKET_DESIGN.Component) return expand((node.type as (p: unknown) => unknown)(node.props), out);
    return expand((node.props as { children?: unknown }).children, out);
  }

  it("every scene on every host: the host's backdrop from the core, the scene's card drawn alone from the design", () => {
    let checked = 0;
    for (const host of HOSTS) {
      for (const scene of SCENES) {
        const tree = renderIsland<OverlayStageProps>(OverlayStage, props(scene, host), expand).tree();
        const backdrops = tree.filter((el) => el.type === OverlaySceneBackdrop);
        expect(backdrops, `${host}/${scene}: exactly one backdrop`).toHaveLength(1);
        const backdrop = renderToStaticMarkup(backdrops[0]!);
        expect(backdrop, `${host}/${scene}`).toContain(`data-backdrop="${host === "compositor" ? "solid" : "see-through"}"`);
        const design = tree.find((el) => el.type === CRICKET_DESIGN.Component);
        expect(design, `${host}/${scene}: the stage drew the cricket design`).toBeDefined();
        const frame = (design!.props as { frame: OverlayFrame }).frame;
        // G10 F2: on the hosts that keep their video (phone, browser) a Reconnecting score draws NO centred card — the strip stays and
        // the core's stale marker is the line; the compositor (camera lost) keeps its card.
        const noCard = scene === "reconnecting" && host !== "compositor";
        const markers = tree.filter((el) => el.type === OverlayStaleMarker);
        expect(markers, `${host}/${scene}: the stale marker, only where the card went`).toHaveLength(noCard ? 1 : 0);
        expect(frame.scene.card, `${host}/${scene}: the core's card`).toBe(noCard ? null : CARD[scene]);
        const html = renderToStaticMarkup(design!);
        expect(byTestId(html, "cricket-scene-card"), `${host}/${scene}: the plate`).toHaveLength(noCard ? 0 : 1);
        if (!noCard) expect(attrOf(oneByTestId(html, "cricket-scene-card"), "data-cover"), `${host}/${scene}`).toBe("card");
        expect(html, `${host}/${scene}: no panel`).not.toContain("cricket-scene-panel");
        checked++;
      }
    }
    expect(checked, "hosts × scenes").toBe(HOSTS.length * SCENES.length);
    expect(checked).toBe(9);
  });

  it("the engine's registry still has cricket (the one sport this file's override names), and the file's sweep visited it", () => {
    let seen = 0;
    forEachSport(({ key }) => {
      if (key === "cricket") seen++;
    });
    expect(seen).toBe(1);
  });
});
