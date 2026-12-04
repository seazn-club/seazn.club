// The overlay's readability floor, read off the stylesheet (R2007 step 3; spec 2026-10-15 §4.5, D9).
//
// The computed twin of this scan is `e2e/overlay-gallery.spec.ts` check 2, which reads every rendered text element in
// every gallery cell. This one reads the DECLARATIONS, so a sub-floor rule that no gallery cell happens to reach still
// goes red here. Uses the repo's one CSS reader (`_globals-css.ts`); an assumption is a guard, so a font-size form the
// scan cannot read FAILS by name rather than being skipped.
import { describe, expect, it } from "vitest";
import { declaredValue, parseCss, readGlobalsCss } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { TEXT_FLOOR_PX, exceptionOf, floorViolation } from "./_text-floor"; // spec 2026-10-15 §4.5 (D9): no overlay text below 30 px at 1920×1080 - bar ONE named exception (owner ruling 2026-12-04: the lockup's PRESENTED BY label, exactly 20)
// (D9's other half, the bar's 150 px lift clear of YouTube's controls, went with the bar in per-sport overlay T1: the
// corner bug sits top-left, so it owes no bottom lift.)

const RULES = parseCss(readGlobalsCss());
const OVL = /\.ovl-/;

describe("the 30 px text floor (D9)", () => {
  it("every .ovl- rule that declares a font-size declares px ≥ the floor, in a form the scan can read", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    let excepted = 0;
    for (const rule of RULES) {
      if (!OVL.test(rule.selector)) continue;
      const shorthand = declaredValue(rule, "font");
      if (shorthand !== undefined) unparsed.push(`${rule.selector} { font: ${shorthand} } — unparsed font-size form`);
      const size = declaredValue(rule, "font-size");
      if (size === undefined) continue;
      checked++;
      const px = /^(\d+(?:\.\d+)?)px$/.exec(size);
      if (!px) {
        unparsed.push(`${rule.selector} { font-size: ${size} } — unparsed font-size form`);
        continue;
      }
      const wrong = floorViolation(rule.selector, Number(px[1]));
      if (wrong !== undefined) below.push(wrong);
      if (exceptionOf(rule.selector) !== undefined) excepted++;
    }
    console.log(`font-size declarations checked: ${checked}, held to the one exception instead of the floor: ${excepted}`);
    expect(excepted, "anti-vacuity: the sheet declares the exception's rule (exactly one in globals.css), so the exception is exercised").toBe(1);
    expect(checked, "anti-vacuity: no .ovl- font-size declaration found").toBeGreaterThan(0);
    expect(unparsed, "font-size forms the scan cannot read").toEqual([]);
    expect(below, `.ovl- rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });
});

// The shared title-sponsor lockup ("PRESENTED BY / <sponsor>", `app/globals.css`): the owner's ruling 2026-12-04 - the sponsor's NAME and the monogram letter are 30 px,
// and the PRESENTED BY label is 20 px, the ONE exemption from the floor (`_text-floor.ts`, "owner ruling 2026-12-04"). ONLY font sizes moved: the strip keeps its
// length and its height (the logo / monogram block, 44, is its tallest child, so a shorter text line cannot shorten it), its padding, gap and letter-spacing. The
// expected numbers are the owner's 20 and 30 and the sheet's earlier strip (44 + 8 + 6 = 58), not read back from the declaration being checked.
describe("the shared title lockup's text is 30 px (name, monogram) and 20 px (the label), and the strip did not move", () => {
  const lastOf = (selector: string, prop: string): string | undefined => {
    const rules = RULES.filter((r) => r.selector === selector);
    expect(rules.length, `anti-vacuity: ${selector} is declared`).toBeGreaterThan(0);
    let found: string | undefined;
    for (const r of rules) found = declaredValue(r, prop) ?? found;
    return found;
  };

  it("the sponsor's name and the monogram letter are 30 px, the label is exactly 20 px (counted)", () => {
    let checked = 0;
    for (const [selector, px] of [[".ovl-lockup-label", 20], [".ovl-lockup-name", 30], [".ovl-lockup-mono", 30]] as const) {
      expect(lastOf(selector, "font-size"), selector).toBe(`${px}px`);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("the strip's height still follows the 44 px logo block, not the text: a 30 px line (1.2 line height) is shorter than the block, and so were the 34 px and the 20 px ones", () => {
    const logo = Number(/^(\d+)px$/.exec(lastOf(".ovl-lockup-logo", "height") ?? "")?.[1]);
    const mono = Number(/^(\d+)px$/.exec(lastOf(".ovl-lockup-mono", "height") ?? "")?.[1]);
    expect([logo, mono], "the logo and the monogram stand 44 tall (unchanged)").toEqual([44, 44]);
    const lineHeight = Number(lastOf(".ovl-lockup-name", "line-height"));
    expect(lineHeight, "the name's line height is a ratio the scan reads").toBeGreaterThan(0);
    expect(lastOf(".ovl-lockup-label", "line-height")).toBe(String(lineHeight));
    // The strip's content height is the tallest child: the block (44), whichever text size - at 30 (36 px line), the earlier 34 (40.8 px line) and the label's 20 (24 px line).
    for (const size of [20, TEXT_FLOOR_PX, 34]) expect(Math.max(logo, size * lineHeight), `a ${size} px text leaves the strip's tallest child the ${logo} px block`).toBe(logo);
    // Nothing else of the strip moved: padding (8 above, 20 aside, 6 below), the 14 gap, the label's tracking, no declared height of its own.
    expect(lastOf(".ovl-lockup", "padding")).toBe("8px 20px 6px");
    expect(lastOf(".ovl-lockup", "gap")).toBe("14px");
    expect(lastOf(".ovl-lockup", "height"), "the strip's height is its content's").toBeUndefined();
    expect(lastOf(".ovl-lockup-label", "letter-spacing")).toBe("0.08em");
    expect(lastOf(".ovl-lockup-name", "letter-spacing"), "the name carries no tracking of its own").toBeUndefined();
  });
});

describe("the card layout consumes the registry (G2)", () => {
  it(".ovl-slate-content is placed by the card variables, never centred on the whole canvas", () => {
    const rules = RULES.filter((r) => r.selector === ".ovl-slate-content");
    expect(rules.length, "anti-vacuity: .ovl-slate-content is declared").toBeGreaterThan(0);
    const last = (prop: string): string | undefined => {
      let found: string | undefined;
      for (const r of rules) found = declaredValue(r, prop) ?? found;
      return found;
    };
    expect(last("position")).toBe("absolute");
    expect(last("left")).toBe("var(--ovl-card-x)");
    expect(last("top")).toBe("var(--ovl-card-y)");
    expect(last("width")).toBe("var(--ovl-card-w)");
    expect(last("height")).toBe("var(--ovl-card-h)");
    for (const r of rules) {
      expect(declaredValue(r, "inset"), "inset: 0 centres the card on the whole canvas").toBeUndefined();
    }
  });
});

// The floor raised every card's type, and two card rules did not survive the raise (captured 2026-10-16 at 844×475):
// a context pill that is a flex container centres its overflowing text past BOTH edges, so "RESULT · <competition>"
// lost its first word; and a fixed-width tile wrapped a cricket score ("94/8 (10.2)") onto two lines. The rendered
// twin of both is `e2e/overlay-gallery.spec.ts` check 4b.
describe("the card's type fits its boxes at the floor", () => {
  const lastOf = (selector: string, prop: string): string | undefined => {
    const rules = RULES.filter((r) => r.selector === selector);
    expect(rules.length, `anti-vacuity: ${selector} is declared`).toBeGreaterThan(0);
    let found: string | undefined;
    for (const r of rules) found = declaredValue(r, prop) ?? found;
    return found;
  };

  // Both card pills: a flex container never draws `text-overflow: ellipsis` on its own text (the run becomes an anonymous
  // flex item), so the context pill lost its first word and the name pill cut a club's name mid-letter with no "…".
  it.each([".ovl-slate-pill", ".ovl-slate-name-pill"])("%s is a block that ellipsises at its END", (selector) => {
    expect(lastOf(selector, "display")).toBe("block");
    expect(lastOf(selector, "white-space")).toBe("nowrap");
    expect(lastOf(selector, "overflow")).toBe("hidden");
    expect(lastOf(selector, "text-overflow")).toBe("ellipsis");
  });

  it(".ovl-slate-tile grows with its score (a floor, not a fixed width), and the score never wraps", () => {
    expect(lastOf(".ovl-slate-tile", "width"), "a fixed width wraps a long score").toBeUndefined();
    expect(lastOf(".ovl-slate-tile", "min-width")).toMatch(/^\d+px$/);
    expect(lastOf(".ovl-slate-tile-score", "white-space")).toBe("nowrap");
  });

  // The crease band's ball glyphs: a one-character ball ("4", "W") is a circle, but at the floor a two-character extra
  // ("wd", "nb", "lb") fills a 44 px circle edge to edge. The width is a floor, so the circle becomes a pill instead.
  it(".ovl-ball-glyph grows with its text (a floor, not a fixed width)", () => {
    expect(lastOf(".ovl-ball-glyph", "width"), "a fixed width crams a two-letter extra").toBeUndefined();
    expect(lastOf(".ovl-ball-glyph", "min-width")).toMatch(/^\d+px$/);
    expect(lastOf(".ovl-ball-glyph", "min-width")).toBe(lastOf(".ovl-ball-glyph", "height"));
  });
});

// G10 F2: the stale marker (`core/stale-marker.tsx`) is a new overlay surface, so it owes its own CSS teeth: it is declared, its
// type is AT the floor (the floor scan above reads it only if it is declared — pinned here by name, so a rename cannot leave it
// unchecked), it is one ellipsised line, never a hit target, and its lamp holds still under reduced motion.
describe("the stale marker's CSS (G10 F2)", () => {
  const lastOf = (selector: string, prop: string): string | undefined => {
    const rules = RULES.filter((r) => r.selector === selector);
    expect(rules.length, `anti-vacuity: ${selector} is declared`).toBeGreaterThan(0);
    let found: string | undefined;
    for (const r of rules) found = declaredValue(r, prop) ?? found;
    return found;
  };

  it(".ovl-stale-line is 30px (the floor, no exemption), one line, ellipsised at its end", () => {
    expect(lastOf(".ovl-stale-line", "font-size")).toBe("30px");
    expect(lastOf(".ovl-stale-line", "white-space")).toBe("nowrap");
    expect(lastOf(".ovl-stale-line", "text-overflow")).toBe("ellipsis");
    expect(lastOf(".ovl-stale-line", "overflow")).toBe("hidden");
    // The inline box is 56px tall for one 30px line: the line height cannot grow past it.
    expect(lastOf(".ovl-stale-line", "line-height")).toBe("1");
  });

  it(".ovl-stale is an absolute, click-through layer above the design's bug (z-index 3), its box set inline", () => {
    expect(lastOf(".ovl-stale", "position")).toBe("absolute");
    expect(lastOf(".ovl-stale", "pointer-events")).toBe("none");
    expect(Number(lastOf(".ovl-stale", "z-index"))).toBeGreaterThan(3);
    for (const r of RULES.filter((x) => x.selector === ".ovl-stale")) {
      for (const prop of ["left", "top", "width", "height"]) {
        expect(declaredValue(r, prop), `${prop} comes from \`staleMarkerBoxFor\` inline, never the stylesheet`).toBeUndefined();
      }
    }
  });

  it("the lamp holds still on a static render and under reduced motion", () => {
    expect(RULES.some((r) => r.selector === ".ovl-static .ovl-stale-dot" && declaredValue(r, "animation") === "none")).toBe(true);
    const dot = RULES.filter((r) => r.selector === ".ovl-stale-dot").map((r) => declaredValue(r, "animation"));
    expect(dot.some((a) => a !== undefined && /^ovl-breathe /.test(a)), "the live lamp breathes").toBe(true);
    expect(dot.at(-1), "and the last word (reduced motion) is stillness").toBe("none");
  });
});
