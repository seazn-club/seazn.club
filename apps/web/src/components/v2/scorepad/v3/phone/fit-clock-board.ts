// What the clock board looks like at each screen height. The digits and the keys come in fixed sizes, and the tall key of each column takes what is
// left, so it is the part that gives way. clock-board.tsx draws the heights in here, and `roomForGoal` counts them: one list for both.
import { BAR } from "./fit-board";

export interface ClockBoardFit {
  digits: 132 | 88 | 58;
  /** The wide key stands beside the digits, not under them. */
  buttonBeside: boolean;
  nameLines: 1 | 2;
  /** The height of the wide key, and of each key in the bottom row. */
  bottom: 52 | 48;
  /** Between the clock, the columns, the last-tap line and the bottom row. */
  gap: 8 | 6;
  /** The height of two big keys side by side, on a board that has those in place of the columns. */
  kick: 92 | 60;
}

/** `height` is the pad's, from the top of the bar to the bottom of the keys (`useUsableHeight`). A name gives up its second line only under 550 px,
 *  where the tall key would pay for it. */
export function fitClockBoard(height: number): ClockBoardFit {
  const kick = height > 520 ? 92 : 60;
  if (height <= 600) return { digits: 58, buttonBeside: true, nameLines: height >= 550 ? 2 : 1, bottom: 48, gap: 6, kick };
  return { digits: height >= 740 ? 132 : 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8, kick };
}

/** Height in px of the board's fixed parts. */
export const CLOCK_TOP = 2;
/** Under the digits: two lines, for the longest words beside the *Paused* tag on a narrow phone. The keys below stay where they are when it comes. */
export const CLOCK_WORDS = 28;
/** What phone-pad.tsx draws under the board: the last-tap line as high as the Undo beside it, and the space under the bottom row. */
const LAST = 48;
const KEYS_BOTTOM = 8;
/**
 * How many characters of a notice the last-tap line holds without growing, so no key moves for it: three lines of 13/15 px between the edge and the
 * cross on a screen of 320 px, where the shortest text we have that needs a fourth is 65 long. A longer one lies over the time.
 */
export const NOTICE_ON_LINE = 60;
/** The tall key is never smaller. */
export const GOAL_MIN = 56;

export interface ColumnParts {
  /** The coloured edge. */
  edge: number;
  top: number;
  name: number;
  marks: number;
  small: number;
  note: number;
  bottom: number;
  /** Between two parts, the tall key among them. */
  gap: number;
}

/** A column from top to bottom, without its tall key. The name keeps the room of all its lines, so the keys of the two teams are side by side. */
export function columnParts({ nameLines, gap }: Pick<ClockBoardFit, "nameLines" | "gap">): ColumnParts {
  const sizes = gap === 6 ? { bottom: 6, gap: 5 } : { bottom: 8, gap: 6 };
  return { edge: 4, top: 6, name: nameLines === 1 ? 21 : gap === 6 ? 2 * 17 : 2 * 22, marks: 18, small: 48, note: 16, ...sizes };
}

/**
 * The letters of a name so many characters long, in a place this high (`ColumnParts.name`), and the height of a line of them. A long name is in smaller
 * ones: two of 43 characters can be told apart on the narrowest phone. Two lines of 17 px hold large ones on the first line only.
 */
export function nameLetters(length: number, place: number): { size: 20 | 16; line: number } {
  const [most, large, small] = place <= 21 ? [18, 21, 21] : place < 44 ? [14, 22, 17] : [28, 22, 22];
  return length <= most ? { size: 20, line: large } : { size: 16, line: small };
}

/** The least a column can be, with its tall key at `GOAL_MIN`: a screen too short for that scrolls. `has`: the rows it draws. */
export function columnMin(parts: ColumnParts, has: { small: boolean; note: boolean }): number {
  const { edge, top, name, marks, small, note, bottom, gap } = parts;
  return edge + top + name + gap + marks + gap + GOAL_MIN + (has.small ? gap + small : 0) + (has.note ? gap + note : 0) + bottom;
}

/** What is left for the tall key, in px, with every other part there: the note too, though it seldom is. */
export function roomForGoal(height: number): number {
  const { digits, buttonBeside, bottom, gap, nameLines } = fitClockBoard(height);
  const face = digits + CLOCK_WORDS;
  const clock = CLOCK_TOP + (buttonBeside ? Math.max(face, bottom) : face + gap + bottom);
  const column = columnMin(columnParts({ nameLines, gap }), { small: true, note: true }) - GOAL_MIN;
  return height - BAR - clock - gap - column - gap - LAST - gap - bottom - KEYS_BOTTOM;
}

/** Width in em, never less than what the display face makes of it: a digit (they are all as wide as the widest, `tabular-nums`), a colon, and the
 *  average letter of a word. */
const widthOf = (character: string): number => (character >= "0" && character <= "9" ? 0.5 : character === ":" ? 0.28 : 0.46);

/**
 * The CSS size of the text in the digits' place: `digits` up to 5 characters, 0.76 of it above, and never more than the place is wide. So any text
 * stays on one line there; the line's own height stays `digits`. The place has to be a size container (`[container-type:inline-size]`).
 */
export function faceFontSize(text: string, digits: ClockBoardFit["digits"]): string {
  const characters = [...text];
  const size = characters.length > 5 ? digits * 0.76 : digits;
  const em = characters.reduce((sum, character) => sum + widthOf(character), 0);
  return `min(${Number(size.toFixed(2))}px, ${(100 / Math.max(1, em)).toFixed(2)}cqw)`;
}
