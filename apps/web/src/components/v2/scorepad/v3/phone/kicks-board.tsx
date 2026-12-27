"use client";

// The board of a shoot-out: a row for each team with what it has scored, whose turn it is, who takes it, and two keys. It draws plain data and knows no
// rule and no sport's words. Every height is in fit-clock-board.ts, and the two rows are the part that gives way, so the keys stay where they are.
//
// After a kick the same two keys mean the other team. So they rest for a moment, and the second tap of a double is no kick of the other team. Nor is the
// tap of a scorer who saw a kick that another scorer has just recorded.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPressClock, pressesApart, type Press } from "../../press-clock";
import { CLOCK_BOARD_EDGE, faded, FIGURES, KEY, Said, TAIL } from "./clock-board";
import { CLOCK_TOP, KICKS_LONG_NAME, KICKS_REST, KICKS_TITLE, kicksRowMin, type ClockBoardFit, type KicksBoardFit } from "./fit-clock-board";
import type { PhoneBoardKey, PhoneKickMark, PhoneKickRow, PhoneKicksBoard } from "./types";

/** How long the keys rest: from the press that recorded a kick, or from when another scorer's kick is here. */
export const KICK_REST_MS = 700;
/** Longer names are in smaller letters: this many fit beside a score of two figures on the narrowest phone. */
const NAME_FITS = 20;
/** And this many fit on the three lines of a key. */
const KEY_NAME_FITS = 28;
const ASK_ID = "phone-kicks-ask";

/** As wide as there is room for: ten kicks each still fit a narrow phone. */
function Mark({ mark, size }: { mark: PhoneKickMark; size: number }): ReactNode {
  if (mark === "gap") return <span data-mark={mark} className="w-0.5 shrink-0 bg-phone-line" style={{ height: size }} />;
  const tone = { scored: "text-phone-led", missed: "text-phone-line", next: "text-phone-led", open: "text-phone-ink opacity-35" }[mark];
  return (
    <svg data-mark={mark} viewBox="0 0 24 24" fill="none" stroke="currentColor" className={`aspect-square min-w-0 ${tone}`} style={{ flex: `0 1 ${size}px` }}>
      {mark === "scored" && <circle cx="12" cy="12" r="12" fill="currentColor" stroke="none" />}
      {mark === "missed" && <path d="M12 1a11 11 0 1 0 0 22 11 11 0 1 0 0-22M7.5 7.5l9 9m0-9l-9 9" strokeWidth="2" />}
      {mark === "next" && <circle cx="12" cy="12" r="11" strokeWidth="2" strokeDasharray="4.6 3.04" />}
      {mark === "open" && <circle cx="12" cy="12" r="11.25" strokeWidth="1.5" />}
    </svg>
  );
}

/** The rest of the keys, for those of the pad's own that rest with them (`PhoneBoardKey.rests`). */
export interface KickRest {
  on: boolean;
  /** The press that is handled now was made in it. A busy page gets round to one when the keys are on again. */
  tooSoon: () => boolean;
}

function KickRow({ row: { side, name, marks, score, says }, fit }: { row: PhoneKickRow; fit: KicksBoardFit }): ReactNode {
  const letters = name.length > NAME_FITS ? KICKS_LONG_NAME : fit.name;
  return (
    <div
      role="group"
      aria-label={name}
      data-role="phone-kick-row"
      data-side={side}
      className={`relative flex flex-[1_1_0] items-center gap-2.5 rounded-[14px] border-l-[6px] bg-phone-surface pl-3 pr-3.5 [container-type:size] [@media(max-height:600px)]:px-2.5 ${marks.includes("next") ? "border-phone-led" : "border-phone-line"}`}
      style={{ minHeight: kicksRowMin(fit), paddingTop: fit.pad, paddingBottom: fit.pad }}
    >
      <div className="flex min-w-0 flex-1 flex-col" style={{ gap: fit.apart }}>
        <p className={`${TAIL} break-words font-phone font-semibold ${fit.lines === 2 ? "line-clamp-2" : "line-clamp-1"}`} style={{ fontSize: letters.size, lineHeight: `${letters.line}px` }}>
          {name}
        </p>
        <div aria-hidden data-role="phone-kick-marks" className="flex min-w-0 items-center gap-1.5 [@media(max-height:600px)]:gap-1 [@media(max-width:340px)]:gap-1">
          {marks.map((mark, index) => <Mark key={index} mark={mark} size={fit.mark} />)}
        </div>
        <span className="sr-only">{says}</span>
      </div>
      <span aria-hidden data-role="phone-kick-score" className="shrink-0 font-phone font-bold leading-[0.9] text-phone-led" style={{ ...FIGURES, fontSize: `min(${fit.score}px, 88cqh)` }}>
        {score}
      </span>
    </div>
  );
}

export function KicksBoard({
  board: { title, count, rows, ask, note, taker, keys, rest, taken },
  fit,
  frame: { gap, bottom },
  result,
  notice,
  covered,
  off,
  onPress,
  onRest,
}: {
  board: PhoneKicksBoard;
  fit: KicksBoardFit;
  /** The sizes it has in common with the clock's board: what is under both is the same. */
  frame: Pick<ClockBoardFit, "gap" | "bottom">;
  /** The line that says how the match ended, once it has. */
  result: ReactNode;
  /** What lies over the rows (`PhoneNotice`), and not over a key. */
  notice: ReactNode;
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** This key cannot be pressed now, whatever is over the board. */
  off: (key: PhoneBoardKey) => boolean;
  onPress: (key: PhoneBoardKey) => void;
  /** Told when the rest begins and when it ends. */
  onRest?: (rest: KickRest) => void;
}): ReactNode {
  const [presses] = useState(createPressClock);
  useLayoutEffect(() => presses.watch(), [presses]);
  const last = useRef<Press | null>(null);
  /** The rest the keys have now: after which kick, and when its press was made here. Null: it was not made here. */
  const [resting, setResting] = useState<{ after: number; madeAt: number | null } | null>(null);
  useEffect(() => {
    if (resting === null) return;
    const from = resting.madeAt ?? performance.now();
    if (resting.madeAt === null) last.current = { madeAt: from, handledAt: from, clicks: 0 };
    const timer = setTimeout(() => setResting(null), from + KICK_REST_MS - performance.now());
    return () => clearTimeout(timer);
  }, [resting]);
  const [counted, setCounted] = useState(taken);
  /** How many there are with the kick that was pressed here. */
  const [own, setOwn] = useState<number | null>(null);
  if (taken !== counted) {
    setCounted(taken);
    setOwn(null);
    if (taken > counted && !(resting !== null && own === taken)) setResting({ after: taken, madeAt: null });
  }
  // That kick was the last one. Taken back, its keys are for the same team again.
  if (resting !== null && keys === null) setResting(null);

  const isOn = resting !== null;
  useLayoutEffect(() => {
    onRest?.({ on: isOn, tooSoon: () => last.current !== null && pressesApart(last.current, presses.read()) < KICK_REST_MS });
  }, [onRest, isOn, presses]);

  const press = (key: PhoneBoardKey) => {
    if (rest) {
      const now = presses.read();
      // A busy page gets round to a press when the keys are on again.
      if (last.current !== null && pressesApart(last.current, now) < KICK_REST_MS) return;
      last.current = now;
      setResting({ after: taken + 1, madeAt: now.madeAt ?? now.handledAt });
      setOwn(taken + 1);
    }
    onPress(key);
  };
  const stopped = (key: PhoneBoardKey) => resting !== null || off(key);
  const bigKey = (key: PhoneBoardKey, index: number) => {
    const look = !rest ? "border-[1.5px] border-phone-led font-semibold" : index === 0 ? "bg-phone-led font-bold text-phone-ground" : "border-[1.5px] border-phone-line font-bold";
    const size = rest ? fit.words : key.label.length > KEY_NAME_FITS ? KICKS_LONG_NAME.size : fit.team;
    return (
      <button key={key.id} type="button" data-key={key.id} disabled={covered || stopped(key)} onClick={() => press(key)} style={{ height: fit.keys, fontSize: size }} className={`${KEY} rounded-xl px-2 leading-[1.1] ${look} ${index === 0 && rest ? "active:enabled:opacity-80" : "active:enabled:bg-phone-press"} ${faded(stopped(key))}`}>
        <Said text={key.label} says={key.says} className={`${TAIL} max-w-full break-words ${fit.lines === 2 ? "line-clamp-3" : "line-clamp-2"}`} />
      </button>
    );
  };

  return (
    <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${CLOCK_BOARD_EDGE}`} style={{ gap, paddingTop: CLOCK_TOP }}>
      <div data-role="phone-kicks-title" className="flex shrink-0 items-center justify-between gap-2 text-sm text-phone-ink-2 [@media(max-width:359px)]:text-[13px]" style={{ height: KICKS_TITLE }}>
        <span className="min-w-0 truncate">{title}</span>
        {count !== null && <span data-role="phone-kicks-count" className={`shrink-0 ${rows.some(({ marks }) => marks.includes("gap")) ? "text-phone-led" : ""}`}>{count}</span>}
      </div>
      {result}
      <div className="relative flex flex-1 flex-col" style={{ gap }}>
        {rows.map((row) => <KickRow key={row.side} row={row} fit={fit} />)}
        {notice}
      </div>
      {keys !== null && (
        <div role="group" aria-labelledby={ASK_ID} className="flex shrink-0 flex-col" style={{ gap }}>
          <p id={ASK_ID} className={`break-words font-phone font-bold ${fit.lines === 2 ? "line-clamp-2" : "line-clamp-1"}`} style={{ fontSize: fit.ask.size, lineHeight: `${fit.ask.line}px` }}>
            {note ?? ask}
          </p>
          {taker !== null && (
            <button type="button" data-key={taker.id} disabled={covered || stopped(taker)} onClick={() => onPress(taker)} style={{ height: bottom }} className={`${KEY} w-full gap-2.5 rounded-xl border-[1.5px] border-phone-line px-3.5 text-lg font-semibold leading-none active:enabled:bg-phone-press ${faded(stopped(taker))}`}>
              <span aria-hidden className={`${TAIL} line-clamp-1 min-w-0 flex-1 break-words text-left`}>
                {taker.lead !== undefined && <><span className="mr-1.5 tabular-nums text-phone-led">{taker.lead}</span>{" "}</>}
                {taker.label}
              </span>
              {taker.note !== undefined && <span aria-hidden className="shrink-0 font-sans text-sm font-normal text-phone-ink-2">{taker.note}</span>}
              <span className="sr-only">{taker.says}</span>
            </button>
          )}
          <div className="grid grid-cols-2" style={{ gap }}>{keys.map(bigKey)}</div>
          <span aria-hidden data-role="phone-kick-rest" className="block overflow-hidden rounded-sm" style={{ height: KICKS_REST }}>
            {resting !== null && <span key={`${resting.after} ${resting.madeAt}`} className="block h-full origin-left animate-[phone-kick-rest_linear_forwards] rounded-sm bg-phone-led motion-reduce:animate-none" style={{ animationDuration: `${KICK_REST_MS}ms` }} />}
          </span>
        </div>
      )}
    </div>
  );
}
