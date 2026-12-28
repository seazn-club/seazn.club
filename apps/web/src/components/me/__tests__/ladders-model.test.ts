// W7b PR 2 T5: what the Ladders tab makes of a ladder before it draws it. The empty case first: a ladder with no challenge at all.
import { describe, expect, it } from "vitest";
import { ladderNotice, ladderEffect, rungSay, stepOf, windowOf } from "../ladders/ladders-model";
import { accepted, block, challenge, ME, myLadder, reach, report } from "./_my-ladder-fixture";

const KHAN = "Khan & Ellis";
const FRASER = "Fraser & Sato";

describe("stepOf: where a challenge stands for the reader", () => {
  it("each step of a challenge, from sent to decided by the organiser", () => {
    const at = (c: ReturnType<typeof challenge>, state: "running" | "not_started" = "running") => stepOf(myLadder({ state, challenges: [c] }), c);
    expect(at(challenge(FRASER, ME))).toBe("asked");
    expect(at(challenge(ME, KHAN))).toBe("waiting");
    expect(at(accepted(ME, KHAN))).toBe("play");
    // No form for this sport, or a division that has not started.
    expect(at(accepted(ME, KHAN, { score_form: null, can: { accept: false, report: false, answer: false, change: false } }))).toBe("organiser");
    expect(at(accepted(ME, KHAN, { can: { accept: false, report: false, answer: false, change: false } }), "not_started")).toBe("notStarted");
    expect(at(accepted(ME, KHAN, { match_status: "in_play", can: { accept: false, report: false, answer: false, change: false } }))).toBe("scoring");
    const waits = { accept: false, report: false, answer: false, change: false };
    expect(at(accepted(ME, KHAN, { report: report(KHAN), can: { ...waits, answer: true } }))).toBe("answer");
    expect(at(accepted(ME, KHAN, { report: report(ME), can: waits }))).toBe("reported");
    expect(at(accepted(ME, KHAN, { report: report(ME, { disputed_at: "2026-12-27T12:00:00.000Z", counts_at: null }), can: waits }))).toBe("disputed");
  });
});

describe("windowOf: the rungs around the reader", () => {
  it("the rungs in reach, the reader's and the one below", () => {
    expect(windowOf(myLadder())).toEqual({ top: 3, bottom: 7 });
  });

  it("somebody who challenges from further down is on it", () => {
    expect(windowOf(myLadder({ challenges: [challenge("Bauer & Hill", ME)] }))).toEqual({ top: 3, bottom: 9 });
  });

  it("a long reach is cut, and the top and bottom rungs end it", () => {
    const { rungs } = myLadder();
    const last = { entrant_id: "lopez-grant", name: "Lopez & Grant", rung: 10, away: false, last: null };
    const far = rungs.slice(0, 9).reverse().map((r) => ({ entrant_id: r.entrant_id, blocked: null }));
    expect(windowOf(myLadder({ mine: [{ ...last, reach: far }] }))).toEqual({ top: 2, bottom: 10 });
    expect(windowOf(myLadder({ mine: [{ ...last, rung: 1, reach: [] }] }))).toEqual({ top: 1, bottom: 2 });
  });
});

describe("ladderNotice: the one line above the rungs", () => {
  const notice = (over: Parameters<typeof myLadder>[0]) => ladderNotice(myLadder(over));
  const mine = (over: object) => [{ ...myLadder().mine[0]!, ...over }];
  const all = (code: Parameters<typeof block>[0], side: "challenger" | null = null) =>
    reach(Object.fromEntries(["Mori & Bell", "Osei & Lindqvist", KHAN].map((n) => [n, block(code, side)])));

  it("says what a win does while there is somebody to challenge, and otherwise what stops it", () => {
    expect(notice({})).toBe("intro");
    expect(notice({ state: "not_started", mine: mine({ reach: all("LADDER_NOT_STARTED") }) })).toBe("notStarted");
    expect(notice({ mine: mine({ reach: all("SCHEDULE_LOCKED") }) })).toBe("locked");
    expect(notice({ mine: mine({ away: true, reach: all("LADDER_CHALLENGER_AWAY", "challenger") }) })).toBe("away");
    expect(notice({ mine: mine({ rung: 1, reach: [] }) })).toBe("top");
    expect(notice({ mine: mine({ reach: all("LADDER_CHALLENGE_SENT_LIMIT", "challenger") }) })).toBe("sentLimit");
    expect(notice({ mine: mine({ reach: all("LADDER_OPPONENT_AWAY") }) })).toBe("nobody");
    expect(notice({ state: "finished", mine: mine({ reach: [] }) })).toBeNull();
  });
});

describe("rungSay: what a rung is to the reader", () => {
  it("free, asked already, challenging them, out of reach, and stopped for a reason", () => {
    const wait = block("LADDER_REMATCH_COOLDOWN", null, { until: "2027-01-02T19:30:00.000Z", days: 7 });
    const l = myLadder({
      challenges: [challenge(ME, "Mori & Bell"), challenge(FRASER, ME)],
      mine: [{ ...myLadder().mine[0]!, reach: reach({ "Mori & Bell": block("LADDER_CHALLENGE_ALREADY_OPEN"), [KHAN]: wait }) }],
    });
    const say = (rung: number) => rungSay(l, l.rungs[rung - 1]!);
    expect(say(5)).toEqual({ kind: "yours" });
    expect(say(7)).toEqual({ kind: "theirs" });
    expect(say(4)).toEqual({ kind: "free", from: "petrov-dunn" });
    expect(say(3)).toEqual({ kind: "blocked", block: wait });
    expect(say(6)).toEqual({ kind: "me" });
    expect(say(9)).toEqual({ kind: "other" });
  });
});

describe("ladderEffect: what a result does to the ladder", () => {
  it("only a challenger's win moves anybody, whichever side reads it", () => {
    const [sent, received] = [accepted(ME, KHAN), accepted(FRASER, ME)];
    expect(ladderEffect(sent, "petrov-dunn")).toEqual({ key: "me.ladder.out.youTake", vars: { n: 3 } });
    expect(ladderEffect(sent, "khan-ellis")).toEqual({ key: "ladder.out.stays", vars: { name: KHAN } });
    expect(ladderEffect(received, "petrov-dunn")).toEqual({ key: "me.ladder.out.youStay", vars: {} });
    expect(ladderEffect(received, "fraser-sato")).toEqual({ key: "ladder.out.takes", vars: { name: FRASER, n: 6 } });
    expect(ladderEffect(sent, null)).toEqual({ key: "ladder.out.level", vars: {} });
  });
});
