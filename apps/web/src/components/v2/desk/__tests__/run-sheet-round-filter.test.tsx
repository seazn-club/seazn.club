// Task 22 (#279), review fix 1: the Fixtures tab's Round filter picks ONE STAGE's round. It used to match a round NUMBER across every
// stage and always say "Round N", so on a groups-then-knockout division "Round 2" meant a group round AND the final, and the knockout's
// own bars (which say "Final") did not match the filter's words. Now each option is one stage's one round, said as that stage's bars
// say it (`bracketRoundLabel` for a knockout, "Round N" for the rest), under a group per stage when more than one stage has rounds.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import { StageKind } from "@seazn/engine/core";
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import { msg } from "@/lib/messages";
import type { RunSheetFixture } from "@/lib/run-sheet-groups";
import { RunSheetFilterBar, roundFilterGroups, runSheetKeeps, type RunSheetKeepContext } from "@/components/v2/desk/run-sheet";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));

function fx(id: string, stage: string, round: number, o: Partial<RunSheetFixture> = {}): RunSheetFixture {
  return {
    id, stage_id: stage, fixture_no: 1, round_no: round, seq_in_round: 1, scheduled_at: null, status: "scheduled",
    court_name: null, court_id: null, venue_name: null, officials: [], outcome: null,
    home_entrant_id: "e1", away_entrant_id: "e2", home_slot_label: null, away_slot_label: null,
    lane: null, is_final: false, third_place: false, conditional: false, ext_key: null, ...o,
  };
}

const STAGES = [
  { id: "g", kind: "group", name: "Groups" },
  { id: "k", kind: "knockout", name: "Playoffs" },
];
// Three group rounds, then a knockout of four: two semi-finals (round 1) and the final (round 2) - the final shares its round NUMBER
// with group round 2, which is exactly what the number-only filter could not tell apart.
const GROUP_R2 = fx("g2", "g", 2);
const SEMI_A = fx("ka", "k", 1);
const SEMI_B = fx("kb", "k", 1, { seq_in_round: 2 });
const FINAL = fx("kf", "k", 2, { is_final: true });
const FIXTURES = [fx("g1", "g", 1), GROUP_R2, fx("g3", "g", 3), SEMI_A, SEMI_B, FINAL];

const CTX: RunSheetKeepContext = { stageId: null, tz: "UTC", today: "2026-09-05", nowMs: Date.UTC(2026, 8, 5, 12), matchMinutes: 60 };

describe("the Round filter picks one stage's round", () => {
  it("offers the knockout's Final under the knockout, and picking it keeps that round of that stage only", () => {
    const groups = roundFilterGroups(msg, STAGES, FIXTURES, []);
    expect(groups.map((g) => g.stageName)).toEqual(["Groups", "Playoffs"]);
    // The words are the dictionary's: "Round N" for the groups, the knockout's named rounds for the playoffs.
    const round = (n: number) => en["schedule.round"].replace("{n}", String(n));
    expect(groups[0]!.options.map((o) => o.label)).toEqual([round(1), round(2), round(3)]);
    expect(groups[1]!.options.map((o) => o.label)).toEqual([en["bracket.round.semi"], en["bracket.round.final"]]);
    expect(groups[1]!.options.map((o) => o.label), "the knockout's final is not called Round 2").not.toContain(round(2));

    const final = { stageId: "k", round: 2 };
    expect(runSheetKeeps(FINAL, "all", { ...CTX, round: final })).toBe(true);
    expect(runSheetKeeps(GROUP_R2, "all", { ...CTX, round: final }), "the group stage's round 2 has the same number and is not kept").toBe(false);
    expect(runSheetKeeps(SEMI_A, "all", { ...CTX, round: final })).toBe(false);
    expect(runSheetKeeps(SEMI_A, "all", { ...CTX, round: null }), "positive pair: with no round picked every row is kept").toBe(true);
  });

  it("draws a group per stage when more than one stage has rounds, and none when only one does", () => {
    const draw = (stages: typeof STAGES, fixtures: RunSheetFixture[]) =>
      renderToStaticMarkup(
        <RunSheetFilterBar
          blocks={[]} tz="UTC" nowMs={CTX.nowMs} matchMinutes={60} filter="all" onFilter={() => {}}
          rounds={roundFilterGroups(msg, stages, fixtures, [])} round={null} onRound={() => {}}
        />,
      );
    const two = draw(STAGES, FIXTURES);
    expect(two).toContain('<optgroup label="Groups">');
    expect(two).toContain('<optgroup label="Playoffs">');
    expect(two).toContain(`>${en["bracket.round.final"]}</option>`);
    const one = draw([STAGES[0]!], FIXTURES.filter((f) => f.stage_id === "g"));
    expect(one, "premise: the filter is drawn for a stage of three rounds").toContain('data-testid="run-sheet-round-filter"');
    expect(one).not.toContain("<optgroup");
    // A single round is nothing to pick between: no filter at all.
    expect(draw([STAGES[0]!], [fx("only", "g", 1)])).not.toContain('data-testid="run-sheet-round-filter"');
  });

  it("a ladder has no rounds to pick (each challenge is one match): no filter for a ladder alone, and only the knockout's rounds beside one", () => {
    const ladder = { id: "l", kind: "ladder", name: "Ladder" };
    const challenges = [fx("c1", "l", 1), fx("c2", "l", 2), fx("c3", "l", 3)];
    expect(roundFilterGroups(msg, [ladder], challenges, [])).toEqual([]);
    expect(roundFilterGroups(msg, [ladder, STAGES[1]!], [...challenges, SEMI_A, SEMI_B, FINAL], []).map((g) => g.stageName)).toEqual(["Playoffs"]);
    expect(
      renderToStaticMarkup(
        <RunSheetFilterBar
          blocks={[]} tz="UTC" nowMs={CTX.nowMs} matchMinutes={60} filter="all" onFilter={() => {}}
          rounds={roundFilterGroups(msg, [ladder], challenges, [])} round={null} onRound={() => {}}
        />,
      ),
    ).not.toContain('data-testid="run-sheet-round-filter"');
  });

  it("offers every round of a stage of ANY kind but a ladder, named as that kind's bars name it, and picking one keeps that round only", () => {
    let checked = 0;
    const kinds = StageKind.options.filter((k) => k !== "ladder");
    for (const kind of kinds) {
      const stage = { id: "s", kind, name: "Stage" };
      const rows = [fx("r1", "s", 1), fx("r2", "s", 2), fx("r3", "s", 3, { is_final: true })];
      const groups = roundFilterGroups(msg, [stage], rows, []);
      expect(groups, `${kind}: one group for its one stage`).toHaveLength(1);
      const options = groups[0]!.options;
      expect(options.map((o) => o.round), `${kind}: its three rounds, ascending`).toEqual([1, 2, 3]);
      for (const o of options) expect(o.label.trim(), `${kind} round ${o.round} has a name`).not.toBe("");
      if (!BRACKET_STAGE_KINDS.has(kind)) expect(options.map((o) => o.label), `${kind}: "Round N"`).toEqual(["Round 1", "Round 2", "Round 3"]);
      const kept = rows.filter((f) => runSheetKeeps(f, "all", { ...CTX, round: { stageId: "s", round: 2 } })).map((f) => f.id);
      expect(kept, `${kind}: round 2 only`).toEqual(["r2"]);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every stage kind the engine declares, but the ladder").toBe(StageKind.options.length - 1);
    expect(checked).toBeGreaterThan(3);
  });
});
