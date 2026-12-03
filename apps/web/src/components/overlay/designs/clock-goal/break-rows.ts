// Groups 1-2 G4b — the STAT CELLS under a clock-and-goal break card's two sides (football, hockey, ice hockey; mock v2 `.cells`):
// what each side did up to the whistle, `2 – 0`, one cell per fact the sport records. PURE: a function of the frame and the card.
//
// WHERE EACH CELL COMES FROM (every number is the engine's own, folded and projected; this file counts nothing the wire does not hold):
//   - GOALS: the module's `summary().detail.periods` goals, summed — the goals scored in play, never the shoot-out's credit;
//   - football YELLOW / RED CARDS: `footballCards` (the fold's own per-colour counts). Law 12 (R34): a second yellow is a yellow
//     AND a red, so the cell adds `second_yellow` to BOTH — the module's `playerStats` `yellow_cards` / `red_cards` predicates;
//   - hockey GREEN / YELLOW / RED CARDS: the period kernel's `detail.discipline` entries by `classKey` and `side`;
//   - ice hockey per-period goals (`1ST 1 – 0`), up to the period the break closed (`closedPhase`, the card's own payload); PENALTY
//     MINUTES from `penaltyMinutes`; SHOTS iff the scorer tracked shots (`detail.shots` — the engine omits it otherwise, P2);
//   - extra time's goals (football, the break after it) and `KICKS` / `ATTEMPTS` `{n} EACH` at the break before a shoot-out.
//
// CARD FACES (Batch B): GOALS and the period-sport discipline / period / shots cells read the summary — a ROW field no loader
// fallback touches. The football cards, penalty minutes and the shoot-out's attempts are FOLD-sourced (`footballCards`,
// `penaltyMinutes`, `shootout`): on a read whose fold fell back they are absent, and their cell is NOT drawn rather than drawn
// wrong (a cell that vanishes is a smaller card; a stale or zero one is a false one). The empty case is a cell of `0 – 0`.
import type { OverlayMsg } from "@/lib/overlay-model";
import type { OverlayFrame } from "../types";
import { periodLabel } from "./labels";

export interface StatCell {
  /** Stable id for the cell (`goals`, `yellowCards`, `period:P1`…). */
  id: string;
  label: string;
  /** `2 – 0`, or `5 EACH`. */
  value: string;
}

interface PeriodRow {
  phase: string;
  home: number;
  away: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const pair = (home: number, away: number): string => `${home} – ${away}`;

/** `detail` of the frame's summary, or null when it carries none. */
function detailOf(frame: OverlayFrame): Record<string, unknown> | null {
  const d = frame.live.summary?.detail;
  return isRecord(d) ? d : null;
}

function periodsOf(detail: Record<string, unknown> | null): PeriodRow[] | null {
  const rows = detail?.periods;
  if (!Array.isArray(rows)) return null;
  const out: PeriodRow[] = [];
  for (const r of rows) if (isRecord(r) && typeof r.phase === "string") out.push({ phase: r.phase, home: num(r.home), away: num(r.away) });
  return out;
}

/** The sides' `[home, away]` totals of a filtered set of period rows. */
const totals = (rows: readonly PeriodRow[]): [number, number] => [rows.reduce((n, r) => n + r.home, 0), rows.reduce((n, r) => n + r.away, 0)];

/** `detail.discipline` entries counted per `classKey` and side. */
function disciplineCount(detail: Record<string, unknown> | null, classKey: string): [number, number] | null {
  const list = detail?.discipline;
  if (!Array.isArray(list)) return null;
  let home = 0;
  let away = 0;
  for (const e of list) {
    if (!isRecord(e) || e.classKey !== classKey) continue;
    if (e.side === "home") home++;
    else if (e.side === "away") away++;
  }
  return [home, away];
}

/** `detail.shots` counted per side, or null when no shot was tracked (the engine omits the key — P2). */
function shotsCount(detail: Record<string, unknown> | null): [number, number] | null {
  const list = detail?.shots;
  if (!Array.isArray(list) || list.length === 0) return null;
  let home = 0;
  let away = 0;
  for (const e of list) {
    if (!isRecord(e)) continue;
    if (e.side === "home") home++;
    else if (e.side === "away") away++;
  }
  return [home, away];
}

/** The cells of a break card, in the order the mock draws them. `closedPhase` is the card's own. */
export function statCellsOf(frame: OverlayFrame, card: { kind: string; closedPhase?: string }): StatCell[] {
  const { live, msg, sportKey } = frame;
  const detail = detailOf(frame);
  const periods = periodsOf(detail);
  const cells: StatCell[] = [];
  const add = (id: string, label: string, value: string): void => void cells.push({ id, label, value });

  if (sportKey === "icehockey") {
    // Per-period goals by ordinal, up to the period the whistle closed: a later (empty) period the engine has already opened is not
    // a result yet.
    if (periods !== null) {
      const closedAt = card.closedPhase === undefined ? -1 : periods.findIndex((p) => p.phase === card.closedPhase);
      const upTo = closedAt === -1 ? periods : periods.slice(0, closedAt + 1);
      for (const p of upTo) {
        const label = periodLabel(p.phase, undefined, msg);
        if (label !== null) add(`period:${p.phase}`, label, pair(p.home, p.away));
      }
    }
    if (live.penaltyMinutes != null) add("penaltyMinutes", msg("overlay.stat.penaltyMinutes"), pair(live.penaltyMinutes[0], live.penaltyMinutes[1]));
    const shots = shotsCount(detail);
    if (shots !== null) add("shots", msg("overlay.stat.shots"), pair(shots[0], shots[1]));
  } else {
    if (periods !== null) {
      const [h, a] = totals(periods);
      add("goals", msg("overlay.stat.goals"), pair(h, a));
    }
    if (sportKey === "football" && live.footballCards != null) {
      const c = live.footballCards;
      // Law 12: a second yellow is a yellow AND a red.
      add("yellowCards", msg("overlay.stat.yellowCards"), pair(c.yellow[0] + c.second_yellow[0], c.yellow[1] + c.second_yellow[1]));
      add("redCards", msg("overlay.stat.redCards"), pair(c.red[0] + c.second_yellow[0], c.red[1] + c.second_yellow[1]));
    }
    if (sportKey === "hockey") {
      for (const [id, classKey, key] of [
        ["greenCards", "green", "overlay.stat.greenCards"],
        ["yellowCards", "yellow", "overlay.stat.yellowCards"],
        ["redCards", "red", "overlay.stat.redCards"],
      ] as const) {
        const n = disciplineCount(detail, classKey);
        if (n !== null) add(id, msg(key), pair(n[0], n[1]));
      }
    }
    // Extra time's own goals, at the whistle that ends it.
    if (card.closedPhase === "ET_H2" && periods !== null) {
      const [h, a] = totals(periods.filter((p) => p.phase === "ET_H1" || p.phase === "ET_H2"));
      add("extraTime", msg("overlay.stat.extraTime"), pair(h, a));
    }
  }
  // The break before a shoot-out: how many each side takes.
  if (card.kind === "shootout_break" && live.shootout != null) {
    add("attempts", shootoutLabel(sportKey, msg), msg("overlay.stat.each", { n: live.shootout.attempts }));
  }
  return cells;
}

/** The label of the shoot-out cell: football's kicks, the period sports' attempts. */
const shootoutLabel = (sportKey: string, msg: OverlayMsg): string => (sportKey === "football" ? msg("overlay.stat.kicks") : msg("overlay.stat.attempts"));
