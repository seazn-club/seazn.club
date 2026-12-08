// One cell's model run: fc.check over fc.commands, each property run on a
// fresh division. Seeded (the caller derives the seed from the run id and the
// cell), path-replayable, time-boxed. A shrunk failure reports its check,
// seed, path, replayPath and the commands that RAN (R-PF9); it is KNOWN when
// an open committed regression names the same cell and check (R29) and, when
// the case carries one, its `match` is in the product's own words (`said`
// past RefusedCall's request line, never the harness's lines — T15 fix rounds
// 2 and 3, final batch FB-3: regressionFor).
// Anti-vacuity per cell, across runs (R25, vacuityOf): every command kind ran,
// a Score was accepted, each step check its stage kind owes and fold parity
// judged more than zero items, and at least one step was informative.
//
// Two rules fast-check does not give on its own:
//  - The shrink is LOCKED by rank (shrinkTarget): fast-check keeps any
//    failing candidate while it shrinks, so a new bug could otherwise shrink
//    into a KNOWN one and read as known. A failure is its check AND the case
//    that names it (FailureKey, T15 fix round 2), so a NEW failure on a known
//    case's check is another failure. Ranks: an unexpected refusal (T14
//    amendment: a NEW failure, never merely counted) > anything else, and
//    within each, NEW (no open case names it) > KNOWN. A candidate failing a higher rank
//    moves the shrink to it; one failing an equal or lower rank is passed
//    over and counted in `masked`. A NEW check passed over (under a target
//    that outranks it) is kept in `maskedNew`, with the commands it ran: the
//    cell is still a new failure (fix round 1, I-1). So is a NEW target a
//    higher rank takes over from, with the commands of the last run that
//    failed on it — its most shrunk (fix round 2, RR-1). A backstop after
//    the check reports an unexpected refusal even if the lock were bypassed,
//    and keeps a NEW failure it displaces the same way.
//  - The time box is checked before each property run STARTS (fc.pre), never
//    raced against one in flight: fast-check's interruptAfterTimeLimit races
//    an async run (SkipAfterProperty: Promise.race with a timer) and abandons
//    it still writing to the product and to this report after runCell has
//    returned. The clock is injectable (`now`); the seed never touches it. It
//    is a start gate, not a cap: a run in flight finishes. A hung live request
//    is bounded by HttpDriver's per-request timeout (REQUEST_TIMEOUT_MS).
//  - A request that timed out (RequestTimedOut) is environmental, not a
//    failure (fix round 2, RR-2): it is never a check, never a shrink target
//    and never a model-error. The run it hung in is skipped, no further run
//    starts, and the cell reports `timeout`; the CLI aborts it.
import fc from "fast-check";
import { stagesForRow, type RowKey } from "../catalogue.ts";
import { RefusedCall, RequestTimedOut, productMessageOf, type OrganiserDriver } from "../driver/types.ts";
import { STEP_INVARIANTS } from "../invariants.ts";
import { MATCH_REQUIRED_CHECKS, type RegressionCase } from "../scenario-catalogue.ts";
import { AMERICANO_BIAS, AMERICANO_FIELDS, AMERICANO_KINDS, COMMAND_KINDS, DOUBLE_ELIM_KINDS, ModelViolation, OPT_IN_KINDS, SWISS_BIAS, modelCommands, type AmericanoKind } from "./commands.ts";
import { AMERICANO_ACTIONS, AMERICANO_CHECKS, B1_ABSTAINED, B1_CHECK, MEXICANO_CHECKS } from "./americano.ts";
import { GF1_STATES, type Gf1State } from "@seazn/reference";
import { DOUBLE_ELIM_ACTIONS, DOUBLE_ELIM_BIAS, DOUBLE_ELIM_CHECKS, DOUBLE_ELIM_RARE_STATES, DOUBLE_ELIM_UNREACHABLE_STATES } from "./double-elim.ts";
import { triggersOf, type RosterTrigger } from "./fences.ts";
import { LINEUPS_CHECK, ORIENTATION_CHECK, ORIENTATION_STAGE_KINDS, UNEXPECTED_REFUSAL, VACUITY_CHECK, informativeSteps, modelRowRefusal, type AnyCommandKind, type CommandCounts, type CommandKind, type DoubleElimKind, type ModelState, type OptInKind, type UnknownLedger } from "./state.ts";

/** Generator weights per command kind (modelCommands). */
export type Bias = Readonly<Partial<Record<AnyCommandKind, number>>>;

/** Ruling 49: the weights a cell's generator runs under — SWISS_BIAS when the
 *  row's root stage is a swiss, none otherwise. Applied to every run of the
 *  cell, a replay included: a case found on a swiss cell was found biased, so
 *  its replay must be too. No case found before the bias is on a swiss cell
 *  (model-run-cell.test.ts pins the committed ones), so each replays as it was. */
export function biasFor(row: RowKey): Bias | undefined {
  return stagesForRow(row)[0]?.kind === "swiss" ? SWISS_BIAS : undefined;
}

export interface RunCellInput {
  cell: string;
  row: RowKey;
  sport: string;
  variant: string;
  /** `n` counts executions (shrink attempts too); `field` is the americano cell's GENERATED field code (0 off an americano cell): the shape and clock a case runs on are
   *  part of the case, so a shrink or a replay keeps them. */
  newDriverState: (n: number, field: number) => Promise<{ model: ModelState; real: OrganiserDriver }>;
  runs: number;
  maxCommands: number;
  seed: number;
  path?: string;
  replayPath?: string;
  fences: boolean;
  timeLimitMs: number;
  regressions: readonly RegressionCase[];
  /** The time box's clock, in ms (default Date.now). Injectable so a test can run out of time on cue. */
  now?: () => number;
  /** The generator's weights: absent, the row's own (biasFor); null, the
   *  uniform set — a test's way to witness what the bias buys. */
  bias?: Bias | null;
  /** W6 app PR B, Task 14 (T6-i): a double-elimination cell - modelCommands adds its four kinds, the weights default to DOUBLE_ELIM_BIAS, the model
   *  `newDriverState` returns was built with `doubleElim: true` (its checks run), and the report carries what the cell reached. Absent: the cell is
   *  what it always was (every committed seed replays). */
  doubleElim?: boolean;
}

export interface CellFailure {
  check: string;
  /** An americano cell's field code the case ran on (shape and clock, commands.ts americanoRun), recorded with the case. */
  field?: number;
  seed: number;
  path: string;
  replayPath: string | null;
  /** Only the commands that RAN (CommandWrapper.hasRan, R-PF9), in order. */
  commands: string[];
  evidence: string[];
  /** The product's own answer when the failure is its refusal (ModelViolation.said,
   *  or an escaped RefusedCall's message); null when the harness judged it alone. */
  said: string | null;
  known: string | null;
  /** The open cases that MAY name this failure when none can be told to (W1d item 26): never `known`, which stays
   *  null — a NEW-or-ambiguous failure — and empty whenever the failure is known or plainly NEW. */
  ambiguous: string[];
}

type UnknownCause = UnknownLedger["cause"];

export interface CellReport {
  cell: string;
  variant: string;
  seed: number;
  runs: number;
  maxCommands: number;
  fences: boolean;
  /** The generator weights the cell ran under (RunCellInput.bias); null when uniform. */
  bias: Bias | null;
  /** fast-check's count: runs that passed, or the run the first failure came from. */
  numRuns: number;
  /** Property runs executed, shrinking included — the denominator of every sum below. */
  executions: number;
  /** The time box stopped the cell early: runs not started, or a shrink cut short. */
  interrupted: boolean;
  counts: Record<CommandKind, CommandCounts>;
  /** Present on a double-elimination cell only (RunCellInput.doubleElim): the counts of the kinds outside the default ten that ran, and what the sequences reached. */
  optInCounts?: Partial<Record<OptInKind | DoubleElimKind | AmericanoKind, CommandCounts>>;
  doubleElim?: DoubleElimReach;
  stepChecks: Record<string, number>;
  foldParity: number;
  fenced: Record<string, number>;
  unknowns: Record<UnknownCause, number>;
  findings: Record<string, { count: number; evidence: string[] }>;
  informativeSteps: number;
  /** Failures on other checks passed over while shrinking toward `failure` (shrinkTarget). */
  masked: Record<string, number>;
  /** The masked checks no open regression names — NEW failures the shrink
   *  passed over — each with the commands its first candidate ran. */
  maskedNew: Record<string, string[]>;
  /** Empty when `timeout` is set: a cell cut short by the environment is not judged for coverage. */
  vacuous: string[];
  failure: CellFailure | null;
  /** The request that did not answer (RequestTimedOut) — environmental, never
   *  a failure. Set, the cell started no run after it and its counts are
   *  partial; `failure` is whatever was found before it. */
  timeout: string | null;
}

/** How many of a double-elimination cell's property runs reached each state (design §11: the weights are owed these, printed, and zero is a failure). */
export interface DoubleElimReach {
  runs: number; gf1: number; owedReset: number; completed: number; joint: number; resetOff: number;
  /** Steps the shape check stood aside for (a stale draw), of the `steps` the checks read at all: abstentions are bounded (ABSTAIN_BOUND) and printed. */
  abstained: number; steps: number;
  /** Rows holding a slot, summed over steps; and the runs whose division was set to date its lines at Start (the driver had the door). */
  datedRowSteps: number; datedRuns: number;
  /** Runs that reached each of the reference's seven GF1 states (RB6-G11). */
  states: Record<Gf1State, number>;
  /** Stages a joint ruling completed, how many had places the product served (judged against the reference), and how many served none. */
  rulingCompletions: number; rulingJudged: number; rulingUnserved: number;
  /** W6 follow-up 2 (the signed mid-correction design): runs that reached a complete stage with a line back in play after it was decided (`midCorrection`), the steps
   *  spent there, how many of them compared the ranks the door serves against the ranks the stage was decided with (`midJudged`), those with no ranks in hand to
   *  compare (`midUnread`), and the runs (`redecided`) and times (`redecidedSteps`) a corrected bracket was decided AGAIN and its refreshed ranks judged. */
  midCorrection: number; midSteps: number; midJudged: number; midUnread: number; redecided: number; redecidedSteps: number; redecidedUnserved: number;
}
/** The share of a cell's judged steps the shape check may stand aside for before the cell is vacuous: the roster grows after the draw on a handful of
 *  sequences only (AddEntrant, then Start or Generate), so an abstaining majority means the shape was not judged. */
export const ABSTAIN_BOUND = 0.5;
const zeroStates = (): Record<Gf1State, number> => Object.fromEntries(GF1_STATES.map((g) => [g, 0])) as Record<Gf1State, number>;
const zeroReach = (): DoubleElimReach => ({ runs: 0, gf1: 0, owedReset: 0, completed: 0, joint: 0, resetOff: 0, abstained: 0, steps: 0, datedRowSteps: 0, datedRuns: 0, states: zeroStates(), rulingCompletions: 0, rulingJudged: 0, rulingUnserved: 0, midCorrection: 0, midSteps: 0, midJudged: 0, midUnread: 0, redecided: 0, redecidedSteps: 0, redecidedUnserved: 0 });

/** A failure's identity (T15 fix round 2): its check, and the open case that
 *  names it — null when none does (NEW). */
export interface FailureKey { readonly check: string; readonly known: string | null }
const sameFailure = (a: FailureKey, b: FailureKey): boolean => a.check === b.check && a.known === b.known;
/** An unexpected refusal, then anything else; NEW over KNOWN within each (fix round 1, I-1; T15 fix round 2). */
const rankOf = (k: FailureKey): number => (k.check === UNEXPECTED_REFUSAL ? 2 : 0) + (k.known === null ? 1 : 0);

/** The shrink lock: given the failure the shrink follows (null before any)
 *  and the failure a run just threw, the failure it follows now — or null
 *  when this one is passed over. A failure of a higher rank takes over. */
export function shrinkTarget(current: FailureKey | null, thrown: FailureKey): FailureKey | null {
  if (current === null || sameFailure(thrown, current) || rankOf(thrown) > rankOf(current)) return thrown;
  return null;
}

/** The open committed case that names a failure (R29; T15 fix rounds 2 and
 *  3; final batch FB-3): the same cell and check, and then by the check's kind.
 *  - A check that carries the product's answer (MATCH_REQUIRED_CHECKS): only a
 *    case whose `match` is in the product's own words — productMessageOf(said),
 *    never RefusedCall's request line around them, never the harness's lines.
 *    A failure with no words (no said, NO_MESSAGE) is named by none, and a case
 *    that bypassed the loader with a null match names nothing.
 *  - Any other check, which the harness judges alone: only a null-match case.
 *    The loader refuses a match there, and a stray `said` is never read. */
export function regressionFor(regressions: readonly RegressionCase[], cell: string, check: string, said: string | null, triggers: readonly RosterTrigger[] = []): Naming {
  const open = regressions.filter((r) => r.status === "open" && r.cell === cell && r.check === check);
  if (!(MATCH_REQUIRED_CHECKS as readonly string[]).includes(check)) return nameAmong(open.filter((r) => r.match === null), triggers);
  const words = said === null ? null : productMessageOf(said);
  if (words === null) return null;
  return nameAmong(open.filter((r) => {
    const m: unknown = r.match;
    return typeof m === "string" && words.includes(m);
  }), triggers);
}

/** What names a failure: an open case's id, none (NEW), or several cases that may and cannot be told apart. */
export type Naming = string | null | { readonly ambiguous: readonly string[] };

/** Of the open cases whose cell, check and match name a failure (W1d item 26), the one its trigger picks.
 *  `triggers` are the roster changes the failing run made first (triggersOf). A case that names a trigger is
 *  DECISIVE only when the failure followed exactly that change; a case that names none (every case whose cell,
 *  check and match are its own) is neutral and names the failure whatever came first. One decisive case wins
 *  over any neutral one. When the run made both changes a trigger case may or may not be the one, and when two
 *  or more cases stay in play none is named: ambiguous, listing them — never known, which would be a guess. */
function nameAmong(named: readonly RegressionCase[], triggers: readonly RosterTrigger[]): Naming {
  const decisive = named.filter((r) => r.trigger !== undefined && triggers.length === 1 && triggers[0] === r.trigger);
  const [theOne] = decisive;
  if (decisive.length === 1 && theOne !== undefined) return theOne.id;
  const inPlay = decisive.length > 1 ? decisive : named.filter((r) => r.trigger === undefined || triggers.includes(r.trigger));
  const [only] = inPlay;
  if (only === undefined) return null;
  if (inPlay.length === 1 && only.trigger === undefined) return only.id;
  return { ambiguous: inPlay.map((r) => r.id) };
}

/** The fast-check failure a run reports when fast-check gave up on skips. */
export const MODEL_ERROR = "model-error";
const checkOf = (e: unknown): string => (e instanceof ModelViolation ? e.check : MODEL_ERROR);
/** The product's own answer a failure carries: a violation's `said`, or the
 *  message of a refusal no command caught (a model-error). Anything else —
 *  a harness error, an invariant — carries none. */
const saidOf = (e: unknown): string | null => (e instanceof ModelViolation ? e.said : e instanceof RefusedCall ? e.message : null);
const evidenceOf = (e: unknown): string[] => (e instanceof ModelViolation ? [...e.evidence] : [e instanceof Error ? `${e.name}: ${e.message}` : String(e)]);

/** The shape fast-check 3.23 hands back as `counterexample[0]` for
 *  `fc.commands` (CommandsIterable; pinned in node_modules/fast-check/lib/types). */
interface RanCommands { readonly commands: readonly { hasRan: boolean; toString(): string }[]; metadataForReplay(): string }
/** `metadataForReplay()` is `replayPath="<json string>"`, or "" when the log is disabled. */
function replayPathOf(shrunk: RanCommands): string | null {
  const m = /^replayPath=(".*")$/.exec(shrunk.metadataForReplay());
  const raw = m?.[1];
  return raw === undefined ? null : (JSON.parse(raw) as string);
}

const zeroCounts = (): CommandCounts => ({ ran: 0, accepted: 0, refused: 0, expected: 0, unexpected: 0 });
/** Every cause, typed complete: a cause added to UnknownLedger fails tsc here. */
const zeroUnknowns = (): Record<UnknownCause, number> => ({ retried: 0, "tip-moved": 0, "next-match-unverified": 0 });
const EVIDENCE_KEPT = 3;

export interface VacuityInput {
  counts: Record<CommandKind, CommandCounts>;
  stepChecks: Record<string, number>;
  foldParity: number;
  informative: number;
  /** The stage kind the cell built; null when no run started. */
  stageKind: string | null;
  /** The entrant kind the cell fielded; null when no run started. */
  entrantKind: string | null;
  /** A double-elimination cell's extra counts (T6-i): every one of its twelve actions ran, each of its checks judged something, and the sequences
   *  reached the grand final and an owed reset. Absent on every other cell, which owes none of it. */
  doubleElim?: { optIn: Partial<Record<OptInKind | DoubleElimKind | AmericanoKind, CommandCounts>>; reach: DoubleElimReach };
  /** An americano or mexicano cell (americano.ts): its own actions, checks and kinds are owed instead of the default ten's. `mexicano` adds the mexicano-only checks. */
  americano?: { optIn: Partial<Record<AmericanoKind, CommandCounts>>; mexicano: boolean };
}

/** R25 for one cell, summed across its runs: every line is a zero count the
 *  cell owed. A step check is owed only on the stage kinds it declares
 *  (STEP_INVARIANTS' stageKinds; ORIENTATION_STAGE_KINDS): I6 on a swiss, I7
 *  and the orientation check on a round robin, I8 on any. With no stage kind
 *  known, only the any-stage ones are owed. A team cell owes the lineup check
 *  (LINEUPS_CHECK, T45-R1) on any stage kind. */
export function vacuityOf(v: VacuityInput): string[] {
  const out: string[] = [];
  if (v.americano !== undefined) {
    // W7a app PR B Task 12 (design §6.7): the nine actions the cell is asserted to drive, each check judged something, and the rotation had a bye to judge (R25).
    const ran = (kind: string) => (v.counts as Partial<Record<string, CommandCounts>>)[kind]?.ran ?? (v.americano!.optIn as Partial<Record<string, CommandCounts>>)[kind]?.ran ?? 0;
    for (const a of AMERICANO_ACTIONS) if (ran(a.kind) === 0) out.push(`americano action '${a.action}' (${a.kind}) never ran`);
    if (v.counts.Score.accepted === 0) out.push("no Score was accepted");
    for (const id of [...AMERICANO_CHECKS, ...(v.americano.mexicano ? MEXICANO_CHECKS : [])]) if ((v.stepChecks[id] ?? 0) === 0) out.push(`step check ${id} checked zero items`);
    // I2: B1 stands aside from the first credited court, and may not become the whole judgement: it judged rounds, and stood aside from no more than it judged.
    const judged = v.stepChecks[B1_CHECK] ?? 0;
    const abstained = v.stepChecks[B1_ABSTAINED] ?? 0;
    if (abstained > judged) out.push(`${B1_CHECK} stood aside from ${abstained} round(s) and judged only ${judged}: the abstention outweighs the judgement`);
    if (v.foldParity === 0) out.push("fold parity compared zero fixtures");
    if (v.informative === 0) out.push(`no informative step (${VACUITY_CHECK})`);
    return out;
  }
  for (const k of COMMAND_KINDS) if (v.counts[k].ran === 0) out.push(`command ${k} never ran`);
  if (v.counts.Score.accepted === 0) out.push("no Score was accepted");
  const kind = v.stageKind;
  for (const s of STEP_INVARIANTS) {
    const applies = s.stageKinds === "any" || (kind !== null && s.stageKinds.includes(kind));
    if (applies && (v.stepChecks[s.id] ?? 0) === 0) out.push(`step invariant ${s.id} checked zero items`);
  }
  if (kind !== null && ORIENTATION_STAGE_KINDS.includes(kind) && (v.stepChecks[ORIENTATION_CHECK] ?? 0) === 0) out.push(`step check ${ORIENTATION_CHECK} checked zero items`);
  if (v.entrantKind === "team" && (v.stepChecks[LINEUPS_CHECK] ?? 0) === 0) out.push(`step check ${LINEUPS_CHECK} checked zero items`);
  if (v.foldParity === 0) out.push("fold parity compared zero fixtures");
  if (v.informative === 0) out.push(`no informative step (${VACUITY_CHECK})`);
  if (v.doubleElim !== undefined) {
    // T6-i: the twelve actions the cell is asserted to drive (the default set's from `counts`, the added kinds' from `optIn`), the checks it owes, and
    // the two states its weights exist to reach. A zero is the cell proving less than it says.
    for (const a of DOUBLE_ELIM_ACTIONS) {
      const ran = (v.counts as Partial<Record<string, CommandCounts>>)[a.kind]?.ran ?? (v.doubleElim.optIn as Partial<Record<string, CommandCounts>>)[a.kind]?.ran ?? 0;
      if (ran === 0) out.push(`double-elimination action '${a.action}' (${a.kind}) never ran`);
    }
    for (const id of DOUBLE_ELIM_CHECKS) if ((v.stepChecks[id] ?? 0) === 0) out.push(`step check ${id} checked zero items`);
    if (v.doubleElim.reach.gf1 === 0) out.push(`no sequence reached the grand final (${v.doubleElim.reach.runs} runs)`);
    if (v.doubleElim.reach.owedReset === 0) out.push(`no sequence reached an owed reset (${v.doubleElim.reach.runs} runs)`);
    // Each of the seven GF1 states the generator reaches OFTEN is owed (the two it cannot reach are named, with why, in DOUBLE_ELIM_UNREACHABLE_STATES; the
    // one it reaches rarely in DOUBLE_ELIM_RARE_STATES - printed, and owed by the fixed-seed test).
    for (const g of GF1_STATES) {
      if (g in DOUBLE_ELIM_UNREACHABLE_STATES || g in DOUBLE_ELIM_RARE_STATES) continue;
      if (v.doubleElim.reach.states[g] === 0) out.push(`no sequence reached GF1 state ${g} (${v.doubleElim.reach.runs} runs)`);
    }
    // Abstentions: the shape check stands aside on a stale draw, so a cell that stood aside on every step - or on most - judged no shape at all.
    const r = v.doubleElim.reach;
    if (r.steps > 0 && r.abstained === r.steps) out.push(`every double-elimination step abstained (${r.abstained} of ${r.steps}): the stored shape was never judged`);
    else if (r.steps > 0 && r.abstained > r.steps * ABSTAIN_BOUND) out.push(`the shape check abstained on ${r.abstained} of ${r.steps} steps, over the ${ABSTAIN_BOUND * 100}% bound`);
    // The dead-line check reads a slot: with no dated line anywhere it could not fail, however many dead lines it judged.
    if (r.datedRowSteps === 0) out.push(r.datedRuns === 0 ? "no line was ever dated: the driver has no putScheduleSettings door, so the dead-line check had no slot to find on a dead line" : `no step saw a dated line though ${r.datedRuns} run(s) set the division to date its lines at Start: the dead-line check could not fail`);
    // A stage a joint ruling completed is judged only where the product serves its places; none served over a whole cell is a gap, said so.
    if (r.rulingCompletions > 0 && r.rulingJudged === 0) out.push(`${r.rulingCompletions} stage(s) were completed by a joint ruling and none had places the product served to judge (${r.rulingUnserved} unserved)`);
    // A stage taken back after it was decided (W6 follow-up 2, the signed mid-correction design) is a RARE state: MEASURED on the twin at the CLI's defaults (generic, 30
    // commands, the double-elimination weights) it is reached by about one run in 1300 (7 of 9000), and 0 of 180 runs live - so a default 20-run cell reaches it about 1.5% of
    // the time. A cell is therefore NOT owed it: failing on zero would redden nearly every default run, and raising the weights would move every committed replay path
    // (DOUBLE_ELIM_BIAS is part of what a committed seed means). The guarantee that the state IS reached lives in two places: MB-011's replay, which walks a path that reaches
    // it on purpose and goes VACUOUS in model.ts (REPLAY_REACH_OWED) when it does not - a replay is exempt from the cell's coverage lines, so this is the one that binds it - and
    // model-double-elim-mid-correction.test.ts, which drives the state by hand in every sport. A cell that DID reach it is owed its judgment: the ranks the door serves
    // compared with the ranks the stage was decided with.
    if (r.midCorrection > 0 && r.midJudged === 0) out.push(`${r.midCorrection} run(s) reached a completed stage with a line back in play and none compared the ranks the door serves with the ranks it was decided with (${r.midUnread} step(s) had none in hand)`);
  }
  return out;
}

export async function runCell(input: RunCellInput): Promise<CellReport> {
  // D6: a row the model does not drive is refused by family before any run —
  // never a model-error failure on every run.
  const refused = modelRowRefusal(input.row);
  if (refused !== null) throw refused;
  const americano = stagesForRow(input.row)[0]?.kind === "americano";
  const bias: Bias | null = input.bias === undefined ? (input.doubleElim === true ? DOUBLE_ELIM_BIAS : (biasFor(input.row) ?? (americano ? AMERICANO_BIAS : null))) : input.bias;
  const counts = Object.fromEntries(COMMAND_KINDS.map((k) => [k, zeroCounts()])) as Record<CommandKind, CommandCounts>;
  const optInCounts: Partial<Record<OptInKind | DoubleElimKind | AmericanoKind, CommandCounts>> = {};
  const reach = zeroReach();
  const stepChecks: Record<string, number> = {};
  const fenced: Record<string, number> = {};
  const unknowns = zeroUnknowns();
  const findings: Record<string, { count: number; evidence: string[] }> = {};
  const masked: Record<string, number> = {};
  const maskedNew: Record<string, string[]> = {};
  /** The open case that names a failure, or the ones that may (W1d item 26) — its trigger read from the commands the run made. */
  const naming = (check: string, said: string | null, commands: readonly string[]): { known: string | null; ambiguous: string[] } => {
    const named = regressionFor(input.regressions, input.cell, check, said, triggersOf(commands));
    return typeof named === "object" && named !== null ? { known: null, ambiguous: [...named.ambiguous] } : { known: named, ambiguous: [] };
  };
  const seen = { stageKind: null as string | null, entrantKind: null as string | null, foldParity: 0, informative: 0, executions: 0, timeBoxed: false, timeout: null as string | null };
  const absorb = (m: ModelState): void => {
    for (const k of COMMAND_KINDS) {
      const into = counts[k];
      const from = m.counts[k];
      for (const f of Object.keys(into) as (keyof CommandCounts)[]) into[f] += from[f];
    }
    if (americano) {
      for (const k of AMERICANO_KINDS) {
        const from = m.counts[k];
        if (from === undefined) continue;
        const into = (optInCounts[k] ??= zeroCounts());
        for (const f of Object.keys(into) as (keyof CommandCounts)[]) into[f] += from[f];
      }
    }
    if (input.doubleElim === true) {
      for (const k of [...OPT_IN_KINDS, ...DOUBLE_ELIM_KINDS]) {
        const from = m.counts[k];
        if (from === undefined) continue;
        const into = (optInCounts[k] ??= zeroCounts());
        for (const f of Object.keys(into) as (keyof CommandCounts)[]) into[f] += from[f];
      }
      const de = m.doubleElim;
      if (de !== undefined) {
        reach.runs++;
        reach.gf1 += de.reached.gf1 ? 1 : 0;
        reach.owedReset += de.reached.owedReset ? 1 : 0;
        reach.completed += de.reached.completed ? 1 : 0;
        reach.joint += de.reached.joint ? 1 : 0;
        reach.resetOff += de.reached.resetOff ? 1 : 0;
        reach.abstained += de.abstained;
        reach.steps += de.judgedSteps;
        reach.datedRowSteps += de.datedRowSteps;
        reach.datedRuns += de.datesAtStart ? 1 : 0;
        for (const g of de.gf1States) reach.states[g]++;
        reach.rulingCompletions += de.ruling.completions;
        reach.rulingJudged += de.ruling.judged;
        reach.rulingUnserved += de.ruling.unserved;
        reach.midCorrection += de.reached.midCorrection ? 1 : 0;
        reach.midSteps += de.mid.steps;
        reach.midJudged += de.mid.judged;
        reach.midUnread += de.mid.unread;
        reach.redecided += de.reached.redecided ? 1 : 0;
        reach.redecidedSteps += de.mid.redecided;
        reach.redecidedUnserved += de.mid.redecidedUnserved;
      }
    }
    for (const [id, c] of m.stepChecks) stepChecks[id] = (stepChecks[id] ?? 0) + c;
    for (const [id, c] of m.fenced) fenced[id] = (fenced[id] ?? 0) + c;
    for (const u of m.unknowns) unknowns[u.cause] = (unknowns[u.cause] ?? 0) + 1;
    for (const [id, f] of m.findings) {
      const into = findings[id] ?? { count: 0, evidence: [] };
      into.count += f.count;
      into.evidence = [...into.evidence, ...f.evidence].slice(0, EVIDENCE_KEPT);
      findings[id] = into;
    }
    seen.foldParity += m.foldParity;
    seen.informative += informativeSteps(m).checked;
  };

  const now = input.now ?? Date.now;
  const deadline = now() + input.timeLimitMs;
  let target: FailureKey | null = null;
  /** The commands of the last run that failed on `target`: shrinking only
   *  continues from a failing candidate, so this is its most shrunk. */
  let targetHistory: string[] = [];
  /** A NEW failure set aside for a higher rank is still a new failure: keep it, with the commands given, once per check. */
  const keepNew = (k: FailureKey, commands: string[]): void => {
    if (k.known === null && maskedNew[k.check] === undefined) maskedNew[k.check] = commands;
  };
  const constraints = { maxCommands: input.maxCommands, size: "max" as const, ...(input.replayPath === undefined ? {} : { replayPath: input.replayPath }) };
  const cmdsArb = fc.commands(modelCommands({ fences: input.fences, ...(bias === null ? {} : { bias }), ...(input.doubleElim === true ? { doubleElim: true } : {}), ...(americano ? { americano: true } : {}) }), constraints);
  const body = async (field: number, cmds: Iterable<fc.AsyncCommand<ModelState, OrganiserDriver, boolean>>): Promise<void> => {
    if (now() >= deadline) {
      seen.timeBoxed = true;
      fc.pre(false);
    }
    if (seen.timeout !== null) fc.pre(false);
    let model: ModelState | null = null;
    try {
      const setup = await input.newDriverState(++seen.executions, field);
      model = setup.model;
      seen.stageKind = setup.model.stageKind;
      seen.entrantKind = setup.model.kind;
      await fc.asyncModelRun(() => setup, cmds);
    } catch (e) {
      // A skip (fc.pre) is fast-check's, never a failure: it must not become the target.
      if (fc.PreconditionFailure.isFailure(e)) throw e;
      // The product did not answer: skip this run, like the time box — never a check (RR-2).
      if (e instanceof RequestTimedOut) {
        seen.timeout = e.message;
        fc.pre(false);
      }
      const check = checkOf(e);
      const thrown: FailureKey = { check, known: naming(check, saidOf(e), model?.history ?? []).known };
      const next = shrinkTarget(target, thrown);
      if (next === null) {
        masked[check] = (masked[check] ?? 0) + 1;
        keepNew(thrown, [...(model?.history ?? [])]);
        return;
      }
      // A higher rank displacing the target: the displaced failure is set aside, not lost (RR-1).
      if (target !== null && !sameFailure(next, target)) keepNew(target, targetHistory);
      targetHistory = [...(model?.history ?? [])];
      target = next;
      throw e;
    } finally {
      if (model !== null) absorb(model);
    }
  };
  // An americano cell draws its field (a code below AMERICANO_FIELDS) as part of the case: noShrink keeps the shape through every shrink attempt, and the case's seed and
  // path regenerate it on a replay - the execution counter is never read for it.
  const prop = americano
    ? fc.asyncProperty(fc.noShrink(fc.integer({ min: 0, max: AMERICANO_FIELDS - 1 })), cmdsArb, body)
    : fc.asyncProperty(cmdsArb, (cmds) => body(0, cmds));
  const details = await fc.check(prop as fc.IAsyncProperty<unknown[]>, {
    seed: input.seed, numRuns: input.runs,
    ...(input.path === undefined ? {} : { path: input.path }),
  });

  let failure: CellFailure | null = null;
  const shrunk = details.failed ? (details.counterexample?.[americano ? 1 : 0] as RanCommands | undefined) : undefined;
  const failedField = details.failed && americano ? (details.counterexample?.[0] as number | undefined) : undefined;
  // A failed check with no counterexample is fast-check giving up on skips.
  // The time box is the one skip that is not a failure; any other (a future
  // fc.pre in a command) would otherwise read as a clean cell (fix round 1, M-7).
  // A timeout skips runs the same way, and is reported as itself (RR-2).
  if (details.failed && shrunk === undefined && !seen.timeBoxed && seen.timeout === null) {
    const evidence = [`fast-check gave up after ${details.numSkips} skipped run(s) (${details.numRuns} ran) — only the time box may skip a run`];
    failure = { check: MODEL_ERROR, seed: details.seed, path: "", replayPath: null, commands: [], evidence, said: null, ...naming(MODEL_ERROR, null, []) };
  }
  if (details.failed && shrunk !== undefined) {
    const err: unknown = details.errorInstance;
    const check = checkOf(err);
    const evidence = evidenceOf(err);
    const said = saidOf(err);
    // Only the commands that ran: the shrunk iterable also holds generated
    // commands the failing run never reached (R-PF9).
    const commands = shrunk.commands.filter((c) => c.hasRan).map((c) => c.toString());
    failure = {
      check, seed: details.seed, path: details.counterexamplePath ?? "", replayPath: replayPathOf(shrunk),
      commands,
      evidence, said, ...naming(check, said, commands), ...(failedField === undefined ? {} : { field: failedField }),
    };
  }
  // Backstop (T14 amendment): an unexpected refusal is a NEW failure, not a
  // count. The lock makes the shrunk failure one whenever one was thrown; if
  // it ever is not, this still reports it — with no path, since none replays
  // it — and keeps what it displaced as evidence.
  const unexpected = COMMAND_KINDS.reduce((s, k) => s + counts[k].unexpected, 0) + Object.values(optInCounts).reduce((s, c) => s + (c?.unexpected ?? 0), 0);
  if (unexpected > 0 && failure?.check !== UNEXPECTED_REFUSAL) {
    if (failure !== null) keepNew(failure, failure.commands);
    const evidence = [
      `${unexpected} unexpected refusal(s) counted over the cell, yet the shrunk failure is ${failure === null ? "none" : failure.check} — an unexpected refusal outranks every other check`,
      ...(failure === null ? [] : [`displaced ${failure.check} (path ${failure.path}): ${failure.commands.join(" → ")} — ${failure.evidence.join("; ")}`]),
    ];
    // The backstop's evidence is the harness's own sentence (and whatever it
    // displaced): no product answer, so no committed case can name it — a
    // bypassed lock is a harness defect, reported NEW (T15 fix round 3, M-3/M-5).
    failure = { check: UNEXPECTED_REFUSAL, seed: input.seed, path: "", replayPath: null, commands: [], evidence, said: null, ...naming(UNEXPECTED_REFUSAL, null, []) };
  }

  // Final batch F-1(a): a KNOWN failure never excuses a vacuous cell — fast-
  // check stops at the first failure, so a known one can end the exploration
  // after a run or two. Only a NEW failure (already failing) and a timeout
  // (no verdict at all) go unjudged.
  const vacuous = (failure === null || failure.known !== null) && seen.timeout === null
    ? vacuityOf({ counts, stepChecks, foldParity: seen.foldParity, informative: seen.informative, stageKind: seen.stageKind, entrantKind: seen.entrantKind, ...(input.doubleElim === true ? { doubleElim: { optIn: optInCounts, reach } } : {}), ...(americano ? { americano: { optIn: optInCounts, mexicano: input.row === "mexicano" } } : {}) })
    : [];
  return {
    cell: input.cell, variant: input.variant, seed: input.seed, runs: input.runs, maxCommands: input.maxCommands, fences: input.fences, bias,
    numRuns: details.numRuns, executions: seen.executions, interrupted: seen.timeBoxed,
    counts, ...(input.doubleElim === true ? { optInCounts, doubleElim: reach } : americano ? { optInCounts } : {}),
    stepChecks, foldParity: seen.foldParity, fenced, unknowns, findings, informativeSteps: seen.informative, masked, maskedNew, vacuous, failure, timeout: seen.timeout,
  };
}
