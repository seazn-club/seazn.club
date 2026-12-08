// W7a app PR B Task 2 fix round 1 (review I-1): the app's two Time readers that have no fold at hand, differential against the engine's
// own fold (`foldMatchWithStoppage(...).timeCall`) on every sport that declares an americano points unit.
//  - `timeCallOf` (replay loops): the Time read from the module's state BEFORE the event equals the fold's.
//  - `storedTimeCall` (stored state + outcome): equals the fold's, `eventId` aside ("stored"); null when no Time decided the outcome.
// Expected values are the engine's: every ledger is folded by `foldMatchWithStoppage`, never restated here.
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, outcomeOf, TIME_CALLED_METHOD, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, onePlayEvent } from "@seazn/engine/testkit";
import { foldedFactsOf, storedTimeCall, timeCallOf } from "@/lib/folded-facts";

/** The first declared variant per sport whose timed cfg admits a Time (generic's `win_loss` refuses it: `time_called_unsupported`). */
const TIMED_VARIANT: Readonly<Record<string, string>> = {
  badminton: "bwf",
  carrom: "icf",
  generic: "score",
  tabletennis: "bo5",
  tennis: "tour",
};
const PLAYS = 7;

const americanoModules = (): AnySportModule[] => builtinModules.filter((m) => m.americano !== undefined);

interface TimeLedger {
  module: AnySportModule;
  cfg: unknown;
  lineups: LineupPair;
  prefix: EventEnvelope[];
  time: EventEnvelope;
}

/** Start, then PLAYS play events the module's own generator draws (`onePlayEvent`), then a Time. */
function timeLedger(module: AnySportModule): TimeLedger {
  const raw = (module.variants as Record<string, unknown>)[TIMED_VARIANT[module.key]!];
  const cfg = { ...(module.configSchema.parse(raw) as object), timed: true };
  const lineups = defaultLineupPair(module.positions);
  let prefix: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];
  for (let i = 0; i < PLAYS; i++) {
    const next = onePlayEvent(module, cfg, lineups, prefix);
    if (next === null) break;
    prefix = [...prefix, next];
  }
  return { module, cfg, lineups, prefix, time: makeEnvelope(prefix.length + 1, { type: "core.time_called", payload: {} }) };
}

const foldOf = (l: TimeLedger, events: readonly EventEnvelope[]) =>
  foldMatchWithStoppage(l.module, l.cfg, l.lineups, events, { strictFromSeq: events.length });

describe("X-AM-11 timeCallOf: the replay's Time equals the fold's", () => {
  it("X-AM-11 on every americano sport, the Time read from the state before it is the fold's timeCall", () => {
    const modules = americanoModules();
    expect(modules.map((m) => m.key).sort()).toEqual(Object.keys(TIMED_VARIANT).sort()); // anti-vacuity: the five sports
    let compared = 0;
    for (const m of modules) {
      const l = timeLedger(m);
      expect(l.prefix.length, m.key).toBe(PLAYS + 1);
      const folded = foldOf(l, [...l.prefix, l.time]).timeCall;
      expect(folded, m.key).not.toBeNull();
      expect(folded!.home + folded!.away, `${m.key}: points were played`).toBeGreaterThan(0);
      const stateBefore = foldOf(l, l.prefix).state;
      expect(timeCallOf(m, l.time, stateBefore, l.lineups), m.key).toEqual(folded);
      compared++;
    }
    expect(compared).toBe(5);
  });

  it("X-AM-11 a module with no points unit cannot hold a Time: timeCallOf refuses it", () => {
    const football = builtinModules.find((m) => m.key === "football")!;
    expect(football.americano).toBeUndefined();
    const lineups = defaultLineupPair(football.positions);
    expect(() => timeCallOf(football, { id: "e-9" }, football.init(football.configSchema.parse(football.variants[Object.keys(football.variants)[0]!]) as never, lineups), lineups)).toThrow(/no americano points unit/);
  });
});

describe("X-AM-11 storedTimeCall: the stored fixture's Time equals the fold's", () => {
  it("X-AM-11 on every americano sport, the stored state and outcome give the fold's timeCall (eventId \"stored\")", () => {
    const kinds: string[] = [];
    for (const m of americanoModules()) {
      const l = timeLedger(m);
      const fold = foldOf(l, [...l.prefix, l.time]);
      const outcome = outcomeOf(m, foldedFactsOf(fold));
      expect(outcome, m.key).not.toBeNull();
      kinds.push(outcome!.kind);
      if (outcome!.kind === "win") expect(outcome!.method, m.key).toBe(TIME_CALLED_METHOD);
      const entrants = { home: l.lineups.home.entrantId, away: l.lineups.away.entrantId };
      expect(storedTimeCall(m, fold.state, outcome, entrants), m.key).toEqual({ ...fold.timeCall!, eventId: "stored" });
    }
    // anti-vacuity: both branches of the predicate (a time-called win and a time-called draw) are compared
    expect(kinds).toContain("win");
    expect(kinds).toContain("draw");
    expect(kinds).toHaveLength(5);
  });

  it("X-AM-11 a module-decided draw, a module-decided win and an undecided match carry no Time: storedTimeCall is null", () => {
    const generic = builtinModules.find((m) => m.key === "generic")!;
    const cfg = generic.configSchema.parse(generic.variants.score);
    const lineups = defaultLineupPair(generic.positions);
    const entrants = { home: "H", away: "A" };
    const start = makeEnvelope(1, { type: "core.start", payload: {} });
    const result = (home: number, away: number) => {
      const events = [start, makeEnvelope(2, { type: "generic.result", payload: { p1Score: home, p2Score: away } })];
      const fold = foldMatchWithStoppage(generic, cfg, lineups, events, {});
      return { fold, outcome: outcomeOf(generic, foldedFactsOf(fold)) };
    };
    const draw = result(10, 10);
    expect(draw.outcome).toEqual({ kind: "draw" }); // the module's own draw
    expect(draw.fold.timeCall).toBeNull();
    expect(storedTimeCall(generic, draw.fold.state, draw.outcome, entrants)).toBeNull();
    const win = result(10, 8);
    expect(win.outcome?.kind).toBe("win");
    expect(storedTimeCall(generic, win.fold.state, win.outcome, entrants)).toBeNull();
    const undecided = foldMatchWithStoppage(generic, cfg, lineups, [start], {});
    expect(storedTimeCall(generic, undecided.state, null, entrants)).toBeNull();
  });

  // CI run 48024261858 (match-day-pb3-minors item 2): a held fixture whose outcome is stored with no `match_states` row (the console's
  // `live.state` is null) took the fixture page down - generic's `outcome(state)` reads `state.outcome`. A Time is an EVENT, so a fixture
  // with no stored state never folded one: no state, no Time, on every americano sport and for every outcome a Time could have written.
  it("X-AM-11 a fixture with no stored state holds no Time: storedTimeCall is null and never asks the module (null and undefined)", () => {
    const modules = americanoModules();
    const outcomes = [{ kind: "draw" }, { kind: "win", winner: "H", loser: "A", method: TIME_CALLED_METHOD }, null];
    let checked = 0;
    for (const m of modules) {
      for (const state of [null, undefined]) {
        for (const outcome of outcomes) {
          expect(storedTimeCall(m, state, outcome, { home: "H", away: "A" }), `${m.key} ${String(state)} ${JSON.stringify(outcome)}`).toBeNull();
          checked++;
        }
      }
    }
    expect(checked).toBe(5 * 2 * 3); // anti-vacuity: the five americano sports, both empty states, three outcomes
  });
});
