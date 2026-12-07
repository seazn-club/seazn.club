// The model the fast-check commands mutate, and the check that runs after
// every command (design §7.5 item 1):
//  - the step-safe invariants (I6, I7, I8 — invariants.ts STEP_INVARIANTS)
//    over what the product shows now, reused unchanged;
//  - the orientation check, which sees the duplicate I7 cannot at legs ≥ 2;
//  - fold parity for every fixture whose whole ledger the model knows;
//  - and, in the commands, every refusal named, every refusal of a command
//    the model holds legal a violation, and the roster lock an EXPECTED
//    refusal — as is a knockout take-back once the match it feeds has
//    started (NEXT_MATCH_LOCK, ruling RR-1).
// Every ledger that goes unknown is counted (`unknowns`), every step is
// classed (`steps`), and informativeSteps() fails a cell with none that told
// the model anything (R25).
// W1-driving Task 14 (ruling 49, D6): a team division fields full catalog
// rosters and PUTs a lineup per fixture side before its first post — by the
// scenario harness's own rule (lineup-plan.ts, shared with ensureLineups;
// fix round 1, T14-R3) — and a row the model does not drive is refused by
// family (ModelUnsupported).
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import { EngineError, forbidsLevelResult, isLevelOutcome, playRecorded, type StageKind } from "@seazn/engine/core";
import { RefusedCall, nextMatchFixtureId, type EntrantInput, type EntrantMember, type EntrantRow, type FixtureRow, type FixtureStateOut, type OrganiserDriver } from "../driver/types.ts";
import { isRootKnockoutStage, isRootTableStage, isRunningRootSwiss } from "../../../../apps/web/src/lib/open-entry-stages.ts";
import { stagesForRow, type RowKey, type StagePostBody } from "../catalogue.ts";
import { unplayedBoard } from "../fold.ts";
import { evaluateStepInvariants } from "../invariants.ts";
import type { CheckResult } from "../results.ts";
import { sameOutcome, toObservedOutcome, type GenerateObs, type ObservedFixture, type ObservedOutcome, type ObservedRun } from "../observed.ts";
import { NotAWave, WAVE_ID, type Route } from "../routing.ts";
import { lineupItems, lineupWarningLine, putOwedLineups, type LineupSink } from "../scenarios/lineup-plan.ts";
import { entrantName, rosterMembers, rosterSize } from "../scenarios/rosters.ts";
import { BRACKET_OF } from "../scenarios/terminal-finals.ts";
import { hasNoNextMatch, wireGraph } from "../scenarios/w2b-checks.ts";
import { decidersOffRulesFor, entrantKindFor, resolveSportCfg, sportModule, stageCfg } from "../sport-cfg.ts";
import { RESET_LOCK, bracketDecided, doubleElimChecks, gf1StateOfView, reachOf, titleOfRows, type DeCompletion, type DeRow, type DoubleElimKind } from "./double-elim.ts";
import type { Gf1State } from "@seazn/reference";
import { foldLedger, ledgerEnvelopes, liveEntries, type LedgerEntry } from "./ledger-fold.ts";
import { COURTS_CHECK, americanoChecks, americanoRows, matchStarted, newAmericanoModel, type AmericanoKind, type AmericanoModel } from "./americano.ts";

export const COMMAND_KINDS = ["Start", "AddEntrant", "Withdraw", "Score", "Walkover", "Void", "Correct", "Generate", "Rebuild", "Complete"] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];
/** W2a (finding 24): commands a model run asks for BY NAME, never part of the default set — so the default arbitrary
 *  array, every committed seed and every cell's counts replay byte for byte. `modelCommands({ settle: true })`
 *  appends Settle, and W2b's `modelCommands({ forfeit: true })` appends Forfeit (D10), each on its own flag. */
export const OPT_IN_KINDS = ["Settle", "Forfeit"] as const;
export type OptInKind = (typeof OPT_IN_KINDS)[number];
/** W6 app PR B, Task 14 (T6-i): the kinds a double-elimination cell adds, opt in on their OWN flag - `modelCommands({ doubleElim: true })` - and
 *  kept out of OPT_IN_KINDS so that list, every default set and every committed seed read as they did (double-elim.ts). */
export { DOUBLE_ELIM_KINDS, type DoubleElimKind } from "./double-elim.ts";
export type AnyCommandKind = CommandKind | OptInKind | DoubleElimKind | AmericanoKind;

/** One fixture as the model knows it. `ledger` is every event the model
 *  posted to it, in order — or null once events the model did not write may
 *  exist (a withdrawal cascade, a refused post, a fixture first seen under
 *  way). Fold parity judges only a known, non-empty ledger. `round` is the
 *  product's round_no, which a bracket's feeds run up (nextMatchMayHaveStarted). */
export interface FixtureModel {
  id: string; round: number | null; home: string | null; away: string | null; status: string; ledger: LedgerEntry[] | null;
  /** The row's ext_key as the product stored it (a double elimination's `gf`, `gf-reset`, `lb-r1-i0`); absent where the source serves none. */
  extKey?: string | null;
  /** A joint ruling stands on the row (joint_winners_at): the row is `decided` with no outcome and no events. */
  jointAt?: boolean;
}

export class ModelViolation extends Error {
  readonly check: string;
  readonly evidence: string[];
  /** The product's own answer when the product refused (RefusedCall.message,
   *  redacted), appended to the evidence as its last line; null for a
   *  violation the harness judged on its own. The ONLY text a committed
   *  case's `match` is tested against (T15 fix round 3, M-3): never the
   *  harness's own lines. */
  readonly said: string | null;
  constructor(check: string, evidence: string[], said: string | null = null) {
    const all = said === null ? evidence : [...evidence, said];
    super(`${check}: ${all.slice(0, 3).join("; ")}`);
    this.name = "ModelViolation";
    this.check = check;
    this.evidence = all;
    this.said = said;
  }
}

/** How a step ended. Only an accepted step whose ledgers stayed known is
 *  informative: a refusal (ordinary or expected) changed nothing, and an
 *  "unknown" step left a ledger the model can no longer fold. */
export type StepVerdict = "accepted" | "refused" | "expected-refusal" | "unknown";
export interface StepRecord { cmd: string; verdict: StepVerdict }
/** A ledger that went unknown because the product's event count stopped
 *  matching the model's: a post answered on the SEQ_CONFLICT retry, or a tip
 *  that moved under the model (a second writer) — or a fed match whose events
 *  the model cannot see, so a NEXT_MATCH_STARTED refusal over it could be
 *  judged neither right nor wrong (ruling RR-1, fix round 3). */
export interface UnknownLedger { cause: "retried" | "tip-moved" | "next-match-unverified"; fixture: string; detail: string }
export interface CommandCounts { ran: number; accepted: number; refused: number; expected: number; unexpected: number }

export interface ModelState {
  readonly sport: string;
  readonly variant: string;
  readonly cfg: unknown;
  readonly kind: "individual" | "pair" | "team";
  readonly stageKind: string;
  /** The stage's config as the model knows it; a SetReset the product accepted replaces it (double elimination's `bracketReset`). */
  stageConfig: Readonly<Record<string, unknown>>;
  /** The `config.rules` the model POSTED with its stage (R-T12-3; every decider off on a bracket), never the read-back. */
  readonly stageRules: Readonly<Record<string, unknown>> | undefined;
  readonly divisionId: string;
  readonly stageId: string;
  readonly tag: string;
  entrants: string[];
  withdrawn: Set<string>;
  started: boolean;
  completed: boolean;
  /** An entrant arrived while the stage already had fixtures (#879's trigger —
   *  pre-Start: Generate, AddEntrant, Generate). Cleared by the event that
   *  re-seats the grown field: an accepted Generate or Rebuild. */
  lateEntry: boolean;
  /** Posts made, for idempotency prefixes unique within the run. */
  posts: number;
  fixtures: Map<string, FixtureModel>;
  generates: GenerateObs[];
  counts: Record<CommandKind, CommandCounts> & Partial<Record<OptInKind | DoubleElimKind | AmericanoKind, CommandCounts>>;
  /** W2a: every core.settle the model's Settle command posted, accepted or refused, in order (status 200 when accepted). */
  settles: { status: number; code: string | null }[];
  /** W2b: every core.forfeit the model's Forfeit command posted, accepted or refused, in order (status 200 when accepted). */
  forfeits: { status: number; code: string | null }[];
  /** Items each step check judged, summed over steps (R25: a cell owes > 0). */
  stepChecks: Map<string, number>;
  /** Fixtures whose product outcome matched the engine's fold of the known ledger, summed over steps. */
  foldParity: number;
  fenced: Map<string, number>;
  history: string[];
  /** One per step that completed its check, in order. */
  steps: StepRecord[];
  unknowns: UnknownLedger[];
  /** Known product findings met on the way, by id: counted, never a stop. */
  findings: Map<string, { count: number; evidence: string[] }>;
  /** Each team entrant's roster as the product read it back (Task 14); empty on any other kind. */
  rosters: Map<string, readonly EntrantMember[]>;
  /** fixture id → the sides whose lineup the model PUT: ensureLineups'
   *  rec.lineupSides, keyed on fixture AND side (T45-R2). */
  lineupSides: Map<string, Set<string>>;
  /** fixture id → the division entrants it seated when the model posted to
   *  it: decideFixture's rec.teamPosts. Team divisions only. */
  teamPosts: Map<string, string[]>;
  /** Lineups PUT, summed (ensureLineups' rec.lineupsPut). */
  lineupsPut: number;
  /** W6 app PR B, Task 14 (T6-i): present only on a double-elimination cell that opted in (newModelState's `doubleElim`). */
  doubleElim?: DoubleElimModel;
  /** W7a app PR B, Task 12: present on an americano or mexicano row's cell (the stage kind decides; americano.ts). */
  americano?: AmericanoModel;
}

/** What a double-elimination cell remembers beyond the rows: the completion it was served (places and title), the steps whose rows were a stale
 *  draw (judged by nothing, counted), and what the sequence reached (the reach counts the generator's weights are owed, design §11). */
export interface DoubleElimModel {
  completion: DeCompletion | null;
  /** Steps the shape check stood aside for (a stale draw), and the steps the checks read at all (the denominator that bounds the abstentions). */
  abstained: number;
  judgedSteps: number;
  /** Rows holding a slot, summed over the judged steps: zero over a cell means no dead line could ever be caught holding one. */
  datedRowSteps: number;
  /** The cell asked the product to date its lines at Start (the driver's putScheduleSettings door, newModelState); false where the driver has none. */
  datesAtStart: boolean;
  /** The reference's GF1 states this sequence's rows reached (RB6-G11). */
  gf1States: Set<Gf1State>;
  /** Stages a joint ruling completed (no completion was served to a Complete): read through the standings door, `judged` against the reference
   *  when it served every entrant a rank, `unserved` when it did not (a refusal, no rows, a level-null rank). */
  ruling: { completions: number; judged: number; unserved: number };
  /** The standings were read for the current completion already. */
  ruledRead: boolean;
  /** W6 follow-up 2 (the signed mid-correction design). The model's LAST decided read of this complete stage was a RESULT (every line settled, a champion or a vacant
   *  title - never a joint ruling): the history that makes a complete stage with a line back in play the designed state and not a stale-complete. A joint ruling
   *  clears it (nothing to take back; UndoJoint reopens the stage), and so does a stage that no longer reads complete. */
  seenDecided: boolean;
  /** What the rows held when the stage was last seen decided (their results, not their ids): a later decided read with other results is a bracket decided AGAIN
   *  (a correction moved it), whose stored ranks the product refreshes and the model reads again. Null until the first decided read. */
  decidedKey: string | null;
  /** The mid-correction state, counted: steps spent in it (a complete stage with a line back in play, after it was decided), the comparisons of the ranks the door
   *  serves against the ranks the stage was decided with (`judged`), steps where the door was not read because no ranks were in hand (`unread`), and the times
   *  the stage was decided AGAIN with other results and its served ranks read (`redecided`; `redecidedUnserved` of them the door served none of). */
  mid: { steps: number; judged: number; unread: number; redecided: number; redecidedUnserved: number };
  reached: { gf1: boolean; owedReset: boolean; completed: boolean; joint: boolean; resetOff: boolean; midCorrection: boolean; redecided: boolean };
  /** Entrants the organiser reinstated: the model keeps them out of the bracket (the product places nobody by itself), and reinstates each once. */
  reinstated: Set<string>;
}

/** The fixture statuses the product reads as VOID — not a meeting, dropped
 *  from the table (lib/fixture-engine-status.ts engineFixtureStatus; pinned by
 *  model-core.test.ts). A void fixture's ad-hoc replay (usecases/stages/ad-hoc.ts addFixture:
 *  "a replay, a friendly, …") is then the pair's one meeting (carry d). */
export const VOID_STATUSES: readonly string[] = Object.freeze(["abandoned", "cancelled"]);

/** The model's own step check beside I7 (carry c). */
export const ORIENTATION_CHECK = "model-rr-orientation";
/** The stage kinds ORIENTATION_CHECK judges (round robins); on any other it counts nothing. */
export const ORIENTATION_STAGE_KINDS: readonly string[] = Object.freeze(["league", "group"]);
/** A named refusal of a command the model holds legal (ruling I-1). */
export const UNEXPECTED_REFUSAL = "model-unexpected-refusal";
/** A refusal the product did not name (isNamedRefusal: any 5xx, a code-less
 *  or generic-code 4xx) where no known finding explains it. */
export const REFUSAL_NAMED = "model-refusal-named";
/** The roster lock: a latecomer accepted after Start, or a refusal that still changed the roster. */
export const ROSTER_LOCK_CHECK = "model-roster-lock";
/** The roster lock's refusal carries no domain code (entrants.ts: a bare
 *  HttpError(422), which api-v1 stamps "ERROR"). Routed to W9. */
export const ROSTER_LOCK_FINDING = "CD-T13b";
/** A NEXT_MATCH_STARTED refusal named a fed match the model does not hold
 *  (fedCandidates): counted, and the take-back is judged on the model's own
 *  candidates instead (W1c Task 2, ruling Q2). */
export const NEXT_MATCH_UNHELD_FINDING = "model-next-match-unheld";
export const VACUITY_CHECK = "model-informative-steps";
/** W2a (X-ST-1): a second settle is refused by name (SETTLE_NOT_APPLICABLE), and a refusal with another code is a defect. */
export const SETTLE_REFUSAL_CHECK = "model-second-settle-refused-by-name";
/** W2a (X-BR-1): a bracket fixture is never DECIDED level — a level result is held (needs_decision) until settled. */
export const BRACKET_LEVEL_CHECK = "model-bracket-never-decided-level";
/** W2a (X-BR-2): a held match seats nobody — none of its entrants sits in a later-round fixture. */
export const HELD_SEATS_CHECK = "model-held-seats-nobody";
/** W2a (X-ST-1): a settled match seats its winner in a later round, when the bracket has one. */
export const SETTLE_SEATS_CHECK = "model-settle-seats-winner";
/** W2b (D3, D4, PF-2, X-DW-3): a forfeit the model expects refused is refused with the rule's code, nothing else. */
export const FORFEIT_REFUSAL_CHECK = "model-forfeit-refused-by-name";
/** W2b (X-DW-1, X-DW-2): nobody advances from a double walkover — none of its entrants is seated in a later-round
 *  fixture of a feeding bracket. */
export const DW_ADVANCES_NOBODY_CHECK = "model-double-walkover-advances-nobody";
/** W2b (D7, D2): one result per active forfeit — a fixture whose known ledger holds a live core.forfeit holds exactly
 *  one, and the product shows it `forfeited` with an award or a double walkover; and a fixture the product shows with
 *  an award or a double walkover off a known, non-empty ledger holds one. */
export const FORFEIT_ONE_RESULT_CHECK = "model-one-result-per-active-forfeit";
/** W2b (X-WO-1, D7; review I-4): on a TABLE stage (league, group, swiss — the kinds whose standings rows are the
 *  division's entrants), the table counts one result per active forfeit: each active entrant seated in a fixture whose
 *  known ledger holds a live core.forfeit has a standings row whose `played` is the number of its fixtures the product
 *  shows with a result — a voided forfeit, or a second one refused, never counted again. Read only on a step where such
 *  a fixture exists, so a cell with no forfeit costs no standings read. */
export const FORFEIT_TABLE_CHECK = "model-table-counts-one-result-per-forfeit";
/** T45-R1 (assertions.ts lineupsPut, "life-lineups-put"), on the shared
 *  items (lineup-plan.ts lineupItems): every side of every team fixture the
 *  model posted to had its lineup PUT, one item per side, re-judged after
 *  every step. A team cell owes > 0 (vacuityOf). */
export const LINEUPS_CHECK = "model-lineups-put";
/** The product warned on a lineup the model PUT, and the warning is not the
 *  known side-size finding (the harness's LineupWarned, in the same words). */
export const LINEUP_WARNED_CHECK = "model-lineup-warned";
/** The known side-size finding on its own row (rosters.ts SIDE_SIZE_FOUND,
 *  routed by SIDE_SIZE_ROUTE): counted, never a stop. */
export const LINEUP_SIDE_SIZE_FINDING = "lineup-side-size-warning";
/** A team fixture already past scheduled when the model came to post to it:
 *  the product locks its lineups, so none is PUT (the harness's note). Counted
 *  — and not a stop on its own, but not a pass either: the post still goes
 *  ahead, so the same step's model-lineups-put reds on that fixture's sides,
 *  as the harness's note is followed by life-lineups-put's red (review m-8;
 *  model-core.test.ts drives it through a Score). */
export const LINEUP_LOCKED_FINDING = "model-lineup-past-scheduled";

/** entrants.ts createEntrants: once the division is `active` or `completed`
 *  (Start, then completion) the entrant list is locked with a 422, unless a
 *  stage is an open-window format (`openKinds`) or — W3 ruling 250, T9 — the
 *  division holds a root Swiss (`rootSwiss`: `hasRootSwissStage`), which
 *  swiss-late-entry.ts admits a late player into while it RUNS and refuses by
 *  name (SWISS_OVER) once it is complete, or — W4 T9 (X-LE-1, ruling 263) — a
 *  root knockout (`rootKnockout`: `hasRootKnockoutStage`), whose late player
 *  knockout-late-entry.ts places, parks or refuses by name, or — W5 T4 (X-CU-9,
 *  RB5-L1, L2) — a root league or group (`rootTable`: `hasRootTableStage`),
 *  which the round-robin late entry (Task 5) seats with catch-up fixtures.
 *  Pinned against entrants.ts's text by model-core.test.ts, so a product change
 *  turns the pin red. */
export const ROSTER_LOCK: { readonly status: number; readonly openKinds: readonly string[]; readonly rootSwiss: boolean; readonly rootKnockout: boolean; readonly rootTable: boolean } = Object.freeze({
  status: 422,
  openKinds: Object.freeze(["ladder", "americano"]),
  rootSwiss: true,
  rootKnockout: true,
  rootTable: true,
});

/** The model's one stage as the product's predicates read a stage row: no progression source, the config the model
 *  posted, `complete` once Complete answered completed. */
function modelStage(m: ModelState) {
  return { kind: m.stageKind, progression: null, config: m.stageConfig, status: m.completed ? "complete" : "active" };
}

/** W4 T9: the model's stage is the division's ONLY stage, so a knockout (or legacy stepladder / page playoff) here is a
 *  ROOT knockout in the product's own sense (open-entry-stages.ts `isRootKnockoutStage` over the one-stage division) —
 *  the roster lock does not apply to it, at any status, as `hasRootKnockoutStage` reads no status. */
export function modelHoldsRootKnockout(m: ModelState): boolean {
  const stage = modelStage(m);
  return ROSTER_LOCK.rootKnockout && isRootKnockoutStage(stage, [stage]);
}

/** W5 T4 (X-CU-9): the model's stage is the division's ONLY stage, so a league or group here is a ROOT table in the
 *  product's own sense (open-entry-stages.ts `isRootTableStage`) — the roster lock does not apply to it, at any status,
 *  as `hasRootTableStage` reads no status. The late-entry placement (catch-up fixtures, Rebuild offered, named refusals)
 *  is outcomes this model does not simulate, so it does not offer the add there; the late-entry door is driven by the
 *  W5 scripts (Task 24, lib/scenarios/r2-late-entry.ts). */
export function modelHoldsRootTable(m: ModelState): boolean {
  const stage = modelStage(m);
  return ROSTER_LOCK.rootTable && isRootTableStage(stage, [stage]);
}

/** The product refuses an entrant here. The model's single stage is the
 *  division's only stage, and Start is what moves the division to `active`.
 *  A running root Swiss keeps the list open (ruling 250) — the product's own
 *  predicate (open-entry-stages.ts `isRunningRootSwiss`, T10 I1) over the
 *  model's one stage: no progression (modelRowRefusal admits single-stage rows
 *  only), the config the model posted, and `complete` once Complete answered
 *  completed. A root knockout keeps it open too (W4 T9, `modelHoldsRootKnockout`), and so does a root league or group
 *  (W5 T4, `modelHoldsRootTable`).
 *  A complete Swiss and every other kind stay locked. */
export function rosterLocked(m: ModelState): boolean {
  if (!m.started || ROSTER_LOCK.openKinds.includes(m.stageKind)) return false;
  if (modelHoldsRootKnockout(m)) return false;
  if (modelHoldsRootTable(m)) return false;
  return !(ROSTER_LOCK.rootSwiss && isRunningRootSwiss(modelStage(m)));
}

/** A take-back refused under NEXT_MATCH_LOCK that still moved the product's tip. */
export const NEXT_MATCH_CHECK = "model-next-match-lock";

/** fed-seats.ts planRelease, which append-event.ts runs on EVERY append (a
 *  void included), before the first write: a write that changes who a
 *  decision advances is refused, 409 NEXT_MATCH_STARTED, when the fixture it
 *  feeds seats one of its entrants and `!reset && hasStarted(t)` —
 *  hasStarted: `status` not `notStarted`, an outcome, or a live event; reset:
 *  isCascadeWalkover, the walkover the system awarded (`cascade.status`, an
 *  outcome of `cascade.outcomeKind`, no live event), which is put back rather
 *  than refused. Only a bracket has feeds: the engine's BRACKET_STAGE_KINDS,
 *  whose generators are the only ones that emit homeFrom/awayFrom. Pinned
 *  against fed-seats.ts's text by model-core.test.ts. */
export const NEXT_MATCH_LOCK: {
  readonly status: number; readonly code: string; readonly notStarted: string;
  readonly cascade: { readonly status: string; readonly outcomeKind: string }; readonly kinds: readonly string[];
} = Object.freeze({
  status: 409,
  code: "NEXT_MATCH_STARTED",
  notStarted: "scheduled",
  cascade: Object.freeze({ status: "forfeited", outcomeKind: "award" }),
  kinds: Object.freeze([...BRACKET_STAGE_KINDS]),
});

/** W6 app PR B, Task 14 (carry 2; fed-seats.ts startedRefusal): the refusal a take-back is given when `started` is the next match that has
 *  started - by that match, never by the kind. The RESET (told by its key, `gf-reset`; never `conditional`) answers its own codes -
 *  GRAND_FINAL_WINNER_LOCKED, or _JOINT where a joint ruling is what started it - and every other next match NEXT_MATCH_STARTED. A match the
 *  model does not hold (undefined) is judged as every other. Pinned against the product's text by model-double-elim.test.ts. */
export function nextMatchLockOf(started: { extKey?: string | null; jointAt?: boolean } | undefined): { readonly status: number; readonly code: string } {
  if (started?.extKey !== RESET_LOCK.extKey) return NEXT_MATCH_LOCK;
  return started.jointAt === true ? RESET_LOCK.joint : RESET_LOCK.plain;
}

/** The fixtures a take-back of `f` could be refused over. The model sees no
 *  feed edges, so it takes the structural superset: on a bracket kind, every
 *  fixture in a LATER round (every feed runs to a later round_no — engine
 *  bracket.ts through usecases/stages/generators.ts bracketToGen, pinned) that seats one of f's
 *  entrants. Whether any of them has STARTED is judged on the driver's
 *  answer when the refusal comes (fedMatchStarted), never on the model's
 *  memory. Empty on a round robin: there the take-back must be accepted.
 *
 *  Given the refusal (W1c Task 2, ruling Q2): the product names the fed match
 *  itself (`next_match`, nextMatchFixtureId). One the model holds is the whole
 *  answer, exactly that fixture; one it does not hold is recorded
 *  (NEXT_MATCH_UNHELD_FINDING) and the superset judged instead; a refusal
 *  naming none leaves the superset as it was. */
export function fedCandidates(m: ModelState, f: FixtureModel, refusal?: RefusedCall): FixtureModel[] {
  const named = refusal === undefined ? null : nextMatchFixtureId(refusal);
  if (named !== null) {
    const held = m.fixtures.get(named);
    if (held !== undefined) return [held];
    recordFinding(m, NEXT_MATCH_UNHELD_FINDING, `product named next match ${named}, which the model does not hold — ${f.id}'s take-back judged on the model's own candidates`);
  }
  const round = f.round;
  if (!NEXT_MATCH_LOCK.kinds.includes(m.stageKind) || round === null) return [];
  const mine = [f.home, f.away].filter((e): e is string => e !== null);
  const holds = (g: FixtureModel) => (g.home !== null && mine.includes(g.home)) || (g.away !== null && mine.includes(g.away));
  return [...m.fixtures.values()].filter((g) => g.round !== null && g.round > round && holds(g));
}

/** X-DW-3 on the model: `round` is the last round — no fixture sits in a later one. The model holds no feed edges (the
 *  product's fixture list serves none: driver/types.ts FixtureRow), so this structural read stands in for the product's
 *  feedsNextMatch; lastRoundReadDiverges says where it may (commands.ts noNextMatch reads it, Start guards it). */
export function inLastRound(round: number, rounds: Iterable<number | null>): boolean {
  for (const r of rounds) if (r !== null && r > round) return false;
  return true;
}

/** Loop F I-5, an assumption made a guard: on the engine's bracket for this stage (`kind`, `config`) and a field of
 *  `entrants`, each fixture's last-round read against the PRODUCT's next-match rule (w2b-checks hasNoNextMatch: apps/web
 *  bracket-next-match.ts feedsNextMatch, over the engine's two lines out of it). `diverges`: the fixtures where the two
 *  part — a match whose winner AND loser feed one fixture (a bracket reset's grand final, a two-entrant double elim's
 *  winners' match) has no next match, yet is not in the last round. `checked`: the fixtures read. A kind with no feed
 *  edges reads nothing; so does a field the engine cannot lay out (the product's Start refuses it, so no fixture is
 *  ever judged). A feeding kind with no generator is refused by name, never passed. */
export function lastRoundReadDiverges(kind: string, config: Readonly<Record<string, unknown>>, entrants: number, generators: typeof BRACKET_OF = BRACKET_OF): { checked: number; diverges: string[] } {
  if (!NEXT_MATCH_LOCK.kinds.includes(kind)) return { checked: 0, diverges: [] };
  const gen = generators[kind];
  if (gen === undefined) throw new Error(`model: '${kind}' feeds next matches, but BRACKET_OF lays out no bracket for it — add its generator before the model reads its X-DW-3`);
  let bracket: ReturnType<typeof gen>;
  try {
    bracket = gen(Array.from({ length: entrants }, (_, i) => `e${i + 1}`), config);
  } catch (e) {
    if (EngineError.is(e)) return { checked: 0, diverges: [] };
    throw e;
  }
  const graph = wireGraph(bracket.fixtures);
  const rounds = bracket.fixtures.map((g) => g.round);
  return { checked: bracket.fixtures.length, diverges: bracket.fixtures.filter((g) => inLastRound(g.round, rounds) !== hasNoNextMatch(graph, g.id)).map((g) => g.id) };
}

/** fed-seats.ts `!isCascadeWalkover(t) && hasStarted(t)` for one candidate,
 *  on the driver's answer (`st`) and the model's ledger for it. Live events
 *  are known when the product has none at all (last_seq 0), or when the
 *  model's ledger is the product's whole ledger; otherwise, where the answer
 *  turns on them, the candidate is "unverified" — a ledger the model lost is
 *  no evidence either way. */
export function fedMatchStarted(st: FixtureStateOut, ledger: readonly LedgerEntry[] | null): "started" | "not-started" | "unverified" {
  const live = st.last_seq === 0 ? 0 : ledger !== null && ledger.length === st.last_seq ? liveEntries(ledger).length : null;
  const outcome: unknown = st.outcome ?? null;
  if (st.status === NEXT_MATCH_LOCK.cascade.status && (outcome as { kind?: unknown } | null)?.kind === NEXT_MATCH_LOCK.cascade.outcomeKind) {
    if (live === null) return "unverified";
    return live === 0 ? "not-started" : "started";
  }
  if (st.status !== NEXT_MATCH_LOCK.notStarted || outcome !== null) return "started";
  if (live === null) return "unverified";
  return live > 0 ? "started" : "not-started";
}

export function recordFinding(m: ModelState, id: string, line: string): void {
  const f = m.findings.get(id) ?? { count: 0, evidence: [] };
  f.count++;
  if (f.evidence.length < 3) f.evidence.push(line);
  m.findings.set(id, f);
}

/** A ledger the model can no longer fold: counted with its cause, then dropped. */
export function markUnknown(m: ModelState, f: FixtureModel, cause: UnknownLedger["cause"], detail: string): void {
  m.unknowns.push({ cause, fixture: f.id, detail });
  f.ledger = null;
}

/** R25 for a model cell: the number of informative steps, and zero is a
 *  failure — a cell whose every step was refused, expected to be refused, or
 *  left a ledger unknown proved nothing. */
export function informativeSteps(m: ModelState): CheckResult {
  const n = (v: StepVerdict) => m.steps.filter((s) => s.verdict === v).length;
  const informative = n("accepted");
  const reason = `${informative} of ${m.steps.length} steps informative (${n("refused")} refused, ${n("expected-refusal")} expected refusals, ${n("unknown")} unknown)`;
  return {
    id: VACUITY_CHECK, kind: "assertion", verdict: informative > 0 ? "pass" : "fail", checked: informative, reason,
    evidence: informative > 0 ? [] : [`vacuous (R25): ${reason}`, ...m.steps.slice(0, 11).map((s) => `${s.cmd}: ${s.verdict}`)],
  };
}

/** How often one orientation (home→away) of a round-robin pair may meet: each
 *  leg seats the pair once and even legs mirror (engine scheduling/
 *  roundrobin.ts, "even legs mirror (Jul3/08 §2)") — pinned against
 *  generateRoundRobin by model-core.test.ts. Exact at legs 1 and 2 (the
 *  builder's only choices); at legs ≥ 3 a duplicate of the MINORITY
 *  orientation that coincides with a missing majority meeting still nets
 *  inside the bound. */
export function orientationBound(legs: number): number {
  return Math.ceil(legs / 2);
}

type Knobs = Parameters<typeof stagesForRow>[1];

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);

/** D6 (owner ruling 52, amending ruling 49): a row the model does not drive,
 *  routed to the family wave that owns it. Every construction names its wave
 *  as a LITERAL (MODEL_FAMILY below), so the Q-A guard reads each one (PF-3);
 *  the wave is checked against the programme's ids here, as routeTo would. */
export class ModelUnsupported extends Error {
  readonly wave: string;
  readonly reason: string;
  constructor(wave: string, reason: string) {
    if (!WAVE_ID.test(wave)) throw new NotAWave(wave);
    if (reason.trim() === "") throw new Error(`model: a refusal routed to ${wave} needs a reason`);
    super(`model: ${reason} → ${wave}`);
    this.name = "ModelUnsupported";
    this.wave = wave;
    this.reason = reason;
  }
}

const SINGLE = "the model drives single-stage rows";
/** The open-window stage kinds the model DOES drive since W7a app PR B Task 12 (americano.ts: americano and mexicano are one kind, the mode decides); the ladder alone stays refused. */
const DRIVEN_OPEN_KINDS: readonly string[] = Object.freeze(["americano"]);
/** D6's families, one literal wave each (PF-3). The model drives one stage
 *  with a fixed field: a multi-stage row is its family's, and the ladder
 *  family (an open-window roster, rounds the organiser calls) is W7's. */
const roundRobinFamily = (row: string) => new ModelUnsupported("W5", `${row} is multi-stage — a round robin or group stage seeding a later stage; ${SINGLE}`);
const knockoutFamily = (row: string) => new ModelUnsupported("W10", `${row} is multi-stage — a knockout feeding a plate or a main draw; ${SINGLE}`);
const swissFamily = (row: string) => new ModelUnsupported("W3", `${row} is multi-stage — a swiss seeding a playoff or knockout; ${SINGLE}`);
const ladderFamily = (row: string) => new ModelUnsupported("W7", `${row} is an open-window format — its roster never locks and its rounds are the organiser's to call; the model's commands assume a fixed field and a generated schedule`);
const MODEL_FAMILY: Readonly<Record<string, (row: string) => ModelUnsupported>> = Object.freeze({
  league_ko: roundRobinFamily, groups_ko: roundRobinFamily, group_stepladder: roundRobinFamily, group_playoffs: roundRobinFamily, group_group_ko: roundRobinFamily,
  ko_plate: knockoutFamily, qualifying_main: knockoutFamily,
  swiss_playoff: swissFamily, swiss_knockout: swissFamily,
  ladder: ladderFamily,
});
/** Each model-refused row and the route its refusal carries (D6), read off
 *  MODEL_FAMILY — the one authority. */
export const MODEL_FAMILY_ROUTE: Readonly<Record<string, Route>> = Object.freeze(Object.fromEntries(
  Object.entries(MODEL_FAMILY).map(([row, refuse]) => {
    const e = refuse(row);
    return [row, Object.freeze({ wave: e.wave, why: e.reason })];
  }),
));

/** The refusal for a row the model does not drive, or null for one it does.
 *  Assumptions are guards: a multi-stage row, or an open-window stage
 *  (ROSTER_LOCK.openKinds), that no family routes is a named error — never
 *  admitted, never refused to no wave. */
export function modelRowRefusal(row: RowKey, bodies: readonly StagePostBody[] = stagesForRow(row)): ModelUnsupported | null {
  const family = MODEL_FAMILY[row];
  if (family !== undefined) return family(row);
  if (bodies.length !== 1) throw new Error(`model: ${row} is multi-stage and routes to no family (MODEL_FAMILY_ROUTE) — a new multi-stage row must be routed before the model refuses it`);
  const kind = bodies[0]?.kind ?? "";
  if (ROSTER_LOCK.openKinds.includes(kind) && !DRIVEN_OPEN_KINDS.includes(kind)) throw new Error(`model: ${row} builds a ${kind} stage, an open-window format that routes to no family (MODEL_FAMILY_ROUTE) — route it before the model runs it`);
  return null;
}

/** The model's n-th entrant. A team carries its full catalog roster inline
 *  (rosters.ts rosterMembers), as the scenario harness's setUpDivision posts it. */
export function entrantInput(m: { sport: string; cfg: unknown; kind: ModelState["kind"]; americano?: unknown }, n: number): EntrantInput {
  // An americano plays the person behind each entrant (stages.ts americanoGen): one linked person, named as the entrant (common.ts setUpDivision).
  if (m.americano !== undefined) return { displayName: entrantName(m.kind, n), seed: n, kind: m.kind, members: [{ fullName: entrantName(m.kind, n), squadNumber: 1, isCaptain: true }] };
  return m.kind === "team"
    ? { displayName: entrantName(m.kind, n), seed: n, kind: m.kind, members: rosterMembers(m.sport, m.cfg, n) }
    : { displayName: entrantName(m.kind, n), seed: n, kind: m.kind };
}

/** A team entrant's roster as the product stored it — read back, never the
 *  input. One short of the catalog's size would play short: refused by name,
 *  in the scenario harness's own words (common.ts setUpDivision). */
export async function readRoster(d: OrganiserDriver, m: { sport: string; cfg: unknown }, e: EntrantRow): Promise<EntrantMember[]> {
  const size = rosterSize(m.sport, m.cfg);
  const stored = await d.entrantMembers(e.id);
  if (stored.length !== size) throw new Error(`model: entrant ${e.id} (seed ${e.seed ?? "none"}) reads back ${stored.length} roster member(s), ${size} posted — a short roster would play short`);
  return stored;
}

/** The rolling-times step a double-elimination cell starts with (any positive minutes: the lines are dated, which is all the dead-line check reads). */
export const QUICK_START_ROUND_MINUTES = 60;

/** A fresh division (not started) with `entrants` entrants on the row's single
 *  stage, built from the builder's own bodies (stagesForRow). A row the model
 *  does not drive is refused by family before any driver call (D6). */
export async function newModelState(input: { driver: OrganiserDriver; row: RowKey; sport: string; variant: string; entrants: number; tag: string; competitionId?: string; knobs?: Knobs; doubleElim?: boolean; timed?: boolean; courts?: number }): Promise<ModelState> {
  // R-T12-3: the model's Settle drives the HOLD path (a level result where the sport builds one, else an abandon), so its
  // bracket stage is posted with every decider off (X-SR-6's held arm); a table stage posts none. `stageRules` keeps
  // what was posted, which `stageCfg` layers over the preset as the product does.
  const rowBodies = stagesForRow(input.row, input.knobs);
  const refused = modelRowRefusal(input.row, rowBodies);
  if (refused !== null) throw refused;
  const cfg = resolveSportCfg(input.sport, input.variant);
  const isAmericano = rowBodies[0]?.kind === "americano";
  // W7a app PR B Task 12 (S4, 329): the division's sport and variant stand; a shorter match is set in the americano stage's own rules - one game or set
  // (`bestOf: 1`) where the sport has the key. The session is TIMED (matchLength + its minutes: Task 9, the one source of `timed`) when the cell asks.
  const stageRules = rowBodies[0] === undefined ? undefined : isAmericano ? americanoStageRules(cfg) : decidersOffRulesFor(input.sport, input.variant, rowBodies[0].kind as StageKind);
  const timed = isAmericano && input.timed === true;
  // Ruling 334 / Task 10: an americano's courts are posted within 1..floor(n/4) UNCONDITIONALLY (whether or not the cell sets rules or a clock); `courts` posts a
  // chosen count instead - above floor(n/4) it is the SPARE-COURT shape (c* = min(c, floor(n/4))), which the cells reach on purpose and count (americanoRun).
  const bodies = rowBodies.map((b, i) => {
    if (i !== 0) return b;
    const courts = isAmericano && typeof b.config.courtCount === "number" ? { courtCount: input.courts ?? Math.max(1, Math.min(b.config.courtCount, Math.floor(input.entrants / 4))) } : {};
    if (stageRules === undefined && !timed && !isAmericano) return b;
    return { ...b, config: { ...b.config, ...(stageRules !== undefined ? { rules: stageRules } : {}), ...courts, ...(timed ? { matchLength: "timed", roundMinutes: AMERICANO_ROUND_MINUTES } : {}) } };
  });
  const kind = entrantKindFor(input.sport, cfg);
  if (isAmericano && kind !== "individual") throw new Error(`model: ${input.row} on ${input.sport} fields ${kind} entrants - an americano plays one person per entrant, and the model posts no pair members`);
  const who = { sport: input.sport, cfg, kind, ...(isAmericano ? { americano: true } : {}) };
  const d = input.driver;
  const competitionId = input.competitionId ?? (await d.createCompetition({ name: `Matrix model ${input.tag}`, slug: slugOf(`m-${input.tag}`) })).id;
  const division = await d.createDivision(competitionId, { name: `Matrix model ${input.tag}`, slug: slugOf(`d-${input.tag}`), sportKey: input.sport, variantKey: input.variant });
  const [stage] = await d.postStages(division.id, bodies);
  if (stage === undefined) throw new Error("model: postStages answered no stage");
  if (input.doubleElim === true && stage.kind !== "double_elim") throw new Error(`model: doubleElim asked for ${input.row}, whose stage is a ${stage.kind} - the double-elimination checks read a double_elim stage's rows only`);
  const added = await d.addEntrants(division.id, Array.from({ length: input.entrants }, (_, i) => entrantInput(who, i + 1)));
  // A double-elimination cell has the product DATE its lines when the division starts (quick-start rolling times, publish.ts: one slot per round, none
  // for a bye line or a stored void line), so the dead-line check has a dated line to find on a dead one. Absent the door nothing is ever dated, and
  // the cell says so (datesAtStart false; run-cell's vacuity line).
  let datesAtStart = false;
  if (input.doubleElim === true && d.putScheduleSettings !== undefined) {
    await d.putScheduleSettings(division.id, { roundMinutes: QUICK_START_ROUND_MINUTES });
    datesAtStart = true;
  }
  const rosters = new Map<string, readonly EntrantMember[]>();
  if (kind === "team") for (const e of added) rosters.set(e.id, await readRoster(d, who, e));
  let americano: AmericanoModel | undefined;
  if (isAmericano) {
    const courts = stage.config.courtCount;
    if (typeof courts !== "number") throw new Error(`model: the americano stage ${stage.id} reads back no courtCount (${JSON.stringify(stage.config)})`);
    americano = newAmericanoModel({ mode: stage.config.mode === "mexicano" ? "mexicano" : "americano", timed, courtCount: courts });
    for (const e of added) await recordPlayer(americano, d, e.id, 1, 0);
  }
  const zero = (): CommandCounts => ({ ran: 0, accepted: 0, refused: 0, expected: 0, unexpected: 0 });
  return {
    sport: input.sport, variant: input.variant, cfg, kind, stageKind: stage.kind, stageConfig: stage.config, stageRules,
    divisionId: division.id, stageId: stage.id, tag: input.tag,
    entrants: added.map((e) => e.id), withdrawn: new Set(), started: false, completed: false, lateEntry: false, posts: 0,
    fixtures: new Map(), generates: [], settles: [], forfeits: [],
    counts: Object.fromEntries(COMMAND_KINDS.map((k) => [k, zero()])) as ModelState["counts"],
    stepChecks: new Map(), foldParity: 0, fenced: new Map(), history: [], steps: [], unknowns: [], findings: new Map(),
    rosters, lineupSides: new Map(), teamPosts: new Map(), lineupsPut: 0,
    ...(americano !== undefined ? { americano } : {}),
    ...(input.doubleElim === true ? { doubleElim: { completion: null, abstained: 0, judgedSteps: 0, datedRowSteps: 0, datesAtStart, gf1States: new Set<Gf1State>(), ruling: { completions: 0, judged: 0, unserved: 0 }, ruledRead: false, seenDecided: false, decidedKey: null, mid: { steps: 0, judged: 0, unread: 0, redecided: 0, redecidedUnserved: 0 }, reached: { gf1: false, owedReset: false, completed: false, joint: false, resetOff: false, midCorrection: false, redecided: false }, reinstated: new Set<string>() } } : {}),
  };
}

/** The round length a timed session is posted with (RB7-T1, R24 pick 3: the chips' 12). */
export const AMERICANO_ROUND_MINUTES = 12;

/** S4: the stage rules a shorter americano match is set with - one game or set, where the sport's resolved cfg carries `bestOf`. */
export function americanoStageRules(cfg: unknown): Record<string, unknown> | undefined {
  return typeof cfg === "object" && cfg !== null && "bestOf" in cfg ? { bestOf: 1 } : undefined;
}

/** A division entrant is one player: read its one person back (never the input), and record when it joined and with what baseline. */
export async function recordPlayer(am: AmericanoModel, d: OrganiserDriver, entrantId: string, joinedBefore: number, baseline: number): Promise<string> {
  const stored = await d.entrantMembers(entrantId);
  if (stored.length !== 1) throw new Error(`model: entrant ${entrantId} reads back ${stored.length} linked person(s), 1 posted - an americano plays the person behind each entrant`);
  const person = stored[0].person_id;
  am.persons.set(entrantId, person);
  am.joinedBefore.set(person, joinedBefore);
  am.baseline.set(person, baseline);
  return person;
}

/** The cfg the product folds this model's fixtures under: the stage's (`stageCfg`), and for a TIMED americano session `timed: true` as the stage layer
 *  writes it (fixture-cfg.ts resolveFixtureCfg, Task 9). */
export function modelFoldCfg(m: Pick<ModelState, "sport" | "cfg" | "stageKind" | "variant" | "stageRules" | "americano">): unknown {
  const cfg = stageCfg(m.sport, m.cfg, m.stageKind as StageKind, m.variant, m.stageRules);
  return m.americano?.timed === true ? { ...(cfg as Record<string, unknown>), timed: true } : cfg;
}

/** The model's sinks for the shared lineup planner: every message a finding,
 *  every unexpected warning a model-lineup-warned violation. A product-minted
 *  pair side (an americano stage's) is a named refusal here, never a skip: the
 *  model never PUTs a lineup for one - newModelState refuses a non-individual
 *  americano, and putOwedLineups returns before any team lineup is owed. */
function modelLineupSink(m: ModelState): LineupSink {
  return {
    prefix: "model", actor: "model",
    locked: (line) => recordFinding(m, LINEUP_LOCKED_FINDING, line),
    pairSideSkipped: (line) => { throw new Error(`model: ${line} — the model PUTs no lineup for a product-minted pair side (an americano stage's: newModelState refuses a non-individual americano and putOwedLineups owes a team lineup only)`); },
    knownWarning: (line) => recordFinding(m, LINEUP_SIDE_SIZE_FINDING, line),
    warned: (w) => new ModelViolation(LINEUP_WARNED_CHECK, [lineupWarningLine(w.row, w.fixtureId, w.entrantId, w.kind, w.warning)]),
  };
}

/** The scenario harness's lineup rule (lineup-plan.ts putOwedLineups — the
 *  one ensureLineups runs, T14-R3) over the model's own division, ledger and
 *  sinks: each side of `f` gets its lineup PUT once, keyed on fixture AND
 *  side, while `f` is still scheduled, before the model posts to it.
 *  `f.status` is the status the model last read. */
export async function ensureModelLineups(m: ModelState, d: OrganiserDriver, f: FixtureModel): Promise<void> {
  await putOwedLineups(d, {
    sport: m.sport, variant: m.variant, cfg: m.cfg, kind: m.kind, rosterless: false,
    entrantIds: new Set(m.entrants), rosters: m.rosters, stageKindOf: (id) => (id === m.stageId ? m.stageKind : undefined),
  }, m, { id: f.id, stageId: m.stageId, home: f.home, away: f.away, status: f.status }, modelLineupSink(m));
}

/** Folds the product's fixture list into the model. A fixture first seen
 *  scheduled with no result starts with a known empty ledger; one first seen
 *  under way (someone else wrote to it) starts unknown; one gone from the list
 *  (a rebuild) leaves the model. */
export function absorbFixtures(m: ModelState, rows: readonly FixtureRow[]): void {
  const mine = rows.filter((r) => r.stage_id === m.stageId);
  const ids = new Set(mine.map((r) => r.id));
  for (const id of [...m.fixtures.keys()]) if (!ids.has(id)) m.fixtures.delete(id);
  for (const r of mine) {
    const f = m.fixtures.get(r.id);
    if (f === undefined) {
      const known = r.status === "scheduled" && r.outcome === null;
      m.fixtures.set(r.id, { id: r.id, round: r.round_no, home: r.home_entrant_id, away: r.away_entrant_id, status: r.status, ledger: known ? [] : null, extKey: r.ext_key ?? null, jointAt: r.joint_winners_at != null });
    } else {
      f.round = r.round_no;
      f.status = r.status;
      f.home = r.home_entrant_id;
      f.away = r.away_entrant_id;
      f.extKey = r.ext_key ?? null;
      f.jointAt = r.joint_winners_at != null;
    }
  }
}

/** W3 app-B Task 6 (rulebook P-A2, X-SW-15): was this two-seated board NOT PLAYED, so I6 may let its pair be paired again? The
 *  engine's verdict (fold.ts `unplayedBoard`) on the product's stored outcome, with "was anything played" read off the
 *  model's own ledger for the fixture (`playRecorded`). A ledger the model does not know (null: a cascade or an unseen post
 *  wrote it) is read as PLAYED - the conservative answer, which exempts only what is unplayed whatever was played (a double
 *  walkover, a walkover) and never a forfeit whose play it cannot see. */
function boardUnplayed(m: ModelState, r: FixtureRow): boolean {
  if (r.home_entrant_id === null || r.away_entrant_id === null) return false;
  const ledger = m.fixtures.get(r.id)?.ledger ?? null;
  const played = ledger === null ? true : playRecorded(ledgerEnvelopes(r.id, ledger), sportModule(m.sport));
  return unplayedBoard(r.outcome, played);
}
const toObserved = (m: ModelState) => (r: FixtureRow): ObservedFixture => ({
  id: r.id, stageId: r.stage_id, poolId: r.pool_id, roundNo: r.round_no, home: r.home_entrant_id, away: r.away_entrant_id,
  status: r.status, outcome: toObservedOutcome(r.outcome), declared: null,
  ...(boardUnplayed(m, r) ? { unplayed: true as const } : {}),
});

const add = (m: ModelState, id: string, n: number) => m.stepChecks.set(id, (m.stepChecks.get(id) ?? 0) + n);

/** evaluateInvariant's R25 line (invariants.ts): a spec that PASSED on zero
 *  items. Only that line reads as nothing-to-judge; any other zero-item
 *  failure (no stage observed at all) still fails — fail closed. */
export const R25_ZERO_ITEMS = "checked 0 items (vacuous, R25)";
const nothingToJudgeYet = (c: CheckResult): boolean => c.verdict === "fail" && c.checked === 0 && c.evidence[0] === R25_ZERO_ITEMS;

/** Carry (c): I7 counts meetings per pair, so at legs ≥ 2 a duplicate that
 *  coincides with a missing meeting of the same pair nets to `legs` and
 *  passes. Counting per orientation sees both — the duplicate and the
 *  missing mirror — in one line. League and group stages only. */
function orientationCheck(m: ModelState, meetings: readonly FixtureRow[]): { checked: number; fails: string[] } {
  if (!ORIENTATION_STAGE_KINDS.includes(m.stageKind)) return { checked: 0, fails: [] };
  const legs = typeof m.stageConfig.legs === "number" ? m.stageConfig.legs : 1;
  const bound = orientationBound(legs);
  const seen = new Map<string, string[]>();
  const pairs = new Map<string, [string, string]>();
  for (const r of meetings) {
    if (r.home_entrant_id === null || r.away_entrant_id === null) continue;
    const [h, a] = [r.home_entrant_id, r.away_entrant_id];
    seen.set(`${h}→${a}`, [...(seen.get(`${h}→${a}`) ?? []), r.id]);
    pairs.set(h < a ? `${h}~${a}` : `${a}~${h}`, h < a ? [h, a] : [a, h]);
  }
  const fails: string[] = [];
  for (const [, [x, y]] of [...pairs].sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) {
    for (const [h, a] of [[x, y], [y, x]] as const) {
      const ids = seen.get(`${h}→${a}`) ?? [];
      const mirror = seen.get(`${a}→${h}`) ?? [];
      if (ids.length > bound) fails.push(`${h}→${a} meets ${ids.length}× (at most ${bound} per orientation at legs ${legs}) while ${a}→${h} meets ${mirror.length}×: ${ids.join(", ")}`);
    }
  }
  return { checked: pairs.size, fails: fails.slice(0, 12) };
}

/** W2a: the three bracket rules a step can judge from what the product shows, on a bracket stage only (a league keeps
 *  its draws, and a draw is not held). Each returns the items it judged, so a cell that never met the case it guards
 *  counts zero there (the step totals, R25). Judged on the product's rows, never the model's memory:
 *   - X-BR-1: no fixture is `decided` with a level outcome (draw, tie, no_result) — judged by the engine's isLevelOutcome;
 *   - X-BR-2: a held (`needs_decision`, or organiser-abandoned) fixture seats nobody — none of its entrants is seated in a LATER-round fixture of a
 *     feeding bracket (fedCandidates, the model's own structural seat read);
 *   - X-ST-1: a settled win (`settled_*`) seats its winner in a later round, where the bracket has one. */
function bracketChecks(m: ModelState, mine: readonly FixtureRow[]): { id: string; checked: number; fails: string[] }[] {
  if (!forbidsLevelResult(m.stageKind)) return [];
  const level = { id: BRACKET_LEVEL_CHECK, checked: 0, fails: [] as string[] };
  const held = { id: HELD_SEATS_CHECK, checked: 0, fails: [] as string[] };
  const settled = { id: SETTLE_SEATS_CHECK, checked: 0, fails: [] as string[] };
  const feeds = NEXT_MATCH_LOCK.kinds.includes(m.stageKind);
  for (const r of mine) {
    const o = toObservedOutcome(r.outcome);
    if (o !== null) {
      level.checked++;
      if (r.status === "decided" && isLevelOutcome(o as never)) level.fails.push(`fixture ${r.id} is decided with a ${o.kind} outcome in a ${m.stageKind} stage (X-BR-1)`);
    }
    const f = m.fixtures.get(r.id);
    // Held: needs_decision, or abandoned by the organiser (a live core.abandon the model posted — a cascade's abandoned
    // fixture is another thing: its opponent advances by the bracket's own bye path).
    const heldNow = r.status === "needs_decision" || (r.status === "abandoned" && f?.ledger != null && liveEntries(f.ledger).some((e) => e.type === "core.abandon"));
    if (heldNow && f !== undefined) {
      held.checked++;
      const seated = fedCandidates(m, f);
      if (seated.length > 0) held.fails.push(`fixture ${r.id} is held (${r.status}) yet ${seated.map((g) => g.id).join(", ")} seat${seated.length === 1 ? "s" : ""} one of its entrants in a later round (X-BR-2)`);
    }
    if (feeds && r.status === "decided" && o !== null && o.kind === "win" && o.method?.startsWith("settled_") === true && r.round_no !== null) {
      const later = mine.filter((g) => g.round_no !== null && g.round_no > r.round_no!);
      if (later.length === 0) continue; // the last round: nobody to seat
      settled.checked++;
      if (!later.some((g) => g.home_entrant_id === o.winner || g.away_entrant_id === o.winner)) settled.fails.push(`fixture ${r.id} was settled for ${o.winner}, who sits in no later-round fixture (X-ST-1)`);
    }
  }
  return [level, held, settled];
}

/** W2b: the two forfeit rules a step can judge from what the product shows, each counting the items it judged (zero
 *  where the cell met no forfeit — the step totals, R25):
 *   - X-DW-1/X-DW-2: a double walkover seats nobody — none of its entrants sits in a LATER-round fixture of a feeding
 *     bracket (fedCandidates, the model's own structural seat read; on a table there is nothing to advance to, so it
 *     judges brackets only);
 *   - one result per active forfeit, over the fixtures whose whole ledger the model knows: a live core.forfeit is ONE
 *     (a second one accepted is a defect) and the row is `forfeited` with an award or a double walkover (D7 rule 4,
 *     D2); and an award or double-walkover row off a known, non-empty ledger has its live forfeit. */
function forfeitChecks(m: ModelState, mine: readonly FixtureRow[]): { id: string; checked: number; fails: string[] }[] {
  const dw = { id: DW_ADVANCES_NOBODY_CHECK, checked: 0, fails: [] as string[] };
  const one = { id: FORFEIT_ONE_RESULT_CHECK, checked: 0, fails: [] as string[] };
  const feeds = NEXT_MATCH_LOCK.kinds.includes(m.stageKind);
  for (const r of mine) {
    const o = toObservedOutcome(r.outcome);
    const f = m.fixtures.get(r.id);
    if (feeds && o?.kind === "double_walkover" && f !== undefined) {
      dw.checked++;
      const seated = fedCandidates(m, f);
      if (seated.length > 0) dw.fails.push(`fixture ${r.id} is a double walkover yet ${seated.map((g) => g.id).join(", ")} seat${seated.length === 1 ? "s" : ""} one of its entrants in a later round (X-DW-1)`);
    }
    if (f === undefined || f.ledger === null || f.ledger.length === 0) continue;
    const live = liveEntries(f.ledger).filter((e) => e.type === "core.forfeit").length;
    const forfeitShape = o !== null && (o.kind === "award" || o.kind === "double_walkover");
    if (live === 0 && !forfeitShape) continue;
    one.checked++;
    if (live > 1) one.fails.push(`fixture ${r.id} holds ${live} live forfeits — a second forfeit was accepted over the first`);
    else if (live === 1 && (r.status !== "forfeited" || !forfeitShape)) one.fails.push(`fixture ${r.id} holds a live forfeit, yet the product shows it ${r.status} with ${o === null ? "no outcome" : `a ${o.kind}`} (D7: forfeited, an award or a double walkover)`);
    else if (live === 0) one.fails.push(`fixture ${r.id} shows ${o!.kind} off a ledger with no live forfeit — a result with nothing behind it`);
  }
  return [dw, one];
}

/** The table kinds whose standings rows are the division's entrants (americano's are its pairs' players). */
const forfeitTableKind = (kind: string): boolean => !forbidsLevelResult(kind) && kind !== "americano";

/** FORFEIT_TABLE_CHECK's items: one per active entrant of a fixture with a live forfeit (zero when there is none). */
async function forfeitTableCheck(m: ModelState, d: OrganiserDriver, mine: readonly FixtureRow[]): Promise<{ checked: number; fails: string[] }> {
  if (!forfeitTableKind(m.stageKind)) return { checked: 0, fails: [] };
  const judged = new Set<string>();
  for (const r of mine) {
    const f = m.fixtures.get(r.id);
    if (f === undefined || f.ledger === null || !liveEntries(f.ledger).some((e) => e.type === "core.forfeit")) continue;
    for (const e of [r.home_entrant_id, r.away_entrant_id]) if (e !== null && !m.withdrawn.has(e)) judged.add(e);
  }
  if (judged.size === 0) return { checked: 0, fails: [] };
  const rows = new Map<string, { played?: number }>();
  for (const pool of new Set(mine.map((r) => r.pool_id))) for (const row of (await d.standings(m.stageId, pool)).rows) rows.set(row.entrantId, row);
  const fails: string[] = [];
  for (const e of judged) {
    const results = mine.filter((r) => (r.home_entrant_id === e || r.away_entrant_id === e) && toObservedOutcome(r.outcome) !== null).length;
    const row = rows.get(e);
    if (row === undefined) fails.push(`entrant ${e} has a live forfeit but no row in the table`);
    else if (row.played !== results) fails.push(`entrant ${e}: the table counts played ${row.played ?? "(none)"}, the product shows ${results} result(s) — one per active forfeit (X-WO-1, D7)`);
  }
  return { checked: judged.size, fails };
}

/** assertions.ts lineupsPut's items (lineup-plan.ts lineupItems) over the
 *  model's posts: one per side posted to, ok iff that side's lineup was PUT. */
function lineupsCheck(m: ModelState): { checked: number; fails: string[] } {
  const items = lineupItems(m.teamPosts, m.lineupSides);
  return { checked: items.length, fails: items.filter((i) => !i.ok).map((i) => i.note).slice(0, 12) };
}

/** The engine's fold of a known ledger, or why it refused one. */
function engineOutcome(m: ModelState, home: string, away: string, ledger: readonly LedgerEntry[]): { out: ObservedOutcome | null; refused: string | null } {
  try {
    return { out: toObservedOutcome(foldLedger(m.sport, modelFoldCfg(m), home, away, ledger)), refused: null };
  } catch (e) {
    return { out: null, refused: e instanceof Error ? e.message : String(e) };
  }
}

export async function checkStep(m: ModelState, d: OrganiserDriver): Promise<void> {
  const rows = await d.listFixtures(m.divisionId);
  absorbFixtures(m, rows);
  const mine = rows.filter((r) => r.stage_id === m.stageId);
  // Carry (d): only a meeting can duplicate a pair. A void fixture is none.
  const meetings = mine.filter((r) => !VOID_STATUSES.includes(r.status));
  const run: ObservedRun = {
    caseId: m.tag,
    facts: [...(m.lateEntry ? (["late_entry"] as const) : []), ...(m.withdrawn.size > 0 ? (["withdrawn"] as const) : [])],
    stages: [{
      id: m.stageId, seq: 1, kind: m.stageKind, config: { ...m.stageConfig }, field: [...m.entrants], fieldSource: "division",
      fixtures: meetings.map(toObserved(m)), standings: [], generates: [...m.generates], pairRounds: [], complete: null,
    }],
    withdrawal: null, configEdit: null,
  };
  for (const c of evaluateStepInvariants(run)) {
    add(m, c.id, c.checked);
    // Nothing to judge YET is an abstain for this step, never a failure: a
    // swiss Start mints its rounds as unpaired shells, so I6 sees no pair
    // until a Generate seats one. The cell's own R25 (vacuityOf) still fails
    // a cell where a step invariant it owes abstained on every step.
    if (nothingToJudgeYet(c)) continue;
    if (c.verdict === "fail") throw new ModelViolation(c.id, c.evidence.length > 0 ? c.evidence : [c.reason]);
  }
  const o = orientationCheck(m, meetings);
  add(m, ORIENTATION_CHECK, o.checked);
  if (o.fails.length > 0) throw new ModelViolation(ORIENTATION_CHECK, o.fails);
  for (const c of bracketChecks(m, mine)) {
    add(m, c.id, c.checked);
    if (c.fails.length > 0) throw new ModelViolation(c.id, c.fails.slice(0, 12));
  }
  if (m.kind === "team") {
    const l = lineupsCheck(m);
    add(m, LINEUPS_CHECK, l.checked);
    if (l.fails.length > 0) throw new ModelViolation(LINEUPS_CHECK, l.fails);
  }
  for (const r of mine) {
    const f = m.fixtures.get(r.id);
    if (f === undefined || f.ledger === null || f.ledger.length === 0 || r.home_entrant_id === null || r.away_entrant_id === null) continue;
    const want = engineOutcome(m, r.home_entrant_id, r.away_entrant_id, f.ledger);
    const got = toObservedOutcome(r.outcome);
    if (want.refused === null && sameOutcome(want.out, got)) { m.foldParity++; continue; }
    // Events the model did not post (a retry, a cascade) make the ledger
    // unknown, not wrong: re-read the tip before calling it a lie — and count it.
    const st = await d.fixtureState(r.id);
    if (st.last_seq !== f.ledger.length) { markUnknown(m, f, "tip-moved", `product last_seq ${st.last_seq}, model ledger ${f.ledger.length}`); continue; }
    const engine = want.refused === null ? JSON.stringify(want.out) : `a refusal (${want.refused})`;
    throw new ModelViolation("model-fold-parity", [`fixture ${r.id}: product ${JSON.stringify(got)}, engine fold of the ledger ${engine} (${f.ledger.length} events)`]);
  }
  // W2b's two forfeit invariants run AFTER fold parity: they read the ledger as the forfeits it holds, so a ledger the
  // engine refuses (or one the tip re-read just marked unknown) is fold parity's to name, never theirs.
  for (const c of forfeitChecks(m, mine)) {
    add(m, c.id, c.checked);
    if (c.fails.length > 0) throw new ModelViolation(c.id, c.fails.slice(0, 12));
  }
  const table = await forfeitTableCheck(m, d, mine);
  add(m, FORFEIT_TABLE_CHECK, table.checked);
  if (table.fails.length > 0) throw new ModelViolation(FORFEIT_TABLE_CHECK, table.fails.slice(0, 12));
  if (m.doubleElim !== undefined) await doubleElimStep(m, m.doubleElim, d, mine);
  if (m.americano !== undefined) {
    const started = (id: string, status: string) => matchStarted(m.americano!, id, status, m.fixtures.get(id)?.ledger?.length ?? null);
    const seats = await americanoRows(m.americano, d, mine, started, (r, home, away) => creditedOf(m, m.americano!, r, home, away));
    if (m.started && !m.americano.courtsRead) {
      // Ruling 334 / Task 10: the courts setting the model posted is the one the product serves (and reads back in `stage.config`).
      m.americano.courtsRead = true;
      const served = (await d.americanoView(m.stageId)).court_count;
      add(m, COURTS_CHECK, 1);
      if (served !== m.americano.courtCount) throw new ModelViolation(COURTS_CHECK, [`the stage was posted with courtCount ${m.americano.courtCount} and the view serves ${served ?? "none"}`]);
    }
    for (const c of americanoChecks(m.americano, seats)) {
      add(m, c.id, c.checked);
      if (c.fails.length > 0) throw new ModelViolation(c.id, c.fails.slice(0, 12));
    }
  }
}

/** B10, O1, O3, O10 (the rulebook's reading, off the ledger the model posted): the seated persons a court credits. A no-show credits the persons NOT on the
 *  forfeiting side (both sides forfeiting: nobody); an abandon in a game-out session credits all four, and in a timed one only when it was never started (O2: after
 *  Start the score as recorded stands); a withdrawal's expunged court, a cancelled one and a played one credit nobody. A court whose ledger the model lost
 *  (the withdrawal cascade wrote it) is a no-show of the leaver. */
export function creditedOf(m: ModelState, am: AmericanoModel, r: { id: string; status: string; home_entrant_id: string; away_entrant_id: string }, home: readonly string[], away: readonly string[]): readonly string[] {
  const all = [...home, ...away];
  if (am.expunged.has(r.id)) return [];
  const led = m.fixtures.get(r.id)?.ledger ?? null;
  const noShow = r.status === "forfeited";
  const finalizedAfter = r.status === "finalized"; // a no-show finalized keeps its credit (ABSENCE_READ_STATUSES)
  if (noShow || finalizedAfter) {
    const ff = led?.find((e) => e.type === "core.forfeit");
    if (ff !== undefined) {
      const by = (ff.payload as { by?: string }).by;
      if (by === "both") return [];
      const absent = by === r.home_entrant_id ? home : by === r.away_entrant_id ? away : [];
      return all.filter((p) => !absent.includes(p));
    }
    if (led !== null) return [];
    const gone = all.filter((p) => am.leftAfter.has(p));
    return gone.length === 0 ? [] : all.filter((p) => !gone.includes(p));
  }
  if (r.status === "abandoned") {
    if (!am.timed) return all;
    return led !== null && led.some((e) => e.type === "core.start") ? [] : all;
  }
  return [];
}

/** W6 app PR B, Task 14 (T6-i): the double-elimination invariants, over the rows the product shows now (double-elim.ts doubleElimChecks). The stage's
 *  own state is READ here, never remembered: `complete` (a ruling, or a write that reopened the final, moves it under the model) and the reset
 *  setting. Every check reports what it judged (zero is counted, the cell's R25 says what it owed); the first that failed is the violation. */
async function doubleElimStep(m: ModelState, de: DoubleElimModel, d: OrganiserDriver, mine: readonly FixtureRow[]): Promise<void> {
  const stage = (await d.listStages(m.divisionId)).find((s) => s.id === m.stageId);
  if (stage === undefined) throw new Error(`model: the stage ${m.stageId} is gone from the division's stage list`);
  m.completed = stage.status === "complete";
  if (!m.completed) { de.completion = null; de.ruledRead = false; de.seenDecided = false; de.decidedKey = null; }
  const resetOn = stage.config.bracketReset === true;
  const rows: DeRow[] = mine.map((r) => ({
    id: r.id, extKey: r.ext_key ?? null, status: r.status, home: r.home_entrant_id, away: r.away_entrant_id, outcome: toObservedOutcome(r.outcome),
    isFinal: r.is_final === true, jointAt: r.joint_winners_at != null, scheduledAt: r.scheduled_at ?? null, roundNo: r.round_no,
  }));
  // A stage a joint ruling completed was served no completion (the stage_completed event answers only the Complete that wrote it): read its places
  // through the standings door and judge them like a Complete's. What the door does not serve is COUNTED, never passed over as judged.
  if (m.completed && de.completion === null && !de.ruledRead) {
    de.ruledRead = true;
    de.ruling.completions++;
    const places = await readServedPlaces(m, d);
    if (places === null) de.ruling.unserved++;
    else { de.completion = { places }; de.ruling.judged++; }
  }
  // W6 follow-up 2 - the signed mid-correction design (W4 T14, RB4-Q5, S3, W6 X-FR-6): a completed bracket whose deciding result is taken back STAYS complete (nothing
  // reopens a stage), keeps its old ranks standing, and is refused as a seeding source until it is decided again. The model reads the state as the product serves it:
  //  - DECIDED (every line settled, a title) while complete: the history that makes a later open line the designed state. When the rows' results are not the ones it
  //    was last decided with, a correction decided it AGAIN and the product refreshed its stored ranks (or must have): the served ranks are read again and judged
  //    against the reference like a Complete's - the completion the model holds is the OLD one.
  //  - UNDECIDED while complete AND decided before: MID-CORRECTION. The door must still serve the ranks it was decided with. Without the history (first seen complete
  //    with a line open) the stage is a stale-complete and the checks fail it. The seeding refusal and the organiser's notice are the destination stage's reads and
  //    are not drivable in a single-stage cell; the stored ranks standing is the part of the design this stage shows.
  const decided = bracketDecided(rows);
  let served: readonly { entrantId: string; rank: number }[] | null | undefined;
  let redecidedUnserved = false;
  if (m.completed && decided) {
    const key = rows.map((r) => `${r.id}|${r.status}|${r.home}|${r.away}|${JSON.stringify(r.outcome)}|${r.jointAt}`).join(";");
    if (de.seenDecided && de.decidedKey !== null && de.decidedKey !== key) {
      de.mid.redecided++;
      de.reached.redecided = true;
      const places = await readServedPlaces(m, d);
      de.completion = places === null ? null : { places };
      if (places === null) {
        de.mid.redecidedUnserved++;
        // Counted for every title; RED only for a champion (a joint or vacant title may be served level, rank null, which reads as no ranks here).
        redecidedUnserved = titleOfRows(rows)?.kind === "champion";
      }
    }
    // A joint ruling is not a result a take-back can follow: its only way out is UndoJoint, which reopens the stage (joint-winners.ts undoJointWinners), so a stage
    // that reads complete with a line open after a joint ruling is a stale-complete however it was decided before. The history is the LAST decided read's.
    de.seenDecided = titleOfRows(rows)?.kind !== "joint";
    de.decidedKey = key;
  } else if (m.completed && de.seenDecided) {
    de.mid.steps++;
    de.reached.midCorrection = true;
    if (de.completion !== null && de.completion.places !== null) {
      served = await readServedPlaces(m, d);
      de.mid.judged++;
    } else de.mid.unread++;
  }
  const judged = doubleElimChecks({ rows, entrants: m.entrants, resetOn, completed: m.completed, completion: de.completion, stale: !m.started || m.lateEntry, decidedBefore: de.seenDecided, ...(served === undefined ? {} : { served }), ...(redecidedUnserved ? { redecidedUnserved } : {}) });
  const { checks, abstained } = judged;
  if (rows.length > 0) de.judgedSteps++;
  if (abstained) de.abstained++;
  de.datedRowSteps += judged.dated;
  for (const c of checks) add(m, c.id, c.checked);
  const reach = reachOf(rows);
  de.reached.gf1 ||= reach.gf1;
  de.reached.owedReset ||= reach.owedReset;
  de.reached.completed ||= m.completed;
  de.reached.joint ||= rows.some((r) => r.jointAt);
  de.reached.resetOff ||= !resetOn;
  if (!abstained && rows.length > 0) {
    const state = gf1StateOfView(rows, m.entrants.length, resetOn);
    if (state !== null) de.gf1States.add(state);
  }
  const failed = checks.find((c) => c.fails.length > 0);
  if (failed !== undefined) throw new ModelViolation(failed.id, failed.fails.slice(0, 12));
}

/** The places the product serves for a completed stage through its standings door: one rank per entrant the stage held, every rank a number. Null
 *  where the door refuses, serves no rows or serves a null rank (a level table is served `rank: null`, level-rank.ts): nothing to judge, counted. */
async function readServedPlaces(m: ModelState, d: OrganiserDriver): Promise<{ entrantId: string; rank: number }[] | null> {
  let served: Awaited<ReturnType<OrganiserDriver["standings"]>>;
  try {
    served = await d.standings(m.stageId, null);
  } catch (e) {
    if (e instanceof RefusedCall) return null;
    throw e;
  }
  if (served.rows.length === 0) return null;
  const places: { entrantId: string; rank: number }[] = [];
  for (const r of served.rows) {
    if (typeof r.rank !== "number") return null;
    places.push({ entrantId: r.entrantId, rank: r.rank });
  }
  return places;
}
