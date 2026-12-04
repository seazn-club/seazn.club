// Groups 1-2 G4a (review I1, I4): every word the clock cell can draw, in every locale, MEASURED against the cell's box.
//
// es / fr / nl words run longer than English ("APRÈS PROL." 323 px at 60 px against a 264 px cell): a fixed cell wrapped them into
// 120 px of text in a short box, over the video and the lockup. The cell is now as wide as its text (`width: max-content`), and this
// proves it, with the house face's OWN glyph advances (`assets/fonts/BarlowCondensed-Bold.ttf`, read by `_font-measure.ts`) at the
// sizes and letter-spacings READ OFF THE SHEET:
//   - the word list is DERIVED, never typed: every dictionary key under `overlay.clock.` (60 px interval / shoot-out words) and
//     `overlay.period.` (30 px period label), each template filled over the numbers and ordinals the ENGINE's period plans reach;
//   - the words the design really draws (`periodLabel` over every phase of every cfg, `intervalLabel` over every break kind the
//     module declares x every phase, `shootoutWord`) must all be among them, so a label the key scan missed fails by name;
//   - the cell's box is the sheet's (`width`, `min-width`, `padding`), and the bug it sits in is placed against the design's own
//     safe area, the core's watermark and the lockup slot.
// Every figure prints its count and zero checked fails.
import { describe, expect, it } from "vitest";
import { FORFEIT_TAG_KEY } from "@/lib/forfeit-tag";
import { overlayStartLabel } from "@/lib/overlay-model";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { periodPlanOf } from "@/server/overlay/clock-sport";
import { moduleOf, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { WATERMARK_BOX } from "../../../core/watermark";
import { BUG_BODY_H, BUG_RULE_H, BUG_TOP, LOCKUP_BOX, clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { STATUS_WORD_KEYS } from "../clock-cell";
import { intervalLabel, periodLabel, shootoutWord } from "../labels";
import { barlowBold } from "./_font-measure";
import { lineHeightPx } from "../../shared/__tests__/_digit-ink";
import { pxOf, valueOf } from "./_clock-goal-css";
import { dictOf, msgOf, reachableCfgs } from "./_group1-frames";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const SPORTS = Object.keys(CLOCK_GOAL_BREAK_CARDS) as ClockGoalSport[];

/** `12px` / `4.5px` -> number. A non-px value throws by name: the measure reads sizes, never guesses. */
const px = (v: string | undefined, what: string): number => {
  const m = v === undefined ? null : /^(-?\d+(?:\.\d+)?)px$/.exec(v.trim());
  if (m === null) throw new Error(`premise: ${what} is a px value (got ${String(v)})`);
  return Number(m[1]);
};
/** A px shorthand's parts (`0 18px` -> [0, 18]; `0 24px 0 12px` -> four). `0` is unitless in CSS. */
const parts = (v: string | undefined, what: string): number[] => (v ?? "").trim().split(/\s+/).map((p) => (p === "0" ? 0 : px(p, what)));

const WORD = { size: pxOf(".cg-clock--word b", "font-size"), spacing: pxOf(".cg-clock--word b", "letter-spacing") };
const SMALL = { size: pxOf(".cg-clock small", "font-size"), spacing: pxOf(".cg-clock small", "letter-spacing") };
const STATUS = { size: pxOf(".cg-clock--status b", "font-size"), spacing: pxOf(".cg-clock--status b", "letter-spacing") };
const READING = { size: pxOf(".cg-clock b", "font-size") };

/** The tag keys the cell can say for a credited result: the forfeit kinds `forfeitTag` answers with no ledger (an abandon's tag needs the
 *  ledger, which the overlay's payload does not carry, so the cell never says one). A walkover and a withdrawal share a key. */
const FORFEIT_CELL_TAG_KEYS: readonly string[] = [...new Set(Object.entries(FORFEIT_TAG_KEY).filter(([kind]) => !kind.startsWith("abandoned")).map(([, key]) => key))];

/** The numbers and ordinals the engine's own plans reach: every digit group of every phase of every cfg of every sport. */
function planNumbers(): { n: number[]; phases: number; plans: number } {
  const n = new Set<number>();
  let phases = 0;
  let plans = 0;
  for (const sport of SPORTS) {
    for (const [, cfg] of reachableCfgs(sport)) {
      const rig = newLedger(sport, { cfg });
      for (const phase of periodPlanOf(rig.module, rig.cfg) ?? []) {
        phases++;
        for (const d of phase.match(/\d+/g) ?? []) n.add(Number(d));
      }
      plans++;
    }
  }
  return { n: [...n].sort((a, b) => a - b), phases, plans };
}

type Role = "word" | "small" | "status";
interface Measured {
  locale: string;
  role: Role;
  /** The key (or the function) the word came from. */
  from: string;
  text: string;
  width: number;
}

/** Every word of one locale, derived from its dictionary: keys by prefix, templates filled over the plans' numbers and ordinals. */
function keyWords(locale: string, numbers: readonly number[]): Measured[] {
  const dict = dictOf(locale);
  const ordinals = Object.keys(dict).filter((k) => /^overlay\.ordinal\.\d+$/.test(k)).map((k) => dict[k]!);
  const out: Measured[] = [];
  // The status words an ended match's cell says (`clock-cell.tsx`'s own list) are set at the status size, by key.
  for (const [match, role] of [[(k: string) => k.startsWith("overlay.clock."), "word"], [(k: string) => (STATUS_WORD_KEYS as readonly string[]).includes(k), "status"], [(k: string) => k.startsWith("overlay.period.") || k === "overlay.header.notStarted", "small"], [(k: string) => FORFEIT_CELL_TAG_KEYS.includes(k), "word"]] as const) {
    for (const key of Object.keys(dict).filter(match)) {
      const template = dict[key]!;
      const holes = [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
      for (const h of holes) if (h !== "n" && h !== "ordinal") throw new Error(`premise: ${key} has a placeholder {${h}} the measure has no values for`);
      const fills = (hole: string): (string | number)[] => (hole === "n" ? [...numbers] : ordinals);
      const texts =
        holes.length === 0
          ? [template]
          : holes.length === 1
            ? fills(holes[0]!).map((v) => template.replaceAll(`{${holes[0]}}`, String(v)))
            : (() => {
                throw new Error(`premise: ${key} has two placeholders`);
              })();
      for (const text of texts) {
        const shown = text.toUpperCase();
        expect(barlowBold.missing(shown), `${locale} ${key}: a glyph the face lacks would be set in a fallback face`).toEqual([]);
        const f = role === "word" ? WORD : role === "status" ? STATUS : SMALL;
        out.push({ locale, role, from: key, text: shown, width: barlowBold.width(shown, f.size, f.spacing) });
      }
    }
  }
  return out;
}

describe("the clock cell fits every word it can draw, in every locale (I1)", () => {
  const { n: numbers, phases, plans } = planNumbers();

  it("premise: the sheet uppercases both words (the measure sets the uppercase text), and the numbers come from the engine's plans", () => {
    expect(valueOf(".cg-clock--word b", "text-transform")).toBe("uppercase");
    expect(valueOf(".cg-clock small", "text-transform")).toBe("uppercase");
    expect(numbers, `numbers off ${phases} phases over ${plans} cfgs`).toEqual(expect.arrayContaining([1, 2, 3, 4]));
    expect(plans).toBeGreaterThanOrEqual(SPORTS.length * 3);
  });

  it("the words the design draws (periods, intervals, shoot-outs) are all among the dictionary-derived list, in every locale (counted)", () => {
    let drawn = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const known = new Set(keyWords(locale, numbers).map((w) => `${w.role}|${w.text}`));
      const check = (role: Role, label: string | null, what: string) => {
        if (label === null) return;
        expect(known.has(`${role}|${label.toUpperCase()}`), `${locale} ${what}: "${label}" is drawn but no key-derived word matches it`).toBe(true);
        drawn++;
      };
      for (const sport of SPORTS) {
        const kinds = (moduleOf(sport).naturalBreaks?.kinds ?? []).map((k: { kind: string }) => k.kind);
        expect(kinds.length, `${sport}: the module declares its break kinds`).toBeGreaterThan(0);
        check("word", shootoutWord(sport, msg), `${sport} shoot-out`);
        for (const [name, cfg] of reachableCfgs(sport)) {
          const rig = newLedger(sport, { cfg });
          const plan = periodPlanOf(rig.module, rig.cfg)!;
          for (const phase of plan) {
            check("small", periodLabel(phase, plan, msg), `${sport} ${name} ${phase}`);
            for (const kind of kinds) check("word", intervalLabel({ kind, closedPhase: phase }, plan, msg), `${sport} ${name} ${kind}/${phase}`);
          }
        }
      }
    }
    console.log(`clock cell: ${drawn} drawn words checked against the key-derived list, over ${LOCALES.length} locales`);
    expect(drawn, "anti-vacuity: drawn words checked").toBeGreaterThan(LOCALES.length * 40);
  });

  it("the cell's box holds the widest word of each locale on ONE line at 30 px, and the bug it ends stays inside the safe area, clear of the watermark and the lockup", () => {
    const design = clockGoalDesign("football");
    const widthDecl = valueOf(".cg-clock", "width");
    const minWidth = pxOf(".cg-clock", "min-width");
    const [, padX] = parts(valueOf(".cg-clock", "padding"), ".cg-clock padding");
    expect(padX, "premise: the padding is `0 <x>px`").toBeGreaterThan(0);
    expect(widthDecl, "premise: the cell is as wide as its text").toBe("max-content");
    const cellHeight = pxOf(".cg-clock", "height");
    // The compact bug (owner ruling 2026-12-04) draws the reading and the period on ONE line: the cell is a row, its children's lines trimmed inside the row's height.
    expect(valueOf(".cg-clock", "flex-direction"), "premise: the cell is one line").toBe("row");
    const gap = pxOf(".cg-clock", "gap");
    for (const selector of [".cg-clock b", ".cg-clock--word b", ".cg-clock--status b", ".cg-clock small"]) {
      expect(pxOf(selector, "font-size"), `${selector}: the owner's 30, in every state of the cell`).toBe(30);
      expect(lineHeightPx(valueOf(selector, "line-height"), 30), `${selector}: its line fits the cell's ${cellHeight} px height`).toBeLessThanOrEqual(cellHeight);
    }
    expect(cellHeight, "the cell is a side row, no taller").toBeLessThanOrEqual(pxOf(".cg-side", "height"));
    // The reading is a number string, not a word: the widest the clock can print (three-digit minutes, two-digit seconds).
    // ...and the widest shoot-out tally the cell can read (`88 - 88`, two-digit tallies: a long sudden-death shoot-out).
    const tallyText = "88 \u2013 88";
    expect(barlowBold.missing(tallyText), "the face has the tally's glyphs").toEqual([]);
    const reading = Math.max(barlowBold.width("888:88", READING.size, 0), barlowBold.width(tallyText, READING.size, 0));

    // The bug around the cell, read off the sheet: each side is the kit stripe, a name cell as wide as its text up to its cap, the score cell; the divider between them.
    const side = pxOf(".cg-bar", "width") + pxOf(".cg-code", "max-width") + pxOf(".cg-score", "width");
    const divider = Number(/^([\d.]+)px/.exec(valueOf(".cg-side + .cg-side", "border-left") ?? "")?.[1]);
    expect(divider, "premise: the divider is `<n>px solid ...`").toBeGreaterThan(0);
    const bugLeft = pxOf(".cg-bug", "padding-left");

    let checked = 0;
    let widestWord = { locale: "", text: "", width: 0 };
    let widestCell = 0;
    for (const locale of LOCALES) {
      const words = keyWords(locale, numbers);
      expect(words.length, `${locale}: anti-vacuity - words measured`).toBeGreaterThan(30);
      // On one line a period (30 px) stands BESIDE the reading (a clock reading or a shoot-out tally), after the gap; an interval, shoot-out or
      // status word stands alone.
      const widthOf = (w: Measured): number => (w.role === "small" ? reading + gap + w.width : w.width);
      const content = Math.max(reading, ...words.map(widthOf));
      for (const w of words) if (widthOf(w) > widestWord.width) widestWord = { locale, text: w.text, width: widthOf(w) };
      // The cell's width as the sheet lays it out: as wide as its text + padding (never under `min-width`).
      const cellWidth = Math.max(minWidth, content + 2 * padX!);
      for (const w of words) expect(widthOf(w) + 2 * padX!, `${locale} ${w.from} "${w.text}": one line in the cell`).toBeLessThanOrEqual(cellWidth + 1e-6);
      widestCell = Math.max(widestCell, cellWidth);
      checked += words.length;

      // The bug's right edge: inside the safe area, left of the core's watermark.
      const bugRight = bugLeft + 2 * side + divider + cellWidth;
      const safe = design.sceneCardSafeArea;
      expect(bugRight, `${locale}: the bug stays inside the safe area`).toBeLessThanOrEqual(safe.x + safe.width);
      expect(bugRight, `${locale}: the bug stops before the core's watermark (${WATERMARK_BOX.x})`).toBeLessThanOrEqual(WATERMARK_BOX.x);
    }
    // The cell's box clears the lockup slot vertically, and sits inside the safe band.
    const cellBottom = BUG_TOP + BUG_RULE_H + cellHeight;
    expect(cellBottom, "the cell ends where the lockup slot begins (no overlap)").toBeLessThanOrEqual(LOCKUP_BOX.y);
    expect(BUG_TOP, "the bug starts at the safe area's top").toBe(design.sceneCardSafeArea.y);
    console.log(
      `clock cell: ${checked} words over ${LOCALES.length} locales; widest "${widestWord.text}" (${widestWord.locale}) = ${Math.round(widestWord.width)}px; widest cell ${Math.round(widestCell)}px (min ${minWidth}px)`,
    );
    expect(checked, "anti-vacuity: words checked across locales").toBeGreaterThan(LOCALES.length * 30);
    expect(widestWord.width, "anti-vacuity: the widest word is a real measurement").toBeGreaterThan(100);
  });

  it("before the start the scheduled time (the page's own string, an organiser's time in the reader's locale) is cut at its bound, never shrunk; every real label of every locale fits inside the bound, beside NOT STARTED, in the safe area", () => {
    const bound = pxOf(".cg-clock--sched b", "max-width");
    expect(valueOf(".cg-clock--sched b", "overflow"), "the unbounded string is cut, not wrapped or shrunk").toBe("hidden");
    expect(valueOf(".cg-clock--sched b", "font-size"), "the cut time keeps the cell's own 30").toBeUndefined();
    const [, padX] = parts(valueOf(".cg-clock", "padding"), ".cg-clock padding");
    const gap = pxOf(".cg-clock", "gap");
    const design = clockGoalDesign("football");
    const side = pxOf(".cg-bar", "width") + pxOf(".cg-code", "max-width") + pxOf(".cg-score", "width");
    const divider = Number(/^([\d.]+)px/.exec(valueOf(".cg-side + .cg-side", "border-left") ?? "")?.[1]);
    let labels = 0;
    let widest = 0;
    for (const locale of LOCALES) {
      const notStarted = barlowBold.width(dictOf(locale)["overlay.header.notStarted"]!.toUpperCase(), SMALL.size, SMALL.spacing);
      // The worst the cell can be before the start: the time cut at its bound, the gap, NOT STARTED, the padding.
      const worst = bound + gap + notStarted + 2 * padX!;
      expect(2 * side + divider + worst, `${locale}: the widest pre-start bug (time at its bound) stays left of the watermark and inside the safe area`).toBeLessThanOrEqual(Math.min(WATERMARK_BOX.x, design.sceneCardSafeArea.x + design.sceneCardSafeArea.width));
      for (let day = 0; day < 7; day++) {
        for (const minutes of [0, 30, 13 * 60 + 45]) {
          for (const tz of ["UTC", "Pacific/Auckland", "America/Los_Angeles"]) {
            const label = overlayStartLabel(new Date(Date.UTC(2026, 11, 6 + day, 0, minutes)).toISOString(), locale, tz);
            expect(label, `${locale}: a label is made`).not.toBeNull();
            expect(barlowBold.missing(label!), `${locale} "${label}": glyphs`).toEqual([]);
            const w = barlowBold.width(label!, READING.size, 0);
            expect(w, `${locale} ${tz} day ${day}: "${label}" fits the bound with room to spare`).toBeLessThanOrEqual(bound * 0.9);
            widest = Math.max(widest, w);
            labels++;
          }
        }
      }
    }
    console.log(`pre-start labels checked: ${labels}; widest ${widest.toFixed(0)}px of ${bound}px`);
    expect(labels, "anti-vacuity: 4 locales x 7 days x 3 times x 3 zones").toBe(4 * 7 * 3 * 3);
    // A string past the bound is cut: an organiser's 80-character label cannot grow the bug past the watermark.
    const absurd = barlowBold.width("Saturday the thirty-first of December at half past eleven in the evening".toUpperCase(), READING.size, 0);
    expect(absurd, "premise: an absurd label is wider than the bound, so the bound is what holds the cell").toBeGreaterThan(bound);
  });

  it("the lockup slot holds its words: the presented-by label in every locale, the logo and a name of the bug's own bound, on one line", () => {
    const labelSize = pxOf(".cg-lockup-slot .ovl-lockup-label", "font-size");
    const labelSpacing = pxOf(".cg-lockup-slot .ovl-lockup-label", "letter-spacing");
    const nameSize = pxOf(".cg-lockup-slot .ovl-lockup-name", "font-size");
    const nameSpacing = pxOf(".cg-lockup-slot .ovl-lockup-name", "letter-spacing");
    const [, padRight, , padLeft] = parts(valueOf(".cg-lockup-slot .ovl-lockup", "padding"), "lockup padding");
    const gap = pxOf(".cg-lockup-slot .ovl-lockup", "gap");
    const logo = pxOf(".cg-lockup-slot .ovl-lockup-logo", "width");
    const caps = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
    // The name is ellipsised, so it shrinks to what is left; it must still show a name as long as the bug allows a side.
    const nameFloor = BOX_NAME_MAX_CHARS * Math.max(...caps.map((c) => barlowBold.width(c, nameSize, nameSpacing)));
    let checked = 0;
    for (const locale of LOCALES) {
      const label = dictOf(locale)["overlay.sponsor.presentedBy"]!.toUpperCase();
      expect(barlowBold.missing(label), `${locale}: glyphs`).toEqual([]);
      const labelWidth = barlowBold.width(label, labelSize, labelSpacing);
      const used = padLeft! + labelWidth + gap + logo + gap + nameFloor + padRight!;
      expect(used, `${locale} "${label}" (${Math.round(labelWidth)}px) + logo + a ${BOX_NAME_MAX_CHARS}-capital name fit the ${LOCKUP_BOX.width}px lockup box`).toBeLessThanOrEqual(LOCKUP_BOX.width);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(LOCALES.length);
    // The lockup's own height holds its tallest child.
    expect(pxOf(".cg-lockup-slot .ovl-lockup-logo", "height")).toBeLessThanOrEqual(LOCKUP_BOX.height);
    expect(Math.round(labelSize * 1.2), "the label's line").toBeLessThanOrEqual(LOCKUP_BOX.height);
  });
});
