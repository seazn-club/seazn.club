// What the clock board gives up as the screen gets shorter, and what it leaves for the tall key. The heights and sizes expected here are the
// design's (football-design.md, "Heights"), typed out and not read from the code. A name has two lines from 550 px up (the review of the board).
import { describe, expect, it } from "vitest";
import { columnParts, faceFontSize, fitClockBoard, fitKicksBoard, kicksRowMin, nameLetters, roomForGoal, roomForRow, type ClockBoardFit } from "../fit-clock-board";

describe("fitClockBoard", () => {
  const fits: readonly (readonly [height: number, fit: Partial<ClockBoardFit>])[] = [
    [844, { digits: 132, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8 }],
    [740, { digits: 132, buttonBeside: false }],
    [739, { digits: 88, buttonBeside: false }],
    [664, { digits: 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8 }],
    [601, { digits: 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8 }],
    [600, { digits: 58, buttonBeside: true, nameLines: 2, bottom: 48, gap: 6 }],
    [568, { digits: 58, buttonBeside: true, nameLines: 2, bottom: 48, gap: 6 }],
    [550, { digits: 58, buttonBeside: true, nameLines: 2, bottom: 48, gap: 6 }],
    [549, { digits: 58, buttonBeside: true, nameLines: 1, bottom: 48, gap: 6 }],
    [440, { digits: 58, buttonBeside: true, nameLines: 1, bottom: 48, gap: 6 }],
  ];
  it.each(fits)("at %i px", (height, fit) => expect(fitClockBoard(height)).toMatchObject(fit));
});

describe("roomForGoal", () => {
  // 460: the shortest phone in a browser. 549 and 550: a name's second line comes. 568: a small one on its own. 664 and 844: a common one, in a browser and on its own. 601: the least there is
  // above the smallest sizes.
  it.each([460, 549, 550, 568, 600, 601, 664, 739, 740, 844])("leaves the tall key its 56 px at %i px", (height) => expect(roomForGoal(height)).toBeGreaterThanOrEqual(56));

  it("is what is left: a taller screen of the same sizes gives all it has more to that key, and one too short for it says so", () => {
    expect(roomForGoal(844) - roomForGoal(800)).toBe(44);
    // The pad opens from 440 px (use-phone-pad.ts). Below 453 the board scrolls a little, and only with a note on it.
    expect([roomForGoal(440), roomForGoal(453)]).toEqual([43, 56]);
  });

  // Its size is 41% of the screen's width, 176 px at most (football-design.md, "Heights"). A note takes 21 px: its line and the gap over it.
  it.each([320, 360, 375, 390])("the second line of a name takes nothing from a tall key of full size at 550 px, on a phone %i px wide without a note", (width) =>
    expect(roomForGoal(550) + 21).toBeGreaterThanOrEqual(0.41 * width));
  it("nor with one on the narrowest", () => expect(roomForGoal(550)).toBeGreaterThanOrEqual(0.41 * 320));
});

describe("with a second line for who is off", () => {
  it.each([459, 460, 549, 550, 568, 600, 601, 664, 739, 740, 844])("the tall key has its 56 px at %i px too", (height) => expect(roomForGoal(height, true)).toBeGreaterThanOrEqual(56));

  it("on the shortest screens two smaller lines and lower small keys pay for it, which are still 44 px high; anywhere else the tall key gives up one line", () => {
    const of = (height: number, running?: boolean) => columnParts(fitClockBoard(height), running);
    let checked = 0;
    for (let height = 440; height <= 932; height++) {
      const { marks, small } = of(height, true);
      expect([marks / 2, small], `${height}`).toEqual(height < 550 ? [14, 44] : [18, 48]);
      expect(roomForGoal(height, true), `${height}`).toBe(roomForGoal(height) - (height < 550 ? 6 : 18));
      expect(of(height, false)).toEqual(of(height));
      checked++;
    }
    expect(checked).toBe(493);
  });
});

describe("the board of a shoot-out", () => {
  // The mockup's sizes: 740 and more, 601 to 739, 521 to 600, and less (pad.html, `--big`, `--sc`, `--mkb`).
  it.each([
    [844, 132, 112, 30], [740, 132, 112, 30], [739, 104, 84, 24], [664, 104, 84, 24], [601, 104, 84, 24], [600, 92, 64, 22], [568, 92, 64, 22], [521, 92, 64, 22], [520, 60, 40, 16], [440, 60, 40, 16],
  ])("at %i px its keys are %i px high, a score %i px and a mark %i", (height, keys, score, mark) => expect(fitKicksBoard(height)).toMatchObject({ keys, score, mark }));

  it("two rows have their name, on two lines where a long one has them, and their marks, at every height the pad opens at", () => {
    let checked = 0;
    for (let height = 440; height <= 932; height++) {
      expect(roomForRow(height), `${height}`).toBeGreaterThanOrEqual(kicksRowMin(fitKicksBoard(height)));
      checked++;
    }
    expect(checked).toBe(493);
  });
});

describe("the letters of a name", () => {
  // 139 px is the name's width at 320. Fourteen capitals of 20 px are on one line there; the design's 43 characters are on two of 16 px (a name's own
  // widths, assets/fonts/BarlowCondensed-SemiBold.ttf).
  it.each([
    [549, 21, 18, 19, { size: 20, line: 21 }, { size: 16, line: 21 }],
    [550, 34, 14, 15, { size: 20, line: 22 }, { size: 16, line: 17 }],
    [600, 34, 14, 15, { size: 20, line: 22 }, { size: 16, line: 17 }],
    [601, 44, 28, 29, { size: 20, line: 22 }, { size: 16, line: 22 }],
  ] as const)("at %i px it has %i px: large up to %i characters, smaller from %i", (height, room, most, more, large, small) => {
    const { name } = columnParts(fitClockBoard(height));
    expect([name, nameLetters(most, name), nameLetters(more, name)]).toEqual([room, large, small]);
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
