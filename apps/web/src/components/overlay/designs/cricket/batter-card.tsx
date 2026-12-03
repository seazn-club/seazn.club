// Per-sport overlay T6b (slice 1) — the batter card (spec §6.3, mock v4 frame 5): AT THE CREASE, the batter who has just
// walked in, his runs (balls) and FOURS · SIXES · STRIKE RATE · P'SHIP.
//
// P3: the card names its batter by his ORDER (`moment.batterOrder`, the engine's `BattingLine.order` — his arrival position
// in the innings), never by his place at the crease: once he has crossed he is the SECOND of the pair, and the card of a
// batter who has been dismissed since is no card at all. The line is read from the cricket FACE (R40), so a read on which
// the cricket source fell back keeps the card on air. No line for that order, or a line the engine gave no name — nothing
// is drawn, never an empty box. A statistic the engine cannot state is a cell that is not built.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";
import { drawnName } from "../shared/names";
import { Cell, CellValue, CardShell, Kicker, momentKeyOf } from "./card-parts";

export function CricketBatterCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg } = frame;
  if (onAir?.kind !== "batter-card") return null;
  const moment = onAir.moment;
  const crease = frame.faces.cricket?.cricketLive ?? null;
  if (crease === null || moment.batterOrder === undefined) return null;
  const batter = crease.batters.find((b) => b.order === moment.batterOrder);
  if (batter === undefined) return null;
  const name = drawnName(batter);
  if (name === "") return null;

  const cells: ReactNode[] = [];
  const next = (): number => cells.length;
  if (batter.fours !== null) {
    cells.push(
      <Cell key="fours" id="fours" index={next()} label={msg("overlay.cricket.fours")}>
        <CellValue>{String(batter.fours)}</CellValue>
      </Cell>,
    );
  }
  if (batter.sixes !== null) {
    cells.push(
      <Cell key="sixes" id="sixes" index={next()} label={msg("overlay.cricket.sixes")}>
        <CellValue>{String(batter.sixes)}</CellValue>
      </Cell>,
    );
  }
  if (batter.strikeRate !== null) {
    cells.push(
      <Cell key="strikeRate" id="strikeRate" index={next()} label={msg("overlay.cricket.strikeRate")}>
        <CellValue>{batter.strikeRate.toFixed(1)}</CellValue>
      </Cell>,
    );
  }
  if (crease.partnership !== null) {
    cells.push(
      <Cell key="partnership" id="partnership" index={next()} label={msg("overlay.cricket.partnership")}>
        <CellValue>{`${crease.partnership.runs} (${crease.partnership.balls})`}</CellValue>
      </Cell>,
    );
  }

  return (
    <CardShell key={momentKeyOf(moment)} testId="cricket-batter-card" look="batter" moment={moment} phase={phase}>
      <div className="cx-ch">
        <div className="cx-hd">
          <Kicker>{msg("overlay.cricket.atTheCrease")}</Kicker>
          <Fit className="cx-card-name" testId="cricket-card-name">
            {name}
          </Fit>
        </div>
        <div className="cx-bigs">
          <b data-testid="cricket-card-runs">{batter.runs}</b>
          <span data-testid="cricket-card-balls">{`(${batter.balls})`}</span>
        </div>
      </div>
      {cells.length > 0 ? <div className="cx-cells cx-cells--row">{cells}</div> : null}
    </CardShell>
  );
}
