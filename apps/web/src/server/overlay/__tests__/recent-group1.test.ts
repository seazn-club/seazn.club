// Per-sport overlay groups 1-2 G2 (R18): what `replayDerived` answers over the WHOLE void-resolved stream — the
// interval that is open (P3, C10, P15), the deciding event (every sport; group 3 reads it), the scorers (R59 a), and the
// per-event `derived` time / minutes / breaks. No DB: the ledgers are folded by the real engine (`LedgerRig.fold`, the
// loader's own `foldFrom`) and replayed by the REAL `replayDerived`.
//
// Expected values are the engine's: the kinds a whistle opens are `naturalBreaks.opensAt` over the engine's own folds
// either side of the event; a decision is `module.outcome` (a forfeit by `core.forfeit`); the awarded / class minutes are
// the cfg's declared classes; the credited side of a goal is the engine's score. Anti-vacuity: every sweep counts.
import { describe, expect, it, vi } from "vitest";
import { AttemptOutcome, foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { breakSizeOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { log } from "@/server/logger";
import { foldOverlay } from "../load";
import { buildOverlayRecent, correctionRootOf, personIdsIn, recentWindow, replayDerived } from "../recent";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import type { LedgerRig } from "./_ledgers";
import { AWAY, HOME, moduleOf, newLedger } from "./_ledgers";

type Key = "football" | "hockey" | "icehockey";
const FIRST: Record<Key, string> = { football: "H1", hockey: "Q1", icehockey: "P1" };
const VARIANT: Record<Key, string | undefined> = { football: undefined, hockey: "fih-shootout", icehockey: "iihf" };

/** The variant each registered sport's ledger is built under (read from the module's own `variants`; the others take the engine's SIM_CONFIG). */
const VARIANTS: Record<string, string | undefined> = { cricket: "t20", boardgame: "classical", carrom: "icf", volleyball: "indoor", badminton: "bwf", tabletennis: "bo5", tennis: "tour", hockey: "fih-shootout", icehockey: "iihf" };

const ledgerOf = (key: Key, cfg?: unknown) => newLedger(key, cfg === undefined ? { variant: VARIANT[key] } : { cfg });
/** A started match with its clock running — the usual way a scorer opens a half. */
function started(key: Key, cfg?: unknown): LedgerRig {
  const rig = ledgerOf(key, cfg);
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: FIRST[key], elapsed: 0 } });
  return rig;
}
/** The loader's own call: `rootOf` over the WHOLE ledger (R56), the void-resolved stream as `active`. */
const replayOf = (rig: LedgerRig, window?: number) =>
  replayDerived({
    sportKey: rig.key,
    module: rig.module,
    cfg: rig.cfg,
    lineups: rig.lineups,
    active: rig.fold().active,
    rootOf: correctionRootOf(rig.events),
    ...(window === undefined ? {} : { window }),
  });
/** An atomic Correct as the console writes it (`scoring.ts`, R55): the void of the replaced event, then its replacement. */
function correct(rig: LedgerRig, replaced: FoldEnvelope, type: string, payload: unknown): FoldEnvelope {
  rig.voidOf(replaced);
  return rig.add(type, payload, { replaces: replaced.id });
}

/** The whistle that closes the first period: football's HT; the period kernels' own `nextAdvance`. */
function endFirstPeriod(rig: LedgerRig): FoldEnvelope {
  if (rig.key === "football") return rig.add("football.period", { phase: "HT" });
  const d = rig.summary().detail as { nextAdvance: string };
  return rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
}

/** The kinds the engine says `seq` opened: its OWN `opensAt` over its own folds either side of that event. */
/** The phases the ENGINE's own state held either side of the event at `seq` (the period kernel's `state.phase`), or undefined
 *  for a sport whose state carries none. */
function enginePhases(rig: LedgerRig, seq: number): { closed: string | undefined; next: string | undefined } {
  const events = rig.fold().active as EventEnvelope[];
  const i = events.findIndex((e) => e.seq === seq);
  const fold = (n: number) => foldMatch(rig.module as never, rig.cfg as never, rig.lineups, events.slice(0, n)) as unknown as { phase?: unknown };
  const phase = (f: { phase?: unknown }) => (typeof f.phase === "string" ? f.phase : undefined);
  return { closed: phase(fold(i)), next: phase(fold(i + 1)) };
}
function engineKinds(rig: LedgerRig, seq: number): string[] {
  const events = rig.fold().active as EventEnvelope[];
  const i = events.findIndex((e) => e.seq === seq);
  const fold = (n: number) => foldMatch(rig.module as never, rig.cfg as never, rig.lineups, events.slice(0, n)) as never;
  return [...rig.module.naturalBreaks!.opensAt(events[i] as never, fold(i), fold(i + 1))];
}

describe("intermission — the empty cases first", () => {
  it("a started match with no whistle has none open (null, not absent); another sport has no key at all", () => {
    for (const key of ["football", "hockey", "icehockey"] as const) {
      const r = replayOf(started(key));
      expect(r.intermission, key).toBeNull();
      expect(r.scorerIds, key).toEqual([]);
      expect(r.decidedSeq).toBeNull();
      expect(r.decidedType).toBeNull();
    }
    const bad = newLedger("badminton", { variant: "bwf" });
    bad.add("core.start", {});
    const r = replayOf(bad);
    expect("intermission" in r).toBe(false);
    expect("scorerIds" in r).toBe(false);
    expect(r.decidedSeq, "every sport answers decided").toBeNull();
  });

  it("an empty ledger: nothing open, nothing decided, nobody scored, a COMPLETE replay", () => {
    for (const key of ["football", "hockey", "icehockey"] as const) {
      const rig = ledgerOf(key);
      const r = replayDerived({ sportKey: key, module: rig.module, cfg: rig.cfg, lineups: rig.lineups, active: [] });
      expect(r).toMatchObject({ complete: true, intermission: null, scorerIds: [], decidedSeq: null, decidedType: null });
    }
  });
});

describe("intermission — football: the half-time whistle pushes H2 in the same event (P3)", () => {
  it("opens at the whistle, with the engine's own kind and the two phases", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    const ht = endFirstPeriod(rig);
    const kinds = engineKinds(rig, ht.seq).filter((k) => k !== "after_goal");
    expect(kinds, "premise: the engine says the whistle opened exactly one break").toHaveLength(1);
    expect(replayOf(rig).intermission).toEqual({ seq: ht.seq, kind: kinds[0], closedPhase: "H1", nextPhase: "H2" });
    expect((rig.fold().state as { phase: string }).phase, "premise: the engine already reads H2").toBe("H2");
  });

  it("C10: with NO clock event on the ledger nothing records the next period's start, so it is withheld", () => {
    const rig = ledgerOf("football");
    rig.add("core.start", {});
    rig.add("football.goal", { by: "H", scorer: "H-p4" });
    const ht = endFirstPeriod(rig);
    expect(engineKinds(rig, ht.seq), "premise: the engine DID open a break").not.toEqual([]);
    expect(replayOf(rig).intermission).toBeNull();
    // The positive pair: the same ledger with a clock before the whistle shows it.
    const withClock = started("football");
    endFirstPeriod(withClock);
    expect(replayOf(withClock).intermission).not.toBeNull();
  });

  it("a RUNNING clock closes it; a pause or a correct of a paused clock does not (the pad publishes Start, Pause AND Correct)", () => {
    const rig = started("football");
    const ht = endFirstPeriod(rig);
    rig.add("football.clock", { running: false, at: { period: "H2", elapsed: 0 } });
    expect(replayOf(rig).intermission?.seq, "a pause leaves it open").toBe(ht.seq);
    rig.add("football.clock", { running: false, at: { period: "H2", elapsed: 5 } });
    expect(replayOf(rig).intermission?.seq, "a correct while paused leaves it open").toBe(ht.seq);
    rig.add("football.clock", { running: true, at: { period: "H2", elapsed: 5 } });
    expect(replayOf(rig).intermission, "the clock running closes it").toBeNull();
    rig.add("football.clock", { running: false, at: { period: "H2", elapsed: 30 } });
    expect(replayOf(rig).intermission, "a later pause never re-opens it").toBeNull();
  });

  it("a substitution, a card or a note during the interval do not close it; a goal does (play shows the half under way)", () => {
    const rig = started("football");
    const ht = endFirstPeriod(rig);
    rig.add("football.card", { by: "A", person: "A-p2", color: "yellow", at: { period: "H2", elapsed: 0 } });
    rig.add("core.note", { text: "players back on" });
    expect(replayOf(rig).intermission?.seq).toBe(ht.seq);
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H2", elapsed: 20 } });
    expect(replayOf(rig).intermission).toBeNull();
  });

  it("the NEXT break replaces it: half time, then full time into a shoot-out, and a kick closes that one", () => {
    const rig = newLedger("football", { cfg: { shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const ht = rig.add("football.period", { phase: "HT" });
    expect(replayOf(rig).intermission?.seq).toBe(ht.seq);
    const ft = rig.add("football.period", { phase: "FT" });
    const kinds = engineKinds(rig, ft.seq);
    expect(kinds, "premise: the full-time whistle opened the shoot-out break").toContain("shootout_break");
    expect(replayOf(rig).intermission).toEqual({ seq: ft.seq, kind: "shootout_break", closedPhase: "H2", nextPhase: "SHOOTOUT" });
    rig.add("football.shootout.kick", { by: "H", scored: true });
    expect(replayOf(rig).intermission, "the first kick ends the interval").toBeNull();
  });

  it("a decision closes it (the match is over)", () => {
    const rig = started("football");
    endFirstPeriod(rig);
    // A walkover is recordable before the start only; once play has begun the engine offers retired / disqualified / withdrew.
    rig.add("core.forfeit", { by: "A", reason: "retired" });
    const r = replayOf(rig);
    expect(r.intermission).toBeNull();
    expect(r.decidedType).toBe("core.forfeit");
  });
});

describe("intermission — the sequence: undo and correct (R56)", () => {
  it("undoing the whistle closes it; undoing the clock start that closed it re-opens it", () => {
    const rig = started("football");
    const ht = endFirstPeriod(rig);
    const run = rig.add("football.clock", { running: true, at: { period: "H2", elapsed: 0 } });
    expect(replayOf(rig).intermission, "the clock closed it").toBeNull();
    rig.voidOf(run);
    expect(replayOf(rig).intermission?.seq, "the clock start undone: the interval is back").toBe(ht.seq);
    rig.voidOf(ht);
    expect(replayOf(rig).intermission, "the whistle undone: no interval").toBeNull();
  });

  it("a Correct of the whistle keeps the ROOT's seq", () => {
    const rig = started("football");
    const first = rig.add("football.period", { phase: "HT" });
    const second = correct(rig, first, "football.period", { phase: "HT" });
    const live = replayOf(rig).intermission;
    expect(live?.seq, "premise: the interval's own seq is the replacement's").not.toBe(second.seq);
    expect(live, "premise: an interval is open").not.toBeNull();
    expect(live!.seq, "the corrected break sits at its original's seq").toBe(first.seq);
  });
});

describe("intermission — the period kernels", () => {
  it("hockey and ice hockey: the period advance opens the engine's break; a running clock closes it, a pause does not, a suspension in it does not", () => {
    let checked = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const rig = started(key);
      rig.add(`${key}.goal`, { by: "H", person: "H-p4", ...(key === "hockey" ? { kind: "fg" } : {}), at: { period: FIRST[key], elapsed: 300 } });
      const advance = endFirstPeriod(rig);
      const kinds = engineKinds(rig, advance.seq).filter((k) => k !== "after_goal");
      expect(kinds, `${key}: premise, one break`).toHaveLength(1);
      const next = (rig.fold().state as { phase: string }).phase;
      expect(replayOf(rig).intermission).toEqual({ seq: advance.seq, kind: kinds[0], closedPhase: FIRST[key], nextPhase: next });
      rig.add(`${key}.clock`, { running: false, at: { period: next, elapsed: 0 } });
      rig.add(`${key}.suspension.start`, { by: "A", person: "A-p3", class: key === "hockey" ? "green" : "minor", at: { period: next, elapsed: 0 } });
      expect(replayOf(rig).intermission?.seq, `${key}: a pause and a card leave it open`).toBe(advance.seq);
      rig.add(`${key}.clock`, { running: true, at: { period: next, elapsed: 0 } });
      expect(replayOf(rig).intermission, `${key}: the clock closes it`).toBeNull();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the shoot-out interval (hockey): closed by the first attempt", () => {
    const rig = started("hockey");
    for (let i = 0; i < 8; i++) {
      const d = rig.summary().detail as { phase: string; nextAdvance: string };
      if (d.phase === "SHOOTOUT") break;
      rig.add("hockey.period.advance", { to: d.nextAdvance });
    }
    expect(replayOf(rig).intermission?.nextPhase).toBe("SHOOTOUT");
    rig.add("hockey.shootout.attempt", { by: "H", person: "H-p9", scored: true });
    expect(replayOf(rig).intermission).toBeNull();
  });
});

describe("intermission — football in QUARTERS (mini-soccer, `halves: 4`): every quarter break is its own interval (review m-h)", () => {
  it("QT, HT and 3QT each open the engine's break between the right two quarters, and a running clock closes each", () => {
    // The first quarter is `H1` REUSED, never renamed (football.ts), so the first break reads `H1` -> `Q2`.
    const rig = newLedger("football", { cfg: { halves: 4 } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    let checked = 0;
    for (const [marker, closed, next] of [["QT", "H1", "Q2"], ["HT", "Q2", "Q3"], ["3QT", "Q3", "Q4"]] as const) {
      const whistle = rig.add("football.period", { phase: marker });
      const kinds = engineKinds(rig, whistle.seq).filter((k) => k !== "after_goal");
      expect(kinds, `${marker}: premise, the engine says the whistle opened exactly one break`).toHaveLength(1);
      expect((rig.fold().state as { phase: string }).phase, `${marker}: premise, the engine already reads the next quarter`).toBe(next);
      expect(replayOf(rig).intermission, marker).toEqual({ seq: whistle.seq, kind: kinds[0], closedPhase: closed, nextPhase: next });
      rig.add("football.clock", { running: true, at: { period: next, elapsed: 0 } });
      expect(replayOf(rig).intermission, `${marker}: the next quarter's clock closes it`).toBeNull();
      checked++;
    }
    expect(checked).toBe(3);
    expect(foldOverlay("fx", rig.inputs(), rig.events.length).group1.periodPlan, "premise: the engine's plan for this fixture is quarters").toContain("Q2");
  });
});

describe("intermission — C10 accepted residual: only the pad writes <sport>.clock, so a Correct that starts the clock reads as play", () => {
  it("a Correct of a paused clock that writes running:true clears an open interval; one that keeps it paused does not", () => {
    const rig = started("football");
    const ht = endFirstPeriod(rig);
    const paused = rig.add("football.clock", { running: false, at: { period: "H2", elapsed: 0 } });
    expect(replayOf(rig).intermission?.seq, "premise: open, the clock paused").toBe(ht.seq);
    const stillPaused = correct(rig, paused, "football.clock", { running: false, at: { period: "H2", elapsed: 5 } });
    expect(replayOf(rig).intermission?.seq, "a Correct that keeps it paused leaves it open").toBe(ht.seq);
    correct(rig, stillPaused, "football.clock", { running: true, at: { period: "H2", elapsed: 5 } });
    expect(replayOf(rig).intermission, "a Correct that writes running:true is a clock start (the accepted residual)").toBeNull();
  });
});

describe("a Correct (R55/R56) over what the replay reads: scorers and the interval a goal cleared", () => {
  it("every group 1 sport: a corrected scorer is listed ONCE, as the replacement names them (the original is voided)", () => {
    let checked = 0;
    for (const key of ["football", "hockey", "icehockey"] as const) {
      const rig = started(key);
      const who = (id: string) => (key === "football" ? { scorer: id } : { person: id, ...(key === "hockey" ? { kind: "fg" } : {}) });
      const at = { period: FIRST[key], elapsed: 300 };
      const first = rig.add(`${key}.goal`, { by: "H", ...who("H-p4"), at });
      expect(replayOf(rig).scorerIds?.map((x) => x.personId), `${key}: premise, listed before the Correct`).toEqual(["H-p4"]);
      correct(rig, first, `${key}.goal`, { by: "H", ...who("H-p5"), at });
      const r = replayOf(rig);
      expect(r.scorerIds?.map((x) => [x.personId, x.side]), key).toEqual([["H-p5", "home"]]);
      expect((rig.summary().perSide as { line: string }[]).map((x) => x.line), `${key}: premise, the engine still counts one goal`).toEqual(["1", "0"]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("every group 1 sport: a goal that cleared the interval, once Corrected, still clears it — and undone (not corrected) it does not", () => {
    let checked = 0;
    for (const key of ["football", "hockey", "icehockey"] as const) {
      const rig = started(key);
      endFirstPeriod(rig);
      const next = (rig.fold().state as { phase: string }).phase;
      const payload = (id: string) => ({ by: "H", ...(key === "football" ? { scorer: id } : { person: id, ...(key === "hockey" ? { kind: "fg" } : {}) }), at: { period: next, elapsed: 30 } });
      const goal = rig.add(`${key}.goal`, payload("H-p4"));
      expect(replayOf(rig).intermission, `${key}: premise, the goal cleared it`).toBeNull();
      correct(rig, goal, `${key}.goal`, payload("H-p5"));
      expect(replayOf(rig).intermission, `${key}: the Corrected goal still clears it`).toBeNull();
      const second = rig.add(`${key}.goal`, payload("H-p6"));
      rig.voidOf(second);
      expect(replayOf(rig).intermission, `${key}: an undone goal leaves it cleared by the earlier one`).toBeNull();
      // The positive pair: with the only clearing goal undone (not corrected), the whistle's interval is back.
      const lone = started(key);
      const w2 = endFirstPeriod(lone);
      const g2 = lone.add(`${key}.goal`, payload("H-p4"));
      lone.voidOf(g2);
      expect(replayOf(lone).intermission?.seq, `${key}: the lone clearing goal undone re-opens it`).toBe(w2.seq);
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("the group 1 projectors (review I-2): outcome, set piece, scored, reason and WHO — each read from the engine's own vocabulary", () => {
  const who = (id: string) => ({ name: `Name ${id}`, masked: false });
  const personOf = (id: unknown) => (typeof id === "string" ? who(id) : undefined);
  const sides: readonly [string, string] = [HOME, AWAY];
  const project = (rig: LedgerRig, type: string) =>
    buildOverlayRecent({ active: rig.fold().active, sides, personOf, window: 100 }).filter((e) => e.type === type);
  const idsOf = (rig: LedgerRig) => personIdsIn(recentWindow(rig.fold().active, 100), sides).sort();
  /** Drives a period sport to its shoot-out (hockey / ice hockey) by its own `nextAdvance`. */
  function toShootout(rig: LedgerRig): void {
    for (let i = 0; i < 8; i++) {
      const d = rig.summary().detail as { phase: string; nextAdvance: string };
      if (d.phase === "SHOOTOUT") return;
      rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
    }
    throw new Error(`premise: ${rig.key} never reached its shoot-out`);
  }

  it("football.penalty: every outcome the engine declares (never `scored` - that is a goal) rides the wire with the TAKER, never the goalkeeper", () => {
    const schemas = moduleOf("football").eventSchemas as unknown as Record<string, { shape: { outcome: { options: string[] } } }>;
    const options = schemas["football.penalty"]!.shape.outcome.options;
    expect(options, "premise: the engine's open-play penalty vocabulary is the shared attempt one minus a goal").toEqual(AttemptOutcome.options.filter((o) => o !== "scored"));
    let checked = 0;
    for (const outcome of options) {
      const rig = started("football");
      rig.add("football.penalty", { by: AWAY, taker: "A-p9", goalkeeper: "H-p1", outcome, at: { period: "H1", elapsed: 120 } });
      const events = project(rig, "football.penalty");
      expect(events, outcome).toHaveLength(1);
      expect(events[0]!.payload, outcome).toStrictEqual({ side: 1, person: who("A-p9"), outcome });
      expect(idsOf(rig), `${outcome}: the goalkeeper is not a name the slab publishes`).toEqual(["A-p9"]);
      checked++;
    }
    expect(checked, "anti-vacuity: every declared outcome checked").toBe(options.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("<key>.set_piece: every kind the cfg declares x every attempt outcome the engine declares (and none recorded) - kind, outcome, side and the taker", () => {
    let checked = 0;
    let expected = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const kinds = (started(key).fold().state as { cfg: { setPieceKinds: string[] } }).cfg.setPieceKinds;
      expect(kinds.length, `${key}: premise, the preset declares set pieces`).toBeGreaterThan(0);
      for (const kind of kinds) {
        for (const outcome of [...AttemptOutcome.options, undefined]) {
          expected++;
          const rig = started(key);
          rig.add(`${key}.set_piece`, { by: HOME, person: "H-p7", goalkeeper: "A-p1", kind, ...(outcome === undefined ? {} : { outcome }), at: { period: FIRST[key], elapsed: 60 } });
          const events = project(rig, `${key}.set_piece`);
          expect(events, `${key} ${kind} ${outcome}`).toHaveLength(1);
          expect(events[0]!.payload, `${key} ${kind} ${outcome ?? "(none)"}`).toStrictEqual({
            side: 0,
            person: who("H-p7"),
            setPiece: kind,
            ...(outcome === undefined ? {} : { outcome }),
          });
          expect(idsOf(rig), `${key} ${kind}: the keeper is not named`).toEqual(["H-p7"]);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: the whole kind x outcome grid ran").toBe(expected);
    expect(checked).toBeGreaterThan(AttemptOutcome.options.length);
  });

  it("the shoot-out: a football kick and a hockey / ice hockey attempt carry who took it, for which side, and whether it SCORED (a miss is `false`, not absent)", () => {
    const football = newLedger("football", { cfg: { shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } });
    football.add("core.start", {});
    football.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    football.add("football.period", { phase: "HT" });
    football.add("football.period", { phase: "FT" });
    football.add("football.shootout.kick", { by: HOME, person: "H-p9", scored: true });
    football.add("football.shootout.kick", { by: AWAY, person: "A-p9", scored: false });
    let checked = 0;
    const runs: [LedgerRig, string][] = [[football, "football.shootout.kick"]];
    for (const key of ["hockey", "icehockey"] as const) {
      const rig = started(key);
      toShootout(rig);
      rig.add(`${key}.shootout.attempt`, { by: HOME, person: "H-p9", goalkeeper: "A-p1", scored: true });
      rig.add(`${key}.shootout.attempt`, { by: AWAY, person: "A-p9", goalkeeper: "H-p1", scored: false });
      runs.push([rig, `${key}.shootout.attempt`]);
    }
    for (const [rig, type] of runs) {
      const events = project(rig, type);
      expect(events.map((e) => e.payload), type).toStrictEqual([
        { side: 0, person: who("H-p9"), scored: true },
        { side: 1, person: who("A-p9"), scored: false },
      ]);
      expect(idsOf(rig), `${type}: the keeper is not named`).toEqual(["A-p9", "H-p9"]);
      checked += events.length;
    }
    expect(checked, "anti-vacuity: three sports x two kicks").toBe(6);
  });

  it("<key>.suspension.start: the class, the side, the person who is PENALISED (not the one who sits), and the reason as the scorer wrote it", () => {
    let checked = 0;
    let expected = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const classes = Object.keys((started(key).fold().state as { cfg: { suspensions: { classes: Record<string, unknown> } } }).cfg.suspensions.classes);
      expect(classes.length, `${key}: premise, the preset declares suspension classes`).toBeGreaterThan(0);
      for (const cls of classes) {
        // A canonical reason, free text the schema also admits, and none at all.
        for (const reason of ["tripping", "late hit from behind", undefined]) {
          expected++;
          const rig = started(key);
          rig.add(`${key}.suspension.start`, { by: AWAY, person: "A-p3", class: cls, servedBy: "A-p4", ...(reason === undefined ? {} : { reason }), at: { period: FIRST[key], elapsed: 60 } });
          const events = project(rig, `${key}.suspension.start`);
          expect(events, `${key} ${cls}`).toHaveLength(1);
          expect(events[0]!.payload, `${key} ${cls} ${reason ?? "(none)"}`).toStrictEqual({
            side: 1,
            person: who("A-p3"),
            class: cls,
            ...(reason === undefined ? {} : { reason }),
          });
          expect(idsOf(rig), `${key} ${cls}: the bench player who sits is not named`).toEqual(["A-p3"]);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: every class x reason ran").toBe(expected);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("stopped replay (m3): every whole-stream fact is withheld, nothing stale is claimed", () => {
  it("a module that refuses part-way answers null for intermission, scorers and the decision", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    endFirstPeriod(rig);
    const last = rig.add("football.goal", { by: "A", scorer: "A-p4", at: { period: "H2", elapsed: 100 } });
    const real = replayOf(rig);
    expect(real.intermission, "premise: the unbroken replay has no open interval after the second-half goal").toBeNull();
    expect(real.scorerIds).toHaveLength(2);
    const mod = rig.module;
    const refusing = {
      ...(mod as object),
      apply: (s: unknown, e: EventEnvelope, ctx: unknown) => {
        if (e.seq === last.seq) throw new Error("refused");
        return (mod.apply as (a: unknown, b: unknown, c: unknown) => unknown)(s, e, ctx);
      },
    };
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined as never);
    try {
      const r = replayDerived({ sportKey: "football", module: refusing as never, cfg: rig.cfg, lineups: rig.lineups, active: rig.fold().active });
      expect(r.complete).toBe(false);
      expect(r.intermission).toBeNull();
      expect(r.scorerIds).toBeNull();
      expect(r.decidedSeq).toBeNull();
      expect(r.decidedType).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("decidedSeq / decidedType — every sport, group 3 reads them", () => {
  it("a walkover decides every registered sport at its own seq, typed core.forfeit — never a sport decision (C9)", () => {
    let checked = 0;
    for (const m of builtinModules) {
      const rig = newLedger(m.key, { variant: VARIANTS[m.key] });
      const walkover = rig.add("core.forfeit", { by: "A", reason: "walkover" });
      const folded = rig.fold();
      expect(folded.outcome, `${m.key}: premise, the walkover decides it`).not.toBeNull();
      const r = replayOf(rig);
      expect(r.decidedSeq, m.key).toBe(walkover.seq);
      expect(r.decidedType, m.key).toBe("core.forfeit");
      checked++;
    }
    expect(checked).toBe(builtinModules.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("undecided is null; the deciding event is the one after which the engine's outcome appeared — and it stays put", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    expect(replayOf(rig).decidedSeq, "a goal does not decide a match").toBeNull();
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    expect(rig.fold().outcome, "premise: 1-0 at full time is decided").not.toBeNull();
    expect(replayOf(rig)).toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
    // Window-independent: a window of 1 still answers the whole stream's decision.
    expect(replayOf(rig, 1)).toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
  });

  it("undo of the deciding event un-decides; a Correct of it answers the ROOT's seq", () => {
    // A Correct of a `core.*` event is refused by the console (`correctionVoidOf`): the correctable deciding event is a
    // module's — the shoot-out attempt that settles it.
    const rig = started("hockey");
    for (let i = 0; i < 8; i++) {
      const d = rig.summary().detail as { phase: string; nextAdvance: string };
      if (d.phase === "SHOOTOUT") break;
      rig.add("hockey.period.advance", { to: d.nextAdvance });
    }
    let first: FoldEnvelope | undefined;
    for (const by of ["H", "A", "H", "A", "H", "A"] as const) {
      const ev = rig.add("hockey.shootout.attempt", { by, person: `${by}-p9`, scored: by === "H" });
      if (rig.fold().outcome !== null) {
        first = ev;
        break;
      }
    }
    expect(first, "premise: the shoot-out is decided").toBeDefined();
    const second = correct(rig, first!, "hockey.shootout.attempt", { by: "A", person: "A-p8", scored: false });
    expect(second.seq, "premise: the replacement is a later row").toBeGreaterThan(first!.seq);
    expect(rig.fold().outcome, "premise: still decided after the Correct").not.toBeNull();
    expect(replayOf(rig)).toMatchObject({ decidedSeq: first!.seq, decidedType: "hockey.shootout.attempt" });

    const undo = newLedger("football");
    undo.add("core.start", {});
    const forfeit = undo.add("core.forfeit", { by: "A", reason: "walkover" });
    expect(replayOf(undo).decidedSeq).toBe(forfeit.seq);
    undo.voidOf(forfeit);
    expect(replayOf(undo)).toMatchObject({ decidedSeq: null, decidedType: null });
  });

  it("hockey's decision at the end of the shoot-out is the attempt that settled it", () => {
    const rig = started("hockey");
    for (let i = 0; i < 8; i++) {
      const d = rig.summary().detail as { phase: string; nextAdvance: string };
      if (d.phase === "SHOOTOUT") break;
      rig.add("hockey.period.advance", { to: d.nextAdvance });
    }
    let decided: FoldEnvelope | undefined;
    for (const by of ["H", "A", "H", "A", "H", "A"] as const) {
      const ev = rig.add("hockey.shootout.attempt", { by, person: `${by}-p9`, scored: by === "H" });
      if (decided === undefined && rig.fold().outcome !== null) decided = ev;
      if (decided !== undefined) break;
    }
    expect(decided, "premise: the shoot-out was decided").toBeDefined();
    expect(replayOf(rig)).toMatchObject({ decidedSeq: decided!.seq, decidedType: "hockey.shootout.attempt" });
  });
});

describe("decidedSeq — it tracks the engine's CURRENT decision, not the first one it ever saw", () => {
  it("a decision the module later withdraws (`module.outcome` back to null) is no decision; the first decision is the deciding event", () => {
    const rig = started("football");
    const goal = (n: number) => rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 * n } });
    const first = goal(1);
    // A stub over the REAL module: decided exactly while the aggregate is one goal. The engine has no such rule — the
    // replay's contract is only that it reads `module.outcome(state)` after EVERY event, so a rule that un-decides is honoured.
    const totalOf = (state: unknown) =>
      (rig.module.summary(state as never).perSide as { line: string }[]).reduce((n, side) => n + Number(side.line), 0);
    const stub = { ...rig.module, outcome: (state: unknown) => (totalOf(state) === 1 ? ({ kind: "draw" } as never) : null) } as typeof rig.module;
    const replay = () =>
      replayDerived({ sportKey: rig.key, module: stub, cfg: rig.cfg, lineups: rig.lineups, active: rig.fold().active, rootOf: correctionRootOf(rig.events) });
    expect(replay(), "positive pair: decided at the first goal").toMatchObject({ decidedSeq: first.seq, decidedType: "football.goal" });
    goal(2);
    expect(replay(), "the second goal un-decides it").toMatchObject({ decidedSeq: null, decidedType: null });
    goal(3);
    expect(replay(), "and it stays undecided").toMatchObject({ decidedSeq: null, decidedType: null });
  });
});

describe("decidedSeq — the kernel's own decisions are the fold's outcome too (review I-1)", () => {
  // `core.settle` and a withdrawal admitted over a level result live BESIDE module state (`outcomeOf` reads them), and the
  // replay skips both as kernel-owned events. A replay that asked only `module.outcome(state)` read an organiser-settled
  // abandonment as undecided for ever — the baseline G3's MATCH WON is keyed on.
  const settle = (rig: LedgerRig, winner: string = HOME) => rig.add("core.settle", { winner, method: "organiser" });

  it("football start, goal, abandon, settle: the settle is the deciding event, typed core.settle", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const abandon = rig.add("core.abandon", { reason: "floodlights failed" });
    expect(rig.fold().outcome, "premise: an abandonment alone decides nothing").toBeNull();
    expect(replayOf(rig), "the abandon alone: undecided").toMatchObject({ decidedSeq: null, decidedType: null });
    const s = settle(rig);
    expect(rig.fold().outcome, "premise: the engine reads the settle as a win").toMatchObject({ kind: "win", method: "settled_organiser", winner: HOME });
    expect(s.seq, "premise: the settle is a later row than the abandon").toBeGreaterThan(abandon.seq);
    expect(replayOf(rig)).toMatchObject({ decidedSeq: s.seq, decidedType: "core.settle" });
    // Window-independent, like every whole-stream fact (the settle is a core event, so it is never in the window).
    expect(replayOf(rig, 1)).toMatchObject({ decidedSeq: s.seq, decidedType: "core.settle" });
    // The cache's own producer reads the same (the loader's bundle, no DB).
    expect(foldOverlay("fx", rig.inputs(), rig.events.length)).toMatchObject({ decidedSeq: s.seq, decidedType: "core.settle" });
  });

  it("every registered sport: an abandoned match the organiser settles is decided at the earliest event the ENGINE's outcome is non-null", () => {
    // Cricket records an abandonment as a level `no_result` (decided at the abandon; the settle then closes it), every other
    // sport leaves it undecided until the settle. The oracle is the engine's own fold after each event, not a table here.
    let atSettle = 0;
    let atAbandon = 0;
    for (const m of builtinModules) {
      const rig = newLedger(m.key, { variant: VARIANTS[m.key] });
      rig.add("core.start", {});
      const abandon = rig.add("core.abandon", { reason: "rain" });
      const afterAbandon = rig.fold().outcome;
      const s = settle(rig);
      expect(rig.fold().outcome, `${m.key}: premise, the settle leaves it decided`).not.toBeNull();
      const expected = afterAbandon === null ? { seq: s.seq, type: "core.settle" } : { seq: abandon.seq, type: "core.abandon" };
      if (afterAbandon === null) atSettle++;
      else atAbandon++;
      expect(replayOf(rig), m.key).toMatchObject({ decidedSeq: expected.seq, decidedType: expected.type });
    }
    expect(atSettle + atAbandon).toBe(builtinModules.length);
    expect(atSettle, "anti-vacuity: some sport is decided only BY the settle").toBeGreaterThan(0);
    expect(atAbandon, "anti-vacuity: and some sport's abandon is already a decision the settle leaves in place").toBeGreaterThan(0);
  });

  it("every registered sport: an EXPUNGING abandon decides nothing (the match left the table), whatever the module reads", () => {
    // W2b D5: `outcomeOf` answers null while expunged. Cricket's module still reads a level `no_result` after the abandon, so
    // a replay that asked the module alone would call it decided at the abandon.
    let checked = 0;
    let moduleStillDecided = 0;
    for (const m of builtinModules) {
      const rig = newLedger(m.key, { variant: VARIANTS[m.key] });
      rig.add("core.start", {});
      rig.add("core.abandon", { reason: "withdrawn from the table", expunge: true });
      const folded = rig.fold();
      expect(folded.outcome, `${m.key}: premise, the engine reads an expunged match as undecided`).toBeNull();
      if (rig.module.outcome(folded.state as never) !== null) moduleStillDecided++;
      expect(replayOf(rig), m.key).toMatchObject({ decidedSeq: null, decidedType: null });
      checked++;
    }
    expect(checked).toBe(builtinModules.length);
    expect(moduleStillDecided, "anti-vacuity: a module reads a decision the kernel withholds (cricket's no_result)").toBeGreaterThan(0);
  });

  it("undo of the settle un-decides it again (the void-resolved stream), and a settle is a decision only once", () => {
    const rig = started("football");
    rig.add("core.abandon", { reason: "storm" });
    const s = settle(rig);
    expect(replayOf(rig).decidedSeq).toBe(s.seq);
    rig.voidOf(s);
    expect(rig.fold().outcome, "premise: the engine is undecided again").toBeNull();
    expect(replayOf(rig)).toMatchObject({ decidedSeq: null, decidedType: null });
    const again = settle(rig, AWAY);
    expect(replayOf(rig)).toMatchObject({ decidedSeq: again.seq, decidedType: "core.settle" });
  });

  // A settle over a level result and a withdrawal over a level result: the module already read a decision (the draw) at the
  // full-time whistle, so by the plan's own rule (§R18: the seq after which the fold's outcome FIRST became non-null) the
  // whistle stays the deciding event. The replay must not move it to the kernel's later answer, and must not lose it.
  const levelFullTime = () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: "A", scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    expect(rig.fold().outcome, "premise: 1-1 at full time is a level result").toMatchObject({ kind: "draw" });
    return { rig, ft };
  };

  it("a settle over a level result keeps the whistle that made it level as the deciding event", () => {
    const { rig, ft } = levelFullTime();
    expect(replayOf(rig)).toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
    settle(rig);
    expect(rig.fold().outcome, "premise: the engine now reads a settled win").toMatchObject({ kind: "win", method: "settled_organiser" });
    expect(replayOf(rig)).toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
  });

  it("a withdrawal over a level result keeps the whistle that made it level as the deciding event", () => {
    const { rig, ft } = levelFullTime();
    const w = rig.add("core.forfeit", { by: "A", reason: "withdrew" });
    expect(rig.fold().outcome, "premise: the engine reads the withdrawal as an award to the other side").toMatchObject({ kind: "award", winner: HOME, loser: AWAY, reason: "withdrew" });
    expect(w.seq, "premise: the withdrawal is a later row").toBeGreaterThan(ft.seq);
    const r = replayOf(rig);
    expect(r, "the deciding event is the level result's, not the withdrawal's").toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
    expect(r.complete, "and the replay read the withdrawal without stopping").toBe(true);
    // Undo of the withdrawal leaves the draw decided at the same whistle.
    rig.voidOf(w);
    expect(replayOf(rig)).toMatchObject({ decidedSeq: ft.seq, decidedType: "football.period" });
  });

  it("a settle closes an open interval (a decided match is not between halves)", () => {
    const rig = started("football");
    rig.add("football.period", { phase: "HT" });
    expect(replayOf(rig).intermission, "premise: the interval is open").not.toBeNull();
    rig.add("core.abandon", { reason: "storm" });
    settle(rig);
    const r = replayOf(rig);
    expect(r.decidedType).toBe("core.settle");
    expect(r.intermission, "decided: no interval").toBeNull();
  });
});

describe("scorerIds — the whole match's named goals (R59 a), in play order", () => {
  it("an undone goal is omitted even when the caller hands over the RAW ledger (the replay resolves voids itself)", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const undone = rig.add("football.goal", { by: "H", scorer: "H-p5", at: { period: "H1", elapsed: 200 } });
    rig.voidOf(undone);
    const raw = rig.events as unknown as EventEnvelope[];
    expect(raw.some((e) => e.type === "core.void"), "premise: the ledger handed over holds the void").toBe(true);
    const r = replayDerived({ sportKey: rig.key, module: rig.module, cfg: rig.cfg, lineups: rig.lineups, active: raw, rootOf: correctionRootOf(rig.events) });
    expect(r.scorerIds?.map((x) => x.personId)).toEqual(["H-p4"]);
  });

  it("football: own goal under the credited side, a goal naming nobody omitted, an undone goal omitted — whatever the window", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 600 } });
    rig.add("football.goal", { by: "A", at: { period: "H1", elapsed: 700 } });
    rig.add("football.goal", { by: "A", scorer: "A-p4", ownGoal: true, at: { period: "H1", elapsed: 800 } });
    const undone = rig.add("football.goal", { by: "A", scorer: "A-p9", at: { period: "H1", elapsed: 900 } });
    rig.voidOf(undone);
    rig.add("football.goal", { by: "A", scorer: "A-p5", at: { period: "H1", elapsed: 1000 } });
    const credited = (rig.summary().perSide as { line: string }[]).map((s) => s.line);
    expect(credited, "premise: home 2 (one an own goal), away 2 (one naming nobody)").toEqual(["2", "2"]);
    for (const window of [undefined, 1]) {
      const r = replayOf(rig, window);
      expect(r.scorerIds?.map((s) => [s.personId, s.side, s.ownGoal ?? false, s.minute]), `window ${window}`).toEqual([
        ["H-p4", "home", false, "11"],
        ["A-p4", "home", true, "14"],
        ["A-p5", "away", false, "17"],
      ]);
    }
  });

  it("hockey and ice hockey: every named goal, with the engine's own `credited` and the sport's own time form", () => {
    let checked = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const rig = started(key);
      const p = FIRST[key];
      const kind = (k: string) => (key === "hockey" ? { kind: k } : {});
      rig.add(`${key}.goal`, { by: "H", person: "H-p4", ...kind("fg"), at: { period: p, elapsed: 300 } });
      if (key === "hockey") rig.add("hockey.goal", { by: "A", person: "A-p4", kind: "og", at: { period: p, elapsed: 400 } });
      rig.add(`${key}.goal`, { by: "A", person: "A-p5", ...kind("fg"), at: { period: p, elapsed: 500 } });
      const log = (rig.summary().detail as { goalLog: { person: string; credited: string }[] }).goalLog;
      const r = replayOf(rig, 1);
      expect(r.scorerIds?.map((s) => [s.personId, s.side]), key).toEqual(log.map((g) => [g.person, g.credited]));
      for (const s of r.scorerIds!) {
        if (key === "hockey") expect(s.periodTime, "hockey draws a minute").toBeUndefined();
        else expect(s.minute, "ice hockey draws its period time").toBeUndefined();
        if (key === "icehockey") expect(s.periodTime).toEqual({ period: "P1", elapsed: expect.any(Number) });
        else expect(s.minute).toEqual(expect.any(String));
        checked++;
      }
    }
    expect(checked).toBe(5);
  });
});

describe("derived per event — the event's own time, awarded minutes and opened breaks", () => {
  it("football: a goal, a card and a penalty carry the minute being played; a substitution and a note carry none", () => {
    const rig = started("football");
    const pen = rig.add("football.penalty", { by: "A", taker: "A-p9", outcome: "saved", at: { period: "H1", elapsed: 12 * 60 } });
    const goal = rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 38 * 60 + 5 } });
    const card = rig.add("football.card", { by: "A", person: "A-p2", color: "yellow", at: { period: "H1", elapsed: 47 * 60 } });
    const note = rig.add("core.note", { text: "hello" });
    const r = replayOf(rig);
    expect(r.bySeq.get(goal.seq)?.minute).toBe("39");
    expect(r.bySeq.get(card.seq)?.minute).toBe("45+3");
    expect(r.bySeq.get(pen.seq)?.minute).toBe("13");
    expect(r.bySeq.get(note.seq)?.minute).toBeUndefined();
    expect(r.bySeq.get(goal.seq)?.periodTime, "football draws a minute, not a period time").toBeUndefined();
  });

  it("ice hockey: the event's own period time, no minute; hockey: the cumulative minute, no period time", () => {
    const ih = started("icehockey");
    const g = ih.add("icehockey.goal", { by: "H", person: "H-p4", at: { period: "P2", elapsed: 443 } });
    const dIh = replayOf(ih).bySeq.get(g.seq)!;
    expect(dIh.periodTime).toEqual({ period: "P2", elapsed: 443 });
    expect(dIh.minute).toBeUndefined();
    const hk = started("hockey");
    const h = hk.add("hockey.goal", { by: "H", person: "H-p4", kind: "fg", at: { period: "Q2", elapsed: 120 } });
    const dHk = replayOf(hk).bySeq.get(h.seq)!;
    expect(dHk.minute).toBe("18");
    expect(dHk.periodTime).toBeUndefined();
  });

  // The pad stamps a penalty 0:00 in the two phases that have no match clock, so that the engine can end it. It is no time of the match.
  it("ice hockey and hockey: a penalty before the start or in the shoot-out carries no time, one in the last period and one in overtime do", () => {
    // By the rulebooks' own way of saying it: the period and the time in it, and the minute being played of the whole match.
    const TIMES = {
      icehockey: { P3: { periodTime: { period: "P3", elapsed: 443 } }, OT: { periodTime: { period: "OT", elapsed: 10 } } },
      hockey: { Q4: { minute: "53" }, OT: { minute: "61" } },
    } as const;
    let checked = 0;
    for (const key of ["icehockey", "hockey"] as const) {
      const variant = moduleOf(key).variants[key === "icehockey" ? "iihf" : "fih-shootout"] as object;
      const rig = newLedger(key, { cfg: { ...variant, overtime: { kind: "sudden_death", minutes: 5 } } });
      const penalty = (period: string, elapsed: number) => rig.add(`${key}.suspension.start`, { by: "H", person: "H-p4", class: key === "icehockey" ? "minor" : "green", at: { period, elapsed } }).seq;
      const seqs: Record<string, number> = { pre: penalty("pre", 0) };
      rig.add("core.start", {});
      for (;;) {
        const { phase, nextAdvance } = rig.summary().detail as { phase: string; nextAdvance: string | null };
        if (phase === "SHOOTOUT") break;
        if (phase in TIMES[key]) seqs[phase] = penalty(phase, phase === "OT" ? 10 : 443);
        rig.add(`${key}.period.advance`, { to: nextAdvance });
      }
      seqs.SHOOTOUT = penalty("SHOOTOUT", 0);
      const { bySeq } = replayOf(rig, rig.events.length);
      for (const [phase, seq] of Object.entries(seqs)) {
        const { minute, periodTime } = bySeq.get(seq) ?? {};
        expect({ minute, periodTime }, `${key}, ${phase}`).toEqual({ minute: undefined, periodTime: undefined, ...(TIMES[key] as Record<string, object>)[phase] });
        checked++;
      }
    }
    expect(checked, "four phases each").toBe(8);
  });

  it("a suspension carries its minutes: the AWARDED ones over the class's, null for a rest-of-match class, none for an undeclared class", () => {
    const rig = started("hockey");
    const classes = (rig.fold().state as { cfg: { suspensions: { classes: Record<string, { minutes: number | null }> } } }).cfg.suspensions.classes;
    const at = (n: number) => ({ period: "Q1", elapsed: n });
    const awarded = rig.add("hockey.suspension.start", { by: "A", person: "A-p3", class: "yellow", minutes: 10, at: at(10) });
    const plain = rig.add("hockey.suspension.start", { by: "A", person: "A-p4", class: "green", at: at(20) });
    const red = rig.add("hockey.suspension.start", { by: "H", person: "H-p3", class: "red", at: at(30) });
    const r = replayOf(rig);
    expect(classes.yellow!.minutes, "premise: the class says 5, the scorer awarded 10").toBe(5);
    expect(r.bySeq.get(awarded.seq)?.suspensionMinutes).toBe(10);
    expect(r.bySeq.get(plain.seq)?.suspensionMinutes).toBe(classes.green!.minutes);
    expect(classes.red!.minutes, "premise: a red is rest-of-match").toBeNull();
    expect(r.bySeq.get(red.seq)).toHaveProperty("suspensionMinutes", null);
  });

  it("an event that opened a break carries the engine's kinds, each sized by the sport's own declaration — and one that opened none carries no key", () => {
    let checked = 0;
    for (const key of ["football", "hockey", "icehockey"] as const) {
      const rig = started(key);
      const plain = rig.add(
        `${key}.shot`,
        { by: "H", ...(key === "football" ? { taker: "H-p4" } : { person: "H-p4" }), outcome: "saved", at: { period: FIRST[key], elapsed: 60 } },
      );
      const whistle = endFirstPeriod(rig);
      const r = replayOf(rig);
      const kinds = engineKinds(rig, whistle.seq);
      expect(kinds.length, `${key}: premise`).toBeGreaterThan(0);
      // I-1 (batch A review): each entry names the phase the whistle CLOSED and the one it OPENED, read off the engine's own
      // folds either side of the event — so a break card titles itself from its own payload, never from the live `intermission`.
      const { closed, next } = enginePhases(rig, whistle.seq);
      expect(typeof closed, `${key}: premise: the engine's state holds a phase before the whistle`).toBe("string");
      expect(typeof next, `${key}: premise: and after it`).toBe("string");
      expect(closed, `${key}: premise: the whistle changed the phase`).not.toBe(next);
      expect(r.bySeq.get(whistle.seq)?.breaksOpened).toEqual(
        kinds.map((kind) => ({ kind, size: breakSizeOf(rig.module.naturalBreaks as never, kind), closedPhase: closed, nextPhase: next })),
      );
      expect(r.bySeq.get(plain.seq)?.breaksOpened, `${key}: no key, never []`).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the derived keys come with the cache's fold bundle too (the loader's own producer, no DB)", () => {
    const rig = started("football");
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 120 } });
    const ht = endFirstPeriod(rig);
    const bundle = foldOverlay("fx", rig.inputs(), rig.events.length);
    expect(bundle.intermission?.seq).toBe(ht.seq);
    expect(bundle.scorerIds).toHaveLength(1);
    expect(bundle.decidedSeq).toBeNull();
    expect(bundle.group1.periodPlan).toEqual(["H1", "H2"]);
    expect(bundle.group1.footballCards).toEqual({ yellow: [0, 0], second_yellow: [0, 0], red: [0, 0] });
    expect(Object.keys(bundle.derived).length, "premise: derived has entries").toBeGreaterThan(0);
  });
});
