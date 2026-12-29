"use client";

// The board of a sport that is scored a whole board at a time: where the match is, and under it a column for each side with one square in it, the side's
// score and its key. It draws plain data and knows no rule and no sport's words. The frame, the names and the space between the parts are the clock
// board's (fit-clock-board.ts). A square is as high as it is wide, and gives way on a screen too short for that.
import type { ReactNode } from "react";
import { CLOCK_BOARD_EDGE, EDGE, faded, FIGURES, KEY, Said, TAIL } from "./clock-board";
import { columnHead, columnParts, nameLetters, type ClockBoardFit, type ColumnParts } from "./fit-clock-board";
import type { PhoneBoardKey, PhoneSquare, PhoneSquaresBoard } from "./types";

interface Press {
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** This key cannot be pressed now, whatever is over the board. */
  off: (key: PhoneBoardKey) => boolean;
  onPress: (key: PhoneBoardKey) => void;
}

/** A square is never lower than this. Its three lines fit in it. */
const SQUARE_MIN = 88;
/** Where the match is, from its upper edge to the line under it: two lines of text and what is around them. */
const PLACE = { 8: { line: 33, small: 19, pad: 8 }, 6: { line: 29, small: 18, pad: 5 } } as const;
const PLACE_EDGE = 2;
/** The width of an average letter of the title's type, in em. */
const LETTER = 0.48;

function Square({ square: { side, name, mark, score, won, main }, parts, nameLines, covered, off, onPress }: Press & { square: PhoneSquare; parts: ColumnParts; nameLines: ClockBoardFit["nameLines"] }): ReactNode {
  const letters = nameLetters(name.length, parts.name);
  // The three lines have fixed shares of the square, so they are the same size on both.
  const face = (
    <span data-role="phone-square-face" className="flex min-h-0 w-full flex-col items-center justify-center self-stretch [container-type:size]">
      <span className="text-[length:min(57cqh,62cqw)] leading-[0.92]" style={FIGURES}>{score}</span>{" "}
      <span className="text-[length:max(14px,12.5cqh)] font-semibold leading-[1.1]" style={FIGURES}>{won}</span>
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
      <p data-role="phone-square-mark" className="flex min-w-0 shrink-0 items-center gap-1.5 font-phone text-base font-semibold leading-none text-phone-led" style={{ height: parts.marks }}>
        {mark !== null && (
          <>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-phone-led" />
            <span className="min-w-0 truncate leading-[18px]">{mark}</span>
          </>
        )}
      </p>
      {main === null ? (
        <div className={`flex border-[1.5px] border-phone-rule text-phone-led ${shape}`} style={{ minHeight: SQUARE_MIN }}>{face}</div>
      ) : (
        <button type="button" data-key={main.id} disabled={covered || off(main)} onClick={() => onPress(main)} style={{ minHeight: SQUARE_MIN }} className={`${KEY} ${shape} bg-phone-led text-phone-ground active:enabled:opacity-80 ${faded(off(main))}`}>
          <Said text={face} says={main.says} className="flex min-h-0 w-full self-stretch" />
        </button>
      )}
    </div>
  );
}

export function SquaresBoard({
  board: { title, line, columns },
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
  const parts = columnParts(fit);
  const place = PLACE[fit.gap];
  const placeHeight = place.line + place.small + 2 * place.pad + PLACE_EDGE;
  return (
    <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${CLOCK_BOARD_EDGE}`} style={{ gap: fit.gap }}>
      {result ? (
        <div className="flex shrink-0 flex-col gap-1">
          {title !== "" && <p data-role="phone-squares-title" className="text-sm leading-[18px] text-phone-ink-2">{title}</p>}
          {result}
        </div>
      ) : (
        <div
          data-role="phone-squares-place"
          className="shrink-0 rounded-xl border-phone-led bg-phone-surface px-2.5 text-center [container-type:inline-size]"
          style={{ height: placeHeight, borderBottomWidth: PLACE_EDGE, paddingBlock: place.pad }}
        >
          <p data-role="phone-squares-title" className="whitespace-nowrap font-phone font-bold text-phone-led" style={{ ...FIGURES, fontSize: `min(${place.line - 3}px, ${(100 / Math.max(1, title.length * LETTER)).toFixed(2)}cqw)`, lineHeight: `${place.line}px` }}>
            {title}
          </p>
          <p className="truncate text-sm text-phone-ink-2" style={{ lineHeight: `${place.small}px` }}>{line}</p>
        </div>
      )}
      <div className="flex min-h-0 shrink" style={{ gap: fit.gap, minHeight: columnHead(parts) + SQUARE_MIN + parts.bottom }}>
        {columns.map((square) => (
          <Square key={square.side} square={square} parts={parts} nameLines={fit.nameLines} {...press} />
        ))}
      </div>
      {notice && <div className="absolute inset-x-0 top-0" style={{ height: placeHeight + fit.gap + columnHead(parts) - 2 }}>{notice}</div>}
    </div>
  );
}
