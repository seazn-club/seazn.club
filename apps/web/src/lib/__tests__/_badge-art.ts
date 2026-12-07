// Reads Google's badge art itself, for the two tests that size it (play-badge.test.tsx and app-fallback-page.test.ts).
import sharp from "sharp";
import { expect } from "vitest";

/** The badge a person sees inside Google's file: the box around its opaque pixels, read from the file. */
export async function visibleArt(file: string) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3]! > 127) {
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
  }
  expect(right, `${file} has no opaque pixel`).toBeGreaterThanOrEqual(0);
  return { canvasW: info.width, canvasH: info.height, w: right - left + 1, h: bottom - top + 1, left, top, right: info.width - 1 - right, bottom: info.height - 1 - bottom };
}
