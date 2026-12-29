"use client";

// The board that is one question: what is asked, and under it the answers, which share the rest of the screen. It draws plain data and knows no rule and no
// sport's words. The frame is the clock board's, and the place at the top that of the two squares.
import type { ReactNode } from "react";
import { CLOCK_BOARD_EDGE, faded, KEY, Said } from "./clock-board";
import type { ClockBoardFit } from "./fit-clock-board";
import { Place, type Press } from "./squares-board";
import type { PhoneChoicesBoard } from "./types";

/** An answer is never lower than this: three lines of a long name fit in it. */
const CHOICE_MIN = 76;
/** Longer than this, the words are in smaller letters. */
const LONG = 30;

export function ChoicesBoard({
  board,
  fit,
  result,
  notice,
  covered,
  off,
  onPress,
}: Press & {
  board: PhoneChoicesBoard;
  fit: ClockBoardFit;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** What lies over the question (`PhoneNotice`). */
  notice?: ReactNode;
}): ReactNode {
  return (
    <div className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${CLOCK_BOARD_EDGE}`} style={{ gap: fit.gap }}>
      <Place place={board} gap={fit.gap} result={result} />
      {board.choices.map(({ id, text, main, quiet }) => {
        const look =
          main === null ? "border-[1.5px] border-phone-rule text-phone-ink-2"
          : quiet === true ? `border-[1.5px] border-phone-line bg-phone-surface active:enabled:bg-phone-press ${faded(off(main))}`
          : `bg-phone-led text-phone-ground active:enabled:opacity-80 ${faded(off(main))}`;
        const shape = `basis-0 rounded-xl px-3.5 font-phone font-bold leading-[1.15] ${text.length > LONG ? "text-2xl [@media(max-height:500px)]:text-xl" : "text-[30px]"} ${quiet === true ? "grow-[0.6]" : "grow"} ${look}`;
        const words = <span className="max-w-full break-words">{text}</span>;
        const style = { minHeight: quiet === true ? CHOICE_MIN * 0.6 : CHOICE_MIN };
        return main === null ? (
          <p key={id} data-role="phone-choice" className={`flex items-center justify-center text-center ${shape}`} style={style}>{words}</p>
        ) : (
          <button key={id} type="button" data-role="phone-choice" data-key={main.id} disabled={covered || off(main)} onClick={() => onPress(main)} className={`${KEY} ${shape}`} style={style}>
            {main.says === text ? words : <Said text={words} says={main.says} />}
          </button>
        );
      })}
      {notice && <div className="absolute inset-x-0 top-0">{notice}</div>}
    </div>
  );
}
