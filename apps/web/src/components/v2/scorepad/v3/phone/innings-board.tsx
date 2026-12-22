"use client";

// The board of a sport that scores one side at a time: the side, its score, a line or two about the match, the people in play and
// the last few balls. It draws plain data and knows no rule. Every height here is counted in fit-board.ts, which decides what is
// left out on a short screen: change one and change the other.
import type { ReactNode } from "react";
import type { BoardFit } from "./fit-board";
import type { PhoneChip, PhoneInningsBoard, PhonePerson } from "./types";

const FIGURES = { fontVariantNumeric: "tabular-nums" } as const;

/** Seven 36px chips fit one row of the narrowest phone. A longer over keeps its last six, with an ellipsis in the first place. */
const CHIPS_IN_A_ROW = 7;

const CHIP_CLASS: Record<PhoneChip["tone"], string> = {
  dot: "pad-board-2 pad-ink-70",
  run: "pad-board-2 pad-ink",
  boundary: "bg-violet-600 text-white",
  extra: "bg-amber-200 text-slate-900",
  wicket: "bg-red-600 text-white",
};

function Person({ person }: { person: PhonePerson }): ReactNode {
  const on = person.mark === "on";
  return (
    <li aria-current={on ? "true" : undefined} className={`flex h-6 min-w-0 items-center gap-2 text-[15px] leading-6 ${on ? "font-semibold" : "pad-ink-80"}`}>
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${on ? "pad-led-dot" : ""}`} />
      <span className="min-w-0 flex-1 truncate">{person.name}</span>
      <span className="shrink-0" style={FIGURES}>
        {person.figures}
      </span>
    </li>
  );
}

function Balls({ chips }: { chips: readonly PhoneChip[] }): ReactNode {
  const cut = chips.length > CHIPS_IN_A_ROW;
  return (
    <div className="flex h-9 gap-1">
      {cut && <span className="pad-ink-70 flex w-9 shrink-0 items-center justify-center text-lg">…</span>}
      {(cut ? chips.slice(1 - CHIPS_IN_A_ROW) : chips).map((chip, index) => (
        <span key={index} data-role="phone-ball" className={`flex h-9 min-w-9 shrink-0 items-center justify-center rounded-lg px-1 text-sm font-bold ${CHIP_CLASS[chip.tone]}`} style={FIGURES}>
          {chip.text}
        </span>
      ))}
    </div>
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
      className="absolute inset-0 rounded-lg active:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime-400"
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
  const strip = fit.strip ? board.strip : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col px-3 py-1.5" style={{ gap: fit.gap }}>
      <div className="relative min-w-0">
        <p className="app-display pad-ink-80 h-[22px] truncate text-[15px] font-semibold leading-[22px]">{board.title}</p>
        <p className={`flex min-w-0 items-baseline gap-2 ${fit.compact ? "h-10 leading-10" : "h-14 leading-[56px]"}`} style={FIGURES}>
          <span className={`app-display pad-led shrink-0 font-bold ${fit.compact ? "text-[38px]" : "text-[54px]"}`}>{board.big}</span>
          <span className="min-w-0 truncate text-lg font-semibold">{board.bigNote}</span>
        </p>
        {lines.map((line, index) => (
          <p key={index} data-role="phone-board-line" className={`h-5 truncate leading-5 ${joined ? "text-xs" : "text-sm"} ${index === 0 ? "font-semibold" : "pad-ink-80"}`} style={FIGURES}>
            {line}
          </p>
        ))}
        {openPlayers({ players, covered })}
      </div>
      {/* Room for three even while one is missing, so the strip under them stays where it is. */}
      {board.people.length > 0 && (
        <div className="relative min-w-0">
          <ul className="min-h-[72px] min-w-0">
            {board.people.map((person) => (
              <Person key={person.id} person={person} />
            ))}
          </ul>
          {openPlayers({ players, covered })}
        </div>
      )}
      {(strip !== null || board.notice !== null) && (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-h-5 min-w-0 items-center gap-3 text-xs leading-4">
            {strip !== null && <span className="pad-ink-70 shrink-0 font-medium">{strip.label}</span>}
            {board.notice !== null && (
              <span data-role="phone-board-notice" className="line-clamp-2 min-w-0 break-words font-bold">
                {board.notice}
              </span>
            )}
          </div>
          {strip !== null && <Balls chips={strip.chips} />}
        </div>
      )}
    </div>
  );
}
