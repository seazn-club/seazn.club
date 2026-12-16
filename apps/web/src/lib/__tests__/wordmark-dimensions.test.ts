// The wordmark files' REAL pixel sizes against every place the source declares them. A wordmark file that changes
// width (the name changed length) while an `<img width height>` keeps the old numbers draws squeezed, or shifts the
// bar when it loads. Every expected number here comes from the FILE's own header, never from the code under test.
//
// Covered elsewhere, from the same files: the "Open in app" fallback page's inlined logo (`app-fallback-page.test.ts`)
// and the quick-match header's wordmark (`gantry.test.tsx`).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SEAZN_LOGO_NIGHT } from "@/lib/seazn-logo";
import { OverlayWatermark, WATERMARK_BOX } from "@/components/overlay/core/watermark";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const bytes = (rel: string) => readFileSync(join(WEB, rel));
const text = (rel: string) => readFileSync(join(WEB, rel), "utf8");

/** Width and height from a PNG's IHDR chunk. */
function pngSize(rel: string) {
  const b = bytes(rel);
  expect(b.subarray(0, 8).toString("hex"), `${rel} is a PNG`).toBe("89504e470d0a1a0a");
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** Width and height from a lossless (VP8L) or extended (VP8X) WebP header; any other flavour is refused by name. */
function webpSize(rel: string) {
  const b = bytes(rel);
  expect(b.subarray(0, 4).toString("ascii") + b.subarray(8, 12).toString("ascii"), `${rel} is a WebP`).toBe("RIFFWEBP");
  const kind = b.subarray(12, 16).toString("ascii");
  if (kind === "VP8L") {
    return {
      width: 1 + (((b[22]! & 0x3f) << 8) | b[21]!),
      height: 1 + (((b[24]! & 0x0f) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6)),
    };
  }
  if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  throw new Error(`${rel}: WebP flavour "${kind}" is not one this test reads`);
}

/** The width/height an `<img>` with this `src` declares as `width={N} height={N}` in a source file. */
function declared(rel: string, src: string): { width: number; height: number }[] {
  const out: { width: number; height: number }[] = [];
  for (const m of text(rel).matchAll(/<img\b[^>]*>/g)) {
    if (!m[0].includes(`src="${src}"`)) continue;
    const w = /\bwidth=\{(\d+)\}/.exec(m[0])?.[1];
    const h = /\bheight=\{(\d+)\}/.exec(m[0])?.[1];
    if (w && h) out.push({ width: Number(w), height: Number(h) });
  }
  return out;
}

describe("the wordmark files and the sizes the source declares for them", () => {
  it("reads real, wide files (anti-vacuity: the headers parse and the wordmark is wider than tall)", () => {
    for (const rel of ["public/logo-wide.png", "public/logo-wide-night.png", "public/brand/seazn-logo-night-tight.png"]) {
      const { width, height } = pngSize(rel);
      expect(width, rel).toBeGreaterThan(height);
      expect(height, rel).toBeGreaterThan(0);
    }
    for (const rel of ["public/logo-wide-nav.webp", "public/logo-wide-night-nav.webp"]) {
      const { width, height } = webpSize(rel);
      expect(width, rel).toBeGreaterThan(height);
      expect(height, rel).toBe(108);
    }
  });

  it("the marketing nav declares each nav WebP's own size, light and night", () => {
    let checked = 0;
    for (const file of ["logo-wide-nav.webp", "logo-wide-night-nav.webp"]) {
      const real = webpSize(`public/${file}`);
      const found = declared("src/components/marketing-nav.tsx", `/${file}`);
      expect(found, `${file}: one <img> in the nav declares it`).toHaveLength(1);
      expect(found[0], `${file}: the nav's width/height are the file's`).toEqual(real);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("the overlay/TV logo constant is the night tight file's own size", () => {
    expect({ width: SEAZN_LOGO_NIGHT.width, height: SEAZN_LOGO_NIGHT.height }).toEqual(pngSize("public/brand/seazn-logo-night-tight.png"));
  });

  it('the "Open in app" block draws the tight file 18px high at the file\'s own ratio', () => {
    const real = pngSize("public/brand/seazn-logo-night-tight.png");
    const found = declared("src/components/v2/open-in-app.tsx", "/brand/seazn-logo-night-tight.png");
    expect(found).toHaveLength(1);
    expect(found[0]).toEqual({ width: Math.round((18 * real.width) / real.height), height: 18 });
  });

  it("the overlay watermark never stretches the file: its box ratio is the file's, or the picture is drawn object-fit: contain", () => {
    const real = pngSize("public/brand/seazn-logo-night-tight.png");
    const html = renderToStaticMarkup(createElement(OverlayWatermark, { alt: "x" }));
    const boxRatio = WATERMARK_BOX.width / WATERMARK_BOX.height;
    const fileRatio = real.width / real.height;
    const matches = Math.abs(boxRatio - fileRatio) / fileRatio < 0.005;
    expect(matches || /object-fit:\s*contain/.test(html), `box ${boxRatio.toFixed(3)} : 1 against file ${fileRatio.toFixed(3)} : 1`).toBe(true);
  });
});
