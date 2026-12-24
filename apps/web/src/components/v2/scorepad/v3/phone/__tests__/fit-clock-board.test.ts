// What the clock board gives up as the screen gets shorter, and what it leaves for the tall key. The heights and sizes expected here are the
// design's (football-design.md, "Heights"), typed out and not read from the code.
import { describe, expect, it } from "vitest";
import { faceFontSize, fitClockBoard, roomForGoal, type ClockBoardFit } from "../fit-clock-board";

describe("fitClockBoard", () => {
  const fits: readonly (readonly [height: number, fit: Partial<ClockBoardFit>])[] = [
    [844, { digits: 132, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8, kick: 92 }],
    [740, { digits: 132, buttonBeside: false }],
    [739, { digits: 88, buttonBeside: false }],
    [664, { digits: 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8, kick: 92 }],
    [601, { digits: 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8 }],
    [600, { digits: 58, buttonBeside: true, nameLines: 1, bottom: 48, gap: 6 }],
    [568, { digits: 58, buttonBeside: true, nameLines: 1, bottom: 48, gap: 6, kick: 92 }],
    [521, { kick: 92 }],
    [520, { kick: 60 }],
    [460, { digits: 58, buttonBeside: true, nameLines: 1, bottom: 48, gap: 6, kick: 60 }],
  ];
  it.each(fits)("at %i px", (height, fit) => expect(fitClockBoard(height)).toMatchObject(fit));
});

describe("roomForGoal", () => {
  // 460: the shortest phone in a browser. 568: a small one on its own. 664 and 844: a common one, in a browser and on its own. 601: the least there is
  // above the smallest sizes.
  it.each([460, 568, 600, 601, 664, 739, 740, 844])("leaves the tall key its 56 px at %i px", (height) => expect(roomForGoal(height)).toBeGreaterThanOrEqual(56));

  it("is what is left: a taller screen of the same sizes gives all it has more to that key, and one too short for it says so", () => {
    expect(roomForGoal(844) - roomForGoal(800)).toBe(44);
    expect(roomForGoal(400)).toBeLessThan(56);
  });
});

describe("faceFontSize", () => {
  /** The size a browser makes of it in a place this wide. */
  const drawn = (text: string, digits: ClockBoardFit["digits"], place: number): number => {
    const [, px, cqw] = faceFontSize(text, digits).match(/^min\(([\d.]+)px, ([\d.]+)cqw\)$/)!.map(Number) as [number, number, number];
    return Math.min(px, (cqw * place) / 100);
  };
  const ROOMY = 10_000;

  it("a reading of five characters has the whole size, a longer one three quarters of it", () => {
    expect(drawn("23:41", 132, ROOMY)).toBe(132);
    expect(drawn("0:00", 88, ROOMY)).toBe(88);
    expect(drawn("45+2:10", 132, ROOMY)).toBeCloseTo(0.76 * 132, 1);
  });

  it("and never more than its place holds", () => {
    expect(drawn("120+10:00", 132, 336)).toBeLessThan(82);
    expect(drawn("Three-quarter-time", 132, 336)).toBeLessThan(41);
    expect(drawn("Three-quarter-time", 132, 336), "still a size to read").toBeGreaterThan(30);
  });

  // The widths are the display face's own, in em (assets/fonts/BarlowCondensed-Bold.ttf, its hmtx table). The digits are its figures of one width
  // (`tabular-nums`, its tnum feature), which are wider than any of its usual ones. The places are the clock's at 320 and 360 px, over its key and beside it.
  const EM: Record<string, number> = { ":": 0.275, "+": 0.438 };
  const DIGIT = 0.498;
  const LONGEST_WORD = { text: "Three-quarter-time", em: 7.11 };
  it("the longest reading and a long word are on one line, on a phone 320 wide with the key beside them too", () => {
    let checked = 0;
    for (const place of [336, 304, 180]) {
      for (const digits of [132, 88, 58] as const) {
        for (const text of ["23:41", "100:00", "45+2:10", "90+10:00", "120+10:00"]) {
          const em = [...text].reduce((sum, ch) => sum + (EM[ch] ?? DIGIT), 0);
          expect(em * drawn(text, digits, place), `${text} at ${digits} in ${place}`).toBeLessThanOrEqual(place);
          checked++;
        }
        expect(LONGEST_WORD.em * drawn(LONGEST_WORD.text, digits, place), `a word at ${digits} in ${place}`).toBeLessThanOrEqual(place);
        checked++;
      }
    }
    expect(checked).toBe(54);
  });

  it("no text at all is no division by nothing", () => expect(drawn("", 132, 336)).toBe(132));
});
