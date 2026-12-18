// The affiliate kit's files (public/affiliates/kit): every file the page names exists, is the size the page says it is (the width/height
// attributes that stop the page jumping), and nothing in the folder goes unused. The three clips are pinned by hash to the files whose
// every frame was inspected for a QR code or a scoring/pairing link: a new or re-exported clip must be re-inspected, and the hash here
// updated by the person who did it.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { KIT_ASSET_DIR, KIT_CLIPS, KIT_LOGOS, KIT_SCREENS, KIT_SHARE, PITCH_SCREEN, clipFiles, screenImage } from "@/lib/affiliate-kit";
import { AUDIENCES } from "@/lib/affiliate-kit-audience";

const PUBLIC_DIR = path.resolve(__dirname, "../../../public");
const onDisk = (src: string) => path.join(PUBLIC_DIR, src);

/** Every file under the kit's folder, as a served path. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else out.push(`/${path.relative(PUBLIC_DIR, full).split(path.sep).join("/")}`);
  }
  return out;
}

/** The inspected clips: sha256 of each MP4 whose frames were all looked at (contact sheet, every frame). */
const INSPECTED_CLIPS: Record<string, string> = {
  "set-up": "a05d53127b814d37fc37ce2dadcdcb60337a38d3d04b5bf5c59f9c31830a70fb",
  "live-scoring": "6bbb18eca10b18747b452660b779ef7ee90a605e31c5b352394afc3d93709364",
  "remote-scoring": "d82d233d097a09eca6d3e540495856403ba70b28ca39b68c863a8fc9b9607a65",
};

const NAMED: { src: string; width: number; height: number }[] = [
  ...KIT_SCREENS.map((s) => screenImage(s.id)),
  ...Object.values(KIT_SHARE),
  ...Object.values(KIT_SHARE).map((s) => s.thumb),
  ...Object.values(KIT_LOGOS),
  ...KIT_CLIPS.map((c) => ({ src: clipFiles(c.id).poster, width: c.width, height: c.height })),
];

describe("kit assets", () => {
  it("the page names a file for every screen, share image, logo and clip poster", () => {
    // each audience has two files: the PNG that is downloaded and the WebP thumbnail that is shown
    expect(NAMED.length).toBe(KIT_SCREENS.length + 2 * AUDIENCES.length + Object.keys(KIT_LOGOS).length + KIT_CLIPS.length);
    expect(NAMED.length).toBeGreaterThan(10);
  });

  it("every named image exists and is exactly the size the page says (anti-vacuity: counts the images checked)", async () => {
    let checked = 0;
    for (const img of NAMED) {
      expect(existsSync(onDisk(img.src)), `${img.src} missing`).toBe(true);
      const meta = await sharp(onDisk(img.src)).metadata();
      expect({ w: meta.width, h: meta.height }, img.src).toEqual({ w: img.width, h: img.height });
      checked++;
    }
    expect(checked).toBe(NAMED.length);
  });

  it("every clip's MP4 exists, and is the inspected file", () => {
    let checked = 0;
    for (const clip of KIT_CLIPS) {
      const file = onDisk(clipFiles(clip.id).video);
      expect(existsSync(file), `${clip.id} missing`).toBe(true);
      const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
      expect(digest, `${clip.id}.mp4 is not the file whose frames were inspected for QR codes and links; re-inspect it, then update the hash`).toBe(
        INSPECTED_CLIPS[clip.id],
      );
      checked++;
    }
    expect(checked).toBe(KIT_CLIPS.length);
    expect(Object.keys(INSPECTED_CLIPS).sort()).toEqual(KIT_CLIPS.map((c) => c.id).sort());
  });

  it("every share image is the 2400 x 1260 PNG a social card wants, and every logo a PNG with an alpha channel", async () => {
    for (const aud of AUDIENCES) {
      const meta = await sharp(onDisk(KIT_SHARE[aud].src)).metadata();
      expect(meta.format, aud).toBe("png");
      expect([meta.width, meta.height], aud).toEqual([2400, 1260]);
    }
    for (const [name, logo] of Object.entries(KIT_LOGOS)) {
      const meta = await sharp(onDisk(logo.src)).metadata();
      expect(meta.format, name).toBe("png");
      expect(meta.hasAlpha, `${name} logo must be transparent`).toBe(true);
    }
  });

  it("every share image's thumbnail is a WebP of the same shape and a small fraction of the PNG it stands for", async () => {
    let checked = 0;
    for (const aud of AUDIENCES) {
      const { src, thumb } = KIT_SHARE[aud];
      const meta = await sharp(onDisk(thumb.src)).metadata();
      expect(meta.format, aud).toBe("webp");
      expect(thumb.width / thumb.height, `${aud} thumb keeps the PNG's shape`).toBeCloseTo(2400 / 1260, 2);
      // the point of the thumbnail: the page does not fetch a half-megabyte PNG to draw a card
      expect(statSync(onDisk(thumb.src)).size * 10, `${aud} thumb vs PNG bytes`).toBeLessThan(statSync(onDisk(src)).size);
      checked++;
    }
    expect(checked).toBe(AUDIENCES.length);
  });

  it("the screens are WebP (the PNG duplicates are not shipped)", async () => {
    for (const s of KIT_SCREENS) {
      expect(s.file.endsWith(".webp"), s.file).toBe(true);
      expect((await sharp(onDisk(screenImage(s.id).src)).metadata()).format, s.file).toBe("webp");
    }
  });

  it("a phone screen is the portrait one: shown whole, never cropped to a landscape box", () => {
    for (const s of KIT_SCREENS) expect(s.phone, s.id).toBe(s.height > s.width);
  });

  it("every audience's pitch shows a screen that exists", () => {
    const ids = new Set(KIT_SCREENS.map((s) => s.id));
    for (const aud of AUDIENCES) expect(ids.has(PITCH_SCREEN[aud]), aud).toBe(true);
  });

  it("nothing in the folder goes unused, and nothing the page names is missing (both directions)", () => {
    const named = new Set([...NAMED.map((n) => n.src), ...KIT_CLIPS.map((c) => clipFiles(c.id).video)]);
    const present = new Set(filesUnder(onDisk(KIT_ASSET_DIR)));
    expect([...present].filter((f) => !named.has(f))).toEqual([]);
    expect([...named].filter((f) => !present.has(f))).toEqual([]);
    expect(present.size).toBeGreaterThan(15);
  });
});
