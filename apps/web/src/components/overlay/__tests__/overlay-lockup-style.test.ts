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
import { cascadeWinner, declaredValue, parseCss, readGlobalsCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { blendOver, contrastRatio } from "@/lib/contrast";
import { OVERLAY_TOKENS } from "../overlay-tokens";
import { designSheetPaths } from "../designs/__tests__/_design-sheets";
import { frameOf } from "../designs/__tests__/_frame";
import { designFor } from "../designs";
import { findAll, findByClass, type Found } from "../designs/shared/__tests__/_shown-text";
import { msgOf } from "../designs/clock-goal/__tests__/_group1-frames";
import { barlowExtraBold, barlowSemiBold } from "../designs/clock-goal/__tests__/_font-measure";
import { FLOOR_EXCEPTIONS, floorViolation } from "./_text-floor";
import { GALLERY_SPONSOR_CARDS } from "../gallery-matrix";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SportKey } from "../designs/types";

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
  // The palette's own keys are the sport-theme tokens: `board`, `board-2`, `ink`, `led` (hyphen, not camel case).
  return p[m[1] as "board" | "board-2" | "ink" | "led"];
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

// ---------------------------------------------------------------------------------------------------------------------------------------
// The EFFECTIVE lockup of every sport's design: the real markup, drawn by the sport's own design, read through the cascade of the sheets
// the page loads (`globals.css`, then `core/design-sheets.ts`'s sheets, in that order). The set, clock-and-goal and cricket designs each
// carry rules of their own for the lockup, and a first restyle of `globals.css` alone never reached them (it painted the legacy design
// only): a test that reads `globals.css` cannot see an override, so this one reads what WINS.
// ---------------------------------------------------------------------------------------------------------------------------------------
const TITLE = { ...GALLERY_SPONSOR_CARDS[0]!, tier: SPONSOR_TIERS[0], logoUrl: null };

/** The cascade reader evaluates descendant combinators only (a `>`, `+` or `~` throws rather than guess): a rule using one is set aside - and none of them may be a lockup rule, or this reading would miss it. */
const readable = (selector: string): boolean => !/[>+~]/.test(selector.replace(/\([^)]*\)/g, ""));
const EVERY_RULE: readonly CssRule[] = [readGlobalsCss(), ...designSheetPaths().map((f) => readFileSync(f, "utf8"))]
  .flatMap((css) => parseCss(css.replace(/\/\*[\s\S]*?\*\//g, "")))
  .map((rule, order) => ({ ...rule, order }));
/** Every sheet the page loads, in load order (`globals.css`, then the design sheets as `core/design-sheets.ts` imports them), comments stripped (a `;` inside one would split a declaration), `order` renumbered across them. */
const PAGE_RULES: readonly CssRule[] = EVERY_RULE.filter((r) => readable(r.selector));
/** The `::before` rules, as rules on the element they decorate (the cascade reader does not match a pseudo-element, and every one of these shares that suffix, so the comparison between them is the same). */
const BEFORE_RULES: readonly CssRule[] = PAGE_RULES.filter((r) => r.selector.endsWith("::before")).map((r) => ({ ...r, selector: r.selector.slice(0, -"::before".length) }));

const INHERITED = new Set(["color", "font-weight"]);
/** The value `prop` has on the last element of `chain`: its own winning rule, else (for an inherited property) the nearest ancestor's. */
function effective(rules: readonly CssRule[], chain: readonly Found["chain"][number][], prop: string): string | undefined {
  for (let i = chain.length - 1; i >= 0; i--) {
    const winner = cascadeWinner(rules, prop, chain[i]!, chain.slice(0, i));
    if (winner !== undefined) return declaredValue(winner, prop);
    if (!INHERITED.has(prop)) return undefined;
  }
  return undefined;
}

interface Look {
  background: string | undefined;
  color: string | undefined;
  borderTop: string | undefined;
  beforeDisplay: string | undefined;
  beforeHeight: string | undefined;
  beforeBackground: string | undefined;
  alignItems: string | undefined;
  label: { color: string | undefined; weight: string | undefined; size: string | undefined; lineHeight: string | undefined; alignSelf: string | undefined };
  name: { color: string | undefined; weight: string | undefined; size: string | undefined; lineHeight: string | undefined; alignSelf: string | undefined };
  mono: { background: string | undefined; color: string | undefined; size: string | undefined };
}

/** What `sport`'s own design draws for the title lockup, resolved through the page's cascade. */
function lookOf(sport: SportKey): Look {
  const html = renderToStaticMarkup(createElement(designFor(sport).Component, { frame: frameOf({ sportKey: sport, msg: msgOf("en"), titleSponsor: TITLE }) }));
  const strip = findAll(html, "ovl-title-lockup");
  expect(strip, `${sport}: exactly one title lockup is drawn`).toHaveLength(1);
  const chain = strip[0]!.chain;
  const part = (cls: string): Found["chain"] => {
    const found = findByClass(html, cls);
    expect(found, `${sport}: exactly one .${cls}`).toHaveLength(1);
    return found[0]!.chain;
  };
  const label = part("ovl-lockup-label");
  const name = part("ovl-lockup-name");
  const mono = part("ovl-lockup-mono");
  return {
    background: effective(PAGE_RULES, chain, "background"),
    color: effective(PAGE_RULES, chain, "color"),
    borderTop: effective(PAGE_RULES, chain, "border-top"),
    beforeDisplay: effective(BEFORE_RULES, chain, "display"),
    beforeHeight: effective(BEFORE_RULES, chain, "height"),
    beforeBackground: effective(BEFORE_RULES, chain, "background"),
    alignItems: effective(PAGE_RULES, chain, "align-items"),
    label: { color: effective(PAGE_RULES, label, "color"), weight: effective(PAGE_RULES, label, "font-weight"), size: effective(PAGE_RULES, label, "font-size"), lineHeight: effective(PAGE_RULES, label, "line-height"), alignSelf: effective(PAGE_RULES, label, "align-self") },
    name: { color: effective(PAGE_RULES, name, "color"), weight: effective(PAGE_RULES, name, "font-weight"), size: effective(PAGE_RULES, name, "font-size"), lineHeight: effective(PAGE_RULES, name, "line-height"), alignSelf: effective(PAGE_RULES, name, "align-self") },
    mono: { background: effective(PAGE_RULES, mono, "background"), color: effective(PAGE_RULES, mono, "color"), size: effective(PAGE_RULES, mono, "font-size") },
  };
}

/** A painted colour as the viewer sees it: a `--sport-*` token, or `color-mix(in srgb, A P%, B)` of tokens (B may be `transparent`, then `under` shows through).
 *  Anything else - above all a hex literal of a design's own - is a named premise failure: the lockup carries no colour but the sport's. */
function paint(value: string | undefined, p: Palette, what: string, under?: string): string {
  if (value === undefined) throw new Error(`premise: ${what} is declared`);
  const v = value.trim();
  const tok = TOKEN.exec(v);
  if (tok !== null) return token(v, p);
  const m = /^color-mix\(in srgb, (var\(--sport-[\w-]+\)) (\d+(?:\.\d+)?)%, (var\(--sport-[\w-]+\)|transparent)\)$/.exec(v);
  if (m === null) throw new Error(`premise: ${what} is a --sport-* token or a mix of two (got "${v}" - a hex of its own cannot follow the sport's palette)`);
  const base = m[3] === "transparent" ? under : token(m[3]!, p);
  if (base === undefined) throw new Error(`premise: ${what} is over a surface`);
  return blendOver(token(m[1]!, p), base, Number(m[2]) / 100);
}
/** The colour component of `3.6px solid <colour>`. */
const borderColour = (v: string | undefined): string | undefined => (v === undefined ? undefined : /^\S+\s+solid\s+(.+)$/.exec(v.trim())?.[1]);

describe("the effective lockup of EVERY sport's design clears the bars on EVERY palette (cascade-resolved, counted)", () => {
  // Lazy: a failure while reading must be a NAMED test failing, never a suite that fails to collect (and reports zero tests).
  let memo: { sport: string; look: Look }[] | undefined;
  const looks = (): { sport: string; look: Look }[] => (memo ??= SPORTS.map((sport) => ({ sport, look: lookOf(sport as SportKey) })));

  it("premise: the rules the cascade reader cannot evaluate (a `+`, `>` or `~` combinator) include no lockup rule", () => {
    const aside = EVERY_RULE.filter((r) => !readable(r.selector));
    expect(aside.length, "anti-vacuity: some rules are set aside (the premise is exercised)").toBeGreaterThan(0);
    expect(aside.filter((r) => /lockup/.test(r.selector)).map((r) => r.selector), "lockup rules the reading would miss").toEqual([]);
  });

  it("premise: the sweep reaches the four designs the registry holds (set, clock-and-goal, cricket, legacy) through their own components", () => {
    expect(looks().length, "anti-vacuity").toBe(11);
    const names = new Set(SPORTS.map((s) => designFor(s as SportKey).Component));
    // Distinct components: three set/clock-goal factories share one per design - at least the four kinds must be present.
    expect(new Set(SPORTS.map((s) => designFor(s as SportKey).lockupBox.width)).size, "the designs place their lockups differently").toBeGreaterThanOrEqual(3);
    expect(names.size).toBeGreaterThanOrEqual(4);
  });

  it("no design paints a colour of its own: every effective lockup colour is a token or a mix of tokens, and lime is nowhere (counted)", () => {
    let painted = 0;
    for (const { sport, look } of looks()) {
      const p = paletteFor(sport);
      const surface = paint(look.background, p, `${sport}: the strip's background`);
      const colours: [string, string | undefined, string | undefined][] = [
        ["strip colour", look.color, undefined],
        ["label colour", look.label.color, surface],
        ["name colour", look.name.color, undefined],
        ["monogram tile", look.mono.background, undefined],
        ["monogram letter", look.mono.color, undefined],
      ];
      for (const [what, value, under] of colours) {
        paint(value, p, `${sport}: ${what}`, under);
        expect(value, `${sport}: ${what} is not the lime score colour`).not.toMatch(/--sport-led/);
        painted++;
      }
      // The rule is whichever of the two a design draws, and exactly one of them (two would be a double rule, none no rule).
      const viaBefore = look.beforeDisplay !== "none";
      const viaBorder = borderColour(look.borderTop) !== undefined;
      expect(Number(viaBefore) + Number(viaBorder), `${sport}: the top rule is drawn ONCE (a ::before, or the strip's border)`).toBe(1);
      const ruleValue = viaBefore ? look.beforeBackground : borderColour(look.borderTop);
      expect(ruleValue, `${sport}: the rule is not lime`).not.toMatch(/--sport-led/);
      paint(ruleValue, p, `${sport}: the top rule`);
      painted++;
    }
    expect(painted, "anti-vacuity: 11 sports x (5 colours + the rule)").toBe(11 * 6);
  });

  it(`label >= ${LABEL_FLOOR}:1 and name >= ${NAME_FLOOR}:1 on the strip, the rule and the monogram tile >= 3:1, the monogram's letter >= ${LABEL_FLOOR}:1 on its tile - every design's look on every palette`, () => {
    let checked = 0;
    const least = { label: Infinity, name: Infinity, rule: Infinity, tile: Infinity, letter: Infinity };
    for (const { sport: ofSport, look } of looks()) {
      for (const palette of SPORTS) {
        const p = paletteFor(palette);
        const where = `${ofSport}'s design on ${palette}'s palette`;
        const surface = paint(look.background, p, `${where}: surface`);
        const label = paint(look.label.color, p, `${where}: label`, surface);
        const name = paint(look.name.color, p, `${where}: name`);
        const viaBefore = look.beforeDisplay !== "none";
        const rule = paint(viaBefore ? look.beforeBackground : borderColour(look.borderTop), p, `${where}: rule`);
        const tile = paint(look.mono.background, p, `${where}: tile`);
        const letter = paint(look.mono.color, p, `${where}: letter`);
        const r = {
          label: contrastRatio(label, surface),
          name: contrastRatio(name, surface),
          rule: contrastRatio(rule, surface),
          tile: contrastRatio(tile, surface),
          letter: contrastRatio(letter, tile),
        };
        expect(r.label, `${where}: label ${label} on ${surface}`).toBeGreaterThanOrEqual(LABEL_FLOOR);
        expect(r.name, `${where}: name ${name} on ${surface}`).toBeGreaterThanOrEqual(NAME_FLOOR);
        expect(r.rule, `${where}: rule ${rule} on ${surface}`).toBeGreaterThanOrEqual(3);
        expect(r.tile, `${where}: monogram tile ${tile} on ${surface}`).toBeGreaterThanOrEqual(3);
        expect(r.letter, `${where}: monogram letter ${letter} on ${tile}`).toBeGreaterThanOrEqual(LABEL_FLOOR);
        expect(r.label, `${where}: the label is MUTED against the name`).toBeLessThan(r.name);
        for (const k of Object.keys(least) as (keyof typeof least)[]) least[k] = Math.min(least[k], r[k]);
        checked++;
      }
    }
    console.log(`lockup effective sweep ${checked} cells: ${Object.entries(least).map(([k, v]) => `${k} min ${v.toFixed(2)}`).join(", ")}`);
    expect(checked, "anti-vacuity: 11 designs x 11 palettes").toBe(121);
  });

  it("weight and surface: every design's label and name are the lightest loaded weight, and the strip is the board with 6-10 % ink (counted)", () => {
    const src = readFileSync(join(HERE, "../../../lib/fonts.ts"), "utf8");
    const loaded = [...(/weight:\s*\[([^\]]+)\]/.exec(src)?.[1] ?? "").matchAll(/"(\d+)"/g)].map((x) => Number(x[1]));
    expect(loaded.length, "anti-vacuity: the loader lists weights").toBeGreaterThan(0);
    let checked = 0;
    for (const { sport, look } of looks()) {
      expect(Number(look.label.weight), `${sport}: the label's weight`).toBe(Math.min(...loaded));
      expect(loaded, `${sport}: the name's weight is loaded (no faux)`).toContain(Number(look.name.weight));
      expect(Number(look.name.weight), `${sport}: the name is not bold`).toBeLessThan(PANEL_WEIGHT);
      const m = /^color-mix\(in srgb, var\(--sport-board\) (\d+(?:\.\d+)?)%, var\(--sport-ink\)\)$/.exec((look.background ?? "").trim());
      expect(m, `${sport}: the strip is the board with ink mixed in (got ${look.background})`).not.toBeNull();
      const ink = 1 - Number(m![1]) / 100;
      expect(ink, `${sport}: 6-10 % ink`).toBeGreaterThanOrEqual(0.06 - 1e-9);
      expect(ink).toBeLessThanOrEqual(0.1 + 1e-9);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(11);
  });

  it("sizes, cascade-resolved for every design: the label is exactly 20 px (the one exception, owner ruling 2026-12-04), the name and the monogram letter are the sizes they were (counted)", () => {
    // The owner's numbers, typed here: the label 20 everywhere; the name 30 (cricket: its 26.4 base, FIT-scaled); the monogram letter 30 (cricket 18).
    expect(FLOOR_EXCEPTIONS.map((e) => e.selector), "the one exception is the label").toEqual([".ovl-lockup-label"]);
    let checked = 0;
    for (const { sport, look } of looks()) {
      const cricket = sport === "cricket";
      expect(look.label.size, `${sport}: the label is a plain 20px (a FIT or calc size could press it below)`).toBe("20px");
      expect(floorViolation(".ovl-lockup-label", Number.parseFloat(look.label.size!)), `${sport}: the exception holds the label to exactly 20`).toBeUndefined();
      expect(look.name.size, `${sport}: the name`).toBe(cricket ? "calc(26.4px * var(--cx-fit, 1))" : "30px");
      expect(look.mono.size, `${sport}: the monogram letter`).toBe(cricket ? "18px" : "30px");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(11);
  });

  it("the label sits centred beside the name and the monogram block: the strip centres its children, nothing sets the label apart, and its cap centre is within 1 px of the name's (the face's own metrics; counted)", () => {
    // Where a text's caps centre sits against its own line box's centre, the way Blink lays a line (ascent/descent rounded, the slack split evenly), px below the centre.
    const capCentreBelowBoxCentre = (face: typeof barlowSemiBold, size: number, lineHeight: number): number => {
      const ascent = Math.round(face.ascent(size));
      const descent = Math.round(face.descent(size));
      const baseline = (lineHeight - (ascent + descent)) / 2 + ascent;
      return baseline - face.capHeight(size) / 2 - lineHeight / 2;
    };
    let checked = 0;
    for (const { sport, look } of looks()) {
      expect(look.alignItems, `${sport}: the strip centres its children`).toBe("center");
      expect(look.label.alignSelf, `${sport}: nothing sets the label apart`).toBeUndefined();
      expect(look.name.alignSelf, `${sport}: nothing sets the name apart`).toBeUndefined();
      const labelH = Number.parseFloat(look.label.lineHeight ?? "NaN") * Number.parseFloat(look.label.size!);
      const nameBase = look.name.size!.startsWith("calc") ? Number(/calc\((\d+(?:\.\d+)?)px/.exec(look.name.size!)![1]) : Number.parseFloat(look.name.size!);
      const nameH = Number.parseFloat(look.name.lineHeight ?? "NaN") * nameBase;
      expect(Number.isFinite(labelH) && Number.isFinite(nameH), `${sport}: the line heights are ratios the check reads`).toBe(true);
      const label = capCentreBelowBoxCentre(barlowSemiBold, 20, labelH);
      const name = capCentreBelowBoxCentre(barlowSemiBold, nameBase, nameH);
      // The monogram's letter is 800 weight in a block as tall as the strip's content (the logo's height): both boxes are centred, and the letter sits as the name does.
      expect(Math.abs(label - name), `${sport}: the label's caps centre ${label.toFixed(2)} px below its box centre, the name's ${name.toFixed(2)}`).toBeLessThanOrEqual(1);
      checked++;
    }
    // The control: the same arithmetic tells a label that is NOT centred. Top-aligned in the 36 px row the name's line makes, the 24 px label box has its centre 6 px
    // above the row's, so its caps would stand ~6 px above the name's - far outside the 1 px the check allows.
    const centredLabel = capCentreBelowBoxCentre(barlowSemiBold, 20, 24);
    const topAlignedLabel = centredLabel - (36 - 24) / 2;
    expect(Math.abs(topAlignedLabel - capCentreBelowBoxCentre(barlowSemiBold, 30, 36)), "premise: the check can see a top-aligned label").toBeGreaterThan(4);
    expect(barlowExtraBold.capHeight(30), "premise: the faces are read").toBeGreaterThan(0);
    expect(checked, "anti-vacuity").toBe(11);
  });

  it("no design rule for the lockup carries a hex literal any more (the dead overrides are gone), counted over the design sheets", () => {
    let rules = 0;
    const hexed: string[] = [];
    for (const rule of PAGE_RULES) {
      if (!/(?:^|[\s.])(?:st|cg|cx)-lockup/.test(rule.selector) && !/\.(?:st|cg)-lockup-slot|\.cx-lockup/.test(rule.selector)) continue;
      rules++;
      if (/#[0-9a-f]{3,8}\b/i.test(rule.declarations)) hexed.push(`${rule.selector} { ${rule.declarations.trim().replace(/\s+/g, " ")} }`);
    }
    expect(rules, "anti-vacuity: the designs' own lockup rules").toBeGreaterThanOrEqual(10);
    expect(hexed, "design lockup rules with a colour of their own").toEqual([]);
  });
});
