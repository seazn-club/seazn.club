// The pilot landing pages' data (lib/pilot.ts): which sports resolve, and that every file a live sport names exists at the size it declares
// (the width/height attributes that stop the page jumping while a picture loads).
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { livePilotSlugs, pilotBySlug, pilotMediaSrc } from "@/lib/pilot";

const PUBLIC = path.resolve(__dirname, "../../../public");

describe("pilot sports", () => {
  it("each live sport resolves by its slug", () => {
    expect(livePilotSlugs()).toEqual(["badminton", "cricket", "football", "ice-hockey", "tennis", "table-tennis", "volleyball", "field-hockey", "online-chess"]);
    expect(livePilotSlugs().map((slug) => pilotBySlug(slug)?.key)).toEqual(["badminton", "cricket", "football", "icehockey", "tennis", "tabletennis", "volleyball", "hockey", "onlinechess"]);
  });

  it("an unknown slug does not resolve", () => {
    expect(pilotBySlug("darts")).toBeUndefined();
  });

  it("every live sport's hero and clip files exist and each poster is the declared size", async () => {
    let checked = 0;
    for (const slug of livePilotSlugs()) {
      const sport = pilotBySlug(slug)!;
      for (const media of [sport.hero, ...sport.clips.map((c) => c.media)]) {
        const { video, poster } = pilotMediaSrc(sport.key, media);
        const meta = await sharp(path.join(PUBLIC, poster)).metadata();
        expect([meta.width, meta.height], poster).toEqual([media.width, media.height]);
        if (media.kind === "clip") expect(existsSync(path.join(PUBLIC, video!)), video).toBe(true);
        checked++;
      }
    }
    // The hero and seven clips per sport, and the hero and eight for online chess.
    expect(checked).toBe(8 * 8 + 9);
  });
});
