// What goes where on /me's Officiating tab, and in what order. The clock is 27 December 2026, 12:00 UTC.
import { describe, expect, it } from "vitest";
import type { MyOfficiatingAssignment } from "@/server/usecases/me-officiating";
import {
  canTakeBack,
  isScoringTime,
  matchesOf,
  officiatingSections,
  standingOf,
  withAnswer,
  type DayGroup,
} from "../officiating-model";
import { duty } from "./officiating-rows";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const sections = (rows: MyOfficiatingAssignment[]) => officiatingSections(matchesOf(rows), NOW);
/** ["2026-12-28: a, b", ...] */
const days = (groups: readonly DayGroup[]) => groups.map((g) => `${g.day}: ${g.matches.map((m) => m.fixture_id).join(", ")}`);

describe("officiating tab: one entry for each match", () => {
  it("nobody assigned: nothing in any section, and no next match", () => {
    expect(sections([])).toEqual({ next: null, waiting: [], waitingCount: 0, accepted: [], declined: [] });
  });

  it("two roles on one match are one match, and one role still waiting makes it need an answer", () => {
    const matches = matchesOf([
      duty("a", "2026-12-28T10:00:00Z", "accepted", { role_key: "scorer" }),
      duty("a", "2026-12-28T10:00:00Z", "pending", { role_key: "umpire" }),
      duty("b", "2026-12-28T11:00:00Z", "accepted"),
    ]);
    expect(matches.map((m) => [m.fixture_id, m.roles.map((r) => r.role_key), standingOf(m)])).toEqual([
      ["a", ["scorer", "umpire"], "pending"],
      ["b", ["referee"], "accepted"],
    ]);
  });

  it("each section goes day by day at the venue, no date last, and counts matches, not roles", () => {
    // As the server sends them: by start, no date last.
    const s = sections([
      duty("early", "2026-12-27T20:00:00Z", "pending", { role_key: "scorer" }),
      duty("early", "2026-12-27T20:00:00Z", "pending", { role_key: "umpire" }),
      // 21:00 UTC on the 28th is the 29th in Delhi, so it stands with the 29th's, after a later start on the 28th.
      duty("delhi", "2026-12-28T21:00:00Z", "pending", { venue_tz: "Asia/Kolkata" }),
      duty("evening", "2026-12-28T22:00:00Z", "pending"),
      duty("late", "2026-12-29T09:00:00Z", "pending"),
      duty("no", "2026-12-30T09:00:00Z", "declined"),
      duty("none", null, "pending"),
    ]);
    expect(days(s.waiting)).toEqual(["2026-12-27: early", "2026-12-28: evening", "2026-12-29: delhi, late", "null: none"]);
    expect(s.waitingCount).toBe(5);
    expect(days(s.declined)).toEqual(["2026-12-30: no"]);
  });
});

describe("officiating tab: the next match", () => {
  const soon = duty("soon", "2026-12-27T15:00:00Z", "accepted");
  const later = duty("later", "2026-12-28T15:00:00Z", "accepted");
  // The clock is 12:00: one minute less than two hours late, and two hours late.
  const late = duty("late", "2026-12-27T10:01:00Z", "accepted");
  const lateToo = duty("late-too", "2026-12-27T11:00:00Z", "accepted");
  const never = duty("never-closed", "2026-12-27T10:00:00Z", "accepted");
  const held = duty("held", "2026-12-27T09:00:00Z", "accepted", { fixture_status: "needs_decision" });
  // Yesterday's: one the organiser has not settled, and one in play that nobody has scored for a day.
  const heldOld = duty("held-old", "2026-12-26T23:30:00Z", "accepted", { fixture_status: "needs_decision" });
  const stale = duty("stale", "2026-12-26T11:00:00Z", "accepted", { fixture_status: "in_play", live_stale: true });
  const live = duty("live", "2026-12-27T11:30:00Z", "accepted", { fixture_status: "in_play" });
  const asked = duty("asked", "2026-12-27T12:30:00Z", "pending");
  const undated = duty("undated", null, "accepted");

  it("in play, then held today, then running late, then the nearest accepted start ahead; it is not repeated under Accepted", () => {
    const cases: [MyOfficiatingAssignment[], string | null][] = [
      [[stale, heldOld, live, soon], "live"],
      [[stale, heldOld, soon], "soon"],
      [[stale, heldOld], null],
      [[later, asked, soon, held, live, late], "live"],
      [[later, asked, soon, held, late], "held"],
      [[later, asked, soon, lateToo, late, undated], "late"],
      [[later, asked, soon, never, undated], "soon"],
      [[never, undated, asked], null],
    ];
    for (const [rows, next] of cases) {
      const s = sections(rows);
      expect(s.next?.fixture_id ?? null).toBe(next);
      const accepted = s.accepted.flatMap((g) => g.matches.map((m) => m.fixture_id));
      expect([...accepted].sort()).toEqual(
        rows.filter((r) => r.response === "accepted" && r.fixture_id !== next).map((r) => r.fixture_id).sort(),
      );
    }
  });

  it("a match held before midnight does not lead after it, though it started less than two hours ago", () => {
    const [before, after] = ["2026-12-26T23:50:00Z", "2026-12-27T00:30:00Z"].map(
      (now) => officiatingSections(matchesOf([heldOld]), Date.parse(now)).next?.fixture_id ?? null,
    );
    expect([before, after]).toEqual(["held-old", null]);
  });
});

describe("officiating tab: what can be done with a match", () => {
  const match = (row: MyOfficiatingAssignment) => matchesOf([row])[0]!;

  it("scoring is offered on the match's own day at its venue, or while it is in play; never on a held or undated one", () => {
    const cases: [MyOfficiatingAssignment, boolean][] = [
      [duty("today", "2026-12-27T18:00:00Z", "accepted"), true],
      [duty("tomorrow", "2026-12-28T00:30:00Z", "accepted"), false],
      // The same instant is still the 27th in New York.
      [duty("new-york", "2026-12-28T00:30:00Z", "accepted", { venue_tz: "America/New_York" }), true],
      [duty("live", "2026-12-25T18:00:00Z", "accepted", { fixture_status: "in_play" }), true],
      [duty("held", "2026-12-27T10:00:00Z", "accepted", { fixture_status: "needs_decision" }), false],
      [duty("undated", null, "accepted"), false],
    ];
    expect(cases.map(([row]) => [row.fixture_id, isScoringTime(match(row), NOW)])).toEqual(
      cases.map(([row, can]) => [row.fixture_id, can]),
    );
  });

  it("a match that runs late past midnight can still be scored, for two hours after its start", () => {
    const start = Date.parse("2026-12-26T23:30:00Z");
    const m = match(duty("late", "2026-12-26T23:30:00Z", "accepted"));
    const minutesAfter = [45, 119, 120].map((min) => isScoringTime(m, start + min * 60_000));
    expect(minutesAfter).toEqual([true, true, false]);
  });

  it("a declined match can be accepted until it starts", () => {
    expect(canTakeBack(match(duty("a", "2026-12-27T12:01:00Z", "declined")), NOW)).toBe(true);
    expect(canTakeBack(match(duty("a", null, "declined")), NOW)).toBe(true);
    expect(canTakeBack(match(duty("a", "2026-12-27T12:00:00Z", "declined")), NOW)).toBe(false);
    expect(canTakeBack(match(duty("a", "2026-12-28T12:00:00Z", "accepted")), NOW)).toBe(false);
  });

  it("an answer changes this match's waiting roles; with none waiting, an accept takes the declined ones back", () => {
    const rows = [
      duty("a", null, "accepted", { role_key: "umpire" }),
      duty("a", null, "pending", { role_key: "scorer" }),
      duty("b", null, "pending"),
    ];
    const answers = (after: MyOfficiatingAssignment[]) => after.map((r) => r.response);
    const declined = withAnswer(rows, "a", "declined");
    expect(answers(declined)).toEqual(["accepted", "declined", "pending"]);
    expect(answers(withAnswer(declined, "a", "accepted"))).toEqual(["accepted", "accepted", "pending"]);
  });
});
