// Per-sport overlay groups 1-2 G2 — the ledger builders every group 1/2 overlay test folds (plan "Conventions": ONE shared
// non-test module, one builder per registry sport; importing a `.test.ts` would register its suites in the importer).
//
// Every payload is parsed by THE MODULE'S OWN `eventSchemas[type]` and then folded under the write path's strict gate before
// it is appended (core.* types have no schema here), so a ledger the engine would refuse fails here by name and a fixture
// never drifts from what the pad can write. Expected
// values in the tests come from the module's own `summary()`, `naturalBreaks`, `playPhases`, `variants` and `ruleKeys`
// read off the SAME rig — never a table typed into a test.
//
// Entrants are the testkit's pair `H` / `A` (`defaultLineupPair`), each with its lineup persons `H-p1..`, `A-p1..`.
import { foldMatchWithStoppage, summaryOf, type LineupPair, type ScoreSummary } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, SIM_CONFIGS } from "@seazn/engine/testkit";
import { foldFrom, type FoldedFixture, type FoldEnvelope, type FoldInputs } from "@/server/engine-db/fold";

export const HOME = "H";
export const AWAY = "A";
/** Every ledger's clock starts here; event `seq` runs one second apart, so an event's `recordedAt` is its own. */
export const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
export const recordedAtOf = (seq: number): string => new Date(T0 + seq * 1000).toISOString();

export const moduleOf = (key: string): AnySportModule => {
  const m = builtinModules.find((mod) => mod.key === key);
  if (!m) throw new Error(`no builtin module for "${key}"`);
  return m;
};

export interface LedgerRig {
  key: string;
  module: AnySportModule;
  cfg: unknown;
  lineups: LineupPair;
  home: string;
  away: string;
  events: FoldEnvelope[];
  /** Appends one event at the next seq. A module event is parsed by its schema first. `voids` names the id of the event a
   *  `core.void` strikes; `replaces` the id an atomic Correct's replacement replaces (R55). */
  add(type: string, payload: unknown, opts?: { voids?: string; replaces?: string }): FoldEnvelope;
  /** `core.void` of `target` (the pad's Undo). */
  voidOf(target: FoldEnvelope): FoldEnvelope;
  /** What `loadFoldInputs` hands the fold, over the events so far. */
  inputs(): FoldInputs;
  fold(): FoldedFixture;
  summary(): ScoreSummary;
}

/** A new, empty ledger for `key`. `variant` is read from the module's own `variants`; otherwise the engine's declared
 *  simulation config (`SIM_CONFIGS`), the one valid raw config every module is exercised under across this repo. */
export function newLedger(key: string, opts: { variant?: string; cfg?: unknown } = {}): LedgerRig {
  const sportModule = moduleOf(key);
  const raw = opts.cfg ?? (opts.variant === undefined ? (SIM_CONFIGS[key] ?? {}) : (sportModule.variants as Record<string, unknown>)[opts.variant]);
  if (raw === undefined) throw new Error(`premise: ${key} has no variant "${opts.variant}"`);
  const cfg = sportModule.configSchema.parse(raw);
  const lineups = defaultLineupPair(sportModule.positions);
  const events: FoldEnvelope[] = [];
  const add: LedgerRig["add"] = (type, payload, o = {}) => {
    const schema = (sportModule.eventSchemas as Record<string, { parse(v: unknown): unknown }> | undefined)?.[type];
    if (schema !== undefined) schema.parse(payload);
    const seq = events.length + 1;
    const envelope: FoldEnvelope = {
      ...makeEnvelope(seq, { type, payload } as never, o.voids),
      recordedAt: recordedAtOf(seq),
      ...(o.replaces === undefined ? {} : { replaces: o.replaces }),
    };
    events.push(envelope);
    // The WRITE path's own gate (`append-event.ts`: `strictFromSeq` the candidate): a ledger the console would refuse — a
    // goal kind the sport lacks, assists where `cfg.assists` is off — fails here by name, so a test never rests on a
    // fixture no scorer could have written. A `core.void` is judged the way the write path does (from the void on).
    foldMatchWithStoppage(sportModule as never, cfg as never, lineups, events, { strictFromSeq: seq } as never);
    return envelope;
  };
  const rig: LedgerRig = {
    key,
    module: sportModule,
    cfg,
    lineups,
    home: lineups.home.entrantId,
    away: lineups.away.entrantId,
    events,
    add,
    voidOf: (target) => add("core.void", { event_id: target.id }, { voids: target.id }),
    inputs: () => ({ sportKey: key, module: sportModule, cfg, lineups, envelopes: [...events], stageKind: null }),
    fold: () => foldFrom("fx-ledger", rig.inputs()),
    // Engine 12.0.0: the summary over the WHOLE fold (its kernel facts, an active Time included), never a hand-built facts object.
    summary: () => summaryOf(sportModule, foldMatchWithStoppage(sportModule as never, cfg as never, lineups, events)),
  };
  return rig;
}

export interface PersonLedger {
  rig: LedgerRig;
  /** Every person id the ENGINE'S OWN summary detail holds for this ledger (a test proves each is present before the strip, so
   *  its absence after is not vacuous). A set-based kernel's rally `scorer` / `server` never reach its summary — only the
   *  sanctioned person does — so those ids are in the payloads but not here; counted by the callers, never empty. */
  personIds: string[];
}

const H = (n: number) => `${HOME}-p${n}`;
const A = (n: number) => `${AWAY}-p${n}`;

/**
 * One builder per REGISTRY sport: a short real ledger in which every person-attributed event the module records names a
 * person. `personIds` is what was seeded, so a test can prove an id is PRESENT in the unstripped summary (the absence
 * after R38's strip is then not vacuous) and absent from the wire.
 */
export const PERSON_LEDGERS: Readonly<Record<string, () => PersonLedger>> = {
  football() {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: HOME, scorer: H(4), assist: H(5), at: { period: "H1", elapsed: 300 } });
    rig.add("football.card", { by: AWAY, person: A(2), color: "yellow", at: { period: "H1", elapsed: 400 } });
    rig.add("football.penalty", { by: AWAY, taker: A(9), goalkeeper: H(1), outcome: "saved", at: { period: "H1", elapsed: 500 } });
    rig.add("football.shot", { by: HOME, taker: H(9), goalkeeper: A(1), outcome: "saved", at: { period: "H1", elapsed: 600 } });
    return { rig, personIds: [H(4), H(5), A(2), A(9), H(1), H(9), A(1)] };
  },
  cricket() {
    const rig = newLedger("cricket", { variant: "t20" });
    rig.add("cricket.toss", { wonBy: HOME, elected: "bat" });
    rig.add("core.start", {});
    rig.add("cricket.ball", { over: 0, ballInOver: 1, striker: H(1), nonStriker: H(2), bowler: A(1), runs: { bat: 1 } });
    rig.add("cricket.ball", {
      over: 0,
      ballInOver: 2,
      striker: H(2),
      nonStriker: H(1),
      bowler: A(1),
      runs: { bat: 0 },
      wicket: { kind: "caught", out: H(2), fielder: A(3), bowlerCredited: true },
    });
    return { rig, personIds: [H(1), H(2), A(1), A(3)] };
  },
  boardgame() {
    const rig = newLedger("boardgame", { variant: "classical" });
    rig.add("core.start", {});
    rig.add("boardgame.pairing", { white: HOME, homePerson: H(1), awayPerson: A(1), board: 1 });
    rig.add("boardgame.result", { winner: HOME, method: "checkmate", moves: 31, winnerPerson: H(1) });
    return { rig, personIds: [H(1), A(1)] };
  },
  carrom() {
    const rig = newLedger("carrom", { variant: "icf" });
    rig.add("carrom.toss", { firstBreak: HOME });
    rig.add("core.start", {});
    rig.add("carrom.board.summary", { winner: HOME, opponentCoinsLeft: 3, breaker: H(1), queenBy: H(2), queenTo: HOME });
    rig.add("carrom.game.adjust", { entrantId: AWAY, delta: 1, reason: "foul", person: A(1) });
    return { rig, personIds: [H(1), H(2), A(1)] };
  },
  generic() {
    const rig = newLedger("generic");
    rig.add("core.start", {});
    rig.add("generic.score", { by: HOME, points: 2, person: H(1) });
    return { rig, personIds: [H(1)] };
  },
  volleyball() {
    const rig = newLedger("volleyball", { variant: "indoor" });
    rig.add("core.start", {});
    rig.add("volleyball.rally", { wonBy: HOME, scorer: H(1), server: H(1), serving: HOME });
    rig.add("volleyball.sanction", { by: AWAY, level: "warning", person: A(1) });
    return { rig, personIds: [A(1)] };
  },
  badminton() {
    const rig = newLedger("badminton", { variant: "bwf" });
    rig.add("core.start", {});
    rig.add("badminton.rally", { wonBy: HOME, scorer: H(1), server: H(1), serving: HOME });
    rig.add("badminton.sanction", { by: AWAY, level: "warning", person: A(1) });
    return { rig, personIds: [A(1)] };
  },
  tabletennis() {
    const rig = newLedger("tabletennis", { variant: "bo5" });
    rig.add("core.start", {});
    rig.add("tabletennis.rally", { wonBy: HOME, scorer: H(1), server: H(1), serving: HOME });
    rig.add("tabletennis.sanction", { by: AWAY, level: "warning", person: A(1) });
    return { rig, personIds: [A(1)] };
  },
  tennis() {
    const rig = newLedger("tennis", { variant: "tour" });
    rig.add("core.start", {});
    rig.add("tennis.point", { by: HOME, scorer: H(1), server: H(1) });
    rig.add("tennis.sanction", { by: AWAY, level: "warning", person: A(1), reason: "code" });
    rig.add("tennis.interruption", { kind: "medical", by: HOME, person: H(1), duration: 60 });
    return { rig, personIds: [H(1), A(1)] };
  },
  hockey() {
    const rig = newLedger("hockey", { variant: "fih-shootout" });
    rig.add("core.start", {});
    rig.add("hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    // Field hockey records no assists (`cfg.assists` is off): the assists live in the ice hockey ledger below.
    rig.add("hockey.goal", { by: HOME, person: H(4), kind: "fg", at: { period: "Q1", elapsed: 300 } });
    rig.add("hockey.suspension.start", { by: AWAY, person: A(3), class: "yellow", servedBy: A(4), reason: "dissent", minutes: 10, at: { period: "Q1", elapsed: 400 } });
    // A second card to the same player, so the engine's escalation hint (a sorted list of person ids) is non-empty.
    rig.add("hockey.suspension.start", { by: AWAY, person: A(3), class: "green", at: { period: "Q1", elapsed: 500 } });
    rig.add("hockey.shot", { by: HOME, person: H(4), goalkeeper: A(1), outcome: "saved", at: { period: "Q1", elapsed: 600 } });
    // A penalty corner takes a person too: the engine's detail must carry nothing of it that the strip misses.
    rig.add("hockey.set_piece", { by: HOME, person: H(7), kind: "pc", outcome: "scored", at: { period: "Q1", elapsed: 610 } });
    return { rig, personIds: [H(4), A(3), A(4), A(1)] };
  },
  icehockey() {
    const rig = newLedger("icehockey", { variant: "iihf" });
    rig.add("core.start", {});
    rig.add("icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });
    rig.add("icehockey.goal", { by: HOME, person: H(4), assists: [H(5)], at: { period: "P1", elapsed: 300 } });
    // A bench minor: the player who SITS (`servedBy`) is not the one penalised.
    rig.add("icehockey.suspension.start", { by: AWAY, person: A(3), class: "minor", servedBy: A(4), reason: "tripping", at: { period: "P1", elapsed: 400 } });
    rig.add("icehockey.shot", { by: HOME, person: H(4), goalkeeper: A(1), outcome: "saved", at: { period: "P1", elapsed: 600 } });
    rig.add("icehockey.set_piece", { by: HOME, person: H(7), kind: "ps", outcome: "saved", at: { period: "P1", elapsed: 700 } });
    return { rig, personIds: [H(4), H(5), A(3), A(4), A(1)] };
  },
};
