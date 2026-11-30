// W6 Task 14c (owner option C, public half): the BIG public schedule (paged by round: the division page and the round loader) leaves a stored VOID line
// out too - one seam, `plan()`, so the page's rounds and a round loaded on a tap agree. The void lines are the reference's (`doubleElimDeadLines`).
import { describe, expect, it } from "vitest";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { pagedScheduleData, scheduleRoundsAnswer, type PublicScheduleContext } from "../schedule-paging";

const voidKey = doubleElimDeadLines(5).filter((d) => d.dead === 2).map((d) => `lb-r${d.round - 1}-i${d.game - 1}`)[0]!;
const row = (id: string, o: Record<string, unknown>) => ({
  id, stage_id: "s", pool_id: null, round_no: 5, seq_in_round: 1, status: "scheduled", scheduled_at: null, outcome: null, home_entrant_id: "e1", away_entrant_id: "e2",
  home_slot_label: null, away_slot_label: null, ext_key: null, ...o,
});
const fixtures = [
  row("real", {}),
  row("void", { seq_in_round: 2, status: "abandoned", home_entrant_id: null, away_entrant_id: null, ext_key: voidKey }),
  row("real2", { round_no: 6, seq_in_round: 1 }),
];
const data = (fx: unknown[]) => ({ fixtures: fx }) as never;
const ctx = {
  entrantNames: { e1: "One", e2: "Two" }, entrantStatuses: {}, slotLabels: {}, roundLabels: { real: "Losers 1", void: "Losers 1", real2: "Losers 2" },
  copy: { forfeit: undefined }, stageOrder: { s: 1 }, stageNames: { s: "Stage" }, sitsOut: {},
} as unknown as PublicScheduleContext;

describe("W6 the paged public schedule leaves a void line out", () => {
  it("W6 anti-vacuity: the fixtures include the reference's void line, and the page lists both real rounds", () => {
    expect(voidKey).toBe("lb-r0-i1");
    const keys = pagedScheduleData(data(fixtures.filter((f) => f.id !== "void")), ctx).groups.map((g) => g.key);
    expect(keys.length, "two rounds without the void line").toBe(2);
  });

  it("W6 no round's rows hold the void line, via the page's own plan and via the round loader", () => {
    const groups = pagedScheduleData(data(fixtures), ctx).groups;
    expect(groups.map((g) => g.key).length, "still two rounds").toBe(2);
    let checked = 0;
    for (const g of groups) {
      const answer = scheduleRoundsAnswer(data(fixtures), ctx, { round: g.key });
      expect(answer?.kind).toBe("round");
      const ids = (answer as { rows: { id: string }[] }).rows.map((r) => r.id);
      expect(ids, g.key).not.toContain("void");
      expect(ids.length, `${g.key}: has its real row`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("W6 a division whose only line is void pages no round at all (never an empty header)", () => {
    expect(pagedScheduleData(data(fixtures.filter((f) => f.id === "void")), ctx).groups).toEqual([]);
  });
});
