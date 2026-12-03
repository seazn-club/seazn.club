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
// Hookless: the phase arrives as `frame.phase`, reduced motion as the design root's one class.
import type { CSSProperties, ReactNode } from "react";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import { breakTitleOf } from "./break-title";
import { statCellsOf } from "./break-rows";

/** Both sides' names together run past this many code points → the title takes TWO lines, one side per line with its score at the
 *  line's end (mock `.bcard.lx h3.two`). The one-line form holds `HARBOUR HAWKS 2 – 0 RIVERSIDE ROYALS` (31) with room to spare in
 *  the 1200 px card at its 60 px title; past it a single line would ellipsis a name the second line can still show. */
export const TWO_LINE_NAMES_CHARS = 32;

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
                <span data-testid={`ovl-break-side-${i}`} className="cg-bc-name">
                  {names[i]}
                </span>
                <b data-testid={`ovl-break-score-${i}`}>{model.sides[i].big}</b>
              </span>
            ))}
          </h3>
        ) : (
          <h3 data-testid="ovl-break-teams" data-lines="1" className="cg-bc-teams">
            <span data-testid="ovl-break-side-0" className="cg-bc-name">
              {names[0]}
            </span>
            <b data-testid="ovl-break-score-0">{home.big}</b>
            <i aria-hidden="true">–</i>
            <b data-testid="ovl-break-score-1">{away.big}</b>
            <span data-testid="ovl-break-side-1" className="cg-bc-name cg-bc-name--away">
              {names[1]}
            </span>
          </h3>
        )}
      </div>
      {cells.length > 0 ? (
        <div className="cg-bc-cells" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>
          {cells.map((c) => (
            <div key={c.id} data-testid="ovl-break-cell" data-cell={c.id} className="cg-bc-cell">
              <span className="cg-bc-cell-label">{c.label}</span>
              <b className="cg-bc-cell-value">{c.value}</b>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
