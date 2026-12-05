// The cricket scene cards' versus connector, as the VIEWER reads it: the dictionary's own case ("vs"), never "VS". The owner's ruling 2026-12-04 (same family as
// `shared/__tests__/vs-connector-case.test.tsx`, the set and clock-goal tags): a connector is a word, not a label, so no stylesheet upper-cases it. Cricket's
// Starting-soon card (`cx-sn-teams`) and its Reconnecting card (`cx-sn-pair`) draw `overlay.slate.vs` in `.cx-sn-vs`, which upper-cased it to "VS"; the legacy slate
// (`.ovl-slate-vs`, `app/globals.css`) lower-cases it and is held here too, so neither can drift back.
//
// `apps/web` vitest is `environment: "node"` - there is no layout - so each line is read through the sheets' cascade (the real markup from the card's REAL
// component, `text-transform` inherited up the element chain), the closest a unit test gets to what the viewer reads. The names stay capitals through the
// name's own class: that is held too, with the connector beside them, so the test cannot pass by dropping the transform everywhere.
// Expected words come from the dictionaries, never from what a card drew. Every card, in all four locales; counts reported, zero checked fails.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cascadeWinner, declaredValue, parseCss, readGlobalsCss, type CssRule, type ElementSpec } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import type { OverlayFrame } from "../../types";
import { CRICKET_DESIGN } from "../cricket-design";
import { findAll } from "../../shared/__tests__/_shown-text";
import { dictOf } from "./_cricket-frame";
import { reconnectingFrame, startingFrame } from "./_scene-frames";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const START = Date.parse("2026-12-01T19:30:00.000Z");
const HERE = dirname(fileURLToPath(import.meta.url));

const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** The cricket sheet, then the app's global sheet, in one list: `order` renumbered so a later rule wins a tie, as in the page. */
const CRICKET_RULES: readonly CssRule[] = parseCss(strip(readFileSync(join(HERE, "../cricket.css"), "utf8"))).map((r, order) => ({ ...r, order }));
const GLOBAL_RULES: readonly CssRule[] = parseCss(strip(readGlobalsCss())).map((r, order) => ({ ...r, order }));

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }));

/** The `text-transform` that applies to the last element of `chain` under `rules`: its own winning rule, else the nearest ancestor's (it inherits). */
function transformUnder(rules: readonly CssRule[], chain: readonly ElementSpec[]): string {
  for (let i = chain.length - 1; i >= 0; i--) {
    const winner = cascadeWinner(rules, "text-transform", chain[i]!, chain.slice(0, i));
    if (winner !== undefined) return declaredValue(winner, "text-transform")!;
  }
  return "none";
}
function shown(rules: readonly CssRule[], chain: readonly ElementSpec[], text: string): string {
  const t = transformUnder(rules, chain);
  if (t === "uppercase") return text.toUpperCase();
  if (t === "lowercase") return text.toLowerCase();
  if (t === "none") return text;
  throw new Error(`premise: text-transform ${t} is not one this test reads (add it, do not guess)`);
}

describe("the cricket scene cards' connector keeps its dictionary case", () => {
  it("premise: the word is lower-case in every locale, so an upper-casing stylesheet is a difference the test can see", () => {
    for (const locale of LOCALES) {
      const word = dictOf(locale)["overlay.slate.vs"]!;
      expect(word, `${locale}: a dictionary word`).not.toBe("");
      expect(word, `${locale}: lower-case`).toBe(word.toLowerCase());
      expect(word.toUpperCase(), `${locale}: upper-casing changes it`).not.toBe(word);
    }
  });

  it("Starting soon and Reconnecting: `.cx-sn-vs` reads the dictionary's word as it is (not upper-cased), in all four locales (counted)", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const word = dictOf(locale)["overlay.slate.vs"]!;
      for (const [what, frame] of [["starting soon", startingFrame(START, { locale })], ["reconnecting", reconnectingFrame({ locale })]] as const) {
        const found = findAll(draw(frame), "cricket-scene-vs");
        expect(found, `${locale} ${what}: exactly one connector`).toHaveLength(1);
        expect(shown(CRICKET_RULES, found[0]!.chain, found[0]!.text), `${locale} ${what}`).toBe(word);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: 4 locales x 2 cards").toBe(8);
  });

  it("and the NAMES beside it stay capitals (the connector is the one thing the sheet leaves alone), so the test cannot pass by dropping the transform everywhere", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const frame of [startingFrame(START, { locale }), reconnectingFrame({ locale })]) {
        const names = findAll(draw(frame), "cricket-scene-name");
        expect(names.length, "premise: the card names both sides").toBe(2);
        for (const n of names) {
          expect(shown(CRICKET_RULES, n.chain, n.text), `${locale}: ${n.text}`).toBe(n.text.toUpperCase());
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: 4 locales x 2 cards x 2 names").toBe(16);
  });

  it("the legacy slate's connector (`.ovl-slate-vs`, globals.css) reads the word as it is in all four locales (counted)", () => {
    const span: ElementSpec = { tag: "span", classes: ["ovl-slate-vs"], attrs: { "data-testid": "ovl-slate-vs" } };
    let checked = 0;
    for (const locale of LOCALES) {
      const word = dictOf(locale)["overlay.slate.vs"]!;
      expect(shown(GLOBAL_RULES, [span], word), `${locale}: slate connector`).toBe(word);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
