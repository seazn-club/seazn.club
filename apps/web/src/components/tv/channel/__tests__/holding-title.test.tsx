// The holding scene's title keeps its descenders (hall TV slideshow polish, 2026-12-13). The title is a two-line `-webkit-line-clamp`
// box, which needs `overflow: hidden`, and it drew at `line-height: 1`: Archivo's own ascent plus descent is more than one em, so the
// box ended above the tail of a "g" or a "p" and cut it flat ("Badminton Night" in the sign-off capture). `apps/web` vitest has no
// layout, so what is pinned here is the one fact that decides it: a box that clips its text must be at least as tall as the face's own
// line, whatever the competition is called.
//
// The face's line is the font file's, not a number the stylesheet chose: Archivo (what `tv-face.ts` loads), read from the woff2 the
// build serves with fontkit on 2026-12-13 - unitsPerEm 1000, hhea ascender 878, descender -210, lineGap 0 (OS/2 typo metrics the same,
// `useTypoMetrics` on). A line box shorter than ascender + descender clips the part of the glyph that is outside it, by half the
// shortfall on each side.
// Sport: not applicable (a competition's name, before anything has started).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { channelWords } from "@/server/slideshow-labels";
import { HoldingScene } from "../holding-scene";
import { attr, elements } from "./_markup";

/** Archivo's vertical metrics, in em: what a line of its text needs so no glyph is outside the box that holds it. */
const ARCHIVO = { unitsPerEm: 1000, ascender: 878, descender: 210, lineGap: 0 };
const LINE_EM = (ARCHIVO.ascender + ARCHIVO.descender + ARCHIVO.lineGap) / ARCHIVO.unitsPerEm;

const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../channel.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the rule whose selector is exactly `selector`, as a property map. */
function ruleOf(selector: string): Record<string, string> {
  const at = CSS.split("\n").findIndex((line) => line.trim() === `${selector} {`);
  expect(at, `channel.css has a rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const body = CSS.split("\n").slice(at + 1);
  const out: Record<string, string> = {};
  for (const line of body.slice(0, body.indexOf("}"))) {
    const m = /^\s*([a-z-]+):\s*(.+?);\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

const WORDS = channelWords("en");
const holding = (competitionName: string) =>
  renderToStaticMarkup(createElement(HoldingScene, { competitionName, startsAt: null, words: WORDS, locale: "en", timeZone: "Europe/Amsterdam" }));

describe("the holding title is never cut at its foot", () => {
  it("the face's own line is more than one em, which is what made a line-height of 1 cut the tails", () => {
    expect(LINE_EM, "Archivo's ascender + descender, from the font file").toBeCloseTo(1.088, 3);
    expect(LINE_EM).toBeGreaterThan(1);
  });

  it("the stylesheet gives a title that clips a line box at least as tall as the face's line", () => {
    const rule = ruleOf(".tvc .tvc-holding-name");
    // The premise the claim is about: this box clips (the line clamp needs it), so a short line box cuts the glyphs outside it.
    expect(rule["overflow"], "the title box clips: that is why its line must be tall enough").toBe("hidden");
    expect(rule["-webkit-line-clamp"], "and it is the two-line clamp").toBe("2");
    const lineHeight = Number(rule["line-height"]);
    expect(Number.isFinite(lineHeight), `line-height is a bare number (a multiple of the font size), read: ${rule["line-height"]}`).toBe(true);
    expect(lineHeight, "line-height holds Archivo's ascender and descender").toBeGreaterThanOrEqual(LINE_EM);
  });

  it("no padding stands in for the missing line: a clamp box draws the next line's top into its own padding", () => {
    const rule = ruleOf(".tvc .tvc-holding-name");
    for (const property of ["padding", "padding-bottom", "padding-block", "margin-bottom"]) {
      expect(rule[property], `the title rule declares no ${property}`).toBeUndefined();
    }
  });

  it("the markup puts the title in that very box, for any name, with nothing inline to undo the rule", () => {
    const names = [
      "Badminton Night", // the capture's own, a "g"
      "Gypsy Jumping Quiz Squad Spring Gala Weekend 2026 Grand Finale Over Thirty Fives", // wraps to the clamp's second line, g, p, y, j
      "Björk Çelik Öğrenci Şampiyonası", // diacritics and a descender that is not Latin-1 plain
      "日本語の大会", // another script entirely: the line box is the same box
    ];
    let checked = 0;
    for (const name of names) {
      const titles = elements(holding(name), "tvc-holding").flatMap((section) => [...section.matchAll(/<h2[^>]*>/g)].map((m) => m[0]));
      expect(titles, `${name}: one title`).toHaveLength(1);
      expect(attr(titles[0]!, "class"), `${name}: the class the stylesheet rule above is read for`).toBe("tvc-holding-name");
      // The only inline style is the name's own width variable; no line-height, overflow or height rides along to undo the rule.
      const style = attr(titles[0]!, "style") ?? "";
      expect(style, `${name}: inline style`).not.toMatch(/line-height|overflow|height|padding/);
      checked++;
    }
    expect(checked, "anti-vacuity: every name was checked").toBe(names.length);
  });
});
