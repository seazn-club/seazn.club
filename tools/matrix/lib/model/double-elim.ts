// W6 app PR B, Task 14 (T6-i; design §6.6): the sequence model's double-elimination half - the pure parts, no driver and no command class.
//  - the kinds the model adds (OPT-IN: modelCommands({ doubleElim: true }), so every default set and committed seed replays unchanged) and
//    the twelve actions a double-elimination cell is asserted to drive (DOUBLE_ELIM_ACTIONS);
//  - the generator's weights (DOUBLE_ELIM_BIAS), which are what make a sequence reach the grand final and an owed reset;
//  - the declared divergence (carry 1): where the engine's two lines out of a fixture feed ONE fixture, the product has no next match for it
//    although it is not in the last round - the grand final of a bracket with a reset. The model reads that, it does not refuse it;
//  - the lock's code (carry 2): a started next match that is the RESET is refused with the grand-final codes, any other with NEXT_MATCH_STARTED;
//  - the invariants the model judges after every step, over the rows the product shows (doubleElimChecks). The wiring is the REFERENCE's
//    (`doubleElimFeeds`, `doubleElimDeadLines`, RB6-X1 to X3, B1 to B3) - never the engine's generator, which is the thing under test; every
//    expected value is the reference's (resetOwedRB6, loserDropsRB6, placesRB6 through doubleElimPlacesCheck), and every status read is a DB
//    word (`finalized`, `decided`, `forfeited`, `abandoned`), never an engine word.
// Type-only toward state.ts and the runner (the cycle would load them first); the product's strip-types-unloadable files (lib/reset-row.ts
// imports "./bye-line" extensionless) are mirrored, not imported, and model-double-elim.test.ts pins each mirror against the product.
import { DOUBLE_ELIM_REFUSALS } from "../../../../apps/web/src/lib/double-elim-refusals.ts";
import { FORFEIT_REASONS, doubleElimDeadLines, doubleElimFeeds, loserDropsRB6, resetOwedRB6, type Gf1State, type LoserReason } from "@seazn/reference";
import { SEATING_STATUSES, TERMINAL_STATUSES, type ObservedFixture, type ObservedOutcome, type ObservedPlace, type ObservedStage, type ObservedTitle } from "../observed.ts";
import { doubleElimPlacesCheck } from "../reference-bracket.ts";
import { BRACKET_OF } from "../scenarios/terminal-finals.ts";

/** The reset row's ext_key and the first grand final's (the engine's own ids; lib/reset-row.ts RESET_EXT_KEY, GRAND_FINAL_EXT_KEY - pinned). */
export const RESET_EXT_KEY = "gf-reset";
export const GRAND_FINAL_EXT_KEY = "gf";

/** The command kinds a double-elimination cell adds (the other eight of its twelve actions are the default set's kinds). */
export const DOUBLE_ELIM_KINDS = ["Reinstate", "DeclareJoint", "UndoJoint", "SetReset"] as const;
export type DoubleElimKind = (typeof DOUBLE_ELIM_KINDS)[number];

/** The twelve actions the design names (§6.6), each as the kind that drives it: a result, a walkover, a withdrawal, a reinstatement, a
 *  correction, a take-back, joint winners declared, undone, the reset setting changed, a Rebuild, a late player added, the stage completed. */
export const DOUBLE_ELIM_ACTIONS: readonly { readonly action: string; readonly kind: string }[] = Object.freeze([
  { action: "record a result", kind: "Score" },
  { action: "record a walkover", kind: "Walkover" },
  { action: "withdraw", kind: "Withdraw" },
  { action: "reinstate", kind: "Reinstate" },
  { action: "correct a result", kind: "Correct" },
  { action: "take a result back", kind: "Void" },
  { action: "declare joint winners", kind: "DeclareJoint" },
  { action: "undo joint winners", kind: "UndoJoint" },
  { action: "change the reset setting", kind: "SetReset" },
  { action: "Rebuild", kind: "Rebuild" },
  { action: "add a late player", kind: "AddEntrant" },
  { action: "complete the stage", kind: "Complete" },
]);

/** The two GF1 states (RB6-G11) the generator cannot reach, and why - so a cell owes the other five and names these two. Both are settled by a DOUBLE
 *  walkover (`core.forfeit` by "both"), and none of the twelve actions posts one: `Walkover` forfeits ONE side, `Forfeit` (which posts a double) is an
 *  opt-in outside this set, and `Withdraw` runs once per sequence, so it can never empty both seats of a line. `vacant` is GF1 itself double-walked-over
 *  (or both finalists out); `bye_no_wb_champion` is the WB final double-walked-over, the LB champion then taking GF1 unopposed (RB6-F7). Each is driven
 *  by hand in model-double-elim.test.ts and judged by the same checks; model-double-elim.test.ts also fails if the generator ever DOES reach one, so this
 *  list cannot go stale in the other direction. */
export const DOUBLE_ELIM_UNREACHABLE_STATES: Readonly<Record<string, string>> = Object.freeze({
  vacant: "GF1 is settled by a double walkover or both finalists are out; no action posts a double walkover and Withdraw runs once per sequence",
  bye_no_wb_champion: "the WB final must be double-walked-over (no WB champion) while the LB champion lives; no action posts a double walkover",
});

/** A GF1 state the generator DOES reach, too rarely for a cell to be owed it: the WB champion must leave in the window between GF1's two finalists being
 *  seated and GF1's first event, and the weight on Score closes that window at once (raising Withdraw did not buy it: 0 to 2 of 150 runs either way). A cell
 *  PRINTS it (the reach line), model-double-elim.test.ts owes it over 250 fixed-seed runs, and the cell's vacuity lines do not. */
export const DOUBLE_ELIM_RARE_STATES: Readonly<Record<string, string>> = Object.freeze({
  walkover_over_out_finalist: "the WB champion has to leave between GF1 being seated and its first event",
});

/** The generator's weights for a double-elimination cell (modelCommands' `bias`: copies of a kind's arbitrary in the pool). A grand final needs
 *  Start, then a result on every line in feed order, so Start and Score are drawn most; Walkover and Complete a little above one. The two rulings are
 *  raised too (DeclareJoint 4, UndoJoint 3): a ruling is possible only in the window between GF1 being seated and its first event, which the weight on
 *  Score closes quickly, and at the CLI's own defaults (30 commands, 300 runs) the cell met a ruling in 5 runs of 300 and never an Undo - VACUOUS on the
 *  first live-shaped run. Raised, a ruling is met in about 18 of 300 and every action runs. Withdraw stays at one (it runs once per sequence). The reach counts (model-double-elim.test.ts) are what the weights are for (design §11). */
export const DOUBLE_ELIM_BIAS = Object.freeze({ Start: 3, Score: 10, Walkover: 2, Complete: 2, DeclareJoint: 4, UndoJoint: 3 });

// --- The declared divergence (carry 1) ----------------------------------------------------------------------------------------------------------------------------

/** The fixtures where the model's last-round read of X-DW-3 and the product's next-match rule part BY THE ENGINE'S OWN DECLARATION: the first
 *  grand final of a bracket that has a reset (its winner line and its loser line both feed the reset - one fixture, so `feedsNextMatch` says
 *  none), and a two-entrant double elimination's opener (the one fixture nothing feeds). Read off the generator's output, never typed. */
export function declaredDivergences(kind: string, config: Readonly<Record<string, unknown>>, entrants: number, generators: typeof BRACKET_OF = BRACKET_OF): string[] {
  const gen = generators[kind];
  if (gen === undefined || kind !== "double_elim") return [];
  let fixtures: ReturnType<typeof gen>["fixtures"];
  try {
    fixtures = gen(Array.from({ length: entrants }, (_, i) => `e${i + 1}`), config).fixtures;
  } catch {
    return [];
  }
  const hasReset = fixtures.some((g) => g.conditional === true);
  const opener = entrants === 2 ? fixtures.filter((g) => g.homeFrom === undefined && g.awayFrom === undefined).map((g) => g.id) : [];
  const gf1 = hasReset ? fixtures.filter((g) => g.isFinal === true && g.conditional !== true).map((g) => g.id) : [];
  return [...opener, ...gf1];
}

/** The divergences `lastRoundReadDiverges` reported that the engine did NOT declare: what Start still refuses by name (loop F I-5). */
export function unexplainedDivergences(read: { diverges: readonly string[] }, declared: readonly string[]): string[] {
  return read.diverges.filter((id) => !declared.includes(id));
}

// --- The lock's code (carry 2) ---------------------------------------------------------------------------------------------------------------------------------

/** fed-seats.ts startedRefusal: a started next match that is the RESET (told by its key, never `conditional`) is refused with the grand-final codes
 *  of lib/double-elim-refusals.ts - GRAND_FINAL_WINNER_LOCKED, or _JOINT where a joint ruling is what started it; any other with NEXT_MATCH_STARTED.
 *  The statuses are the table's own. Pinned against the product's text by model-double-elim.test.ts. */
export const RESET_LOCK = Object.freeze({
  extKey: "gf-reset",
  plain: Object.freeze({ code: "GRAND_FINAL_WINNER_LOCKED" as const, status: DOUBLE_ELIM_REFUSALS.GRAND_FINAL_WINNER_LOCKED.status }),
  joint: Object.freeze({ code: "GRAND_FINAL_WINNER_LOCKED_JOINT" as const, status: DOUBLE_ELIM_REFUSALS.GRAND_FINAL_WINNER_LOCKED_JOINT.status }),
});

// --- Stored shapes, mirrored (lib/reset-row.ts resetRowFormOrNull) ---------------------------------------------------------------------------------------

export type ResetRowForm = "if_needed" | "owed" | "not_owed" | "played";

/** One row as the invariants read it: the product's stored columns, nothing derived. */
export interface DeRow {
  id: string;
  extKey: string | null;
  status: string;
  home: string | null;
  away: string | null;
  outcome: ObservedOutcome | null;
  isFinal: boolean;
  jointAt: boolean;
  scheduledAt: string | null;
  roundNo: number | null;
}

const OPEN_STATUSES: readonly string[] = ["scheduled", "in_play", "needs_decision"];
const seatCount = (r: Pick<DeRow, "home" | "away">): number => (r.home === null ? 0 : 1) + (r.away === null ? 0 : 1);
/** isStoredVoidLine (lib/bye-line.ts): abandoned, no outcome, no seats. */
export const isVoidShape = (r: Pick<DeRow, "status" | "outcome" | "home" | "away">): boolean => r.status === "abandoned" && r.outcome === null && r.home === null && r.away === null;

/** The reset row's stored form (lib/reset-row.ts resetRowFormOrNull), read from the row alone; null where the shape is none of the four. */
export function resetFormOfRow(r: Pick<DeRow, "status" | "outcome" | "home" | "away">): ResetRowForm | null {
  if (SEATING_STATUSES.includes(r.status)) return "played";
  if (isVoidShape(r)) return "not_owed";
  if (!OPEN_STATUSES.includes(r.status)) return null;
  const n = seatCount(r);
  if (n === 2) return "owed";
  if (n === 0 && r.status === "scheduled" && r.outcome === null) return "if_needed";
  return null;
}

/** Does GF1 hold any settled state - what locks the reset setting (RESET_SETTING_LOCKED, X-DE-9)? A stored status that carries a result. */
export function grandFinalSettled(rows: readonly Pick<DeRow, "extKey" | "status">[]): boolean {
  const gf = rows.find((r) => r.extKey === GRAND_FINAL_EXT_KEY);
  return gf !== undefined && TERMINAL_STATUSES.includes(gf.status);
}

// --- The wiring, the REFERENCE's ---------------------------------------------------------------------------------------------------------------------------

interface Src { key: string; side: "winner" | "loser" }
/** The bracket the reference rules for `n` entrants: every line's key (the engine's fixture id the product stores as ext_key) and the two feeds of
 *  every line that has them. Which feed is `home` is NOT ruled (RB6-D6), so a line's feeds are a pair, never a slot. */
export interface Layout {
  readonly frame: number;
  readonly keys: readonly string[];
  readonly feeds: ReadonlyMap<string, readonly [Src, Src]>;
  readonly wbFinal: string;
  readonly lbFinal: string | null;
}

/** A rulebook line label ("LB 2.2") as the product's key: `lb-r1-i1` (the engine's fixture id; reference-bracket.ts keyOfLine, the same rule). */
export function keyOfLabel(label: string): string {
  const m = /^([WL]B) (\d+)\.(\d+)$/.exec(label);
  if (m === null) throw new Error(`double-elim: '${label}' is no rulebook line label`);
  return `${m[1].toLowerCase()}-r${Number(m[2]) - 1}-i${Number(m[3]) - 1}`;
}

/** The reference's bracket for `n` entrants (frame = the next power of two), with or without the reset; null below two entrants. */
export function layoutOf(n: number, resetOn: boolean): Layout | null {
  if (!Number.isInteger(n) || n < 2) return null;
  let frame = 2;
  while (frame < n) frame *= 2;
  const k = Math.log2(frame);
  const keys: string[] = [];
  const feeds = new Map<string, readonly [Src, Src]>();
  for (let r = 0; r < k; r++) {
    for (let i = 0; i < frame / 2 ** (r + 1); i++) {
      const key = `wb-r${r}-i${i}`;
      keys.push(key);
      if (r > 0) feeds.set(key, [{ key: `wb-r${r - 1}-i${2 * i}`, side: "winner" }, { key: `wb-r${r - 1}-i${2 * i + 1}`, side: "winner" }]);
    }
  }
  const wbFinal = `wb-r${k - 1}-i0`;
  let lbFinal: string | null = null;
  if (frame >= 4) {
    let lastRound = 0;
    for (const l of doubleElimFeeds(frame)) {
      const key = keyOfLabel(l.line);
      keys.push(key);
      feeds.set(key, [{ key: keyOfLabel(l.home.line), side: l.home.side }, { key: keyOfLabel(l.away.line), side: l.away.side }]);
      const round = Number(/^LB (\d+)\./.exec(l.line)?.[1]);
      if (round > lastRound) { lastRound = round; lbFinal = key; }
    }
  }
  // RB6-E3: a frame of 2 has no losers' bracket - the WB final's loser is the LB champion and plays GF1.
  keys.push(GRAND_FINAL_EXT_KEY);
  feeds.set(GRAND_FINAL_EXT_KEY, [{ key: wbFinal, side: "winner" }, lbFinal === null ? { key: wbFinal, side: "loser" } : { key: lbFinal, side: "winner" }]);
  if (resetOn) {
    keys.push(RESET_EXT_KEY);
    feeds.set(RESET_EXT_KEY, [{ key: GRAND_FINAL_EXT_KEY, side: "winner" }, { key: GRAND_FINAL_EXT_KEY, side: "loser" }]);
  }
  return { frame, keys, feeds, wbFinal, lbFinal };
}

const reasonOf = (r: unknown): LoserReason => ((FORFEIT_REASONS as readonly string[]).includes(String(r)) ? (r as LoserReason) : "played");
/** A walkover reason that takes the loser out of the stage (the reference's drop table, from the WB lane: withdrew, disqualified). */
const leaves = (reason: unknown): boolean => loserDropsRB6("double_elim", "WB", reasonOf(reason)) === "out";

/** What a stored row delivers down one of its two lines: an entrant, none (a bye's loser, a double walkover, an entrant who leaves, a joint ruling,
 *  a void line, a held match) or pending (not settled yet). */
type Delivery = { kind: "entrant"; id: string } | { kind: "none" } | { kind: "pending" };

function deliveryOf(r: DeRow, side: "winner" | "loser"): Delivery {
  if (r.jointAt || isVoidShape(r)) return { kind: "none" };
  const o = r.outcome;
  if (o === null || !SEATING_STATUSES.includes(r.status)) return OPEN_STATUSES.includes(r.status) || r.status === "abandoned" ? { kind: "pending" } : { kind: "none" };
  if (o.kind === "double_walkover") return { kind: "none" };
  if (o.kind !== "win" && o.kind !== "award") return { kind: "none" };
  if (side === "winner") return { kind: "entrant", id: o.winner };
  if (o.kind === "award") {
    if (o.loser === null) return { kind: "none" };
    return leaves(o.reason) ? { kind: "none" } : { kind: "entrant", id: o.loser };
  }
  const loser = r.home === o.winner ? r.away : r.home;
  return loser === null ? { kind: "none" } : { kind: "entrant", id: loser };
}

// --- The invariants ------------------------------------------------------------------------------------------------------------------------------------------

export const DE_SEATS_RANKS_CHECK = "model-de-seats-agree-with-ranks";
export const DE_LB_FED_ONCE_CHECK = "model-de-lb-seat-fed-once";
export const DE_DEAD_LINE_CHECK = "model-de-dead-line-holds-no-slot";
export const DE_RESET_FORM_CHECK = "model-de-reset-row-form";
export const DE_TITLE_CHECK = "model-de-title-once-complete";
export const DE_RANKS_COVER_CHECK = "model-de-ranks-cover-every-entrant-once";
/** The stored bracket is the reference's (no more, no fewer lines) once nothing is waiting to be redrawn: the ground the six stand on. */
export const DE_SHAPE_CHECK = "model-de-stored-bracket-is-the-reference";
/** The six checks the brief names, in its order, then the shape guard they stand on. */
export const DOUBLE_ELIM_CHECKS: readonly string[] = Object.freeze([DE_SEATS_RANKS_CHECK, DE_LB_FED_ONCE_CHECK, DE_DEAD_LINE_CHECK, DE_RESET_FORM_CHECK, DE_TITLE_CHECK, DE_RANKS_COVER_CHECK, DE_SHAPE_CHECK]);

/** What the product served at completion. `title: undefined` is a completion read through a door that carries places and no title (the standings of a
 *  stage a joint ruling completed: the stage_completed event is answered only to the Complete that wrote it); the title is then the rows' own. */
export interface DeCompletion { places: readonly ObservedPlace[] | null; title?: ObservedTitle | null }
export interface DeView {
  rows: readonly DeRow[];
  /** The division's entrants, in draw order (withdrawn ones included). */
  entrants: readonly string[];
  /** The stage config's setting NOW, as the product's stage read says it. */
  resetOn: boolean;
  /** The stage reads `complete` (the product's stage list, never the model's memory of Complete). */
  completed: boolean;
  /** What the completion served, when the model saw it; null when it did not (the stage completed through a ruling, or the driver serves none). */
  completion: DeCompletion | null;
  /** The roster grew since the lines were drawn (a stale pre-Start draw): the stored bracket is not expected to be the reference's yet. */
  stale: boolean;
  /** W6 follow-up 2 (the signed mid-correction design). The model SAW this completion decided by a RESULT (every line settled and a champion or a vacant title,
   *  never a joint ruling) at an earlier or this step: only then is a complete stage with a line open the DESIGNED state (a deciding result taken back, or the
   *  reset a corrected GF1 now owes). A stage first seen complete with a line open, or last decided by a joint ruling (which only UndoJoint takes back, and that
   *  reopens the stage), has no such history and stays a stale-complete. Absent reads as false. */
  decidedBefore?: boolean;
  /** The ranks the standings door serves NOW, read only while the stage is mid-correction; `null` is a door that served none, absent is "not read". */
  served?: readonly ObservedPlace[] | null;
  /** The bracket was decided AGAIN by a result (a champion) and the standings door served no numbered ranks when the model read it: a complete stage decided by a
   *  result serves its places, so this is a failure. Joint and vacant titles are not asked it (a level table may be served `rank: null`, so that stays counted). */
  redecidedUnserved?: boolean;
}
export interface DeCheck { id: string; checked: number; fails: string[] }

/** GF1's state as the reference names it (RB6-G11), read from the stored rows - their outcomes and the reference's wiring, never a seat's side
 *  (RB6-D6); null where the rows cannot say. */
export function gf1StateOf(rows: readonly DeRow[], layout: Layout): Gf1State | null {
  const byKey = new Map(rows.flatMap((r) => (r.extKey === null ? [] : [[r.extKey, r] as const])));
  const gf = byKey.get(GRAND_FINAL_EXT_KEY);
  if (gf === undefined) return null;
  if (!TERMINAL_STATUSES.includes(gf.status) || gf.status === "cancelled") return "unsettled";
  if (gf.jointAt) return "joint";
  if (isVoidShape(gf)) return "vacant";
  const o = gf.outcome;
  if (o === null) return null;
  if (o.kind === "double_walkover") return "vacant";
  if (o.kind !== "win" && o.kind !== "award") return null;
  const feeds = layout.feeds.get(GRAND_FINAL_EXT_KEY)!;
  const champ = (i: 0 | 1): string | null => {
    const src = feeds[i];
    const row = byKey.get(src.key);
    const d = row === undefined ? null : deliveryOf(row, src.side);
    return d !== null && d.kind === "entrant" ? d.id : null;
  };
  const wbChampion = champ(0);
  const lbChampion = champ(1);
  if (o.kind === "award" && o.loser === null) {
    // Settled with no loser: nobody was beaten. RB6-F7 (`bye_no_wb_champion`) is the LB champion's walk-over of a GF1 whose WB final was a double
    // walkover - no WB champion. The WB champion's own solo walkover (no LB champion ever arrived) is the WB champion's win: no reset either way,
    // but it is NOT RB6-F7's shape (reading both as one hid which one a fake had broken).
    if (o.winner === lbChampion) return "bye_no_wb_champion";
    if (o.winner === wbChampion) return "wb_won";
    return null;
  }
  if (o.kind === "award" && leaves(o.reason) && o.winner === lbChampion) return "walkover_over_out_finalist";
  if (o.winner === wbChampion) return "wb_won";
  if (o.winner === lbChampion) return "lb_won";
  return null;
}

/** GF1's state over a whole view (the layout built here): null where the rows cannot say, or no layout exists for the field. */
export function gf1StateOfView(rows: readonly DeRow[], entrants: number, resetOn: boolean): Gf1State | null {
  const layout = layoutOf(entrants, resetOn);
  return layout === null ? null : gf1StateOf(rows, layout);
}

/** The exit of every entrant the rows put OUT of the stage: a loss in the losers' bracket, a walkover over an entrant the reason takes out
 *  (loserDropsRB6 says "out"), either side of a double walkover. A first-grand-final loss is no exit (the reset may still be owed). Read from the
 *  stored outcomes, never from the product's own places. */
function exitsOf(rows: readonly DeRow[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const o = r.outcome;
    if (r.extKey === null || o === null || r.jointAt || !SEATING_STATUSES.includes(r.status)) continue;
    const key = r.extKey;
    const lb = key.startsWith("lb-");
    const exit = (id: string | null): void => { if (id !== null && !out.has(id)) out.set(id, key); };
    if (o.kind === "double_walkover") { exit(r.home); exit(r.away); }
    else if (o.kind === "win" && lb) exit(r.home === o.winner ? r.away : r.home);
    else if (o.kind === "award" && o.loser !== null && (lb || leaves(o.reason))) exit(o.loser);
  }
  return out;
}

/** Every key reachable down any feed of `from`, along the reference's wiring. */
function downstream(layout: Layout, from: string): Set<string> {
  const seen = new Set<string>();
  const walk = (k: string): void => {
    for (const [key, [a, b]] of layout.feeds) {
      if ((a.key === k || b.key === k) && !seen.has(key)) {
        seen.add(key);
        walk(key);
      }
    }
  };
  walk(from);
  return seen;
}

/** The row as the reference reads it. Ruling 116 (X-WD-3): a walkover over a WITHDRAWN entrant names her as the award's loser though she holds no seat
 *  in the line (her seat stays empty and dead), and the reference reads an award's loser as one of the line's two seats - so she is carried in the
 *  empty side, as the product's own ranks read that award (a loser with no seat is the one who left). Every other row is passed as it is. */
const toObserved = (r: DeRow): ObservedFixture => {
  const o = r.outcome;
  const leaver = o !== null && o.kind === "award" && o.loser !== null && o.loser !== r.home && o.loser !== r.away ? o.loser : null;
  const home = leaver !== null && r.home === null ? leaver : r.home;
  const away = leaver !== null && r.home !== null && r.away === null ? leaver : r.away;
  return { id: r.id, stageId: "s", poolId: null, roundNo: r.roundNo, home, away, status: r.status, outcome: r.outcome, declared: null, extKey: r.extKey, isFinal: r.isFinal };
};

const decides = (r: DeRow | undefined): r is DeRow => r !== undefined && TERMINAL_STATUSES.includes(r.status) && (r.jointAt || (r.outcome !== null && ["win", "award", "double_walkover"].includes(r.outcome.kind)));

/** The titleholder(s) the stored rows crown: the reset's when it was played (or ruled on), else GF1's; null when no deciding match has a result. */
export function titleOfRows(rows: readonly DeRow[]): ObservedTitle | null {
  const byKey = new Map(rows.flatMap((r) => (r.extKey === null ? [] : [[r.extKey, r] as const])));
  const reset = byKey.get(RESET_EXT_KEY);
  const deciding = decides(reset) && resetFormOfRow(reset) === "played" ? reset : byKey.get(GRAND_FINAL_EXT_KEY);
  if (!decides(deciding)) return null;
  if (deciding.jointAt) return deciding.home !== null && deciding.away !== null ? { kind: "joint", winners: [deciding.home, deciding.away] } : null;
  const o = deciding.outcome!;
  if (o.kind === "double_walkover") return { kind: "vacant", finalists: [deciding.home, deciding.away].filter((x): x is string => x !== null) };
  return o.kind === "win" || o.kind === "award" ? { kind: "champion", champion: o.winner } : null;
}

/** Is the bracket DECIDED as its rows stand: no line open and a title (a champion, a joint ruling, a vacant one)? The model's own reading of what the product
 *  asks before it completes a bracket and before it seeds from one (`isBracketStageComplete`, `bracketStageIsDecided`): never a line waiting for a result. A stage
 *  that reads `complete` while this is false is MID-CORRECTION (W4 T14, RB4-Q5, X-FR-6) when it was decided at completion, a stale-complete when it never was. */
export function bracketDecided(rows: readonly DeRow[]): boolean {
  return rows.length > 0 && !rows.some((r) => OPEN_STATUSES.includes(r.status)) && titleOfRows(rows) !== null;
}

/** What a step reached, for the reach counts (design §11): GF1 seated with both finalists, and a reset the rows OWE (seated, or played). */
export function reachOf(rows: readonly DeRow[]): { gf1: boolean; owedReset: boolean } {
  const gf = rows.find((r) => r.extKey === GRAND_FINAL_EXT_KEY);
  const reset = rows.find((r) => r.extKey === RESET_EXT_KEY);
  const form = reset === undefined ? null : resetFormOfRow(reset);
  return { gf1: gf !== undefined && gf.home !== null && gf.away !== null, owedReset: form === "owed" || form === "played" };
}

/** The invariants, over the rows the product shows now. Each reports the items it judged (zero where the cell has not met the case it guards: the
 *  step totals, R25); `abstained` is true when the rows are not the field's bracket YET (a stale draw), where nothing could be judged. */
export interface DeJudged {
  checks: DeCheck[];
  /** The shape check stood aside: the roster grew since the draw, so the stored bracket is not expected to be the reference's yet. Counted by the caller. */
  abstained: boolean;
  /** Rows holding a slot (`scheduledAt`) this step. Zero over a whole cell means the dead-line check never had a dated line to find on a dead one. */
  dated: number;
}
export function doubleElimChecks(v: DeView): DeJudged {
  const checks: DeCheck[] = DOUBLE_ELIM_CHECKS.map((id) => ({ id, checked: 0, fails: [] }));
  const at = (id: string): DeCheck => checks.find((c) => c.id === id)!;
  const dated = v.rows.filter((r) => r.scheduledAt !== null).length;
  const layout = layoutOf(v.entrants.length, v.resetOn);
  if (v.rows.length === 0 || layout === null) return { checks, abstained: false, dated };
  const keys = new Set(v.rows.flatMap((r) => (r.extKey === null ? [] : [r.extKey])));
  const missing = layout.keys.filter((k) => !keys.has(k));
  const extra = [...keys].filter((k) => !layout.keys.includes(k));
  const shape = at(DE_SHAPE_CHECK);
  if (missing.length > 0 || extra.length > 0 || keys.size !== v.rows.length) {
    if (v.stale) return { checks, abstained: true, dated };
    shape.checked++;
    shape.fails.push(`the stored bracket (${v.rows.length} rows, ${keys.size} keys) is not the reference's double elimination for ${v.entrants.length} entrants, reset ${v.resetOn ? "on" : "off"}${missing.length > 0 ? `: missing ${missing.join(", ")}` : ""}${extra.length > 0 ? `; unexpected ${extra.join(", ")}` : ""}`);
    return { checks, abstained: false, dated };
  }
  shape.checked++;
  const byKey = new Map(v.rows.map((r) => [r.extKey!, r] as const));

  // 4. The reset row: its stored form agrees with resetOwedRB6 of the stored GF1, and an owed reset's seats are both there. GF1 settled yet unreadable (no
  // one of the reference's seven states fits its stored outcome) is a failure BY NAME, never a step that skips the judgment: a state that maps to null
  // would otherwise switch this whole block off for exactly the states it exists to judge.
  {
    const c = at(DE_RESET_FORM_CHECK);
    const reset = byKey.get(RESET_EXT_KEY);
    if (reset !== undefined) {
      c.checked++;
      const state = gf1StateOf(v.rows, layout);
      const gf = byKey.get(GRAND_FINAL_EXT_KEY)!;
      if (state === null) {
        c.fails.push(`GF1 (${gf.status}${gf.jointAt ? ", joint ruled" : ""}, outcome ${JSON.stringify(gf.outcome)}) reads as none of the reference's seven states, so whether the reset (${reset.status}, ${seatCount(reset)} of 2 seats) is owed cannot be said`);
      } else {
        const owed = resetOwedRB6("reset_if_needed", state);
        const form = resetFormOfRow(reset);
        const wanted: readonly ResetRowForm[] = state === "unsettled" ? ["if_needed"] : owed ? ["owed", "played"] : ["not_owed"];
        const shapeWords = `${reset.status}, ${seatCount(reset)} of 2 seats`;
        if (form === null) c.fails.push(`the reset row (${shapeWords}) is none of the four stored forms; GF1 is ${state}`);
        else if (!wanted.includes(form)) c.fails.push(`GF1 is ${state}, so the reset is ${state === "unsettled" ? "not owed yet" : owed ? "owed" : "not owed"} and its form must be ${wanted.join(" or ")} - the stored reset (${shapeWords}) is ${form}`);
        // A played reset was played by two: both finalists are still on its row, whatever the form says (the `played` form is a status, not a seating).
        else if (form === "played" && seatCount(reset) !== 2) c.fails.push(`the reset is played (${shapeWords}) but a played reset holds both finalists`);
      }
    }
  }

  // 2. Each LB seat is fed at most once, and only by its own feeds: an occupied seat holds exactly an entrant one of the line's two feeds delivers,
  // and the two seats hold two different entrants.
  {
    const c = at(DE_LB_FED_ONCE_CHECK);
    for (const r of v.rows) {
      if (r.extKey === null || !r.extKey.startsWith("lb-")) continue;
      const feeds = layout.feeds.get(r.extKey);
      if (feeds === undefined) continue;
      const delivered = feeds.map((f) => ({ f, d: deliveryOf(byKey.get(f.key)!, f.side) }));
      for (const who of [r.home, r.away]) {
        if (who === null) continue;
        c.checked++;
        const from = delivered.filter((x) => x.d.kind === "entrant" && x.d.id === who);
        if (from.length === 0) c.fails.push(`${r.extKey} seats ${who}, whom neither of its feeds (${feeds.map((f) => `the ${f.side} of ${f.key}`).join(", ")}) delivers`);
      }
      if (r.home !== null && r.home === r.away) c.fails.push(`${r.extKey} seats ${r.home} on both sides`);
    }
  }

  // 3. A line with a draw-dead seat holds no slot: the reference's dead lines of the draw, every stored void line, and every walked-over bye line.
  {
    const c = at(DE_DEAD_LINE_CHECK);
    const judged = new Set<string>();
    const noSlot = (r: DeRow, why: string): void => {
      judged.add(r.id);
      c.checked++;
      if (r.scheduledAt !== null) c.fails.push(`${r.extKey ?? r.id} (${why}) holds the slot ${r.scheduledAt}`);
    };
    for (const dead of doubleElimDeadLines(v.entrants.length)) {
      const key = `lb-r${dead.round - 1}-i${dead.game - 1}`;
      const row = byKey.get(key);
      if (row === undefined) { c.checked++; c.fails.push(`the draw's dead line LB ${dead.round}.${dead.game} has no stored row ${key}`); continue; }
      noSlot(row, `LB ${dead.round}.${dead.game}, ${dead.dead} dead seat${dead.dead === 1 ? "" : "s"} in the draw`);
      if (dead.dead === 2 && !isVoidShape(row)) c.fails.push(`${key} (LB ${dead.round}.${dead.game}) has two dead seats yet is stored ${row.status} with ${seatCount(row)} seat(s), not the stored void line`);
    }
    for (const r of v.rows) {
      if (judged.has(r.id)) continue;
      const o = r.outcome;
      if (isVoidShape(r)) noSlot(r, "a stored void line");
      else if (r.extKey !== null && r.extKey.startsWith("lb-") && r.status === "forfeited" && o !== null && o.kind === "award" && o.loser === null && seatCount(r) === 1) noSlot(r, "a line walked over by bye");
    }
  }

  // 1. Seats agree with ranks: an entrant the rows put out is seated nowhere later; and, once the completion is in hand, its places are the
  // reference's (placesRB6 over the exits read off the same rows).
  {
    const c = at(DE_SEATS_RANKS_CHECK);
    for (const [entrant, exitKey] of exitsOf(v.rows)) {
      c.checked++;
      for (const later of downstream(layout, exitKey)) {
        const row = byKey.get(later);
        if (row !== undefined && (row.home === entrant || row.away === entrant)) c.fails.push(`${entrant} is out at ${exitKey} and is seated at ${later}`);
      }
    }
    if (v.redecidedUnserved === true) {
      c.checked++;
      c.fails.push("the bracket was decided again by a result and the standings door serves no ranks: the correction must rewrite the ranks the stage was decided with, and serve them");
    }
    const midCorrection = v.completed && !bracketDecided(v.rows) && v.decidedBefore === true;
    // W6 follow-up 2: MID-CORRECTION. The stage reads complete, a line is back in play, and the model saw it decided: the design keeps the OLD ranks standing
    // (refreshCompletedBracketPlacementTx rewrites them only once the bracket is decided again), so the door must still serve exactly the ranks the stage was
    // last decided with. The reference's places are not asked of rows that are not decided - those ranks are not the rows' to explain until they are.
    if (midCorrection && v.completion !== null && v.completion.places !== null && v.served !== undefined) {
      const standing = v.completion.places;
      if (v.served === null) {
        c.checked++;
        c.fails.push("the stage reads complete with a line back in play, and the standings door serves no ranks: the ranks it was decided with must stand until it is decided again");
      } else {
        c.checked += standing.length;
        const now = new Map(v.served.map((p) => [p.entrantId, p.rank] as const));
        if (v.served.length !== standing.length) c.fails.push(`the stage is mid-correction and the standings door serves ${v.served.length} ranks, the ranks it was decided with are ${standing.length}`);
        for (const p of standing) {
          const got = now.get(p.entrantId);
          if (got !== p.rank) c.fails.push(`${p.entrantId} was ranked ${p.rank} when the stage was decided and the stage is mid-correction (a line is back in play): the standings door serves ${got === undefined ? "no rank" : `rank ${got}`}, the old ranks must stand`);
        }
      }
    }
    if (v.completed && !midCorrection && v.completion !== null && v.completion.places !== null) {
      const stage: ObservedStage = {
        id: "s", seq: 1, kind: "double_elim", config: { bracketReset: v.resetOn }, field: [...v.entrants], fieldSource: "division",
        fixtures: v.rows.map(toObserved), standings: [], generates: [], pairRounds: [],
        complete: { status: 200, code: null, completed: true, finalRanks: v.completion.places.map((p) => p.entrantId), places: v.completion.places, title: v.completion.title === undefined ? titleOfRows(v.rows) : v.completion.title },
      };
      const placed = doubleElimPlacesCheck(stage);
      c.checked += placed.checked;
      for (const m of placed.mismatches) c.fails.push(`${m.entrantId ?? "the completion"}: ${m.why}`);
    }
  }

  // 5. Once complete: no line open, and exactly one champion or a declared title - agreeing with the completion when the model saw it.
  {
    const c = at(DE_TITLE_CHECK);
    if (v.completed) {
      c.checked++;
      // MID-CORRECTION (W6 follow-up 2): a complete stage whose line is back in play is the designed state ONLY with a decided history behind it. The open line and
      // the missing champion are then the take-back itself, so neither is a fault; without the history (first seen complete with a line open) the stage is a
      // stale-complete and both stay failures. One title only is asked either way.
      const midCorrection = !bracketDecided(v.rows) && v.decidedBefore === true;
      const open = v.rows.filter((r) => OPEN_STATUSES.includes(r.status));
      if (open.length > 0 && !midCorrection) c.fails.push(`the stage is complete and ${open.map((r) => r.extKey ?? r.id).join(", ")} is still ${open[0].status}`);
      const jointRows = v.rows.filter((r) => r.jointAt);
      if (jointRows.length > 1) c.fails.push(`${jointRows.length} fixtures hold a joint ruling (${jointRows.map((r) => r.extKey ?? r.id).join(", ")}): one title only`);
      const title = titleOfRows(v.rows);
      if (midCorrection) {
        // nothing more: the title is owed again when the bracket is decided again, and the completion's own is the one it was decided with.
      } else if (title === null) c.fails.push("the stage is complete and its rows crown nobody and declare no title");
      else if (v.completion !== null && v.completion.title !== undefined) {
        const t = v.completion.title;
        if (t === null) c.fails.push("the completion carried no title: a completed double elimination crowns a champion or declares one");
        else if (t.kind !== title.kind) c.fails.push(`the completion's title is ${t.kind}, the rows' is ${title.kind}`);
        else if (t.kind === "champion" && title.kind === "champion" && t.champion !== title.champion) c.fails.push(`the completion crowns ${t.champion}, the deciding match was won by ${title.champion}`);
        else if (t.kind === "joint" && title.kind === "joint" && [...t.winners].sort().join() !== [...title.winners].sort().join()) c.fails.push(`the completion names joint winners ${t.winners.join(" and ")}, the ruling is on ${title.winners.join(" and ")}`);
      }
    }
  }

  // 6. Ranks cover every entrant once.
  {
    const c = at(DE_RANKS_COVER_CHECK);
    if (v.completed && v.completion !== null) {
      const places = v.completion.places;
      if (places === null || places.length === 0) {
        c.checked++;
        c.fails.push("the completion served no places");
      } else {
        c.checked += v.entrants.length;
        const seen = new Map<string, number>();
        for (const p of places) seen.set(p.entrantId, (seen.get(p.entrantId) ?? 0) + 1);
        for (const e of v.entrants) if ((seen.get(e) ?? 0) !== 1) c.fails.push(`${e} is ranked ${seen.get(e) ?? 0} times, not once`);
        for (const id of seen.keys()) if (!v.entrants.includes(id)) c.fails.push(`${id} is ranked but is no entrant of the division`);
      }
    }
  }
  return { checks, abstained: false, dated };
}
