"use client";
// The extra games of a drawn online knockout on Match Day's board panel: between two games, which player is ready and how long the other has;
// and, as long as the match has them, the games in order with their clocks and scores. It only says where the match stands. The organiser's way
// to stop it, and the pick that ends it, are the panel's decision (board-decision.tsx).
import type { BoardExtra } from "@/lib/arbiter-view";
import { boardIsOver } from "@/lib/arbiter-view";
import type { Dict } from "@/lib/i18n-constants";
import { presenceMark } from "@/lib/match-day/online";
import type { MatchDayBoardRow } from "@/lib/match-day/types";
import { formatCountdown } from "@/components/public-site/match-room/room-time";
import { CHIP_AMBER, CLOCK_FACE, gameName, MUTED, SOFT, type Fmt } from "../arbiter-flag-cards";
import { Mark } from "./board-row";

export function BoardTiebreak({
  board,
  extra,
  word,
  nowMs,
  f,
  dict,
  className,
}: {
  board: MatchDayBoardRow;
  extra: BoardExtra;
  /** The board's own state word ("Live · move 12"): the game being played says it too. */
  word: string;
  /** The panel's clock; null before it starts. */
  nowMs: number | null;
  f: Fmt;
  dict: Dict;
  className: string;
}) {
  const waiting = board.state.kind === "tie_break";
  const goingOn = waiting || board.state.kind === "starting" || board.state.kind === "live";
  const blackSide = board.whiteSide === "home" ? "away" : "home";
  const nameOf = (side: "home" | "away") => (side === board.whiteSide ? board.white.name : board.black.name);
  const leftMs = extra.readyBy === null || nowMs === null ? 0 : Date.parse(extra.readyBy) - nowMs;
  const notReady = leftMs > 0 ? f.t("matchDay.extra.notReady", { time: formatCountdown(leftMs) }) : f.t("externalPlay.extra.notReady");
  // Only the last game can be without a score: one player was not ready for it or neither was, not started, being played, or, once the match is
  // over, stopped by the organiser. A game that decided the match and is not in its history had a result: it says nothing.
  const wonOnIt = board.state.kind === "result" && board.state.decidedBy === "game";
  const lostUnready = board.state.kind === "result" && board.state.decidedBy === "ready" ? board[board.state.wonBy === "white" ? "black" : "white"].name : null;
  const unscored =
    lostUnready !== null
      ? f.t("matchDay.extra.wasNotReady", { name: lostUnready })
      : extra.owed === "none_ready"
        ? f.t("matchDay.extra.nobodyReady")
        : boardIsOver(board.state)
          ? wonOnIt
            ? null
            : f.t("externalPlay.watch.result.noResult")
          : board.clock === null
            ? f.t("matchDay.extra.notStarted")
            : word;

  return (
    <section aria-label={f.t("matchDay.extra.word")} data-testid="md-board-tiebreak" data-game={extra.gameNo} className={`flex min-w-0 flex-col gap-3 ${className}`}>
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className={CHIP_AMBER}>{f.t("matchDay.extra.word")}</span>
        {goingOn && <span className="min-w-0 text-sm font-semibold text-[#2e1065]">{f.t("externalPlay.extra.playing", { n: extra.gameNo - 1, total: extra.of })}</span>}
      </p>

      {waiting && (
        <ul className="m-0 flex min-w-0 list-none flex-col gap-2 p-0">
          {([board.whiteSide, blackSide] as const).map((side, i) => {
            const ready = side === "home" ? extra.homeReady : extra.awayReady;
            return (
              <li key={side} data-testid="md-tiebreak-player" data-ready={ready} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  <span className={`mr-1.5 text-xs ${MUTED}`}>{f.t(i === 0 ? "arbiter.colour.white" : "arbiter.colour.black")}</span>{" "}
                  <span className="font-semibold text-[#2e1065]">{nameOf(side)}</span>
                  <Mark mark={presenceMark(board, side)} dict={dict} />
                </span>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${ready ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}
                >
                  {ready ? f.t("externalPlay.extra.isReady") : notReady}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <ol className="m-0 flex min-w-0 list-none flex-col p-0">
        {extra.games.map((g) => {
          const says = g.score ?? unscored;
          return (
            <li
              key={g.no}
              data-testid="md-tiebreak-game"
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-[#e7e3f3] py-2 first:border-t-0 first:pt-0 last:pb-0"
            >
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                <span className="mr-1.5 font-semibold text-[#2e1065]">{gameName(g.no, f)}</span>{" "}
                <span className={SOFT}>
                  {g.clock}, {f.t("matchDay.extra.white", { name: nameOf(g.whiteSide) })}
                </span>
              </span>
              {says !== null && <span className={g.score === null ? `max-w-[9rem] text-right text-xs font-semibold ${MUTED}` : `text-sm ${CLOCK_FACE} text-[#2e1065]`}>{says}</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
