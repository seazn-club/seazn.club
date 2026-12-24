"use client";

// The board of a sport that scores one side at a time: the side, its score, a line or two about the match, the people in play, the
// last few balls and, on a tall screen, the over before and a few figures. It draws plain data and knows no rule. Every height here
// is counted in fit-board.ts, which decides what is left out on a short screen: change one and change the other.
import type { ReactNode } from "react";
import type { BoardFit } from "./fit-board";
import type { PhoneAction, PhoneChip, PhoneFact, PhoneInningsBoard, PhonePerson } from "./types";

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;

/** Seven 40px balls fit one row of the narrowest phone, a little squeezed. A longer over keeps its last six, with an ellipsis in
 *  the first place. */
const CHIPS_IN_A_ROW = 7;
/** The least a ball may shrink to in the row it shares with a notice. */
const CHIP_MIN = 28;

/** What a ball or a box is drawn on. A sheet is as light as the balls are on the board, so there they are cut out of it instead, as
 *  dark as the board's ground. */
type Surface = "board" | "sheet";
const BALL_GROUND: Record<Surface, string> = { board: "bg-phone-raised", sheet: "bg-phone-ground" };
const BOX_GROUND: Record<Surface, string> = { board: "bg-phone-surface", sheet: "bg-phone-ground" };

const CHIP_CLASS: Record<PhoneChip["tone"], string> = {
  dot: "text-phone-line",
  run: "text-phone-ink",
  boundary: "text-phone-led",
  extra: "text-phone-caution",
  wicket: "bg-phone-ink text-phone-ground",
};

/** `roomy`: as tall as a row with a button, whether it has one now or not, so the name stays where it is. */
function personRow(person: PhonePerson, { compact, roomy, button }: { compact: boolean; roomy: boolean; button: ReactNode }): ReactNode {
  const on = person.mark === "on";
  return (
    <li
      key={person.id}
      aria-current={on ? "true" : undefined}
      className={`flex min-w-0 items-center gap-1.5 font-phone text-lg font-semibold ${roomy ? "h-9 leading-9" : compact ? "h-6 leading-6" : "h-[25px] leading-[25px]"}`}
    >
      <span className="flex w-3 shrink-0">
        <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${on ? "bg-phone-led" : ""}`} />
      </span>
      <span className={`min-w-0 truncate ${person.quiet === true ? "text-phone-ink-2" : ""}`}>{person.name}</span>
      {button}
      <span className="ml-auto shrink-0" style={FIGURES}>
        {person.figures}
      </span>
    </li>
  );
}

/** In a row with somebody. Over the button that lies on the whole list (`openPlayers`), so a tap here is this one's. 36px to look at
 *  and 44px to tap: the rest is over the row above and the gap below. */
function personAction(action: PhoneAction, press: () => void, covered: boolean): ReactNode {
  return (
    <button
      type="button"
      data-role="phone-person-action"
      aria-label={action.name}
      aria-haspopup="dialog"
      disabled={covered}
      onClick={press}
      className="group relative z-10 -my-1 ml-1 flex h-11 shrink-0 items-center"
    >
      <span className="flex h-9 items-center rounded-[10px] border-[1.5px] border-phone-line px-3 text-base text-phone-ink transition-colors group-active:bg-phone-press">{action.label}</span>
    </button>
  );
}

const BALL_SIZE = { full: "w-10", row: "h-8 w-9", before: "h-8 w-8" } as const;

/** `row`: with a notice beside it, on a short screen. The notice is first in the wrap, so it is the balls that go when it is a
 *  sentence and needs the row for itself. `before`: of the over before this one. */
function Balls({ chips, as, on = "board" }: { chips: readonly PhoneChip[]; as: keyof typeof BALL_SIZE; on?: Surface }): ReactNode {
  const cut = chips.length > CHIPS_IN_A_ROW;
  const shown = cut ? chips.slice(1 - CHIPS_IN_A_ROW) : chips;
  const places = shown.length + (cut ? 1 : 0);
  const size = BALL_SIZE[as];
  return (
    // As tall before the first ball as with one, so what is under it does not move at every new over.
    <div className={`flex min-w-0 grow gap-1 ${as === "full" ? "h-10" : ""}`} style={as === "row" ? { flexBasis: places * CHIP_MIN + (places - 1) * 4 } : undefined}>
      {cut && <span className={`flex min-w-0 items-center justify-center text-lg text-phone-line ${size}`}>…</span>}
      {shown.map((chip, index) => (
        <span
          key={index}
          data-role={as === "before" ? "phone-ball-before" : "phone-ball"}
          className={`flex min-w-0 items-center justify-center whitespace-nowrap rounded-sm font-phone font-semibold ${as === "before" ? "text-sm" : as === "row" && chip.text.length > 3 ? "text-[15px]" : "text-[17px]"} ${size} ${chip.tone === "wicket" ? "" : `${BALL_GROUND[on]} `}${CHIP_CLASS[chip.tone]}`}
          style={FIGURES}
        >
          {chip.text}
        </span>
      ))}
    </div>
  );
}

/** The over before this one, with what it cost. A long name gives way to the runs. */
export function Previous({ label, total, chips, on = "board" }: NonNullable<PhoneInningsBoard["previous"]> & { on?: Surface }): ReactNode {
  return (
    <div data-role="phone-previous" className="min-w-0 shrink-0">
      <p className="flex h-5 min-w-0 items-start justify-between gap-3 text-[12.5px] leading-4 text-phone-line" style={FIGURES}>
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0">{total}</span>
      </p>
      <Balls chips={chips} as="before" on={on} />
    </div>
  );
}

export function Facts({ facts, on = "board" }: { facts: readonly PhoneFact[]; on?: Surface }): ReactNode {
  return (
    <dl data-role="phone-facts" className="flex min-w-0 shrink-0 gap-2">
      {facts.map(({ label, who, value, share }) => (
        <div key={label} data-role="phone-fact" className={`h-[54px] min-w-0 rounded-[10px] px-2.5 py-2 ${BOX_GROUND[on]}`} style={{ flex: `${share} 1 0` }}>
          <dt className="truncate text-[13px] leading-4 text-phone-line">{label}</dt>
          <dd className="flex min-w-0 gap-1.5 font-phone text-lg font-semibold leading-[22px]" style={FIGURES}>
            {who !== undefined && <span className="min-w-0 truncate">{who}</span>}
            <span className="shrink-0">{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Notice({ text }: { text: string }): ReactNode {
  return (
    <span data-role="phone-board-notice" className="line-clamp-2 min-w-0 max-w-full break-words text-[13px] font-semibold leading-4 text-phone-caution">
      {text}
    </span>
  );
}

/** Lies over a part of the board, so its text stays text. The figures under it are read out as ever, and this is a button. */
function openPlayers({ players, covered }: Pick<BoardProps, "players" | "covered">): ReactNode {
  if (players === null) return null;
  return (
    <button
      type="button"
      data-role="phone-open-players"
      aria-label={players.label}
      aria-haspopup="dialog"
      disabled={covered}
      onClick={players.open}
      className="absolute inset-0 rounded-lg active:bg-phone-press"
    />
  );
}

interface BoardProps {
  board: PhoneInningsBoard;
  fit: BoardFit;
  /** The score and the people open the Players sheet. Null when there is nobody to list. */
  players: { label: string; open: () => void } | null;
  /** A sheet is open, so nothing here may act. */
  covered: boolean;
  /** What a tap on somebody's button does. Null when the pad cannot do it now: there is no button then. */
  act: (action: PhoneAction) => (() => void) | null;
}

export function InningsBoard({ board, fit, players, covered, act }: BoardProps): ReactNode {
  const lines = fit.linesJoined && board.joined !== undefined ? [board.joined] : board.lines;
  const strip = fit.strip === "off" ? null : board.strip;
  const beside = fit.strip !== "full";
  const buttonOf = ({ action }: PhonePerson): ReactNode => {
    const press = fit.action && action !== undefined ? act(action) : null;
    return action === undefined || press === null ? null : personAction(action, press, covered);
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col px-3 pt-1" style={{ gap: fit.gap }}>
      <div className="relative min-w-0">
        <p className={`truncate font-phone text-lg font-semibold ${fit.compact ? "-mb-0.5 h-[22px] leading-5" : "h-[22px] leading-[22px]"}`}>{board.title}</p>
        <p className={`flex min-w-0 items-baseline gap-2.5 font-phone ${fit.compact ? "h-12 leading-[48px]" : "h-[67px] leading-[67px]"}`} style={FIGURES}>
          <span className={`shrink-0 font-bold text-phone-led ${fit.compact ? "text-[46px]" : "text-[64px]"}`}>{board.big}</span>
          <span className="min-w-0 truncate text-xl font-semibold text-phone-ink-2">{board.bigNote}</span>
        </p>
        {lines.map((line, index) => (
          <p key={index} data-role="phone-board-line" className={`h-5 truncate text-sm leading-5 ${index === 0 ? "" : "text-phone-ink-2"}`} style={FIGURES}>
            {line}
          </p>
        ))}
        {openPlayers({ players, covered })}
      </div>
      {/* Room for three even while one is missing, so the strip under them stays where it is. */}
      {board.people.length > 0 && (
        <div className="relative isolate min-w-0">
          <ul className={`min-w-0 ${fit.action ? "min-h-[86px]" : fit.compact ? "min-h-[72px]" : "min-h-[75px]"}`}>
            {board.people.map((person) => personRow(person, { compact: fit.compact, roomy: fit.action && person.quiet === true, button: buttonOf(person) }))}
          </ul>
          {openPlayers({ players, covered })}
        </div>
      )}
      {beside && (strip !== null || board.notice !== null) && (
        <div className={`flex min-w-0 shrink-0 flex-row-reverse flex-wrap items-center justify-between gap-x-3 ${strip === null ? "min-h-4" : "h-8 overflow-hidden"}`}>
          {board.notice !== null && <Notice text={board.notice} />}
          {strip !== null && <Balls chips={strip.chips} as="row" />}
        </div>
      )}
      {!beside && (strip !== null || board.notice !== null) && (
        // One box, whatever the notice: its second line comes out of the 40px of the balls. A notice that long is about who may bat or
        // bowl next, when this over has hardly a ball in it.
        <div className={`flex min-w-0 flex-col ${strip === null ? "" : "h-[60px]"}`}>
          <div className="flex min-h-5 min-w-0 shrink-0 items-start gap-3 text-[12.5px] leading-4 text-phone-line">
            {strip !== null && <span className="shrink-0">{strip.label}</span>}
            {board.notice !== null && <Notice text={board.notice} />}
          </div>
          {strip !== null && <Balls chips={strip.chips} as="full" />}
        </div>
      )}
      {fit.previous && board.previous !== null && <Previous {...board.previous} />}
      {fit.facts && board.facts.length > 0 && <Facts facts={board.facts} />}
    </div>
  );
}
