// Groups 1-2 G5b — the set design's BREAK CARD (tennis, badminton, table tennis, volleyball; mock g2 option A `.bcard`): one card the set
// or game end, the change of ends, the badminton interval or a timeout raises, held `BREAK_CARD_HOLD_MS`, then the break's sponsor after it
// (R11: the sequencer's `breakOrder` puts the card first; a card and that break's sponsor are never on air together).
//
//   caption ─ the break's own name and the set or game it is in    END OF SET 1 · CHANGE OF ENDS, SET 2 · TIMEOUT, GAME 3  CALLED BY E. MARSH
//   title ─── HARBOUR HAWKS  1 – 0  RIVERSIDE ROYALS               (R37: a team in full, a person initial + surname; a long pair wraps)
//   cells ─── SET 1 25 – 21 │ TO PLAY SET 2                         (`break-rows.ts`: every figure the engine's)
//
// THE CARD'S WORDS ARE ITS OWN (`break-rows.ts`): the break KIND rides the moment (`OverlayMoment.breakCard`), the figures are the summary's
// (a ROW field), so the title never moves when the loader falls back or the next rally is scored. A card whose set table the wire does not
// carry draws the producer's headline word (`overlay.break.<kind>`) and the model's own figures. The card sits where the corner leaves it
// free — below a top box, above a bottom one (`set-cards.css`).
//
// Hookless: the phase arrives as `frame.phase`, reduced motion as the design root's one class. The one stateful piece is the names' FIT
// (R23: the box grows, then the text shrinks to 75 %, then an ellipsis cuts): cricket's own `Fit`, a child the hookless card renders.
import type { CSSProperties, ReactNode } from "react";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { cellRowsOf } from "../clock-goal/break-card";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import { setCardOf } from "./break-rows";

/** Both sides' names together run past this many code points → the title takes TWO lines, one side per line with its score at the line's
 *  end. The set card is 1050 wide (the clock-and-goal card 1200 with 32); the one-line form must hold both names, the figures and the gaps. */
export const SET_TWO_LINE_NAMES_CHARS = 30;

/** More cells than this wrap onto TWO rows: the widest figure (`25 – 23`, `13 – 11`) and label (`SET 5, LIVE`) must fit a 1050 px card's cell
 *  at the 30 px label floor (`cards-fit.test.tsx` measures it with the house face in every locale). */
export const SET_MAX_CELLS_PER_ROW = 4;

export function SetBreakCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, model } = frame;
  if (onAir?.kind !== "break-card") return null;
  const moment = onAir.moment;
  const card = moment.breakCard;
  if (card === undefined) return null;
  const view = setCardOf(frame, card, moment);
  const title = view?.title ?? moment.headline;
  const [home, away] = model.sides;
  const names: [string, string] = [sideName(home), sideName(away)];
  const scores: [string, string] = view?.score ?? [home.big, away.big];
  const two = Array.from(names[0]).length + Array.from(names[1]).length > SET_TWO_LINE_NAMES_CHARS;
  return (
    <div
      data-testid="ovl-break-card"
      data-kind={card.kind}
      data-size={card.size}
      data-phase={phase}
      data-seq={moment.seq}
      className={`st-bc st-bc--${phase}`}
      style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      <div className="st-bc-head">
        <small className={view?.by === undefined ? "st-bc-caption" : "st-bc-caption st-bc-caption--by"}>
          <span data-testid="ovl-break-title">{title}</span>
          {view?.by === undefined ? null : (
            // A timeout names the side that called it, the name a fitted text (R23) between the dictionary's own words around it.
            <span data-testid="ovl-break-by" className="st-bc-by">
              {view.by.before === "" ? null : <span>{view.by.before}</span>}
              <Fit className="st-bc-by-name" testId="ovl-break-by-side">
                {view.by.name}
              </Fit>
              {view.by.after === "" ? null : <span>{view.by.after}</span>}
            </span>
          )}
        </small>
        {two ? (
          <h3 data-testid="ovl-break-teams" data-lines="2" className="st-bc-teams st-bc-teams--two">
            {([0, 1] as const).map((i) => (
              <span key={i} className="st-bc-row">
                <Fit className="st-bc-name" testId={`ovl-break-side-${i}`}>
                  {names[i]}
                </Fit>
                <b data-testid={`ovl-break-score-${i}`}>{scores[i]}</b>
              </span>
            ))}
          </h3>
        ) : (
          <h3 data-testid="ovl-break-teams" data-lines="1" className="st-bc-teams">
            <Fit className="st-bc-name" testId="ovl-break-side-0">
              {names[0]}
            </Fit>
            <b data-testid="ovl-break-score-0">{scores[0]}</b>
            <i aria-hidden="true">–</i>
            <b data-testid="ovl-break-score-1">{scores[1]}</b>
            <Fit className="st-bc-name" testId="ovl-break-side-1">
              {names[1]}
            </Fit>
          </h3>
        )}
      </div>
      {cellRowsOf(view?.cells ?? [], SET_MAX_CELLS_PER_ROW).map((row, r) => (
        <div key={r} data-testid="ovl-break-cell-row" className="st-bc-cells" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
          {row.cells.map((c) => (
            <div key={c.id} data-testid="ovl-break-cell" data-cell={c.id} className="st-bc-cell">
              <span className="st-bc-cell-label">{c.label}</span>
              {/* A server's name is a fitted text (R23): a pair reads both partners; every other value is a figure or a unit word. */}
              {c.id === "serving" ? (
                <Fit className="st-bc-cell-value" testId="ovl-break-serving">
                  {c.value}
                </Fit>
              ) : (
                <b className="st-bc-cell-value">{c.value}</b>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
