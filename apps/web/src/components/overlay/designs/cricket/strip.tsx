// Per-sport overlay T6a — the cricket strip (spec §6.3, mock v4 option A): the two batters on the left, the raised score
// plate in the centre, the bowler and this over's ball chips on the right. A pure function of the frame: no hook here
// (`Fit` is the one child that measures).
//
// WHERE EACH NUMBER COMES FROM — the engine's, never computed here:
//   - the crease, the bowler, the chips and the chase/run-rate numbers: the cricket face (`frame.faces.cricket`), the last
//     read on which the cricket source was known (R40), so a read on which it fell back keeps the last good crease
//     rather than blanking the panels for a poll;
//   - the score: the open innings' runs and wickets (`live.cricket.innings`, the fold's), drawn `146-4` (spec §6.3);
//   - the overs: the engine's own line for the batting side (`OverlaySide.sub`, "(16.2)"), never re-derived from a ball
//     count — a competition with eight-ball overs would disagree with any arithmetic here;
//   - the team chip: `OverlaySide.short`, verbatim (R51 is the groups plan's G2b, through that one function).
import type { ReactNode } from "react";
import {
  ballGlyphText,
  type OverlayCricketBatter,
  type OverlayCricketInningsBreak,
  type OverlayCricketLive,
} from "@/lib/overlay-cricket";
import { chaseTargetSource } from "@/lib/public-site";
import type { BallGlyph } from "@seazn/engine/sports/cricket";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";
import { drawnName } from "./names";

/** Each glyph's look (spec §6.3): a dot ball, a run, FOUR lime, SIX orange, W red, and every extra an outlined chip. */
export type ChipTone = "dot" | "run" | "four" | "six" | "wicket" | "extra";

export function chipTone(g: BallGlyph): ChipTone {
  switch (g.kind) {
    case "runs":
      return g.runs === 0 ? "dot" : g.runs === 4 ? "four" : g.runs === 6 ? "six" : "run";
    case "wicket":
      return "wicket";
    case "wide":
    case "noball":
    case "bye":
    case "legbye":
    case "penalty":
      return "extra";
  }
}

/** The run rates as the spec draws them: two decimals ("RRR 9.27", "CRR 7.40"). */
export const rate = (n: number): string => n.toFixed(2);

/** A dictionary template with each `{var}` drawn bold (mock v4: "NEED <b>34</b> FROM <b>22</b>"). The words stay the
 *  locale's; only the numbers are this file's. */
export function filled(template: string, vars: Record<string, number>): ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, i) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return name !== undefined && name in vars ? <b key={i}>{vars[name]}</b> : part;
  });
}

/** "(16.2)" → "16.2": the engine's overs for a one-innings side. Anything else (a two-innings line "& 80/2", none) draws
 *  no pill rather than a guess. */
export function oversOf(sub: string | undefined): string | null {
  return /^\(([^()\s]+)\)$/.exec(sub ?? "")?.[1] ?? null;
}

/** The strip pill's overs: `oversOf`, with a WHOLE over written "N.0". The module's summary line writes a whole over bare ("(17)",
 *  `oversText`: no remainder, no point), while the engine's scorecard (`total.overs`), the END OF OVER card ("17.0 OV"), the bowler's
 *  figures and mock v4/v5's pill ("17.0 OV", "20.0 OV" at the innings break) all write "N.0". A part over is already "N.r" and is
 *  left as the engine wrote it. Found by the T9 seam walkthrough (CI run 46857222954); the innings card keeps `oversOf`'s form. */
export function pillOversOf(sub: string | undefined): string | null {
  const overs = oversOf(sub);
  return overs !== null && /^\d+$/.test(overs) ? `${overs}.0` : overs;
}

function Note({ crease, frame }: { crease: OverlayCricketLive; frame: OverlayFrame }): ReactNode {
  const { msg } = frame;
  const sep = <i className="cx-sep">·</i>;
  let parts: ReactNode;
  if (crease.needRuns !== null) {
    const need =
      crease.ballsLeft !== null
        ? filled(msg("overlay.cricket.needFrom"), { runs: crease.needRuns, balls: crease.ballsLeft })
        : filled(msg("overlay.chase.need"), { runs: crease.needRuns });
    // The rain-revised chase says how it was set (owner ruling 2026-09-10; the bug's `withRevisionMarker`): new numbers
    // with nothing to say why they moved read, on a broadcast, as the scoreboard being wrong.
    const source = chaseTargetSource(frame.live.summary);
    parts = (
      <>
        {need}
        {crease.rrr !== null ? (
          <>
            {" "}
            {sep} {msg("overlay.cricket.rrr")} <b>{rate(crease.rrr)}</b>
          </>
        ) : null}
        {source !== null ? (
          <>
            {" "}
            {sep} {msg(source === "dls" ? "overlay.chase.dls" : "overlay.chase.revised")}
          </>
        ) : null}
      </>
    );
  } else if (crease.crr !== null) {
    parts = (
      <>
        {msg("overlay.cricket.crr")} <b>{rate(crease.crr)}</b>
      </>
    );
  } else {
    return null;
  }
  return (
    <div data-testid="cricket-note" className="cx-note">
      <Fit className="cx-note-text">{parts}</Fit>
    </div>
  );
}

/** T6a review I1 (mock v4 `#s`): the innings break's note — "INNINGS BREAK", and the next innings' target where the
 *  engine states one (only when the chase is next, and never a DLS figure it has yet to compute). */
function BreakNote({ brk, frame }: { brk: OverlayCricketInningsBreak; frame: OverlayFrame }): ReactNode {
  const { msg } = frame;
  return (
    <div data-testid="cricket-note" className="cx-note">
      <Fit className="cx-note-text">
        {msg("overlay.cricket.inningsBreak")}
        {brk.target !== null ? (
          <>
            {" "}
            <i className="cx-sep">·</i> {filled(msg("overlay.cricket.target"), { target: brk.target })}
          </>
        ) : null}
      </Fit>
    </div>
  );
}

function BatterRow({ batter }: { batter: OverlayCricketBatter }): ReactNode {
  const name = drawnName(batter);
  return (
    <div data-testid="cricket-batter" data-on-strike={batter.onStrike ? "1" : "0"} className={`cx-brow${batter.onStrike ? " cx-brow--on" : ""}`}>
      <span className="cx-who">
        <i data-testid="cricket-pointer" className={`cx-mk ${batter.onStrike ? "cx-mk--on" : "cx-mk--off"}`} aria-hidden="true" />
        {name !== "" ? (
          <Fit className="cx-nm" testId="cricket-batter-name">
            {name}
          </Fit>
        ) : null}
      </span>
      <span className="cx-sc">
        <b data-testid="cricket-runs">{batter.runs}</b> <em data-testid="cricket-balls">{`(${batter.balls})`}</em>
      </span>
    </div>
  );
}

export function CricketStrip({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  const face = frame.faces.cricket;
  const crease = face?.cricketLive ?? null;
  // T6a review I1: between innings the engine states no live innings and the model no hero; the strip then draws the
  // break the face names — the closed innings' side and total, INNINGS BREAK, and its last crease — never a blank bar.
  const brk = crease === null ? (face?.cricketInningsBreak ?? null) : null;
  const hero = model.focus?.hero ?? brk?.side;
  const side = hero === undefined ? null : model.sides[hero];
  const innings =
    brk !== null
      ? frame.live.cricket?.innings[brk.inningsIndex]
      : hero === undefined
        ? undefined
        : frame.live.cricket?.innings.at(-1);
  const overs = side === null ? null : pillOversOf(side.sub);
  // T6b (T6a carry): between overs the engine names no bowler and the over is empty; the panel then keeps the over just
  // bowled's LAST bowler and his figures (the loader's `lastClosedOver`, same innings only) until the next ball names one.
  // The over's chips stay with him (review T6a gap hunt): the over's last ball is never gone before it is seen.
  const closed = face?.lastClosedOver ?? null;
  const betweenOvers =
    crease !== null && crease.thisOver.length === 0 && closed !== null && closed.inningsIndex === crease.inningsIndex;
  const bowler = crease?.bowler ?? (betweenOvers ? (closed.bowlers?.at(-1) ?? closed.bowler) : brk?.crease?.bowler);
  const chips = betweenOvers ? closed.glyphs : (crease?.thisOver ?? brk?.crease?.thisOver ?? []);
  const batters = crease?.batters ?? brk?.crease?.batters ?? [];
  const bowlerName = drawnName(bowler);
  return (
    <div data-testid="cricket-strip" className="cx-strip">
      <div className="cx-inner">
        <div data-testid="cricket-batters" className="cx-bat">
          {batters.map((b) => (
            <BatterRow key={b.order} batter={b} />
          ))}
        </div>
        <div data-testid="cricket-plate" className="cx-plate">
          {/* T6a review I6: the row fits the plate's top edge (the slanted clip), all three parts scaling together. */}
          <Fit className="cx-total">
            {side !== null ? (
              <span data-testid="cricket-team" className="cx-team">
                {side.short}
              </span>
            ) : null}
            {innings !== undefined ? (
              <span data-testid="cricket-score" className="cx-score">
                {`${innings.runs}-${innings.wickets}`}
              </span>
            ) : null}
            {overs !== null ? (
              <span data-testid="cricket-overs" className="cx-overs">
                {`${overs} `}
                <small>{msg("overlay.cricket.ov")}</small>
              </span>
            ) : null}
          </Fit>
          {crease !== null && side !== null ? (
            <Note crease={crease} frame={frame} />
          ) : brk !== null ? (
            <BreakNote brk={brk} frame={frame} />
          ) : null}
        </div>
        <div data-testid="cricket-bowler" className="cx-bowl">
          <div className="cx-brow">
            {bowlerName !== "" ? (
              <Fit className="cx-nm" testId="cricket-bowler-name">
                {bowlerName}
              </Fit>
            ) : null}
            {bowler !== undefined ? (
              <span className="cx-sc">
                <b data-testid="cricket-figures">{`${bowler.wickets}-${bowler.runs} (${bowler.overs})`}</b>
              </span>
            ) : null}
          </div>
          <div data-testid="cricket-chips" className="cx-dots">
            <span className="cx-dots-run">
              {chips.map((g, i) => (
                <span key={i} data-testid="cricket-chip" data-kind={g.kind} className={`cx-chip cx-chip--${chipTone(g)}`}>
                  {ballGlyphText(g)}
                </span>
              ))}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

