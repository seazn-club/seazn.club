// Reference family `bracket-finish` (format-matrix W2a, ruling 72: "a bracket match never ends level").
//
// Written FROM THE SIGNED RULE ROWS (packages/engine/rules/*.md) and spec 2026-10-08-format-matrix-w2a-design.md
// (§5.1, §5.4.2, §5.4.3, §5.6.4, §7) by a different agent than the engine fixer (R8). It reads no engine source: its
// one engine import is the StageKind TYPE (R7; scripts/reference-boundary.ts proves it).
//
// One bracket fixture, in the RULEBOOK's terms — what play produced, then what the organiser or scorer did — folded
// left to right into the status the fixture must have, who advances by which method, and which writes are refused.
// It never guesses (R6). The eight questions T15 raised where the rows were silent were answered by CONTROLLER rulings
// P2-1..P2-8 (2026-10-08 — controller rulings, not owner rulings): four are encoded below as answers (P2-4, P2-5, P2-6,
// and P2-7 together with spec §5.4.3 as amended), and the other four (P2-1, P2-2, P2-3, P2-8) — kernel behaviour W2a
// does not change — throw `OutOfScope`, named and never judged. The review of T15 added controller rulings T15-R1
// (a chess double forfeit is not a drawn game: X-BR-2 holds it, spec §5.2 as amended), T15-R2 (a level result carries
// its X-BR-1 kind), T15-R4 (finalize with nothing to settle is out of scope; a forfeit is not modelled by this family)
// and T15-R5 (an ambiguous family match is refused, in ../index.ts). An input the rows exclude throws `RuledOut`, naming
// the row.
//
// W2b (Task 15, lane P2 — spec 2026-10-08-format-matrix-w2b-design.md §5.3, §5.4, §7 and Appendix A) adds the forfeit:
// a `forfeit` action (one side, or both — the double walkover), a match under way (`in_progress`), the chess double
// forfeit as a play result (BG-DW-1 retires T15-R1's hold: it is a double walkover, no longer a held `no_result`),
// dead seats (X-WD-3, X-DW-2), whether the fixture feeds a next match (X-DW-3), the `forfeited` status and the forfeit
// methods. The guard order is the plan's: the server's pre-fold checks (organiser gate X-RS-3, strict schema D3 R1,
// cascade-only `withdrew` PF-2, the feed graph D19), then the kernel's (abandon guard D4, guarantee 4 with PF-1's
// withdrawal admission, phase guard D3 R2-R5).
//
// W6 app PR B (Task 1, design §6.4) adds the double elimination's answers — whether a loser drops or is out by the reason of
// the forfeit (RB6-F1..F11), whether the reset is owed (RB6-G11), and the full order of places by exit round (RB6-R1..R10) —
// in the last section of this file. Written from rulebook-W6-double-elim.md and the installed rows X-DE-10..15, X-FR-6..9,
// X-CH-9, X-CH-10 by an agent that read neither the engine's generator nor the app's double-elimination code (R8, R9).
//
// W7b (Task 10b) adds RB7-D31 (rulebook-W7-americano-mexicano-ladder.md, owner ruling 320): a level match on a ladder is recorded as a draw. It is
// later than X-BR-1, X-BR-2 and the KO rows and speaks of the ladder alone, so there it answers in their place. Everything else they say of a ladder stands.
import type { StageKind } from "@seazn/engine/core";

export type Side = "home" | "away";
export type Rung = "rapid" | "blitz" | "armageddon";
export type SettleMethod = "lot" | "higher_seed" | "organiser";

/** X-BR-1's level kinds: "`draw`, `tie` and `no_result` are never a decided result" (controller ruling T15-R2). */
export const LEVEL_KINDS = ["draw", "tie", "no_result"] as const;
export type LevelKind = (typeof LEVEL_KINDS)[number];

/** X-RS-1's closed list of forfeit reasons. */
export const FORFEIT_REASONS = ["walkover", "retired", "disqualified", "withdrew"] as const;
export type ForfeitReason = (typeof FORFEIT_REASONS)[number];

/** One bracket fixture, described in the RULEBOOK's terms — what was played and what the organiser or scorer did —
 *  never as engine events. A level result names its X-BR-1 kind. W2b: `in_progress` is a match under way with nothing
 *  decided — something played, so a forfeit there is a retirement (X-RS-1); `started` (ruling 112) is a match whose
 *  Start was pressed with nothing played yet — in play for a retirement or a disqualification (R4), still before play
 *  for a walkover; `double_walkover` is chess's double forfeit result (BG-DW-1), the one play result that is a double
 *  walkover. */
export type PlayResult = { kind: "win"; winner: Side } | { kind: "level"; as: LevelKind } | { kind: "none" } | { kind: "started" } | { kind: "in_progress" } | { kind: "double_walkover" };
export type Action =
  | { kind: "abandon" }
  | { kind: "settle"; winner: Side; method: SettleMethod; by: "organiser" | "scorer" | "device" }
  | { kind: "tiebreak"; rung: Rung; winner: Side }
  | { kind: "void-last" }
  | { kind: "finalize" }
  /** W2b: `offender` is the side at fault ("both": the double walkover, X-DW-1); `by` is who writes it — "cascade" is
   *  the withdrawal cascade, the one writer of `withdrew` (PF-2). */
  | { kind: "forfeit"; offender: Side | "both"; reason: ForfeitReason; by: "organiser" | "scorer" | "device" | "cascade" };
export interface BracketCase {
  stageKind: StageKind;
  sport: string;
  play: PlayResult;
  actions: readonly Action[];
  hasLoserLine: boolean;
  /** W2b (X-DW-3, plan D19): the fixture's winner feeds a next match. Absent: true. A final, a last rung and a
   *  third-place match have none — and no loser line either. */
  hasNextMatch?: boolean;
  /** W2b (X-WD-3, X-DW-2): seats no entrant will ever fill — a withdrawn entrant's, or one a double walkover fed. */
  deadSeats?: readonly Side[];
}

export type Status = "scheduled" | "in_play" | "decided" | "needs_decision" | "abandoned" | "finalized" | "forfeited";
/** How a win was made. `"play"` is the ORACLE's label for a win from play: a consumer maps the product's own play
 *  methods onto it. The others are spec §5.2's `tiebreak_<rung>`, §5.1's `settled_<method>` and W2b's forfeit reasons
 *  (X-RS-1), verbatim. */
export type WinMethod = "play" | `tiebreak_${Rung}` | `settled_${SettleMethod}` | ForfeitReason;
/** Spec §7's refusal codes, plus the codes the server already returns: FORBIDDEN to a scorer or a device (X-ST-2,
 *  X-RS-3), INVALID_EVENT for a bad forfeit payload (plan W2b-FP-1), ALREADY_DECIDED (guarantee 4). */
export type RefusalCode =
  | "LEVEL_RESULT_IN_BRACKET" | "SETTLE_NOT_APPLICABLE" | "TIEBREAK_NOT_APPLICABLE" | "FORBIDDEN"
  | "INVALID_EVENT" | "DOUBLE_WALKOVER_NO_NEXT_MATCH" | "ABANDONED_SETTLE_OR_VOID" | "ALREADY_DECIDED" | "FORFEIT_REASON_WRONG_PHASE";
export interface BracketExpect {
  status: Status; // in_play: a chess game awaiting its tie-break (ruling C12)
  advances: { winner: Side; loser: Side | null; method: WinMethod } | null;
  /** Which writes are refused, by rule. `index: -1` is the play itself, refused before any action. */
  refused: readonly { index: number; code: RefusalCode }[];
}

/** X-BR-1's scope, "a bracket kind": spec §5.4.1's BRACKET_KINDS — equally, every stage kind where X-DR-1 allows no
 *  draw (league, group, swiss and americano do). Typed here from the rows, never imported from the engine. It is the list
 *  of kinds this family ANSWERS (forfeits, withdrawals, abandons, loser edges), not of kinds that hold a level match: a
 *  ladder is on it, and its level match is a draw (RB7-D31, `LADDER_LEVEL_SPORTS` below). */
export const BRACKET_STAGE_KINDS = ["knockout", "double_elim", "stepladder", "page_playoff", "ladder"] as const satisfies readonly StageKind[];

/** The sports with a KO row of their own, keyed by their rules file (= the registry key). Every other sport answers
 *  by the cross-sport rows alone. */
export const RULED_SPORTS = {
  boardgame: ["BG-KO-1", "BG-KO-2", "BG-KO-3"],
  carrom: ["CA-KO-1"],
  generic: ["GN-KO-1"],
  cricket: ["CK-KO-1"],
  icehockey: ["IH-KO-1"], // W2c: a stage preset (overtime and a shootout), no level-play answer of its own
} as const satisfies Record<string, readonly string[]>;
type RuledSport = keyof typeof RULED_SPORTS;
const CHESS: RuledSport = "boardgame"; // BG-KO-1, BG-KO-2
const CARROM: RuledSport = "carrom"; // CA-KO-1
const GENERIC: RuledSport = "generic"; // GN-KO-1

/** RB7-D31 (owner ruling 320): "a level result, in a sport that allows one (chess, football, hockey, icehockey, cricket, generic), is recorded as a
 *  draw. The defender holds and nobody moves." The row's own list, by registry key (chess is boardgame). */
const LADDER_LEVEL_SPORTS: readonly string[] = [CHESS, "football", "hockey", "icehockey", "cricket", GENERIC];

/** Named, counted by the sweeps, never judged by this family (controller rulings P2-1, P2-2, P2-3, P2-8 and T15-R4,
 *  2026-10-08 — controller rulings, not owner rulings). A consumer treats it like `RuledOut`: no exact check. */
export const OUT_OF_SCOPE = {
  "after-finalize": "an action after finalize: pre-W2a kernel behaviour (controller ruling P2-1)",
  "abandon-decided": "an abandon of a fixture that already has a winner (or, W2b, a double walkover; or, W7b, a ladder's recorded draw): pre-W2a kernel behaviour (controller ruling P2-2)",
  "abandon-twice": "a second abandon while one is active: pre-W2a kernel behaviour (controller ruling P2-3)",
  "finalize-unplayed": "finalize of a bracket fixture with no outcome, no abandon and nothing pending: nothing to settle (controller ruling T15-R4)",
  "void-nothing": "a void with no standing action to undo: pre-W2a kernel behaviour (controller ruling P2-8)",
  "vacant-title": "a double walkover with no next match and no loser line, from two dead seats or a chess double forfeit: nobody can take the title (X-DW-3: a vacant title is W4)",
} as const;
export type OutOfScopeReason = keyof typeof OUT_OF_SCOPE;

export class OutOfScope extends Error {
  readonly reason: OutOfScopeReason;
  constructor(reason: OutOfScopeReason, at: string) {
    super(`bracket-finish: out of scope (${reason}) at ${at}: ${OUT_OF_SCOPE[reason]}`);
    this.name = "OutOfScope";
    this.reason = reason;
  }
}

/** Inputs the rows exclude, each naming its row. */
export const RULED_OUT = {
  "not-bracket": "X-BR-1 / X-DR-1: the family answers bracket kinds only; draws are allowed in league, group, swiss and americano",
  "carrom-level": "CA-KO-1: a carrom bracket match always plays the ICF extra board, so its boards never end level (a draw or a tie)",
  "tiebreak-not-chess": "BG-KO-1: the tie-break is a drawn chess bracket game's; no other sport records one",
  "double-walkover-play-not-chess": "BG-DW-1: only chess records a double forfeit as a result; every other sport's double walkover is a two-sided forfeit",
  "dead-seat-played": "X-WD-3 / X-DW-2: a fixture with a dead seat is walked over to its opponent, never played",
  "ladder-dead-seat": "X-DW-2 + plan D19: a ladder wires no feed edge, so no ladder seat is fed and none is dead",
  "ladder-level-sport": "RB7-D31: a level ladder result exists only in a sport that allows one: chess, football, hockey, icehockey, cricket and generic",
} as const;
export type RuledOutReason = keyof typeof RULED_OUT;

export class RuledOut extends Error {
  readonly reason: RuledOutReason;
  constructor(reason: RuledOutReason, detail: string) {
    super(`bracket-finish: ${detail} (${RULED_OUT[reason]})`);
    this.name = "RuledOut";
    this.reason = reason;
  }
}

/** Spec §5.2: the tie-break folds to win{ method: "tiebreak_<rung>" }, one method per rung. */
const TIEBREAK_METHOD: { readonly [R in Rung]: `tiebreak_${R}` } = {
  rapid: "tiebreak_rapid", // BG-KO-1 rapid
  blitz: "tiebreak_blitz", // BG-KO-1 blitz
  armageddon: "tiebreak_armageddon", // BG-KO-1 armageddon
};
/** Spec §5.1: settle folds to win{ method: "settled_<method>" }. */
const SETTLED_METHOD: { readonly [M in SettleMethod]: `settled_${M}` } = {
  lot: "settled_lot", // X-ST-1 lot
  higher_seed: "settled_higher_seed", // X-ST-1 higher seed
  organiser: "settled_organiser", // X-ST-1 organiser
};

interface State {
  /** As written: a refused generic draw (GN-KO-1) writes nothing, so it is held as "none". */
  readonly play: PlayResult;
  readonly tiebreak: { readonly rung: Rung; readonly winner: Side } | null;
  readonly abandoned: boolean;
  readonly settle: { readonly winner: Side; readonly method: SettleMethod } | null;
  readonly finalized: boolean;
  /** W2b: the forfeit that stands — an accepted `forfeit` action, or a dead seat's walkover (the generator's, no action). */
  readonly forfeit: { readonly offender: Side | "both"; readonly reason: ForfeitReason } | null;
}

const other = (s: Side): Side => (s === "home" ? "away" : "home");

export function expectBracketFinish(c: BracketCase): BracketExpect {
  // ── Inputs the rows exclude ──
  if (!(BRACKET_STAGE_KINDS as readonly string[]).includes(c.stageKind)) throw new RuledOut("not-bracket", `${c.stageKind} is not a bracket kind`);
  /** RB7-D31: this is a level match on a ladder, so it is over as a draw — no winner, nobody moves, nothing left to decide. */
  const ladderDraw = c.stageKind === "ladder" && c.play.kind === "level";
  if (ladderDraw && !LADDER_LEVEL_SPORTS.includes(c.sport)) throw new RuledOut("ladder-level-sport", `a level ${c.sport} match on a ladder`);
  if (c.play.kind === "level" && c.play.as !== "no_result" && c.sport === CARROM) throw new RuledOut("carrom-level", `a carrom ${c.play.as} in ${c.stageKind}`); // CA-KO-1: a no_result is no board score, so X-BR-2 holds it
  const chess = c.sport === CHESS;
  const strayTiebreak = chess ? -1 : c.actions.findIndex((a) => a.kind === "tiebreak");
  if (strayTiebreak !== -1) throw new RuledOut("tiebreak-not-chess", `a tie-break at action ${strayTiebreak} on ${c.sport}`); // BG-KO-1
  if (c.play.kind === "double_walkover" && !chess) throw new RuledOut("double-walkover-play-not-chess", `a ${c.sport} play result`); // BG-DW-1
  const dead = c.deadSeats ?? [];
  for (const side of ["home", "away"] as const) {
    if (dead.filter((d) => d === side).length > 1) throw new TypeError(`bracket-finish: deadSeats lists ${side} twice — it is a set of seats`);
  }
  if (dead.length > 0 && c.stageKind === "ladder") throw new RuledOut("ladder-dead-seat", `dead seat(s) ${dead.join(", ")}`); // D19
  if (dead.length > 0 && c.play.kind !== "none") throw new RuledOut("dead-seat-played", `a ${c.play.kind} with dead seat(s) ${dead.join(", ")}`); // X-WD-3
  /** X-DW-3 / plan D19: the fixture feeds no seat — no next match and no loser line — and is not a ladder challenge
   *  (a ladder wires no feed edge, so it is exempt). */
  const noNextMatch = c.hasNextMatch === false && !c.hasLoserLine && c.stageKind !== "ladder";

  /** X-BR-1: a fixture is decided only by a win — from play, a decider (the chess tie-break), settle or (W2b) a
   *  one-sided forfeit. */
  const win = (s: State): { winner: Side; method: WinMethod } | null => {
    if (s.settle !== null) return { winner: s.settle.winner, method: SETTLED_METHOD[s.settle.method] };
    if (s.tiebreak !== null) return { winner: s.tiebreak.winner, method: TIEBREAK_METHOD[s.tiebreak.rung] };
    if (s.forfeit !== null && s.forfeit.offender !== "both") return { winner: other(s.forfeit.offender), method: s.forfeit.reason }; // X-RS-1 reason
    if (s.play.kind === "win") return { winner: s.play.winner, method: "play" };
    return null;
  };
  /** X-BR-1 as amended (W2b-R2): "decided only by a win OR A DOUBLE WALKOVER" — both lose, nobody advances (X-DW-1). */
  const doubleWalkover = (s: State): boolean => s.play.kind === "double_walkover" || s.forfeit?.offender === "both";
  /** The match has its result: a win, a double walkover, or a ladder's draw (RB7-D31). */
  const hasResult = (s: State): boolean => win(s) !== null || doubleWalkover(s) || ladderDraw;
  /** BG-KO-1 + ruling C12: a DRAWN chess bracket game — awaiting its tie-break while nothing has decided it (every
   *  reader asks `win(s)` first). A chess double forfeit is a double walkover, not a drawn game (BG-DW-1), and a drawn
   *  ladder game awaits nothing (RB7-D31). */
  const drawnChess = (s: State): boolean => chess && !ladderDraw && s.play.kind === "level" && s.play.as === "draw";
  /** X-BR-2: every other play-produced level result, held while nothing has decided it (every reader asks `win(s)`
   *  first) — and while no forfeit has walked it over (X-WD-1). A ladder holds none (RB7-D31). */
  const levelPlay = (s: State): boolean => s.play.kind === "level" && !ladderDraw && !drawnChess(s) && s.forfeit === null;
  /** X-ST-1: settle applies only to a level outcome, an abandon with no outcome, or a chess game awaiting its tie-break. */
  const settleApplies = (s: State): boolean => {
    if (win(s) !== null) return false; // X-ST-1 already decided, a second settle included ("after the first one the outcome is win", spec §5.1)
    if (levelPlay(s)) return true; // X-ST-1 level outcome
    if (s.abandoned) return true; // X-ST-1 abandon with no outcome
    if (drawnChess(s)) return true; // C12 tie-break-phase settle
    return false;
  };
  /** Spec §5.4.2's order (W2b §5.4 / plan D7): an active settle, an active abandon, a level result in a bracket kind,
   *  then a forfeit (keyed on the event) or a double walkover → forfeited. */
  const statusOf = (s: State): Status => {
    if (s.finalized) return "finalized";
    if (s.settle !== null) return "decided"; // §5.4.2 (1) settle outranks abandon
    if (s.abandoned) return "abandoned"; // §5.4.2 (2) abandon outranks a level result
    if (levelPlay(s)) return "needs_decision"; // X-BR-2 hold
    if (s.forfeit !== null || doubleWalkover(s)) return "forfeited"; // W2b §5.4 (4)
    if (hasResult(s)) return "decided";
    if (drawnChess(s)) return "in_play"; // C12 in_play
    if (s.play.kind === "in_progress" || s.play.kind === "started") return "in_play"; // W2b: under way, nothing decided; ruling 112: Start pressed
    return "scheduled";
  };
  /** Plan D3's phase, from the fixture as it stands: before play, during it, a chess game awaiting its tie-break, or
   *  over (R0: guarantee 4 answers). */
  const phaseOf = (s: State): "pre" | "play" | "tiebreak" | "over" => {
    if (hasResult(s) || levelPlay(s)) return "over";
    if (drawnChess(s)) return "tiebreak";
    return s.play.kind === "in_progress" || s.play.kind === "started" ? "play" : "pre";
  };
  /** The refusal a forfeit write meets, in the plan's order — or null: accepted. */
  const forfeitRefusal = (s: State, a: Extract<Action, { kind: "forfeit" }>): RefusalCode | null => {
    if (a.by === "scorer" || a.by === "device") return "FORBIDDEN"; // X-RS-3 (through X-ST-2's predicate)
    if (a.offender === "both" && a.reason !== "walkover") return "INVALID_EVENT"; // D3 R1: the strict schema; X-DW-1
    if (a.reason === "withdrew" && a.by !== "cascade") return "INVALID_EVENT"; // PF-2: the withdrawal cascade alone
    if (a.offender === "both" && noNextMatch) return "DOUBLE_WALKOVER_NO_NEXT_MATCH"; // X-DW-3 / D19 (server, pre-fold)
    if (s.abandoned) return "ABANDONED_SETTLE_OR_VOID"; // X-AB-4 / D4: above guarantee 4
    const phase = phaseOf(s);
    if (phase === "over") {
      // guarantee 4, with PF-1's one admission: a withdrawal walks a held level result over (X-WD-1) — held, so no
      // settle has decided it ("ONLY when isLevelOutcome(outcome) and no settlement is active")
      const heldWithdrawal = levelPlay(s) && win(s) === null && a.reason === "withdrew" && a.offender !== "both";
      return heldWithdrawal ? null : "ALREADY_DECIDED";
    }
    // Ruling 112 (amends X-RS-1): a walkover is judged before play while nothing is played — a bare Start included.
    const walkoverPhase = s.play.kind === "started" ? "pre" : phase;
    if (a.reason === "walkover" && !(walkoverPhase === "pre" || (chess && (phase === "play" || phase === "tiebreak")))) return "FORFEIT_REASON_WRONG_PHASE"; // D3 R2; X-RS-1, BG-WO-2, BG-WO-3
    if (a.offender === "both" && phase === "tiebreak") return "FORFEIT_REASON_WRONG_PHASE"; // D3 R3: the classical game was played
    if ((a.reason === "retired" || a.reason === "disqualified") && phase === "pre") return "FORFEIT_REASON_WRONG_PHASE"; // D3 R4; X-RS-1
    // Ruling 113 (amends X-RS-1, X-RT-1): nobody retires from a match never played — a bare Start is still before play.
    // Ruling 118 (2026-10-12): in chess the Start is play (Seazn records no moves), so a chess retirement stands from it.
    if (a.reason === "retired" && walkoverPhase === "pre" && !chess) return "FORFEIT_REASON_WRONG_PHASE";
    return null; // D3 R5: withdrew in any phase but over
  };

  // ── Dead seats (X-WD-3, X-DW-2): the generator's walkover, standing before any action and undone by no void ──
  let rootForfeit: State["forfeit"] = null;
  if (dead.length === 2) {
    if (noNextMatch) throw new OutOfScope("vacant-title", "two dead seats"); // X-DW-3: a vacant title is W4
    rootForfeit = { offender: "both", reason: "walkover" }; // X-DW-2 / X-WD-4: both seats dead — a double walkover
  } else if (dead[0] !== undefined) {
    rootForfeit = { offender: dead[0], reason: "walkover" }; // X-WD-3: the arriving opponent advances by walkover
  }
  if (c.play.kind === "double_walkover" && noNextMatch) throw new OutOfScope("vacant-title", "a chess double forfeit"); // BG-DW-1 + X-DW-3

  const refused: { index: number; code: RefusalCode }[] = [];
  let s: State = { play: c.play, tiebreak: null, abandoned: false, settle: null, finalized: false, forfeit: rootForfeit };
  if (c.play.kind === "level" && c.play.as === "draw" && c.sport === GENERIC && !ladderDraw) {
    refused.push({ index: -1, code: "LEVEL_RESULT_IN_BRACKET" }); // GN-KO-1 refuses a draw (only a draw: ruling 79)
    s = { ...s, play: { kind: "none" } };
  }
  /** The state before each standing action, so a void restores exactly what preceded it (spec §5.1). */
  const undo: State[] = [];
  const accept = (next: State): void => {
    undo.push(s);
    s = next;
  };

  c.actions.forEach((a, index) => {
    const at = `action ${index} (${a.kind})`;
    const refuse = (code: RefusalCode): void => {
      refused.push({ index, code });
    };
    if (s.finalized) throw new OutOfScope("after-finalize", at); // P2-1
    switch (a.kind) {
      case "abandon":
        if (s.abandoned) throw new OutOfScope("abandon-twice", at); // P2-3
        if (hasResult(s)) throw new OutOfScope("abandon-decided", at); // P2-2
        return accept({ ...s, abandoned: true });
      case "settle":
        if (a.by !== "organiser") return refuse("FORBIDDEN"); // X-ST-2 organiser only
        if (!settleApplies(s)) return refuse("SETTLE_NOT_APPLICABLE"); // X-ST-1 applies only to
        // Every method on every bracket sport (controller rulings P2-4, cricket included, and P2-5, a pending chess tie-break included).
        return accept({ ...s, settle: { winner: a.winner, method: a.method } });
      case "tiebreak":
        if (!drawnChess(s) || s.tiebreak !== null) return refuse("TIEBREAK_NOT_APPLICABLE"); // §7 outside the tie-break phase (BG-DW-1: a double forfeit has none)
        if (s.abandoned || s.settle !== null) return refuse("TIEBREAK_NOT_APPLICABLE"); // P2-6 after an abandon or a settle
        if (s.forfeit !== null) return refuse("TIEBREAK_NOT_APPLICABLE"); // BG-WO-3: a walkover ended the tie-break
        return accept({ ...s, tiebreak: { rung: a.rung, winner: a.winner } }); // BG-KO-2 the recorded winner
      case "void-last": {
        const before = undo.pop();
        if (before === undefined) throw new OutOfScope("void-nothing", at); // P2-8
        s = before;
        return;
      }
      case "finalize":
        if (hasResult(s)) return accept({ ...s, finalized: true }); // X-BR-1 as amended; RB7-D31
        if (settleApplies(s)) return refuse("LEVEL_RESULT_IN_BRACKET"); // §5.4.3 as amended (P2-7): finalize while settle applies
        throw new OutOfScope("finalize-unplayed", at); // T15-R4
      case "forfeit": {
        const code = forfeitRefusal(s, a);
        if (code !== null) return refuse(code);
        return accept({ ...s, forfeit: { offender: a.offender, reason: a.reason } });
      }
    }
  });

  // X-BR-1: somebody advances only from a win (an abandon is never taken over a win: it throws "abandon-decided"); a
  // double walkover advances nobody (X-DW-1).
  const w = win(s);
  // X-ST-1: a win seats the winner AND the loser, where the bracket has a line for the loser — except a forfeit's
  // loser, who is never seated on a loser edge (spec §5.3, X-DE-1, X-WD-5) — until W6: a double elimination's WB loser edge
  // takes a walkover or retirement loser (X-DE-13, X-DE-14), and only withdrew and disqualified stay out (X-DE-1 as amended).
  const byForfeit = w !== null && (FORFEIT_REASONS as readonly string[]).includes(w.method);
  // W6 (RB6-F1, F2, F11; X-DE-13, X-DE-14): in a double elimination a forfeit's loser DROPS to the loser edge unless the reason takes them out of
  // the whole stage (RB6-F4). A dead seat's walkover is the generator's: the absent side was never an entrant, so nothing is ever seated for it.
  const fromDeadSeat = rootForfeit !== null && s.forfeit === rootForfeit;
  // loserDropsRB6 answers for EVERY bracket kind (one authority per fact): a knockout's, stepladder's, page playoff's and ladder's loser edge keeps
  // X-DE-1's "out" for every forfeit reason, because ruling 294 names the double elimination only.
  const forfeitDrops = byForfeit && !fromDeadSeat && loserDropsRB6(c.stageKind, "WB", w.method as ForfeitReason) === "drops";
  const advances = w === null ? null : { winner: w.winner, loser: c.hasLoserLine && (!byForfeit || forfeitDrops) ? other(w.winner) : null, method: w.method };
  return { status: statusOf(s), advances, refused };
}

export interface BracketFinishFamily {
  readonly id: "bracket-finish";
  readonly rulebook: string;
  /** The rule rows this family answers: rules-directory rows, covering every X-BR, X-ST, X-DR and KO row (its test
   *  proves none is stale and none is unanswered), then W2b's Appendix A rows (read from the spec until Task 14 writes
   *  them to the rules directory). */
  readonly rows: readonly string[];
  readonly stageKinds: readonly StageKind[];
  readonly sports: "any";
  /** One case — what a consumer calls after `requireFamily(kind, sport)`. Throws `RuledOut` / `OutOfScope`. */
  expect(c: BracketCase): BracketExpect;
  expectAll(cases: readonly BracketCase[]): BracketExpect[];
}

/** The family record `FAMILIES` holds (preflight C29). */
export const bracketFinish: BracketFinishFamily = Object.freeze({
  id: "bracket-finish",
  rulebook: "packages/engine/rules (cross-sport, boardgame, carrom, cricket, generic, icehockey); spec 2026-10-08-format-matrix-w2a-design.md; spec 2026-10-08-format-matrix-w2b-design.md Appendix A; docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W6-double-elim.md (the double elimination); rulebook-W7-americano-mexicano-ladder.md (RB7-D31, a level ladder match)",
  rows: Object.freeze([
    "X-BR-1", "X-BR-2", "X-ST-1", "X-ST-2", "X-DR-1", "BG-KO-1", "BG-KO-2", "CA-KO-1", "GN-KO-1", "CK-KO-1",
    "X-RS-1", "X-RS-3", "X-DW-1", "X-DW-2", "X-DW-3", "X-AB-4", "X-WD-1", "X-WD-2", "X-WD-3", "X-WD-4", "X-WD-5", "X-DE-1", "BG-DW-1", "BG-WO-2", "BG-WO-3",
    "BG-KO-3", "IH-KO-1", // W2c: the two new KO rows, classified in bracket-finish.test.ts (neither answers a level PLAY result)
    // W6 app PR B (design §6.4): the double elimination — structure and drops (bracket-progression.ts), the dead-seat table (../draw-dead-seats.ts),
    // the reset, the forfeit seating and the places (below)
    "X-DE-2", "X-DE-3", "X-DE-4", "X-DE-5", "X-DE-6", "X-DE-7", "X-DE-8", "X-DE-10", "X-DE-11", "X-DE-12", "X-DE-13", "X-DE-14", "X-DE-15",
    "X-FR-6", "X-FR-7", "X-FR-8", "X-FR-9", "X-CH-9", "X-CH-10",
  ]),
  stageKinds: BRACKET_STAGE_KINDS,
  sports: "any",
  expect: (c: BracketCase): BracketExpect => expectBracketFinish(c),
  expectAll: (cases: readonly BracketCase[]): BracketExpect[] => cases.map((c) => expectBracketFinish(c)),
} as const);

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// W6 — the double elimination (rulebook-W6-double-elim.md §6, §7, §9, §10; rows X-DE-10..X-DE-15, X-FR-6..X-FR-9, X-CH-9, X-CH-10)
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/** Inputs the W6 rows exclude, each naming its row. Its own table: the family's `RULED_OUT` above is closed over W2 rows. */
export const DOUBLE_ELIM_RULED_OUT = {
  "lane-not-in-kind": "RB6-D3: only a double elimination has a losers' bracket; any other bracket kind has the one lane (a knockout's third-place edge)",
  "grand-final-lane": "RB6-F9, G11: the grand final has no loser edge to drop to, and whether a finalist who forfeits it stays depends on WHICH finalist and the setting, not the reason alone — that is gf1AfterForfeitRB6's question",
  "forfeit-reason": "RB6-F1 to F11 / X-RS-1: a forfeit's reason is one of the closed list or the legacy forfeit win; 'played' is not a forfeit",
  "entrant-twice": "RB6-R1: ranks cover every entrant of the stage exactly once",
  "exit-round": "RB6-R3: an exit round is an LB round, a whole number from 1",
  "deciding-not-finalist": "RB6-R7, R8: only an entrant the title names was a finalist at the deciding match",
  "reset-not-owed": "RB6-G6, G11: a reset that is not owed does not exist, so it is never played, walked over, settled or started",
  "round-number": "RB6-D1: rounds count from 1",
} as const;
export type DoubleElimRuledOutReason = keyof typeof DOUBLE_ELIM_RULED_OUT;

export class DoubleElimRuledOut extends Error {
  readonly reason: DoubleElimRuledOutReason;
  constructor(reason: DoubleElimRuledOutReason, detail: string) {
    super(`bracket-finish: ${detail} (${DOUBLE_ELIM_RULED_OUT[reason]})`);
    this.name = "DoubleElimRuledOut";
    this.reason = reason;
  }
}

/** RB6-G1: every double-elimination stage has the one setting. A new stage opens at "reset if needed"; a stage with no stored value is a single match. */
export const RESET_SETTINGS = ["reset_if_needed", "single_match"] as const;
export type ResetSetting = (typeof RESET_SETTINGS)[number];

/** RB6-G11's settled states of GF1, plus "unsettled". `gf1` is a rulebook state, not a product row. */
export const GF1_STATES = ["unsettled", "wb_won", "lb_won", "joint", "vacant", "walkover_over_out_finalist", "bye_no_wb_champion"] as const;
export type Gf1State = (typeof GF1_STATES)[number];

/** Why a match has a loser, for seating: the closed forfeit reasons (X-RS-1), the pre-W2b forfeit win the product still reads, or an ordinary loss from play. */
export type LoserReason = ForfeitReason | "legacy_forfeit_win" | "played";

/** What the deciding match declared (RB6-C1, C4, C5). `runnerUp: null`: the deciding match was settled with no loser, because a double
 *  walkover left one of its seats vacant (RB6-F7, R10) — the champion won it unopposed and nobody is its loser. */
export type DoubleElimTitle =
  | { kind: "champion"; champion: string; runnerUp: string | null }
  | { kind: "joint"; winners: readonly [string, string] }
  | { kind: "vacant"; finalists: readonly [string, string] };

/** RB6-F4: withdraw and disqualify take the entrant out of the whole stage at once, wherever they stand; every other reason is one loss. */
const leavesStage = (reason: LoserReason): boolean => reason === "withdrew" || reason === "disqualified";

/**
 * Does this decision's loser drop to a loser edge, or are they out (X-DE-13, X-DE-14; RB6-F1..F4, F10, F11)? "drops" means "is seated on
 * a losers'-bracket edge": in a double elimination's WB a walkover forfeit, an award, a retirement, the legacy forfeit win and a loss from
 * play are all one loss, so the loser drops; withdrew and disqualified are out (RB6-F4). A side already in the LB is out at its second loss
 * whatever the reason (RB6-F3), and so is whoever loses the reset (RB6-F10: the reset's loser has lost twice). Any other bracket kind's one
 * lane keeps the loser edge it has (a knockout's third place): a loss from play is seated and every forfeit reason stays out (X-DE-1 as
 * amended: ruling 294 names the double elimination only).
 *
 * GF1 is NOT a lane here. Whether a finalist who forfeits GF1 stays in the stage depends on which finalist it is and on the setting, not on
 * the reason alone (RB6-F9: the WB champion's forfeit is its one loss and earns the reset; the LB champion's is its second), so an answer of
 * "drops" or "out" would be wrong for one side; `gf1AfterForfeitRB6` answers it, and asking for the lane here is refused by name.
 *
 * `legacy_forfeit_win` (a forfeit stored before W2b, folded to a win with no reason) drops in the WB like a walkover award: the design's
 * call 8 (design §4.4 lines 587-590, §6.4 line 1069), not a numbered ruling.
 */
export function loserDropsRB6(stageKind: StageKind, lane: "WB" | "LB" | "RESET", reason: LoserReason): "drops" | "out" {
  if (!(BRACKET_STAGE_KINDS as readonly string[]).includes(stageKind)) throw new RuledOut("not-bracket", `${stageKind} is not a bracket kind`);
  if ((lane as string) === "GF1") throw new DoubleElimRuledOut("grand-final-lane", `a grand final forfeit by ${reason} in a ${stageKind}`);
  if (stageKind !== "double_elim") {
    if (lane !== "WB") throw new DoubleElimRuledOut("lane-not-in-kind", `lane ${lane} in a ${stageKind}`);
    return reason === "played" ? "drops" : "out";
  }
  if (lane !== "WB") return "out"; // the LB's and the reset's loser is out at the second loss
  return leavesStage(reason) ? "out" : "drops";
}

/**
 * RB6-G11: the reset is owed exactly when the setting is "reset if needed", GF1 is settled with a winner, that winner is the LB champion, and
 * GF1 has a loser, the WB champion, who is still in the stage. In every other state it does not exist (RB6-G6). Every screen and every count
 * reads this one answer.
 */
export function resetOwedRB6(setting: ResetSetting, gf1: Gf1State): boolean {
  return setting === "reset_if_needed" && gf1 === "lb_won";
}

/** The reset's own state, for a stage in which it exists: decided, walked over (RB6-C3) or settled (RB6-C5), or not yet. */
export type ResetState = "unplayed" | "decided" | "walked_over" | "settled";

/**
 * RB6-G10, G7: the stage completes when GF1 is decided and no reset is owed, or when an owed reset is decided, walked over or settled. A reset
 * that is not owed does not exist, so any state but "unplayed" for it is refused by name (RB6-G6).
 */
export function stageCompleteRB6(setting: ResetSetting, gf1: Gf1State, reset: ResetState): boolean {
  const owed = resetOwedRB6(setting, gf1);
  if (!owed && reset !== "unplayed") throw new DoubleElimRuledOut("reset-not-owed", `a reset that is ${reset} with GF1 ${gf1} under ${setting}`);
  if (gf1 === "unsettled") return false;
  return owed ? reset !== "unplayed" : true;
}

/** RB6-G9: once the reset has started, a correction that changes GF1's winner is refused; a score fix that keeps the winner is allowed. */
export function gf1CorrectionRefusedRB6(setting: ResetSetting, gf1: Gf1State, resetStarted: boolean, changesWinner: boolean): boolean {
  if (resetStarted && !resetOwedRB6(setting, gf1)) throw new DoubleElimRuledOut("reset-not-owed", `a started reset with GF1 ${gf1} under ${setting}`);
  return resetStarted && changesWinner;
}

/**
 * RB6-F9, F4, C2: where GF1 stands after one finalist forfeits it. By the WB champion: one loss — the LB champion won GF1 and the WB champion
 * is still in the stage, so the reset is owed under "reset if needed". By the LB champion: its second loss — the WB champion won GF1 and no
 * reset exists. A forfeiter whom the reason takes out of the stage (withdrew, disqualified) leaves GF1 a walkover over an out finalist, with
 * no reset whichever side it is.
 */
export function gf1AfterForfeitRB6(by: "wb_champion" | "lb_champion", reason: Exclude<LoserReason, "played">): Gf1State {
  if ((reason as LoserReason) === "played") throw new DoubleElimRuledOut("forfeit-reason", `${reason} by the ${by}`);
  if (leavesStage(reason)) return "walkover_over_out_finalist";
  return by === "wb_champion" ? "lb_won" : "wb_won";
}

/**
 * RB6-R7: the LB round of the seat an entrant vacates — their own LB match if they were in the LB, otherwise the LB round their WB match's
 * loser drops to (WB round 1 -> LB round 1; WB round r >= 2 -> LB round 2(r - 1), RB6-X1, X2).
 */
export function vacatedLbRoundRB6(at: { lane: "WB" | "LB"; round: number }): number {
  if (!Number.isInteger(at.round) || at.round < 1) throw new DoubleElimRuledOut("round-number", `${at.lane} round ${String(at.round)}`);
  if (at.lane === "LB") return at.round;
  return at.round === 1 ? 1 : 2 * (at.round - 1);
}

/**
 * RB6-R1 to R10: every entrant's place from who went out where. Input is exits, never a product rank. The title takes the top places
 * (champion 1st and runner-up 2nd; joint winners both 1st; a vacant title both 2nd, nobody 1st). An entrant who went out in LB round t
 * takes the place 1 plus the number of entrants who went out later, the title's holders counting as later than every LB exit (RB6-R3,
 * X-FR-7); everyone out in the same round shares it and the next place is skipped, whatever the seed or the id (X-FR-9). `lbRound:
 * "deciding"` names a finalist at the deciding match, whose place the title already gives; it is refused for anyone the title does not name.
 */
export function placesRB6(input: { title: DoubleElimTitle; exits: readonly { entrantId: string; lbRound: number | "deciding" }[] }): ReadonlyMap<string, number> {
  const { title, exits } = input;
  const places = new Map<string, number>();
  const put = (id: string, place: number): void => {
    if (places.has(id)) throw new DoubleElimRuledOut("entrant-twice", `${id} is ranked twice`);
    places.set(id, place);
  };
  if (title.kind === "champion") {
    put(title.champion, 1);
    if (title.runnerUp !== null) put(title.runnerUp, 2);
  } else if (title.kind === "joint") {
    for (const id of title.winners) put(id, 1);
  } else {
    for (const id of title.finalists) put(id, 2);
  }
  const named = new Set(places.keys());
  const seen = new Set<string>();
  const byRound = new Map<number, string[]>();
  for (const e of exits) {
    if (seen.has(e.entrantId)) throw new DoubleElimRuledOut("entrant-twice", `${e.entrantId} has two exits`);
    seen.add(e.entrantId);
    if (e.lbRound === "deciding") {
      if (!named.has(e.entrantId)) throw new DoubleElimRuledOut("deciding-not-finalist", `${e.entrantId} is not named by the title`);
      continue;
    }
    if (!Number.isInteger(e.lbRound) || e.lbRound < 1) throw new DoubleElimRuledOut("exit-round", `${e.entrantId} went out in round ${String(e.lbRound)}`);
    byRound.set(e.lbRound, [...(byRound.get(e.lbRound) ?? []), e.entrantId]);
  }
  let above = places.size;
  for (const round of [...byRound.keys()].sort((a, b) => b - a)) {
    const ids = byRound.get(round)!;
    for (const id of ids) put(id, 1 + above);
    above += ids.length;
  }
  return places;
}
