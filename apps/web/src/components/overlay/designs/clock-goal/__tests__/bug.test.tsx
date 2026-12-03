// Groups 1-2 G4a — the clock-and-goal BUG (football, hockey, ice hockey): its side labels, score and CLOCK CELL.
//
// Every frame is a REAL ledger through the loader's own steps (`_group1-frames.ts`); every expected label is the ruling's form
// (plan G4a: HT, END Q1, 1ST HALF, QTR 2…) over a PHASE the engine itself declares (`playPhases`, `naturalBreaks`, the folded
// state) — the design's labels are never read back as their own expectations. Sports are swept (the three clock-and-goal
// sports), counts are reported, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { replayDerived, correctionRootOf } from "@/server/overlay/recent";
import { periodPlanOf } from "@/server/overlay/clock-sport";
import { AWAY, HOME, newLedger, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { OverlayIntermission } from "@/components/public-site/live-score-data";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { intervalLabel, periodLabel, shootoutWord, ORDINAL_NUMBERS } from "../labels";
import { STATUS_WORD_KEYS, clockCellOf } from "../clock-cell";
import { SIDES, dictOf, group1Frame, msgOf, reachableCfgs } from "./_group1-frames";

const SPORTS = Object.keys(CLOCK_GOAL_BREAK_CARDS) as ClockGoalSport[];
const en = msgOf("en");
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
/** The text of every element with `data-testid="<id>"` (its markup stripped), in document order. */
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, ""));

const VARIANT: Record<ClockGoalSport, string | undefined> = { football: undefined, hockey: "fih-shootout", icehockey: "iihf" };
/** A started match with its clock running — the usual way a scorer opens a half. The first period is the ENGINE's own
 *  (`periodPlanOf`), so a cfg with halves or quarters opens in its first period whatever it is called. */
function started(key: ClockGoalSport, cfg?: unknown): LedgerRig {
  const rig = newLedger(key, cfg === undefined ? { variant: VARIANT[key] } : { cfg });
  rig.add("core.start", {});
  rig.add(`${key}.clock`, { running: true, at: { period: firstOf(rig), elapsed: 0 } });
  return rig;
}
/** The FIH variant's fourth-quarter abandonment rule needs four periods; a two-period cfg drops it (the engine's own refusal says so). */
const withoutAbandonPolicy = (cfg: object): object => Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== "abandonPolicy"));
const firstOf = (rig: LedgerRig): string => periodPlanOf(rig.module, rig.cfg)![0]!;

describe("the side labels (R49 / R51): the bug carries `OverlaySide.short`, never the name", () => {
  it("a label of BOX_NAME_MAX_CHARS code points renders whole; a three-letter code renders; a long name draws its code, never its name", () => {
    const eight = "H".repeat(BOX_NAME_MAX_CHARS - 1) + "K";
    expect(Array.from(eight).length, "premise: exactly the bound").toBe(BOX_NAME_MAX_CHARS);
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      for (const [home, away] of [[eight, "Riverside Royals"], ["Harbour Hawks", "Ridge"]] as const) {
        const frame = group1Frame(rig, { sides: [{ ...SIDES[0], name: home }, { ...SIDES[1], name: away }] });
        const html = draw(sport, frame);
        const codes = [0, 1].map((i) => textsOf(html, `cg-code-${i}`)[0]);
        // The bug draws exactly what the model's side carries (R51), and what it carries fits.
        expect(codes, `${sport}: ${home} v ${away}`).toEqual(frame.model.sides.map((s) => s.short));
        for (const code of codes) expect(Array.from(code!).length, `${sport}: ${code}`).toBeLessThanOrEqual(BOX_NAME_MAX_CHARS);
        for (const name of [home, away]) {
          if (Array.from(name).length > BOX_NAME_MAX_CHARS) expect(html, `${sport}: the long name ${name} is not on the bug`).not.toContain(name);
        }
        checked++;
      }
      // The bound's own row: the 8-code-point name is its own label.
      const frame = group1Frame(rig, { sides: [{ ...SIDES[0], name: eight }, SIDES[1]] });
      expect(textsOf(draw(sport, frame), "cg-code-0")[0], `${sport}: an exactly-bound name renders whole`).toBe(eight);
      // A three-letter code (the ladder's last rung) renders too.
      const codeOnly = group1Frame(rig, { sides: [{ ...SIDES[0], name: "Hawthorn Athletic Wanderers" }, SIDES[1]] });
      expect(textsOf(draw(sport, codeOnly), "cg-code-0")[0], `${sport}: a three-letter code`).toMatch(/^\p{L}{2,3}$/u);
      checked++;
    }
    expect(checked, "sports × rows").toBe(SPORTS.length * 3);
  });

  it("the score is the engine's: each side's goals as the ledger's own summary reads them", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      const goal = (by: string, who: string, n: number) =>
        rig.add(`${sport}.goal`, { by, ...(sport === "football" ? { scorer: who } : { person: who }), ...(sport === "hockey" ? { kind: "fg" } : {}), at: { period: firstOf(rig), elapsed: n } });
      goal(HOME, "H-p4", 100);
      goal(HOME, "H-p5", 200);
      goal(AWAY, "A-p4", 300);
      const frame = group1Frame(rig);
      expect((rig.summary().perSide as { line: string }[]).map((x) => x.line), `${sport}: premise — the engine reads 2-1`).toEqual(["2", "1"]);
      expect([0, 1].map((i) => textsOf(draw(sport, frame), `cg-score-${i}`)[0]), sport).toEqual(["2", "1"]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("the plan's testids (C11, Batch B intro, G4b Step 4): the anchors the sponsor and stream specs read", () => {
  it("every sport: ONE design root, the two side rows home then away each holding its own label and score, ONE clock cell - and the design's own cg-* ids stay beside them", () => {
    const once = (html: string, id: string): number => html.split(`data-testid="${id}"`).length - 1;
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = group1Frame(started(sport), { clockAfterS: 100 });
      const html = draw(sport, frame);
      expect(once(html, "ovl-design-clock-goal"), `${sport}: the design root`).toBe(1);
      expect(html, `${sport}: the root names its sport`).toContain(`data-sport="${sport}"`);
      expect(once(html, "ovl-side-home"), `${sport}: home row`).toBe(1);
      expect(once(html, "ovl-side-away"), `${sport}: away row`).toBe(1);
      expect(once(html, "ovl-clock"), `${sport}: the clock cell`).toBe(1);
      const home = html.indexOf('data-testid="ovl-side-home"');
      const away = html.indexOf('data-testid="ovl-side-away"');
      const cell = html.indexOf('data-testid="ovl-clock"');
      expect(home, `${sport}: home first`).toBeLessThan(away);
      expect(away, `${sport}: the cell ends the bug`).toBeLessThan(cell);
      // Each row holds ITS OWN side: the label and the score the model carries for that side, not the other's.
      const rows = [html.slice(home, away), html.slice(away, cell)];
      frame.model.sides.forEach((side, i) => {
        expect(rows[i], `${sport}: row ${i} holds its label`).toContain(`>${side.short}<`);
        expect(rows[i], `${sport}: row ${i} holds its score`).toContain(`>${side.big}<`);
        expect(rows[1 - i], `${sport}: row ${1 - i} does not hold row ${i}'s label`).not.toContain(`>${side.short}<`);
      });
      for (const extra of ["cg-bug", "cg-code-0", "cg-code-1", "cg-score-0", "cg-score-1", "cg-clock-reading"]) expect(once(html, extra), `${sport}: extra ${extra}`).toBe(1);
      checked++;
    }
    expect(checked, "sports").toBe(SPORTS.length);
  });
});

describe("the period beside a running clock — every phase each module's cfgs can reach", () => {
  /** The ruling's form of each phase's label (plan G4a "New keys"): a half, a quarter, an ordinal, overtime. */
  const expectedLabel = (phase: string, plan: readonly string[]): string => {
    const quarters = plan.includes("Q2");
    const ordinals = ["1ST", "2ND", "3RD", "4TH"];
    if (phase === "ET_H1") return "ET 1ST HALF";
    if (phase === "ET_H2") return "ET 2ND HALF";
    if (phase === "H1") return quarters ? "QTR 1" : "1ST HALF";
    if (phase === "H2") return "2ND HALF";
    if (/^Q\d$/.test(phase)) return `QTR ${phase.slice(1)}`;
    if (/^P\d$/.test(phase)) return ordinals[Number(phase.slice(1)) - 1]!;
    if (phase === "OT") return "OVERTIME";
    return `OT ${phase.slice(2)}`;
  };

  it("every phase of every cfg reads its own label, distinct within its plan, and the cell draws it beside the reading (counted)", () => {
    let phases = 0;
    let plans = 0;
    const seen = new Set<string>();
    for (const sport of SPORTS) {
      for (const [name, cfg] of reachableCfgs(sport)) {
        const rig = newLedger(sport, { cfg });
        const plan = periodPlanOf(rig.module, rig.cfg);
        expect(plan, `${sport} ${name}: the engine declares its play periods`).toBeDefined();
        const labels: string[] = [];
        for (const phase of plan!) {
          const label = periodLabel(phase, plan, en);
          expect(label, `${sport} ${name} ${phase}`).toBe(expectedLabel(phase, plan!));
          labels.push(label!);
          seen.add(label!);
          phases++;
          // Drawn: the cell beside a running clock carries it.
          const live = { ...group1Frame(started(sport)).live, periodPlan: plan, clock: { phase, anchorSeconds: 600, anchorAtWallMs: 1, nominalSeconds: 1200, running: false } };
          const frame = { ...group1Frame(started(sport)), live, clock: { label: "10:00", reading: { period: phase, elapsed: 600 } } };
          expect(textsOf(draw(sport, frame), "cg-clock-period"), `${sport} ${name} ${phase}`).toEqual([label]);
        }
        expect(new Set(labels).size, `${sport} ${name}: two phases of one plan read the same`).toBe(labels.length);
        plans++;
      }
    }
    console.log(`period labels: ${phases} phases over ${plans} cfgs, ${seen.size} distinct labels`);
    expect(plans, "anti-vacuity: cfgs swept").toBeGreaterThanOrEqual(SPORTS.length * 3);
    expect(phases, "anti-vacuity: phases checked").toBeGreaterThan(20);
    // Every label key the plan names is reached by some cfg: halves, quarters, ordinals, both overtimes, extra time.
    for (const word of ["1ST HALF", "2ND HALF", "QTR 1", "QTR 4", "1ST", "3RD", "OVERTIME", "OT 1", "OT 2", "ET 1ST HALF", "ET 2ND HALF"]) {
      expect(seen.has(word), `no cfg reached "${word}"`).toBe(true);
    }
  });

  it("an ordinal key exists for every period number the kernel can reach (periods.count is 1..4)", () => {
    expect(ORDINAL_NUMBERS).toEqual([1, 2, 3, 4]);
    for (const n of ORDINAL_NUMBERS) expect(periodLabel(`P${n}`, ["P1", "P2", "P3", "P4"], en), `P${n}`).not.toBeNull();
    expect(periodLabel("P5", undefined, en), "a period past the kernel's max draws no period label").toBeNull();
  });
});

describe("the clock cell", () => {
  it("reads frame.clock.label with the period under it; no clock and no interval draw NO cell (the empty case)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      const frame = group1Frame(rig, { clockAfterS: 100 });
      expect(frame.clock.label, `${sport}: premise — the core's timer read a clock`).not.toBeNull();
      expect(textsOf(draw(sport, frame), "cg-clock-reading"), sport).toEqual([frame.clock.label]);
      const bare = newLedger(sport, { variant: VARIANT[sport] });
      bare.add("core.start", {});
      const none = group1Frame(bare);
      expect(none.clock.label, `${sport}: premise — no clock event, no clock`).toBeNull();
      // R59 b: before play begins (`core.start` alone is no play: the wire says `scoringStarted: false`) the cell is the pre-start one - the scheduled
      // time over NOT STARTED (no start label on this frame: the period line alone).
      expect(clockCellOf(none), `${sport}: before play, the pre-start cell`).toEqual({ kind: "reading", reading: "", period: msgOf("en")("overlay.header.notStarted"), source: "scheduled" });
      expect(draw(sport, none), `${sport}: the pre-start cell is drawn`).toContain('data-cell="scheduled"');
      // The empty case: play HAS begun on the wire but no clock was ever started -> no cell at all.
      const begun = { ...none, live: { ...none.live, scoringStarted: true } };
      expect(draw(sport, begun), `${sport}: no cell`).not.toContain('data-testid="ovl-clock"');
      expect(clockCellOf(begun)).toBeNull();
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("ice hockey counts DOWN from the engine's period length; football and hockey count up (G1 path)", () => {
    const spell = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    const ice = started("icehockey");
    const minutes = (ice.cfg as { periods: { minutes: number } }).periods.minutes;
    expect(clockGoalDesign("icehockey").clock).toBe("down");
    const frame = group1Frame(ice, { clockAfterS: 90 });
    expect(textsOf(draw("icehockey", frame), "cg-clock-reading"), "ice hockey: remaining").toEqual([spell(minutes * 60 - 90)]);
    for (const sport of ["football", "hockey"] as const) {
      expect(clockGoalDesign(sport).clock, sport).toBe("up");
      const up = group1Frame(started(sport), { clockAfterS: 90 });
      expect(textsOf(draw(sport, up), "cg-clock-reading")[0], `${sport}: elapsed`).toMatch(/^(01:30|1:30)$/);
    }
  });

  it("an unequal-period cfg draws no countdown (P17): the ice hockey cell is absent rather than wrong", () => {
    const mod = moduleOf("icehockey");
    const base = (SIM_CONFIGS.icehockey ?? {}) as { periods?: { minutes: number } };
    const scalar = (mod.configSchema.parse(base) as { periods: { minutes: number } }).periods.minutes * 60;
    const cfg = { ...base, periodSeconds: { P1: scalar, P2: scalar - 300, P3: scalar } };
    const rig = newLedger("icehockey", { cfg });
    rig.add("core.start", {});
    rig.add("icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });
    rig.add("icehockey.period.advance", { to: "P2" });
    rig.add("icehockey.clock", { running: true, at: { period: "P2", elapsed: 0 } });
    const frame = group1Frame(rig, { clockAfterS: 30 });
    expect(frame.live.clock?.unevenPeriods, "premise: the wire flags the uneven period").toBe(true);
    expect(frame.clock.label, "the countdown has nothing to count from").toBeNull();
    expect(draw("icehockey", frame)).not.toContain('data-testid="ovl-clock"');
  });
});

describe("the interval word — every (kind, closedPhase) the engine produces", () => {
  /** Walks one ledger through every whistle to the end of the match, collecting the interval each opens (the real replay). */
  function intervalsOf(rig: LedgerRig, whistles: (rig: LedgerRig) => OverlayIntermission | null): OverlayIntermission[] {
    const out: OverlayIntermission[] = [];
    for (let i = 0; i < 12; i++) {
      const open = whistles(rig);
      if (open === null) break;
      out.push(open);
    }
    return out;
  }
  const openOf = (rig: LedgerRig): OverlayIntermission | null =>
    replayDerived({ sportKey: rig.key, module: rig.module, cfg: rig.cfg, lineups: rig.lineups, active: rig.fold().active, rootOf: correctionRootOf(rig.events) }).intermission ?? null;

  /** Football: the marker whistles in order, each answering the interval it opened. */
  const footballWalk = (markers: readonly string[]) => (rig: LedgerRig) => {
    const next = markers[rig.events.filter((e) => e.type === "football.period").length];
    if (next === undefined) return null;
    rig.add("football.period", { phase: next });
    return openOf(rig);
  };
  /** A period kernel: the engine's own `nextAdvance`, until the shoot-out. */
  const advanceWalk = (rig: LedgerRig) => {
    const d = rig.summary().detail as { phase: string; nextAdvance?: string };
    if (d.phase === "SHOOTOUT" || d.nextAdvance === undefined) return null;
    rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
    return openOf(rig);
  };

  it("football (halves, extra time, quarters), hockey (quarters, halves) and ice hockey (periods, overtime): each triple maps to the ruling's word (counted)", () => {
    const fb = (cfg: unknown) => {
      const rig = newLedger("football", { cfg });
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      return rig;
    };
    const footballBase = (SIM_CONFIGS.football ?? {}) as Record<string, unknown>;
    const scenarios: { name: string; rig: LedgerRig; walk: (rig: LedgerRig) => OverlayIntermission | null; expected: [kind: string, closed: string, word: string][] }[] = [
      {
        name: "football halves, extra time, shoot-out",
        rig: fb({ ...footballBase, shootout: true, extraTime: { enabled: true, halfMinutes: 15 } }),
        walk: footballWalk(["HT", "FT", "ET_HT", "ET_FT"]),
        expected: [["half_time", "H1", "HT"], ["period_end", "H2", "FT"], ["period_end", "ET_H1", "ET HT"], ["shootout_break", "ET_H2", "AET"]],
      },
      {
        name: "football mini-soccer quarters",
        rig: fb((moduleOf("football").variants as Record<string, unknown>)["mini-soccer"]),
        walk: footballWalk(["QT", "HT", "3QT", "FT"]),
        expected: [["period_end", "H1", "END Q1"], ["half_time", "Q2", "HT"], ["period_end", "Q3", "END Q3"]],
      },
      { name: "hockey quarters", rig: started("hockey"), walk: advanceWalk, expected: [["quarter_end", "Q1", "END Q1"], ["half_time", "Q2", "HT"], ["quarter_end", "Q3", "END Q3"], ["shootout_break", "Q4", "FT"]] },
      {
        name: "hockey halves",
        rig: started("hockey", { ...withoutAbandonPolicy((moduleOf("hockey").variants as Record<string, object>)["fih-shootout"]!), periods: { count: 2, minutes: 35 } }),
        walk: advanceWalk,
        expected: [["half_time", "H1", "HT"], ["shootout_break", "H2", "FT"]],
      },
      { name: "ice hockey periods and overtime", rig: started("icehockey"), walk: advanceWalk, expected: [["period_end", "P1", "END 1ST"], ["period_end", "P2", "END 2ND"], ["period_end", "P3", "END 3RD"]] },
    ];
    let triples = 0;
    for (const s of scenarios) {
      const plan = periodPlanOf(s.rig.module, s.rig.cfg);
      const got = intervalsOf(s.rig, s.walk);
      for (const want of s.expected) {
        const hit = got.find((i) => i.closedPhase === want[1]);
        expect(hit, `${s.name}: the engine opened an interval closing ${want[1]} (got ${got.map((i) => `${i.kind}/${i.closedPhase}`).join(", ")})`).toBeDefined();
        expect(hit!.kind, `${s.name} ${want[1]}`).toBe(want[0]);
        expect(intervalLabel(hit!, plan, en), `${s.name} ${want[1]}`).toBe(want[2]);
        triples++;
      }
      // EVERY interval the engine produced on the way has a non-empty word, not just the ones expected above.
      for (const i of got) {
        if (i.kind === "shootout_break") continue; // the shoot-out's own word wins there (below)
        expect(intervalLabel(i, plan, en), `${s.name}: ${i.kind}/${i.closedPhase}`).toBeTruthy();
        triples++;
      }
    }
    console.log(`interval triples checked: ${triples}`);
    expect(triples, "anti-vacuity").toBeGreaterThanOrEqual(20);
  });

  it("overtime and its closing whistle read END OT; a kind the table does not know draws nothing rather than a guess", () => {
    expect(intervalLabel({ kind: "period_end", closedPhase: "OT" }, ["P1", "P2", "P3", "OT"], en)).toBe("END OT");
    expect(intervalLabel({ kind: "period_end", closedPhase: "OT2" }, ["P1", "P2", "P3", "OT1", "OT2"], en)).toBe("END OT");
    expect(intervalLabel({ kind: "period_end", closedPhase: "XX" }, undefined, en)).toBeNull();
  });
});

describe("the shoot-out word, and its precedence at the whistle (review-2 m5)", () => {
  it("from the whistle to the first kick both hold, and the SHOOT-OUT word wins; at an ordinary interval the interval word stands", () => {
    const words = { football: "PENS", hockey: "SO", icehockey: "GWS" } as const;
    let checked = 0;
    for (const sport of SPORTS) {
      const rig =
        sport === "football"
          ? newLedger("football", { cfg: { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } })
          : started(sport);
      if (sport === "football") {
        rig.add("core.start", {});
        rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
        rig.add("football.period", { phase: "HT" });
        const mid = group1Frame(rig);
        expect(mid.live.intermission?.kind, "football: premise — half-time is open").toBe("half_time");
        expect(textsOf(draw(sport, mid), "cg-clock-word"), "football: HT while play has not resumed").toEqual(["HT"]);
        rig.add("football.period", { phase: "FT" });
      } else {
        for (let i = 0; i < 12; i++) {
          const d = rig.summary().detail as { phase: string; nextAdvance: string };
          if (d.phase === "SHOOTOUT") break;
          rig.add(`${sport}.period.advance`, { to: d.nextAdvance });
        }
      }
      const frame = group1Frame(rig);
      // PREMISE: both facts hold at this instant — the engine's break AND an entered, undecided shoot-out with no kicks yet.
      expect(frame.live.intermission?.kind, `${sport}: premise — the shoot-out break is open`).toBe("shootout_break");
      expect(frame.live.shootout, `${sport}: premise — the shoot-out is entered`).toMatchObject({ kicks: [] });
      // Football's reader answers `next: null` before the first kick (nobody has kicked first), so "undecided" is read off the
      // fixture's own outcome, not off `next`.
      expect(frame.live.outcome, `${sport}: premise — undecided`).toBeNull();
      const html = draw(sport, frame);
      expect(textsOf(html, "cg-clock-word"), `${sport}: the shoot-out word, not FT / END`).toEqual([words[sport]]);
      expect(html).toContain('data-cell="shootout"');
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("an undecided shoot-out keeps its word kick after kick; once the engine decides it the SHOOT-OUT word is gone - never PENS-the-word forever (review m4); the decided cell is the tally", () => {
    const rig = newLedger("football", { cfg: { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    let undecided = 0;
    let decided = 0;
    // Home scores every kick, away misses every kick: the engine decides it after three each (the away side cannot catch up).
    for (let round = 1; round <= 3; round++) {
      for (const [by, who, scored] of [[HOME, `H-p${8 + round}`, true], [AWAY, `A-p${8 + round}`, false]] as const) {
        rig.add("football.shootout.kick", { by, person: who, scored });
        const frame = group1Frame(rig);
        const so = frame.live.shootout!;
        if (frame.live.outcome === null) {
          // PREMISE: kicks are in, it is the engine's own `next` that says whose turn it is, and nobody has won.
          expect(so.kicks.length, `round ${round}: kicks are in`).toBeGreaterThan(0);
          expect(so.next, `round ${round}: someone is up`).not.toBeNull();
          expect(clockCellOf(frame), `round ${round}: the word holds mid-shoot-out`).toEqual({ kind: "word", word: "PENS", source: "shootout" });
          undecided++;
        } else {
          // PREMISE: the engine decided it by the shoot-out, and nobody is up.
          expect(frame.live.outcome, "decided by the shoot-out").toMatchObject({ kind: "win", method: "shootout" });
          expect(so.next, "nobody is up").toBeNull();
          expect(frame.live.intermission, "no interval is open").toBeNull();
          expect(frame.clock.label, "the clock is stopped").toBeNull();
          // The wire read before the fixture's status flips (outcome in, status still in play): nothing answers - no PENS forever, no FT.
          expect(clockCellOf(frame), "outcome in, status not yet decided: no cell").toBeNull();
          expect(draw("football", frame)).not.toContain('data-testid="ovl-clock"');
          // Decided (the status flips with the same write): the cell is the TALLY of the kicks this script wrote (home scored every kick it
          // took, away none), the sport's own word beneath it - the shoot-out source has gone (`result-words.test.tsx` sweeps this).
          const final = group1Frame(rig, { status: "decided" });
          expect(clockCellOf(final), "decided: the tally").toEqual({ kind: "reading", reading: `${round} – 0`, period: "PENS", source: "pens" });
          decided++;
        }
      }
    }
    console.log(`shoot-out cell: ${undecided} undecided frames, ${decided} decided`);
    expect(undecided, "anti-vacuity: undecided frames").toBe(5);
    expect(decided, "anti-vacuity: the decided frame").toBe(1);
  });
});

// G4b (found at the switch by the Stream ended preview chip): a match that ENDED under a status word drew NOTHING in this design — the
// legacy bug named it in its header, and the clock cell has no clock and no interval left to answer. Expected words are the dictionary's
// own `overlay.status.*` values per locale, never the model's output.
describe("a match that ended under a status word says it in the cell (not a silent bug)", () => {
  const STATUS: { status: string; key: string }[] = [
    { status: "abandoned", key: "overlay.status.abandoned" },
    { status: "cancelled", key: "overlay.status.cancelled" },
    { status: "forfeited", key: "overlay.status.forfeited" },
    { status: "needs_decision", key: "overlay.status.held" },
  ];

  it("the cell's declared status words are exactly the four the rows below drive (the width measure reads that list)", () => {
    expect([...STATUS_WORD_KEYS].sort()).toEqual(STATUS.map((r) => r.key).sort());
  });

  it("every status x sport x locale: the cell is the status word, source `status`; the same match IN PLAY says no status word", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = started(sport);
      for (const locale of ["en", "es", "fr", "nl"] as const) {
        const msg = msgOf(locale);
        const word = (key: string) => dictOf(locale)[key]!;
        for (const { status, key } of STATUS) {
          const frame = group1Frame(rig, { status, msg });
          const cell = clockCellOf(frame);
          expect(cell, `${sport}/${locale}/${status}`).toEqual({ kind: "word", word: word(key), source: "status" });
          const html = draw(sport, frame);
          expect(textsOf(html, "cg-clock-word"), `${sport}/${locale}/${status}: drawn`).toEqual([word(key)]);
          expect(html).toContain('data-cell="status"');
          checked++;
        }
        // The negative pair: in play, the cell is the reading, never a status word.
        const live = clockCellOf(group1Frame(rig, { msg }));
        expect(live?.kind === "word" && live.source === "status", `${sport}/${locale}: no status word while live`).toBe(false);
      }
    }
    console.log(`status cells checked: ${checked}`);
    expect(checked, "sports x locales x statuses").toBe(SPORTS.length * 4 * STATUS.length);
  });

  it("a plain decided match (context \"\": the result sits in the period line) draws no status word", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = group1Frame(started(sport), { status: "decided" });
      const cell = clockCellOf(frame);
      expect(frame.model.header.context, `${sport}: premise — decided carries no status word`).toBe("");
      expect(cell === null || cell.kind !== "word" || cell.source !== "status", `${sport}: not a status cell`).toBe(true);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("the cell's words are the dictionary's, in every locale (R62 - the staff gallery's locale sweep covers the design once G4b puts it in the table)", () => {
  // One row per word the cell can say, each written as the ruling's form (key from the plan's "New keys" list, value read from the
  // locale's own dictionary): a literal English word in the design reads as English in es / fr / nl and fails by name.
  const ROWS: { what: string; key: string; draw: (msg: ReturnType<typeof msgOf>) => string | null }[] = [
    { what: "HT", key: "overlay.clock.ht", draw: (m) => intervalLabel({ kind: "half_time", closedPhase: "H1" }, ["H1", "H2"], m) },
    { what: "FT", key: "overlay.clock.ft", draw: (m) => intervalLabel({ kind: "period_end", closedPhase: "H2" }, ["H1", "H2"], m) },
    { what: "ET HT", key: "overlay.clock.etHt", draw: (m) => intervalLabel({ kind: "period_end", closedPhase: "ET_H1" }, ["H1", "H2", "ET_H1", "ET_H2"], m) },
    { what: "AET", key: "overlay.clock.aet", draw: (m) => intervalLabel({ kind: "shootout_break", closedPhase: "ET_H2" }, ["H1", "H2", "ET_H1", "ET_H2"], m) },
    { what: "OT end", key: "overlay.clock.endOt", draw: (m) => intervalLabel({ kind: "period_end", closedPhase: "OT" }, ["P1", "P2", "P3", "OT"], m) },
    { what: "PENS", key: "overlay.clock.shootout.football", draw: (m) => shootoutWord("football", m) },
    { what: "SO", key: "overlay.clock.shootout.hockey", draw: (m) => shootoutWord("hockey", m) },
    { what: "GWS", key: "overlay.clock.shootout.icehockey", draw: (m) => shootoutWord("icehockey", m) },
    { what: "1ST HALF", key: "overlay.period.H1", draw: (m) => periodLabel("H1", ["H1", "H2"], m) },
    { what: "2ND HALF", key: "overlay.period.H2", draw: (m) => periodLabel("H2", ["H1", "H2"], m) },
    { what: "OVERTIME", key: "overlay.period.OT", draw: (m) => periodLabel("OT", ["P1", "P2", "P3", "OT"], m) },
  ];

  it("every word reads the locale's own dictionary value, and at least most of them differ from English (so a literal English word is caught)", () => {
    let checked = 0;
    let differs = 0;
    for (const loc of ["es", "fr", "nl"] as const) {
      const own = dictOf(loc);
      const eng = dictOf("en");
      for (const row of ROWS) {
        expect(row.draw(msgOf(loc)), `${loc}: ${row.what}`).toBe(own[row.key]);
        expect(row.draw(msgOf("en")), `en: ${row.what}`).toBe(eng[row.key]);
        if (own[row.key] !== eng[row.key]) differs++;
        checked++;
      }
    }
    expect(checked, "rows x locales").toBe(ROWS.length * 3);
    expect(differs, "anti-vacuity: the locales really word them differently").toBeGreaterThan(checked / 2);
  });

  it("the END <n> forms fill their placeholder and keep the locale's word", () => {
    for (const loc of ["es", "fr", "nl"] as const) {
      const m = msgOf(loc);
      expect(intervalLabel({ kind: "quarter_end", closedPhase: "Q1" }, ["Q1", "Q2", "Q3", "Q4"], m), `${loc} END Q1`).toBe(dictOf(loc)["overlay.clock.endQ"]!.replace("{n}", "1"));
      expect(intervalLabel({ kind: "period_end", closedPhase: "P1" }, ["P1", "P2", "P3"], m), `${loc} END 1ST`).toBe(dictOf(loc)["overlay.clock.endOrdinal"]!.replace("{ordinal}", dictOf(loc)["overlay.ordinal.1"]!));
    }
  });
});
