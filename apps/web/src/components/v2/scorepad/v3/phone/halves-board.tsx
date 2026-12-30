"use client";

// The board of a sport where a point is one tap: a half for each side, home above away, and all of it the button that gives that side
// the point. It draws plain data and knows no rule. The halves share whatever height is left between the bar and the keys, and the
// points are as big as that lets them be, so nothing here has to be counted as the innings board's lines are (fit-board.ts).
import { useState, type CSSProperties, type ReactNode } from "react";
import { Timer } from "lucide-react";
import type { TapEvent } from "../types";
import { PhoneCard } from "./phone-card";
import type { PhoneHalf, PhoneHalvesBoard } from "./types";

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;
/** Words on the led: who serves, who won, a point that can decide something. */
const PLATE = "shrink-0 bg-phone-led px-2 py-[3px] text-[15px] font-bold leading-[17px] text-phone-ground";
/** From so many finished periods on, their boxes need the room of the words beside them. */
const MANY = 4;
const WORD = "font-sans text-[13px] leading-4 text-phone-ink-2";

/** The size that lets a line of so many letters fit the box around it, between these two. The letters of a name in this type are 0.42 of their size wide at
 *  most, on average. */
export const fitLetters = (letters: number, smallest: number, largest: number) => `clamp(${smallest}px, ${Math.floor(1000 / (0.42 * letters)) / 10}cqw, ${largest}px)`;

/** A long name is in smaller letters before it is cut: as large as lets the longest line fit its place, down to 15 px. One name has two lines, and seldom
 *  breaks in the middle. */
function nameSize(names: readonly string[]): CSSProperties {
  const letters = names.length === 1 ? names[0]!.length / 2 + 4 : Math.max(...names.map(({ length }) => length)) + " /".length;
  return { fontSize: fitLetters(letters, 15, 19) };
}

/** A side's colour, opposite its name: on the board, and before the match on its start screen. */
export const PLATE_CLASS = "shrink-0 border-[1.5px] border-phone-line px-2 py-0.5 font-phone text-[15px] font-semibold leading-[17px] text-phone-ink";

/** Room for the tail of a "g", which the end of the line would cut off; the line under it stays where it was. */
const TAIL_CLASS = "-mb-[3px] pb-[3px]";

/** One name may take the two lines. Of two, each has a line of its own unless both fit on one, so neither pushes the other out. */
function Names({ names, shrink }: { names: readonly string[]; shrink: boolean }): ReactNode {
  const size = shrink ? nameSize(names) : undefined;
  return (
    <span data-role="phone-half-names" className={`flex max-h-[45px] min-w-0 flex-1 flex-wrap overflow-hidden text-[19px] font-semibold leading-[21px] ${TAIL_CLASS}${shrink ? " [container-type:inline-size]" : ""}`}>
      {names.length === 1 ? (
        <span className={`line-clamp-2 min-w-0 break-words ${TAIL_CLASS}`} style={size}>{names[0]}</span>
      ) : (
        names.map((name, index) => (
          <span key={index} className="flex min-w-0 max-w-full" style={size}>
            <span className={`min-w-0 truncate ${TAIL_CLASS}`}>{name}</span>
            {index < names.length - 1 && <span className="shrink-0 whitespace-pre"> / </span>}
          </span>
        ))
      )}
    </span>
  );
}

/** A figure of the final score. */
const BOX = "block h-[62px] min-w-[62px] rounded-[7px] px-[9px] text-[43px] font-bold leading-[62px] [@media(max-width:359px),(max-height:600px)]:h-10 [@media(max-width:359px),(max-height:600px)]:min-w-[46px] [@media(max-width:359px),(max-height:600px)]:text-[29px] [@media(max-width:359px),(max-height:600px)]:leading-10";
/** The same with `MANY` periods and more, which stay on one row beside the total on the narrowest phone. */
const SMALL_BOX = "block h-[50px] min-w-[46px] rounded-[7px] px-1.5 text-[32px] font-bold leading-[50px] [@media(max-width:374px),(max-height:600px)]:h-9 [@media(max-width:374px),(max-height:600px)]:min-w-8 [@media(max-width:374px),(max-height:600px)]:px-1 [@media(max-width:374px),(max-height:600px)]:text-2xl [@media(max-width:374px),(max-height:600px)]:leading-9";

function Final({ final: { boxes, total } }: { final: NonNullable<PhoneHalf["final"]> }): ReactNode {
  const many = boxes.length >= MANY;
  const figure = ({ label, value, note }: (typeof boxes)[number], look: string, key: number | string) => (
    <span key={key} className="flex flex-col gap-[3px] text-center">
      <span className={WORD}>{label}</span>
      <span data-role="phone-final-box" className={`${many ? SMALL_BOX : BOX} ${look}`} style={FIGURES}>
        {value}
        {note !== undefined && <span className="ml-[3px] text-[0.55em] font-semibold">({note})</span>}
      </span>
    </span>
  );
  return (
    <span data-role="phone-final" className={`flex w-full flex-1 flex-wrap content-center items-center justify-center gap-y-1 ${many ? "gap-x-1" : "gap-x-2"}`}>
      {boxes.map((period, index) => figure(period, `bg-phone-ground ${period.won ? "text-phone-led" : "text-phone-ink"}`, index))}
      {figure(total, total.won ? "bg-phone-led text-phone-ground" : "bg-phone-ground text-phone-ink", "total")}
    </span>
  );
}

/** A half with a line for a call has so many rows that the points would get no height on the shortest screens. There they stand beside the rows. */
const BESIDE = {
  half: "[@media(max-height:500px)]:grid [@media(max-height:500px)]:grid-cols-[minmax(0,1fr)_100px] [@media(max-height:500px)]:grid-rows-[auto_auto_minmax(0,1fr)_auto] [@media(max-height:500px)]:gap-x-2",
  names: "[@media(max-height:500px)]:col-span-2",
  server: "[@media(max-height:500px)]:col-start-1 [@media(max-height:500px)]:row-start-2",
  points: "[@media(max-height:500px)]:col-start-2 [@media(max-height:500px)]:row-span-3 [@media(max-height:500px)]:row-start-2 [@media(max-height:500px)]:justify-end",
  /** No wider than that column of 100 px, or they lie over the number of games. */
  figure: "[@media(max-height:500px)]:text-[length:min(180px,90cqh,80cqw)]",
  periods: "[@media(max-height:500px)]:col-start-1 [@media(max-height:500px)]:row-start-3 [@media(max-height:500px)]:self-end",
  call: "[@media(max-height:500px)]:col-start-1 [@media(max-height:500px)]:row-start-4",
};
/** What a side has used stands beside the call, and the two need the whole line: the points end over it. */
const BESIDE_FOOT = {
  ...BESIDE,
  points: "[@media(max-height:500px)]:col-start-2 [@media(max-height:500px)]:row-span-2 [@media(max-height:500px)]:row-start-2 [@media(max-height:500px)]:justify-end",
  call: "[@media(max-height:500px)]:col-span-2 [@media(max-height:500px)]:col-start-1 [@media(max-height:500px)]:row-start-4",
};

/** From so many letters on, two names of a pair need the room beside the plate, and the marks go under it. */
const LONG_NAME = 18;

/** Opposite the names: who serves, the stopwatch, the card. */
function Marks({ half: { names, serving, timer, card } }: { half: PhoneHalf }): ReactNode {
  const plate = serving !== null && (
    <span data-role="phone-serving" className={PLATE}>
      {serving}
    </span>
  );
  const marks = (timer !== undefined || card !== null) && (
    <span className="flex h-[23px] shrink-0 items-center gap-1.5">
      {timer !== undefined && (
        <span data-role="phone-timer" className="text-phone-led">
          <Timer aria-hidden size={19} strokeWidth={2.2} />
          <span className="sr-only">{timer}</span>
        </span>
      )}
      {card !== null && (
        <span className="flex">
          {card.over !== undefined && <PhoneCard look={card.over} className="h-[17px] w-3" />}
          <PhoneCard look={card.tone} says={card.label} className={`h-[17px] w-3${card.over === undefined ? "" : " -ml-[5px] mt-0.5"}`} />
        </span>
      )}
    </span>
  );
  const under = names.length > 1 && plate !== false && marks !== false && names.some(({ length }) => length > LONG_NAME);
  return <span className={`flex shrink-0 ${under ? "flex-col items-end gap-0.5" : "items-start gap-2"}`}>{plate}{marks}</span>;
}

function Half({ half, periodsLabel, covered, onTap, onOpen }: { half: PhoneHalf; periodsLabel: string; covered: boolean; onTap: (tap: TapEvent) => void; onOpen?: (sheet: string) => void }): ReactNode {
  const { won, tap, card, hint, periods, server, periodsWord, count, call, foot, final, plate, opens, timer } = half;
  const press = opens !== undefined ? () => onOpen?.(opens) : tap === null ? undefined : () => onTap(tap);
  const beside = (part: keyof typeof BESIDE) => (call === undefined || final !== undefined ? "" : ` ${(foot === undefined ? BESIDE : BESIDE_FOOT)[part]}`);
  /** More than the plate and one card has a place of its own beside the names. */
  const together = timer !== undefined || card?.over !== undefined;
  // One period before `MANY`, the points beside the row take that room on a phone that is short and narrow.
  const word = periods.length >= MANY ? "sr-only" : call !== undefined && periods.length === MANY - 1 ? `${WORD} [@media(max-width:359px)_and_(max-height:500px)]:sr-only` : WORD;
  const periodBox = (ofWinner: boolean) =>
    periodsWord === undefined
      ? `min-w-8 border-[1.5px] px-1 text-center text-[17px] font-semibold leading-[23px] ${ofWinner ? "border-phone-led text-phone-led" : "border-phone-line text-phone-ink-2"}`
      : `min-w-7 rounded bg-phone-ground px-1.5 text-center text-lg font-semibold leading-[26px] ${ofWinner ? "text-phone-led" : "text-phone-ink"}`;
  // A point just counted lights the half for a moment, whoever scored it. Not what was on the board when it was drawn, so nothing
  // lights up when the phone is turned back upright; not a point taken back; not a whole game entered at once.
  const [counted, setCounted] = useState({ won, flash: 0 });
  if (counted.won !== won) setCounted({ won, flash: counted.flash + (won === counted.won + 1 ? 1 : 0) });
  return (
    <button
      type="button"
      data-half={half.side}
      disabled={covered || press === undefined}
      onClick={press}
      className={`relative isolate flex min-w-0 flex-1 basis-0 flex-col rounded-xl border-l-[6px] bg-phone-surface px-3.5 py-3 text-left font-phone transition-colors active:enabled:bg-phone-raised [@media(max-height:600px)]:px-3 [@media(max-height:600px)]:py-2 [@media(max-height:500px)]:py-1 ${half.lit ? "border-phone-led" : "border-phone-line"}${beside("half")}`}
    >
      {/* Under the words and over the half's own colour. A layer of its own: a new half would lose a finger that is down on it. */}
      {counted.flash > 0 && <span key={counted.flash} aria-hidden data-role="phone-half-flash" className="absolute inset-0 -z-10 rounded-[inherit] transition-colors duration-[350ms] starting:bg-phone-press motion-reduce:transition-none" />}
      <span className={`flex min-h-6 w-full min-w-0 shrink-0 items-start justify-between gap-2${beside("names")}`}>
        <Names names={half.names} shrink={call !== undefined || final !== undefined} />
        {together && <Marks half={half} />}
        {!together && half.serving !== null && (
          <span data-role="phone-serving" className={PLATE}>
            {half.serving}
          </span>
        )}
        {plate !== undefined && (
          <span data-role="phone-plate" className={PLATE_CLASS}>
            {plate}
          </span>
        )}
        {!together && card !== null && <PhoneCard look={card.tone} says={card.label} className="mt-[3px] h-[17px] w-3" />}
      </span>
      {final !== undefined ? <Final final={final} /> : (
        <>
          {server !== undefined && server !== null && (
            <span data-role="phone-server" className={`flex w-full min-w-0 shrink-0 items-center gap-2 text-[15px] font-semibold leading-5 text-phone-ink-2${beside("server")}`}>
              <span aria-hidden className="size-[9px] shrink-0 rounded-full bg-phone-led" />
              <span className="min-w-0 truncate">{server}</span>
            </span>
          )}
          <span className={`flex ${call === undefined ? "min-h-8" : "min-h-6"} w-full flex-1 items-center justify-center [container-type:size] [@media(max-height:500px)]:min-h-6${beside("points")}`}>
            <span data-role="phone-points" className={`text-[length:min(180px,90cqh)] font-bold leading-none text-phone-led${beside("figure")}`} style={FIGURES}>
              {half.big}
            </span>
          </span>
          <span className={`flex h-[26px] w-full shrink-0 items-center gap-1.5${beside("periods")}`}>
            {periods.length > 0 && <span className={periodsWord === undefined ? "sr-only" : word}>{periodsWord ?? periodsLabel}</span>}
            {periods.map((period, index) => (
              <span key={index} data-role="phone-period" className={`h-[26px] ${periodBox(period.won)}`} style={FIGURES}>
                {period.value}
              </span>
            ))}
            {count !== undefined && (
              <span data-role="phone-count" className="flex items-center gap-1.5 not-first:ml-1.5">
                <span className={word}>{count.label}</span>
                <span className="text-[26px] font-bold leading-[26px] text-phone-led" style={FIGURES}>{count.value}</span>
              </span>
            )}
            {hint !== null && (
              // With a sheet to open, the hint has a name in it, which may be longer than the half is wide.
              <span className={`ml-auto font-sans text-[13px] text-phone-ink-2${opens === undefined ? "" : " min-w-0"}`}>
                <span aria-hidden className={opens !== undefined ? "block truncate" : call === undefined ? undefined : "[@media(max-height:500px)]:hidden"}>{hint.text}</span>
                <span className="sr-only">{hint.says}</span>
              </span>
            )}
          </span>
          {call !== undefined && (
            <span data-role="phone-call" className={`flex h-[25px] w-full shrink-0 items-start pt-0.5${beside("call")}`}>
              {call !== null && <span className={PLATE}>{call}</span>}
              {foot !== undefined && foot.length > 0 && (
                <span data-role="phone-foot" className="ml-auto flex h-[23px] items-center gap-3 font-sans text-[13px] leading-4 text-phone-ink-2 [@media(max-width:359px)]:gap-2">
                  {foot.map(({ label, value, says, used }) => (
                    <span key={says} className="flex items-baseline gap-1 whitespace-nowrap">
                      {label !== undefined && <span aria-hidden>{label}</span>}
                      <span aria-hidden className={`${label === undefined ? "" : "font-phone text-[17px] font-semibold"}${used === true ? " text-phone-caution" : label === undefined ? "" : " text-phone-ink"}`.trim()} style={FIGURES}>{value}</span>
                      <span className="sr-only">{says}</span>
                    </span>
                  ))}
                </span>
              )}
            </span>
          )}
        </>
      )}
    </button>
  );
}

export function HalvesBoard({
  board,
  result,
  covered,
  onTap,
  onOpen,
}: {
  board: PhoneHalvesBoard;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  onTap: (tap: TapEvent) => void;
  /** For a half that `opens` a sheet. */
  onOpen?: (sheet: string) => void;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 [@media(max-height:600px)]:gap-1.5">
      {board.middle === undefined ? (
        <p className="flex min-w-0 shrink-0 justify-between gap-3 text-[13.5px] leading-[18px] text-phone-ink-2">
          <span className="shrink-0">{board.left}</span>
          {board.right !== null && <span className="min-w-0 truncate">{board.right}</span>}
        </p>
      ) : (
        // The middle stays in the middle, unless one of the others needs more than its share.
        <p className="grid min-w-0 shrink-0 grid-cols-[minmax(min-content,1fr)_auto_minmax(min-content,1fr)] gap-2.5 overflow-hidden whitespace-nowrap text-[13.5px] leading-[18px] text-phone-ink-2">
          <span>{board.left}</span>
          <span data-role="phone-middle">{board.middle}</span>
          {board.right !== null && <span className="max-w-[55vw] justify-self-end truncate">{board.right}</span>}
        </p>
      )}
      {result}
      {board.halves.map((half) => (
        <Half key={half.side} half={half} periodsLabel={board.periodsLabel} covered={covered} onTap={onTap} onOpen={onOpen} />
      ))}
    </div>
  );
}
