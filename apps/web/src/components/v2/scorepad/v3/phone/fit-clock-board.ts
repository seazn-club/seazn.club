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
}

/** `height` is the pad's, from the top of the bar to the bottom of the keys (`useUsableHeight`). A name gives up its second line only under 550 px,
 *  where the tall key would pay for it. */
export function fitClockBoard(height: number): ClockBoardFit {
  if (height <= 600) return { digits: 58, buttonBeside: true, nameLines: height >= 550 ? 2 : 1, bottom: 48, gap: 6 };
  return { digits: height >= 740 ? 132 : 88, buttonBeside: false, nameLines: 2, bottom: 52, gap: 8 };
}

/** Height in px of the board's fixed parts. */
export const CLOCK_TOP = 2;
/** Under the digits: two lines, for the longest words beside the *Paused* tag on a narrow phone. The keys below stay where they are when it comes. */
export const CLOCK_WORDS = 28;
/** What phone-pad.tsx draws under the board: the last-tap line as high as the Undo beside it, and the space under the bottom row. */
const LAST = 48;
const KEYS_BOTTOM = 8;
/** The tall key is never smaller. */
export const GOAL_MIN = 56;

export interface ColumnParts {
  /** The coloured edge. */
  edge: number;
  top: number;
  name: number;
  /** One line, or the two of who is off. */
  marks: number;
  small: number;
  note: number;
  bottom: number;
  /** Between two parts, the tall key among them. */
  gap: number;
}

/** A column from top to bottom, without its tall key. The name keeps the room of all its lines, so the keys of the two teams are side by side.
 *  `running`: with the two lines of who is off. On the shortest screens they are smaller and so are the small keys, or the tall key would pay. */
export function columnParts({ nameLines, gap }: Pick<ClockBoardFit, "nameLines" | "gap">, running = false): ColumnParts {
  const sizes = gap === 6 ? { bottom: 6, gap: 5 } : { bottom: 8, gap: 6 };
  const rows = !running ? { marks: 18, small: 48 } : nameLines === 1 ? { marks: 2 * 14, small: 44 } : { marks: 2 * 18, small: 48 };
  return { edge: 4, top: 6, name: nameLines === 1 ? 21 : gap === 6 ? 2 * 17 : 2 * 22, ...rows, note: 16, ...sizes };
}

/**
 * The letters of a name so many characters long, in a place this high (`ColumnParts.name`), and the height of a line of them. A long name is in smaller
 * ones: two of 43 characters can be told apart on the narrowest phone. Two lines of 17 px hold large ones on the first line only.
 */
export function nameLetters(length: number, place: number): { size: 20 | 16; line: number } {
  const [most, large, small] = place <= 21 ? [18, 21, 21] : place < 44 ? [14, 22, 17] : [28, 22, 22];
  return length <= most ? { size: 20, line: large } : { size: 16, line: small };
}

/** From the top of a column down to its tall key: its name and its marks, where no key is. */
export function columnHead({ edge, top, name, marks, gap }: ColumnParts): number {
  return edge + top + name + gap + marks + gap;
}

/** The least a column can be, with its tall key at `GOAL_MIN`: a screen too short for that scrolls. `has`: the rows it draws. */
export function columnMin(parts: ColumnParts, has: { small: boolean; note: boolean }): number {
  const { small, note, bottom, gap } = parts;
  return columnHead(parts) + GOAL_MIN + (has.small ? gap + small : 0) + (has.note ? gap + note : 0) + bottom;
}

/** What is left for the tall key, in px, with every other part there: the note too, though it seldom is. `running`: on a board with who is off. */
export function roomForGoal(height: number, running = false): number {
  const { digits, buttonBeside, bottom, gap, nameLines } = fitClockBoard(height);
  const face = digits + CLOCK_WORDS;
  const clock = CLOCK_TOP + (buttonBeside ? Math.max(face, bottom) : face + gap + bottom);
  const column = columnMin(columnParts({ nameLines, gap }, running), { small: true, note: true }) - GOAL_MIN;
  return height - BAR - clock - gap - column - gap - LAST - gap - bottom - KEYS_BOTTOM;
}

/** What the board of a shoot-out looks like at a height: two rows over two big keys, on the same frame as the clock's. The keys have a fixed place and the
 *  rows take what is left. */
export interface KicksBoardFit {
  /** The height of the two big keys, and the size of their words: what happened, or a team's name. */
  keys: 132 | 104 | 92 | 60;
  words: 27 | 23;
  team: 22 | 20 | 17;
  /** The size of a row's score, when the row is high enough for it. */
  score: 112 | 84 | 64 | 40;
  mark: 30 | 24 | 22 | 16;
  /** The name's letters and the height of a line of them. */
  name: { size: 22 | 18; line: 24 | 20 };
  /** Lines for whose turn it is, and for a long name in a row. */
  lines: 2 | 1;
  /** Whose turn it is: its letters, and a line of them. */
  ask: { size: 23 | 20; line: 26 | 22 };
  /** Over the first line of a row and under its last. */
  pad: 8 | 4 | 0;
  /** Between the name and the marks. */
  apart: 9 | 6 | 2;
}

export function fitKicksBoard(height: number): KicksBoardFit {
  const large = { words: 27, name: { size: 22, line: 24 }, ask: { size: 23, line: 26 } } as const;
  if (height >= 740) return { ...large, keys: 132, team: 22, score: 112, mark: 30, lines: 2, pad: 8, apart: 9 };
  if (height > 600) return { ...large, keys: 104, team: 22, score: 84, mark: 24, lines: 2, pad: 4, apart: 6 };
  if (height > 520) return { ...large, keys: 92, team: 20, score: 64, mark: 22, lines: height >= 560 ? 2 : 1, pad: 4, apart: 6 };
  return { keys: 60, words: 23, team: 17, score: 40, mark: 16, name: { size: 18, line: 20 }, lines: 1, ask: { size: 20, line: 22 }, pad: 0, apart: 2 };
}

/** The line over the rows. */
export const KICKS_TITLE = 18;
/** What says how long the keys are off, under them. Its place is there when it is not. */
export const KICKS_REST = 4;
/** The letters of a name too long for one line of its own size. */
export const KICKS_LONG_NAME = { size: 16, line: 17 } as const;

/** The least a row can be, with a long name in it. A screen too short for two of these scrolls. */
export function kicksRowMin({ name, lines, mark, pad, apart }: Pick<KicksBoardFit, "name" | "lines" | "mark" | "pad" | "apart">): number {
  return 2 * pad + (lines === 2 ? 2 * KICKS_LONG_NAME.line : name.line) + apart + mark;
}

/** What a row has at this height, in px, with everything else there: the taker's key, and whose turn it is on all its lines. */
export function roomForRow(height: number): number {
  const { bottom, gap } = fitClockBoard(height);
  const { keys, lines, ask } = fitKicksBoard(height);
  const under = lines * ask.line + gap + bottom + gap + keys + gap + KICKS_REST;
  const frame = BAR + CLOCK_TOP + KICKS_TITLE + gap + gap + LAST + gap + bottom + KEYS_BOTTOM;
  return (height - frame - under - 2 * gap) / 2;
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
