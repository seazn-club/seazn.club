// Per-sport overlay group 3, H1 — `matchDrawnMoment`: a sport's own drawn decision → DRAW, once. G3's `matchWonMoment` contract for
// `outcome.kind === "draw"` (review C1; groups review M14), keyed on the DECIDING seq.
//
// Two kinds of row (AGENTS.md class 1 — a fixture on both ends proves the fixture):
//   - unit rows over a hand-built `DecisionFacts`, one guard each, stated against the consumer-facing wire type;
//   - REAL-PRODUCER rows: a ledger the engine's own walk decided (`decidedLedger`: `walkToDecision` → `newLedger`, written
//     through the module's schemas and the write path's strict gate) → the loader's own pure body, minus I/O (`wireOf`) → the
//     producer. The outcome kind and the deciding seq are the ENGINE's (`rig.fold().outcome`; the walk's last event), never read
//     back from the code under test.
// Empty cases first. Each sweep reports how many (sport, ledger) it reached; zero is a failure.
import { describe, expect, it } from "vitest";
import { CORE_EVENT_SCHEMAS, OUTCOME_KINDS } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { INITIAL, momentIdOf, momentQueueReducer as reduce, type MomentQueueState } from "@/components/overlay/moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "@/components/overlay/moment-timing";
import { designFor } from "@/components/overlay/designs";
import { QueueDrive, holdCount } from "@/components/overlay/__tests__/_queue-drive";
import { fellBackSnapshot } from "@/components/overlay/__tests__/_reads";
import { decidedLedger, stagedEnd } from "@/components/overlay/__tests__/_decided";
import { HOME, AWAY, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { stageRead } from "../overlay-incoming";
import { MATCH_WON_HOLD_MS, matchWonMoment, type DecisionFacts } from "../overlay-match-won";
import { matchDrawnMoment } from "../overlay-match-drawn";

const msg = (key: string) => key;
const SPORTS = builtinModules.map((m) => m.key);

const facts = (over: Partial<DecisionFacts> = {}): DecisionFacts => ({
  outcome: { kind: "draw" },
  decidedSeq: 12,
  decidedType: "football.period",
  ...over,
});
const drawn = (live: DecisionFacts, baselineSeq: number, departed = false) => matchDrawnMoment({ live, baselineSeq, departed, msg });
const outcomeKindOf = (rig: LedgerRig): string | undefined => (rig.fold().outcome as { kind?: string } | null)?.kind;

describe("the empty cases first", () => {
  it("nothing decided → none: a null outcome, an unfolded frame (decidedSeq / decidedType ABSENT, not null), a null decidedSeq", () => {
    expect(drawn({ outcome: null, decidedSeq: null, decidedType: null }, 0), "undecided").toBeNull();
    expect(drawn({ outcome: null }, 0), "no outcome, absent decided fields").toBeNull();
    expect(drawn({ outcome: facts().outcome }, 0), "an outcome but decidedSeq / decidedType ABSENT (an unfolded frame) reads as null").toBeNull();
    expect(drawn(facts({ decidedSeq: null }), 0), "a null decidedSeq").toBeNull();
    expect(drawn(facts({ decidedType: null }), 0), "a deciding seq with no deciding type is no proven sport decision").toBeNull();
    expect(drawn(facts({ decidedSeq: undefined, decidedType: undefined }), 0), "absent decided fields").toBeNull();
  });

  it("the baseline is EXCLUSIVE: decided after the mount → ONE; mounted at the deciding seq, or past it → none", () => {
    const m = drawn(facts(), 11);
    expect(m).toEqual({ seq: 12, kind: "matchDrawn", graphic: "matchDrawn", tone: "caution", headline: "overlay.moment.draw", holdMs: MATCH_WON_HOLD_MS });
    expect(MATCH_WON_HOLD_MS, "the decisive card's own dwell, never the slab default").toBe(8_000);
    expect(drawn(facts(), 12), "mounted AT the deciding seq").toBeNull();
    expect(drawn(facts(), 13), "mounted past it").toBeNull();
    expect(drawn(facts(), 0), "mounted before play").not.toBeNull();
  });

  it("ledger-keyed and window-sourced (guard v3 rule 1): no retractBy, no source, no slot, no score text; the id is the deciding seq plus its kind", () => {
    const m = drawn(facts(), 0)!;
    expect(m).not.toHaveProperty("retractBy");
    expect(m).not.toHaveProperty("source");
    expect(m, "a draw names no winner, so the id carries none").not.toHaveProperty("slot");
    expect(m).not.toHaveProperty("line");
    expect(momentIdOf(m)).toBe("12:matchDrawn");
  });

  it("the same wire sent again → the same id (never re-queued)", () => {
    expect(momentIdOf(drawn(facts(), 0)!)).toBe(momentIdOf(drawn({ ...facts() }, 0)!));
  });
});

describe("only a DRAW: every other outcome kind the engine declares raises nothing (counted)", () => {
  it("each of the engine's OUTCOME_KINDS: draw → one; every other → none", () => {
    expect(OUTCOME_KINDS.length, "the engine declares its outcome kinds").toBeGreaterThan(1);
    let draws = 0;
    let others = 0;
    for (const kind of OUTCOME_KINDS) {
      const m = drawn(facts({ outcome: { kind, winner: "H", loser: "A" } }), 0);
      if (kind === "draw") {
        expect(m, kind).not.toBeNull();
        draws++;
      } else {
        expect(m, `${kind} is no DRAW`).toBeNull();
        others++;
      }
    }
    expect(draws, "anti-vacuity: draw was reached").toBe(1);
    expect(others, "anti-vacuity: the others were reached").toBe(OUTCOME_KINDS.length - 1);
  });

  it("an outcome carrying no kind at all is no draw", () => {
    expect(drawn(facts({ outcome: {} }), 0)).toBeNull();
  });

  it("MATCH WON and DRAW never both fire for one decision: over every outcome kind, at most one producer answers", () => {
    let checked = 0;
    for (const kind of OUTCOME_KINDS) {
      const live = facts({ outcome: { kind, winner: "H", loser: "A" } });
      const both = [matchWonMoment({ live, baselineSeq: 0, departed: false, msg }), drawn(live, 0)].filter((m) => m !== null);
      expect(both.length, kind).toBeLessThanOrEqual(1);
      checked++;
    }
    expect(checked).toBe(OUTCOME_KINDS.length);
  });
});

describe("what is NOT a sport decision (P20, C1's third defect)", () => {
  it("a draw decided by ANY core.* event never airs: the engine's own core event types, each refused; a sport event on the same facts airs (the pair)", () => {
    const coreTypes = Object.keys(CORE_EVENT_SCHEMAS);
    expect(coreTypes.length, "the engine declares its core event types").toBeGreaterThan(5);
    for (const type of coreTypes) expect(drawn(facts({ decidedType: type }), 0), `${type} decides no DRAW`).toBeNull();
    expect(drawn(facts({ decidedType: "football.period" }), 0), "the pair: the same facts under a sport event").not.toBeNull();
    expect(drawn(facts({ decidedType: "carrom.board.summary" }), 0), "any sport's own event").not.toBeNull();
  });

  it("a departed side airs nothing, and the same facts with nobody departed air", () => {
    expect(drawn(facts(), 0, true)).toBeNull();
    expect(drawn(facts(), 0, false)).not.toBeNull();
  });
});

describe("REAL chain — every registry sport the engine's walk can draw: the decision through the loader's own pure body (counted)", () => {
  const drawable = SPORTS.filter((k) => decidedLedger(k, "draw") !== null);

  it("the registry has sports that draw by play and sports that do not (so the rows below prove something)", () => {
    expect(drawable.length, "anti-vacuity: some sport draws by play").toBeGreaterThan(2);
    expect(drawable.length, "and some never do (tennis, volleyball, …)").toBeLessThan(SPORTS.length);
  });

  it("DRAW airs exactly when the ENGINE's outcome is a draw, with the deciding seq as its id; mounted at that seq → none; one before → one", () => {
    let draws = 0;
    let wins = 0;
    for (const sportKey of SPORTS) {
      const win = decidedLedger(sportKey, "win");
      if (win !== null) {
        const wire = wireOf(win.rig);
        expect(win.outcome.kind, `${sportKey}: premise, the engine reads a win`).toBe("win");
        expect(drawn(wire, win.deciding.seq - 1), `${sportKey}: a WIN is no DRAW`).toBeNull();
        wins++;
      }
      const draw = decidedLedger(sportKey, "draw");
      if (draw === null) continue;
      const wire = wireOf(draw.rig);
      const seq = draw.deciding.seq;
      expect(outcomeKindOf(draw.rig), `${sportKey}: premise, the engine reads a draw`).toBe("draw");
      expect(wire.decidedSeq, `${sportKey}: the walk ends at its decision`).toBe(seq);
      const m = drawn(wire, seq - 1);
      expect(m, `${sportKey}`).toEqual({ seq, kind: "matchDrawn", graphic: "matchDrawn", tone: "caution", headline: "overlay.moment.draw", holdMs: MATCH_WON_HOLD_MS });
      expect(momentIdOf(m!)).toBe(`${seq}:matchDrawn`);
      expect(drawn(wire, seq), `${sportKey}: mounted at the decision`).toBeNull();
      expect(drawn(wire, seq + 1), `${sportKey}: mounted past it`).toBeNull();
      expect(matchWonMoment({ live: wire, baselineSeq: seq - 1, departed: false, msg }), `${sportKey}: a draw is no MATCH WON`).toBeNull();
      draws++;
    }
    expect(draws, "draws reached").toBe(drawable.length);
    expect(wins, "wins reached: every registry sport wins by play").toBe(SPORTS.length);
  });

  it("undone and decided again (M14): mounted DECIDED, the deciding event voided, decided again → ONE, on the new seq; a mount-boolean keying would have said none", () => {
    let checked = 0;
    for (const sportKey of drawable) {
      const { rig, deciding } = decidedLedger(sportKey, "draw")!;
      const mounted = wireOf(rig);
      const mountTip = mounted.lastSeq!;
      expect(drawn(mounted, mountTip), `${sportKey}: mounted decided → none`).toBeNull();
      rig.voidOf(deciding);
      const undone = wireOf(rig);
      expect(rig.fold().outcome, `${sportKey}: premise, the void un-decides it`).toBeNull();
      expect(undone.decidedSeq ?? null, `${sportKey}: premise, no deciding seq`).toBeNull();
      expect(drawn(undone, mountTip), `${sportKey}: the undo retracts it`).toBeNull();
      const again = rig.add(deciding.type, deciding.payload);
      expect(outcomeKindOf(rig), `${sportKey}: premise, the same event decides it again`).toBe("draw");
      const redone = drawn(wireOf(rig), mountTip);
      expect(redone, `${sportKey}: decided again`).not.toBeNull();
      expect(redone!.seq, "on the NEW seq — a redo is a new row").toBe(again.seq);
      expect(again.seq).toBeGreaterThan(deciding.seq);
      checked++;
    }
    expect(checked, "every drawable sport's undo-and-redo was driven").toBe(drawable.length);
  });

  it("a LATER core.* append on the decided fixture (a note, a finalize) moves lastSeq and never decidedSeq: the same id, never re-queued (C1's first defect)", () => {
    let checked = 0;
    for (const sportKey of drawable) {
      const { rig, deciding } = decidedLedger(sportKey, "draw")!;
      const before = drawn(wireOf(rig), 0)!;
      const tip = wireOf(rig).lastSeq!;
      rig.add("core.note", { text: "a scorer's note" });
      const after = wireOf(rig);
      expect(after.lastSeq, `${sportKey}: premise, the append moved the tip`).toBeGreaterThan(tip);
      expect(after.decidedSeq, `${sportKey}: the deciding seq did not move`).toBe(deciding.seq);
      expect(momentIdOf(drawn(after, 0)!), `${sportKey}: the same id`).toBe(momentIdOf(before));
      // A page that mounted at the earlier tip stages the decision once; a page mounted AFTER the note stages nothing.
      expect(drawn(after, tip), `${sportKey}: mounted on the decision`).toBeNull();
      checked++;
    }
    expect(checked).toBe(drawable.length);
  });

  it("a CORRECTED deciding event keeps the original's id (R56): the replacement's seq is never the moment's; a take back + re-record is a new id", () => {
    let checked = 0;
    for (const sportKey of drawable) {
      const corrected = decidedLedger(sportKey, "draw")!;
      const { rig, deciding } = corrected;
      const before = drawn(wireOf(rig), 0)!;
      rig.voidOf(deciding);
      const replacement = rig.add(deciding.type, deciding.payload, { replaces: deciding.id });
      const wire = wireOf(rig);
      expect(outcomeKindOf(rig), `${sportKey}: premise, the Correct decides it again`).toBe("draw");
      expect(replacement.seq).toBeGreaterThan(deciding.seq);
      const after = drawn(wire, 0)!;
      expect(after.seq, `${sportKey}: the replacement answers the ORIGINAL's seq`).toBe(before.seq);
      expect(after.seq).toBe(deciding.seq);
      expect(momentIdOf(after)).toBe(`${deciding.seq}:matchDrawn`);
      // A page that mounted past the original (before the Correct) stages nothing for its correction.
      expect(drawn(wire, deciding.seq), `${sportKey}: mounted past the original`).toBeNull();
      // The pair: the same event taken back and re-recorded with NO link is a new row, so a new id.
      const redo = decidedLedger(sportKey, "draw")!;
      redo.rig.voidOf(redo.deciding);
      const again = redo.rig.add(redo.deciding.type, redo.deciding.payload);
      expect(momentIdOf(drawn(wireOf(redo.rig), 0)!), `${sportKey}: unlinked re-record`).toBe(`${again.seq}:matchDrawn`);
      checked++;
    }
    expect(checked).toBe(drawable.length);
  });
});

describe("REAL chain — the decisions that are NOT a draw by play (counted)", () => {
  /** A cfg valid under the module's own schema that takes the shared abandon (P20): carrom needs `tieBoard: "draw"`, generic `allowDraws`. */
  const SHARE: Readonly<Record<string, Record<string, unknown>>> = {
    carrom: { ...((SIM_CONFIGS.carrom ?? {}) as object), tieBoard: "draw", abandonPolicy: "share" },
    generic: { ...((SIM_CONFIGS.generic ?? {}) as object), allowDraws: true, abandonPolicy: "share" },
  };

  it("a shared abandon (carrom, generic): the engine reads a DRAW decided by core.abandon, and no DRAW airs; the pair — the same wire under a sport's deciding type — would", () => {
    let checked = 0;
    for (const [sportKey, cfg] of Object.entries(SHARE)) {
      const rig = newLedger(sportKey, { cfg });
      rig.add("core.start", {});
      const abandon = rig.add("core.abandon", { reason: "rain" });
      const wire = wireOf(rig);
      expect(outcomeKindOf(rig), `${sportKey}: premise, the engine shares the points as a draw`).toBe("draw");
      expect(wire.decidedType, `${sportKey}: premise, the deciding event is the abandon`).toBe("core.abandon");
      expect(wire.decidedSeq).toBe(abandon.seq);
      expect(drawn(wire, 0), `${sportKey}: a shared abandon never airs DRAW`).toBeNull();
      expect(drawn({ ...wire, decidedType: `${sportKey}.result` }, 0), `${sportKey}: only the deciding type stands between it and a DRAW`).not.toBeNull();
      checked++;
    }
    expect(checked, "carrom and generic").toBe(Object.keys(SHARE).length);
  });

  /** A forfeit before play (a walkover) or after a few events of a real walk (a retirement): the engine writes both as an `award`. */
  const forfeitWire = (sportKey: string, played: boolean, reason: "walkover" | "retired") => {
    const rig = newLedger(sportKey, {});
    if (played) {
      const won = decidedLedger(sportKey, "win")!;
      // A few events of the real walk, stopping short of its decision. Generic's walk IS its decision (one result card), so its
      // "play" is the start and the running tally's own action (W4: a point for home), the one event generic has before a result.
      if (won.rig.events.length < 2) {
        rig.add("core.start", {});
        rig.add("generic.score", { by: HOME, points: 1 });
      }
      else for (const ev of won.rig.events.slice(0, Math.min(4, won.rig.events.length - 1))) rig.add(ev.type, ev.payload);
      expect(outcomeKindOf(rig), `${sportKey}: premise, the match is mid-play`).toBeUndefined();
    }
    const f = rig.add("core.forfeit", { by: "A", reason });
    return { rig, f, wire: wireOf(rig) };
  };

  it("a forfeit (a walkover before play, a retirement after) is an award decided by core.forfeit: no DRAW, in every sport", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      for (const [played, reason] of [[false, "walkover"], [true, "retired"]] as const) {
        const { rig, f, wire } = forfeitWire(sportKey, played, reason);
        expect(outcomeKindOf(rig), `${sportKey} ${reason}: premise, the engine reads an award`).toBe("award");
        expect(wire.decidedType, `${sportKey} ${reason}: premise, the deciding event is the forfeit`).toBe("core.forfeit");
        expect(wire.decidedSeq).toBe(f.seq);
        expect(drawn(wire, 0), `${sportKey} ${reason}`).toBeNull();
        checked++;
      }
    }
    expect(checked, "(sport, kind) forfeits driven").toBe(SPORTS.length * 2);
  });

  it("a WITHDRAWAL over a held LEVEL result: the deciding event stays the whistle (a sport event), so only the outcome KIND (award) refuses it", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    expect(drawn(wireOf(rig), ft.seq - 1), "premise: before the withdrawal the level whistle IS a DRAW").not.toBeNull();
    rig.add("core.forfeit", { by: "A", reason: "withdrew" });
    const wire = wireOf(rig);
    expect(wire.outcome, "premise: the engine reads the withdrawal as an award").toMatchObject({ kind: "award", reason: "withdrew" });
    expect(wire.decidedType, "premise: the deciding event is the level whistle").toBe("football.period");
    expect(wire.decidedSeq).toBe(ft.seq);
    expect(drawn(wire, ft.seq - 1), "no side flagged departed: the KIND alone refuses it").toBeNull();
    expect(drawn(wire, ft.seq - 1, true), "and a departed side refuses it too").toBeNull();
  });

  it("a SETTLED draw (the organiser names a winner over a level result): the outcome turns win, decidedSeq stays the whistle — no DRAW once it is settled", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    expect(drawn(wireOf(rig), ft.seq - 1)).not.toBeNull();
    rig.add("core.settle", { winner: HOME, method: "organiser" });
    const wire = wireOf(rig);
    expect(outcomeKindOf(rig), "premise: a settlement outranks the module's draw").toBe("win");
    expect(wire.decidedSeq, "premise: the deciding seq stays the whistle's").toBe(ft.seq);
    expect(drawn(wire, ft.seq - 1), "a settled draw is a win now: the KIND refuses DRAW").toBeNull();
  });
});

describe("REAL chain — a Correct of the deciding event that changes its KIND (win ↔ draw)", () => {
  // The pad offers a Correct only on a PARTIAL row (`canAmendRow`, `isPartialDockAnswer`): a dock chip ADDS an attribution (a method on
  // a result, a person on a score), and no chip turns a win into a draw. So this is reachable by the API door only (`POST` a replacement
  // with `replaces_event_id`), which the engine accepts — chess is the one registry sport whose deciding event is a recorded result a
  // replacement can flip, because the result event itself carries the winner. Every other sport's deciding event is a whistle, a point or
  // a board that cannot change the verdict by being replaced with itself: named and counted below, never forced.
  //
  // WHAT SHIPS (a decision this task took; it differs from the plan's R58 row for MATCH WON ↔ DRAW — see the handback): the two
  // producers are different MOMENT IDS on one deciding seq (`S:matchWon:<winner>` / `S:matchDrawn`), the same shape as G3's winner flip
  // (owner 2026-12-02: a corrected result that never reaches the screen is worse than a second card). The root seq is stable, so only
  // the kind moves the id.
  const chess = () => {
    const rig = newLedger("boardgame", { variant: "classical" });
    rig.add("core.start", {});
    rig.add("boardgame.pairing", { white: "H", homePerson: "H-p1", awayPerson: "A-p1", board: 1 });
    return rig;
  };

  it("chess: a win corrected to a draw — the deciding seq stays the ROOT's, MATCH WON gives way to DRAW; and back", () => {
    const rig = chess();
    const win = rig.add("boardgame.result", { winner: "H", method: "checkmate", moves: 31 });
    expect(outcomeKindOf(rig), "premise: a win").toBe("win");
    const wonWire = wireOf(rig);
    const first = matchWonMoment({ live: wonWire, baselineSeq: 0, departed: false, msg })!;
    expect(drawn(wonWire, 0), "a win airs no DRAW").toBeNull();
    rig.voidOf(win);
    const draw = rig.add("boardgame.result", { method: "agreement", moves: 31 }, { replaces: win.id });
    expect(outcomeKindOf(rig), "premise: the engine reads the corrected result, a draw").toBe("draw");
    const drawWire = wireOf(rig);
    expect(drawWire.decidedSeq, "the deciding seq is the ROOT's — the replacement's own seq is later").toBe(win.seq);
    expect(draw.seq).toBeGreaterThan(win.seq);
    const second = drawn(drawWire, 0)!;
    expect(second.seq, "the same deciding seq").toBe(first.seq);
    expect(momentIdOf(second)).toBe(`${win.seq}:matchDrawn`);
    expect(momentIdOf(second), "a different id from MATCH WON's").not.toBe(momentIdOf(first));
    expect(matchWonMoment({ live: drawWire, baselineSeq: 0, departed: false, msg }), "the draw airs no MATCH WON").toBeNull();
    // A page that mounted past the original (before the Correct) stages the corrected verdict once.
    expect(drawn(drawWire, win.seq), "mounted at the original").toBeNull();
  });

  it("every other registry sport: its deciding event cannot flip kind by being replaced with itself (counted, named — not forced)", () => {
    let unreachable = 0;
    for (const sportKey of SPORTS.filter((k) => k !== "boardgame")) {
      const draw = decidedLedger(sportKey, "draw");
      const win = decidedLedger(sportKey, "win")!;
      // The same event, corrected, decides the same kind: the engine's own fold says so.
      for (const side of [draw, win]) {
        if (side === null) continue;
        const { rig, deciding, outcome } = side;
        rig.voidOf(deciding);
        rig.add(deciding.type, deciding.payload, { replaces: deciding.id });
        expect(outcomeKindOf(rig), `${sportKey}: a Correct of ${deciding.type} keeps the kind`).toBe(outcome.kind);
      }
      unreachable++;
    }
    expect(unreachable, "every sport but chess").toBe(SPORTS.length - 1);
  });
});

describe("R40, unit half — through the REAL queue reducer, on the reads `stageRead` builds from the SAME snapshots (DRAW is LEDGER-keyed)", () => {
  const F = OVERLAY_MOMENT_FOLD_MS;
  const H = OVERLAY_MOMENT_HOLD_MS;
  const T = { foldMs: F, holdMs: H };
  const design = { ...designFor("football"), outcomeMoments: ["matchWon", "matchDrawn"] as const };

  /** Football to a level full time; `mounted` is the wire one event before the whistle, `decided` the whistle's. */
  function level() {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.period", { phase: "HT" });
    const mounted = wireOf(rig);
    const ft = rig.add("football.period", { phase: "FT" });
    return { rig, ft, mounted, decided: wireOf(rig), tip: mounted.lastSeq! };
  }
  /** One read, the way the hook dispatches it: a `sync` of the list with its read, then an `enqueue` of the list. */
  function read(d: QueueDrive, wire: OverlayLiveData, tip: number, now: number): void {
    const live = stagedEnd("football", design, wire, tip);
    expect(live.every((m) => m.kind === "matchDrawn"), "premise: the only outcome moment staged is DRAW").toBe(true);
    d.step({ type: "sync", live, read: stageRead(wire, "football"), now, ...T });
    d.step({ type: "enqueue", moments: live, now, ...T, breakOrder: design.breakOrder });
  }

  it("drawn → on air → the deciding event voided → pulled and kept in `seen` (rule 1); re-drawn at a new seq → a new id, airs once", () => {
    const { rig, ft, mounted, decided, tip } = level();
    const id = `${ft.seq}:matchDrawn`;
    const d = new QueueDrive(INITIAL, 0);
    read(d, mounted, tip, 0);
    expect(d.state.current, "nothing before the whistle").toBeNull();
    read(d, decided, tip, 10);
    d.fire(F, H); // folded in → hold
    expect(d.state.current && momentIdOf(d.state.current), "premise: DRAW is on air").toBe(id);
    expect(d.state.phase).toBe("hold");
    rig.voidOf(ft);
    const undone = wireOf(rig);
    expect(undone.decidedSeq ?? null, "premise: the void un-decides it").toBeNull();
    read(d, undone, tip, d.now + 100);
    expect(d.state.phase, "pulled: it folds out").toBe("out");
    expect(d.state.seen, "a LEDGER id is never forgotten (rule 1)").toContain(id);
    d.runOut(F, H);
    const again = rig.add("football.period", { phase: "FT" });
    read(d, wireOf(rig), tip, d.now + 100);
    d.runOut(F, H);
    expect(d.holds, "the undone id aired once and the redone id once, under its own id").toEqual([id, `${again.seq}:matchDrawn`]);
    expect(holdCount(d, id)).toBe(1);
    // A re-sent window changes nothing.
    read(d, wireOf(rig), tip, d.now + 100);
    d.runOut(F, H);
    expect(d.holds.length, "nothing replays").toBe(2);
  });

  it("a read whose window fell back while DRAW is on air does not pull it (rule 3); the pair — a KNOWN read that omits it — does", () => {
    const { decided, tip } = level();
    const id = `${decided.decidedSeq}:matchDrawn`;
    const drive = (known: boolean) => {
      const d = new QueueDrive(INITIAL, 0);
      read(d, decided, tip, 0);
      d.fire(F, H);
      expect(d.state.current && momentIdOf(d.state.current), "premise: on air").toBe(id);
      // The replay's facts are gone from a window fallback (`decidedSeq` / `decidedType` absent), so the list no longer holds the id.
      const gone: OverlayLiveData = { ...decided, decidedSeq: undefined, decidedType: undefined, outcome: null };
      const snap: OverlayLiveData = known ? gone : { ...fellBackSnapshot(decided, ["window"]), decidedSeq: undefined, decidedType: undefined, outcome: null };
      expect(stageRead(snap, "football").known.window, `premise: the window is ${known ? "known" : "unknown"}`).toBe(known);
      read(d, snap, tip, 100);
      return d;
    };
    expect(drive(false).state.phase, "a window fallback pulls nothing: it holds").toBe("hold");
    expect(drive(true).state.phase, "a known window that omits it pulls it").toBe("out");
  });

  it("no void: DRAW holds its full MATCH_WON_HOLD_MS (the positive pair), uncompressed", () => {
    const { decided, tip } = level();
    const d = new QueueDrive(INITIAL, 0);
    read(d, decided, tip, 0);
    d.runOut(F, H);
    const a = d.airings.at(-1)!;
    expect(a.id).toBe(`${decided.decidedSeq}:matchDrawn`);
    expect(a.outAt! - a.holdAt!, "held in full").toBe(MATCH_WON_HOLD_MS);
  });

  it("the stage's `momentQueueReducer` is the real one (the rows above run on it, not a copy)", () => {
    expect(typeof reduce, "the reducer the hook runs").toBe("function");
    const state: MomentQueueState = INITIAL;
    expect(reduce(state, { type: "flush" }), "an idle flush is the same state").toBe(state);
  });
});

// The outcome FAMILY's flip-back (H1 follow-up, recommended by the controller from the known limit this task reported): the queue forgets
// the OTHER outcome ids of a decision seq when it accepts a new one, so a Correct chain that returns to a kind the page already aired
// (win -> draw -> win, draw -> win -> draw) airs the standing verdict instead of leaving the viewer's last card on the wrong one. Driven
// through the REAL producers (`stagedEnd` = `stageIncoming`) on a REAL chess ledger Corrected through `replaces`, and the real reducer.
describe("the outcome family flips back through the real reducer: win -> draw -> win, and draw -> win -> draw", () => {
  const F = OVERLAY_MOMENT_FOLD_MS;
  const H = OVERLAY_MOMENT_HOLD_MS;
  const T = { foldMs: F, holdMs: H };
  const both = { ...designFor("boardgame"), outcomeMoments: ["matchWon", "matchDrawn"] as const };

  /** Chess with its pairing recorded; the mount's tip is the pairing's seq, so the result is decided AFTER the mount. */
  const chessLedger = () => {
    const rig = newLedger("boardgame", { variant: "classical" });
    rig.add("core.start", {});
    const pairing = rig.add("boardgame.pairing", { white: "H", homePerson: "H-p1", awayPerson: "A-p1", board: 1 });
    return { rig, tip: pairing.seq };
  };
  const winPayload = { winner: "H", method: "checkmate", moves: 31 };
  const drawPayload = { method: "agreement", moves: 31 };
  /** The Correct: void the standing result and record its replacement, linked by `replaces`. */
  const correct = (rig: LedgerRig, standing: { id: string; seq: number }, payload: Record<string, unknown>) => {
    rig.voidOf(standing as never);
    return rig.add("boardgame.result", payload, { replaces: standing.id });
  };
  /** One read, the way the hook dispatches it: a `sync` of the list with its read, then an `enqueue` of the list. */
  function read(d: QueueDrive, wire: OverlayLiveData, tip: number): string[] {
    const live = stagedEnd("boardgame", both, wire, tip);
    d.step({ type: "sync", live, read: stageRead(wire, "boardgame"), now: d.now + 100, ...T });
    d.step({ type: "enqueue", moments: live, now: d.now, ...T, breakOrder: both.breakOrder });
    return live.map(momentIdOf);
  }

  it("win -> draw -> win: each verdict airs, and the flip BACK to the first airs again (it was the id `seen` held)", () => {
    const { rig, tip } = chessLedger();
    const first = rig.add("boardgame.result", winPayload);
    const d = new QueueDrive(INITIAL, 0);
    const root = first.seq;
    expect(read(d, wireOf(rig), tip), "premise: the win is staged").toEqual([`${root}:matchWon:H`]);
    d.fire(F, H); // on air, holding
    const draw = correct(rig, first, drawPayload);
    expect(read(d, wireOf(rig), tip), "the Correct to a draw: DRAW, on the ROOT's seq").toEqual([`${root}:matchDrawn`]);
    expect(draw.seq, "premise: the replacement is a later seq").toBeGreaterThan(root);
    d.runOut(F, H);
    const back = correct(rig, draw, winPayload);
    expect(back.seq).toBeGreaterThan(draw.seq);
    expect(read(d, wireOf(rig), tip), "back to the win: the same MATCH WON id as the first").toEqual([`${root}:matchWon:H`]);
    d.runOut(F, H);
    expect(d.holds, "the win aired, the draw aired, and the win aired AGAIN: the viewer's last card names the standing verdict").toEqual([
      `${root}:matchWon:H`,
      `${root}:matchDrawn`,
      `${root}:matchWon:H`,
    ]);
    // A re-sent window changes nothing: no verdict replays.
    read(d, wireOf(rig), tip);
    d.runOut(F, H);
    expect(d.holds.length, "nothing replays").toBe(3);
  });

  it("draw -> win -> draw: the DRAW airs again when the verdict returns to it", () => {
    const { rig, tip } = chessLedger();
    const first = rig.add("boardgame.result", drawPayload);
    const d = new QueueDrive(INITIAL, 0);
    const root = first.seq;
    expect(read(d, wireOf(rig), tip), "premise: the draw is staged").toEqual([`${root}:matchDrawn`]);
    d.runOut(F, H);
    const win = correct(rig, first, winPayload);
    expect(read(d, wireOf(rig), tip)).toEqual([`${root}:matchWon:H`]);
    d.runOut(F, H);
    correct(rig, win, drawPayload);
    expect(read(d, wireOf(rig), tip)).toEqual([`${root}:matchDrawn`]);
    d.runOut(F, H);
    expect(d.holds).toEqual([`${root}:matchDrawn`, `${root}:matchWon:H`, `${root}:matchDrawn`]);
  });

  it("only THAT decision's outcome ids are forgotten: another decision seq's ids stay seen (the scope of the rule)", () => {
    const d = new QueueDrive(INITIAL, 0);
    const card = (seq: number, kind: "matchWon" | "matchDrawn") =>
      kind === "matchWon"
        ? matchWonMoment({ live: { outcome: { kind: "win", winner: "H" }, decidedSeq: seq, decidedType: "football.period" }, baselineSeq: 0, departed: false, msg })!
        : matchDrawnMoment({ live: { outcome: { kind: "draw" }, decidedSeq: seq, decidedType: "football.period" }, baselineSeq: 0, departed: false, msg })!;
    d.step({ type: "discard", moments: [card(9, "matchWon")] });
    d.step({ type: "discard", moments: [card(3, "matchWon")] });
    d.step({ type: "discard", moments: [card(3, "matchDrawn")] });
    expect(d.state.seen, "seq 3's win id was forgotten when its draw was accepted; seq 9's stays; the draw is seen").toEqual(["9:matchWon:H", "3:matchDrawn"]);
  });
});
