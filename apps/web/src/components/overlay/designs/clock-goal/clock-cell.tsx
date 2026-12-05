// Groups 1-2 G4a — the clock cell of the clock-and-goal bug (football, hockey, ice hockey): what the orange cell at the bug's
// right end says, decided in ONE place from the frame.
//
// PRECEDENCE (the cell never shows two things, and the most specific fact wins):
//  -1. BEFORE THE START (R59 b): no scoring event yet — the scheduled time over NOT STARTED, or NOT STARTED over an empty time when the page
//      has no start label. Gated by the wire's own `scoringStarted` (`beforeStart`), so the first scoring event turns it into the live clock;
//   0. a match that has ENDED under a status word (Abandoned, Cancelled, Forfeited, Awaiting decision): that word, from the model's own
//      `header.context` — the one place the projection names it. The legacy bug drew it in its header; with no clock and no interval
//      left to answer, this design drew NOTHING for such a match (found at G4b's switch by the Stream ended preview chip);
//   0a. a DECIDED match in the words of its result, in this order: a credited result (a forfeit, withdrawal, retirement, disqualification
//      or double walkover) says its tag word (`forfeitTag`: "w/o", "ret.", "DQ", "2× w/o"; the sentence rides `result-line.tsx` — and a
//      fixture the write path stored as `forfeited` says the status word of rule 0 first, the legacy bug's own header); a shoot-out
//      decision says its tally (`3 – 0` beneath the sport's PENS / SO / GWS word, the summary's own `detail.shootout`); anything else
//      says the final whistle (FT, AET after extra time, END OT after an overtime period). A plain decided match used to draw no cell
//      at all (G4b review);
//   1. an UNDECIDED shoot-out — from the whistle that enters it (the `shootout_break` interval, `kicks: []`) to the last kick:
//      the shoot-out's own word (PENS / SO / GWS). The interval table's `FT` would otherwise answer at that instant;
//   2. an open interval — the engine's own break (HT, FT, ET HT, AET, END Q1, END 2ND, END OT);
//   3. a clock — the core's reading in this design's direction (`frame.clock.label`), with the period beside it;
//   4. nothing: no clock and no interval draw no cell (a stale clock on air is worse than none).
// A countdown with no length to count from (`frame.clock.label === null`) is rule 4 too — never an invented number.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { finalWordOf, intervalLabel, periodLabel, shootoutTallyOf, shootoutWord } from "./labels";
import { beforeStart, startLabelOf } from "../shared/scene-view";
import { creditedTagOf } from "./result-line";

export type ClockCellState =
  | { kind: "reading"; reading: string; period: string | null; source?: "pens" | "scheduled" }
  | { kind: "word"; word: string; source: "interval" | "shootout" | "status" | "forfeit" | "final" };

/** The dictionary words the model's `header.context` can be once a match has ended (`statusLabel`, `lib/overlay-model.ts`) — the status
 *  words the cell may say. The width measure (`clock-cell-fit.test.ts`) reads this list, so a word added there is measured. */
export const STATUS_WORD_KEYS = ["overlay.status.cancelled", "overlay.status.abandoned", "overlay.status.forfeited", "overlay.status.held"] as const;

/** What the cell says for `frame`, or null for no cell. Pure — a function of the frame and nothing else. */
export function clockCellOf(frame: OverlayFrame): ClockCellState | null {
  const { live, msg, model } = frame;
  // -1. before the start: the scheduled time over NOT STARTED (the reading is the page's own start label, "" when it has none).
  if (beforeStart(frame)) return { kind: "reading", reading: startLabelOf(frame) ?? "", period: msg("overlay.header.notStarted"), source: "scheduled" };
  // 0. an ended match's status word. A plain decided match has none (`context` is "": the result sits in the period line).
  if ((model.decided || model.voided) && model.header.context !== "") return { kind: "word", word: model.header.context, source: "status" };
  // 0a. a decided match: its result's own word (never a clock, never an interval still open from before the decision).
  if (model.decided) {
    const credited = creditedTagOf(frame);
    if (credited !== null) return { kind: "word", word: msg(credited.tagKey), source: "forfeit" };
    // A shoot-out decision: the tally in the cell's reading shape (`3 – 0` large, the sport's own shoot-out word beneath).
    const tally = shootoutTallyOf(live);
    const pensWord = shootoutWord(frame.sportKey, msg);
    if (tally !== null && pensWord !== null) return { kind: "reading", reading: `${tally.home} – ${tally.away}`, period: pensWord, source: "pens" };
    return { kind: "word", word: finalWordOf(live, msg), source: "final" };
  }
  // 1. an undecided shoot-out: its word beats whatever interval is still open. `next === null` is the DECIDED one — except
  //    football's reader (`footballNextKicker`), which also answers null before the first kick (nobody has kicked first yet),
  //    so a shoot-out with no kicks is undecided whatever `next` says.
  if (live.shootout != null && (live.shootout.kicks.length === 0 || live.shootout.next !== null)) {
    const word = shootoutWord(frame.sportKey, msg);
    if (word !== null) return { kind: "word", word, source: "shootout" };
  }
  // 2. an open interval.
  if (live.intermission != null) {
    const word = intervalLabel(live.intermission, live.periodPlan, msg);
    if (word !== null) return { kind: "word", word, source: "interval" };
  }
  // 3. a clock.
  const label = frame.clock.label;
  if (label !== null) {
    const phase = live.clock?.phase ?? frame.clock.reading?.period;
    return { kind: "reading", reading: label, period: phase === undefined ? null : periodLabel(phase, live.periodPlan, msg) };
  }
  return null;
}

/** The orange cell (mock v2 `.ck`: the reading large, the period small beneath it — or the single interval word). */
export function ClockCell({ cell }: { cell: ClockCellState }): ReactNode {
  if (cell.kind === "word") {
    return (
      <div data-testid="ovl-clock" data-cell={cell.source} className={`cg-clock cg-clock--word${cell.source === "status" ? " cg-clock--status" : ""}`}>
        <b data-testid="cg-clock-word">{cell.word}</b>
      </div>
    );
  }
  return (
    <div data-testid="ovl-clock" data-cell={cell.source ?? "reading"} className={`cg-clock${cell.source === "scheduled" ? " cg-clock--sched" : ""}`}>
      <b data-testid="cg-clock-reading">{cell.reading}</b>
      {cell.period !== null ? <small data-testid="cg-clock-period">{cell.period}</small> : null}
    </div>
  );
}
