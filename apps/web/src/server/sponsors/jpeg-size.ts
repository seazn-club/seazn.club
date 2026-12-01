// server/sponsors/jpeg-size.ts — sponsor airtime (capture spec 2026-11-30 §6.2.2; web plan T5, D14): a JPEG's size, read
// from its frame header without decoding a pixel. The proof route refuses a picture wider than 640 or taller than 360 on
// what this reads; `sharp` is only the tests' oracle. Pure and import-free, so it runs anywhere.

/** ITU-T T.81 Table B.1: a frame header is any SOFn — FF C0–C3, C5–C7, C9–CB, CD–CF. FF C4 (DHT), C8 (JPG) and CC (DAC)
 *  share the range and are NOT frame headers (capture-sponsor-proof.v1, `not_jpeg`). */
const isFrameHeader = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** T.81 B.2.2: a frame header's length, Lf = 8 + 3 × Nf — at least 8 before its component specifications. */
const FRAME_HEADER_MIN_LENGTH = 8;

/** T.81 B.1.1.3: markers that stand alone, with no length after them — TEM and RST0–RST7. */
const standsAlone = (marker: number): boolean => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);

/**
 * The width and height the picture's first frame header states, or null when it is no picture this reads as a JPEG:
 * no start-of-image (FF D8) first, a marker that is not one, the end of the image (FF D9) or a scan (FF DA) before any
 * frame header, a segment whose length runs past the bytes, a frame header whose length is too short to hold its size
 * (Lf under 8), or bytes that end before the frame header's width is whole.
 * Markers are walked by their lengths only as far as the first frame header; nothing after it is read. A header saying
 * 0 wide or 0 tall is reported as it says — whether that is acceptable is the caller's rule, not this reader's.
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  for (;;) {
    if (i >= bytes.length || bytes[i] !== 0xff) return null;
    // T.81 B.1.1.2: any number of FF fill bytes may precede a marker.
    while (i < bytes.length && bytes[i] === 0xff) i++;
    if (i >= bytes.length) return null;
    const marker = bytes[i]!;
    i++;
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return null;
    if (standsAlone(marker)) continue;
    if (i + 1 >= bytes.length) return null;
    const length = (bytes[i]! << 8) | bytes[i + 1]!;
    if (length < 2) return null;
    if (isFrameHeader(marker)) {
      // T.81 B.2.2: Lf = 8 + 3 × Nf. One under 8 cannot hold its own size, and the bytes after it are not its size (T5 review m5).
      if (length < FRAME_HEADER_MIN_LENGTH) return null;
      // Lh Ll, then P (precision), Y (height, 2), X (width, 2): the width's last byte is at i + 6.
      if (i + 6 >= bytes.length) return null;
      return { height: (bytes[i + 3]! << 8) | bytes[i + 4]!, width: (bytes[i + 5]! << 8) | bytes[i + 6]! };
    }
    i += length;
  }
}
