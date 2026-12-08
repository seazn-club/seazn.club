// Groups 1-2 G4a — the WORDS the clock-and-goal bug's clock cell draws (football, hockey, ice hockey): the period beside a
// running clock, the interval word in a break, the shoot-out word. PURE and dictionary-keyed: every word is a literal key the
// dictionary gate can see (a template key would excuse its whole prefix from the orphan check), every number a `{n}` the
// locale places itself.
//
// Where each fact comes from — nothing here knows a sport's rules:
//   - the period is the clock's own phase (`clock.phase`, the engine's label) read against the module's play periods
//     (`periodPlan`, the engine's `playPhases`): football's `H1` is quarter 1 iff the plan holds `Q2`, a half otherwise;
//   - the interval is the engine's own break (`intermission.kind`, `closedPhase`): `half_time` is HT, and every other whistle
//     is named for the period it closed;
//   - the shoot-out word is per sport (football's kicks, hockey's attempts, ice hockey's game-winning shots).
// `playCellOf` puts the three in order for a match in play; the hall TV court board asks it too.
import type { OverlayIntermission, OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMsg } from "@/lib/overlay-model";
import { shootoutScoreFromDetail } from "@/lib/scoring-vocab";

/** `overlay.ordinal.<n>` — one key per period number the period kernel can reach (`periods.count` is 1..4). Literals. */
const ORDINAL_KEYS: Readonly<Record<number, string>> = {
  1: "overlay.ordinal.1",
  2: "overlay.ordinal.2",
  3: "overlay.ordinal.3",
  4: "overlay.ordinal.4",
};
/** The period numbers a group 1 cfg can reach through a `P<n>` label (the kernel's `periods.count` max). */
export const ORDINAL_NUMBERS: readonly number[] = Object.keys(ORDINAL_KEYS).map(Number);

export const ordinalOf = (n: number, msg: OverlayMsg): string | null => (Object.hasOwn(ORDINAL_KEYS, n) ? msg(ORDINAL_KEYS[n]!) : null);

/** Football's quarters are `["H1","Q2","Q3","Q4"]`: a plan holding `Q2` reads `H1` as quarter 1. */
export const isQuarterPlan = (plan: readonly string[] | undefined): boolean => plan?.includes("Q2") === true;

/**
 * The period label beside a running clock (`1ST HALF`, `QTR 2`, `3RD`, `OVERTIME`), or `null` for a phase this design names
 * no period for. `plan` is `periodPlan` off the wire; absent it, `H1` reads as a half.
 */
export function periodLabel(phase: string, plan: readonly string[] | undefined, msg: OverlayMsg): string | null {
  if (phase === "ET_H1") return msg("overlay.period.ET_H1");
  if (phase === "ET_H2") return msg("overlay.period.ET_H2");
  if (phase === "OT") return msg("overlay.period.OT");
  const overtime = /^OT(\d+)$/.exec(phase);
  if (overtime !== null) return msg("overlay.period.OTn", { n: Number(overtime[1]) });
  if (phase === "H1") return isQuarterPlan(plan) ? msg("overlay.period.Q", { n: 1 }) : msg("overlay.period.H1");
  if (phase === "H2") return msg("overlay.period.H2");
  const quarter = /^Q(\d+)$/.exec(phase);
  if (quarter !== null) return msg("overlay.period.Q", { n: Number(quarter[1]) });
  const period = /^P(\d+)$/.exec(phase);
  if (period !== null) {
    const ordinal = ordinalOf(Number(period[1]), msg);
    return ordinal === null ? null : msg("overlay.period.ordinal", { ordinal });
  }
  return null;
}

/** The quarter number a CLOSED phase names (`H1` in a quarters plan is quarter 1), or null when it is no quarter. */
function quarterClosed(phase: string, plan: readonly string[] | undefined): number | null {
  if (phase === "H1" && isQuarterPlan(plan)) return 1;
  const m = /^Q(\d+)$/.exec(phase);
  return m === null ? null : Number(m[1]);
}

/**
 * The word of the interval an engine break opened (`HT`, `FT`, `ET HT`, `AET`, `END Q1`, `END 2ND`, `END OT`), or `null` for a
 * break this design names no word for. `intermission` is the wire's own (`kind` the engine's `naturalBreaks` kind, `closedPhase`
 * the period the whistle closed):
 *   - the ENGINE says which whistle is the half (`half_time`) — HT, whatever period it closed;
 *   - extra time's own whistles: the first half's is ET HT, the second's AET;
 *   - the last regulation period of a half or quarter match is FT; any other quarter is END Q<n>;
 *   - an ice hockey period (and any `P<n>`) is END <ordinal>; an overtime period is END OT.
 * A `shootout_break` is the shoot-out's own word (`shootoutWord`), which the cell gives precedence — see `clock-cell.tsx`.
 */
export function intervalLabel(i: Pick<OverlayIntermission, "kind" | "closedPhase">, plan: readonly string[] | undefined, msg: OverlayMsg): string | null {
  if (i.closedPhase === "ET_H1") return msg("overlay.clock.etHt");
  if (i.closedPhase === "ET_H2") return msg("overlay.clock.aet");
  if (i.kind === "half_time") return msg("overlay.clock.ht");
  const q = quarterClosed(i.closedPhase, plan);
  if (q !== null) return q === 4 ? msg("overlay.clock.ft") : msg("overlay.clock.endQ", { n: q });
  // A halves plan's first half closed on a kernel that names no half-time kind (an ice hockey cfg of two periods): still the half.
  if (i.closedPhase === "H1") return msg("overlay.clock.ht");
  if (i.closedPhase === "H2") return msg("overlay.clock.ft");
  if (i.closedPhase === "OT" || /^OT\d+$/.test(i.closedPhase)) return msg("overlay.clock.endOt");
  const period = /^P(\d+)$/.exec(i.closedPhase);
  if (period !== null) {
    const ordinal = ordinalOf(Number(period[1]), msg);
    return ordinal === null ? null : msg("overlay.clock.endOrdinal", { ordinal });
  }
  return null;
}

/** What a clock cell of a match in play can be decided by. The overlay reads these off its wire, the hall TV court board off its
 *  view (`server/tv/match-clock.ts`). */
export interface PlayFacts {
  /** The shoot-out, once entered: how many kicks were taken and who kicks next (null: decided, or nobody has kicked yet). */
  shootout: { taken: number; next: string | null } | null | undefined;
  /** The engine's open break, or none. */
  intermission: Pick<OverlayIntermission, "kind" | "closedPhase"> | null | undefined;
  periodPlan: readonly string[] | undefined;
  /** The ticking reading in the sport's direction, or null for none. */
  reading: string | null;
  /** The phase the reading is of. */
  phase: string | undefined;
}

export type PlayCell =
  | { kind: "word"; word: string; source: "shootout" | "interval" }
  | { kind: "reading"; reading: string; period: string | null };

/** What the cell of a match IN PLAY says (rules 1 to 3 of `clock-cell.tsx`'s precedence, and rule 4's nothing): ONE authority
 *  for the stream overlay and the hall TV court board, so the two cannot disagree. */
export function playCellOf(facts: PlayFacts, sportKey: string, msg: OverlayMsg): PlayCell | null {
  // 1. an undecided shoot-out: its word beats whatever interval is still open. `next === null` is the DECIDED one — except
  //    football's reader (`footballNextKicker`), which also answers null before the first kick (nobody has kicked first yet),
  //    so a shoot-out with no kicks is undecided whatever `next` says.
  const so = facts.shootout;
  if (so != null && (so.taken === 0 || so.next !== null)) {
    const word = shootoutWord(sportKey, msg);
    if (word !== null) return { kind: "word", word, source: "shootout" };
  }
  // 2. an open interval.
  if (facts.intermission != null) {
    const word = intervalLabel(facts.intermission, facts.periodPlan, msg);
    if (word !== null) return { kind: "word", word, source: "interval" };
  }
  // 3. a clock.
  if (facts.reading !== null) {
    return { kind: "reading", reading: facts.reading, period: facts.phase === undefined ? null : periodLabel(facts.phase, facts.periodPlan, msg) };
  }
  return null;
}

/** Every dictionary key `periodLabel`, `intervalLabel` and `shootoutWord` can read: what a screen with no dictionary of its own
 *  (the hall TV) is handed. */
export const PLAY_WORD_KEYS = [
  "overlay.period.H1",
  "overlay.period.H2",
  "overlay.period.ET_H1",
  "overlay.period.ET_H2",
  "overlay.period.Q",
  "overlay.period.OT",
  "overlay.period.OTn",
  "overlay.period.ordinal",
  "overlay.ordinal.1",
  "overlay.ordinal.2",
  "overlay.ordinal.3",
  "overlay.ordinal.4",
  "overlay.clock.ht",
  "overlay.clock.ft",
  "overlay.clock.etHt",
  "overlay.clock.aet",
  "overlay.clock.endQ",
  "overlay.clock.endOrdinal",
  "overlay.clock.endOt",
  "overlay.clock.shootout.football",
  "overlay.clock.shootout.hockey",
  "overlay.clock.shootout.icehockey",
] as const;

/** The shoot-out's word per sport (football's penalty kicks, hockey's shoot-out, ice hockey's game-winning shots). */
export function shootoutWord(sportKey: string, msg: OverlayMsg): string | null {
  if (sportKey === "football") return msg("overlay.clock.shootout.football");
  if (sportKey === "hockey") return msg("overlay.clock.shootout.hockey");
  if (sportKey === "icehockey") return msg("overlay.clock.shootout.icehockey");
  return null;
}

/** The decided shoot-out's tally as the engine's own summary carries it (`detail.shootout`, a ROW field), or null when no shoot-out
 *  decided the match: the outcome's METHOD says it was (`shootout`, the engine's word), the summary says the tally. */
export function shootoutTallyOf(live: Pick<OverlayLiveData, "outcome" | "summary">): { home: number; away: number } | null {
  return live.outcome?.method === "shootout" ? shootoutScoreFromDetail(live.summary?.detail) : null;
}

/**
 * The word a DECIDED match's cell says when nothing more specific answers: the whistle it was decided at. The outcome's METHOD is
 * the engine's own (`extra_time` when the match went past regulation); a match that played football's extra-time halves (the plan
 * holds `ET_H2`) ends AET, one that played an overtime period (hockey, ice hockey) ends OT, anything else is full time.
 */
export function finalWordOf(live: Pick<OverlayLiveData, "outcome" | "periodPlan">, msg: OverlayMsg): string {
  if (live.outcome?.method !== "extra_time") return msg("overlay.clock.ft");
  return live.periodPlan?.includes("ET_H2") === true ? msg("overlay.clock.aet") : msg("overlay.clock.endOt");
}
