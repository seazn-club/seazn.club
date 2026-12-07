// The two FIXED side tones a side with no team colour takes (spec §5.2): individuals and pairs have no colour, and a team whose
// own colour does not clear the board's contrast falls back here (`court-view.ts` `passesContrast`). Both come from the sport's
// palette in `sport-theme.ts`, the one colour authority (anti-goal: a second one). Tone 0 is the palette's ink; tone 1 is the
// board's own hue lifted to a light pastel, so the two are told apart by hue and sit on any sport's floor. Neither is near the
// sport's LED colour, which belongs to live and serving alone: a board whose hue sits within SIGNAL_CLEARANCE degrees of its LED
// (volleyball's blue on blue) turns the pastel a third of the wheel away instead. `__tests__/side-tones.test.ts` sweeps the
// palette table for all of it.
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";

/** The pastel's saturation and lightness (HSL): light enough to clear 4.5:1 on every palette's board, saturated enough to show a hue. */
const TONE_SATURATION = 0.72;
const TONE_LIGHTNESS = 0.72;
/** The least gap, in degrees of hue, between side 1's tone and the sport's LED colour: any nearer and a side would read as live. */
export const SIGNAL_CLEARANCE = 45;
/** The turns tried, in order, from the board's own hue: none, then a third of the wheel either way. */
export const HUE_TURNS = [0, 120, -120] as const;

/** A `#rrggbb` colour's hue, degrees 0 to 360 (HSL). */
function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const hueGap = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number): string => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** The sport's two side tones, home then away, as `#rrggbb`. An unknown sport has the product's default palette, so a tone too. */
export function sideTonesOf(sportKey: string): [string, string] {
  const palette = resolveSportPalette(sportKey);
  const board = hueOf(palette.board);
  const signal = hueOf(palette.led);
  // The board's own hue, unless it is the signal's: then the first turn that clears it. The last turn is the fallback, never a throw.
  const turn = HUE_TURNS.find((t) => hueGap((board + t + 360) % 360, signal) >= SIGNAL_CLEARANCE) ?? HUE_TURNS[HUE_TURNS.length - 1]!;
  return [palette.ink, hslHex((board + turn + 360) % 360, TONE_SATURATION, TONE_LIGHTNESS)];
}
