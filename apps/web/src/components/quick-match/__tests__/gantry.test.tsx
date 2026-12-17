// The quick match pages' header bar (`gantry`, home.tsx), owner 2026-12-05: the wordmark is 32px high (it was 24) and is a
// link to the Seazn Sports home, so a guest who came in on a quick match link can find the product it belongs to.
//
// What is proven, from the rendered markup (apps/web vitest is node-env: no DOM, so the fold of classes is read as tokens):
//   - the wordmark is wrapped in ONE anchor, to the marketing home (`/`: proxy.ts rewrites it to the viewer's locale; there
//     is no `routes.home`, every other wordmark link — nav.tsx, marketing-nav.tsx, night-stage.tsx — is a literal `/`);
//   - the anchor is named by the image's alt (a brand name, the same in all four locales: no new string, no dictionary work),
//     is a 44px tap target (`min-h-11`, on the anchor and not the header), and has a visible focus ring;
//   - the image is 32px high (`h-8`) and its declared width/height keep the PNG's own ratio, read from the file's IHDR (so the
//     box is reserved at the shape the asset is, never a typed pair that could drift from it);
//   - the "Quick match" title stays beside the link, outside it, truncating on a `min-w-0` chain so a long title cannot widen
//     the row;
//   - the other two surfaces that draw the bar (the dead screen here; the save page in save-page-header.test.tsx) draw THIS
//     markup, byte for byte, in every locale.
//
// Sport: not applicable (a header; no sport is read). Locales: all four, swept.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { gantry, QuickMatchDead, type QuickMatchCopy } from "../home";

const UI: Record<Locale, typeof enUi> = { en: enUi, es: esUi, fr: frUi, nl: nlUi };
const tFor = (locale: Locale): QuickMatchCopy["t"] => (key, vars) => tRuntime(UI[locale], key, vars);

/** The wordmark's own size, from the PNG's IHDR chunk (bytes 16-23, big-endian width then height). */
const WORDMARK = (() => {
  const png = readFileSync(fileURLToPath(new URL("../../../../public/logo-wide-night.png", import.meta.url)));
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
})();
/** `h-8` is Tailwind's spacing step 8 at 0.25rem a step, 16px a rem. */
const H8_PX = 8 * 0.25 * 16;

/** The bar's markup from its `<header>` on: React 19 hoists an `<img>`'s preload hint (a `<link>`) to the front of what it
 *  renders, so a page that holds the bar carries that hint at ITS front, never beside the bar. */
const headerFrom = (html: string) => html.slice(html.indexOf("<header"));
const headerOf = (locale: Locale) => headerFrom(renderToStaticMarkup(<>{gantry(tFor(locale))}</>));
const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const tokens = (tag: string): string[] => (attr(tag, "class") ?? "").split(/\s+/).filter(Boolean);
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');

describe("the quick match header's wordmark link", () => {
  it("reads the wordmark's real size (anti-vacuity: the PNG is a real, wide image)", () => {
    expect(WORDMARK.width).toBeGreaterThan(WORDMARK.height);
    expect(WORDMARK.height).toBeGreaterThan(0);
  });

  it("wraps the wordmark image in ONE anchor to the home, named by the image's alt", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const html = headerOf(locale);
      const anchors = html.match(/<a\s[^>]*>[\s\S]*?<\/a>/g) ?? [];
      expect(anchors, `${locale}: one link in the bar`).toHaveLength(1);
      const [, open, inner] = /^(<a\s[^>]*>)([\s\S]*)<\/a>$/.exec(anchors[0]!)!;
      expect(attr(open!, "href"), `${locale}: the marketing home`).toBe("/");
      // The anchor holds the image and nothing else: its name is the image's alt.
      const img = /^<img\s[^>]*\/?>$/.exec(inner!)?.[0];
      expect(img, `${locale}: the anchor wraps the image alone`).toBeDefined();
      expect(attr(img!, "src")).toBe("/logo-wide-night.png");
      expect(attr(img!, "alt")).toBe("Seazn Sports");
      checked++;
    }
    expect(checked, "every locale checked").toBe(LOCALES.length);
  });

  it("draws the image 32px high, declaring the PNG's own ratio", () => {
    const html = headerOf("en");
    const img = /<img\s[^>]*>/.exec(html)![0];
    expect(tokens(img)).toEqual(expect.arrayContaining(["h-8", "w-auto"]));
    const height = Number(attr(img, "height"));
    const width = Number(attr(img, "width"));
    expect(height, "the declared height is the drawn height").toBe(H8_PX);
    // Rounded to a whole pixel: within half a pixel of the ratio's exact width.
    expect(Math.abs(width - (height * WORDMARK.width) / WORDMARK.height)).toBeLessThanOrEqual(0.5);
  });

  it("is a 44px tap target on the anchor, with a visible focus ring, and never shrinks", () => {
    const html = headerOf("en");
    const open = /<a\s[^>]*>/.exec(html)![0];
    const t = tokens(open);
    // The anchor carries the padding, not the bar.
    expect(t).toEqual(expect.arrayContaining(["min-h-11", "flex-none", "items-center"]));
    // The ring: an outline that shows on keyboard focus, 2px, offset off the image, in the cream the page's other links use.
    expect(t).toEqual(
      expect.arrayContaining([
        "focus-visible:outline",
        "focus-visible:outline-2",
        "focus-visible:outline-offset-2",
        "focus-visible:outline-cream",
      ]),
    );
  });

  it("keeps the title beside the link, outside it, on a min-w-0 chain that truncates", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const html = headerOf(locale);
      const row = /<div\s[^>]*>/.exec(html)![0];
      expect(tokens(row), `${locale}: the bar's row`).toEqual(expect.arrayContaining(["flex", "min-w-0", "items-center"]));
      const title = /<span\s([^>]*)>([\s\S]*?)<\/span>/.exec(html)!;
      expect(tokens(`<span ${title[1]}>`), `${locale}: the title`).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
      expect(unescape(title[2]!)).toBe(tRuntime(UI[locale], "quickMatch.home.title"));
      // Outside the anchor: the link's markup holds no text.
      const anchor = /<a\s[^>]*>[\s\S]*?<\/a>/.exec(html)![0];
      expect(anchor.replace(/<[^>]+>/g, ""), `${locale}: the link carries no text of its own`).toBe("");
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});

describe("the other pages that draw the bar", () => {
  it("the dead screen draws exactly the same header, in every locale", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const dead = renderToStaticMarkup(<QuickMatchDead locale={locale} t={tFor(locale)} />);
      expect(dead, `${locale}: the dead screen's bar`).toContain(headerOf(locale));
      expect(dead.indexOf("<header"), `${locale}: the bar is on the screen`).toBeGreaterThanOrEqual(0);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});
