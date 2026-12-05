// Groups 1-2 G6 — the match-screen cards' DATA, decided in one place from the frame (football, hockey, ice hockey; tennis, badminton,
// table tennis, volleyball). Pure: no React, no clock, no measurement. The components in `scene-card.tsx` only draw what this says.
//
// EVERY FACT IS READ OFF THE WIRE THE PAGE ALREADY HOLDS — nothing here counts, adds or types a number the engine states:
//   - the figure beside a side is `model.sides[i].big` (the one score the bug, the box and the match centre show; ice hockey's already
//     carries the shoot-out winner's credited goal, so it is never re-added); a set sport's SETS cell is the engine's own
//     `perSide[].line` (`scoreLevels(summary).won`);
//   - a shoot-out DECIDED football or hockey match names the TALLY in its sentence (`detail.shootout`, `shootoutTallyOf`): the official
//     score stays level, so "WIN 1 – 1" would name no winner;
//   - the period cells are `detail.periods` (`periodBreakdown`); the set table is `detail.sets` (`setBreakdown`) — its column count is
//     the engine's, so a best-of-5 match decided 3–2 draws five columns and 3–0 draws three (R59 d), never a typed number;
//   - the scorers are `live.scorers` (G2's list, consent-resolved): the side CREDITED with the goal, the person, the time per R33/R39;
//   - names: a person or pair by R22 / R37 (`sideName`), a masked name whole, a team in full — never `OverlaySide.name` raw.
import type { OverlayLiveData, OverlayScorer } from "@/components/public-site/live-score-data";
import type { OverlayMsg, OverlaySide } from "@/lib/overlay-model";
import { forfeitTag, forfeitWords, NO_LEDGER } from "@/lib/forfeit-tag";
import { GAME_UNIT_SPORTS, periodBreakdown, setBreakdown } from "@/lib/public-site";
import { scoreLevels } from "@/lib/score/levels";
import { shootoutTallyOf, periodLabel, shootoutWord } from "../clock-goal/labels";
import type { OverlayFrame } from "../types";
import { drawnName, sideName } from "./names";

/** The set sports (the engine's `GAME_UNIT_SPORTS` + tennis + volleyball): a card draws a SET TABLE, not period cells. */
export function isSetSport(sportKey: string): boolean {
  return sportKey === "tennis" || sportKey === "volleyball" || GAME_UNIT_SPORTS.has(sportKey);
}

/** The competition and stage names the page passed in, in order; a trailing word (RESULT) last, as the signed mock draws it
 *  ("U14 LEAGUE · MATCHDAY 6 · RESULT"). "" when there is nothing at all. */
export function pillOf(frame: OverlayFrame, trailing?: string): string {
  const meta = frame.model.slateMeta;
  return [meta?.competition, meta?.stage, trailing].filter((p): p is string => p !== undefined && p.trim() !== "").join(" · ");
}

/** The page's own start label, or null: the model's context while scheduled is `startLabel ?? "Not started"`, so the fallback word is
 *  no label at all. The ONE reader of it (the cricket Starting soon card, the pre-start bug cell and the box header all call it). */
export function startLabelOf(frame: Pick<OverlayFrame, "live" | "model" | "msg">): string | null {
  // The model's context is the page's start label ONLY while the fixture is scheduled (`headerContext`); an in-play match that has
  // scored nothing yet says "Live" there, which is no label.
  if (frame.live.status !== "scheduled") return null;
  const context = frame.model.header.context;
  return context === "" || context === frame.msg("overlay.header.notStarted") ? null : context;
}

/** R59 b: the match has not started — no scoring event on the void-resolved ledger (`scoringStarted`, G1) and no verdict. The wire's
 *  flag is read strictly: a snapshot that carries none (a preview, a test frame) is not "before the start". */
export function beforeStart(frame: Pick<OverlayFrame, "live" | "model">): boolean {
  return frame.live.scoringStarted === false && !frame.model.decided && !frame.model.voided;
}

/** A side as a card names it (R22 / R37). */
export const sideLabel = (side: OverlaySide): string => sideName(side);

/** The decided match's winner, as an index into `model.sides`, or null (a draw, a void match, no verdict). */
export function winnerOf(frame: OverlayFrame): 0 | 1 | null {
  if (!frame.model.decided) return null;
  return frame.model.sides[0].led ? 0 : frame.model.sides[1].led ? 1 : null;
}

export type ResultMethod = "regulation" | "extra_time" | "shootout";
export function methodOf(live: Pick<OverlayLiveData, "outcome">): ResultMethod | null {
  const m = live.outcome?.method;
  return m === "regulation" || m === "extra_time" || m === "shootout" ? m : null;
}

/** The sentence's two figures, WINNER FIRST. A football or hockey match the shoot-out decided names the shoot-out's tally (the
 *  official score is level); everything else the sides' own figures (ice hockey's already credits the shoot-out winner). */
export function sentenceScore(frame: OverlayFrame, winner: 0 | 1): string {
  const [a, b] = frame.model.sides;
  const sides = [a, b] as const;
  const tally = frame.sportKey === "icehockey" ? null : shootoutTallyOf(frame.live);
  const figure = (i: 0 | 1): string => (tally !== null ? String(i === 0 ? tally.home : tally.away) : isSetSport(frame.sportKey) ? String(setsWon(frame)[i]) : sides[i].big);
  const loser = winner === 0 ? 1 : 0;
  return `${figure(winner)} – ${figure(loser)}`;
}

/** The sets (or games) each side has WON: the engine's own `perSide[].line` (`scoreLevels`), else the side's headline figure. */
export function setsWon(frame: Pick<OverlayFrame, "live" | "model">): [number, number] {
  const levels = scoreLevels(frame.live.summary);
  if (levels !== null) return [levels.won[0], levels.won[1]];
  return [Number(frame.model.sides[0].big) || 0, Number(frame.model.sides[1].big) || 0];
}

/** Does the winner read as a plural subject ("HARBOUR HAWKS WIN" / "N. OKONKWO / P. PATEL WIN") or a singular one ("N. OKONKWO WINS")? A
 *  person is singular; a team and a pair are plural. */
export const winnerIsSingular = (side: OverlaySide): boolean => side.kind === "person";

/** The method line ("AFTER EXTRA TIME", "ON PENALTIES", "IN A SHOOT-OUT") or null for a regulation result (and for every set sport,
 *  whose second line is its UNIT line, drawn apart). Ice hockey and hockey say OVERTIME / SHOOT-OUT; football EXTRA TIME / PENALTIES. */
export function methodLineOf(frame: OverlayFrame): string | null {
  if (isSetSport(frame.sportKey)) return null;
  const method = methodOf(frame.live);
  const { msg } = frame;
  if (method === "extra_time") return msg(frame.live.periodPlan?.includes("ET_H2") === true ? "overlay.result.afterExtraTime" : "overlay.result.afterOvertime");
  if (method === "shootout") return msg(frame.sportKey === "football" ? "overlay.result.onPenalties" : "overlay.result.inShootout");
  return null;
}

/** The unit line of a set sport's Result: "FINAL SCORE IN SETS" / "IN GAMES" by the sport's unit (`GAME_UNIT_SPORTS`). */
export const unitLineKey = (sportKey: string): string => (GAME_UNIT_SPORTS.has(sportKey) ? "overlay.result.inGames" : "overlay.result.inSets");
/** A column's head in the set table: "SET 1" / "GAME 1". */
export const columnHeadKey = (sportKey: string): string => (GAME_UNIT_SPORTS.has(sportKey) ? "overlay.header.game" : "overlay.header.set");

/** G6 review I-1 - a result CREDITED after play: a retirement, a withdrawal or a disqualification (a forfeit the engine records with events
 *  already on the ledger: `scoringStarted`). The credited figure the summary carries (a 3 - 0, a "0 - 2" with the retirer ahead) is no score
 *  anyone played, so a card beside the played periods, scorers or set table contradicts itself: the card says WHO won and WHY and nothing
 *  else. A walkover recorded before any play (no events) has nothing played to contradict, and keeps its card; a double walkover names no
 *  winner and an abandon is read off the ledger (no `NO_LEDGER` tag), so neither is here. `reason` is the forfeit sentence every surface
 *  uses (`forfeitWords`), naming the side that left in this card's own words (R22 / R37). */
export interface CreditedAfterPlay {
  winner: 0 | 1;
  reason: string;
}
export function creditedAfterPlayOf(frame: OverlayFrame): CreditedAfterPlay | null {
  if (!frame.model.decided || frame.live.scoringStarted !== true) return null;
  const winner = winnerOf(frame);
  if (winner === null) return null;
  const tag = forfeitTag(frame.live.outcome, NO_LEDGER);
  if (tag === null || tag.kind === "double_walkover") return null;
  const left = frame.model.sides[winner === 0 ? 1 : 0];
  return { winner, reason: forfeitWords(tag, (key, vars) => frame.msg(key, vars), () => sideLabel(left)).sentence };
}

/** The Result sentence's parts for `lines()`. Null when the match has no winner to name (a draw, a credited result, no verdict). A result
 *  credited after play (I-1) names the winner and NO figure: every locale's template ends in `{score}`, so an empty one leaves the bare
 *  "{winner} win" (a test pins that premise per locale). */
export function sentenceParts(frame: OverlayFrame): { sentence: (who: string) => string; winner: string; winnerShort: string; method: string | null } | null {
  const w = winnerOf(frame);
  if (w === null) return null;
  const side = frame.model.sides[w];
  const credited = creditedAfterPlayOf(frame) !== null;
  const score = credited ? "" : sentenceScore(frame, w);
  const key = winnerIsSingular(side) ? "overlay.result.wins" : "overlay.result.win";
  return {
    sentence: (who) => frame.msg(key, { winner: who, score }).trim(),
    winner: sideLabel(side),
    winnerShort: side.short,
    method: credited ? null : methodLineOf(frame),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Group 1: the period cells and the scorers

export interface PeriodCell {
  id: string;
  label: string;
  value: string;
  /** The shoot-out's own cell, drawn in the live colour. */
  live?: true;
}

/** `detail.periods` as labelled cells, in the engine's order, then the shoot-out's tally when one decided the match. A phase this
 *  design names no word for (`periodLabel` answers null) falls back to the phase token itself — never a dropped period. */
export function periodCellsOf(frame: OverlayFrame): PeriodCell[] {
  const rows = periodBreakdown(frame.live.summary) ?? [];
  const cells: PeriodCell[] = rows.map((r) => ({
    id: `period:${r.phase}`,
    label: periodLabel(r.phase, frame.live.periodPlan, frame.msg) ?? r.phase,
    value: `${r.home} – ${r.away}`,
  }));
  const tally = shootoutTallyOf(frame.live);
  const word = shootoutWord(frame.sportKey, frame.msg);
  if (tally !== null && word !== null) cells.push({ id: "shootout", label: word, value: `${tally.home} – ${tally.away}`, live: true });
  return cells;
}

/** A scorer's time per R33 / R39: football and field hockey `38'`, `45+2'`; ice hockey the period plus the time in it (`P2 07:23`, the
 *  goal slab's own form). Null when the goal carries none. */
export function scorerTimeOf(s: OverlayScorer, msg: OverlayMsg): string | null {
  if (s.minute !== undefined) return `${s.minute}'`;
  if (s.periodTime !== undefined) {
    const whole = Math.max(0, Math.floor(s.periodTime.elapsed));
    const clock = `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
    return msg("overlay.time.periodElapsed", { period: s.periodTime.period, clock });
  }
  return null;
}

export interface ScorerEntry {
  /** The name as drawn (R37: initial + surname, a masked name whole). */
  name: string;
  /** One person's goals grouped: `["8'", "28'"]` in ledger order; an own goal's marker rides its own time. */
  times: string[];
}
export interface ScorerRow {
  side: 0 | 1;
  entries: ScorerEntry[];
}

/** The scorer rows of a decided match, per side, `[home, away]`. An empty list draws NO row at all (the caller tests `.length`); an entry
 *  with no name is not drawn (no entry, no name). One person's goals are grouped under one name ("J. MARTIN 8' · 28'"); an own goal is
 *  listed under the side CREDITED with it, its time followed by the OG marker (C18). */
export function scorerRowsOf(frame: OverlayFrame): ScorerRow[] {
  const scorers = frame.live.scorers ?? [];
  const rows: ScorerRow[] = [
    { side: 0, entries: [] },
    { side: 1, entries: [] },
  ];
  for (const s of scorers) {
    const name = drawnName(s.person);
    if (name === "") continue;
    const row = rows[s.side === "home" ? 0 : 1]!;
    const time = scorerTimeOf(s, frame.msg);
    const mark = s.ownGoal === true ? ` ${frame.msg("overlay.result.ownGoal")}` : "";
    const text = time === null ? mark.trim() : `${time}${mark}`;
    // Grouping key: the DRAWN name AND masking (two different people can draw alike; a masked "Arun K." is its own person).
    const same = row.entries.find((e) => e.name === name);
    if (same !== undefined) {
      if (text !== "") same.times.push(text);
    } else row.entries.push({ name, times: text === "" ? [] : [text] });
  }
  return rows.filter((r) => r.entries.length > 0);
}

/** One scorer entry as one string: "R. OKAFOR 12' · 98'" (the name, then its times). */
export const scorerText = (e: ScorerEntry): string => [e.name, e.times.join(" · ")].filter((p) => p !== "").join(" ");

// ---------------------------------------------------------------------------------------------------------------------------------
// Group 2: the set table

export interface SetTableCell {
  value: string;
  /** This side took the set (bright); false is the side that lost it (dim); undefined for a set still open. */
  won?: boolean;
}
export interface SetTableRow {
  side: 0 | 1;
  winner: boolean;
  cells: SetTableCell[];
  total: string;
}
export interface SetTable {
  /** One head per column, in the engine's order ("SET 1" ...), then the totals head. */
  heads: string[];
  rows: [SetTableRow, SetTableRow];
}

/** `detail.sets` as the table: one column per set the engine's table holds (a finished one, and the open one of a stopped match). Null
 *  when the wire carries no table (nothing played yet). */
export function setTableOf(frame: OverlayFrame): SetTable | null {
  const table = setBreakdown(frame.live.summary, frame.sportKey);
  if (table === null) return null;
  const won = setsWon(frame);
  const headKey = columnHeadKey(frame.sportKey);
  const rowOf = (side: 0 | 1): SetTableRow => ({
    side,
    winner: winnerOf(frame) === side,
    cells: table.sets.map((s) => {
      const mine = side === 0 ? s.home : s.away;
      const theirs = side === 0 ? s.away : s.home;
      return s.closed ? { value: String(mine), won: mine > theirs } : { value: String(mine) };
    }),
    total: String(won[side]),
  });
  return {
    // The totals column carries no head of its own: the unit line above the table ("Final score in sets / games") says what it counts.
    heads: [...table.sets.map((_, i) => frame.msg(headKey, { n: i + 1 })), ""],
    rows: [rowOf(0), rowOf(1)],
  };
}
