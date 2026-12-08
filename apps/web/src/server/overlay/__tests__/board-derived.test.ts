// Per-sport overlay group 3 H2 (R18) — the per-event hook (`DERIVED_BY_SPORT`) and chess's `derived.resultHeadline`.
//
// The headline a chess result leaves ("1 — 0", "½ — ½") is the engine's own `summary().headline`; it is carried PER EVENT
// because a page-global headline moves on (a later withdrawal over a held draw rewrites it) while the slab that announces the
// result is about THAT event. Every expected value below is the engine's: its fold of the ledger up to and including the
// event, summarised by `summaryOf`. The inputs are real ledgers (`newLedger`: schema-parsed payloads, strict fold) and the
// engine's own seeded generator (`walkToDecision`), replayed by the REAL `replayDerived`.
//
// Anti-vacuity: every sweep counts the items it checked; zero is a failure. Empty case first.
import { describe, expect, it } from "vitest";
import { foldMatch, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { DERIVED_BY_SPORT, chessDerivedAt, derivedHookOf } from "../board-derived";
import { correctionRootOf, replayDerived } from "../recent";
import { walkToDecision } from "../gallery-snapshots";
import { AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";
import { PERSON_LEDGERS } from "./_ledgers";
import { wireOf } from "./_wire";

/** The loader's own call: `rootOf` over the WHOLE ledger (R56), the void-resolved stream as `active`. */
const replayOf = (rig: LedgerRig) =>
  replayDerived({
    sportKey: rig.key,
    module: rig.module,
    cfg: rig.cfg,
    lineups: rig.lineups,
    active: rig.fold().active,
    rootOf: correctionRootOf(rig.events),
  });

/** The engine's headline after the event at `seq`: ITS fold of the (void-resolved) ledger through that event. */
function engineHeadlineAfter(rig: LedgerRig, seq: number): string {
  const through = rig.fold().active.filter((e) => e.seq <= seq) as EventEnvelope[];
  const state = foldMatch(rig.module as never, rig.cfg as never, rig.lineups, through);
  return summaryOf(rig.module, { state: state as never, settlement: null, levelWithdrawal: null, timeCall: null }).headline;
}

describe("DERIVED_BY_SPORT — the table, and the empty case first", () => {
  it("EMPTY CASE: a sport with no hook, and an event that is no chess result, derive nothing", () => {
    expect(Object.hasOwn(DERIVED_BY_SPORT, "boardgame"), "chess has a hook").toBe(true);
    // Every other registry sport answers no `resultHeadline` on any event of its person ledger, through the real replay.
    let checked = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "boardgame")) {
      const build = PERSON_LEDGERS[m.key];
      expect(build, `premise: a ledger for ${m.key}`).toBeDefined();
      const rig = build!().rig;
      const replay = replayOf(rig);
      expect(replay.complete, `premise: ${m.key} replayed whole`).toBe(true);
      for (const derived of replay.bySeq.values()) {
        expect("resultHeadline" in derived, `${m.key}: no resultHeadline`).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: some sport carries derived facts at all").toBeGreaterThan(0);
  });

  it("`chessDerivedAt` answers `{}` for every chess event that is not a result", () => {
    const rig = newLedger("boardgame", { variant: "classical" });
    const start = rig.add("core.start", {});
    const pairing = rig.add("boardgame.pairing", { white: HOME, board: 2 });
    const summary = rig.summary();
    let checked = 0;
    for (const ev of [start, pairing]) {
      expect(chessDerivedAt({ ev, before: {}, after: {}, summary }), ev.type).toEqual({});
      checked++;
    }
    // A tie-break event is not a result either.
    const tb = newLedger("boardgame", { cfg: { tiebreak: true } });
    tb.add("core.start", {});
    tb.add("boardgame.result", { winner: null, method: "agreement" });
    const tiebreak = tb.add("boardgame.tiebreak", { rung: "rapid", winner: HOME });
    expect(chessDerivedAt({ ev: tiebreak, before: {}, after: {}, summary: tb.summary() })).toEqual({});
    checked++;
    expect(checked).toBe(3);
  });

  it("the LOOKUP answers the table's own sports and nothing from the prototype chain (`derivedHookOf`, the function the replay calls)", () => {
    // A plain index would answer `Object` for "constructor" and the replay would `Object.assign` the hook's input into `derived`.
    let checked = 0;
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(derivedHookOf(key), key).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(5);
    expect(derivedHookOf("boardgame"), "the positive pair: chess has its hook").toBe(chessDerivedAt);
    // Every sport of the registry that is neither chess nor carrom (H3's) has none: the table holds exactly those two.
    let others = 0;
    for (const m of builtinModules.filter((mod) => mod.key !== "boardgame" && mod.key !== "carrom")) {
      expect(derivedHookOf(m.key), m.key).toBeUndefined();
      others++;
    }
    expect(others, "anti-vacuity: the other sports were checked").toBe(builtinModules.length - 2);
    expect(Object.keys(DERIVED_BY_SPORT).sort(), "the table's own sports").toEqual(["boardgame", "carrom"]);
  });
});

describe("chess `resultHeadline` — the engine's own headline after THIS event", () => {
  it("a result's headline is the engine's: a win 1 — 0, a loss 0 — 1, a draw ½ — ½ (the cases differ, so the sides and the draw cannot be confused)", () => {
    const seen = new Set<string>();
    let checked = 0;
    for (const result of [
      { winner: HOME, method: "checkmate" },
      { winner: AWAY, method: "resign" },
      { winner: null, method: "agreement" },
    ]) {
      const rig = newLedger("boardgame", { variant: "classical" });
      rig.add("core.start", {});
      const ev = rig.add("boardgame.result", result);
      const headline = replayOf(rig).bySeq.get(ev.seq)?.resultHeadline;
      expect(headline, JSON.stringify(result)).toBe(engineHeadlineAfter(rig, ev.seq));
      expect(headline, "premise: decided, not the undecided `vs`").not.toBe("vs");
      seen.add(headline!);
      checked++;
    }
    expect(seen.size, "the three results read three different headlines").toBe(3);
    expect(checked).toBe(3);
  });

  it("over the engine's seeded generator ledgers (bracket and not): every result event's headline equals the engine's fold through it — counted", () => {
    let results = 0;
    let ledgers = 0;
    const kinds = new Set<string>();
    for (const cfgOver of [{}, { tiebreak: true }]) {
      const sportModule = builtinModules.find((m) => m.key === "boardgame")!;
      const probe = newLedger("boardgame", { cfg: { ...(SIM_CONFIGS.boardgame as object), ...cfgOver } });
      for (let seed = 1; seed <= 24; seed++) {
        let played: { type: string; payload: unknown }[];
        try {
          played = walkToDecision("boardgame", sportModule, probe.cfg, probe.lineups, seed);
        } catch {
          continue; // a seed that never decides is not a candidate
        }
        const rig = newLedger("boardgame", { cfg: { ...(SIM_CONFIGS.boardgame as object), ...cfgOver } });
        for (const e of played) rig.add(e.type, e.payload);
        ledgers++;
        const replay = replayOf(rig);
        expect(replay.complete, `seed ${seed}: replayed whole`).toBe(true);
        for (const e of rig.fold().active) {
          const derived = replay.bySeq.get(e.seq);
          if (e.type !== "boardgame.result") {
            expect(derived?.resultHeadline, `seed ${seed} seq ${e.seq} ${e.type}`).toBeUndefined();
            continue;
          }
          expect(derived?.resultHeadline, `seed ${seed} seq ${e.seq}`).toBe(engineHeadlineAfter(rig, e.seq));
          kinds.add(derived!.resultHeadline!);
          results++;
        }
      }
    }
    expect(ledgers, "anti-vacuity: ledgers walked").toBeGreaterThan(0);
    expect(results, "anti-vacuity: result events checked").toBeGreaterThan(0);
    // The walk reaches both a decisive and a drawn game, so the equality above is not one headline repeated.
    expect(kinds.size, `the generator's results read at least two headlines (${[...kinds].join(", ")})`).toBeGreaterThanOrEqual(2);
  });

  it("a drawn result sent to the tie-break: the headline is the engine's after the RESULT, and the tie-break event carries none", () => {
    const rig = newLedger("boardgame", { cfg: { tiebreak: true } });
    rig.add("core.start", {});
    const drawn = rig.add("boardgame.result", { winner: null, method: "agreement" });
    const tiebreak = rig.add("boardgame.tiebreak", { rung: "rapid", winner: HOME, score: "1½–½" });
    const replay = replayOf(rig);
    expect(replay.bySeq.get(drawn.seq)?.resultHeadline).toBe(engineHeadlineAfter(rig, drawn.seq));
    expect(replay.bySeq.get(drawn.seq)?.resultHeadline, "premise: a level game reads as a draw").not.toBe("vs");
    expect(replay.bySeq.get(tiebreak.seq)?.resultHeadline).toBeUndefined();
  });

  it("EVENT-ACCURATE: a drawn result later overtaken by a withdrawal keeps ITS OWN headline; the page-global (final) headline has moved on", () => {
    const rig = newLedger("boardgame", { variant: "classical" });
    rig.add("core.start", {});
    const drawn = rig.add("boardgame.result", { winner: null, method: "agreement" });
    // The withdrawal the kernel admits over a held level result (W2b PF-1): the RESULT becomes the award, so the fold's final
    // summary no longer reads the drawn game's headline.
    rig.add("core.forfeit", { by: AWAY, reason: "withdrew" });
    const atResult = engineHeadlineAfter(rig, drawn.seq);
    const finalHeadline = (rig.fold().summary as { headline: string }).headline;
    expect(finalHeadline, "premise: the final headline is not the result's own").not.toBe(atResult);
    expect(replayOf(rig).bySeq.get(drawn.seq)?.resultHeadline).toBe(atResult);
    // And through the loader's own chain: the wire's page-global headline is the final one, the event's is its own.
    const wire = wireOf(rig);
    expect(wire.summary?.headline).toBe(finalHeadline);
    expect(wire.recent?.find((e) => e.seq === drawn.seq)?.derived?.resultHeadline).toBe(atResult);
  });

  it("a result outside the recent window carries nothing: the hook runs only for window events (the replay's own rule)", () => {
    const rig = newLedger("boardgame", { cfg: { tiebreak: true } });
    rig.add("core.start", {});
    const drawn = rig.add("boardgame.result", { winner: null, method: "agreement" });
    const wide = replayOf(rig);
    expect(wide.bySeq.get(drawn.seq)?.resultHeadline, "premise: in the window").toEqual(expect.any(String));
    const narrow = replayDerived({
      sportKey: rig.key,
      module: rig.module,
      cfg: rig.cfg,
      lineups: rig.lineups,
      active: rig.fold().active,
      window: 1,
      rootOf: correctionRootOf(rig.events),
    });
    // With a window of ONE module event, the drawn result is the only window event: still carried. Add a tie-break after it and it ages out.
    expect(narrow.bySeq.get(drawn.seq)?.resultHeadline).toEqual(expect.any(String));
    rig.add("boardgame.tiebreak", { rung: "rapid", winner: AWAY });
    const aged = replayDerived({
      sportKey: rig.key,
      module: rig.module,
      cfg: rig.cfg,
      lineups: rig.lineups,
      active: rig.fold().active,
      window: 1,
      rootOf: correctionRootOf(rig.events),
    });
    expect(aged.bySeq.get(drawn.seq)?.resultHeadline).toBeUndefined();
  });
});
