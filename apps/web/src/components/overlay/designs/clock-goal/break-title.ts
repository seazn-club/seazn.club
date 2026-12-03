// Groups 1-2 G4b — the WORDS of a clock-and-goal break card's title (football, hockey, ice hockey): the caption over the two sides,
// decided in ONE place from the CARD'S OWN PAYLOAD (`OverlayMoment.breakCard`: the engine's break `kind` and the phases the
// opening event closed and opened). Never from the live `intermission`, `periodPlan` or `clock`: those move on (the second half
// starts, a fold falls back) while the card is still held, and a kept card must keep its face (Batch B "Card faces", Batch A
// review I-1). PURE and dictionary-keyed: every word a literal key the dictionary gate can see, every number a `{n}` the locale
// places itself.
//
// WHERE EACH FACT COMES FROM — nothing here knows a sport's rules beyond the engine's own phase names:
//   - the break kind is the engine's (`naturalBreaks.kinds`): `half_time` is HALF-TIME whatever period it closed;
//   - a quarter's number is the closed phase's own (`Q2`), or `H1` read against the NEXT phase (football's mini-soccer
//     quarters are `H1`, `Q2`, `Q3`, `Q4`, so a break that closes `H1` and opens `Q2` closes quarter 1);
//   - FULL TIME is the last regulation period of a half or quarter match (`H2`, `Q4`); an ice hockey period closes `END OF
//     {ordinal} PERIOD` (the last one too: overtime follows it, not full time); an overtime period closes END OF OVERTIME;
//   - what comes NEXT is read off the next phase: extra time (`ET_H1`), the shoot-out (`SHOOTOUT`: football's penalties, the
//     period sports' shoot-out) or overtime (`OT`, `OT<n>`).
import type { OverlayMsg } from "@/lib/overlay-model";
import { ordinalOf } from "./labels";

/** The break a card marks, as `OverlayMoment.breakCard` carries it. */
export interface BreakCardFacts {
  kind: string;
  closedPhase?: string;
  nextPhase?: string;
}

export interface BreakTitle {
  /** The caption: the break's own name, with the period it closed where that adds something (`HALF-TIME · END OF QUARTER 2`). */
  title: string;
  /** What follows (`EXTRA TIME NEXT`, `PENALTIES NEXT`…), or null when nothing is declared to follow. */
  next: string | null;
}

/** The quarter a break closes, or null when it closes no quarter. */
function quarterClosed(closed: string, next: string): number | null {
  const q = /^Q(\d+)$/.exec(closed);
  if (q !== null) return Number(q[1]);
  return closed === "H1" && next === "Q2" ? 1 : null;
}

/** What comes after the break, as the title's second part. */
function nextWord(sportKey: string, next: string, msg: OverlayMsg): string | null {
  if (next === "ET_H1") return msg("overlay.break.next.extraTime");
  if (next === "SHOOTOUT") return sportKey === "football" ? msg("overlay.break.next.penalties") : msg("overlay.break.next.shootout");
  if (next === "OT" || /^OT\d+$/.test(next)) return msg("overlay.break.next.overtime");
  return null;
}

/**
 * The title of the card for `card`, or null when the card names no phases (a sport whose state carries none, or a phase this
 * design names no title for) — the caller then draws the break's own headline word (`overlay.break.<kind>`, the producer's).
 */
export function breakTitleOf(card: BreakCardFacts, sportKey: string, msg: OverlayMsg): BreakTitle | null {
  const { kind, closedPhase: closed, nextPhase: next } = card;
  if (closed === undefined || next === undefined) return null;
  const nextText = nextWord(sportKey, next, msg);
  const q = quarterClosed(closed, next);
  let title: string | null = null;
  if (closed === "ET_H2") title = msg("overlay.break.endOfExtraTime");
  else if (closed === "ET_H1") title = msg("overlay.break.half_time");
  else if (closed === "OT" || /^OT\d+$/.test(closed)) title = msg("overlay.break.endOfOvertime");
  else if (kind === "half_time") {
    // Hockey's half-time closes quarter 2: both facts are true and the mock names both.
    title = q === null ? msg("overlay.break.half_time") : `${msg("overlay.break.half_time")} · ${msg("overlay.break.endOfQuarter", { n: q })}`;
  } else if (closed === "H2" || closed === "Q4") {
    // The last regulation period of a half or quarter match: normal time ends (what follows is the second part of the caption).
    title = msg("overlay.break.fullTime");
  } else if (q !== null) title = msg("overlay.break.endOfQuarter", { n: q });
  else {
    const period = /^P(\d+)$/.exec(closed);
    if (period !== null) {
      const ordinal = ordinalOf(Number(period[1]), msg);
      if (ordinal !== null) title = msg("overlay.break.endOfPeriodOrdinal", { ordinal });
    }
  }
  return title === null ? null : { title, next: nextText };
}
