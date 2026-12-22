"use client";

// The board of a sport that scores one side at a time: the side, its score, a line or two about the match, the people in play and
// the last few balls. It draws plain data and knows no rule. Every height here is counted in fit-board.ts, which decides what is
// left out on a short screen: change one and change the other.
import type { ReactNode } from "react";
import type { BoardFit } from "./fit-board";
import type { PhoneChip, PhoneInningsBoard, PhonePerson } from "./types";

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;

/** Seven 40px balls fit one row of the narrowest phone, a little squeezed. A longer over keeps its last six, with an ellipsis in
 *  the first place. */
const CHIPS_IN_A_ROW = 7;
/** The least a ball may shrink to in the row it shares with a notice. */
const CHIP_MIN = 28;

const CHIP_CLASS: Record<PhoneChip["tone"], string> = {
  dot: "bg-phone-raised text-phone-line",
  run: "bg-phone-raised text-phone-ink",
  boundary: "bg-phone-raised text-phone-led",
  extra: "bg-phone-raised text-phone-caution",
  wicket: "bg-phone-ink text-phone-ground",
};

function Person({ person, compact }: { person: PhonePerson; compact: boolean }): ReactNode {
  const on = person.mark === "on";
  return (
    <li
      aria-current={on ? "true" : undefined}
      className={`flex min-w-0 items-center gap-1.5 font-phone text-lg font-semibold ${compact ? "h-6 leading-6" : "h-[25px] leading-[25px]"}`}
    >
      <span className="flex w-3 shrink-0">
        <span aria-hidden className={`h-[7px] w-[7px] rounded-full ${on ? "bg-phone-led" : ""}`} />
      </span>
      <span className={`min-w-0 flex-1 truncate ${person.quiet === true ? "text-phone-ink-2" : ""}`}>{person.name}</span>
      <span className="shrink-0" style={FIGURES}>
        {person.figures}
      </span>
    </li>
  );
}

/** `beside`: in one row with a notice, on a short screen. The notice is first in the wrap, so it is the balls that go when it is a
 *  sentence and needs the row for itself. */
function Balls({ chips, beside }: { chips: readonly PhoneChip[]; beside: boolean }): ReactNode {
  const cut = chips.length > CHIPS_IN_A_ROW;
  const shown = cut ? chips.slice(1 - CHIPS_IN_A_ROW) : chips;
  const places = shown.length + (cut ? 1 : 0);
  const size = beside ? "h-8 w-9" : "h-10 w-10";
  return (
    <div className="flex min-w-0 grow gap-1" style={beside ? { flexBasis: places * CHIP_MIN + (places - 1) * 4 } : undefined}>
      {cut && <span className={`flex min-w-0 items-center justify-center text-lg text-phone-line ${size}`}>…</span>}
      {shown.map((chip, index) => (
        <span
          key={index}
          data-role="phone-ball"
          className={`flex min-w-0 items-center justify-center whitespace-nowrap rounded-sm font-phone text-[17px] font-semibold ${size} ${CHIP_CLASS[chip.tone]}`}
          style={FIGURES}
        >
          {chip.text}
        </span>
      ))}
    </div>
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
}

export function InningsBoard({ board, fit, players, covered }: BoardProps): ReactNode {
  const joined = fit.linesJoined && board.lines.length > 1;
  const lines = joined ? [board.lines.join(" · ")] : board.lines;
  const strip = fit.strip === "off" ? null : board.strip;
  const beside = fit.strip !== "full";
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
        <div className="relative min-w-0">
          <ul className={`min-w-0 ${fit.compact ? "min-h-[72px]" : "min-h-[75px]"}`}>
            {board.people.map((person) => (
              <Person key={person.id} person={person} compact={fit.compact} />
            ))}
          </ul>
          {openPlayers({ players, covered })}
        </div>
      )}
      {beside && (strip !== null || board.notice !== null) && (
        <div className={`flex min-w-0 shrink-0 flex-row-reverse flex-wrap items-center justify-between gap-x-3 ${strip === null ? "min-h-4" : "h-8 overflow-hidden"}`}>
          {board.notice !== null && <Notice text={board.notice} />}
          {strip !== null && <Balls chips={strip.chips} beside />}
        </div>
      )}
      {!beside && (strip !== null || board.notice !== null) && (
        <div className="min-w-0">
          <div className="flex min-h-5 min-w-0 items-start gap-3 text-[12.5px] leading-4 text-phone-line">
            {strip !== null && <span className="shrink-0">{strip.label}</span>}
            {board.notice !== null && <Notice text={board.notice} />}
          </div>
          {strip !== null && <Balls chips={strip.chips} beside={false} />}
        </div>
      )}
    </div>
  );
}
