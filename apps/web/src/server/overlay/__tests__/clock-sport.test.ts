// Per-sport overlay groups 1-2 G2 (R18): the pure readers of `clock-sport.ts` — the group 1 (football, hockey, ice hockey)
// facts the engine holds and the wire lacked. No DB: every ledger is folded by the REAL engine (`LedgerRig.fold`, the
// loader's own `foldFrom`), and every expected value is the engine's own declaration or the rulebook's number, never the
// reader's own output:
//   - the plan is the module's `playPhases`; a minute is the Laws' (football 45+2, FIH's cumulative quarters);
//   - cards are tallied off the LEDGER's own payloads; PIM equals the module's own `standingsDelta(...).metrics.pim`;
//   - attempts are the module's own `ruleKeys` / cfg declaration; the order of kickers is the engine's reader.
// Anti-vacuity: every sweep counts what it checked and a zero fails.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import {
  atOf,
  clockAsOfOf,
  footballCardsOf,
  isGroup1,
  isOwnGoal,
  minuteOf,
  nameScorers,
  nameShootout,
  penaltyMinutesOf,
  periodPlanOf,
  periodTimeOf,
  scorerOfGoal,
  scorerPersonIdsIn,
  shootoutIdsOf,
  shootoutPersonIdsIn,
  suspensionMinutesOf,
  type ScorerIds,
} from "../clock-sport";
import type { LedgerRig } from "./_ledgers";
import { moduleOf, newLedger } from "./_ledgers";

const GROUP1 = ["football", "hockey", "icehockey"] as const;
const stateOf = (rig: LedgerRig) => rig.fold().state as { cfg: unknown };

/** football: Start + the clock; hockey / ice hockey likewise. */
function started(key: (typeof GROUP1)[number], opts: { variant?: string; cfg?: unknown } = {}): LedgerRig {
  const rig = newLedger(key, opts);
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: key === "football" ? "H1" : key === "hockey" ? "Q1" : "P1", elapsed: 0 } });
  return rig;
}

/** Advance a period-kernel ledger by the ENGINE's own `nextAdvance` until `phase` is reached. */
function advanceTo(rig: LedgerRig, key: "hockey" | "icehockey", phase: string): void {
  for (let i = 0; i < 12; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance: string | null };
    if (d.phase === phase) return;
    if (d.nextAdvance === null) throw new Error(`premise: ${key} cannot reach ${phase} (stuck in ${d.phase})`);
    rig.add(`${key}.period.advance`, { to: d.nextAdvance });
  }
  throw new Error(`premise: ${key} did not reach ${phase}`);
}

describe("group 1 membership", () => {
  it("is exactly football, hockey and ice hockey — and every one is a registered sport", () => {
    const registry = new Set(builtinModules.map((m) => m.key));
    for (const key of GROUP1) expect(registry.has(key), `${key} is registered`).toBe(true);
    expect(builtinModules.filter((m) => isGroup1(m.key)).map((m) => m.key).sort()).toEqual([...GROUP1].sort());
  });
});

describe("periodPlanOf — the module's own play periods", () => {
  it("every other registry sport has no plan (the empty case first)", () => {
    let checked = 0;
    for (const m of builtinModules) {
      if (isGroup1(m.key)) continue;
      expect(periodPlanOf(m, {}), `${m.key}: no plan off group 1`).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(builtinModules.length - GROUP1.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("is the engine's playPhases minus `pre` and `SHOOTOUT`, for every variant of the three sports", () => {
    let checked = 0;
    for (const key of GROUP1) {
      const mod = moduleOf(key);
      for (const variant of Object.keys(mod.variants as object)) {
        const rig = newLedger(key, { variant });
        rig.add("core.start", {});
        const cfg = stateOf(rig).cfg;
        const declared = (mod as unknown as { playPhases(c: unknown): string[] }).playPhases(cfg);
        expect(declared, `premise: ${key}/${variant} declares pre and a plan`).toContain("pre");
        const plan = periodPlanOf(mod, cfg);
        expect(plan, `${key}/${variant}`).toEqual(declared.filter((p) => p !== "pre" && p !== "SHOOTOUT"));
        expect(plan!.length).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(9);
  });

  it("the rulebook's plans: football halves (mini-soccer: the engine's own H1 + quarters), FIH quarters, IIHF periods + sudden-death OT", () => {
    const of = (key: (typeof GROUP1)[number], variant: string) => {
      const rig = newLedger(key, { variant });
      rig.add("core.start", {});
      return periodPlanOf(moduleOf(key), stateOf(rig).cfg);
    };
    expect(of("football", "11-a-side")).toEqual(["H1", "H2"]);
    expect(of("hockey", "fih-shootout")).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(of("icehockey", "iihf")).toEqual(["P1", "P2", "P3", "OT"]);
    // No overtime in the recreational variant: the plan ends at P3 (a plan with an OT it never plays would draw a ghost period).
    expect(of("icehockey", "recreational")).toEqual(["P1", "P2", "P3"]);
  });

  it("an undefined cfg has no plan", () => {
    expect(periodPlanOf(moduleOf("hockey"), undefined)).toBeUndefined();
  });
});

describe("minuteOf / periodTimeOf — the event's own time (R33, R39)", () => {
  const football = () => {
    const rig = started("football");
    return { state: rig.fold().state, plan: ["H1", "H2"] as const };
  };

  it("football: the minute being played, as the pad says it — 23:10 is 24, 47:05 is 45+3, the second half starts in 46", () => {
    const { state, plan } = football();
    const at = (period: string, elapsed: number) => minuteOf("football", state, { period, elapsed }, plan);
    expect(at("H1", 0)).toBe("1");
    expect(at("H1", 23 * 60 + 10)).toBe("24");
    expect(at("H1", 45 * 60)).toBe("45+1");
    expect(at("H1", 47 * 60 + 5)).toBe("45+3");
    expect(at("H2", 0)).toBe("46");
    expect(at("H2", 10 * 60)).toBe("56");
    expect(at("H2", 45 * 60 + 90)).toBe("90+2");
  });

  it("football: a period the match time does not know has no minute (never a guessed one)", () => {
    const { state, plan } = football();
    expect(minuteOf("football", state, { period: "ET_H1", elapsed: 10 }, plan)).toBeNull();
    expect(minuteOf("football", state, { period: "nonsense", elapsed: 10 }, plan)).toBeNull();
  });

  it("football: every quarter of a quartered variant reads its own minute (mini-soccer plays H1, Q2..Q4)", () => {
    const rig = newLedger("football", { variant: "mini-soccer" });
    rig.add("core.start", {});
    const state = rig.fold().state;
    const plan = periodPlanOf(rig.module, stateOf(rig).cfg)!;
    expect(plan.length).toBe(4);
    // 4 × 10 minutes: each period opens where the previous one ended.
    const minutes = plan.map((period) => minuteOf("football", state, { period, elapsed: 0 }, plan));
    expect(minutes).toEqual(["1", "11", "21", "31"]);
  });

  it("hockey: the CUMULATIVE minute being played over the plan's periods (FIH 4 × 15), the overrun capped at the period", () => {
    const rig = started("hockey", { variant: "fih-shootout" });
    const state = rig.fold().state;
    const plan = periodPlanOf(rig.module, stateOf(rig).cfg)!;
    const at = (period: string, elapsed: number) => minuteOf("hockey", state, { period, elapsed }, plan);
    expect(at("Q1", 300)).toBe("6");
    expect(at("Q2", 490)).toBe("24");
    expect(at("Q4", 0)).toBe("46");
    // 17:00 into a 15-minute quarter: the minute is the quarter's last, not the next quarter's first.
    expect(at("Q1", 17 * 60)).toBe("15");
    expect(at("Q3", 17 * 60)).toBe("45");
    // A period the plan does not hold (this variant has no overtime) has no minute.
    expect(at("OT", 60)).toBeNull();
  });

  it("hockey: an overtime period adds all four regulation quarters (4 × 15 + the overtime's own minutes)", () => {
    const rig = started("hockey", { variant: "fih-shootout" });
    const base = rig.cfg as Record<string, unknown>;
    const ot = newLedger("hockey", { cfg: { ...base, overtime: { kind: "sudden_death", minutes: 5 } } });
    ot.add("core.start", {});
    const plan = periodPlanOf(ot.module, stateOf(ot).cfg)!;
    expect(plan.slice(0, 4)).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(plan.length, "premise: the cfg's overtime reached the plan").toBeGreaterThan(4);
    const first = plan[4]!;
    expect(minuteOf("hockey", ot.fold().state, { period: first, elapsed: 120 }, plan)).toBe(String(60 + 3));
  });

  it("ice hockey: no minute — the event's own `at` is its time (`periodTimeOf`), period and seconds as recorded", () => {
    const rig = started("icehockey", { variant: "iihf" });
    const plan = periodPlanOf(rig.module, stateOf(rig).cfg)!;
    expect(minuteOf("icehockey", rig.fold().state, { period: "P2", elapsed: 443 }, plan)).toBeNull();
    expect(periodTimeOf("icehockey", { period: "P2", elapsed: 443 })).toEqual({ period: "P2", elapsed: 443 });
  });

  it("another sport has neither: no minute, no period time", () => {
    for (const key of ["badminton", "cricket", "tennis"]) {
      expect(minuteOf(key, {}, { period: "H1", elapsed: 10 }, undefined)).toBeNull();
      expect(periodTimeOf(key, { period: "H1", elapsed: 10 })).toBeUndefined();
    }
  });

  it("`atOf` reads a stamp and refuses a malformed one", () => {
    expect(atOf({ at: { period: "H1", elapsed: 12 } })).toEqual({ period: "H1", elapsed: 12 });
    for (const bad of [undefined, null, {}, { at: null }, { at: { period: "H1" } }, { at: { period: 1, elapsed: 2 } }, { at: { period: "H1", elapsed: Number.NaN } }]) {
      expect(atOf(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe("footballCardsOf — read off the folded state (the summary's detail omits cards, P4)", () => {
  it("before any card: all zeros, never absent", () => {
    const rig = started("football");
    expect(footballCardsOf("football", rig.fold())).toEqual({ yellow: [0, 0], second_yellow: [0, 0], red: [0, 0] });
  });

  it("another sport has none", () => {
    for (const key of ["hockey", "icehockey", "cricket"]) expect(footballCardsOf(key, { state: {} })).toBeUndefined();
  });

  it("tallies each colour per side — the expected count is read off the ledger's own payloads", () => {
    const rig = started("football");
    // The stamps only ever move forward (the write path refuses a stamp before the newest accepted one).
    let elapsed = 0;
    const card = (by: "H" | "A", color: string, n: number) =>
      rig.add("football.card", { by, person: `${by}-p${n}`, color, at: { period: "H1", elapsed: (elapsed += 100) } });
    card("A", "yellow", 2);
    card("H", "yellow", 3);
    card("A", "yellow", 4);
    card("A", "second_yellow", 2);
    card("H", "red", 5);
    const expected = { yellow: [0, 0], second_yellow: [0, 0], red: [0, 0] } as Record<string, [number, number]>;
    for (const e of rig.events) {
      if (e.type !== "football.card") continue;
      const p = e.payload as { by: "H" | "A"; color: string };
      expected[p.color]![p.by === "H" ? 0 : 1]++;
    }
    expect(expected.yellow, "premise: the ledger holds three yellows").toEqual([1, 2]);
    expect(footballCardsOf("football", rig.fold())).toEqual(expected);
  });

  it("an undone card is not counted (the fold reads the void-resolved ledger)", () => {
    const rig = started("football");
    const yellow = rig.add("football.card", { by: "A", person: "A-p2", color: "yellow", at: { period: "H1", elapsed: 100 } });
    expect(footballCardsOf("football", rig.fold())!.yellow).toEqual([0, 1]);
    rig.voidOf(yellow);
    expect(footballCardsOf("football", rig.fold())!.yellow).toEqual([0, 0]);
  });
});

describe("penaltyMinutesOf — PIM per side (I7)", () => {
  it("football and a state with no suspension table have none; a table with no card is zeros", () => {
    const rig = started("football");
    expect(penaltyMinutesOf(rig.fold().state)).toBeUndefined();
    expect(penaltyMinutesOf({ cardLog: [], cfg: { suspensions: null } })).toBeUndefined();
    expect(penaltyMinutesOf(null)).toBeUndefined();
    const hockey = started("hockey", { variant: "fih-shootout" });
    expect(penaltyMinutesOf(hockey.fold().state)).toEqual([0, 0]);
  });

  it("equals the module's own standingsDelta metrics.pim — and a card's AWARDED minutes are not its PIM", () => {
    let checked = 0;
    for (const key of ["hockey", "icehockey"] as const) {
      const rig = started(key, { variant: key === "hockey" ? "fih-shootout" : "iihf" });
      const period = key === "hockey" ? "Q1" : "P1";
      const classes = ((rig.fold().state as { cfg: { suspensions: { classes: Record<string, { pim?: number; minutes?: number | null }> } } }).cfg.suspensions.classes);
      const keys = Object.keys(classes);
      keys.forEach((classKey, i) => {
        rig.add(`${key}.suspension.start`, { by: i % 2 === 0 ? "H" : "A", person: `${i % 2 === 0 ? "H" : "A"}-p${i + 1}`, class: classKey, at: { period, elapsed: 30 * (i + 1) } });
      });
      // The differential case: an awarded 10 minutes against the class's own minutes — PIM is the class's.
      const awarded = keys.find((k) => typeof classes[k]!.minutes === "number" && classes[k]!.minutes !== 10)!;
      rig.add(`${key}.suspension.start`, { by: "H", person: "H-p9", class: awarded, minutes: 10, at: { period, elapsed: 500 } });
      const state = rig.fold().state as { cfg: unknown };
      const [home, away] = rig.module.standingsDelta({ kind: "draw" } as never, state.cfg as never, { kind: "league" } as never, state as never);
      const got = penaltyMinutesOf(state)!;
      expect(got, `${key}: PIM per side`).toEqual([home!.metrics!.pim, away!.metrics!.pim]);
      expect(got[0] + got[1], `${key}: premise, penalties were written`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("suspensionMinutesOf — the awarded minutes ?? the class's (M4)", () => {
  const rig = started("hockey", { variant: "fih-shootout" });
  const state = rig.fold().state;
  const classes = (state as { cfg: { suspensions: { classes: Record<string, { minutes: number | null }> } } }).cfg.suspensions.classes;

  it("the record's own minutes win over the class's", () => {
    expect(suspensionMinutesOf(state, { class: "green", minutes: 7 })).toBe(7);
  });

  it("without minutes: the class's declared minutes (green 2, yellow 5), and null for the rest-of-match class", () => {
    expect(suspensionMinutesOf(state, { class: "green" })).toBe(classes.green!.minutes);
    expect(suspensionMinutesOf(state, { class: "yellow" })).toBe(classes.yellow!.minutes);
    expect(classes.yellow!.minutes, "premise: FIH yellow is 5").toBe(5);
    expect(classes.red!.minutes, "premise: a red is permanent").toBeNull();
    expect(suspensionMinutesOf(state, { class: "red" })).toBeNull();
  });

  it("an undeclared class with none awarded has nothing to draw", () => {
    expect(suspensionMinutesOf(state, { class: "nonesuch" })).toBeUndefined();
    expect(suspensionMinutesOf(state, undefined)).toBeUndefined();
  });
});

describe("clockAsOfOf — the period kernel's newest stamp (M6)", () => {
  it("hockey / ice hockey carry the kernel's `asOf`; football and every other sport have none", () => {
    const hockey = started("hockey", { variant: "fih-shootout" });
    hockey.add("hockey.goal", { by: "H", person: "H-p4", kind: "fg", at: { period: "Q1", elapsed: 321 } });
    expect(clockAsOfOf("hockey", hockey.fold().state)).toEqual({ period: "Q1", elapsed: 321 });
    // Nothing stamped yet: null (known, empty), not absent.
    const fresh = newLedger("icehockey", { variant: "iihf" });
    fresh.add("core.start", {});
    expect(clockAsOfOf("icehockey", fresh.fold().state)).toBeNull();
    expect(clockAsOfOf("football", started("football").fold().state)).toBeUndefined();
    expect(clockAsOfOf("tennis", {})).toBeUndefined();
  });
});

describe("shootoutIdsOf — the shoot-out, in ids (the cache holds ids)", () => {
  /** Football to the shoot-out: the cfg declares one, level at full time. */
  const footballAtShootout = (extra: Record<string, unknown> = {}) => {
    const rig = newLedger("football", { cfg: { shootout: true, extraTime: { enabled: false, halfMinutes: 15 }, ...extra } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    return rig;
  };
  const periodAtShootout = (key: "hockey" | "icehockey") => {
    const rig = started(key, { variant: key === "hockey" ? "fih-shootout" : "iihf" });
    advanceTo(rig, key, "SHOOTOUT");
    return rig;
  };

  it("before the shoot-out: null, on every group 1 sport", () => {
    for (const key of GROUP1) {
      const rig = started(key);
      expect(shootoutIdsOf(rig.module, rig.fold()), key).toBeNull();
    }
  });

  it("another sport: null, however it folds (a sweep of the rest of the registry)", () => {
    let checked = 0;
    for (const m of builtinModules) {
      if (isGroup1(m.key)) continue;
      const rig = newLedger(m.key, m.key === "cricket" ? { variant: "t20" } : m.key === "boardgame" ? { variant: "classical" } : m.key === "carrom" ? { variant: "icf" } : m.key === "volleyball" ? { variant: "indoor" } : m.key === "badminton" ? { variant: "bwf" } : m.key === "tabletennis" ? { variant: "bo5" } : m.key === "tennis" ? { variant: "tour" } : {});
      rig.add("core.start", {});
      expect(shootoutIdsOf(rig.module, rig.fold()), m.key).toBeNull();
      checked++;
    }
    expect(checked).toBe(builtinModules.length - GROUP1.length);
  });

  it("the event that ENTERS it: non-null with no kicks, the attempts the module declares, and nobody next", () => {
    const fb = footballAtShootout();
    const declared = (fb.module.ruleKeys as Record<string, { whenAbsent: number }>).shootoutAttempts!.whenAbsent;
    expect(shootoutIdsOf(fb.module, fb.fold())).toEqual({ attempts: declared, next: null, kicks: [] });
    expect(declared, "premise: the Laws' five").toBe(5);
    for (const key of ["hockey", "icehockey"] as const) {
      const rig = periodAtShootout(key);
      const cfg = stateOf(rig).cfg as { shootout: { attempts: number } };
      expect(shootoutIdsOf(rig.module, rig.fold()), key).toEqual({ attempts: cfg.shootout.attempts, next: null, kicks: [] });
      expect(cfg.shootout.attempts, `premise: ${key} declares attempts`).toBeGreaterThan(0);
    }
  });

  it("football: the cfg's own attempts win over the default (a youth knockout's three)", () => {
    const rig = footballAtShootout({ shootoutAttempts: 3 });
    expect(shootoutIdsOf(rig.module, rig.fold())!.attempts).toBe(3);
  });

  it("kicks in ledger order with the side, the verdict and the taker; the next kicker is the engine's own reader", () => {
    const rig = footballAtShootout();
    rig.add("football.shootout.kick", { by: "H", person: "H-p9", scored: true });
    rig.add("football.shootout.kick", { by: "A", scored: false });
    const ids = shootoutIdsOf(rig.module, rig.fold())!;
    expect(ids.kicks).toEqual([
      { seq: 5, side: "home", scored: true, taker: "H-p9" },
      { seq: 6, side: "away", scored: false },
    ]);
    // After home then away, IFAB's order has the home side kick again.
    expect(ids.next).toBe("home");
    expect("taker" in ids.kicks[1]!, "an unnamed attempt has no taker key").toBe(false);
    expect(shootoutPersonIdsIn(ids)).toEqual(["H-p9"]);
  });

  it("a period sport's attempt also names the goalkeeper; a RETAKEN attempt (`void: true`) and an undone one count for nothing", () => {
    const rig = periodAtShootout("hockey");
    rig.add("hockey.shootout.attempt", { by: "H", person: "H-p9", goalkeeper: "A-p1", scored: true });
    rig.add("hockey.shootout.attempt", { by: "A", person: "A-p9", goalkeeper: "H-p1", scored: false, void: true });
    const undone = rig.add("hockey.shootout.attempt", { by: "A", person: "A-p8", goalkeeper: "H-p1", scored: true });
    rig.voidOf(undone);
    const ids = shootoutIdsOf(rig.module, rig.fold())!;
    expect(ids.kicks.map((k) => [k.side, k.scored, k.taker, k.keeper])).toEqual([["home", true, "H-p9", "A-p1"]]);
    expect(new Set(shootoutPersonIdsIn(ids))).toEqual(new Set(["H-p9", "A-p1"]));
    // The engine's own next side after one home attempt, from the summary's declaration.
    expect(ids.next).toBe((rig.summary().detail as { shootoutNext: string }).shootoutNext);
  });

  it("decided: nobody is next, even though the engine's reader would still name a side", () => {
    const fb = footballAtShootout({ shootoutAttempts: 3 });
    for (const [by, scored] of [["H", true], ["A", false], ["H", true], ["A", false]] as const) {
      fb.add("football.shootout.kick", { by, scored });
    }
    const folded = fb.fold();
    expect(folded.outcome, "premise: 2-0 with one kick left cannot be caught").not.toBeNull();
    expect(shootoutIdsOf(fb.module, folded)!.next).toBeNull();

    const hk = periodAtShootout("hockey");
    for (const by of ["H", "A", "H", "A", "H", "A"] as const) hk.add("hockey.shootout.attempt", { by, person: `${by}-p9`, scored: by === "H" });
    expect(hk.fold().outcome, "premise: hockey's shoot-out is decided").not.toBeNull();
    expect(shootoutIdsOf(hk.module, hk.fold())!.next).toBeNull();
  });
});

describe("nameShootout / nameScorers — ids become names only through consent", () => {
  const ids = {
    attempts: 5,
    next: "away" as const,
    kicks: [
      { seq: 5, side: "home" as const, scored: true, taker: "H-p9", keeper: "A-p1" },
      { seq: 6, side: "away" as const, scored: false, taker: "A-p9" },
    ],
  };
  const named = (id: unknown) => (id === "H-p9" ? { name: "Hana Nine", masked: false } : id === "A-p1" ? { name: "A. K.", masked: true } : undefined);

  it("a resolved person is carried; an unresolved one is ABSENT, never an id", () => {
    const out = nameShootout(ids, named)!;
    expect(out.kicks[0]).toEqual({ seq: 5, side: "home", scored: true, taker: { name: "Hana Nine", masked: false }, keeper: { name: "A. K.", masked: true } });
    expect(out.kicks[1]).toEqual({ seq: 6, side: "away", scored: false });
    expect(JSON.stringify(out)).not.toMatch(/[HA]-p\d/);
  });

  it("null and undefined pass through as themselves", () => {
    expect(nameShootout(null, named)).toBeNull();
    expect(nameShootout(undefined, named)).toBeUndefined();
    expect(nameScorers(null, named)).toBeNull();
    expect(nameScorers(undefined, named)).toBeUndefined();
  });

  it("scorers: a goal naming nobody, or whose name is withheld, has no entry; the rest keep their order and time", () => {
    const scorers: ScorerIds = [
      { side: "home", personId: "H-p9", minute: "38" },
      { side: "away", personId: "X-nobody", minute: "50" },
      { side: "away", personId: "A-p1", ownGoal: true, periodTime: { period: "P2", elapsed: 12 } },
    ];
    const out = nameScorers(scorers, named)!;
    expect(out).toEqual([
      { side: "home", person: { name: "Hana Nine", masked: false }, minute: "38" },
      { side: "away", person: { name: "A. K.", masked: true }, ownGoal: true, periodTime: { period: "P2", elapsed: 12 } },
    ]);
    expect(scorerPersonIdsIn(scorers)).toEqual(["H-p9", "X-nobody", "A-p1"]);
  });
});

describe("scorerOfGoal — the credited side (C18) and the goal's own time", () => {
  /** The score the ENGINE credits: `summary().perSide[i].line`. */
  const lines = (rig: LedgerRig) => rig.summary().perSide.map((s) => s.line);

  it("football: a goal is listed under its scoring side; an OWN goal under the OPPONENT of `by`, flagged — the engine's score agrees", () => {
    const rig = started("football");
    const plan = ["H1", "H2"];
    const plain = rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 38 * 60 + 5 } });
    expect(lines(rig)).toEqual(["1", "0"]);
    const og = rig.add("football.goal", { by: "A", scorer: "A-p4", ownGoal: true, at: { period: "H1", elapsed: 47 * 60 } });
    // The engine's own verdict, not a rule typed here: `by: A, ownGoal` raised HOME's score.
    expect(lines(rig)).toEqual(["2", "0"]);
    const state = rig.fold().state;
    expect(scorerOfGoal({ sportKey: "football", state, payload: plain.payload, periodPlan: plan })).toEqual({ side: "home", personId: "H-p4", minute: "39" });
    expect(scorerOfGoal({ sportKey: "football", state, payload: og.payload, periodPlan: plan })).toEqual({
      side: "home",
      personId: "A-p4",
      ownGoal: true,
      minute: "45+3",
    });
  });

  it("hockey: kind `og` is the own goal; the credited side is the engine's `goalLog[].credited`", () => {
    const rig = started("hockey", { variant: "fih-shootout" });
    const plan = periodPlanOf(rig.module, stateOf(rig).cfg)!;
    const own = rig.add("hockey.goal", { by: "A", person: "A-p4", kind: "og", at: { period: "Q1", elapsed: 100 } });
    const field = rig.add("hockey.goal", { by: "A", person: "A-p5", kind: "fg", at: { period: "Q2", elapsed: 60 } });
    const log = (rig.summary().detail as { goalLog: { credited: string; person: string }[] }).goalLog;
    expect(log.map((g) => [g.person, g.credited])).toEqual([["A-p4", "home"], ["A-p5", "away"]]);
    const state = rig.fold().state;
    expect(isOwnGoal(own.payload as Record<string, unknown>)).toBe(true);
    expect(scorerOfGoal({ sportKey: "hockey", state, payload: own.payload, periodPlan: plan })).toEqual({ side: "home", personId: "A-p4", ownGoal: true, minute: "2" });
    expect(scorerOfGoal({ sportKey: "hockey", state, payload: field.payload, periodPlan: plan })).toEqual({ side: "away", personId: "A-p5", minute: "17" });
  });

  it("ice hockey: the time is the period time, never a minute", () => {
    const rig = started("icehockey", { variant: "iihf" });
    const goal = rig.add("icehockey.goal", { by: "H", person: "H-p4", at: { period: "P2", elapsed: 443 } });
    expect(scorerOfGoal({ sportKey: "icehockey", state: rig.fold().state, payload: goal.payload, periodPlan: periodPlanOf(rig.module, stateOf(rig).cfg) })).toEqual({
      side: "home",
      personId: "H-p4",
      periodTime: { period: "P2", elapsed: 443 },
    });
  });

  it("a goal naming nobody, an unknown side, or no `at` is handled: no entry / no time (never a throw)", () => {
    const rig = started("football");
    const state = rig.fold().state;
    expect(scorerOfGoal({ sportKey: "football", state, payload: { by: "H" }, periodPlan: ["H1", "H2"] })).toBeUndefined();
    expect(scorerOfGoal({ sportKey: "football", state, payload: { by: "Z", scorer: "H-p4" }, periodPlan: ["H1", "H2"] })).toBeUndefined();
    expect(scorerOfGoal({ sportKey: "football", state, payload: { by: "H", scorer: "H-p4" }, periodPlan: ["H1", "H2"] })).toEqual({ side: "home", personId: "H-p4" });
    expect(scorerOfGoal({ sportKey: "football", state, payload: null, periodPlan: undefined })).toBeUndefined();
  });
});
