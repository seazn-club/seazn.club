// R14 + R24 (owner 2026-11-29; per-sport overlay T1 Step 9b): the core draws ONE faint top-right Seazn Club watermark
// on every design and every scene, at `LOGO_WATERMARK_OPACITY`; the bottom-right "Powered by" badge is gone. "One mark"
// counts `ovl-watermark` only (m7).
//
// `environment: "node"`: this proves the declared geometry, the wiring through the REAL stage, and that no locale still
// carries the badge's words. The paint is the gallery e2e's (check 4) and the browser captures'.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { CARD_CLEARANCE_PX, CARD_INSET, cardRegionFor, type CanvasBox } from "../../canvas-geometry";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../../designs";
import { OVERLAY_SCENES } from "../../overlay-scenes";
import { LOGO_WATERMARK_OPACITY, WATERMARK_BOX } from "../watermark";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT = join(HERE, "../../../../dictionaries");
const LOCALES = readdirSync(DICT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const dictOf = (locale: string): Record<string, string> => JSON.parse(readFileSync(join(DICT, locale, "public.json"), "utf8"));

/** Every design the table can hand out, each with one sport that reaches it. */
const SPORT_PER_DESIGN = [...new Map([...Object.entries(DESIGN_BY_SPORT)].map(([sport, d]) => [d, sport])).entries()];
const DESIGNS = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN])];

const START = Date.parse("2026-11-17T10:00:00.000Z");
const live = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: null,
  outcome: null,
  lastSeq: 3,
  venueTz: "Europe/London",
  matchStartedAtMs: START,
  ...over,
});
const props = (over: Partial<OverlayStageProps>): OverlayStageProps => ({
  fixtureId: "f1",
  initial: live(),
  realtime: false,
  sportKey: "badminton",
  sides: [
    { id: "home", name: "Dev Patel" },
    { id: "away", name: "Arjun Mehta" },
  ],
  startLabel: "Sat 14:30 BST",
  dict: dictOf("en"),
  decidedTemplates: decidedOutcomeTemplates((k) => k),
  ...over,
});
const render = (over: Partial<OverlayStageProps>) => renderToStaticMarkup(<OverlayStage {...props(over)} />);
const count = (html: string, needle: string) => html.split(needle).length - 1;
/** The watermark's own tag: it is one void element. */
const markOf = (html: string): string => {
  const at = html.indexOf('data-testid="ovl-watermark"');
  if (at < 0) throw new Error(`no watermark in:\n${html.slice(0, 600)}`);
  return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
};

const right = (b: CanvasBox) => b.x + b.width;
const bottom = (b: CanvasBox) => b.y + b.height;
/** The gap between two boxes: 0 or less means they touch or overlap. */
const gap = (a: CanvasBox, b: CanvasBox): number => Math.max(b.x - right(a), a.x - right(b), b.y - bottom(a), a.y - bottom(b));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START + 60_000);
});
afterEach(() => vi.useRealTimers());

describe("R14 — one watermark on every design × scene", () => {
  it("every design × every scene the compositor can put up, and the live picture, draws exactly one — and no badge", () => {
    let checked = 0;
    for (const [design, sportKey] of SPORT_PER_DESIGN) {
      for (const sceneOverride of [undefined, ...OVERLAY_SCENES.map((s) => s.id)]) {
        const html = render({ sportKey, ...(sceneOverride ? { sceneOverride } : {}) });
        const where = `${design.id} / ${sportKey} / ${sceneOverride ?? "no scene"}`;
        expect(html, `${where}: the overlay rendered`).toContain('data-testid="ovl-root"');
        expect(count(html, 'data-testid="ovl-watermark"'), where).toBe(1);
        expect(count(html, "ovl-badge"), `${where}: the badge is gone`).toBe(0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(SPORT_PER_DESIGN.length * (OVERLAY_SCENES.length + 1));
    expect(checked).toBeGreaterThan(0);
  });

  it("is the Seazn Club logo alone: no link, no panel, nothing to read but its name", () => {
    const mark = markOf(render({}));
    expect(mark).toMatch(/^<img /);
    expect(mark).toContain('src="/brand/seazn-logo-night-tight.png"');
    expect(mark).toContain(`alt="${dictOf("en")["overlay.watermark.alt"]}"`);
    expect(mark).not.toContain("href");
    expect(render({})).not.toMatch(/<a [^>]*>\s*<img [^>]*data-testid="ovl-watermark"/);
  });
});

describe("R24 — its opacity is the one constant", () => {
  it("LOGO_WATERMARK_OPACITY is R24's 0.65", () => {
    expect(LOGO_WATERMARK_OPACITY).toBe(0.65);
  });

  it("the drawn mark reads the constant, on every design", () => {
    let checked = 0;
    for (const [design, sportKey] of SPORT_PER_DESIGN) {
      expect(markOf(render({ sportKey })), design.id).toContain(`opacity:${LOGO_WATERMARK_OPACITY}`);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("R14 — top-right, 48 in and 36 down, clear of every card", () => {
  it("its box is declared top-right: right edge 48 px in, top 36 px down — and the stage draws it there", () => {
    expect(right(WATERMARK_BOX)).toBe(1920 - 48);
    expect(WATERMARK_BOX.y).toBe(36);
    expect(WATERMARK_BOX.width).toBeGreaterThan(0);
    expect(WATERMARK_BOX.height).toBeGreaterThan(0);
    const mark = markOf(render({}));
    expect(mark).toContain(`left:${WATERMARK_BOX.x}px`);
    expect(mark).toContain(`top:${WATERMARK_BOX.y}px`);
    expect(mark).toContain(`width:${WATERMARK_BOX.width}px`);
    expect(mark).toContain(`height:${WATERMARK_BOX.height}px`);
  });

  it("lies wholly in the canvas's top inset, which no card region reaches — for every design", () => {
    expect(bottom(WATERMARK_BOX)).toBeLessThanOrEqual(CARD_INSET.top);
    let checked = 0;
    for (const def of DESIGNS) {
      const region = cardRegionFor(def.sceneCardSafeArea);
      expect(region, `${def.id} has a card region`).not.toBeNull();
      expect(gap(WATERMARK_BOX, region!), `${def.id} card region`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("keeps the card clearance from every design's scorebug box and both of its sponsor slots", () => {
    let checked = 0;
    for (const def of DESIGNS) {
      for (const [name, box] of [
        ["scorebug", def.sceneCardSafeArea],
        ["lower third", def.sponsorSlots.lower_third],
        ["banner", def.sponsorSlots.banner],
      ] as const) {
        expect(gap(WATERMARK_BOX, box), `${def.id} ${name}`).toBeGreaterThanOrEqual(CARD_CLEARANCE_PX);
        checked++;
      }
    }
    expect(checked).toBe(DESIGNS.length * 3);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("R14 — no \"Powered by\" anywhere", () => {
  it("no locale carries the badge's words, and no rendered picture in any locale names them", () => {
    expect(LOCALES.length, "anti-vacuity: the locales read").toBeGreaterThanOrEqual(4);
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = dictOf(locale);
      expect(Object.keys(dict).filter((k) => k.startsWith("overlay.poweredBy")), locale).toEqual([]);
      for (const [design, sportKey] of SPORT_PER_DESIGN) {
        for (const sceneOverride of [undefined, ...OVERLAY_SCENES.map((s) => s.id)]) {
          const html = render({ sportKey, dict, ...(sceneOverride ? { sceneOverride } : {}) });
          const where = `${locale} ${design.id} ${sceneOverride ?? "no scene"}`;
          expect(html, where).not.toMatch(/powered\s*by/i);
          expect(html, where).not.toContain("poweredBy");
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity").toBe(LOCALES.length * SPORT_PER_DESIGN.length * (OVERLAY_SCENES.length + 1));
  });
});

// R62 (owner 2026-11-30): every word the overlay draws comes from the dictionary — the watermark's text alternative too.
describe("R62 — the watermark's text alternative is the locale's own", () => {
  it("every locale declares it, and the drawn mark carries that locale's value", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = dictOf(locale);
      const alt = dict["overlay.watermark.alt"];
      expect(alt, `${locale}: overlay.watermark.alt`).toBeTruthy();
      expect(markOf(render({ dict })), locale).toContain(`alt="${alt}"`);
      checked++;
    }
    expect(checked, "anti-vacuity: the locales read").toBeGreaterThanOrEqual(4);
  });

  // T1 re-review N1: every locale's value is "Seazn Club", so the row above also holds for a literal alt typed into the
  // core. A probe value differs from any constant: only a mark that reads the key draws it (AGENTS.md #19).
  it("the drawn alt is read from the dictionary: a probe value is drawn, never a constant", () => {
    const PROBE = "PROBE-ALT";
    const dict = { ...dictOf("en"), "overlay.watermark.alt": PROBE };
    const mark = markOf(render({ dict }));
    expect(mark).toContain(`alt="${PROBE}"`);
    expect(mark, "and not English's value").not.toContain(`alt="${dictOf("en")["overlay.watermark.alt"]}"`);
  });
});
