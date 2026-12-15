// The /sports/chess share card, driven through its REAL route module and a REAL next/og ImageResponse (same rail as
// games/__tests__/opengraph-image.test.tsx): a model or tree test cannot see what satori actually produces — a PNG of
// the right size, a board that really drew, or a glyph the default face lacks that makes satori fetch from a CDN.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Route from "../chess.png/route";

let requested: string[] = [];

beforeEach(() => {
  requested = [];
  const real = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      requested.push(url);
      if (url.startsWith("data:")) return real(input as RequestInfo, init);
      return new Response("not served in tests", { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** How many pixels of the raw image are (within a small tolerance) the colour `hex`. A PNG of the right size proves nothing about what is ON it. */
async function pixelsOf(png: Buffer, hex: string): Promise<number> {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 0; i + info.channels <= data.length; i += info.channels) {
    if (Math.abs(data[i]! - r!) < 6 && Math.abs(data[i + 1]! - g!) < 6 && Math.abs(data[i + 2]! - b!) < 6) n++;
  }
  return n;
}

describe("/og/chess.png", () => {
  it("is a 200 image/png at 1200x630 and requests nothing but data: URLs", async () => {
    const res = Route.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    const meta = await sharp(bytes).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 630]);
    expect(requested.filter((u) => !u.startsWith("data:"))).toEqual([]);
  });

  it("draws an 8x8 board: both square colours in near-equal measure, and the lime last-move squares", async () => {
    const bytes = Buffer.from(await Route.GET().arrayBuffer());
    // The two square colours of the board and the lime accent, as the card's designer declared them (not read from the route).
    const dark = await pixelsOf(bytes, "#5b34b8");
    const light = await pixelsOf(bytes, "#efe7f9");
    const lime = await pixelsOf(bytes, "#a3e635");
    // A 336px board is 112,896 px; half of it each colour. Zero checked is a failure, so each count has a floor.
    expect(dark).toBeGreaterThan(40_000);
    expect(light).toBeGreaterThan(40_000);
    expect(Math.abs(dark - light)).toBeLessThan(10_000);
    // Two lit 42px squares alone are 3,528 px, before the wordmark, the line and the board's own rim.
    expect(lime).toBeGreaterThan(2 * 42 * 42);
  });

  it("is static: it reads nothing from the request, so it renders once at build time", () => {
    expect(Route.dynamic).toBe("force-static");
  });
});
