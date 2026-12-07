// Hall TV Task 4 (spec §5.2): a side with no team colour takes one of TWO FIXED SIDE TONES from the sport palette: no second
// colour authority beside `sport-theme.ts`. Every property below is swept over the palette table's own keys plus the default and an
// unknown key, counted. The 4.5:1 line is WCAG's text contrast (the same line the read model holds a team colour to,
// `court-view.ts` MIN_CONTRAST); "told apart" and "not the signal colour" are judgement calls, named as such.
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { SPORT_PALETTES, resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { sideTonesOf } from "../shared/side-tones";

const KEYS = [...Object.keys(SPORT_PALETTES), "generic", "no-such-sport"];

/** A hex colour's hue in degrees (HSL), 0 to 360. */
function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
/** The shorter way round the hue wheel, degrees. */
const hueGap = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe("sideTonesOf", () => {
  it("PREMISE: the sweep covers the palette table's own sports, the default and an unknown key", () => {
    expect(Object.keys(SPORT_PALETTES).length).toBeGreaterThan(5);
    expect(KEYS).toContain("football");
    expect(KEYS).toContain("no-such-sport");
  });

  it("side 0 is the palette's ink; side 1 takes the board's own hue, or a third of the wheel off it where that would be the signal's (no hex of the design's own)", () => {
    let checked = 0;
    let turned = 0;
    for (const key of KEYS) {
      const p = resolveSportPalette(key);
      const [a, b] = sideTonesOf(key);
      expect(a, `${key}: side 0`).toBe(p.ink);
      const own = hueGap(hueOf(b), hueOf(p.board)) <= 3;
      const nearSignal = hueGap(hueOf(p.board), hueOf(p.led)) < 45;
      if (!nearSignal) expect(own, `${key}: side 1's hue is the board's`).toBe(true);
      else {
        // The one exception, named: a board hue within 45 degrees of its LED turns 120 degrees either way.
        const third = [120, -120].some((t) => hueGap(hueOf(b), (hueOf(p.board) + t + 360) % 360) <= 3);
        expect(third, `${key}: side 1's hue is a third of the wheel from the board's`).toBe(true);
        turned++;
      }
      checked++;
    }
    expect(checked).toBe(KEYS.length);
    expect(turned, "the exception is real: some sport's board hue sits on its LED's (volleyball)").toBeGreaterThan(0);
  });

  it("both tones clear 4.5:1 against the sport's board, so the board's colour reads as text on a plate of either", () => {
    let checked = 0;
    for (const key of KEYS) {
      const board = resolveSportPalette(key).board;
      for (const [i, tone] of sideTonesOf(key).entries()) {
        expect(contrastRatio(tone, board), `${key} side ${i} on its board`).toBeGreaterThanOrEqual(4.5);
        checked++;
      }
    }
    expect(checked).toBe(KEYS.length * 2);
  });

  it("the two tones are told apart (judgement: a visible step in lightness or a clear step in hue), and neither is the signal colour", () => {
    let checked = 0;
    for (const key of KEYS) {
      const p = resolveSportPalette(key);
      const [a, b] = sideTonesOf(key);
      expect(a).not.toBe(b);
      const apart = contrastRatio(a, b) >= 1.3 || hueGap(hueOf(a), hueOf(b)) >= 30;
      expect(apart, `${key}: ${a} against ${b}`).toBe(true);
      // One signal colour: a side tone within 45 degrees of the sport's LED colour would read as live/serving.
      expect(hueGap(hueOf(b), hueOf(p.led)), `${key}: side 1 against the signal`).toBeGreaterThanOrEqual(45);
      checked++;
    }
    expect(checked).toBe(KEYS.length);
  });

  it("answers a fresh pair each call (a caller that mutates what it was handed changes nothing for the next)", () => {
    const first = sideTonesOf("football");
    first[0] = "mutated";
    expect(sideTonesOf("football")[0]).not.toBe("mutated");
  });
});
