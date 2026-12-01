// Sponsor airtime (capture spec 2026-11-30 §6.2.2, §7.2; web plan T5, D14): the proof route reads a JPEG's size from its
// frame header with a pure reader — never a decoder. What a "frame header" is comes from ITU-T T.81 (Table B.1), typed
// here, and the contract's prose (capture-sponsor-proof.v1, `not_jpeg`): any SOFn — FF C0–C3, C5–C7, C9–CB, CD–CF — so
// baseline SOF0 and progressive SOF2 alike, and never FF C4 (DHT), C8 (JPG) or CC (DAC). `sharp` is the oracle: every
// real JPEG below is made by it at a size it was TOLD, and the reader must read that size back.
//
// The transitions: a real baseline and a progressive picture; the bound and one past it on each axis (the reader
// reports, the route judges); a picture cut before its width (null); no frame header at all (DHT only, a PNG, nothing
// after SOI); a frame header saying 0 (reported as 0 — the route answers 422, not 415); a marker that is NOT a frame
// header carrying size-shaped bytes before the real one (skipped).
// No sport: a JPEG header reads no sport.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { jpegSize } from "../jpeg-size";

/** T.81 Table B.1: the start-of-frame markers (SOF0–SOF3, SOF5–SOF7, SOF9–SOF11, SOF13–SOF15). */
const T81_SOF = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf] as const;
/** T.81 Table B.1: the three C-range markers that are NOT frame headers — DHT, JPG (reserved), DAC. */
const T81_NOT_SOF = [0xc4, 0xc8, 0xcc] as const;

const made = (width: number, height: number, progressive = false) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 90 } } }).jpeg({ progressive, quality: 80 }).toBuffer();

/** A hand-made JPEG: SOI, the given segments, EOI. A segment is a marker and its payload (the length is written). */
function jpegOf(segments: { marker: number; payload: number[] }[]): Uint8Array {
  const out = [0xff, 0xd8];
  for (const s of segments) out.push(0xff, s.marker, ((s.payload.length + 2) >> 8) & 0xff, (s.payload.length + 2) & 0xff, ...s.payload);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
/** A frame header's payload: precision 8, height, width, one component. */
const frame = (height: number, width: number) => [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0];
/** Where a JPEG's first frame header starts (its FF), found by scanning — the test's own reading, not the reader's. */
function sofOffset(bytes: Uint8Array): number {
  for (let i = 2; i + 1 < bytes.length; i++) if (bytes[i] === 0xff && (T81_SOF as readonly number[]).includes(bytes[i + 1]!)) return i;
  throw new Error("premise: no frame header in the picture");
}

describe("jpegSize: a JPEG's size from its frame header (D14, T.81)", () => {
  it("reads back what sharp was told — baseline 320×180, 640×360 (the bound), 641×360 and 640×361 (one past it, reported as is), and a progressive 320×180 (5, counted)", async () => {
    const cases: [number, number, boolean][] = [[320, 180, false], [640, 360, false], [641, 360, false], [640, 361, false], [320, 180, true]];
    let checked = 0;
    for (const [width, height, progressive] of cases) {
      const bytes = new Uint8Array(await made(width, height, progressive));
      const marker = bytes[sofOffset(bytes) + 1];
      expect(marker, `premise: sharp wrote ${progressive ? "SOF2" : "SOF0"}`).toBe(progressive ? 0xc2 : 0xc0);
      expect(jpegSize(bytes), `${width}×${height}${progressive ? " progressive" : ""}`).toEqual({ width, height });
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("the contract's own progressive vector (request-valid-progressive: SOF2 only, no SOF0) reads 16×9", () => {
    const file = resolve(import.meta.dirname, "../../../../../../docs/contracts/fixtures/capture-sponsor-proof.v1/request-valid-progressive.json");
    const bytes = new Uint8Array(Buffer.from((JSON.parse(readFileSync(file, "utf8")) as { image: string }).image, "base64"));
    expect(bytes[sofOffset(bytes) + 1], "premise: its frame header is SOF2").toBe(0xc2);
    expect(jpegSize(bytes)).toEqual({ width: 16, height: 9 });
  });

  it("every T.81 frame-header marker is read, and DHT, JPG and DAC alone are not (13 + 3, counted from the table)", () => {
    let read = 0;
    for (const marker of T81_SOF) {
      expect(jpegSize(jpegOf([{ marker, payload: frame(90, 160) }])), marker.toString(16)).toEqual({ width: 160, height: 90 });
      read++;
    }
    let refused = 0;
    for (const marker of T81_NOT_SOF) {
      expect(jpegSize(jpegOf([{ marker, payload: frame(90, 160) }])), marker.toString(16)).toBeNull();
      refused++;
    }
    expect([read, refused]).toEqual([13, 3]);
  });

  it("a non-frame marker carrying size-shaped bytes BEFORE the real frame header is skipped: the frame header's size is the one read", () => {
    const bytes = jpegOf([
      { marker: 0xe0, payload: [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0] },
      { marker: 0xc4, payload: frame(4000, 4000) },
      { marker: 0xcc, payload: frame(3000, 3000) },
      { marker: 0xc0, payload: frame(180, 320) },
    ]);
    expect(jpegSize(bytes)).toEqual({ width: 320, height: 180 });
  });

  it("a frame header saying 0 wide or 0 tall is REPORTED (the route answers 422 invalid for it, never 415)", () => {
    expect(jpegSize(jpegOf([{ marker: 0xc0, payload: frame(0, 320) }]))).toEqual({ width: 320, height: 0 });
    expect(jpegSize(jpegOf([{ marker: 0xc2, payload: frame(180, 0) }]))).toEqual({ width: 0, height: 180 });
  });

  it("null: a real picture cut one byte before its width is whole, cut at its frame header, SOI alone, nothing, a DHT-only picture, a PNG, and bytes that are no JPEG (7, counted)", async () => {
    const real = new Uint8Array(await made(320, 180));
    const sof = sofOffset(real);
    // FF Cn, length (2), precision (1), height (2), width (2): the width's last byte is at sof + 8.
    expect(jpegSize(real.slice(0, sof + 9)), "premise: whole up to the width, it reads").toEqual({ width: 320, height: 180 });
    const png = new Uint8Array(await sharp({ create: { width: 320, height: 180, channels: 3, background: "#fff" } }).png().toBuffer());
    const cases: [string, Uint8Array][] = [
      ["cut one byte before the width is whole", real.slice(0, sof + 8)],
      ["cut at the frame header", real.slice(0, sof)],
      ["SOI alone", Uint8Array.from([0xff, 0xd8])],
      ["nothing", new Uint8Array(0)],
      ["DHT only", jpegOf([{ marker: 0xc4, payload: [0, 0, 0] }])],
      ["a PNG", png],
      ["no SOI", Uint8Array.from([0x00, 0xd8, 0xff, 0xc0, 0, 11, ...frame(180, 320)])],
    ];
    let checked = 0;
    for (const [name, bytes] of cases) {
      expect(jpegSize(bytes), name).toBeNull();
      checked++;
    }
    expect(checked).toBe(7);
  });

  // T5 review m5: T.81 B.2.2 puts a frame header's length at Lf = 8 + 3 × Nf, so a header saying less than 8 cannot hold its
  // own precision, height, width and component count. The reader took the size from the bytes AFTER such a header.
  it("a frame header whose length (Lf) is under 8 cannot hold its own size: null, however size-shaped the bytes after it; Lf 8 and a real header are read (4, counted)", () => {
    const header = (lf: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, lf >> 8, lf & 0xff, 8, 0x01, 0x68, 0x02, 0x80, 1, 1, 0x11, 0, 0xff, 0xd9]);
    const rows: [number, { width: number; height: number } | null][] = [
      [2, null],
      [7, null],
      [8, { height: 360, width: 640 }],
      [8 + 3 * 1, { height: 360, width: 640 }],
    ];
    let checked = 0;
    for (const [lf, want] of rows) {
      expect(jpegSize(header(lf)), `Lf ${lf}`).toEqual(want);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
