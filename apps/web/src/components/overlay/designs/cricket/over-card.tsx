// Per-sport overlay T6b (slice 1) — the over card (spec §6.3, mock v4 frame 6 as v5 §5 L3 lays it out: the four figures in
// two columns of two, so the bowler and the batting side get 456 px each instead of 162). END OF OVER, OVER n, the runs
// of the over, its chips, then BOWLER · SCORE and TO WIN (or RUN RATE) · P'SHIP.
//
// WHERE EACH THING COMES FROM:
//   - the over itself — number, runs, chips, the bowler who FINISHED it and his figures, the score after it — is the
//     moment's own payload (`moment.endOfOver`, the loader's `lastClosedOverFromScorecard`), frozen at the over's close;
//   - the chase (TO WIN, RRR, the DLS / Revised marker), the run rate and the partnership are the cricket FACE's crease
//     (`frame.faces.cricket`, R40 — never `frame.live`, which vanishes on a read whose cricket source fell back while the
//     queue still holds the card), and only when that crease is the over's own innings;
//   - the batting side's name: the model's hero while the over's innings is the live one, the break's side once it closed.
// A figure the engine did not state is a cell that is not built — never a dash.
import type { ReactNode } from "react";
import { ballGlyphText, type OverlayCricketBowler } from "@/lib/overlay-cricket";
import { chaseTargetSource } from "@/lib/public-site";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";
import { drawnName } from "../shared/names";
import { Cell, CellSub, CellValue, CardShell, Kicker, momentKeyOf } from "./card-parts";
import { chipTone, filled, rate } from "./strip";

/** The engine's bowling figures, overs-maidens-runs-wickets, a maiden count it cannot state left out (band 2). */
function figuresOf(b: OverlayCricketBowler): string {
  return [b.overs, ...(b.maidens === null ? [] : [b.maidens]), b.runs, b.wickets].join("-");
}

export function CricketOverCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg, model } = frame;
  if (onAir?.kind !== "over-card") return null;
  const moment = onAir.moment;
  const closed = moment.endOfOver;
  if (closed === undefined) return null;
  const face = frame.faces.cricket;
  const crease = face?.cricketLive != null && face.cricketLive.inningsIndex === closed.inningsIndex ? face.cricketLive : null;
  const brk = face?.cricketInningsBreak != null && face.cricketInningsBreak.inningsIndex === closed.inningsIndex ? face.cricketInningsBreak : null;
  const row = crease !== null ? model.focus?.hero : brk?.side;
  const team = row === undefined ? "" : (model.sides[row]?.name ?? "");

  // Law 17.8: a split over's card is the bowler who finished it, with his own figures.
  const bowler = closed.bowlers?.at(-1) ?? closed.bowler;
  const bowlerName = drawnName(bowler);
  const cells: ReactNode[] = [];
  const next = (): number => cells.length;

  if (bowler !== undefined) {
    cells.push(
      <Cell key="bowler" id="bowler" index={next()} label={msg("overlay.cricket.bowler")}>
        {bowlerName !== "" ? <CellValue>{bowlerName}</CellValue> : null}
        <CellSub>{figuresOf(bowler)}</CellSub>
      </Cell>,
    );
  }

  cells.push(
    <Cell key="score" id="score" index={next()} label={msg("overlay.cricket.score")}>
      <CellValue>{closed.score.replace("/", "-")}</CellValue>
      <span className="cx-cell-row">
        {team !== "" ? (
          <Fit className="cx-cell-s cx-cell-team" testId="cricket-cell-team">
            {team}
          </Fit>
        ) : null}
        <span data-testid="cricket-cell-overs" className="cx-cell-s cx-cell-ov">{`${closed.over}.0 ${msg("overlay.cricket.ov")}`}</span>
      </span>
    </Cell>,
  );

  if (crease !== null && crease.needRuns !== null) {
    // The rain-revised chase says how it was set (owner ruling 2026-09-10): new numbers with nothing to say why they
    // moved read, on a broadcast, as the scoreboard being wrong.
    const source = chaseTargetSource(face?.summary);
    const sub = [
      crease.rrr !== null ? `${msg("overlay.cricket.rrr")} ${rate(crease.rrr)}` : null,
      source !== null ? msg(source === "dls" ? "overlay.chase.dls" : "overlay.chase.revised") : null,
    ]
      .filter((p) => p !== null)
      .join(" · ");
    cells.push(
      <Cell key="toWin" id="toWin" index={next()} label={msg("overlay.cricket.toWin")}>
        <CellValue>
          {crease.ballsLeft !== null
            ? filled(msg("overlay.cricket.needFrom"), { runs: crease.needRuns, balls: crease.ballsLeft })
            : filled(msg("overlay.chase.need"), { runs: crease.needRuns })}
        </CellValue>
        {sub !== "" ? <CellSub>{sub}</CellSub> : null}
      </Cell>,
    );
  } else if (crease !== null && crease.crr !== null) {
    cells.push(
      <Cell key="runRate" id="runRate" index={next()} label={msg("overlay.cricket.runRate")}>
        <CellValue>{rate(crease.crr)}</CellValue>
      </Cell>,
    );
  }

  if (crease !== null && crease.partnership !== null) {
    const pair = crease.batters.map((b) => drawnName(b)).filter((n) => n !== "").join(", ");
    cells.push(
      <Cell key="partnership" id="partnership" index={next()} label={msg("overlay.cricket.partnership")}>
        <CellValue>{`${crease.partnership.runs} (${crease.partnership.balls})`}</CellValue>
        {pair !== "" ? <CellSub>{pair}</CellSub> : null}
      </Cell>,
    );
  }

  return (
    <CardShell key={momentKeyOf(moment)} testId="cricket-over-card" look="over" moment={moment} phase={phase}>
      <div className="cx-ch">
        <div className="cx-hd">
          <Kicker>{msg("overlay.cricket.endOfOver")}</Kicker>
          <h3 data-testid="cricket-over-title" className="cx-card-h">
            {msg("overlay.cricket.over", { over: closed.over })}
          </h3>
        </div>
        <div data-testid="cricket-over-runs" className="cx-runsb">
          <b data-testid="cricket-over-runs-n">{closed.runs}</b>
          <span data-testid="cricket-over-runs-word">{msg(closed.runs === 1 ? "overlay.cricket.runs.one" : "overlay.cricket.runs.other")}</span>
        </div>
      </div>
      <div data-testid="cricket-over-chips" className="cx-ochips">
        {closed.glyphs.map((g, i) => (
          <span key={i} data-testid="cricket-over-chip" data-kind={g.kind} className={`cx-chip cx-chip--${chipTone(g)}`}>
            {ballGlyphText(g)}
          </span>
        ))}
      </div>
      <div className="cx-cells cx-cells--grid">{cells}</div>
    </CardShell>
  );
}
