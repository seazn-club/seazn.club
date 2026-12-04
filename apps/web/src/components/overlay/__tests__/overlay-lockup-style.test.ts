// The shared title-sponsor lockup ("PRESENTED BY / <sponsor>") must be FELT as a different thing from the scoring panel (owner 2026-12-04). With every text at 30 px
// the difference cannot be size, so it is weight, colour and surface: the label is the lightest weight the page loads, in a muted ink; the name is not bold; the strip is
// a slightly different tone from the panel's board with a thin NEUTRAL top rule - the lime score colour stays exclusive to scoring. Colours come from the `--sport-*`
// tokens (no hex of their own), so this resolves every sport's palette and measures the composites the viewer sees against the owner's bars (label 4.5:1, name 7:1).
//
// Expected values are the owner's bars and the face loader's own weight list, never read back from the declaration under test. Counts reported; zero checked fails.
// `apps/web` vitest is `environment: "node"`: the paint is a pixel and is not asserted here (a browser spec owns it) - this holds the declarations and the arithmetic.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { V3_SKINS } from "@/components/v2/scorepad/v3/registry";
import { SPORT_PALETTES } from "@/components/v2/scorepad/v3/sport-theme";
import { declaredValue, parseCss, readGlobalsCss } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { blendOver, contrastRatio } from "@/lib/contrast";
import { OVERLAY_TOKENS } from "../overlay-tokens";
import { designSheetPaths } from "../designs/__tests__/_design-sheets";

const { sportKeys: SPORTS, paletteFor } = OVERLAY_TOKENS;
const RULES = parseCss(readGlobalsCss());
const HERE = dirname(fileURLToPath(import.meta.url));

/** The owner's bars (2026-12-04): the muted label at 30 px reads at 4.5:1, the sponsor's name at 7:1. */
const LABEL_FLOOR = 4.5;
const NAME_FLOOR = 7;
/** The scorebug's own weight: the lockup must read as lighter than it. */
const PANEL_WEIGHT = 700;

const lastOf = (selector: string, prop: string): string | undefined => {
  const rules = RULES.filter((r) => r.selector === selector);
  expect(rules.length, `anti-vacuity: ${selector} is declared`).toBeGreaterThan(0);
  let found: string | undefined;
  for (const r of rules) found = declaredValue(r, prop) ?? found;
  return found;
};

type Palette = ReturnType<typeof paletteFor>;
const TOKEN = /^var\(--sport-(board|board-2|ink|led)\)$/;
/** A `var(--sport-x)` to the sport's own hex. Anything else is a named premise: the lockup carries no colour of its own. */
function token(value: string, p: Palette): string {
  const m = TOKEN.exec(value.trim());
  if (m === null) throw new Error(`premise: "${value}" is a --sport-* token (the lockup carries no hex of its own)`);
  return p[m[1] === "board-2" ? "board2" : (m[1] as "board" | "ink" | "led")];
}
/** `color-mix(in srgb, <token> P%, <token | transparent>)` as the colour a viewer sees, `under` the surface a transparent stop lets through. */
function mix(value: string, p: Palette, under?: string): { hex: string; share: number } {
  const m = /^color-mix\(in srgb, (var\(--sport-[\w-]+\)) (\d+(?:\.\d+)?)%, (var\(--sport-[\w-]+\)|transparent)\)$/.exec(value.trim());
  if (m === null) throw new Error(`premise: "${value}" is \`color-mix(in srgb, <token> P%, <token|transparent>)\``);
  const share = Number(m[2]) / 100;
  const base = m[3] === "transparent" ? under : token(m[3]!, p);
  if (base === undefined) throw new Error("premise: a transparent stop needs the surface under it");
  return { hex: blendOver(token(m[1]!, p), base, share), share };
}

const surfaceOf = (p: Palette): string => {
  const decl = lastOf(".ovl-lockup", "background");
  expect(decl, ".ovl-lockup declares its surface").toBeDefined();
  // The surface is the board with a little of the ink mixed in: `color-mix(board (100-n)%, ink)`; the share of the ink is n.
  const m = /^color-mix\(in srgb, var\(--sport-board\) (\d+(?:\.\d+)?)%, var\(--sport-ink\)\)$/.exec(decl!.trim());
  if (m === null) throw new Error(`premise: .ovl-lockup background is the board with ink mixed in (got ${decl})`);
  return blendOver(p.ink, p.board, 1 - Number(m[1]) / 100);
};
const labelOf = (p: Palette, surface: string): string => mix(lastOf(".ovl-lockup-label", "color")!, p, surface).hex;
const nameOf = (p: Palette): string => token(lastOf(".ovl-lockup-name", "color") ?? lastOf(".ovl-lockup", "color")!, p);

describe("every palette the overlay draws (counted)", () => {
  it("premise: the sweep is the pad's eleven sports, and SPORT_PALETTES (overrides only) is a subset of them", () => {
    expect([...SPORTS].sort()).toEqual(Object.keys(V3_SKINS).sort());
    expect(SPORTS.length, "anti-vacuity").toBe(11);
    for (const k of Object.keys(SPORT_PALETTES)) expect(SPORTS, `SPORT_PALETTES names ${k}`).toContain(k);
  });

  it("the strip's surface is a different tone from the scoring board by 6-10 % ink, in every sport, and the surface is never the board itself", () => {
    const decl = lastOf(".ovl-lockup", "background")!;
    const inkShare = 1 - Number(/ (\d+(?:\.\d+)?)%,/.exec(decl)?.[1]) / 100;
    expect(inkShare, "the owner's band: 6-10 % of the ink mixed in").toBeGreaterThanOrEqual(0.06 - 1e-9);
    expect(inkShare).toBeLessThanOrEqual(0.1 + 1e-9);
    let checked = 0;
    let least = Number.POSITIVE_INFINITY;
    for (const sport of SPORTS) {
      const p = paletteFor(sport);
      const surface = surfaceOf(p);
      expect(surface, `${sport}: a different colour from the board ${p.board}`).not.toBe(p.board);
      least = Math.min(least, contrastRatio(surface, p.board));
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(SPORTS.length);
    expect(least, "the tone is a real step, not rounding").toBeGreaterThanOrEqual(1.04);
  });

  it(`the muted label clears ${LABEL_FLOOR}:1 and the name ${NAME_FLOOR}:1 on the strip's surface in every sport (composites, not solid ink)`, () => {
    let checked = 0;
    let minLabel = Number.POSITIVE_INFINITY;
    let minName = Number.POSITIVE_INFINITY;
    for (const sport of SPORTS) {
      const p = paletteFor(sport);
      const surface = surfaceOf(p);
      const label = labelOf(p, surface);
      const name = nameOf(p);
      const l = contrastRatio(label, surface);
      const n = contrastRatio(name, surface);
      minLabel = Math.min(minLabel, l);
      minName = Math.min(minName, n);
      expect(l, `${sport}: label ${label} on ${surface}`).toBeGreaterThanOrEqual(LABEL_FLOOR);
      expect(n, `${sport}: name ${name} on ${surface}`).toBeGreaterThanOrEqual(NAME_FLOOR);
      expect(l, `${sport}: the label is MUTED against the name (the hierarchy the owner asked for)`).toBeLessThan(n);
      checked++;
    }
    console.log(`lockup contrast over ${checked} palettes: label min ${minLabel.toFixed(2)}, name min ${minName.toFixed(2)}`);
    expect(checked, "anti-vacuity").toBe(11);
  });
});

describe("weight, colour and the top rule", () => {
  /** The weights the page loads for `--font-barlow`, read off the loader (a weight it does not load is a faux one, synthesised by the browser). */
  const loadedWeights = (): number[] => {
    const src = readFileSync(join(HERE, "../../../lib/fonts.ts"), "utf8");
    const m = /weight:\s*\[([^\]]+)\]/.exec(src);
    if (m === null) throw new Error("premise: lib/fonts.ts lists the weights the display face loads");
    return [...m[1]!.matchAll(/"(\d+)"/g)].map((x) => Number(x[1]));
  };

  it("the label is the LIGHTEST weight the face loads and the name is not bold: both are loaded weights (no faux) and lighter than the scorebug's 700", () => {
    const loaded = loadedWeights();
    expect(loaded.length, "anti-vacuity: the loader lists weights").toBeGreaterThan(0);
    const lightest = Math.min(...loaded);
    expect(lightest, "premise: a 500 is not loaded, so the lightest real weight is the floor of the choice").toBeGreaterThan(500);
    const label = Number(lastOf(".ovl-lockup-label", "font-weight"));
    const name = Number(lastOf(".ovl-lockup-name", "font-weight"));
    expect(label, "the label: the lightest loaded weight").toBe(lightest);
    expect(loaded, "the name's weight is one the page loads").toContain(name);
    expect(name, "the name is lighter than the scorebug's bold").toBeLessThan(PANEL_WEIGHT);
    expect(label).toBeLessThan(PANEL_WEIGHT);
  });

  it("no design restyles the lockup's weight: label and name keep the shared one in every design sheet (counted)", () => {
    let rules = 0;
    for (const sheet of designSheetPaths()) {
      const css = readFileSync(sheet, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const rule of parseCss(css)) {
        if (!/\.ovl-lockup-(label|name)\b/.test(rule.selector)) continue;
        rules++;
        expect(declaredValue(rule, "font-weight"), `${sheet.replace(/^.*designs\//, "")}: ${rule.selector}`).toBeUndefined();
      }
    }
    expect(rules, "anti-vacuity: the designs' lockup label and name rules").toBeGreaterThanOrEqual(6);
  });

  it("the label is muted ink (at most 65 % of --sport-ink) and the name is the solid ink", () => {
    const shared = mix(lastOf(".ovl-lockup-label", "color")!, paletteFor("football"), "#000000");
    expect(shared.share, "a muted label").toBeLessThanOrEqual(0.65);
    expect(shared.share).toBeGreaterThan(0.5);
    expect(nameOf(paletteFor("football"))).toBe(paletteFor("football").ink);
  });

  it("the top rule is 3 px and NEUTRAL: lime (--sport-led) stays exclusive to scoring, in the strip, its rule, the label and the name (counted)", () => {
    expect(lastOf(".ovl-lockup::before", "height"), "a thin rule").toBe("3px");
    let checked = 0;
    for (const [selector, prop] of [[".ovl-lockup", "background"], [".ovl-lockup::before", "background"], [".ovl-lockup-label", "color"], [".ovl-lockup-name", "color"]] as const) {
      const value = lastOf(selector, prop);
      if (value !== undefined) expect(value, `${selector} { ${prop} }`).not.toMatch(/--sport-led/);
      checked++;
    }
    expect(checked).toBe(4);
    // ...and it is a tone of the sport's own ink over its board (a muted line), so it follows the theme.
    const rule = lastOf(".ovl-lockup::before", "background")!;
    expect(rule).toMatch(/^color-mix\(in srgb, var\(--sport-ink\) \d+%, var\(--sport-board\)\)$/);
    // ...and it is SEEN: a graphical object on the strip's surface clears WCAG 1.4.11's 3:1 in every sport (a line nobody can see is no accent).
    const share = Number(/ (\d+)%,/.exec(rule)?.[1]) / 100;
    let seen = 0;
    let least = Number.POSITIVE_INFINITY;
    for (const sport of SPORTS) {
      const p = paletteFor(sport);
      const ratio = contrastRatio(blendOver(p.ink, p.board, share), surfaceOf(p));
      least = Math.min(least, ratio);
      expect(ratio, `${sport}: the top rule on the strip`).toBeGreaterThanOrEqual(3);
      seen++;
    }
    console.log(`lockup top rule over ${seen} palettes: min ${least.toFixed(2)}`);
    expect(seen, "anti-vacuity").toBe(11);
  });
});

describe("the designs' own lockup colours (house indigo, hex) clear the same bars", () => {
  const HEX = /^#[0-9a-f]{6}$/i;
  /** A design sheet's lockup colours: strip background, label colour, name colour (the name inherits the strip's `color` when it declares none). */
  function readSheet(file: string, scope: string): { bg: string; label: string; name: string } {
    const css = readFileSync(join(HERE, "../designs", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = parseCss(css);
    const of = (selector: string, prop: string): string | undefined => {
      let found: string | undefined;
      for (const r of rules) if (r.selector === selector) found = declaredValue(r, prop) ?? found;
      return found;
    };
    const bg = of(`${scope} .ovl-lockup`, "background");
    const label = of(`${scope} .ovl-lockup-label`, "color");
    const name = of(`${scope} .ovl-lockup-name`, "color") ?? of(`${scope} .ovl-lockup`, "color");
    for (const [what, v] of [["background", bg], ["label colour", label], ["name colour", name]] as const) {
      if (v === undefined || !HEX.test(v)) throw new Error(`premise: ${file} ${scope} lockup ${what} is a hex (got ${String(v)})`);
    }
    return { bg: bg!, label: label!, name: name! };
  }

  it("set, clock-and-goal and cricket: label >= 4.5:1 and name >= 7:1 on their own strip", () => {
    let checked = 0;
    for (const [file, scope] of [["set/set.css", ".st-lockup-slot"], ["clock-goal/clock-goal.css", ".cg-lockup-slot"], ["cricket/cricket.css", ".cx-lockup"]] as const) {
      const c = readSheet(file, scope);
      expect(contrastRatio(c.label, c.bg), `${file} label ${c.label} on ${c.bg}`).toBeGreaterThanOrEqual(LABEL_FLOOR);
      expect(contrastRatio(c.name, c.bg), `${file} name ${c.name} on ${c.bg}`).toBeGreaterThanOrEqual(NAME_FLOOR);
      checked++;
    }
    expect(checked).toBe(3);
  });
});
