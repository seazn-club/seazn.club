// Groups 1-2 G4b — the clock-and-goal BREAK CARD (football, hockey, ice hockey; mock v2 option A `.bcard`): one card the half-time,
// quarter, period, full-time, extra-time or shoot-out whistle raises, held `BREAK_CARD_HOLD_MS`, then the break's sponsor after it
// (R11: the sequencer's `breakOrder` puts the card first; a card and that break's sponsor are never on air together).
//
//   caption ─ the break's own name, then what follows it   HALF-TIME · END OF QUARTER 2     EXTRA TIME NEXT
//   title ─── HARBOUR HAWKS  2 – 0  RIVERSIDE ROYALS   (R37: a team in full; a long pair wraps one side per line)
//   cells ─── GOALS 2 – 0 │ YELLOW CARDS 1 – 1 │ RED CARDS 0 – 1
//
// THE CAPTION IS THE CARD'S OWN (`break-title.ts`): the break kind and the phases it closed and opened ride the moment
// (`OverlayMoment.breakCard`), so the title never moves when `intermission` goes null at the second half's first tick or the fold
// falls back. A card whose phases the wire did not carry draws the producer's headline word instead. The sides' names and the score are
// the model's (row fields); the cells are `break-rows.ts`'s.
//
// Hookless: the phase arrives as `frame.phase`, reduced motion as the design root's one class. The one stateful piece is the names' FIT
// (R23: the box grows, then the text shrinks to 75 %, then an ellipsis cuts): cricket's own `Fit` (`../cricket/fit.tsx`), a child the hookless
// card renders, never a copy of it.
import type { CSSProperties, ReactNode } from "react";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import { breakTitleOf } from "./break-title";
import { statCellsOf } from "./break-rows";

/** Both sides' names together run past this many code points → the title takes TWO lines, one side per line with its score at the
 *  line's end (mock `.bcard.lx h3.two`). The one-line form holds `HARBOUR HAWKS 2 – 0 RIVERSIDE ROYALS` (31) with room to spare in
 *  the 1200 px card at its 60 px title; past it a single line would ellipsis a name the second line can still show. */
export const TWO_LINE_NAMES_CHARS = 32;

/** A card with more cells than this wraps onto TWO rows (`cellRowsOf`): five is the most a 1200 px card holds at the 30 px label floor and
 *  the widest label the dictionaries carry (190 px of content per 240 px cell); ice hockey's overtime-to-shoot-out break reaches seven
 *  (four periods, penalty minutes, shots, attempts). */
export const MAX_CELLS_PER_ROW = 5;

/** The card's cells split into rows of equal width: one row up to `max` (default `MAX_CELLS_PER_ROW`; the set design's narrower card passes
 *  its own, G5b), else two rows of `ceil(n / 2)` columns (the last row short, its cells in the same columns as the row above). Pure; an
 *  empty card has no rows. */
export function cellRowsOf<T>(cells: readonly T[], max: number = MAX_CELLS_PER_ROW): { cols: number; cells: T[] }[] {
  if (cells.length === 0) return [];
  const cols = cells.length <= max ? cells.length : Math.ceil(cells.length / 2);
  const rows: { cols: number; cells: T[] }[] = [];
  for (let i = 0; i < cells.length; i += cols) rows.push({ cols, cells: cells.slice(i, i + cols) });
  return rows;
}

export function ClockGoalBreakCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, model, msg } = frame;
  if (onAir?.kind !== "break-card") return null;
  const moment = onAir.moment;
  const card = moment.breakCard;
  if (card === undefined) return null;
  const title = breakTitleOf(card, frame.sportKey, msg);
  const cells = statCellsOf(frame, card);
  const [home, away] = model.sides;
  const names: [string, string] = [sideName(home), sideName(away)];
  const two = Array.from(names[0]).length + Array.from(names[1]).length > TWO_LINE_NAMES_CHARS;
  return (
    <div
      data-testid="ovl-break-card"
      data-kind={card.kind}
      data-size={card.size}
      data-phase={phase}
      data-seq={moment.seq}
      className={`cg-bc cg-bc--${phase}`}
      style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      <div className="cg-bc-head">
        <small className="cg-bc-caption">
          <span data-testid="ovl-break-title" className="cg-bc-title">
            {title?.title ?? moment.headline}
          </span>
          {title?.next != null ? (
            <>
              <span className="cg-bc-sep" aria-hidden="true">
                {" · "}
              </span>
              <span data-testid="ovl-break-next" className="cg-bc-next">
                {title.next}
              </span>
            </>
          ) : null}
        </small>
        {two ? (
          <h3 data-testid="ovl-break-teams" data-lines="2" className="cg-bc-teams cg-bc-teams--two">
            {([0, 1] as const).map((i) => (
              <span key={i} className="cg-bc-row">
                <Fit className="cg-bc-name" testId={`ovl-break-side-${i}`}>
                  {names[i]}
                </Fit>
                <b data-testid={`ovl-break-score-${i}`}>{model.sides[i].big}</b>
              </span>
            ))}
          </h3>
        ) : (
          <h3 data-testid="ovl-break-teams" data-lines="1" className="cg-bc-teams">
            <Fit className="cg-bc-name" testId="ovl-break-side-0">
              {names[0]}
            </Fit>
            <b data-testid="ovl-break-score-0">{home.big}</b>
            <i aria-hidden="true">–</i>
            <b data-testid="ovl-break-score-1">{away.big}</b>
            <Fit className="cg-bc-name cg-bc-name--away" testId="ovl-break-side-1">
              {names[1]}
            </Fit>
          </h3>
        )}
      </div>
      {cellRowsOf(cells).map((row, r) => (
        <div key={r} data-testid="ovl-break-cell-row" className="cg-bc-cells" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
          {row.cells.map((c) => (
            <div key={c.id} data-testid="ovl-break-cell" data-cell={c.id} className="cg-bc-cell">
              <span className="cg-bc-cell-label">{c.label}</span>
              <b className="cg-bc-cell-value">{c.value}</b>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
