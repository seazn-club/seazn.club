// W5 follow-ups C: the paged Schedule's pure choices - which rounds a chip lists and in what order, what a header counts under a
// chip, which teams a typed query suggests, and where a folded round is asked for. The rounds here are hand-built headers; the
// expected values are read off them, never off the helpers.
import { describe, expect, it } from "vitest";
import { chipCount, roundsForChip, roundsUrl, teamSuggestions, type PagedChip } from "../paged-schedule";
import { pageSchedule, type PagedScheduleGroup } from "@/lib/schedule-paging";

const g = (roundNo: number, live: number, upcoming: number, result: number): PagedScheduleGroup => ({
  key: JSON.stringify(["lg", `Round ${roundNo}`]),
  state: live > 0 ? "live" : upcoming === 0 ? "finished" : "upcoming",
  open: live > 0,
  total: live + upcoming + result,
  live,
  upcoming,
  result,
  label: `Round ${roundNo}`,
  stageId: "lg",
  roundNo,
  catchUp: false,
  sitsOut: null,
  anchorAt: null,
});
const rounds = [g(1, 0, 0, 4), g(2, 0, 0, 4), g(3, 2, 1, 1), g(4, 0, 4, 0), g(5, 0, 4, 0)];

describe("paged Schedule helpers", () => {
  it("All lists every round in play order; a chip lists only the rounds holding one of its matches; Results most recent first", () => {
    const want: Record<PagedChip, number[]> = { all: [1, 2, 3, 4, 5], live: [3], upcoming: [3, 4, 5], result: [3, 2, 1] };
    let checked = 0;
    for (const chip of Object.keys(want) as PagedChip[]) {
      expect(roundsForChip(rounds, chip).map((r) => r.roundNo), chip).toEqual(want[chip]);
      checked += 1;
    }
    expect(checked).toBe(4);
    expect(roundsForChip([], "live"), "the empty division lists nothing").toEqual([]);
    expect(rounds.map((r) => r.roundNo), "the input is not reordered in place").toEqual([1, 2, 3, 4, 5]);
  });

  it("a header counts every match under All and only the chip's own under a chip", () => {
    const r3 = rounds[2]!;
    expect([chipCount(r3, "all"), chipCount(r3, "live"), chipCount(r3, "upcoming"), chipCount(r3, "result")]).toEqual([4, 2, 1, 1]);
  });

  it("team suggestions match inside a name, ignore case and accents, sort by name and stop at the limit", () => {
    const names = { a: "Zoë Brand", b: "Chloé Martin", c: "zoe Adams", d: "Bram" };
    expect(teamSuggestions(names, "zoe").map((s) => s.name)).toEqual(["Zoë Brand", "zoe Adams"].sort((x, y) => x.localeCompare(y)));
    expect(teamSuggestions(names, "CHLOE").map((s) => s.id)).toEqual(["b"]);
    expect(teamSuggestions(names, "  ")).toEqual([]);
    expect(teamSuggestions(names, "nobody")).toEqual([]);
    expect(teamSuggestions(names, "a", 2)).toHaveLength(2);
  });

  it("a folded round and a team are asked for beside the division page, encoded", () => {
    const key = JSON.stringify(["lg", "Round 8"]);
    expect(roundsUrl("/live/o/c/d", { round: key })).toBe(`/live/o/c/d/rounds?round=${encodeURIComponent(key)}`);
    expect(roundsUrl("/live/o/c/d", { entrant: "e 1" })).toBe("/live/o/c/d/rounds?entrant=e%201");
  });
});

// P1 G3 #77 (owner 14 Dec): a bye row is listed in its round, so a player can see why they have no match, and no header counts it.
describe("paged Schedule: byes are listed and never counted", () => {
  const byeLabel = { key: "bracket.slot.bye", params: {} };
  const row = (id: string, round_no: number, away: string | null, status = "decided") => ({
    id,
    stage_id: "s1",
    round_no,
    seq_in_round: Number(id.slice(1)),
    status,
    scheduled_at: null,
    ext_key: null,
    home_entrant_id: `h${id}`,
    away_entrant_id: away,
    home_slot_label: null,
    away_slot_label: away === null ? byeLabel : null,
    outcome: away === null ? { kind: "award", winner: `h${id}`, reason: "bye" } : status === "decided" ? { kind: "win", winner: away } : null,
  });
  // Round 1: two results and a bye. Round 2: a bye and nothing else.
  const fixtures = [row("m1", 1, "a"), row("m2", 1, "b"), row("m3", 1, null, "forfeited"), row("m4", 2, null, "forfeited")];
  const { groups, rowsOf } = pageSchedule(fixtures, { roundLabels: {}, stageOrder: { s1: 1 }, stageNames: { s1: "League" } });

  it("a header counts the round's matches, keeps its byes apart, and the rows still hold them", () => {
    expect(groups.map((g) => [g.roundNo, g.total, g.live, g.upcoming, g.result, g.byes?.result ?? 0])).toEqual([
      [1, 2, 0, 0, 2, 1],
      [2, 0, 0, 0, 0, 1],
    ]);
    expect(groups.map((g) => rowsOf.get(g.key)!.length)).toEqual([3, 1]);
    expect(groups.map((g) => [chipCount(g, "all"), chipCount(g, "result")])).toEqual([[2, 2], [0, 0]]);
  });

  it("a round holding only byes still lists under the chip that shows them, and under no other", () => {
    expect(roundsForChip(groups, "result").map((g) => g.roundNo)).toEqual([2, 1]);
    expect(roundsForChip(groups, "upcoming")).toEqual([]);
    expect(roundsForChip(groups, "live")).toEqual([]);
  });

  it("a round with no bye says nothing about byes", () => {
    const plain = pageSchedule([row("m1", 1, "a")], { roundLabels: {}, stageOrder: { s1: 1 }, stageNames: { s1: "League" } });
    expect("byes" in plain.groups[0]!).toBe(false);
  });
});
