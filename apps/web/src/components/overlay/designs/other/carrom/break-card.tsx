// Per-sport overlay group 3 H9 - the carrom BREAK CARDS (K13 board end, K14 game end; mock `g3o29e05` `.bcard`, the set design's card with this design's words): one
// card the board or the game a break closed raises, held `BREAK_CARD_HOLD_MS`, then the break's sponsor after it (R11: the sequencer's `breakOrder` puts the card first; a
// card and that break's sponsor are never on air together).
//
//   K13  END OF BOARD 5  .  PRIYA RAMAN  18 - 9  TOBIAH LINDQVIST  .  [BOARD 5  P. RAMAN +4] [GAME 2  18 - 9] [BREAKS NEXT  T. LINDQVIST]
//   K14  END OF GAME 2   .  PRIYA RAMAN   1 - 1  TOBIAH LINDQVIST  .  [GAME 1  25 - 11] [GAME 2  19 - 25] [TO PLAY  GAME 3]
//
// WHERE EACH FACT COMES FROM - the engine's own, folded and projected; this file counts nothing the wire does not hold, and it names no break kind beyond the two the engine
// declares for carrom (`OTHER_BREAK_CARDS`, held to `naturalBreaks` by `break-mapping.test.ts`):
//   - the break KIND is the card's own payload (`OverlayMoment.breakCard.kind`), never read from the open game, which moves on while the card is held;
//   - the BOARD and the GAME the card closes are the OPENER event's own (`derived.carromBoard`, `derived.carromGame`: event-accurate, found by the moment's seq like every
//     window-sourced fact) - never `facts.board` / `facts.game`, which name the board IN PLAY and so move the moment the next board is banked;
//   - the figure between the names on a board end is the open game's points (`carromFactsOf(...).live`), the same game the board closed; on a game end it is the games WON
//     after the close (`carromGame.games`); each finished game's own points are `detail.games`' (a ROW field the loader's fallbacks never touch);
//   - the next breaker is `detail.breaker` (the engine: who breaks the board now to be played, live only). A fold-sourced fact: on a fold fallback, or once the open game is no
//     longer the one the card closed, the cell is OMITTED rather than drawn wrong (the accepted G4b degradation, the same one the set card takes for its server).
//   - an event the window no longer holds (or one that opened no board / game of its own) draws the break's own headline word and the model's own figures, never an invented number.
// A game end for the game that decided the match is never drawn: the engine opens no break on the event that ends the match, so a moment that says otherwise is not a card.
//
// The card's words are dictionary keys that are LITERALS (the gate scans for them; a template would excuse a prefix). The names are `sideName` (R37: a team in full, a person
// initial + surname, a pair each partner) and a fitted text (R23: the box grows, then the text shrinks to 75 %, then an ellipsis cuts).
//
// Hookless: the phase arrives as `frame.phase`, reduced motion as the design root's one class.
import type { CSSProperties, ReactNode } from "react";
import { carromFactsOf } from "@/lib/overlay-board-facts";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_MOMENT_FOLD_MS } from "../../../moment-timing";
import { cellRowsOf } from "../../clock-goal/break-card";
import type { StatCell } from "../../clock-goal/break-rows";
import { eventOfMoment } from "../../clock-goal/moments";
import { Fit } from "../../cricket/fit";
import { sideName } from "../../shared/names";
import type { OverlayFrame } from "../../types";

/** Both sides' names together run past this many code points -> the title takes TWO lines, one side per line with its figure at the line's end. The card is 1050 wide,
 *  the same as the set design's and the toss card: the one-line form must hold both names, the figures and the gaps. */
export const CARROM_TWO_LINE_NAMES_CHARS = 30;

/** More cells than this wrap onto TWO rows (a best-of-five game end lists four finished games and the one to play). */
export const CARROM_MAX_CELLS_PER_ROW = 4;

/** The card's facts as its payload carries them (`OverlayMoment.breakCard`). */
export interface CarromCardFacts {
  kind: string;
}

export interface CarromCardView {
  /** The caption over the sides: the break's own name and the board or game it closes. */
  title: string;
  /** The figure between the two names, home then away (the open game's points on a board end; the games won on a game end). */
  score: [string, string];
  cells: StatCell[];
}

const pair = (home: number, away: number): string => `${home} – ${away}`;

/**
 * The card for `card` over `frame`, or null when the frame holds no fact of the break (the opener left the window, the opener closed nothing, a wire with no summary): the caller
 * then draws the break's own headline word with the model's own figures. A game end for a game that decided the match is null too: the engine opens no break on that event.
 */
export function carromCardOf(frame: OverlayFrame, card: CarromCardFacts, moment?: OverlayMoment): CarromCardView | null {
  const { live, msg, model } = frame;
  if (moment === undefined) return null;
  const derived = eventOfMoment(frame, moment)?.derived;
  const facts = carromFactsOf(live.summary, live);
  switch (card.kind) {
    case "board_end": {
      const board = derived?.carromBoard;
      if (board === undefined) return null;
      const winner = model.sides[board.side];
      if (winner === undefined) return null;
      const cells: StatCell[] = [{ id: "board", label: msg("overlay.moment.board", { n: board.board }), value: `+${board.points} ${sideName(winner)}` }];
      // The open game's points: only while the open game is the one the board belongs to (a later game opening moves them on to the next game's).
      const open = facts.live !== null && facts.game === board.game ? facts.live : null;
      if (open !== null) cells.push({ id: "live", label: msg("overlay.header.game", { n: board.game }), value: pair(open.home, open.away) });
      const next = facts.breaker === null || facts.game !== board.game ? undefined : model.sides[facts.breaker];
      if (next !== undefined) cells.push({ id: "breaker", label: msg("overlay.carrom.breaksNext"), value: sideName(next) });
      return { title: msg("overlay.break.endOfBoardN", { n: board.board }), score: open === null ? [model.sides[0].big, model.sides[1].big] : [String(open.home), String(open.away)], cells };
    }
    case "game_end": {
      const closed = derived?.carromGame;
      if (closed === undefined || closed.matchOver) return null;
      // Every game before the closed one is finished, ledger order: a table that is shorter than that is one this card does not understand.
      const before = facts.games.slice(0, closed.game - 1);
      if (before.length !== closed.game - 1) return null;
      const cells: StatCell[] = before.map((g, i) => ({ id: `game:${i + 1}`, label: msg("overlay.header.game", { n: i + 1 }), value: pair(g.home, g.away) }));
      cells.push({ id: `game:${closed.game}`, label: msg("overlay.header.game", { n: closed.game }), value: pair(closed.score[0], closed.score[1]) });
      cells.push({ id: "toPlay", label: msg("overlay.box.toPlay"), value: msg("overlay.header.game", { n: closed.game + 1 }) });
      return { title: msg("overlay.break.endOfGameN", { n: closed.game }), score: [String(closed.games[0]), String(closed.games[1])], cells };
    }
    default:
      return null;
  }
}

export function CarromBreakCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, model } = frame;
  if (onAir?.kind !== "break-card") return null;
  const moment = onAir.moment;
  const card = moment.breakCard;
  if (card === undefined) return null;
  const view = carromCardOf(frame, card, moment);
  const title = view?.title ?? moment.headline;
  const [home, away] = model.sides;
  const names: [string, string] = [sideName(home), sideName(away)];
  const scores: [string, string] = view?.score ?? [home.big, away.big];
  const two = Array.from(names[0]).length + Array.from(names[1]).length > CARROM_TWO_LINE_NAMES_CHARS;
  return (
    <div
      data-testid="ovl-break-card"
      data-kind={card.kind}
      data-size={card.size}
      data-phase={phase}
      data-seq={moment.seq}
      className={`ot-bc ot-bc--${phase}`}
      style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      <div className="ot-bc-head">
        <small className="ot-bc-caption">
          <span data-testid="ovl-break-title">{title}</span>
        </small>
        {two ? (
          <h3 data-testid="ovl-break-teams" data-lines="2" className="ot-bc-teams ot-bc-teams--two">
            {([0, 1] as const).map((i) => (
              <span key={i} className="ot-bc-row">
                <Fit className="ot-bc-name" testId={`ovl-break-side-${i}`}>
                  {names[i]}
                </Fit>
                <b data-testid={`ovl-break-score-${i}`}>{scores[i]}</b>
              </span>
            ))}
          </h3>
        ) : (
          <h3 data-testid="ovl-break-teams" data-lines="1" className="ot-bc-teams">
            <Fit className="ot-bc-name" testId="ovl-break-side-0">
              {names[0]}
            </Fit>
            <b data-testid="ovl-break-score-0">{scores[0]}</b>
            <i aria-hidden="true">{"–"}</i>
            <b data-testid="ovl-break-score-1">{scores[1]}</b>
            <Fit className="ot-bc-name" testId="ovl-break-side-1">
              {names[1]}
            </Fit>
          </h3>
        )}
      </div>
      {cellRowsOf(view?.cells ?? [], CARROM_MAX_CELLS_PER_ROW).map((row, r) => (
        <div key={r} data-testid="ovl-break-cell-row" className="ot-bc-cells" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
          {row.cells.map((c) => (
            <div key={c.id} data-testid="ovl-break-cell" data-cell={c.id} className="ot-bc-cell">
              <span className="ot-bc-cell-label">{c.label}</span>
              <Fit className="ot-bc-cell-value" testId={`ovl-break-cell-value-${c.id}`}>
                {c.value}
              </Fit>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
