// The extra games of a drawn online knockout, for the spectators (approved mockup ktb01, section 6): the match's score stays drawn, the line
// under it says who won the match and how, and its games are listed with the clock each was played at. Hookless and `t`-driven, as
// watch-parts.tsx is, and read from the public doc alone: nothing here says why a board is with the organiser.
import type { PublicTiebreak, PublicTiebreakGame } from "@/server/external-play/public-view";
import type { RoomT } from "../match-room/room-copy";
import { methodWord } from "./watch-parts";

type Names = { home: string; away: string };

/** A game of the match by its place in it: "Game 1", then "Extra game 1". */
export const gameName = (no: number, t: RoomT): string =>
  no === 1 ? t("externalPlay.extra.mainGame", { n: 1 }) : t("externalPlay.extra.gameN", { n: no - 1 });

/** What the organiser has to decide, in the match's own story, or the plain line when the public has none. */
export const undecidedKey = (tiebreak: PublicTiebreak): string =>
  tiebreak.undecided === "all_drawn"
    ? "externalPlay.extra.allDrawn"
    : tiebreak.undecided === "none_ready"
      ? "externalPlay.extra.noneReady"
      : "externalPlay.needsOrganiser";

function wonLine(tiebreak: PublicTiebreak, winner: "home" | "away", names: Names, t: RoomT): string {
  const name = names[winner];
  if (tiebreak.by === "game") return t("externalPlay.watch.extra.won", { name });
  if (tiebreak.by === "ready") return t("externalPlay.watch.extra.wentThrough", { name, other: names[winner === "home" ? "away" : "home"] });
  return t("externalPlay.watch.result.won", { name });
}

/** The finished header of a match its extra games decided: the players and the drawn score, White of the board on screen first, as the score
 *  is written; the winner under it. How ONE game ended is the list's to say. On a phone the score stands above the two names, so a long name
 *  has half the width and not a third. */
export function WatchTiebreakResult({
  tiebreak,
  winner,
  score,
  whiteSide,
  names,
  t,
}: {
  tiebreak: PublicTiebreak;
  winner: "home" | "away";
  score: string;
  whiteSide: "home" | "away" | null;
  names: Names;
  t: RoomT;
}) {
  const [first, second] = whiteSide === "away" ? [names.away, names.home] : [names.home, names.away];
  return (
    <div
      data-testid="watch-result"
      data-kind="win"
      data-by={tiebreak.by}
      className="flex min-w-0 flex-col gap-2 rounded-xl bg-[#2e1065] px-4 py-3 text-center text-white"
    >
      <p
        data-testid="watch-score"
        className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1 text-sm leading-snug text-[#ddd3f7] max-md:grid-cols-2"
      >
        <span className="min-w-0 text-right [overflow-wrap:anywhere]">{first}</span>
        <span className="font-display text-[32px] font-bold leading-none tabular-nums text-white max-md:order-first max-md:col-span-2">{score}</span>
        <span className="min-w-0 text-left [overflow-wrap:anywhere]">{second}</span>
      </p>
      <h3 data-testid="watch-tiebreak-line" className="m-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]">
        {wonLine(tiebreak, winner, names, t)}
      </h3>
    </div>
  );
}

/** The match's games in playing order. `gameNo`: the game the match is on - a push can be ahead of the list. `across`: side by side from md,
 *  for the full width under a finished match's header. A row that is too narrow for its two parts puts the result under the game's name: a
 *  name of any length, in any language, is never drawn over the game's own words. */
export function WatchGames({ tiebreak, gameNo, names, across, t }: { tiebreak: PublicTiebreak; gameNo: number; names: Names; across: boolean; t: RoomT }) {
  if (tiebreak.games.length === 0) return null;
  const current = tiebreak.state === "playing" ? gameNo : null;
  return (
    <div data-testid="watch-games" className="min-w-0 rounded-[14px] border border-[#e7e3f3] bg-white px-4 py-3">
      <h3 className="m-0 text-xs font-semibold uppercase tracking-[0.06em] text-[#6b5b8a]">{t("matchDay.extra.word")}</h3>
      <ol
        className={`m-0 mt-1 list-none divide-y divide-[#e7e3f3] p-0 ${across ? "md:grid md:auto-cols-fr md:grid-flow-col md:gap-x-4 md:divide-x md:divide-y-0" : ""}`}
      >
        {tiebreak.games.map((g, i) => {
          const method = methodWord(g.method, t);
          return (
            <li
              key={g.no}
              data-game={g.no}
              className={`flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 ${across && i > 0 ? "md:pl-4" : ""}`}
            >
              <span className="flex max-w-full shrink-0 flex-col">
                <span className="text-sm font-semibold text-[#2e1065]">{gameName(g.no, t)}</span>
                <span className="text-[13px] tabular-nums text-[#6b5b8a]">{[g.clock, method].filter(Boolean).join(", ")}</span>
              </span>
              {g.no === current ? (
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#f3effc] px-2.5 py-1 text-xs font-semibold text-[#4a3a6b]">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-red-600 motion-safe:animate-pulse" />
                  {t("chip.live")}
                </span>
              ) : (
                <span className="min-w-0 text-sm font-semibold tabular-nums text-[#2e1065] [overflow-wrap:anywhere]">{ended(g, names, t)}</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A game that is over: who won it, the drawn score, or that it has no result. */
function ended(g: PublicTiebreakGame, names: Names, t: RoomT): string {
  if (g.winner !== null) return t("externalPlay.watch.result.won", { name: names[g.winner] });
  return g.score ?? t("externalPlay.watch.result.noResult");
}
