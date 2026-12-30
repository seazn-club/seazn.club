"use client";

// The board of a sport without a clock: where the match is, and under it a column for each side with one square in it, the side's score and its key, and
// under that the side's small keys when it has any. It draws plain data and knows no rule and no sport's words. The frame, the names and the space between
// the parts are the clock board's (fit-clock-board.ts). A square is as high as it is wide, and gives way on a screen too short for that.
import type { ReactNode } from "react";
import { CLOCK_BOARD_EDGE, EDGE, faded, FIGURES, KEY, Said, TAIL } from "./clock-board";
import { columnHead, columnParts, nameLetters, type ClockBoardFit, type ColumnParts } from "./fit-clock-board";
import type { PhoneBoardKey, PhonePlace, PhoneSquare, PhoneSquaresBoard } from "./types";

export interface Press {
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** This key cannot be pressed now, whatever is over the board. */
  off: (key: PhoneBoardKey) => boolean;
  onPress: (key: PhoneBoardKey) => void;
}

/** A square is never lower than this. Its three lines fit in it. */
const SQUARE_MIN = 88;
/** Two lines of text and what is around them. */
const PLACE = { 8: { line: 33, small: 19, pad: 8 }, 6: { line: 29, small: 18, pad: 5 } } as const;
const PLACE_EDGE = 2;
/** The width of an average letter of the title's type, in em. */
const LETTER = 0.48;
/** From its upper edge to the line under it. */
const placeHeight = (gap: ClockBoardFit["gap"]): number => PLACE[gap].line + PLACE[gap].small + 2 * PLACE[gap].pad + PLACE_EDGE;

/** Where the match is. Once it is over: how it ended (`result`), in the same place. */
export function Place({ place: { title, line }, gap, result }: { place: PhonePlace; gap: ClockBoardFit["gap"]; result: ReactNode }): ReactNode {
  if (result) {
    return (
      <div className="flex shrink-0 flex-col gap-1">
        {title !== "" && <p data-role="phone-place-title" className="text-sm leading-[18px] text-phone-ink-2">{title}</p>}
        {result}
      </div>
    );
  }
  const { line: high, small, pad } = PLACE[gap];
  return (
    <div
      data-role="phone-place"
      className="shrink-0 rounded-xl border-phone-led bg-phone-surface px-2.5 text-center [container-type:inline-size]"
      style={{ height: placeHeight(gap), borderBottomWidth: PLACE_EDGE, paddingBlock: pad }}
    >
      <p data-role="phone-place-title" className="whitespace-nowrap font-phone font-bold text-phone-led" style={{ ...FIGURES, fontSize: `min(${high - 3}px, ${(100 / Math.max(1, title.length * LETTER)).toFixed(2)}cqw)`, lineHeight: `${high}px` }}>
        {title}
      </p>
      <p data-role="phone-place-line" className="truncate text-sm text-phone-ink-2" style={{ lineHeight: `${small}px` }}>{line}</p>
    </div>
  );
}

/** What each column has, under its name and under its square: the same on both sides, or the squares would not be side by side. */
interface Has {
  marks: boolean;
  small: boolean;
}
const headOf = (parts: ColumnParts, { marks }: Has): number => columnHead(parts) - (marks ? 0 : parts.marks + parts.gap);

function Square({ square: { side, name, mark = null, score, won, main, small = [] }, parts, has, nameLines, covered, off, onPress }: Press & { square: PhoneSquare; parts: ColumnParts; has: Has; nameLines: ClockBoardFit["nameLines"] }): ReactNode {
  const letters = nameLetters(name.length, parts.name);
  // The lines have fixed shares of the square, so they are the same size on both.
  const face = (
    <span data-role="phone-square-face" className="flex min-h-0 w-full flex-col items-center justify-center self-stretch [container-type:size]">
      <span className="text-[length:min(57cqh,62cqw)] leading-[0.92]" style={FIGURES}>{score}</span>
      {won !== undefined && <>{" "}<span className="text-[length:max(14px,12.5cqh)] font-semibold leading-[1.1]" style={FIGURES}>{won}</span></>}
      {main !== null && <>{" "}<span className="max-w-full truncate text-[length:max(14px,12.5cqh)] font-semibold leading-[1.2]">{main.label}</span></>}
    </span>
  );
  const shape = "aspect-square w-full shrink rounded-xl font-phone font-bold";
  return (
    <div
      role="group"
      aria-label={name}
      data-role="phone-column"
      data-side={side}
      className={`flex min-w-0 flex-1 basis-0 flex-col rounded-[14px] bg-phone-surface px-2 [@media(max-width:359px)]:px-[5px] ${EDGE[side]}`}
      style={{ borderTopWidth: parts.edge, paddingTop: parts.top, paddingBottom: parts.bottom, gap: parts.gap }}
    >
      <p data-role="phone-column-name" className={`${TAIL} shrink-0 break-words font-phone font-semibold ${nameLines === 1 ? "line-clamp-1" : "line-clamp-2"}`} style={{ height: parts.name, fontSize: letters.size, lineHeight: `${letters.line}px` }}>
        {name}
      </p>
      {has.marks && (
        <p data-role="phone-square-mark" className="flex min-w-0 shrink-0 items-center gap-1.5 font-phone text-base font-semibold leading-none text-phone-led" style={{ height: parts.marks }}>
          {mark !== null && (
            <>
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-phone-led" />
              <span className="min-w-0 truncate leading-[18px]">{mark}</span>
            </>
          )}
        </p>
      )}
      {main === null ? (
        <div className={`flex border-[1.5px] border-phone-rule text-phone-led ${shape}`} style={{ minHeight: SQUARE_MIN }}>{face}</div>
      ) : (
        <button type="button" data-key={main.id} disabled={covered || off(main)} onClick={() => onPress(main)} style={{ minHeight: SQUARE_MIN }} className={`${KEY} ${shape} bg-phone-led text-phone-ground active:enabled:opacity-80 ${faded(off(main))}`}>
          <Said text={face} says={main.says} className="flex min-h-0 w-full self-stretch" />
        </button>
      )}
      {small.length > 0 && (
        <div data-role="phone-small" className="grid shrink-0 gap-[5px] [@media(max-width:359px)]:gap-[3px]" style={{ height: parts.small, gridTemplateColumns: `repeat(${small.length}, minmax(0, 1fr))` }}>
          {small.map((key) => (
            <button key={key.id} type="button" data-key={key.id} disabled={covered || off(key)} onClick={() => onPress(key)} className={`${KEY} rounded-xl border-[1.5px] border-phone-line text-[19px] font-semibold leading-none active:enabled:bg-phone-press ${faded(off(key))}`}>
              <Said text={key.label} says={key.says} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SquaresBoard({
  board,
  fit,
  result,
  notice,
  ...press
}: Press & {
  board: PhoneSquaresBoard;
  fit: ClockBoardFit;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** What lies over the names and what is above them (`PhoneNotice`), where no key is. */
  notice?: ReactNode;
}): ReactNode {
  const { columns } = board;
  const parts = columnParts(fit);
  const has: Has = { marks: columns.some(({ mark }) => mark !== undefined), small: columns.some(({ small = [] }) => small.length > 0) };
  const head = headOf(parts, has);
  return (
    <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${CLOCK_BOARD_EDGE}`} style={{ gap: fit.gap }}>
      <Place place={board} gap={fit.gap} result={result} />
      <div className="flex min-h-0 shrink" style={{ gap: fit.gap, minHeight: head + SQUARE_MIN + (has.small ? parts.gap + parts.small : 0) + parts.bottom }}>
        {columns.map((square) => (
          <Square key={square.side} square={square} parts={parts} has={has} nameLines={fit.nameLines} {...press} />
        ))}
      </div>
      {notice && <div className="absolute inset-x-0 top-0" style={{ height: placeHeight(fit.gap) + fit.gap + head - 2 }}>{notice}</div>}
    </div>
  );
}
