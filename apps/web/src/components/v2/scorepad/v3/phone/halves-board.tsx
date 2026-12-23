"use client";

// The board of a sport where a point is one tap: a half for each side, home above away, and all of it the button that gives that side
// the point. It draws plain data and knows no rule. The halves share whatever height is left between the bar and the keys, and the
// points are as big as that lets them be, so nothing here has to be counted as the innings board's lines are (fit-board.ts).
import { useState, type ReactNode } from "react";
import type { TapEvent } from "../types";
import type { PhoneHalf, PhoneHalvesBoard } from "./types";

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;

/** One name may take the two lines. Of two, each has a line of its own unless both fit on one, so neither pushes the other out. */
function Names({ names }: { names: readonly string[] }): ReactNode {
  return (
    <span data-role="phone-half-names" className="flex max-h-[42px] min-w-0 flex-1 flex-wrap overflow-hidden text-[19px] font-semibold leading-[21px]">
      {names.length === 1 ? (
        <span className="line-clamp-2 min-w-0 break-words">{names[0]}</span>
      ) : (
        names.map((name, index) => (
          <span key={index} className="flex min-w-0 max-w-full">
            <span className="min-w-0 truncate">{name}</span>
            {index < names.length - 1 && <span className="shrink-0 whitespace-pre"> / </span>}
          </span>
        ))
      )}
    </span>
  );
}

const CARD_TONE = { caution: "pad-tone-caution", dismissal: "pad-tone-dismissal" } as const;

function Half({ half, periodsLabel, covered, onTap }: { half: PhoneHalf; periodsLabel: string; covered: boolean; onTap: (tap: TapEvent) => void }): ReactNode {
  const { won, tap, card, hint, periods } = half;
  // A point just counted lights the half for a moment, whoever scored it. Not what was on the board when it was drawn, so nothing
  // lights up when the phone is turned back upright; not a point taken back; not a whole game entered at once.
  const [counted, setCounted] = useState({ won, flash: 0 });
  if (counted.won !== won) setCounted({ won, flash: counted.flash + (won === counted.won + 1 ? 1 : 0) });
  return (
    <button
      type="button"
      data-half={half.side}
      disabled={covered || tap === null}
      onClick={tap === null ? undefined : () => onTap(tap)}
      className={`relative isolate flex min-w-0 flex-1 basis-0 flex-col rounded-xl border-l-[6px] bg-phone-surface px-3.5 py-3 text-left font-phone transition-colors active:enabled:bg-phone-raised [@media(max-height:600px)]:px-3 [@media(max-height:600px)]:py-2 [@media(max-height:500px)]:py-1 ${half.lit ? "border-phone-led" : "border-phone-line"}`}
    >
      {/* Under the words and over the half's own colour. A layer of its own: a new half would lose a finger that is down on it. */}
      {counted.flash > 0 && <span key={counted.flash} aria-hidden data-role="phone-half-flash" className="absolute inset-0 -z-10 rounded-[inherit] transition-colors duration-[350ms] starting:bg-phone-press motion-reduce:transition-none" />}
      <span className="flex min-h-6 w-full min-w-0 shrink-0 items-start justify-between gap-2">
        <Names names={half.names} />
        {half.serving !== null && (
          <span data-role="phone-serving" className="shrink-0 bg-phone-led px-2 py-[3px] text-[15px] font-bold leading-[17px] text-phone-ground">
            {half.serving}
          </span>
        )}
        {card !== null && (
          <span data-role="phone-card" className={`${CARD_TONE[card.tone]} mt-[3px] h-[17px] w-3 shrink-0 rounded-sm border border-phone-line bg-[var(--pad-tone)]`}>
            <span className="sr-only">{card.label}</span>
          </span>
        )}
      </span>
      <span className="flex min-h-8 w-full flex-1 items-center justify-center [container-type:size] [@media(max-height:500px)]:min-h-6">
        <span data-role="phone-points" className="text-[length:min(180px,90cqh)] font-bold leading-none text-phone-led" style={FIGURES}>
          {half.big}
        </span>
      </span>
      <span className="flex h-[26px] w-full shrink-0 items-center gap-1.5">
        {periods.length > 0 && <span className="sr-only">{periodsLabel}</span>}
        {periods.map((period, index) => (
          <span
            key={index}
            data-role="phone-period"
            className={`h-[26px] min-w-8 border-[1.5px] px-1 text-center text-[17px] font-semibold leading-[23px] ${period.won ? "border-phone-led text-phone-led" : "border-phone-line text-phone-ink-2"}`}
            style={FIGURES}
          >
            {period.value}
          </span>
        ))}
        {hint !== null && (
          <span className="ml-auto font-sans text-[13px] text-phone-ink-2">
            <span aria-hidden>{hint.text}</span>
            <span className="sr-only">{hint.says}</span>
          </span>
        )}
      </span>
    </button>
  );
}

export function HalvesBoard({
  board,
  result,
  covered,
  onTap,
}: {
  board: PhoneHalvesBoard;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  onTap: (tap: TapEvent) => void;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 [@media(max-height:600px)]:gap-1.5">
      <p className="flex min-w-0 shrink-0 justify-between gap-3 text-[13.5px] leading-[18px] text-phone-ink-2">
        <span className="shrink-0">{board.left}</span>
        {board.right !== null && <span className="min-w-0 truncate">{board.right}</span>}
      </p>
      {result}
      {board.halves.map((half) => (
        <Half key={half.side} half={half} periodsLabel={board.periodsLabel} covered={covered} onTap={onTap} />
      ))}
    </div>
  );
}
