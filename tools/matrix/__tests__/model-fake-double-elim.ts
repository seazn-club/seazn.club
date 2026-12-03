// A double-elimination product for the model's unit tests (W6 app PR B, Task 14, T6-i). It proves the MODEL, never the product: its rules
// are the product's, each cited, and its truths come from the engine and the reference.
//  - The bracket is the engine's own `generateDoubleElim` (ids are the product's ext_keys: wb-r{r}-i{i}, lb-r{r}-i{i}, gf, gf-reset), drawn over
//    the active roster, the reset ON by default (a new stage stores `bracketReset: true`, Task 9).
//  - Each fixture's outcome is the engine's fold of its ledger (voids resolved); its status the product's rule over that fold
//    (w2a-status.ts); seats are DERIVED, never written one at a time: after every write the whole bracket is recomputed in feed order from the
//    outcomes (`derive`). A seat is filled from its feed when the source has settled, is empty when it has not, and is DEAD when nobody can
//    reach it (a bye's loser, a double walkover, a void line's winner, a withdrawn entrant's emptied seat). A line with one dead seat walks
//    its other entrant over by bye the moment they arrive; a line with two is the stored void line (abandoned, no outcome, no seats).
//  - The grand-final reset is "seated if and only if owed" (lib/reset-row.ts, settleReset): owed only when the LB champion won GF1 and GF1
//    named a winner and a loser still in the stage; unseated and open while GF1 is unsettled; the stored void once GF1 settled without owing it.
//  - A write that would change a seat of a match that has STARTED (a live event, or a joint ruling) is refused before anything is written:
//    409 NEXT_MATCH_STARTED (fed-seats.ts startedRefusal), and the reset's own words (422 GRAND_FINAL_WINNER_LOCKED, or _JOINT) when that
//    match is the reset - the carry-2 ruling.
//  - A withdrawal walks every pending line of the entrant over (a bare core.forfeit, reason "withdrew"); a line whose opponent is still
//    unknown has its seat emptied and dead (X-WD-3). Joint winners are a fixture column, never an event (usecases/joint-winners.ts). The
//    reset setting is locked once GF1 has any settled state (RESET_SETTING_LOCKED). Completion is the engine's `completeBracketStage`.
// Faults are opt-in switches (DoubleElimFakeOpts), each the bug one invariant of the model exists to catch. Not modelled: a late add into a
// started bracket (the model never offers it), schedule slots (only the one a fault writes), lineups and teams (individuals only).
import { completeBracketStage, type BracketFixture } from "@seazn/engine/competition";
import { EngineError } from "@seazn/engine/core";
import { generateDoubleElim, type GeneratedBracket } from "@seazn/engine/scheduling";
import { FORFEIT_REASONS, loserDropsRB6, type LoserReason } from "@seazn/reference";
import { DOUBLE_ELIM_REFUSALS } from "../../../apps/web/src/lib/double-elim-refusals.ts";
import { jointWinnersOffered } from "../../../apps/web/src/lib/joint-winners.ts";
import { KNOCKOUT_REFUSALS } from "../../../apps/web/src/lib/knockout-refusals.ts";
import { engineFixtureStatus } from "../../../apps/web/src/lib/fixture-engine-status.ts";
import { engineHttpStatus } from "../lib/driver/engine-http.ts";
import { RefusedCall, type CompleteOut, type DivisionRef, type EntrantInput, type EntrantRow, type FixtureStateOut, type GenerateOut, type JointWinnersOut, type JointWinnersUndoOut, type PostedEvent, type ReinstateOut, type StageRef, type StartOut, type WithdrawOut } from "../lib/driver/types.ts";
import { foldLedger, liveEntries, type LedgerEntry } from "../lib/model/ledger-fold.ts";
import { stageCfg } from "../lib/sport-cfg.ts";
import type { StreamEvent } from "../lib/streams/types.ts";
import { FakeLeagueDriver, bracketWithdrawalActs, bracketWithdrawalPolicy, rulesOfConfig, type FakeFixture } from "./fake-driver.ts";
import { bracketRoundNoText, nextMatchStartedText } from "./product-text.ts";
import { fixtureStatusFromFold } from "./w2a-status.ts";

export interface DoubleElimFakeOpts {
  /** THE FAULT the T6-i brief names: after the WB champion wins GF1 the reset is left seated and open (the finalists stay in it) instead of
   *  becoming the stored void. */
  seatsVoidReset?: boolean;
  /** THE FAULT the brief names: GF1 is a BYE (the WB champion left before the LB champion arrived: no WB champion to beat, so no reset is owed),
   *  and the product awards the reset to the LB champion anyway. */
  awardsResetOnBye?: boolean;
  /** A void line (and a line that walked its arrival over by bye) still holds a scheduled slot. */
  deadLineHoldsSlot?: boolean;
  /** The completion ranks the champion twice (and leaves the last place out). */
  duplicatePlace?: boolean;
  /** The completion carries no title. */
  noTitle?: boolean;
  /** The reset setting is accepted after GF1 settled (the lock is gone). */
  noResetLock?: boolean;
  /** A started next match is refused with the OTHER kind's code: the reset with NEXT_MATCH_STARTED, any other next match with the reset's
   *  grand-final code (carry 2: fed-seats.ts startedRefusal answers by the match, never by the kind). */
  wrongLockCode?: "reset-gets-next-match" | "next-match-gets-reset";
  /** I-2 (the owed direction): the WB champion LOST GF1 yet the reset is left as the product must never leave an owed one - `void` (the stored void
   *  line: both finalists go home) or `unseated` (the not-yet-owed `if_needed` row: nobody is seated for the second match). */
  owedResetLeft?: "void" | "unseated";
  /** I-2: a JOINT ruling on GF1 (no loser, no second match) leaves the reset seated with both finalists, as if one had lost. */
  jointLeavesResetSeated?: boolean;
  /** I-3 (the shape): a stored losers'-bracket line seats ONE entrant on both sides. */
  sameEntrantTwice?: boolean;
  /** I-3 (the shape): every write also leaves a COPY of one row (the same ext_key twice), so the rows outnumber the keys. */
  duplicateRow?: boolean;
  /** W6 follow-up 2 (the signed mid-correction design: W4 T14, RB4-Q5, X-FR-6). The four faults below break exactly one half of it; the faithful twin keeps a
   *  completed stage `complete` through a take-back, leaves its stored places standing while a line is open, and rewrites them when the bracket is decided again.
   *  STALE COMPLETE: a Complete the engine refuses (a line is open) is accepted, so the stage reads complete with an open line and NO decided history behind
   *  it - the stale-complete the designed state is not (the product answers STAGE_HAS_UNDECIDED_FIXTURES). */
  completesUndecided?: boolean;
  /** While the stage is complete and a line is open, the stored places drift (the first two ranks swap), where the design keeps the old ones standing. */
  midCorrectionDriftsPlaces?: boolean;
  /** While the stage is complete and a line is open, the standings door serves nothing, where the design keeps the old ranks served. */
  midCorrectionServesNothing?: boolean;
  /** The stored places are never rewritten when the bracket is decided again: the correction moved the champion and every reader keeps the old one (X-FR-6 gone). */
  neverRefreshesPlaces?: boolean;
  /** UNDO JOINT WINNERS leaves a stage a joint ruling completed `complete` where the product reopens it (joint-winners.ts undoJointWinners: reopenCompletedStage runs
   *  on every undo of a complete stage): the final is open again under a stage that reads complete, a joint title with nothing to take back - a stale-complete. */
  undoJointKeepsComplete?: boolean;
  /** Once the bracket is decided AGAIN and its stored places were rewritten, the standings door serves nothing: the refreshed ranks are never served. */
  redecidedServesNothing?: boolean;
  /** THE PRODUCT BEFORE MB-012 WAS FIXED (a fault twin, like the four above): a joint ruling on a complete stage (the owed reset of a taken-back final) leaves the stored
   *  places standing, because the ruling's own completion answers `already_complete` and writes nothing, so the finalists are not level on 1st. The product now refreshes
   *  them in the ruling's own transaction (usecases/joint-winners.ts, refreshCompletedBracketPlacementTx), and so does the faithful twin. */
  jointKeepsPlaces?: boolean;
}

const NEXT = nextMatchStartedText();
/** The round_no the product stores for an engine bracket fixture (stages.ts bracketToGen, read off its text): lane offset + round + 1. */
const ROUND_NO = bracketRoundNoText();
const RESET = "gf-reset";
const GF = "gf";
const SLOT = "2026-01-01T09:00:00.000Z";
const JOINT_AT = "2026-01-01T12:00:00.000Z";
/** append-event.ts LOCKED_FIXTURE_STATUSES: refused before the fold. */
const LOCKED = new Set(["finalized", "cancelled"]);
/** joint-winners.ts DECIDED_STATUSES: a status that already carries a result. */
const DECIDED = new Set(["decided", "finalized", "forfeited"]);
/** The product's stored statuses the engine reads as settled (decided / walkover / void): the reset setting's lock reads these on GF1. */
const SETTLED = new Set(["decided", "finalized", "forfeited", "abandoned", "cancelled"]);

type Gen = GeneratedBracket["fixtures"][number];
/** A seat's content: an entrant, DEAD (nobody can ever reach it) or null (not decided yet). */
type Who = string | null; // "DEAD" marks a seat nobody can arrive on
interface Derived {
  ext: string; id: string; round: number; isFinal: boolean; bracket: string;
  home: string | null; away: string | null; status: string; outcome: unknown; joint: boolean;
  /** What the line delivers down its winner / loser feed. */
  win: Who; lose: Who;
  /** A line that is stored void, or walked its arrival over by bye (a dead seat). */
  deadSeat: boolean;
  /** A line still waiting for its award that carries a dead seat: the product's pre-award bye line (byeLineSql), which Start never dates. */
  byeShaped: boolean;
}
interface World {
  skel: readonly Gen[]; ids: ReadonlyMap<string, string>; ledgers: ReadonlyMap<string, readonly LedgerEntry[]>;
  joint: ReadonlySet<string>; departed: ReadonlyMap<string, string>; resetOn: boolean;
  sport: string; variant: string; cfg: unknown; rules: Record<string, unknown> | undefined; opts: DoubleElimFakeOpts;
}

const reasonOf = (r: unknown): LoserReason => ((FORFEIT_REASONS as readonly string[]).includes(String(r)) ? (r as LoserReason) : "played");

const named = (x: Who): x is string => typeof x === "string" && x !== "DEAD";

/** What a settled outcome delivers down the winner and loser feeds. A level (held) result delivers nothing; a double walkover nobody. */
function deliver(o: unknown, home: string, away: string, lane: "WB" | "LB" | "RESET"): { win: Who; lose: Who } {
  const k = (o as { kind?: string } | null)?.kind;
  if (k === "win") {
    const w = (o as { winner: string }).winner;
    return { win: w, lose: w === home ? away : home };
  }
  if (k === "award") {
    const a = o as { winner: string; loser: string | null; reason?: string };
    const loser = a.loser ?? (a.winner === home ? away : home);
    return { win: a.winner, lose: loserDropsRB6("double_elim", lane, reasonOf(a.reason)) === "drops" ? loser : "DEAD" };
  }
  if (k === "double_walkover") return { win: "DEAD", lose: "DEAD" };
  return { win: null, lose: null };
}

/** The whole bracket, recomputed in feed order from the ledgers (the engine lists a source before its targets). Pure. */
function derive(w: World): Derived[] {
  const by = new Map<string, Derived>();
  const out: Derived[] = [];
  const gfGen = w.skel.find((g) => g.id === GF);
  for (const sk of w.skel) {
    if (sk.conditional === true && !w.resetOn) continue;
    const id = w.ids.get(sk.id);
    if (id === undefined) throw new Error(`fake: no id minted for ${sk.id}`);
    const ledger = w.ledgers.get(id) ?? [];
    const joint = w.joint.has(id);
    const lane = sk.bracket === "LB" ? "LB" : sk.conditional === true ? "RESET" : "WB";
    const d: Derived = { ext: sk.id, id, round: sk.round, isFinal: sk.isFinal === true, bracket: sk.bracket ?? "WB", home: null, away: null, status: "scheduled", outcome: null, joint, win: null, lose: null, deadSeat: false, byeShaped: false };
    const seat = (slot: 1 | 2): Who => {
      if (w.departed.has(`${sk.id}:${slot}`)) return "DEAD";
      const drawn = slot === 1 ? sk.home : sk.away;
      if (drawn !== undefined) return drawn;
      const from = slot === 1 ? sk.homeFrom : sk.awayFrom;
      if (from === undefined) return null;
      const src = by.get(from.fixtureId);
      if (src === undefined) return null;
      return from.side === "winner" ? src.win : src.lose;
    };
    let s1: Who;
    let s2: Who;
    let resetVoid = false;
    if (sk.conditional === true && gfGen !== undefined) {
      // The reset: seated iff owed (lib/reset-row.ts). Owed: GF1 named a winner and a loser still in the stage, and the winner is the entrant the
      // LB final delivered (the LB champion) - the WB champion lost its first match (RB6-G6; resetOwedRB6 = lb_won under "reset if needed").
      const gf = by.get(GF)!;
      // The LB champion: the feed of GF1 that is the losers' bracket's final (a frame of 2 has none: the WB final's loser is it, RB6-E3).
      const feedsOfGf = [gfGen.homeFrom, gfGen.awayFrom].filter((r): r is NonNullable<typeof r> => r !== undefined);
      const lbSource = feedsOfGf.find((r) => r.fixtureId.startsWith("lb-")) ?? feedsOfGf.find((r) => r.side === "loser");
      const lbSrcRow = lbSource === undefined ? undefined : by.get(lbSource.fixtureId);
      const lbChamp: Who = lbSource === undefined || lbSrcRow === undefined ? null : lbSource.side === "winner" ? lbSrcRow.win : lbSrcRow.lose;
      const owed = !gf.joint && named(gf.win) && named(gf.lose) && gf.win === lbChamp;
      if (gf.win === null) { s1 = null; s2 = null; }
      else if (owed && w.opts.owedResetLeft === "void") { s1 = "DEAD"; s2 = "DEAD"; resetVoid = true; }
      else if (owed && w.opts.owedResetLeft === "unseated") { s1 = null; s2 = null; }
      else if (owed) { s1 = gf.win; s2 = gf.lose; }
      else if (w.opts.jointLeavesResetSeated === true && gf.joint && gf.home !== null && gf.away !== null) { s1 = gf.home; s2 = gf.away; }
      else if (w.opts.seatsVoidReset === true && gf.status === "decided" && named(gf.win) && named(gf.lose)) { s1 = gf.win; s2 = gf.lose; }
      else if (w.opts.awardsResetOnBye === true && gf.status === "forfeited" && named(gf.win) && (gf.outcome as { loser?: unknown } | null)?.loser === null) { s1 = gf.win; s2 = "DEAD"; }
      else { s1 = "DEAD"; s2 = "DEAD"; resetVoid = true; }
    } else {
      s1 = seat(1);
      s2 = seat(2);
    }
    d.home = typeof s1 === "string" && s1 !== "DEAD" ? s1 : null;
    d.away = typeof s2 === "string" && s2 !== "DEAD" ? s2 : null;
    if (sk.award !== undefined) {
      // A draw bye (bracketToGen: award over exactly one seat): the entrant is through, the loser line is dead (RB6-B1).
      d.home = sk.award;
      d.status = "forfeited";
      d.outcome = { kind: "award", winner: sk.award, loser: null, reason: "bye" };
      d.win = sk.award;
      d.lose = "DEAD";
    } else if (joint) {
      d.status = "decided";
      d.win = "DEAD";
      d.lose = "DEAD";
    } else if (liveEntries(ledger).length > 0 && (d.home === null || d.away === null)) {
      // A started line a write would UNSEAT (its source's result was voided, a withdrawal departed a seat): the plan reads that as a seat that moved
      // and refuses it before anything is written (#plan), exactly as the product's releaseFedSeats refuses it. Nothing to fold over a half seat.
    } else if (liveEntries(ledger).length > 0) {
      // A line whose events were all voided (`ledger` non-empty, nothing live) is no started line: it reads as it did before them (a void shape, a bye).
      if (d.home === null || d.away === null) throw new Error(`fake: ${sk.id} holds events but is not seated`);
      const outcome = foldLedger(w.sport, stageCfg(w.sport, w.cfg, "double_elim", w.variant, w.rules), d.home, d.away, ledger);
      d.outcome = outcome;
      d.status = fixtureStatusFromFold(outcome, liveEntries(ledger), "double_elim");
      const del = outcome === null ? { win: null, lose: null } : deliver(outcome, d.home, d.away, lane);
      d.win = del.win;
      d.lose = del.lose;
    } else if (resetVoid || (s1 === "DEAD" && s2 === "DEAD")) {
      d.status = "abandoned";
      d.win = "DEAD";
      d.lose = "DEAD";
      d.deadSeat = true;
    } else if ((s1 === "DEAD") !== (s2 === "DEAD") && (d.home !== null || d.away !== null)) {
      // The arrival beside a dead seat is walked over, no event (awardSeededByes after fillSlot). Ruling 116 (X-WD-3): where the dead seat is the
      // WINNER its feeder delivered and she has since withdrawn, the award names HER as its loser, reason `withdrew`, and the line keeps its slot (it
      // is no bye line); every other dead seat - a draw bye, a void's or double walkover's feeder, a departed LOSER's loser-edge seat (X-WD-5) - is
      // the bye it was: no loser, no slot.
      const only = (d.home ?? d.away)!;
      const deadSlot: 1 | 2 = s1 === "DEAD" ? 1 : 2;
      const from = deadSlot === 1 ? sk.homeFrom : sk.awayFrom;
      const leaver = from?.side === "winner" ? (w.departed.get(`${sk.id}:${deadSlot}`) ?? null) : null;
      d.status = "forfeited";
      d.outcome = { kind: "award", winner: only, loser: leaver, reason: leaver === null ? "bye" : "withdrew" };
      d.win = only;
      d.lose = "DEAD";
      d.deadSeat = leaver === null;
    }
    // A line that waits for its award with one side dead and the other still to come: Start dates no such line (byeLineSql).
    d.byeShaped = d.status === "scheduled" && d.outcome === null && ((s1 === "DEAD") !== (s2 === "DEAD")) && d.home === null && d.away === null;
    if (w.opts.sameEntrantTwice === true && sk.bracket === "LB" && d.home !== null && d.away !== null && liveEntries(ledger).length === 0) d.away = d.home;
    by.set(sk.id, d);
    out.push(d);
  }
  return out;
}

/** A line the cascade and the fill rewrite on their own: no live event and no joint ruling. */
const startedOf = (w: World, d: { id: string }): boolean => liveEntries(w.ledgers.get(d.id) ?? []).length > 0 || w.joint.has(d.id);


export class FakeDoubleElimDriver extends FakeLeagueDriver {
  readonly opts: DoubleElimFakeOpts;
  readonly ledgers = new Map<string, LedgerEntry[]>();
  /** The stage's last completion answer (null while open), for the tests. */
  lastCompletion: CompleteOut | null = null;
  #eventNo = 0;
  #status = "setup";
  #skel: GeneratedBracket | null = null;
  #ids = new Map<string, string>();
  #drawn: string[] = [];
  #joint = new Set<string>();
  /** The seats a withdrawal emptied (`<ext_key>:<slot>`), and who left them: the walkover the arriving side wins names her (ruling 116, X-WD-3). */
  #departed = new Map<string, string>();
  #lateEntrant = false;
  /** The division's quick-start rolling times (putScheduleSettings): Start dates every line that is no bye line, one slot per round. Null: none. */
  #roundMinutes: number | null = null;
  /** The places the stage's completion served, kept for the standings door; null while the stage is open. */
  #places: { entrantId: string; rank: number }[] | null = null;
  /** The stored places were rewritten after the stage was decided AGAIN (refreshCompletedBracketPlacementTx moved them); cleared with the places. */
  #rewritten = false;
  constructor(opts: DoubleElimFakeOpts = {}) {
    super("org-de");
    this.opts = opts;
  }

  override acceptsStage(kind: string): boolean { return kind === "double_elim"; }
  override refuseStages(): never { throw new Error("fake: double elimination only"); }
  override expungesEarly(): boolean { return false; }
  override voidLast(): Promise<never> { return Promise.reject(new Error("fake: the double-elimination fake keeps its ledger in `ledgers` - voidLast is not modelled here")); }
  override ledger(): Promise<never> { return Promise.reject(new Error("fake: the double-elimination fake keeps its ledger in `ledgers` - a ledger read is not modelled here")); }

  override createDivision(c: string, i: Parameters<FakeLeagueDriver["createDivision"]>[1]): Promise<DivisionRef> {
    this.entrants = [];
    this.fixtures = [];
    this.ledgers.clear();
    this.#skel = null;
    this.#ids = new Map();
    this.#drawn = [];
    this.#joint = new Set();
    this.#departed = new Map();
    this.#lateEntrant = false;
    this.#status = "setup";
    this.stage = null;
    this.completed = false;
    this.lastCompletion = null;
    this.#places = null;
    this.#roundMinutes = null;
    this.members = new Map();
    return super.createDivision(c, i);
  }
  override addEntrants(_d: string, es: readonly EntrantInput[]): Promise<EntrantRow[]> {
    return Promise.resolve().then(() => {
      this.log("addEntrants");
      if (this.#status === "active") throw new Error("fake: a late add into a started double elimination is the product's late-entry door, which this fake does not simulate (the model never offers it - commands.ts AddEntrant.ready)");
      if (es.length > 0 && this.fixtures.length > 0) this.#lateEntrant = true;
      const had = this.entrants.length;
      const made = es.map((e, i) => ({ id: `e${had + i + 1}`, display_name: e.displayName, seed: e.seed, status: "registered", kind: e.kind }));
      es.forEach((e, i) => { if (e.members !== undefined) this.members.set(`e${had + i + 1}`, this.rosterOf(`e${had + i + 1}`, e.members)); });
      this.entrants = [...this.entrants, ...made];
      return made.map((e) => ({ ...e }));
    });
  }

  get #resetOn(): boolean { return this.stage?.config.bracketReset === true; }
  #world(over: Partial<World> = {}): World {
    if (this.#skel === null || this.stage === null) throw new Error("fake: no bracket drawn");
    return {
      skel: this.#skel.fixtures, ids: this.#ids, ledgers: this.ledgers, joint: this.#joint, departed: this.#departed, resetOn: this.#resetOn,
      sport: this.sport, variant: this.variant, cfg: this.cfg, rules: rulesOfConfig(this.stage.config), opts: this.opts, ...over,
    };
  }
  #rowOf(id: string): FakeFixture {
    const f = this.fixtures.find((x) => x.id === id);
    if (f === undefined) throw new Error(`fake: no fixture ${id}`);
    return f;
  }
  /** Writes the derived bracket onto the rows, adding the reset's row when the setting turned it on and dropping it when it turned it off. */
  #commit(next: readonly Derived[]): void {
    const keep = new Set(next.map((d) => d.id));
    this.fixtures = this.fixtures.filter((f) => keep.has(f.id));
    for (const d of next) {
      let f = this.fixtures.find((x) => x.id === d.id);
      if (f === undefined) {
        f = { id: d.id, stage_id: "s1", pool_id: null, round_no: ROUND_NO(d.bracket, d.round, this.#skel!.rounds), fixture_no: ++this.minted, home_entrant_id: null, away_entrant_id: null, status: "scheduled", outcome: null, events: [], ext_key: d.ext, is_final: d.isFinal, joint_winners_at: null, scheduled_at: null };
        this.fixtures.push(f);
      }
      f.home_entrant_id = d.home;
      f.away_entrant_id = d.away;
      f.status = d.status;
      f.outcome = d.outcome;
      f.joint_winners_at = d.joint ? JOINT_AT : null;
      // A dead line holds no slot (the product releases it); the fault keeps one. Every other line keeps the slot Start gave it.
      f.scheduled_at = d.deadSeat ? (this.opts.deadLineHoldsSlot === true ? SLOT : null) : (f.scheduled_at ?? null);
    }
    if (this.opts.duplicateRow === true && this.fixtures.length > 1) this.fixtures.push({ ...this.fixtures[0], id: `f${++this.minted}`, fixture_no: ++this.minted });
  }
  /** Start's rolling times (publish.ts startDivision): every line with no slot that waits for a match - no bye line (`byeLineSql`), no stored void line
   *  (`storedVoidLineSql`: abandoned, so the status test below is its arm here), nothing already settled - gets the slot of its round. The product
   *  excluded only the bye line until W6 app PR B Task 16 A1 (a void line was dated at Start); this twin never dated one. A no-op unless the
   *  division was set to date its lines. */
  #dateLines(): void {
    if (this.#roundMinutes === null || this.#skel === null) return;
    const bye = new Map(derive(this.#world()).map((d) => [d.id, d.byeShaped]));
    const t0 = Date.parse(SLOT);
    for (const f of this.fixtures) {
      if (f.scheduled_at != null || f.status !== "scheduled" || bye.get(f.id) === true || f.round_no == null) continue;
      f.scheduled_at = new Date(t0 + f.round_no * this.#roundMinutes * 60_000).toISOString();
    }
  }
  /** PUT /divisions/:id/schedule-settings: the one key the matrix sets. */
  putScheduleSettings(_divisionId: string, config: { roundMinutes: number }): Promise<void> {
    return Promise.resolve().then(() => {
      this.log("putScheduleSettings");
      this.#roundMinutes = config.roundMinutes;
    });
  }
  /** The write's one door: the bracket after it, refused BEFORE anything is written when a seat of a started match would change. */
  #plan(next: readonly Derived[], path: string): RefusedCall | null {
    const world = this.#world();
    for (const d of next) {
      const cur = this.fixtures.find((f) => f.id === d.id);
      if (cur === undefined || !startedOf(world, cur)) continue;
      const moved = (a: string | null, b: string | null) => a !== null && a !== b;
      if (!moved(cur.home_entrant_id, d.home) && !moved(cur.away_entrant_id, d.away)) continue;
      return this.#lockRefusal(cur, path);
    }
    return null;
  }
  #lockRefusal(t: FakeFixture, path: string): RefusedCall {
    const wire = { [NEXT.wire.key]: { [NEXT.wire.idField]: t.id } };
    const wrong = this.opts.wrongLockCode;
    const isReset = wrong === "reset-gets-next-match" ? false : wrong === "next-match-gets-reset" ? true : t.ext_key === RESET;
    if (isReset) {
      const code = this.#joint.has(t.id) ? "GRAND_FINAL_WINNER_LOCKED_JOINT" : "GRAND_FINAL_WINNER_LOCKED";
      const row = DOUBLE_ELIM_REFUSALS[code];
      return new RefusedCall("POST", path, row.status, code, row.en, null, wire);
    }
    return new RefusedCall("POST", path, NEXT.status, NEXT.code, NEXT.message(`R${t.round_no ?? 0}·${t.fixture_no ?? 0}`), null, wire);
  }
  #reopen(): void {
    if (!this.completed) return;
    this.completed = false;
    this.lastCompletion = null;
    this.#places = null;
    this.#rewritten = false;
    if (this.stage !== null) this.stage.status = "active";
  }

  #draw(): void {
    const active = this.entrants.filter((e) => e.status !== "withdrawn").map((e) => e.id);
    this.#skel = generateDoubleElim({ entrants: active, bracketReset: true });
    this.#drawn = active;
    this.#ids = new Map(this.#skel.fixtures.map((g) => [g.id, `f${++this.minted}`]));
    this.fixtures = [];
    this.ledgers.clear();
    this.#joint = new Set();
    this.#departed = new Map();
    this.#lateEntrant = false;
    this.#commit(derive(this.#world()));
  }

  override start(): Promise<StartOut> {
    return Promise.resolve().then(() => {
      this.log("start");
      if (this.stage === null) throw new Error("fake: start before postStages");
      // Start reconciles a root double elimination in place (startDivision); the fake does not seat newcomers over byes, it says the draw
      // needs updating - the named refusal a Start that would redraw gets (knockout-refusals.ts).
      if (this.fixtures.length > 0 && this.#lateEntrant) {
        const row = KNOCKOUT_REFUSALS.KO_START_NEEDS_UPDATE_DRAW;
        throw new RefusedCall("POST", "/api/v1/divisions/d1/start", row.status, "KO_START_NEEDS_UPDATE_DRAW", row.en);
      }
      const empty = this.fixtures.length === 0;
      if (empty) this.#draw();
      this.stage.status = "active";
      this.#status = "active";
      this.#dateLines();
      return { division_id: "d1", status: "active", started: true, generated: empty ? this.fixtures.length : 0 };
    });
  }
  override generate(): Promise<GenerateOut> {
    return Promise.resolve().then(() => {
      this.log("generate");
      if (this.stage === null) throw new Error("fake: generate before postStages");
      if (this.#status === "active" && this.#lateEntrant && this.fixtures.length > 0) {
        const row = KNOCKOUT_REFUSALS.KO_GENERATE_AFTER_START;
        throw new RefusedCall("POST", "/api/v1/stages/s1/generate", row.status, "KO_GENERATE_AFTER_START", row.en);
      }
      if (this.stage.status === "pending") this.stage.status = "active";
      let created = 0;
      if (this.fixtures.length === 0 || this.#lateEntrant) {
        this.#draw();
        created = this.fixtures.length;
      }
      return { created, existing: this.fixtures.length - created, fixtures: this.rows() };
    });
  }
  override rebuild(_stageId: string): Promise<void> {
    return Promise.resolve().then(() => {
      this.log("rebuild");
      const started = this.fixtures.some((f) => liveEntries(this.ledgers.get(f.id) ?? []).length > 0 || this.#joint.has(f.id)) || this.#departed.size > 0;
      if (started) {
        throw new RefusedCall("POST", "/api/v1/stages/s1/rebuild", 409, "STAGE_HAS_RESULTS", "the stage already has results, so its fixtures cannot be rebuilt");
      }
      this.#draw();
    });
  }

  // --- scoring ------------------------------------------------------------------------------------------------------------------------
  override postStream(id: string, events: readonly StreamEvent[], _prefix = ""): Promise<PostedEvent[]> {
    return Promise.resolve().then(() => this.#post(id, events, false));
  }
  #post(id: string, events: readonly StreamEvent[], cascade: boolean): PostedEvent[] {
    if (!cascade) {
      this.calls.push("postStream");
      this.trace.push(`postStream ${id}`);
    }
    const f = this.#rowOf(id);
    if (f.home_entrant_id === null || f.away_entrant_id === null) throw new Error(`fake: fixture ${id} is not seated`);
    const path = `/api/v1/fixtures/${id}/events`;
    const ledger = this.ledgers.get(id) ?? [];
    this.ledgers.set(id, ledger);
    const out: PostedEvent[] = [];
    for (const ev of events) {
      if (this.#joint.has(id)) {
        const row = KNOCKOUT_REFUSALS.FINAL_JOINT_WINNERS_DECLARED;
        throw new RefusedCall("POST", path, row.status, "FINAL_JOINT_WINNERS_DECLARED", row.en);
      }
      if (LOCKED.has(f.status)) throw new RefusedCall("POST", path, 422, "ALREADY_DECIDED", `fixture ${id} is ${f.status}`);
      if (!cascade && ev.type === "core.forfeit" && (ev.payload as { reason?: unknown } | null)?.reason === "withdrew") {
        throw new RefusedCall("POST", path, 422, "INVALID_EVENT", "a withdrawal is recorded by withdrawing the entrant, not by a forfeit");
      }
      const eid = `ev${++this.#eventNo}`;
      const target = ev.type === "core.void" ? (ev.payload as { event_id?: unknown } | null)?.event_id : undefined;
      const entry: LedgerEntry = { id: eid, seq: ledger.length + 1, type: ev.type, payload: ev.payload, ...(typeof target === "string" ? { voids: target } : {}) };
      let next: Derived[];
      try {
        next = derive(this.#world({ ledgers: new Map([...this.ledgers, [id, [...ledger, entry]]]) }));
      } catch (e) {
        if (!EngineError.is(e)) throw e;
        throw new RefusedCall("POST", path, engineHttpStatus(e.code), e.code, e.message);
      }
      if (!cascade) {
        const refused = this.#plan(next, path);
        if (refused !== null) throw refused;
      }
      ledger.push(entry);
      f.events = [...f.events, ev];
      this.#commit(next);
      // The product's scoring door (scoring.ts): a write in a COMPLETED bracket never reopens the stage - it reads `complete` through the take-back - and
      // rewrites the stored places only once the bracket is decided again and the ranks moved (refreshCompletedBracketPlacementTx).
      this.#refreshPlaces();
      out.push({ seq: ledger.length, status: this.#rowOf(id).status, outcome: this.#rowOf(id).outcome, event_id: eid });
    }
    return out;
  }
  override fixtureState(id: string): Promise<FixtureStateOut> {
    return Promise.resolve().then(() => {
      this.log("fixtureState");
      const f = this.#rowOf(id);
      return { status: f.status, last_seq: f.events.length, outcome: f.outcome };
    });
  }

  // --- withdrawal (withdrawal.ts withdrawBracketEntrant) ------------------------------------------------------------------------------
  override withdraw(entrantId: string): Promise<WithdrawOut> {
    return Promise.resolve().then(() => {
      this.log("withdraw");
      const entrant = this.entrants.find((e) => e.id === entrantId);
      if (entrant === undefined) throw new RefusedCall("POST", `/api/v1/entrants/${entrantId}/withdraw`, 404, "NOT_FOUND", "entrant not found");
      let walkovers = 0;
      let held = 0;
      let inStage = 0;
      let acted = 0;
      const seen = new Set<string>();
      for (;;) {
        const world = this.#world();
        const rows = derive(world);
        const mine = rows.filter((d) => d.home === entrantId || d.away === entrantId);
        for (const d of mine) if (!seen.has(d.id)) { seen.add(d.id); inStage++; }
        const pending = mine.find((d) => bracketWithdrawalActs(d.status, liveEntries(this.ledgers.get(d.id) ?? []).some((e) => e.type === "core.abandon")) && !world.joint.has(d.id));
        if (pending === undefined) break;
        acted++;
        const home = pending.home === entrantId;
        const opponent = home ? pending.away : pending.home;
        walkovers++;
        if (opponent !== null) {
          if (pending.status === "needs_decision") held++;
          for (const a of liveEntries(this.ledgers.get(pending.id) ?? []).filter((e) => e.type === "core.abandon")) this.#post(pending.id, [{ type: "core.void", payload: { event_id: a.id } }], true);
          this.#post(pending.id, [{ type: "core.forfeit", payload: { by: entrantId, reason: "withdrew" } }], true);
        } else {
          // The opponent is not known yet: the entrant's seat is emptied and dead; whoever arrives is walked over (X-WD-3).
          this.#departed.set(`${pending.ext}:${home ? 1 : 2}`, entrantId);
          this.#commit(derive(this.#world()));
        }
      }
      entrant.status = "withdrawn";
      return { entrant_id: entrantId, status: "withdrawn", policy: bracketWithdrawalPolicy("none", inStage, acted), walkovers, voided: 0, skipped_cancelled: 0, walked_over_held: held };
    });
  }
  reinstate(entrantId: string): Promise<ReinstateOut> {
    return Promise.resolve().then(() => {
      this.log("reinstate");
      const entrant = this.entrants.find((e) => e.id === entrantId);
      if (entrant === undefined) throw new RefusedCall("PATCH", `/api/v1/entrants/${entrantId}`, 404, "NOT_FOUND", "entrant not found");
      if (entrant.status !== "withdrawn") throw new RefusedCall("PATCH", `/api/v1/entrants/${entrantId}`, 409, "ENTRANT_NOT_WITHDRAWN", "only a withdrawn entrant can be reinstated");
      entrant.status = "registered";
      return { entrant_id: entrantId, status: entrant.status, late_entry: null };
    });
  }

  // --- the reset setting (usecases/stages/reset-setting.ts patchDoubleElimStage) -------------------------------------------------------
  setBracketReset(stageId: string, bracketReset: boolean): Promise<{ changed: boolean; reset_fixture_id: string | null; released_slot: { fixture_id: string } | null }> {
    return Promise.resolve().then(() => {
      this.log("setBracketReset", stageId);
      const path = `/api/v1/stages/${stageId}`;
      if (this.stage === null) throw new Error("fake: setBracketReset before postStages");
      if (this.stage.kind !== "double_elim") throw new RefusedCall("PATCH", path, DOUBLE_ELIM_REFUSALS.STAGE_NOT_DOUBLE_ELIM.status, "STAGE_NOT_DOUBLE_ELIM", DOUBLE_ELIM_REFUSALS.STAGE_NOT_DOUBLE_ELIM.en);
      const gf = this.fixtures.find((f) => f.ext_key === GF);
      if (gf !== undefined && SETTLED.has(gf.status) && this.opts.noResetLock !== true) throw new RefusedCall("PATCH", path, DOUBLE_ELIM_REFUSALS.RESET_SETTING_LOCKED.status, "RESET_SETTING_LOCKED", DOUBLE_ELIM_REFUSALS.RESET_SETTING_LOCKED.en);
      if (this.#resetOn === bracketReset) return { changed: false, reset_fixture_id: null, released_slot: null };
      const stage: StageRef = { ...this.stage, config: { ...this.stage.config, bracketReset } };
      this.stage = stage;
      let inserted: string | null = null;
      if (this.#skel !== null) {
        if (bracketReset) this.#ids.set(RESET, `f${++this.minted}`);
        else this.#ids.delete(RESET);
        this.#commit(derive(this.#world()));
        inserted = bracketReset ? (this.#ids.get(RESET) ?? null) : null;
      }
      return { changed: true, reset_fixture_id: inserted, released_slot: null };
    });
  }

  // --- joint winners (usecases/joint-winners.ts) --------------------------------------------------------------------------------------
  declareJointWinners(fixtureId: string): Promise<JointWinnersOut> {
    return Promise.resolve().then(() => {
      this.log("declareJointWinners", fixtureId);
      const f = this.fixtures.find((x) => x.id === fixtureId);
      if (f === undefined) throw new RefusedCall("POST", `/api/v1/fixtures/${fixtureId}/joint-winners`, 404, "NOT_FOUND", "fixture not found");
      const refuse = (code: "JOINT_WINNERS_FINAL_DECIDED" | "JOINT_WINNERS_NOT_A_FINAL" | "JOINT_WINNERS_FINALISTS_OUT"): never => {
        const row = KNOCKOUT_REFUSALS[code];
        throw new RefusedCall("POST", `/api/v1/fixtures/${fixtureId}/joint-winners`, row.status, code, row.en);
      };
      if (this.#joint.has(f.id)) refuse("JOINT_WINNERS_FINAL_DECIDED");
      if (f.is_final !== true || f.home_entrant_id === null || f.away_entrant_id === null) refuse("JOINT_WINNERS_NOT_A_FINAL");
      if (DECIDED.has(f.status)) refuse("JOINT_WINNERS_FINAL_DECIDED");
      if (!jointWinnersOffered({ is_final: true, third_place: false, status: f.status, home_entrant_id: f.home_entrant_id, away_entrant_id: f.away_entrant_id, joint_winners_at: null })) refuse("JOINT_WINNERS_NOT_A_FINAL");
      const gone = (id: string | null) => this.entrants.find((e) => e.id === id)?.status === "withdrawn";
      if (gone(f.home_entrant_id) && gone(f.away_entrant_id)) refuse("JOINT_WINNERS_FINALISTS_OUT");
      this.#joint.add(f.id);
      this.#commit(derive(this.#world()));
      // completeStage over a stage that already reads complete answers `already_complete` and writes nothing (completion.ts), so the ruling itself rewrites the stored
      // places once the bracket is decided again, like a score does (joint-winners.ts calls refreshCompletedBracketPlacementTx in its own transaction; MB-012). A stage that
      // is not complete yet takes its places from the completion below instead.
      if (this.opts.jointKeepsPlaces !== true) this.#refreshPlaces();
      return { fixture_id: f.id, stage_completed: this.completed ? false : this.#tryComplete().completed };
    });
  }
  undoJointWinners(fixtureId: string): Promise<JointWinnersUndoOut> {
    return Promise.resolve().then(() => {
      this.log("undoJointWinners", fixtureId);
      const f = this.fixtures.find((x) => x.id === fixtureId);
      if (f === undefined) throw new RefusedCall("DELETE", `/api/v1/fixtures/${fixtureId}/joint-winners`, 404, "NOT_FOUND", "fixture not found");
      const path = `/api/v1/fixtures/${fixtureId}/joint-winners`;
      if (!this.#joint.has(f.id)) throw new RefusedCall("DELETE", path, KNOCKOUT_REFUSALS.JOINT_WINNERS_NOT_DECLARED.status, "JOINT_WINNERS_NOT_DECLARED", KNOCKOUT_REFUSALS.JOINT_WINNERS_NOT_DECLARED.en);
      const gone = (id: string | null) => this.entrants.find((e) => e.id === id)?.status === "withdrawn";
      if (gone(f.home_entrant_id) || gone(f.away_entrant_id)) throw new RefusedCall("DELETE", path, KNOCKOUT_REFUSALS.JOINT_WINNERS_UNDO_FINALIST_OUT.status, "JOINT_WINNERS_UNDO_FINALIST_OUT", KNOCKOUT_REFUSALS.JOINT_WINNERS_UNDO_FINALIST_OUT.en);
      this.#joint.delete(f.id);
      this.#commit(derive(this.#world()));
      if (this.opts.undoJointKeepsComplete !== true) this.#reopen();
      return { fixture_id: f.id, status: this.#rowOf(f.id).status };
    });
  }

  // --- completion (the engine's completeBracketStage) ---------------------------------------------------------------------------------
  /** The engine's BracketFixture view of the stored rows, as the product's bracketRows builds it. */
  #bracketView(rows: readonly Derived[]): BracketFixture[] {
    return rows.map((d): BracketFixture => {
      const sk = this.#skel!.fixtures.find((g) => g.id === d.ext)!;
      const o = d.outcome as { kind?: string; winner?: string; loser?: string | null; reason?: string } | null;
      const walked = o?.kind === "award" && o.loser !== null && o.loser !== undefined && loserDropsRB6("double_elim", d.bracket === "LB" ? "LB" : "WB", reasonOf(o.reason)) === "out";
      const winner = d.joint || o === null ? undefined : o.kind === "win" || o.kind === "award" ? o.winner : undefined;
      const loser = winner === undefined ? undefined : o?.kind === "award" ? (o.loser ?? undefined) : d.home === winner ? (d.away ?? undefined) : (d.home ?? undefined);
      return {
        id: d.ext, bracket: d.bracket as "WB" | "LB" | "GF", round: sk.round, ...(d.isFinal ? { isFinal: true } : {}), status: engineFixtureStatus(d.status),
        ...(d.home === null ? {} : { home: d.home }), ...(d.away === null ? {} : { away: d.away }),
        ...(winner === undefined ? {} : { winner }), ...(loser === undefined ? {} : { loser }),
        ...(o?.kind === "double_walkover" ? { walkedOver: "both" as const } : walked ? { walkedOver: "loser" as const } : {}),
        ...(d.joint ? { jointWinners: true } : {}),
        ...(sk.conditional === true ? { conditional: true } : {}),
        ...(sk.homeFrom === undefined ? {} : { homeFrom: { fixtureId: sk.homeFrom.fixtureId, side: sk.homeFrom.side } }),
        ...(sk.awayFrom === undefined ? {} : { awayFrom: { fixtureId: sk.awayFrom.fixtureId, side: sk.awayFrom.side } }),
      };
    });
  }
  /** completeBracketStage over the rows as they stand: the engine's result, or null while the bracket is not decided (STAGE_NOT_READY: a line is open). */
  #decided(rows: readonly Derived[]): { places: { entrantId: string; rank: number }[]; title: ReturnType<typeof completeBracketStage>["title"] } | null {
    if (this.#skel === null) return null;
    let done: ReturnType<typeof completeBracketStage>;
    try {
      done = completeBracketStage({ id: "s1", kind: "double_elim", entrants: this.#drawn }, this.#bracketView(rows));
    } catch (e) {
      if (EngineError.is(e) && e.code === "STAGE_NOT_READY") return null;
      throw e;
    }
    return { places: done.finalRanks.map((p) => ({ entrantId: p.entrantId, rank: p.rank })), title: done.title };
  }
  #tryComplete(): CompleteOut {
    if (this.#skel === null || this.stage === null) return { completed: false, events: [] };
    const rows = derive(this.#world());
    const done = this.#decided(rows);
    // The stale-complete fault: the engine's refusal is not honoured, so the stage completes over an open line with the drawn order as its places.
    if (done === null && this.opts.completesUndecided !== true) return { completed: false, events: [] };
    const places = done === null ? this.#drawn.map((entrantId, i) => ({ entrantId, rank: i + 1 })) : done.places;
    if (this.opts.duplicatePlace === true && places.length > 1) places[places.length - 1] = { ...places[0] };
    const ids = places.map((p) => p.entrantId);
    const gf = rows.find((d) => d.ext === GF)!;
    const title = this.opts.noTitle === true || done === null ? undefined
      : done.title.kind === "vacant" ? ({ kind: "vacant" as const, finalists: [gf.home, gf.away].filter((x): x is string => x !== null) })
      : done.title;
    this.completed = true;
    this.stage.status = "complete";
    this.#places = places.map((p) => ({ ...p }));
    this.#rewritten = false;
    this.lastCompletion = { completed: true, events: [{ type: "stage_completed", finalRanks: ids, places, ...(title === undefined ? {} : { title }) }] };
    return this.lastCompletion;
  }
  /** refreshCompletedBracketPlacementTx (bracket-stage.ts, W4 T14 / W6 X-FR-6): after a write in a COMPLETED stage, the stored places are rewritten ONLY when the
   *  bracket is decided again and the ranks moved. While a line is open (the take-back, or the reset a corrected GF1 now owes) the old ranks stand and nothing
   *  is seeded from them; `stage_completed` stays what it was. */
  #refreshPlaces(): void {
    if (!this.completed || this.#skel === null || this.#places === null) return;
    const done = this.#decided(derive(this.#world()));
    if (done === null) {
      if (this.opts.midCorrectionDriftsPlaces === true && this.#places.length > 1) {
        const [a, b, ...rest] = this.#places;
        this.#places = [{ entrantId: a.entrantId, rank: b.rank }, { entrantId: b.entrantId, rank: a.rank }, ...rest];
      }
      return;
    }
    if (this.opts.neverRefreshesPlaces === true) return;
    const ranksOf = (l: readonly { entrantId: string; rank: number }[]): string => JSON.stringify(l.map((p) => [p.entrantId, p.rank]));
    if (ranksOf(this.#places) !== ranksOf(done.places)) { this.#places = done.places.map((p) => ({ ...p })); this.#rewritten = true; }
  }
  override completeStage(): Promise<CompleteOut> {
    return Promise.resolve().then(() => {
      this.log("completeStage");
      if (this.completed) return { completed: false, already_complete: true, events: [] };
      return this.#tryComplete();
    });
  }

  /** The standings door. A completed stage serves the places it completed with (the product's `finalRanks`, which a joint ruling's completion writes too
   *  and answers to no Complete); an open stage serves the table the base fake folds. */
  override standings(stageId: string, poolId: string | null): ReturnType<FakeLeagueDriver["standings"]> {
    if (this.#places === null) return super.standings(stageId, poolId);
    // The serves-nothing fault: a complete stage with a line open serves no ranks (the stored ones are gone), where the design keeps them served.
    const open = this.completed && this.opts.midCorrectionServesNothing === true && derive(this.#world()).some((d) => ["scheduled", "in_play", "needs_decision"].includes(d.status));
    const rows = open || (this.opts.redecidedServesNothing === true && this.#rewritten) ? [] : this.#places.map((p) => ({ entrantId: p.entrantId, rank: p.rank }));
    return Promise.resolve().then(() => { this.log("standings"); return { stage_id: stageId, pool_id: poolId, rows }; });
  }

  /** The ext_keys the stage holds, in the engine's order (for the tests' own reads). */
  drawnExtKeys(): string[] { return this.#skel === null ? [] : this.#skel.fixtures.filter((g) => g.conditional !== true || this.#resetOn).map((g) => g.id); }
}
