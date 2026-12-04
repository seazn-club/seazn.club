// Groups 1-2 G4b review I-G (R23, owner call 2: build): a long name grows its box, then the text shrinks to 75 %, then an ellipsis cuts - on
// the break card's two names and the title banner's name. (The match tag left Fit with the compact scorebug, owner ruling 2026-12-04: it is a plain
// 30 px line in a one-row box and a too-long line is cut, never shrunk - `clock-goal-css.test.ts` holds that.) The mechanism is cricket's own `Fit` / `fitTo` (never copied);
// the boxes and sizes are READ from the sheet, the glyph advances are the house face's own (`assets/fonts`, Barlow Condensed Bold), and
// the name widths are built from the face (never a typed pixel count), so each case states WHY it lands where it does:
//   - over at full size, fits at 75 %  -> the search returns a scale in (0.75, 1) at which the text fits and a hair more does not;
//   - over even at 75 %                -> the floor is returned and the text still overflows: the ellipsis cuts it (the rule's last step);
//   - fits at full size                -> 1.
// The 39-character sponsor name the review measured (1773 px against the 1164 the banner leaves) is the over-the-floor case.
// Layout in a browser (the ResizeObserver, the fonts promise) is not run here: the pure search, the sheet's boxes and the production
// markup are; what only a browser can settle is listed in the task report.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FIT_FLOOR, fitTo } from "../../cricket/fit";
import { clockGoalDesign } from "../clock-goal-design";
import { TITLE_BANNER_MAX_W } from "../sponsor-slots";
import { matchTagLineOf } from "../match-tag";
import { SIDES, group1Frame } from "./_group1-frames";
import { SPORTS, started, breakFrame } from "./_break-frames";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { barlowBold } from "./_font-measure";
import { pxOf, valueOf } from "./_clock-goal-css";
import { sponsorOnFrame } from "./_sponsor-frames";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080, a Fit text's shrunk size included

const px = (selector: string, prop: string): number => pxOf(selector, prop);
/** `calc(Npx * var(--cx-fit, 1))` -> N. */
const baseSize = (selector: string): number => {
  const m = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(valueOf(selector, "font-size") ?? "");
  if (m === null) throw new Error(`premise: ${selector} declares the FIT size form`);
  return Number(m[1]);
};

/** A box that holds `client` px and a text whose width at scale `s` is the face's advances at `size * s` plus fixed letter-spacing. */
const layout = (text: string, size: number, spacing: number, client: number) => {
  const shown = text.toUpperCase();
  const width = (s: number) => barlowBold.width(shown, size * s, spacing);
  return { width, measureAt: (s: number) => ({ client, scroll: Math.min(Math.ceil(width(s)), Math.max(client, Math.ceil(width(s)))) }) };
};

/** The longest prefix-built name (from `words`) whose width at `scale` is within [lo, hi]: names are DERIVED from the face. */
function nameBetween(words: string, widthAt: (t: string) => number, lo: number, hi: number): string {
  let out = "";
  for (const ch of Array.from(words)) {
    const next = out + ch;
    if (widthAt(next) > hi) break;
    out = next;
    if (widthAt(out) >= lo) return out.trim();
  }
  throw new Error(`premise: no prefix of the corpus reaches ${lo}..${hi}`);
}
const CORPUS = "Kestrel & Finch Roofing and Joinery Supplies of Northbridge Athletic Football Club Charitable Foundation Trust";

interface Case {
  what: string;
  size: number;
  spacing: number;
  client: number;
  /** A text built to be over at scale 1 but inside at the floor, and one over even at the floor. */
}

/** Each fitted text, its box read from the sheet. */
function cases(): Case[] {
  const cardInner = BREAK_CARD_INNER();
  const row = cardInner - px(".cg-bc-row b", "min-width") - px(".cg-bc-row", "gap");
  const tbAvail = TITLE_BANNER_MAX_W - 2 * parseFloat(valueOf(".cg-tb-card", "padding")!.split(/\s+/)[1]!) - px(".cg-tb-logo", "width") - px(".cg-tb-card", "gap");
  return [
    { what: "break card name (two-line form)", size: baseSize(".cg-bc-teams--two .cg-bc-name"), spacing: px(".cg-bc-teams", "letter-spacing"), client: row },
    { what: "title banner name", size: baseSize(".cg-tb-name"), spacing: px(".cg-tb-name", "letter-spacing"), client: tbAvail },
  ];
}
/** The card's inner width: 1200 less the head's horizontal padding. */
function BREAK_CARD_INNER(): number {
  const pad = valueOf(".cg-bc-head", "padding")!.split(/\s+/).map(parseFloat);
  return px(".cg-bc", "width") - pad[1]! - (pad[3] ?? pad[1]!);
}

describe("R23 over the fitted texts: grow, then 75 %, then ellipsis", () => {
  it("premise: the boxes are read off the sheet; the banner GROWS with its content up to the declared maximum before any text shrinks", () => {
    expect(valueOf(".cg-tb", "width"), "content-sized: it grows first").toBe("max-content");
    expect(px(".cg-tb", "max-width")).toBe(TITLE_BANNER_MAX_W);
    const tb = cases()[1]!;
    expect(tb.client, "the review's 1164 px the banner leaves its name").toBe(1164);
    for (const c of cases()) {
      expect(c.client, c.what).toBeGreaterThan(300);
      expect(c.size * FIT_FLOOR, `${c.what}: the shrunk size is at least the 30 px text floor (D9, no exemptions)`).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    }
  });

  it("each text: fits at full size -> 1; over at full size but inside at 75 % -> a scale in (0.75, 1) that fits and is the largest that does; over at 75 % -> the floor, ellipsis (counted)", () => {
    let checked = 0;
    for (const c of cases()) {
      const widthAt = (t: string, s = 1) => barlowBold.width(t.toUpperCase(), c.size * s, c.spacing);
      // (1) fits at full size
      const short = nameBetween(CORPUS, (t) => widthAt(t), c.client * 0.4, c.client * 0.6);
      expect(fitTo(layout(short, c.size, c.spacing, c.client).measureAt), `${c.what}: fits as is`).toBe(1);
      // (2) over at 1, inside at the floor: between client and client/0.75 (less the fixed letter-spacing's share)
      const mid = nameBetween(CORPUS, (t) => widthAt(t), c.client * 1.08, c.client * 1.2);
      expect(widthAt(mid), `${c.what}: premise - over at full size`).toBeGreaterThan(c.client);
      expect(widthAt(mid, FIT_FLOOR), `${c.what}: premise - inside at the floor`).toBeLessThan(c.client);
      const L = layout(mid, c.size, c.spacing, c.client);
      const s = fitTo(L.measureAt);
      expect(s, `${c.what}: shrinks`).toBeLessThan(1);
      expect(s, `${c.what}: not below the floor`).toBeGreaterThan(FIT_FLOOR);
      expect(L.width(s), `${c.what}: the shrunk text fits`).toBeLessThanOrEqual(c.client + 1);
      expect(L.width(Math.min(1, s + 0.02)), `${c.what}: and it is nearly the largest scale that fits`).toBeGreaterThan(c.client - 1);
      // (3) over even at the floor
      const long = nameBetween(CORPUS + " " + CORPUS, (t) => widthAt(t, FIT_FLOOR), c.client * 1.15, c.client * 1.4);
      const T = layout(long, c.size, c.spacing, c.client);
      expect(T.width(FIT_FLOOR), `${c.what}: premise - over at the floor`).toBeGreaterThan(c.client);
      expect(fitTo(T.measureAt), `${c.what}: the floor, then the ellipsis`).toBe(FIT_FLOOR);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the review's 39-character sponsor name: over the banner's room at full size AND at 75 % -> the floor (72 px), the ellipsis cuts the rest", () => {
    const tb = cases()[1]!;
    const name = "Kestrel & Finch Roofing Joinery Plumbing"; // 39 characters before the trim below
    const sponsor = Array.from(name).slice(0, 39).join("");
    expect(Array.from(sponsor)).toHaveLength(39);
    const L = layout(sponsor, tb.size, tb.spacing, tb.client);
    expect(L.width(1), "over the 1164 the banner leaves").toBeGreaterThan(tb.client);
    expect(L.width(FIT_FLOOR), "still over at 75 %").toBeGreaterThan(tb.client);
    expect(fitTo(L.measureAt)).toBe(FIT_FLOOR);
    expect(tb.size * FIT_FLOOR, "the drawn size at the floor").toBe(72);
  });
});

describe("production markup: the fitted texts are Fit boxes (the component is mounted, not just declared)", () => {
  const draw = (sport: (typeof SPORTS)[number], frame: ReturnType<typeof group1Frame>) => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
  const boxOf = (html: string, id: string): string => {
    const at = html.indexOf(`data-testid="${id}"`);
    return at < 0 ? "" : html.slice(html.lastIndexOf("<", at), at);
  };

  it("the break card's names (both forms), the title banner's name and the match tag text each carry their class and testid: the names in `cx-fit` boxes, the tag a plain one-line box (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      if (sport === "football") rig.add("football.period", { phase: "HT" });
      else rig.add(`${sport}.period.advance`, { to: (rig.summary().detail as { nextAdvance: string }).nextAdvance });
      for (const [what, sides] of [["one line", SIDES], ["two lines", [{ ...SIDES[0], name: "Northern Counties Academy" }, { ...SIDES[1], name: "Southern Valleys Athletic" }] as typeof SIDES]] as const) {
        const html = draw(sport, breakFrame(rig, { sides }));
        expect(html, `${sport} ${what}`).toContain(what === "one line" ? 'data-lines="1"' : 'data-lines="2"');
        for (const id of ["ovl-break-side-0", "ovl-break-side-1"]) {
          expect(boxOf(html, id), `${sport} ${what} ${id}`).toMatch(/class="cx-fit cg-bc-name\b/);
          checked++;
        }
      }
      const banner = draw(sport, sponsorOnFrame(sport, "title", CLOCK_GOAL_BREAK_CARDS[sport]![0]!));
      expect(banner, `${sport}: the title banner`).toContain('data-look="title"');
      expect(boxOf(banner, "ovl-sponsor-name"), `${sport}: banner name`).toMatch(/class="cx-fit cg-tb-name"/);
      checked++;
      const tag = draw(sport, { ...group1Frame(started(sport)), matchTag: { text: "", visible: true } });
      expect(tag, `${sport}: match tag is a plain one-line box, not a Fit`).toMatch(/<span data-testid="ovl-match-tag-text" class="cg-mt-text">/);
      expect(tag, `${sport}: match tag has no Fit`).not.toMatch(/cx-fit[^"]*"[^>]*ovl-match-tag-text|ovl-match-tag-text"[^>]*cx-fit/);
      expect(tag).toContain(matchTagLineOf(group1Frame(started(sport))).replace(/&/g, "&amp;"));
      checked++;
    }
    expect(checked).toBe(SPORTS.length * 6);
  });
});
