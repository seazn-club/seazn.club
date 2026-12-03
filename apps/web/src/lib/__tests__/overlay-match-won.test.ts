// Per-sport overlay groups 1-2 G3 — `matchWonMoment`: the sport's own decision → MATCH WON, once.
//
// Two kinds of row (AGENTS.md class 1 — a fixture on both ends proves the fixture):
//   - unit rows over a hand-built `DecisionFacts`, one guard each, stated against the consumer-facing wire type;
//   - REAL-PRODUCER rows: a ledger built through the engine's own schemas (`newLedger`) → the loader's own chain, minus I/O
//     (`wireOf`: fold → `replayDerived` → window → `projectOverlayLiveData`) → the producer. The expected outcome kind is
//     the ENGINE's (`rig.fold().outcome`), and the expected deciding seq is the walk's own stop (the walk ends at the first
//     event after which `module.outcome(state)` is non-null) — never read back from the code under test.
// Empty cases first. Each sweep reports how many (sport, seed) decisions it reached; zero is a failure.
import { describe, expect, it } from "vitest";
import { OUTCOME_KINDS } from "@seazn/engine/core";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { CLOCK_GOAL_BREAK_CARDS } from "@/components/overlay/designs/clock-goal/break-cards";
import { SET_BREAK_CARDS } from "@/components/overlay/designs/set/break-cards";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { newLedger, HOME, AWAY, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { MATCH_WON_HOLD_MS, matchWonMoment, sportDecisionSeq, type DecisionFacts } from "../overlay-match-won";

const msg = (key: string) => key;
const SPORTS = Object.keys({ ...CLOCK_GOAL_BREAK_CARDS, ...SET_BREAK_CARDS });
const VARIANTS: Record<string, string | undefined> = { volleyball: "indoor", badminton: "bwf", tabletennis: "bo5", tennis: "tour", hockey: "fih-shootout", icehockey: "iihf" };
const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

const facts = (over: Partial<DecisionFacts> = {}): DecisionFacts => ({
  outcome: { kind: "win", winner: "H", loser: "A" },
  decidedSeq: 12,
  decidedType: "football.goal",
  ...over,
});
const won = (live: DecisionFacts, baselineSeq: number, departed = false) => matchWonMoment({ live, baselineSeq, departed, msg });

/** A decided-by-play ledger: the walk's own events, appended through the rig. */
function walked(sportKey: string, seed: number): LedgerRig {
  const probe = newLedger(sportKey, { variant: VARIANTS[sportKey] });
  const rig = newLedger(sportKey, { variant: VARIANTS[sportKey] });
  for (const ev of walkToDecision(sportKey, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
  return rig;
}
const outcomeKindOf = (rig: LedgerRig): string | undefined => (rig.fold().outcome as { kind?: string } | null)?.kind;

describe("the empty cases first", () => {
  it("nothing decided → none: a null outcome, an unfolded frame (decidedSeq / decidedType ABSENT, not null), a null decidedSeq", () => {
    expect(won({ outcome: null, decidedSeq: null, decidedType: null }, 0), "undecided").toBeNull();
    expect(won({ outcome: null }, 0), "no outcome, absent decided fields").toBeNull();
    expect(won({ outcome: facts().outcome }, 0), "an outcome but decidedSeq / decidedType ABSENT (an unfolded frame) reads as null").toBeNull();
    expect(won(facts({ decidedSeq: null }), 0), "a null decidedSeq").toBeNull();
    expect(won(facts({ decidedType: null }), 0), "a deciding seq with no deciding type is no proven sport decision").toBeNull();
    expect(won(facts({ decidedSeq: undefined, decidedType: undefined }), 0), "absent decided fields").toBeNull();
  });

  it("the baseline is EXCLUSIVE: decided after the mount → ONE; mounted at the deciding seq, or past it → none", () => {
    const m = won(facts(), 11);
    expect(m).toEqual({ seq: 12, kind: "matchWon", graphic: "matchWon", tone: "led", headline: "overlay.moment.matchWon", holdMs: MATCH_WON_HOLD_MS, slot: "matchWon:H" });
    expect(MATCH_WON_HOLD_MS).toBe(8_000);
    expect(won(facts(), 12), "mounted AT the deciding seq").toBeNull();
    expect(won(facts(), 13), "mounted past it").toBeNull();
    expect(won(facts(), 0), "mounted before play").not.toBeNull();
  });

  it("ledger-keyed and window-sourced: no retractBy, no source (guard v3 rule 1; decidedSeq comes from the window's replay), no score text", () => {
    const m = won(facts(), 0)!;
    expect(m).not.toHaveProperty("retractBy");
    expect(m).not.toHaveProperty("source");
    expect(m).not.toHaveProperty("line");
    expect(m.seq).toBe(12);
    expect(momentIdOf(m)).toBe("12:matchWon:H");
  });

  it("the winner is part of the id (review I-4): the same deciding seq with the OTHER winner is a different id; a win that names no winner keeps the bare id", () => {
    const home = won(facts({ outcome: { kind: "win", winner: "H", loser: "A" } }), 0)!;
    const away = won(facts({ outcome: { kind: "win", winner: "A", loser: "H" } }), 0)!;
    expect(home.seq, "premise: the same deciding seq").toBe(away.seq);
    expect(momentIdOf(home)).toBe("12:matchWon:H");
    expect(momentIdOf(away)).toBe("12:matchWon:A");
    expect(momentIdOf(home)).not.toBe(momentIdOf(away));
    // Empty cases of the winner: absent or empty names nobody, so the id stays the bare `<seq>:matchWon` (no `:undefined`).
    expect(momentIdOf(won(facts({ outcome: { kind: "win" } }), 0)!), "no winner field").toBe("12:matchWon");
    expect(momentIdOf(won(facts({ outcome: { kind: "win", winner: "" } }), 0)!), "an empty winner").toBe("12:matchWon");
  });

  it("the same wire sent again → the same id (never re-queued)", () => {
    expect(won(facts(), 0)!.seq).toBe(won({ ...facts() }, 0)!.seq);
    expect(momentIdOf(won(facts(), 0)!)).toBe(momentIdOf(won({ ...facts() }, 0)!));
  });
});

describe("only a WIN: every other outcome kind the engine declares raises nothing (counted)", () => {
  it("each of the engine's OUTCOME_KINDS: win → one; every other → none", () => {
    expect(OUTCOME_KINDS.length, "the engine declares its outcome kinds").toBeGreaterThan(1);
    let wins = 0;
    let others = 0;
    for (const kind of OUTCOME_KINDS) {
      const m = won(facts({ outcome: { kind, winner: "H", loser: "A" } }), 0);
      if (kind === "win") {
        expect(m, kind).not.toBeNull();
        wins++;
      } else {
        expect(m, `${kind} is no MATCH WON`).toBeNull();
        others++;
      }
    }
    expect(wins, "anti-vacuity: win was reached").toBe(1);
    expect(others, "anti-vacuity: the others were reached").toBe(OUTCOME_KINDS.length - 1);
  });

  it("a win carrying no kind at all is no win", () => {
    expect(won(facts({ outcome: { winner: "H" } }), 0)).toBeNull();
  });
});

describe("what is NOT a sport decision (C9)", () => {
  it("a core.forfeit decision never airs, even beside an outcome that reads win (the engine writes `award`; the type is refused as well)", () => {
    expect(won(facts({ decidedType: "core.forfeit" }), 0), "win beside core.forfeit").toBeNull();
    expect(won(facts({ decidedType: "core.forfeit", outcome: { kind: "award", winner: "H", loser: "A" } }), 0), "award beside core.forfeit").toBeNull();
    // Pair: the same facts with a sport's own decision airs, so the row above is the type's doing.
    expect(won(facts({ decidedType: "football.period" }), 0)).not.toBeNull();
  });

  it("a departed side airs nothing, and the same facts with nobody departed air", () => {
    expect(won(facts(), 0, true)).toBeNull();
    expect(won(facts(), 0, false)).not.toBeNull();
  });

  it("core.settle and core.abandon-then-settle are the ORGANISER's decision, not a forfeit: a settled win airs", () => {
    expect(won(facts({ decidedType: "core.settle" }), 0)).not.toBeNull();
    expect(sportDecisionSeq(facts({ decidedType: "core.settle" }), false)).toBe(12);
    expect(sportDecisionSeq(facts({ decidedType: "core.forfeit" }), false)).toBeNull();
  });

  it("sportDecisionSeq (group 3's matchDrawn reuses it): the seq of any outcome kind a sport decided, none when departed or undecided", () => {
    expect(sportDecisionSeq(facts({ outcome: { kind: "draw" } }), false), "a draw is a decision — the caller picks its kind").toBe(12);
    expect(sportDecisionSeq(facts({ outcome: null }), false)).toBeNull();
    expect(sportDecisionSeq(facts(), true)).toBeNull();
  });
});

describe("REAL chain — every group 1 and 2 sport: the walked decision through the loader's own pure body (counted)", () => {
  it("MATCH WON airs exactly when the ENGINE's outcome is a win, with the deciding seq as its id; mounted at that seq → none; one before → one", () => {
    const decided = new Map<string, { win: number; other: number }>();
    for (const sportKey of SPORTS) {
      const tally = { win: 0, other: 0 };
      for (const seed of SEEDS) {
        const rig = walked(sportKey, seed);
        const seq = rig.events.at(-1)!.seq;
        const wire = wireOf(rig);
        expect(wire.decidedSeq, `${sportKey} seed ${seed}: the walk ends at its decision`).toBe(seq);
        const isWin = outcomeKindOf(rig) === "win";
        const m = won(wire, seq - 1);
        if (isWin) {
          expect(m, `${sportKey} seed ${seed}`).not.toBeNull();
          expect(m!.seq).toBe(seq);
          const winner = (rig.fold().outcome as { winner?: string }).winner;
          expect(typeof winner, `${sportKey} seed ${seed}: premise: the engine's win names its winner`).toBe("string");
          expect(m).toEqual({ seq, kind: "matchWon", graphic: "matchWon", tone: "led", headline: "overlay.moment.matchWon", holdMs: MATCH_WON_HOLD_MS, slot: `matchWon:${winner}` });
          tally.win++;
        } else {
          expect(m, `${sportKey} seed ${seed}: ${outcomeKindOf(rig)} is no MATCH WON`).toBeNull();
          tally.other++;
        }
        expect(won(wire, seq), `${sportKey} seed ${seed}: mounted at the decision`).toBeNull();
      }
      decided.set(sportKey, tally);
    }
    for (const [sportKey, t] of decided) expect(t.win, `anti-vacuity: ${sportKey} reached a decided win`).toBeGreaterThan(0);
    expect([...decided.values()].reduce((n, t) => n + t.win + t.other, 0), "decisions checked").toBe(SPORTS.length * SEEDS.length);
    expect(decided.get("football")!.other, "anti-vacuity: football's walk reaches a DRAW, which airs nothing").toBeGreaterThan(0);
  });

  it("the shoot-out win (hockey, ice hockey): the outcome's method is the kicks and the moment carries no score text", () => {
    let shootouts = 0;
    for (const sportKey of ["hockey", "icehockey"]) {
      for (const seed of SEEDS) {
        const rig = walked(sportKey, seed);
        const o = rig.fold().outcome as { kind: string; method?: string };
        if (o.method !== "shootout") continue;
        const seq = rig.events.at(-1)!.seq;
        const m = won(wireOf(rig), seq - 1);
        const winner = (rig.fold().outcome as { winner?: string }).winner;
        expect(m, `${sportKey} seed ${seed}`).toEqual({ seq, kind: "matchWon", graphic: "matchWon", tone: "led", headline: "overlay.moment.matchWon", holdMs: MATCH_WON_HOLD_MS, slot: `matchWon:${winner}` });
        shootouts++;
      }
    }
    expect(shootouts, "anti-vacuity: a shoot-out decision was reached").toBeGreaterThan(0);
  });

  it("undone and decided again (M14): mounted DECIDED, the deciding event voided, decided again → ONE, on the new seq; a mount-boolean keying would have said none", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      for (const seed of SEEDS) {
        const rig = walked(sportKey, seed);
        if (outcomeKindOf(rig) !== "win") continue;
        const deciding = rig.events.at(-1)!;
        const mounted = wireOf(rig);
        const mountTip = mounted.lastSeq!;
        expect(won(mounted, mountTip), `${sportKey} seed ${seed}: mounted decided → none`).toBeNull();
        rig.voidOf(deciding);
        const undone = wireOf(rig);
        expect(rig.fold().outcome, `${sportKey}: premise, the void un-decides it`).toBeNull();
        expect(undone.decidedSeq ?? null, `${sportKey}: premise, no deciding seq`).toBeNull();
        expect(won(undone, mountTip), `${sportKey} seed ${seed}: the undo retracts it`).toBeNull();
        const again = rig.add(deciding.type, deciding.payload);
        expect(outcomeKindOf(rig), `${sportKey}: premise, the same event decides it again`).toBe("win");
        const redone = won(wireOf(rig), mountTip);
        expect(redone, `${sportKey} seed ${seed}: decided again`).not.toBeNull();
        expect(redone!.seq, "on the NEW seq — a redo is a new row").toBe(again.seq);
        expect(again.seq).toBeGreaterThan(deciding.seq);
        checked++;
        break; // one decided win per sport is the sequence; the sweep above carries the breadth
      }
    }
    expect(checked, "every sport's undo-and-redo was driven").toBe(SPORTS.length);
  });

  it("a CORRECTED deciding event keeps the original's id (R56): the replacement's seq is never the moment's", () => {
    let checked = 0;
    for (const sportKey of ["football", "hockey", "icehockey"]) {
      for (const seed of SEEDS) {
        const rig = walked(sportKey, seed);
        if (outcomeKindOf(rig) !== "win") continue;
        const deciding = rig.events.at(-1)!;
        const before = won(wireOf(rig), 0)!;
        rig.voidOf(deciding);
        const replacement = rig.add(deciding.type, deciding.payload, { replaces: deciding.id });
        const wire = wireOf(rig);
        expect(outcomeKindOf(rig), `${sportKey}: premise, the Correct decides it again`).toBe("win");
        expect(replacement.seq).toBeGreaterThan(deciding.seq);
        const after = won(wire, 0)!;
        expect(after.seq, `${sportKey}: the replacement answers the ORIGINAL's seq`).toBe(before.seq);
        expect(after.seq).toBe(deciding.seq);
        // A page that mounted past the original (before the Correct) stages nothing for its correction.
        expect(won(wire, deciding.seq), `${sportKey}: mounted past the original`).toBeNull();
        checked++;
        break;
      }
    }
    expect(checked, "football, hockey and ice hockey were driven").toBe(3);
  });
});

describe("REAL chain — the decisions that are NOT a win by play (every sport, counted)", () => {
  /** A fresh ledger with one scoring-neutral start so a forfeit is a stoppage after the match began, or before. */
  const forfeitWire = (sportKey: string, opts: { played: boolean; reason: "walkover" | "retired" }) => {
    const rig = newLedger(sportKey, { variant: VARIANTS[sportKey] });
    if (opts.played) {
      const probe = newLedger(sportKey, { variant: VARIANTS[sportKey] });
      const walk = walkToDecision(sportKey, probe.module, probe.cfg, probe.lineups, 3);
      // Play a few events of a real walk (it stops at the decision, so stop one short of it).
      for (const ev of walk.slice(0, Math.max(1, Math.min(4, walk.length - 1)))) rig.add(ev.type, ev.payload);
    }
    const f = rig.add("core.forfeit", { by: "A", reason: opts.reason });
    return { rig, f, wire: wireOf(rig) };
  };

  it("a walkover (nothing played) and a retirement (after play): the decision is core.forfeit and nothing airs — in every sport", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      for (const [played, reason] of [[false, "walkover"], [true, "retired"]] as const) {
        const { rig, f, wire } = forfeitWire(sportKey, { played, reason });
        expect(outcomeKindOf(rig), `${sportKey} ${reason}: premise, the engine reads an award`).toBe("award");
        expect(wire.decidedType, `${sportKey} ${reason}: premise, the deciding event is the forfeit`).toBe("core.forfeit");
        expect(wire.decidedSeq).toBe(f.seq);
        expect(won(wire, 0), `${sportKey} ${reason}`).toBeNull();
        checked++;
      }
    }
    expect(checked, "(sport, kind) forfeits driven").toBe(SPORTS.length * 2);
  });

  it("a WITHDRAWAL over a held level result: the deciding event stays the whistle (not core.forfeit), so only the outcome KIND (award) refuses it", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: "A", scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    rig.add("core.forfeit", { by: "A", reason: "withdrew" });
    const wire = wireOf(rig);
    expect(wire.outcome, "premise: the engine reads the withdrawal as an award").toMatchObject({ kind: "award", reason: "withdrew" });
    expect(wire.decidedType, "premise: the deciding event is the level whistle").toBe("football.period");
    expect(wire.decidedSeq).toBe(ft.seq);
    expect(won(wire, ft.seq - 1), "no side flagged departed: the KIND alone refuses it").toBeNull();
    expect(won(wire, ft.seq - 1, true), "and a departed side refuses it too").toBeNull();
  });
});

describe("REAL chain — a settled draw keys on the OUTCOME KIND, not only decidedSeq (the carried review finding)", () => {
  const level = () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const start = rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: "A", scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const ft = rig.add("football.period", { phase: "FT" });
    return { rig, ft, start };
  };
  const settle = (rig: LedgerRig, winner: string = HOME) => rig.add("core.settle", { winner, method: "organiser" });

  it("the draw at the whistle airs NOTHING; the organiser's settle turns it into a win and it airs ONCE, on the whistle's seq", () => {
    const { rig, ft, start } = level();
    const draw = wireOf(rig);
    expect(draw.outcome, "premise: 1-1 at full time is a level result").toMatchObject({ kind: "draw" });
    expect(draw.decidedSeq).toBe(ft.seq);
    expect(won(draw, start.seq), "a draw is no win — keying on decidedSeq alone would air it here").toBeNull();
    const s = settle(rig);
    const settled = wireOf(rig);
    expect(settled.outcome, "premise: the engine now reads a settled win").toMatchObject({ kind: "win", method: "settled_organiser" });
    expect(settled.decidedSeq, "premise: the deciding seq did not move (the first non-null outcome)").toBe(ft.seq);
    expect(s.seq).toBeGreaterThan(ft.seq);
    const m = won(settled, start.seq);
    expect(m, "mounted before the whistle: one").not.toBeNull();
    expect(m!.seq).toBe(ft.seq);
    expect(momentIdOf(m!)).toBe(`${ft.seq}:matchWon:${HOME}`);
  });

  it("KNOWN LIMIT, pinned: a page mounted AFTER the whistle and BEFORE the settle stages nothing for the settle (no wire field names the settle)", () => {
    const { rig, ft } = level();
    // Mounted between the whistle and the settle: the mount tip is the whistle's seq.
    const mountTip = wireOf(rig).lastSeq!;
    expect(mountTip).toBe(ft.seq);
    settle(rig);
    expect(won(wireOf(rig), mountTip), "mounted on the draw: the settled win's seq is the whistle's, at the tip").toBeNull();
  });

  it("a settle undone and redone to the OTHER winner airs a SECOND MATCH WON (review I-4); the SAME winner again is the id already aired", () => {
    const { rig, ft, start } = level();
    const s1 = settle(rig, HOME);
    const first = won(wireOf(rig), start.seq)!;
    expect(momentIdOf(first)).toBe(`${ft.seq}:matchWon:${HOME}`);
    // Undo: the draw again, nothing airs (the card is retracted by the wire, not by an id).
    rig.voidOf(s1);
    const undone = wireOf(rig);
    expect(undone.outcome, "premise: undone, the draw stands").toMatchObject({ kind: "draw" });
    expect(won(undone, start.seq), "the undo of the settle retracts it").toBeNull();
    // Redone to the OTHER side: same whistle seq, a different winner, a different id.
    const s2 = settle(rig, AWAY);
    const other = won(wireOf(rig), start.seq)!;
    expect(wireOf(rig).outcome, "premise: the engine reads the other side's win").toMatchObject({ kind: "win", winner: AWAY });
    expect(other.seq, "the same deciding seq (the whistle's)").toBe(first.seq);
    expect(momentIdOf(other), "a second, distinct id").toBe(`${ft.seq}:matchWon:${AWAY}`);
    expect(momentIdOf(other)).not.toBe(momentIdOf(first));
    // Undone and redone to the SAME winner (AWAY again): the id the queue has already aired, so nothing new.
    rig.voidOf(s2);
    settle(rig, AWAY);
    const same = won(wireOf(rig), start.seq)!;
    expect(momentIdOf(same), "same winner again: the very id already aired").toBe(momentIdOf(other));
  });

  it("abandon, then settle: the abandon decides nothing and airs nothing; the settle is the deciding event and airs ONCE; its undo retracts", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const abandon = rig.add("core.abandon", { reason: "floodlights failed" });
    const abandoned = wireOf(rig);
    expect(abandoned.outcome ?? null, "premise: an abandonment alone decides nothing").toBeNull();
    expect(won(abandoned, 0)).toBeNull();
    const s = settle(rig);
    const settled = wireOf(rig);
    expect(settled.decidedSeq, "premise: the settle is the deciding event").toBe(s.seq);
    expect(settled.decidedType).toBe("core.settle");
    const m = won(settled, abandon.seq);
    expect(m, "an organiser's settle of an abandoned match is a decision, not a forfeit").not.toBeNull();
    expect(m!.seq).toBe(s.seq);
    expect(won(settled, s.seq), "mounted at the settle").toBeNull();
    rig.voidOf(s);
    expect(won(wireOf(rig), abandon.seq), "undo of the settle").toBeNull();
  });
});

describe("REAL chain — a Correct of a PLAIN win's deciding event (owner ruled 2026-12-02)", () => {
  // OWNER RULED 2026-12-02: a winner-flipping Correct re-airs MATCH WON; this supersedes plan G5c R58 for MATCH WON (the plan row
  // is amended in G5c). The id carries the winner (G3 I-4), and a Correct of the DECIDING event keeps the deciding seq (the
  // correction ROOT's, R56) while the winner flips — so the corrected result is a NEW id and the old card names the wrong winner.
  // A Correct that keeps the winner keeps the id (the card is the same moment, so the same face).
  //
  // Why ice hockey's overtime goal: the engine refuses ANY append after a decision ("match outcome already decided"), so a
  // Correct of an EARLIER event (football's goal after the full-time whistle) cannot be written at all. The winner can flip only
  // when the corrected event is the deciding one — here a sudden-death goal, replaced by the other side's.
  const plain = () => {
    const rig = newLedger("icehockey", { variant: "iihf" });
    rig.add("core.start", {});
    const start = rig.add("icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });
    for (let i = 0; i < 3; i++) rig.add("icehockey.period.advance", { to: (rig.summary().detail as { nextAdvance: string }).nextAdvance });
    const goal = rig.add("icehockey.goal", { by: HOME, person: "H-p4", at: { period: "OT", elapsed: 60 } });
    return { rig, goal, start };
  };
  const correctGoal = (rig: LedgerRig, goal: { id: string }, payload: Record<string, unknown>) => {
    rig.voidOf(goal as never);
    return rig.add("icehockey.goal", payload, { replaces: goal.id });
  };

  it("a Correct that FLIPS the winner airs a second MATCH WON for the new winner (a new id on the same deciding seq)", () => {
    const { rig, goal, start } = plain();
    expect(wireOf(rig).outcome, "premise: home won in overtime").toMatchObject({ kind: "win", winner: HOME, method: "extra_time" });
    const first = won(wireOf(rig), start.seq)!;
    expect(momentIdOf(first)).toBe(`${goal.seq}:matchWon:${HOME}`);
    correctGoal(rig, goal, { by: AWAY, person: "A-p4", at: { period: "OT", elapsed: 60 } });
    const flipped = wireOf(rig);
    expect(flipped.outcome, "premise: the engine reads the corrected result, the other side's win").toMatchObject({ kind: "win", winner: AWAY });
    expect(flipped.decidedSeq, "premise: the deciding seq is the ROOT's — the replacement's own seq is later").toBe(goal.seq);
    const second = won(flipped, start.seq)!;
    expect(second, "the corrected winner is raised").not.toBeNull();
    expect(second.seq, "the same deciding seq").toBe(first.seq);
    expect(momentIdOf(second), "a different id from the first card").toBe(`${goal.seq}:matchWon:${AWAY}`);
    expect(momentIdOf(second)).not.toBe(momentIdOf(first));
    // The old card is no longer among what the page is handed, so a card still on air is retracted by the stage's own "no longer
    // incoming" read — proved through the queue in overlay-stage-group1-producers.
  });

  it("a Correct that KEEPS the winner (the scorer named, not the side) keeps the id: nothing airs twice", () => {
    const { rig, goal, start } = plain();
    const before = won(wireOf(rig), start.seq)!;
    correctGoal(rig, goal, { by: HOME, person: "H-p5", at: { period: "OT", elapsed: 60 } });
    const after = wireOf(rig);
    expect(after.outcome, "premise: still home's win").toMatchObject({ kind: "win", winner: HOME });
    expect(after.decidedSeq).toBe(goal.seq);
    const kept = won(after, start.seq)!;
    expect(momentIdOf(kept)).toBe(momentIdOf(before));
    expect(momentIdOf(kept)).toBe(`${goal.seq}:matchWon:${HOME}`);
  });

  it("the Correct of an EARLIER event after the decision cannot be written at all (the engine refuses it): no flip is reachable that way", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    expect(wireOf(rig).outcome, "premise: a decided 1-0").toMatchObject({ kind: "win", winner: HOME });
    rig.voidOf(goal);
    expect(() => rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 100 } }, { replaces: goal.id })).toThrow(/already decided/);
  });
});

describe("the wire's decided fields, read as the type declares them", () => {
  it("OverlayLiveData's decidedSeq / decidedType are optional: a frame with neither stages nothing, whatever its outcome", () => {
    const live: Pick<OverlayLiveData, "outcome" | "decidedSeq" | "decidedType"> = { outcome: { kind: "win", winner: "H" } };
    expect(won(live, 0)).toBeNull();
  });
});
