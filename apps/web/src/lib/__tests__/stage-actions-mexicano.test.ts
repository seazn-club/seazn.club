// W7a app PR A Task 10 (RB7-M5, M6; O3, E15): the stage card's buttons for a mexicano session. Draw next round leads once every court of the
// highest round is terminal and is disabled, naming the open courts, while any is not; Finish (the existing Complete) sits beside it, enabled
// when nothing is open. The door's input is `mexicanoDoor` over the stored fixture rows - the same terminal set Finish's open count reads -
// and the expected answers below are the rulebook's (M5: "the stage offers Draw next round and Finish"; M6: "disabled with the reason
// (court 2 still playing)"), typed by hand.
import { describe, expect, it } from "vitest";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { mexicanoDoor, mexicanoDoorVerdict, type DoorFixture } from "@/lib/americano-door";
import { stageActions, stageCounts, type StageActionInput, type StageButton } from "@/lib/stage-card/summaries";

const on = (action: StageButton["action"]): StageButton => ({ action, enabled: true });
const off = (action: StageButton["action"]): StageButton => ({ action, enabled: false });

/** Round 1 (two courts) as stored, then round 2's courts with the given statuses. */
const twoRounds = (r2: readonly string[]): DoorFixture[] => [
  { round_no: 1, seq_in_round: 1, status: "decided" },
  { round_no: 1, seq_in_round: 2, status: "decided" },
  ...r2.map((status, i) => ({ round_no: 2, seq_in_round: i + 1, status })),
];

/** The card's input for a started mexicano, from its fixture rows - as a caller builds it (`stageCounts` + `mexicanoDoor`). */
function mexicanoInput(fixtures: readonly DoorFixture[]): StageActionInput {
  const counts = stageCounts(fixtures);
  return {
    status: "active", ...counts, hasFixtures: fixtures.length > 0, adhoc: false, pairNext: false, canUnpair: false, updateDraw: false,
    mexicano: mexicanoDoor(fixtures),
  };
}

describe("RB7-M5 the mexicano door on the stage card", () => {
  it("RB7-M5 stageActions offers Draw next round as the lead once the round is terminal", () => {
    // differential: today the card offered the lone Complete (blog tripwire D2) - no way to draw round two.
    expect(stageActions(mexicanoInput(twoRounds(["decided", "decided"])))).toEqual({ primary: on("draw_next"), secondary: [on("complete")] });
  });

  it("RB7-O3 after a game-out abandon both Draw next round and Finish are offered", () => {
    expect(stageActions(mexicanoInput(twoRounds(["decided", "abandoned"])))).toEqual({ primary: on("draw_next"), secondary: [on("complete")] });
  });

  it("RB7-E15 after a cancelled court both Draw next round and Finish are offered", () => {
    expect(stageActions(mexicanoInput(twoRounds(["cancelled", "decided"])))).toEqual({ primary: on("draw_next"), secondary: [on("complete")] });
  });

  it("RB7-M6 stageActions disables Draw next round while any court is open, with those courts", () => {
    // M6's own example: court 2 still playing.
    const live = twoRounds(["decided", "in_play"]);
    expect(mexicanoDoor(live)).toEqual({ drawable: false, openCourts: [2] });
    expect(stageActions(mexicanoInput(live))).toEqual({ primary: off("draw_next"), secondary: [off("complete")] });
    // Three courts, two open (one not begun, one held for a decision): both named, in court order.
    const three = [...twoRounds(["needs_decision", "forfeited", "scheduled"])];
    expect(mexicanoDoor(three)).toEqual({ drawable: false, openCourts: [1, 3] });
    expect(stageActions(mexicanoInput(three)).primary).toEqual(off("draw_next"));
  });

  it("RB7-M6 the door reads every stored status the way the one terminal set does (swept, counted)", () => {
    // The rulebook's five terminal statuses (global constraints "Terminal"); everything else holds the round open.
    const TERMINAL = new Set(["decided", "finalized", "forfeited", "abandoned", "cancelled"]);
    let checked = 0;
    for (const status of FIXTURE_STATUSES) {
      const door = mexicanoDoor(twoRounds(["decided", status]));
      expect(door, status).toEqual(TERMINAL.has(status) ? { drawable: true, openCourts: [] } : { drawable: false, openCourts: [2] });
      checked++;
    }
    expect(checked).toBe(FIXTURE_STATUSES.length);
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  it("RB7-M5 the door waits on the HIGHEST round only, and a stage with no fixture has no door", () => {
    // Empty case first: nothing drawn, nothing to finish - the first round is Generate's.
    expect(mexicanoDoor([])).toEqual({ drawable: false, openCourts: [] });
    // An earlier round's state is not the door's question (it was terminal when the next was drawn).
    expect(mexicanoDoor([{ round_no: 1, seq_in_round: 1, status: "in_play" }, { round_no: 2, seq_in_round: 1, status: "decided" }])).toEqual({ drawable: true, openCourts: [] });
    // Fix round 1 (m5): an open court with no number shuts the door and names no court (null) - never a throw (a 500 at Start/Generate).
    expect(mexicanoDoor([{ round_no: 1, seq_in_round: null, status: "scheduled" }, { round_no: 1, seq_in_round: 2, status: "in_play" }])).toEqual({ drawable: false, openCourts: null });
    // A terminal court with no number is not a question: the round is done.
    expect(mexicanoDoor([{ round_no: 1, seq_in_round: null, status: "decided" }])).toEqual({ drawable: true, openCourts: [] });
  });

  it("RB7-M5 stageActions without mexicano input answers exactly as before", () => {
    // The blog tripwire's input (blog-held-posts.test.ts D2): the lone Complete, until the rail passes the door's input (Task 11).
    const tripwire: StageActionInput = {
      status: "active", played: 2, inPlay: 0, unplayed: 0, hasFixtures: true, adhoc: false, pairNext: false, canUnpair: false, updateDraw: false,
    };
    expect(stageActions(tripwire)).toEqual({ primary: on("complete"), secondary: [] });
    // And over the whole input grid, `mexicano` absent is today's answer: no `draw_next` anywhere.
    let checked = 0;
    for (const status of ["pending", "active", "complete"])
      for (const played of [0, 2]) for (const inPlay of [0, 1]) for (const unplayed of [0, 1]) for (const hasFixtures of [false, true])
        for (const adhoc of [false, true]) for (const pairNext of [false, true]) {
          const got = stageActions({ status, played, inPlay, unplayed, hasFixtures, adhoc, pairNext, canUnpair: false, updateDraw: false });
          expect([got.primary, ...got.secondary].some((b) => b?.action === "draw_next"), JSON.stringify({ status, played, inPlay, unplayed })).toBe(false);
          checked++;
        }
    expect(checked).toBe(3 * 2 * 2 * 2 * 2 * 2 * 2);
  });

  it("RB7-M5 a complete mexicano offers nothing, and one not started is Generate's", () => {
    expect(stageActions({ ...mexicanoInput(twoRounds(["decided", "decided"])), status: "complete" })).toEqual({ primary: null, secondary: [] });
    const notStarted: StageActionInput = {
      status: "pending", played: 0, inPlay: 0, unplayed: 0, hasFixtures: false, adhoc: false, pairNext: false, canUnpair: false, updateDraw: false,
      mexicano: mexicanoDoor([]),
    };
    expect(stageActions(notStarted)).toEqual({ primary: on("generate"), secondary: [] });
  });
});

// Fix round 1 (m1, m5): the server's verdict over the same rows - every caller other than the door waits quietly (today's `[]`); the door
// refuses by name. Pure: `fixtures.seq_in_round` is NOT NULL in the schema, so the unnumbered-court case is reachable only here.
describe("W7a Task 10 fix round 1: the server's door verdict", () => {
  const thrown = (f: () => unknown): { status?: number; code?: string; extra?: Record<string, unknown> } | null => {
    try {
      f();
      return null;
    } catch (err) {
      return err as { status?: number; code?: string; extra?: Record<string, unknown> };
    }
  };
  it("RB7-M5 no round drawn: Generate and Start draw round 1; the door is refused STAGE_NOT_READY mexicano_not_drawn", () => {
    expect(mexicanoDoorVerdict([], "s1", false)).toBe("draw");
    const e = thrown(() => mexicanoDoorVerdict([], "s1", true));
    expect(e && [e.status, e.code, e.extra]).toEqual([422, "STAGE_NOT_READY", { stage_id: "s1", reason: "mexicano_not_drawn" }]);
  });
  it("RB7-M6 an open court with no number: every other caller waits quietly; the door is refused naming no court, never a plain Error", () => {
    const rows: DoorFixture[] = [{ round_no: 2, seq_in_round: null, status: "scheduled" }, { round_no: 2, seq_in_round: 1, status: "decided" }];
    expect(mexicanoDoorVerdict(rows, "s1", false)).toBe("wait");
    const e = thrown(() => mexicanoDoorVerdict(rows, "s1", true));
    expect(e && [e.status, e.code, e.extra]).toEqual([409, "MEXICANO_ROUND_OPEN", { stage_id: "s1", round: 2 }]);
  });
  it("RB7-M6 a numbered open court: wait, or the door's refusal naming it; a finished round: draw for both", () => {
    const open: DoorFixture[] = [{ round_no: 1, seq_in_round: 1, status: "decided" }, { round_no: 1, seq_in_round: 2, status: "in_play" }];
    expect(mexicanoDoorVerdict(open, "s1", false)).toBe("wait");
    const e = thrown(() => mexicanoDoorVerdict(open, "s1", true));
    expect(e && [e.status, e.code, e.extra]).toEqual([409, "MEXICANO_ROUND_OPEN", { stage_id: "s1", round: 1, courts: [2] }]);
    const done: DoorFixture[] = [{ round_no: 1, seq_in_round: 1, status: "decided" }, { round_no: 1, seq_in_round: 2, status: "abandoned" }];
    expect([mexicanoDoorVerdict(done, "s1", false), mexicanoDoorVerdict(done, "s1", true)]).toEqual(["draw", "draw"]);
  });
});
