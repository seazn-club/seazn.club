// W6 app PR B, Task 12 (T6-a; design 6.6): the double elimination's reset setting has TWO rows in the matrix for every sport - the template row
// (`double_elim|<sport>`, "reset if needed": a new stage is stored bracketReset true, RB6-G1, and draws a `gf-reset`) and the opt-in
// single-match variant row (`--set w1-driving --scenario W6B_SINGLE_MATCH`, bracketReset false, no `gf-reset`). The variant row is planned and
// RUN (w6b-cells.ts, scenarios/w6b-single-match.ts), never a count in a table nobody drives.
//
// Expected values are the rulebook's (RB6-G1, G6, G11), read from the engine's own generator over the posted configuration or from the posted
// bodies - never from the script's own output. Every check reports how many items it examined and zero is a failure.
import { describe, expect, it } from "vitest";
import { ROW_KEYS, SPORT_KEYS, refusedCell, stagesForRow, type StagePostBody } from "../lib/catalogue.ts";
import type { ObservedFixture, ObservedRun, ObservedStage } from "../lib/observed.ts";
import { SCENARIOS } from "../lib/scenarios/index.ts";
import { terminalFinalKeys } from "../lib/scenarios/terminal-finals.ts";
import { W6B_SCENARIO_KEYS, type ScenarioContext } from "../lib/scenarios/types.ts";
import { W1_DRIVING_SCENARIOS, atomsOf, planW1Driving, readDropIndex } from "../lib/w1-driving-set.ts";
import { resolveSportCfg } from "../lib/sport-cfg.ts";
import { offlineBuilderDefault } from "../lib/variants.ts";
import { W6B_ROW, singleMatchBodies, w6bCells, w6bField } from "../lib/w6b-cells.ts";
import { SINGLE_MATCH_CHECK, singleMatchItems } from "../lib/scenarios/w6b-single-match.ts";
import { FakeKnockoutDriver } from "./fake-driver.ts";

const variantFor = offlineBuilderDefault;
const failing = (items: readonly { ok: boolean; note: string }[]): string[] => items.filter((i) => !i.ok).map((i) => i.note);
const F8 = Array.from({ length: 8 }, (_, i) => `e${i + 1}`);

describe("W6B registration: one opt-in key, planned on the double elimination row of every sport, and in no default plan", () => {
  it("the key, the registry and the planner agree, and the default plans hold none of it", () => {
    expect([...W6B_SCENARIO_KEYS]).toEqual(["W6B_SINGLE_MATCH"]);
    for (const k of W6B_SCENARIO_KEYS) {
      expect(SCENARIOS[k], k).toBeDefined();
      expect(SCENARIOS[k].key, k).toBe(k);
      expect(W1_DRIVING_SCENARIOS as readonly string[], k).not.toContain(k);
    }
    const all = planW1Driving(variantFor, {});
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((c) => (W6B_SCENARIO_KEYS as readonly string[]).includes(c.scenario))).toEqual([]);
  });

  it("T6-a the catalogue holds a reset row and a single-match variant row for every sport: 11 + 11 rows; the template row's plan draws a gf-reset, the variant's does not", () => {
    expect(SPORT_KEYS).toHaveLength(11);
    expect(ROW_KEYS).toContain(W6B_ROW);
    // the template row: the builder's own bodies - a new double elimination is stored 'reset if needed' (RB6-G1)
    const template = SPORT_KEYS.filter((sport) => refusedCell(W6B_ROW, sport) === null);
    expect(template).toHaveLength(11);
    const templateBodies = stagesForRow(W6B_ROW);
    const templateDE = templateBodies.filter((b) => b.kind === "double_elim");
    expect(templateDE).toHaveLength(1);
    expect(templateDE[0]!.config.bracketReset).toBe(true);
    // the variant row: the same row planned on every sport, its double elimination posted 'single match'
    const variant = planW1Driving(variantFor, { scenario: "W6B_SINGLE_MATCH" });
    expect(variant).toHaveLength(11);
    expect(variant.map((c) => c.sport).sort()).toEqual([...SPORT_KEYS].sort());
    expect(new Set(variant.map((c) => c.caseId)).size).toBe(11);
    expect(variant.every((c) => c.row === W6B_ROW && c.scenario === "W6B_SINGLE_MATCH" && c.canary === false)).toBe(true);
    const variantDE = singleMatchBodies(templateBodies).filter((b) => b.kind === "double_elim");
    expect(variantDE).toHaveLength(1);
    expect(variantDE[0]!.config.bracketReset).toBe(false);
    // what each plan DRAWS, from the engine's own generator over the posted configuration (the finals it lays out): the reset is a second final
    const drawn = (b: StagePostBody) => terminalFinalKeys("double_elim", F8, b.config);
    expect(drawn(templateDE[0]!)).toEqual(["gf", "gf-reset"]);
    expect(drawn(variantDE[0]!)).toEqual(["gf"]);
    // the 22 rows' cells are the same cells on the same sports: only the setting differs
    expect(templateBodies.map((b) => b.kind)).toEqual(singleMatchBodies(templateBodies).map((b) => b.kind));
  });

  it("the plan is the committed LIFECYCLE drops applied to the row: a cell the product refuses is not planned, and an --only on another row plans nothing, by name", () => {
    const drops = readDropIndex();
    const atoms = atomsOf();
    const kept = SPORT_KEYS.filter((sport) => !drops.has(atoms.LIFECYCLE, W6B_ROW, sport));
    expect(w6bCells("W6B_SINGLE_MATCH", (row, sport) => drops.has(atoms.LIFECYCLE, row, sport)).map((c) => c.sport)).toEqual(kept);
    expect(w6bCells("W6B_SINGLE_MATCH", () => true)).toEqual([]);
    expect(() => planW1Driving(variantFor, { scenario: "W6B_SINGLE_MATCH", only: "knockout|football" })).toThrow(/plans no case/);
    expect(planW1Driving(variantFor, { scenario: "W6B_SINGLE_MATCH", only: `${W6B_ROW}|football` })).toHaveLength(1);
  });
});

describe("singleMatchBodies: the row's bodies with every double elimination posted 'single match'", () => {
  it("only the double elimination body changes; another row's bodies come back refused by name (a script to extend, never a silent no-op)", () => {
    const template = stagesForRow(W6B_ROW);
    const variant = singleMatchBodies(template);
    expect(variant).toHaveLength(template.length);
    for (const [i, b] of template.entries()) {
      if (b.kind === "double_elim") expect(variant[i]).toEqual({ ...b, config: { ...b.config, bracketReset: false } });
      else expect(variant[i]).toEqual(b);
    }
    // the input is not mutated
    expect(template.find((b) => b.kind === "double_elim")!.config.bracketReset).toBe(true);
    expect(() => singleMatchBodies(stagesForRow("league"))).toThrow(/no double elimination stage/);
  });

  it("w6bField is a field the engine lays a double elimination out for, and big enough to have a losers' bracket worth judging", () => {
    expect(w6bField()).toBeGreaterThanOrEqual(4);
    expect(() => terminalFinalKeys("double_elim", Array.from({ length: w6bField() }, (_, i) => `e${i}`), { bracketReset: false })).not.toThrow();
  });
});

describe("W6B_SINGLE_MATCH's own check: the posted setting is stored off, and the grand final is the one final", () => {
  const stage = (over: Partial<ObservedStage> = {}, fixtures: Partial<ObservedFixture>[] = [{ extKey: "gf", isFinal: true }]): ObservedStage => ({
    id: "s1", seq: 1, kind: "double_elim", config: { bracketReset: false }, field: F8, fieldSource: "division", standings: [], generates: [], pairRounds: [], complete: null,
    fixtures: fixtures.map((f, i) => ({ id: `f${i}`, stageId: "s1", poolId: null, roundNo: 1, home: null, away: null, status: "decided", outcome: null, declared: null, ...f })),
    ...over,
  });
  const run = (stages: ObservedStage[]): ObservedRun => ({ caseId: "c", facts: [], withdrawal: null, configEdit: null, stages });
  const posted = (reset: boolean | undefined): StagePostBody[] => [{ seq: 1, kind: "double_elim", name: "DE", config: reset === undefined ? {} : { bracketReset: reset }, progression: null } as StagePostBody];

  it("a single-match stage that stored the setting off and drew no gf-reset passes, and the items are counted", () => {
    const items = singleMatchItems(posted(false), run([stage()]));
    expect(failing(items)).toEqual([]);
    expect(items.length).toBe(4); // posted off, stored off, no gf-reset, the grand final is there
  });

  it("each defect reds on its own: the posted body still resets, the product stored it on, a gf-reset was drawn, there is no grand final", () => {
    const reds: readonly [string, StagePostBody[], ObservedRun, RegExp][] = [
      ["posted on", posted(true), run([stage()]), /posted bracketReset true/],
      ["posted nothing", posted(undefined), run([stage()]), /posted bracketReset undefined/],
      ["stored on", posted(false), run([stage({ config: { bracketReset: true } })]), /stored bracketReset true/],
      ["stored nothing", posted(false), run([stage({ config: {} })]), /stored bracketReset undefined/],
      ["a gf-reset drawn", posted(false), run([stage({}, [{ extKey: "gf", isFinal: true }, { extKey: "gf-reset", isFinal: true, status: "void" }])]), /drew 1 gf-reset row/],
      ["no grand final", posted(false), run([stage({}, [{ extKey: "wb-r0-i0" }])]), /drew 0 grand final/],
    ];
    let seen = 0;
    for (const [label, body, observed, why] of reds) {
      const bad = failing(singleMatchItems(body, observed)).join(" | ");
      expect(bad, label).toMatch(why);
      seen++;
    }
    expect(seen).toBe(reds.length);
  });

  it("zero double elimination stages is no pass: the assertion fails on zero items (R25)", () => {
    expect(singleMatchItems(posted(false), run([stage({ kind: "league" })]))).toEqual([]);
  });
});

describe("W6B_SINGLE_MATCH through a driver: the script drives the single-match row end to end on the double elimination fake", () => {
  it("runs, posts the setting off, completes the stage, and every assertion it returns passes with items counted (the fake draws no reset, as a product does not with it off)", async () => {
    const sport = "generic";
    const variant = "win_loss";
    const driver = new FakeKnockoutDriver({ doubleElim: true });
    const spec = { caseId: `${W6B_ROW}|${sport}|${variant}|W6B_SINGLE_MATCH`, row: W6B_ROW, sport, variant, scenario: "W6B_SINGLE_MATCH" as const, canary: false };
    const ctx: ScenarioContext = { driver, spec, orgSlug: "o", cfg: resolveSportCfg(sport, variant), tag: "t", denied: [] };
    const out = await SCENARIOS.W6B_SINGLE_MATCH.run(ctx);
    const own = out.assertions.find((a) => a.id === SINGLE_MATCH_CHECK);
    expect(own, "the scenario returns its own check").toBeDefined();
    expect(own!.verdict).toBe("pass");
    expect(own!.checked).toBeGreaterThan(0);
    expect(out.assertions.filter((a) => a.verdict === "fail").map((a) => `${a.id}: ${a.evidence.join("; ")}`)).toEqual([]);
    expect(out.assertions.length).toBeGreaterThan(1);
    const de = out.observed.stages.find((s) => s.kind === "double_elim")!;
    expect(de.config.bracketReset).toBe(false);
    expect(de.complete?.completed).toBe(true);
    expect(de.fixtures.some((f) => f.extKey === "gf-reset")).toBe(false);
  });
});
