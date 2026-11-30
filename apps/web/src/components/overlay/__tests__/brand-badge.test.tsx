// The corner brand badge (owner, 2026-11-17): the Seazn Club logo and "Powered by" in the canvas's bottom-right
// corner, on every design and every scene. Its match timer moved into the bug header (R25, T1 Step 9a) — that block now
// lives in `designs/__tests__/legacy-bug-design.test.tsx`.
//
// `environment: "node"`: this proves the declared geometry, the wiring through the REAL stage, and the copy in four
// locales. The paint is the browser pass's to sign off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { BRAND_BADGE_BOX, CARD_CLEARANCE_PX, CARD_INSET, cardRegionFor, type CanvasBox } from "../canvas-geometry";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../designs";

/** Every design the table can hand out — its rows plus the fallback (per-sport overlay T1: the template registry's
 *  boxes moved onto the designs). */
const DESIGNS = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN])];
import { OVERLAY_SCENES } from "../overlay-scenes";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT = join(HERE, "../../../dictionaries");
const LOCALES = ["en", "fr", "es", "nl"] as const;
const dictOf = (locale: string): Record<string, string> => JSON.parse(readFileSync(join(DICT, locale, "public.json"), "utf8"));

const START = Date.parse("2026-11-17T10:00:00.000Z");
const NOW = START + (12 * 60 + 34) * 1000;

const live = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: null,
  outcome: null,
  lastSeq: 3,
  venueTz: "Europe/London",
  matchStartedAtMs: START,
  ...over,
});

function props(over: Partial<OverlayStageProps>): OverlayStageProps {
  return {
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
  };
}

const badgeOf = (html: string): string => {
  const at = html.indexOf('data-testid="ovl-badge"');
  if (at < 0) throw new Error(`no brand badge in:\n${html.slice(0, 600)}`);
  // The badge is one flat element: its markup ends at the first closing div after it.
  return html.slice(at, html.indexOf("</div>", at));
};

const right = (b: CanvasBox) => b.x + b.width;
const bottom = (b: CanvasBox) => b.y + b.height;
/** The gap between two boxes: 0 or less means they touch or overlap. */
const gap = (a: CanvasBox, b: CanvasBox): number =>
  Math.max(b.x - right(a), a.x - right(b), b.y - bottom(a), a.y - bottom(b));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("BRAND_BADGE_BOX — declared geometry", () => {
  it("sits inside the canvas, in the bottom-right corner", () => {
    expect(BRAND_BADGE_BOX.x).toBeGreaterThanOrEqual(0);
    expect(right(BRAND_BADGE_BOX)).toBe(1920 - CARD_INSET.right);
    expect(bottom(BRAND_BADGE_BOX)).toBeLessThanOrEqual(1080);
    expect(BRAND_BADGE_BOX.x).toBeGreaterThan(1920 / 2);
    expect(BRAND_BADGE_BOX.y).toBeGreaterThan(1080 / 2);
  });

  it("lies wholly in the canvas's bottom inset, which no card region reaches — for every design", () => {
    let checked = 0;
    for (const def of DESIGNS) {
      const region = cardRegionFor(def.sceneCardSafeArea);
      expect(region, `${def.id} has a card region`).not.toBeNull();
      expect(gap(BRAND_BADGE_BOX, region!), `${def.id} card region`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
    expect(checked).toBeGreaterThan(0);
    expect(BRAND_BADGE_BOX.y).toBeGreaterThan(1080 - CARD_INSET.bottom);
  });

  it("keeps the card clearance from every design's scorebug box and both of its sponsor slots", () => {
    let checked = 0;
    for (const def of DESIGNS) {
      for (const [name, box] of [
        ["scorebug", def.sceneCardSafeArea],
        ["lower third", def.sponsorSlots.lower_third],
        ["banner", def.sponsorSlots.banner],
      ] as const) {
        expect(gap(BRAND_BADGE_BOX, box), `${def.id} ${name}`).toBeGreaterThanOrEqual(CARD_CLEARANCE_PX);
        checked++;
      }
    }
    expect(checked).toBe(DESIGNS.length * 3);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("the stage mounts the badge", () => {
  it("on every design, at the declared box, with the logo and the Powered-by line", () => {
    // One sport per design: the badge is the core's, drawn whatever the design.
    const sportOf = new Map(Object.entries(DESIGN_BY_SPORT).map(([sport, d]) => [d, sport]));
    let checked = 0;
    for (const [, sportKey] of sportOf) {
      const badge = badgeOf(renderToStaticMarkup(<OverlayStage {...props({ sportKey })} />));
      expect(badge, sportKey).toContain(`left:${BRAND_BADGE_BOX.x}px`);
      expect(badge, sportKey).toContain(`top:${BRAND_BADGE_BOX.y}px`);
      expect(badge, sportKey).toContain(`width:${BRAND_BADGE_BOX.width}px`);
      expect(badge, sportKey).toContain(`height:${BRAND_BADGE_BOX.height}px`);
      expect(badge, sportKey).toContain('alt="Seazn Club"');
      expect(badge, sportKey).toContain(dictOf("en")["overlay.poweredBy"]);
      checked++;
    }
    expect(checked, "one sport per design the table hands out").toBe(new Set(Object.values(DESIGN_BY_SPORT)).size);
    expect(checked).toBeGreaterThan(0);
  });

  it("on every scene the compositor can put up", () => {
    let checked = 0;
    for (const scene of OVERLAY_SCENES) {
      const html = renderToStaticMarkup(<OverlayStage {...props({ sceneOverride: scene.id })} />);
      expect(html, scene.id).toContain('data-testid="ovl-badge"');
      checked++;
    }
    expect(checked).toBe(OVERLAY_SCENES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it.each(LOCALES)("%s: the Powered-by line is that locale's own", (locale) => {
    const words = dictOf(locale)["overlay.poweredBy"];
    expect(words, "declared").toBeTruthy();
    expect(badgeOf(renderToStaticMarkup(<OverlayStage {...props({ dict: dictOf(locale) })} />))).toContain(words!);
  });

  it("the locales do not all share the English words", () => {
    const all = new Set(LOCALES.map((l) => dictOf(l)["overlay.poweredBy"]));
    expect(all.size).toBeGreaterThan(1);
  });
});

describe("the badge's plates are a proven contrast pair", () => {
  // The badge sits over arbitrary video. Its text is ink 75 %; `overlay-tokens.ts` proves that on the sport's board
  // (`ink75-on-board`) for every sport — which holds only while the plate IS the board, opaque.
  const css = readFileSync(join(HERE, "../../../app/globals.css"), "utf8");
  const rule = (selector: string): string => {
    const at = css.indexOf(`\n${selector} {`);
    if (at < 0) throw new Error(`globals.css declares no ${selector} rule`);
    return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  };
  it(".ovl-badge-plate is the solid board", () => {
    const body = rule(".ovl-badge-plate");
    expect(body).toContain("background: var(--sport-board);");
    expect(body).not.toMatch(/background:[^;]*(transparent|rgba|color-mix)/);
  });
  it(".ovl-badge-by is ink at 75 %", () => {
    expect(rule(".ovl-badge-by")).toContain("color: color-mix(in srgb, var(--sport-ink) 75%, transparent)");
  });
});
