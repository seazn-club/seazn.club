// Game over (canvas "GameOver"): the clocks muted, the final board, a dark
// result card — "You won" / "Checkmate · 1–0" / "The result is on the
// fixture." — then Back to fixture and Standings.
//
// The result comes from OUR record (boardgame.result via the room usecase),
// never from the board: a game Lichess says is over but that reconcile has
// not yet written shows "Game over" and that the result is on its way.
import Link from "next/link";
import { BoardgameMethod } from "@seazn/engine/sports/boardgame";
import type { RoomResult, RoomSnapshot } from "./room-snapshot";
import { firstName, type RoomT } from "./room-copy";
import { ExtraGameList } from "./extra-game-card";

const METHODS: ReadonlySet<string> = new Set(BoardgameMethod.options);

export function resultHeadline(result: RoomResult | null, t: RoomT, opponentName: string): string {
  if (result === null) return t("externalPlay.room.over.title");
  if (result.outcome === "won") return t("externalPlay.room.over.won");
  if (result.outcome === "lost") return t("externalPlay.room.over.lost");
  // A double forfeit is the engine's no_result: nobody played (review I7).
  if (result.outcome === "no_result") return t("externalPlay.room.over.noResult");
  // M-1: a level knockout game the organiser settled — who goes through is the news, not the draw.
  if (result.through === "me") return t("externalPlay.room.over.throughMe");
  if (result.through === "opponent") return t("externalPlay.room.over.throughOpponent", { name: firstName(opponentName) });
  return t("externalPlay.room.over.draw");
}

/** The headline of a match that went to extra games: who won the MATCH and how, or why the organiser is asked. */
export function extraHeadline(snap: Pick<RoomSnapshot, "result" | "extra" | "opponent" | "serverNow">, t: RoomT): string {
  const { result, extra } = snap;
  const name = firstName(snap.opponent.name);
  if (extra === null) return resultHeadline(result, t, snap.opponent.name);
  if (result !== null) {
    // A level match the organiser settled is still recorded as the draw it was; `through` says who they chose.
    const won = result.outcome === "won" || result.through === "me";
    if (!won && result.outcome !== "lost" && result.through === undefined) return resultHeadline(result, t, snap.opponent.name);
    if (extra.decidedBy === "game") return won ? t("externalPlay.extra.won") : t("externalPlay.extra.lost", { name });
    if (extra.decidedBy === "ready") return t(won ? "externalPlay.extra.wonReady" : "externalPlay.extra.lostReady", { name });
    return t(won ? "externalPlay.room.over.won" : "externalPlay.room.over.lost");
  }
  if (extra.state !== "organiser") return t("externalPlay.room.over.title");
  const why = whyOrganiser(extra, snap.serverNow);
  return why === null ? t("externalPlay.room.state.held.title") : t(`externalPlay.extra.${why}`);
}

/** Why the match waits for the organiser, as far as the room can tell: it is not told why a board is held. Every game played and drawn
 *  is one reason; neither player ready, no game of this number, and the time gone is the other. */
function whyOrganiser(extra: NonNullable<RoomSnapshot["extra"]>, serverNow: string): "allDrawn" | "noneReady" | null {
  if (extra.games.length === 1 + extra.of && extra.games.every((g) => g.outcome === "draw")) return "allDrawn";
  const played = extra.games.some((g) => g.no === extra.gameNo);
  const timeWasUp = Date.parse(serverNow) >= Date.parse(extra.readyBy);
  return !played && !extra.youReady && !extra.opponentReady && timeWasUp ? "noneReady" : null;
}

/** The card's last line: where the result lives, and (M-1) that a settled game was drawn. */
function resultNote(result: RoomResult | null, t: RoomT): string {
  if (result === null) return t("externalPlay.room.over.pending");
  return result.through !== undefined ? t("externalPlay.room.over.settled") : t("externalPlay.room.over.onFixture");
}

/** The same line for a match that went to extra games. A match with the organiser has no result on its way. */
function extraNote(snap: Pick<RoomSnapshot, "result" | "extra" | "serverNow">, t: RoomT): string {
  if (snap.result !== null) return t("externalPlay.room.over.onFixture");
  if (snap.extra?.state !== "organiser") return t("externalPlay.room.over.pending");
  return t(whyOrganiser(snap.extra, snap.serverNow) === null ? "externalPlay.room.state.held.body" : "externalPlay.room.state.closed.body");
}

/** "Checkmate · 1–0"; the score alone when no (known) method was recorded. */
export function resultLine(result: RoomResult, t: RoomT): string {
  return result.method !== null && METHODS.has(result.method)
    ? `${t(`method.${result.method}`)} · ${result.score}`
    : result.score;
}

export function GameOver({
  snap,
  clocks,
  board,
  t,
}: {
  snap: Pick<RoomSnapshot, "result" | "links" | "opponent" | "extra" | "serverNow">;
  clocks: React.ReactNode;
  board: React.ReactNode;
  t: RoomT;
}) {
  const r = snap.result;
  const extra = snap.extra;
  return (
    <div data-testid="room-over" className="flex min-w-0 flex-col gap-3 md:mx-auto md:w-full md:max-w-[560px]">
      {clocks}
      {board}
      <section
        data-testid="room-result"
        data-outcome={r?.outcome ?? "pending"}
        className="flex flex-col gap-1 rounded-xl bg-[#2e1065] px-4 py-3.5 text-white"
      >
        {extra === null ? (
          <>
            <span className="font-display text-[30px] font-bold uppercase tracking-[0.02em]">{resultHeadline(r, t, snap.opponent.name)}</span>
            {r !== null ? <span className="text-sm text-[#ddd3f7]">{resultLine(r, t)}</span> : null}
            <span className="text-xs text-[#c9bdf0]">{resultNote(r, t)}</span>
          </>
        ) : (
          <>
            {/* Whole sentences, so set as such; the games themselves are listed below, with their own results. */}
            <span className="font-display text-[22px] font-bold leading-[1.25] [overflow-wrap:anywhere]">{extraHeadline(snap, t)}</span>
            <span className="text-xs leading-[1.45] text-[#c9bdf0]">{extraNote(snap, t)}</span>
          </>
        )}
      </section>
      {extra === null ? null : <ExtraGameList games={extra.games} t={t} />}
      <div className="grid grid-cols-2 gap-2">
        <Link
          href={snap.links.fixture}
          data-testid="room-back-to-fixture"
          className="flex min-h-11 items-center justify-center rounded-[10px] bg-[#7c3aed] text-[15px] font-semibold text-white no-underline"
        >
          {t("externalPlay.room.backToFixture")}
        </Link>
        <Link
          href={snap.links.standings}
          data-testid="room-standings"
          className="flex min-h-11 items-center justify-center rounded-[10px] border border-[#c9bdf0] bg-white text-[15px] font-semibold text-[#2e1065] no-underline"
        >
          {t("externalPlay.room.standings")}
        </Link>
      </div>
    </div>
  );
}
