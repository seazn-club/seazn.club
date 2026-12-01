// Per-sport overlay T6b, slice 3: the cricket design's SPONSOR LOOKS (spec §6.5, R10, R11, R21, R23; mock v4 §3 "Sponsors by tier"
// and v5 §5 "Long names"; plan Task 6b Steps 1, 4 and 6).
//
// Every sponsor on air here is the one the REAL producers hand a page (`_sponsor-frames.ts`: the planner assigns the break its
// card in the look its tier sets, `sponsorMoments` makes the moment, the core's `onAirOf` maps it), over a real cricket
// ledger's frame. Expected values come from the RULEBOOK (§6.5's tier table, the plan's pinned placements), the ENGINE's own
// break declarations (`cricket.naturalBreaks`: which kind is major) and the planner's own airing (its `style`) — never from the
// design's output. Vitest has no layout, so the boxes are read off `cricket.css` here and measured in the browser
// (`e2e/overlay-cricket-design.spec.ts`, T6b-12..).
//
// SINGLE SPORT, on purpose: these are the CRICKET design's looks (it draws only for cricket, `CRICKET_DESIGN.sports`); the
// other sports keep the legacy bug's sponsor card, whose own suite covers them.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseCss, declaredValue, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { sponsorShortLinkText } from "@/lib/sponsor-clicks";
import { SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { LOCALES } from "@/lib/i18n-constants";
import { SPONSOR_TIERS, type SponsorTier } from "@/lib/sponsor-tiers";
import { SponsorCardView } from "../../../sponsor-card";
import type { Phase } from "../../../moment-queue";
import type { OverlayFrame } from "../../types";
import { CRICKET_DESIGN } from "../cricket-design";
import { CricketLedger, T4, cricketFrame, dictOf, msgOf } from "./_cricket-frame";
import { firstOver, overOn } from "./_card-frames";
import { CRICKET_BREAKS, KESTREL, cricketBreakOf, fullCard, plainCard, planFor, sponsorLedger, sponsorOn } from "./_sponsor-frames";
import { attrOf, byTestId, classesOf, oneByTestId, textOf } from "./_markup";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS: CssRule[] = parseCss(readFileSync(join(HERE, "../cricket.css"), "utf8"));
const EN = dictOf("en");
const en = msgOf("en");

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }));
const cssValue = (selector: string, prop: string): string | undefined => {
  let found: string | undefined;
  for (const r of CSS.filter((x) => x.selector === selector)) found = declaredValue(r, prop) ?? found;
  return found;
};
const CANVAS_H = 1080;
const MINOR = cricketBreakOf("minor");
const MAJOR = cricketBreakOf("major");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-01T10:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

/** The rulebook's looks (spec §6.5, owner "Ok" 2026-11-29; R76, owner "A" 2026-12-01): a title card takes the title banner at a
 *  MAJOR break and, at a minor one (it also rides the rotation), the gold banner's size and slot WITH the TITLE SPONSOR kicker;
 *  gold the gold banner; silver the lower third; partner the chip. Typed from the rulings, not read off the design. */
type Look = "title" | "gold" | "silver" | "partner";
const lookFor = (tier: SponsorTier, size: "minor" | "major"): Look =>
  tier === "title" ? (size === "major" ? "title" : "gold") : tier === "gold" ? "gold" : tier === "silver" ? "silver" : "partner";
/** §6.5's tier → slot style (R10): the planner's own table is pinned against the ruling by a row below. */
const STYLE_OF: Record<SponsorTier, "banner" | "lower_third" | "chip"> = { title: "banner", gold: "banner", silver: "lower_third", partner: "chip" };

const slotOf = (html: string): string => oneByTestId(html, "ovl-sponsor-slot");
const cardOf = (html: string): string => oneByTestId(html, "ovl-sponsor-card");
const nameOf = (html: string): string => textOf(oneByTestId(html, "cricket-sponsor-name"));
const sponsorTestIds = (html: string): number => (html.match(/data-testid="ovl-sponsor-[a-z]+"/g) ?? []).length;

// =====================================================================================================================
describe("each tier draws its look, in its box (R10, §6.5)", () => {
  it("PREMISES: the tiers are the ruling's four, the planner's tier table agrees with §6.5, cricket declares one major and one minor break", () => {
    expect([...SPONSOR_TIERS]).toEqual(["title", "gold", "silver", "partner"]);
    expect(SPONSOR_STYLE_BY_TIER).toEqual(STYLE_OF);
    expect(CRICKET_BREAKS.map((b) => b.size).sort(), "the engine's own declaration").toEqual(["major", "minor"]);
  });

  it("every tier at every break the engine declares: the look §6.5 names, the planner's own style, the tier on the card (counted)", () => {
    let checked = 0;
    for (const { kind, size } of CRICKET_BREAKS) {
      for (const tier of SPONSOR_TIERS) {
        const card = fullCard(tier);
        const frame = sponsorOn(sponsorLedger(), card, { breakKind: kind });
        const html = draw(frame);
        const label = `${tier} at ${kind} (${size})`;
        expect(sponsorTestIds(html) > 0, `${label}: a sponsor is drawn`).toBe(true);
        const slot = slotOf(html);
        const body = cardOf(html);
        const look = lookFor(tier, size);
        expect(attrOf(body, "data-look"), `${label}: the look`).toBe(look);
        expect(classesOf(slot), `${label}: its box`).toContain(`cx-sp-slot--${look}`);
        // The planner's own airing (its `style`) is the look's slot name, never the design's table.
        const airing = frame.faces.plan!.airings[0]!;
        expect(attrOf(slot, "data-slot"), `${label}: the slot named by the planner's airing`).toBe(airing.style);
        expect(attrOf(body, "data-style"), `${label}: the card's style`).toBe(airing.style);
        expect(airing.style, `${label}: the planner agrees with §6.5`).toBe(STYLE_OF[tier]);
        expect(attrOf(body, "data-tier"), `${label}: the card's tier`).toBe(tier);
        expect(attrOf(body, "data-phase"), `${label}: the phase`).toBe("hold");
        expect(nameOf(html), `${label}: the sponsor's name`).toBe(card.name);
        checked++;
      }
    }
    console.log(`[T6b s3 looks] tier x break states checked: ${checked}`);
    expect(checked, "anti-vacuity: breaks x tiers, read from the engine's declaration").toBe(CRICKET_BREAKS.length * SPONSOR_TIERS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the four looks differ: one frame per tier at the same break draws four different looks (the mapping is not a constant)", () => {
    const looks = SPONSOR_TIERS.map((tier) => attrOf(cardOf(draw(sponsorOn(sponsorLedger(), fullCard(tier), { breakKind: MINOR }))), "data-look"));
    // title at a minor break draws the gold banner look, so three distinct looks at a minor break; four across both breaks.
    expect(new Set(looks).size).toBe(3);
    const atMajor = draw(sponsorOn(sponsorLedger(), fullCard("title"), { breakKind: MAJOR }));
    expect(new Set([...looks, attrOf(cardOf(atMajor), "data-look")]).size).toBe(4);
  });

  it("R76: a title card draws the TITLE SPONSOR kicker at EVERY break (the title banner at a major one, the gold banner's slot at a minor one); no other tier ever draws it", () => {
    let titleMajor = 0;
    let titleMinor = 0;
    let others = 0;
    for (const { kind, size } of CRICKET_BREAKS) {
      for (const tier of SPONSOR_TIERS) {
        const html = draw(sponsorOn(sponsorLedger(), fullCard(tier), { breakKind: kind }));
        const label = `${tier} at ${kind} (${size})`;
        const kicks = byTestId(html, "cricket-sponsor-kicker");
        if (tier !== "title") {
          expect(kicks, `${label}: only the title sponsor reads as the title sponsor`).toEqual([]);
          others++;
          continue;
        }
        expect(kicks.map(textOf), `${label}: the kicker`).toEqual([EN["overlay.sponsor.titleSponsor"]]);
        if (size === "major") {
          expect(attrOf(cardOf(html), "data-look"), label).toBe("title");
          titleMajor++;
        } else {
          // R76: the gold banner's size and slot (the gold look's box), never the full-width banner's.
          expect(attrOf(cardOf(html), "data-look"), label).toBe("gold");
          expect(classesOf(slotOf(html)), `${label}: the gold banner's slot`).toContain("cx-sp-slot--gold");
          expect(classesOf(slotOf(html)), `${label}: never the full-width banner's`).not.toContain("cx-sp-slot--title");
          expect(attrOf(slotOf(html), "data-slot"), `${label}: the planner's banner slot`).toBe("banner");
          titleMinor++;
        }
      }
    }
    expect(EN["overlay.sponsor.titleSponsor"], "the key exists and says what the plan says").toBe("TITLE SPONSOR");
    expect(titleMajor, "anti-vacuity: a title card at the major break").toBe(1);
    expect(titleMinor, "anti-vacuity: a title card at the minor break").toBe(1);
    expect(others, "anti-vacuity: the other three tiers at both breaks").toBe(3 * 2);
  });

  it("R76: the kicker follows the TIER, in every locale's own words — a title card at a minor break draws it, a gold card at the major break never does", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const words = dictOf(locale)["overlay.sponsor.titleSponsor"];
      expect(words, `${locale}: the key has words`).toBeTruthy();
      const atMinor = draw(sponsorOn(sponsorLedger(), fullCard("title"), { breakKind: MINOR, msg: msgOf(locale) }));
      expect(byTestId(atMinor, "cricket-sponsor-kicker").map(textOf), `${locale}: a title card at a minor break`).toEqual([words]);
      const goldAtMajor = draw(sponsorOn(sponsorLedger(), fullCard("gold"), { breakKind: MAJOR, msg: msgOf(locale) }));
      expect(byTestId(goldAtMajor, "cricket-sponsor-kicker"), `${locale}: a gold card at the major break`).toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity: every locale the product ships").toBe(LOCALES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("R21: an operator's pick at a major break is that card's own look — a gold card at the innings break is the gold banner, no kicker", () => {
    const html = draw(sponsorOn(sponsorLedger(), fullCard("gold"), { breakKind: MAJOR }));
    expect(attrOf(cardOf(html), "data-look")).toBe("gold");
    expect(byTestId(html, "cricket-sponsor-kicker")).toEqual([]);
  });

  it("the declared slots are the plan's pinned placements: left 48 / bottom 192 — banner 1008 x 142, lower third 648 x 101, chip 516 x 77", () => {
    const s = CRICKET_DESIGN.sponsorSlots;
    const pinned = { banner: [1008, 142], lower_third: [648, 101], chip: [516, 77] } as const;
    let checked = 0;
    for (const [style, [w, h]] of Object.entries(pinned)) {
      const slot = s[style as keyof typeof s];
      expect([slot.x, CANVAS_H - (slot.y + slot.height), slot.width, slot.height], style).toEqual([48, 192, w, h]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("each look's CSS box is its pinned placement: gold and silver and chip at the declared slots (left, bottom), the title banner at left 0 / bottom 185 / 180 tall (CSS reader)", () => {
    const s = CRICKET_DESIGN.sponsorSlots;
    const px = (n: number) => `${n}px`;
    const bottomOf = (b: { y: number; height: number }) => px(CANVAS_H - (b.y + b.height));
    const rows = [
      ["gold", s.banner],
      ["silver", s.lower_third],
      ["partner", s.chip],
    ] as const;
    for (const [look, slot] of rows) {
      const sel = `.cx-sp-slot--${look}`;
      expect(cssValue(sel, "left"), `${look}: left`).toBe(px(slot.x));
      expect(cssValue(sel, "bottom"), `${look}: bottom`).toBe(bottomOf(slot));
    }
    // The title banner is not a declared slot (the planner's `banner` look is 1008 wide; this one is the full-width bar of the
    // approved mock, plan "Pinned placements": full width, bottom 185, height 180).
    expect(cssValue(".cx-sp-slot--title", "left")).toBe("0");
    expect(cssValue(".cx-sp-slot--title", "bottom")).toBe("185px");
    expect(cssValue(".cx-sp-slot--title", "height")).toBe("180px");
    expect(cssValue(".cx-sp-slot", "position")).toBe("absolute");
  });

  it("the title banner's box keeps clear of the strip, its plate, the title lockup and the match tag (the arithmetic of the pinned numbers)", () => {
    // Plan pins: bottom 185, height 180 => y 715..895 on the 1080 canvas. Neighbours' boxes are the design's own declarations
    // (`lockupBox`, `sceneCardSafeArea` = the strip) and the plate's raise (38.4), none of them typed here.
    const top = CANVAS_H - 185 - 180;
    const bottom = CANVAS_H - 185;
    const strip = CRICKET_DESIGN.sceneCardSafeArea;
    const lockup = CRICKET_DESIGN.lockupBox;
    expect([top, bottom]).toEqual([715, 895]);
    expect(bottom, "above the strip").toBeLessThanOrEqual(strip.y);
    expect(bottom, "above the raised plate's top (strip.y less the 38.4 raise)").toBeLessThanOrEqual(strip.y - 38.4);
    expect(bottom, "meets the lockup's top, never covers it").toBeLessThanOrEqual(lockup.y);
    expect(top, "below the match tag's band (top 36, one line)").toBeGreaterThan(36 + 120);
  });
});

// =====================================================================================================================
describe("a card's face: the logo or the first letter, the name, the short link (SponsorCardView's own rules)", () => {
  /** The core's own card for the same face, so the expected mono letter and link are the product's, not retyped. */
  const coreFace = (card: ReturnType<typeof fullCard>) => renderToStaticMarkup(createElement(SponsorCardView, { card, style: "banner", phase: "hold" }));
  const monoOf = (html: string): string | null => /class="[^"]*ovl-sponsor-mono[^"]*"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
  const logoOf = (html: string): string | null => /<img[^>]*class="[^"]*ovl-sponsor-logo[^"]*"[^>]*src="([^"]*)"|<img[^>]*src="([^"]*)"[^>]*class="[^"]*ovl-sponsor-logo/.exec(html)?.slice(1).find((x) => x !== undefined) ?? null;

  it("every look: a card with a logo draws the logo (and no first letter); one without draws the first letter, upper-cased, as the core's card does", () => {
    let checked = 0;
    for (const tier of SPONSOR_TIERS) {
      for (const kind of [MINOR, MAJOR]) {
        const withLogo = fullCard(tier);
        const a = draw(sponsorOn(sponsorLedger(), withLogo, { breakKind: kind }));
        expect(logoOf(coreFace(withLogo)), `${tier}/${kind}: premise: the core's card draws a logo`).not.toBeNull();
        expect(logoOf(a), `${tier}/${kind}: the logo, as the core's card draws it`).toBe(logoOf(coreFace(withLogo)));
        expect(monoOf(a), `${tier}/${kind}: no first letter beside a logo`).toBeNull();
        const bare = plainCard(tier, { name: "harbourside Building" });
        const b = draw(sponsorOn(sponsorLedger(), bare, { breakKind: kind }));
        expect(logoOf(b), `${tier}/${kind}: no logo`).toBeNull();
        expect(monoOf(b), `${tier}/${kind}: the first letter, as the core's card draws it`).toBe(monoOf(coreFace(bare)));
        expect(monoOf(b)).toBe("H");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: tiers x breaks").toBe(SPONSOR_TIERS.length * 2);
  });

  it("the first-letter rule on the odd names: a blank name (no letter, no throw), an accented first letter, an emoji (a whole code point)", () => {
    let checked = 0;
    for (const name of ["", "   ", "élan Sports", "😀 Smiles Dental", "x"]) {
      const card = plainCard("gold", { name });
      const html = draw(sponsorOn(sponsorLedger(), card));
      expect(monoOf(html), JSON.stringify(name)).toBe(monoOf(coreFace(card)));
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("the short link: printed as the core's card prints it when the card has a code, nothing link-like when it has none (every look)", () => {
    let checked = 0;
    for (const tier of SPONSOR_TIERS) {
      const coded = fullCard(tier);
      expect(sponsorShortLinkText(coded.shortCode), "premise: the code is a printable one").not.toBeNull();
      const html = draw(sponsorOn(sponsorLedger(), coded, { breakKind: tier === "title" ? MAJOR : MINOR }));
      expect(byTestId(html, "ovl-sponsor-link").map(textOf), tier).toEqual([sponsorShortLinkText(coded.shortCode)!]);
      const uncoded = plainCard(tier);
      expect(uncoded.shortCode, "premise: this card has no code").toBeUndefined();
      expect(byTestId(draw(sponsorOn(sponsorLedger(), uncoded)), "ovl-sponsor-link"), `${tier}: no link without a code`).toEqual([]);
      // An unprintable code (the pattern refuses it) prints nothing either — the same rule the core's card applies.
      const bad = fullCard(tier, { shortCode: "no good!" });
      expect(sponsorShortLinkText(bad.shortCode), "premise: the pattern refuses it").toBeNull();
      expect(byTestId(draw(sponsorOn(sponsorLedger(), bad)), "ovl-sponsor-link"), `${tier}: nothing link-like for a bad code`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(SPONSOR_TIERS.length);
  });

  it("the stress name is drawn whole in the DOM (FIT scales it, it is never cut here): KESTREL TYRES & AUTO SERVICES LTD, every look", () => {
    let checked = 0;
    for (const tier of SPONSOR_TIERS) {
      const html = draw(sponsorOn(sponsorLedger(), fullCard(tier, { name: KESTREL }), { breakKind: tier === "title" ? MAJOR : MINOR }));
      expect(nameOf(html), tier).toBe(KESTREL);
      expect(classesOf(oneByTestId(html, "cricket-sponsor-name")), `${tier}: the name is a FIT box`).toContain("cx-fit");
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// =====================================================================================================================
describe("a sponsor whose card the plan does not hold draws nothing (Calls R40 rule 3)", () => {
  it("the on-air sponsor item with a card absent from `faces.plan` (null, empty, another card): no sponsor DOM at all; the pair with the card in the plan: drawn", () => {
    const card = fullCard("gold");
    const frame = sponsorOn(sponsorLedger(), card);
    expect(sponsorTestIds(draw(frame)), "pair: with the card in the plan it is drawn").toBeGreaterThan(0);
    const plan = frame.faces.plan!;
    const other = fullCard("silver");
    const lacking: [string, OverlayFrame["faces"]["plan"]][] = [
      ["a null plan (a mount on a fallback)", null],
      ["a plan with no cards", { ...plan, cards: [] }],
      ["a plan holding only another card", { ...plan, cards: [other] }],
    ];
    let checked = 0;
    for (const [label, p] of lacking) {
      const html = draw({ ...frame, faces: { ...frame.faces, plan: p } });
      expect(sponsorTestIds(html), `${label}: nothing is drawn`).toBe(0);
      expect(html, `${label}: not even a blank box`).not.toContain("cx-sp");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });
});

// =====================================================================================================================
describe("R23: the title and gold banners are sized by their content up to the pinned width; the lower third and the chip keep fixed boxes (the CSS reader — the browser rows prove the FIT floor and the ellipsis)", () => {
  const FIXED_PX = /^\d+(\.\d+)?px$/;

  it("gold: `width` is content (not a px length) and `max-width` is the declared banner slot's width", () => {
    const w = cssValue(".cx-sp-slot--gold", "width");
    expect(w, "gold declares a width").toBeDefined();
    expect(w, "gold is content-sized, not a fixed px box").not.toMatch(FIXED_PX);
    expect(w).toBe("max-content");
    expect(cssValue(".cx-sp-slot--gold", "max-width")).toBe(`${CRICKET_DESIGN.sponsorSlots.banner.width}px`);
    expect(cssValue(".cx-sp-slot--gold", "height"), "gold's height is its content's").toBeUndefined();
  });

  it("title: the full-width bar (100 %) capped at the canvas width, 180 tall — no fixed px width", () => {
    const w = cssValue(".cx-sp-slot--title", "width");
    expect(w).toBe("100%");
    expect(w).not.toMatch(FIXED_PX);
    expect(cssValue(".cx-sp-slot--title", "max-width")).toBe("1920px");
  });

  it("silver and chip: fixed boxes, exactly the declared slots' width and height, and no max-width", () => {
    const s = CRICKET_DESIGN.sponsorSlots;
    for (const [look, slot] of [["silver", s.lower_third], ["partner", s.chip]] as const) {
      const sel = `.cx-sp-slot--${look}`;
      expect(cssValue(sel, "width"), `${look}: width`).toBe(`${slot.width}px`);
      expect(cssValue(sel, "height"), `${look}: height`).toBe(`${slot.height}px`);
      expect(cssValue(sel, "max-width"), `${look}: no max-width`).toBeUndefined();
    }
  });

  it("every look's name is a FIT line in its own class: font-size calc(<base>px * var(--cx-fit, 1)), letter-spacing in em (counted)", () => {
    let checked = 0;
    for (const look of ["title", "gold", "silver", "partner"] as const) {
      const sel = `.cx-sp-name-${look}`;
      expect(cssValue(sel, "font-size"), `${look}: font-size`).toMatch(/^calc\(\d+(\.\d+)?px \* var\(--cx-fit, 1\)\)$/);
      expect(cssValue(sel, "letter-spacing"), `${look}: letter-spacing scales with the font`).not.toMatch(/\dpx/);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// =====================================================================================================================
describe("D9: every text a sponsor look draws is 30 px or more (a FIT name's base too: its floor is 75 % of it) — counted", () => {
  it("every `cx-sp` rule that declares a font-size declares at least 30 px", () => {
    const rules = CSS.filter((r) => /\bcx-sp[a-z-]*/.test(r.selector));
    let checked = 0;
    const small: string[] = [];
    for (const r of rules) {
      const size = declaredValue(r, "font-size");
      if (size === undefined) continue;
      const px = Number(/^(?:calc\()?(\d+(?:\.\d+)?)px/.exec(size)?.[1]);
      expect(Number.isFinite(px), `${r.selector}: ${size} is a px size`).toBe(true);
      if (px < 30) small.push(`${r.selector} ${size}`);
      checked++;
    }
    console.log(`[T6b s3 D9] sponsor font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the kicker, four names, four links and four plates").toBeGreaterThanOrEqual(12);
    expect(small).toEqual([]);
  });
});

// =====================================================================================================================
describe("the sequence: the empty case, a second render, another card, a withdrawal and its redo, the phases", () => {
  it("the empty case: nothing on air, or any other kind on air → no sponsor DOM at all (and the markup carries no `cx-sp`)", () => {
    const idle = draw(cricketFrame(sponsorLedger()));
    expect(sponsorTestIds(idle)).toBe(0);
    expect(idle).not.toContain("cx-sp");
    // A plan that holds the card does not draw it by itself: only an on-air sponsor item does.
    const aired = sponsorOn(sponsorLedger(), fullCard("gold"));
    expect(sponsorTestIds(draw({ ...aired, onAir: null })), "the plan alone draws nothing").toBe(0);
    const overOnAir = overOn(firstOver());
    const over = { ...overOnAir, faces: { ...overOnAir.faces, plan: aired.faces.plan } };
    expect(byTestId(draw(over), "cricket-over-card").length, "premise: the over card is on air").toBe(1);
    expect(sponsorTestIds(draw(over)), "the over card never has a sponsor beside it (R11)").toBe(0);
  });

  it("a second render of the same frame is the same markup; another card in the same slot replaces the first (one card, the second's name)", () => {
    const a = sponsorOn(sponsorLedger(), fullCard("gold", { name: "First Sponsor" }));
    expect(draw(a)).toBe(draw(a));
    const b = sponsorOn(sponsorLedger(), fullCard("gold", { id: "t-gold-2", sponsorId: "s-gold-2", name: "Second Sponsor" }));
    const html = draw(b);
    expect(byTestId(html, "ovl-sponsor-card").length).toBe(1);
    expect(nameOf(html)).toBe("Second Sponsor");
    expect(html).not.toContain("First Sponsor");
  });

  it("withdrawn and redone: the airing on air, then none (a void's fold-out), then on air again — exactly one card each time", () => {
    const frame = sponsorOn(sponsorLedger(), fullCard("silver"));
    const states = [frame, { ...frame, onAir: null }, frame, { ...frame, onAir: null, faces: { ...frame.faces, plan: null } }, frame];
    const counts = states.map((f) => byTestId(draw(f), "ovl-sponsor-card").length);
    expect(counts).toEqual([1, 0, 1, 0, 1]);
  });

  it("every phase: the same DOM with the phase class and attribute (the CSS folds it), never removed content", () => {
    const base = sponsorOn(sponsorLedger(), fullCard("partner"));
    const html = (phase: Phase) => draw({ ...base, phase });
    const hold = html("hold");
    let checked = 0;
    for (const phase of ["in", "hold", "out"] as const) {
      const h = html(phase);
      expect(classesOf(slotOf(h)), phase).toContain(`cx-phase-${phase}`);
      expect(attrOf(cardOf(h), "data-phase"), phase).toBe(phase);
      expect(h.replaceAll(`cx-phase-${phase}`, "cx-phase-hold").replaceAll(`data-phase="${phase}"`, 'data-phase="hold"'), `${phase}: same content`).toBe(hold);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the card rides out of the planner for real: one more break, a second look — the design draws what each airing says (not a remembered one)", () => {
    // The same ledger, two plans (a gold card, then a silver one): the second frame is the lower third, not the first's banner.
    const g = draw(sponsorOn(sponsorLedger(), fullCard("gold")));
    const s = draw(sponsorOn(sponsorLedger(), fullCard("silver")));
    expect([attrOf(cardOf(g), "data-look"), attrOf(cardOf(s), "data-look")]).toEqual(["gold", "silver"]);
    // And the planner is the producer: its plan for a title card at the two breaks differs by break size only.
    const titleCard = fullCard("title");
    expect(planFor(titleCard, MAJOR, "major").airings[0]!.breakKind).toBe(MAJOR);
    expect(planFor(titleCard, MINOR, "minor").airings[0]!.breakKind).toBe(MINOR);
  });
});

// =====================================================================================================================
describe("the cricket design's break table and the major kinds it tells apart (the engine's declaration, not a typed list)", () => {
  it("a title card draws the title banner at EVERY declared major break kind and the gold look at every minor one", () => {
    const l = new CricketLedger(T4);
    l.ball({ bat: 1 });
    let major = 0;
    let minor = 0;
    for (const b of CRICKET_BREAKS) {
      const look = attrOf(cardOf(draw(sponsorOn(l, fullCard("title"), { breakKind: b.kind }))), "data-look");
      expect(look, `${b.kind} (${b.size})`).toBe(b.size === "major" ? "title" : "gold");
      if (b.size === "major") major++;
      else minor++;
    }
    expect(major, "anti-vacuity: a major break was checked").toBeGreaterThan(0);
    expect(minor, "anti-vacuity: a minor break was checked").toBeGreaterThan(0);
    expect(major + minor).toBe(CRICKET_BREAKS.length);
  });

  it("a moment id that names no break (malformed, or a scene's) is not a major break: the gold look, never the title banner", () => {
    const frame = sponsorOn(sponsorLedger(), fullCard("title"), { breakKind: MAJOR });
    expect(attrOf(cardOf(draw(frame)), "data-look"), "premise: the real id makes the title banner").toBe("title");
    for (const momentId of ["41:sponsor.", "scene:starting:12", "garbage", ""]) {
      const onAir = { ...frame.onAir!, momentId } as OverlayFrame["onAir"];
      expect(attrOf(cardOf(draw({ ...frame, onAir })), "data-look"), JSON.stringify(momentId)).toBe("gold");
    }
  });
});

describe("the words: every string a sponsor look prints is the dictionary's or the sponsor's own (en)", () => {
  it("the kicker is the dictionary's value, from the page's own `msg`; the name and the link are data", () => {
    const html = draw(sponsorOn(sponsorLedger(), fullCard("title"), { breakKind: MAJOR }));
    expect(textOf(oneByTestId(html, "cricket-sponsor-kicker"))).toBe(en("overlay.sponsor.titleSponsor"));
  });
});
