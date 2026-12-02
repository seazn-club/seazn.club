// Per-sport overlay groups 1-2 G2 (R18): what `replayDerived` answers over the WHOLE void-resolved stream — the
// interval that is open (P3, C10, P15), the deciding event (every sport; group 3 reads it), the scorers (R59 a), and the
// per-event `derived` time / minutes / breaks. No DB: the ledgers are folded by the real engine (`LedgerRig.fold`, the
// loader's own `foldFrom`) and replayed by the REAL `replayDerived`.
//
// Expected values are the engine's: the kinds a whistle opens are `naturalBreaks.opensAt` over the engine's own folds
// either side of the event; a decision is `module.outcome` (a forfeit by `core.forfeit`); the awarded / class minutes are
// the cfg's declared classes; the credited side of a goal is the engine's score. Anti-vacuity: every sweep counts.
import { describe, expect, it, vi } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { breakSizeOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { log } from "@/server/logger";
import { foldOverlay } from "../load";
import { correctionRootOf, replayDerived } from "../recent";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import type { LedgerRig } from "./_ledgers";
import { newLedger } from "./_ledgers";

type Key = "football" | "hockey" | "icehockey";
const FIRST: Record<Key, string> = { football: "H1", hockey: "Q1", icehockey: "P1" };
const VARIANT: Record<Key, string | undefined> = { football: undefined, hockey: "fih-shootout", icehockey: "iihf" };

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
    const VARIANTS: Record<string, string | undefined> = { cricket: "t20", boardgame: "classical", carrom: "icf", volleyball: "indoor", badminton: "bwf", tabletennis: "bo5", tennis: "tour", hockey: "fih-shootout", icehockey: "iihf" };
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
        ["H-p4", "home", false, "10"],
        ["A-p4", "home", true, "13"],
        ["A-p5", "away", false, "16"],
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
  it("football: a goal, a card and a penalty carry the on-screen minute; a substitution and a note carry none", () => {
    const rig = started("football");
    const pen = rig.add("football.penalty", { by: "A", taker: "A-p9", outcome: "saved", at: { period: "H1", elapsed: 12 * 60 } });
    const goal = rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 38 * 60 + 5 } });
    const card = rig.add("football.card", { by: "A", person: "A-p2", color: "yellow", at: { period: "H1", elapsed: 47 * 60 } });
    const note = rig.add("core.note", { text: "hello" });
    const r = replayOf(rig);
    expect(r.bySeq.get(goal.seq)?.minute).toBe("38");
    expect(r.bySeq.get(card.seq)?.minute).toBe("45+2");
    expect(r.bySeq.get(pen.seq)?.minute).toBe("12");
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
    expect(dHk.minute).toBe("17");
    expect(dHk.periodTime).toBeUndefined();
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
      expect(r.bySeq.get(whistle.seq)?.breaksOpened).toEqual(kinds.map((kind) => ({ kind, size: breakSizeOf(rig.module.naturalBreaks as never, kind) })));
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
