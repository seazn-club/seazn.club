// Hall TV Task 4 (spec §5.4, owner ruling 2026-12-06): the scoring QR is the ONLY QR on a TV screen. It is drawn from the URL the
// frame carries (`qr.scoring`), by `lib/seazn-qr`'s own symbol (error correction H, the app icon over its knocked-out square,
// owner ruling D7), and it must really DECODE to that URL. The seam is proven the way `lib/__tests__/seazn-qr.test.ts` proves its
// own: the markup the design drew is rasterised by a real renderer (sharp / librsvg) and read back by a real decoder (jsQR).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import jsQR from "jsqr";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SEAZN_QR_LOGO_PATH, seaznQrModules, seaznQrSvg } from "@/lib/seazn-qr";
import { GENERIC_DESIGN } from "../index";
import { ScoringQr } from "../shared/scoring-qr";
import { LONG_URL, SCORING_URL, countOf, frameOf, keyLabels, partOf } from "./_frame";

/** The public file at a site path: what the browser fetches for that path. */
const publicFile = (path: string) => readFileSync(resolve(import.meta.dirname, "../../../../../public", `.${path}`));
const LOGO = `data:image/png;base64,${publicFile(SEAZN_QR_LOGO_PATH).toString("base64")}`;

const board = (qr: string | null): string => renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame: frameOf({ qr: { scoring: qr } }) }));

/** The `<svg>` the design drew for the symbol (inline in the page, so the icon loads by path). */
function symbolOf(markup: string): string {
  const slot = partOf(markup, "tv-qr-symbol");
  expect(slot, "the QR slot holds a symbol").not.toBeNull();
  const svg = /<svg[\s\S]*<\/svg>/.exec(slot!)?.[0];
  expect(svg, "an inline <svg>").toBeDefined();
  return svg!;
}

async function decode(svg: string, px: number): Promise<string | null> {
  const { data, info } = await sharp(Buffer.from(svg)).resize(px, px).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info.channels, "the raster is RGBA").toBe(4);
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height)?.data ?? null;
}

describe("the scoring QR on a board", () => {
  it("decodes to the URL the frame carries, with the Seazn icon in its centre (the logo is a real file at the declared path)", async () => {
    const svg = symbolOf(board(SCORING_URL));
    expect(svg, "the icon at the helper's declared path").toContain(`href="${SEAZN_QR_LOGO_PATH}"`);
    expect(publicFile(SEAZN_QR_LOGO_PATH).length, "that path is a real file").toBeGreaterThan(0);
    // The page loads the icon by path; the rasteriser has no site, so it is given the same file by value, as the helper's own test does.
    const px = seaznQrModules(SCORING_URL) * 8;
    expect(await decode(svg.replace(`href="${SEAZN_QR_LOGO_PATH}"`, `href="${LOGO}"`), px)).toBe(SCORING_URL);
  });

  it("is the frame's URL and no other: two URLs draw two symbols, and each decodes to its own", async () => {
    const other = `${SCORING_URL.slice(0, -4)}ZZZZ`;
    const a = symbolOf(board(SCORING_URL));
    const b = symbolOf(board(other));
    expect(a).not.toBe(b);
    const px = seaznQrModules(other) * 8;
    expect(await decode(b.replace(`href="${SEAZN_QR_LOGO_PATH}"`, `href="${LOGO}"`), px)).toBe(other);
  });

  it("the secret never appears as text in the page: the symbol carries it, the DOM does not", () => {
    const markup = board(SCORING_URL);
    expect(markup).not.toContain("dl_");
    expect(markup).not.toContain(SCORING_URL.slice(-12));
  });

  it("the slot is hidden from the analytics replay (ph-no-capture) and carries the caller's accessible name", () => {
    const slot = partOf(board(SCORING_URL), "tv-qr")!;
    expect(slot).toContain("ph-no-capture");
    expect(slot).toContain('aria-label="⟦qrAlt⟧"');
    expect(slot).toContain("⟦scoreThisMatch⟧");
    expect(slot).toContain("⟦scoreThisMatchHint⟧");
  });

  it("positive pair: with no URL there is no QR slot at all", () => {
    expect(countOf(board(SCORING_URL), "tv-qr")).toBe(1);
    expect(countOf(board(null), "tv-qr")).toBe(0);
    expect(countOf(board(null), "tv-qr-symbol")).toBe(0);
  });

  it("the symbol is drawn at the slot's size, not at its own pixel count (it scales with the screen)", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../generic/generic.css"), "utf8");
    expect(css).toMatch(/\.tv-qr-symbol\s+svg\s*\{[^}]*width:\s*100%/);
  });
});

describe("the scoring QR fails closed", () => {
  // PREMISE, from the encoder itself (never a typed expectation): these inputs are ones `seaznQrSvg` cannot draw. Without this the
  // tests below could pass on a URL the encoder happily draws.
  it("PREMISE: the encoder throws on an empty URL and on one too long for a symbol", () => {
    expect(() => seaznQrSvg("", { logoHref: SEAZN_QR_LOGO_PATH })).toThrow();
    expect(() => seaznQrSvg(LONG_URL, { logoHref: SEAZN_QR_LOGO_PATH })).toThrow();
    expect(() => seaznQrSvg(SCORING_URL, { logoHref: SEAZN_QR_LOGO_PATH })).not.toThrow();
  });

  it("ScoringQr draws nothing, and does not throw, for a URL that is empty, blank, not a string or unencodable (positive pair: a real URL draws)", () => {
    const bad: unknown[] = ["", "   ", LONG_URL, undefined, null, 42];
    let checked = 0;
    for (const url of bad) {
      const html = renderToStaticMarkup(createElement(ScoringQr, { url: url as string, labels: keyLabels }));
      expect(html, JSON.stringify(url)?.slice(0, 40)).toBe("");
      checked++;
    }
    expect(checked, "0 checked is a failure").toBe(bad.length);
    expect(renderToStaticMarkup(createElement(ScoringQr, { url: SCORING_URL, labels: keyLabels }))).toContain('data-testid="tv-qr"');
  });

  it("a board whose frame carries such a URL draws no QR and keeps the court at full size (data-qr off)", () => {
    for (const url of ["", "   ", LONG_URL]) {
      const html = renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame: frameOf({ qr: { scoring: url } }) }));
      expect(countOf(html, "tv-qr"), JSON.stringify(url).slice(0, 40)).toBe(0);
      expect(partOf(html, "tv-board"), JSON.stringify(url).slice(0, 40)).toContain('data-qr="off"');
    }
    expect(partOf(board(SCORING_URL), "tv-board"), "positive pair").toContain('data-qr="on"');
  });
});
