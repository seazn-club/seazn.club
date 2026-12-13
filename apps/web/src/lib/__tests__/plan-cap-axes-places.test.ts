// Plan limits PR 4, D8 fix 1 (review M4): the teams.max prose rule exempts "teams or players" - the visible name of the places-per-division
// limit since the owner's decision of 2026-12-13 - but only where the phrase is SCOPED to a division. The first version exempted every
// occurrence, which would have let "Pro holds 40 teams or players across the organisation" (a claim about `teams.max`) through unread.
// Pure: no database. The claims are read by the same `planCapProseClaims` the help sweep runs. That the narrowing reds no TRUE copy is
// proven by that sweep itself over the real help tree ("the tree, as it stands today, quotes the matrix everywhere", help-copy-truth) and
// by the dictionary sweep, both run with this change.
import { describe, expect, it } from "vitest";
import { PLAN_CAP_AXES, planCapProseClaims } from "@/lib/copy-truth";

const LABELS = { Community: "community", Pro: "pro", Enterprise: "enterprise" };
const teamsClaims = (text: string) => planCapProseClaims(text, LABELS).filter((c) => c.feature === "teams.max");

describe("teams.max: 'teams or players' is exempt only where it names the places in a division", () => {
  it("the places-per-division shapes make no claim about the number of teams", () => {
    const shapes = [
      "Pro holds 64 teams or players per division.",
      "Pro holds 64 teams or players each.",
      "Pro holds 64 teams or players in one division.",
      "Pro holds up to 64 teams or players in a division.",
      "Community: up to 16 teams or players · Pro: up to 64",
      "Pro holds 1 team or player per division.",
    ];
    for (const text of shapes) expect(teamsClaims(text), text).toEqual([]);
    expect(shapes.length, "anti-vacuity: every shape was read").toBe(6);
  });

  it("the bare phrase, and one scoped to the organisation, is still a count of teams (a claim the guard reads)", () => {
    const bare = [
      ["Pro holds 40 teams or players across the organisation.", 40],
      ["Pro holds 40 teams or players.", 40],
      ["Pro holds 40 teams or players in total.", 40],
    ] as const;
    for (const [text, figure] of bare) {
      const claims = teamsClaims(text);
      expect(claims.map((c) => c.quoted), text).toEqual([figure]);
    }
    expect(bare.length, "anti-vacuity").toBe(3);
  });

  it("team members stay exempt, and a plain teams figure is still a claim (the rule was not loosened)", () => {
    expect(teamsClaims("Pro holds 10 team members.")).toEqual([]);
    expect(teamsClaims("Pro holds 10 teams.").map((c) => c.quoted)).toEqual([10]);
    expect(PLAN_CAP_AXES.some((a) => a.feature === "teams.max"), "the axis exists").toBe(true);
  });
});
