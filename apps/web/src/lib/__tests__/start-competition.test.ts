// Start competition's banner count (lib/start-competition.ts). Review minor 4: a billing-frozen competition offers no banner -
// the server refuses every start on it (402), so its dialog could only list blocked rows - the same rule Match Day's court-card
// Start offers follow (`competition.frozen !== true`, match-day/page.tsx). Sport-agnostic: the count reads division statuses only.
import { describe, expect, it } from "vitest";
import { unstartedDivisionsOffered } from "@/lib/start-competition";

describe("unstartedDivisionsOffered", () => {
  it("counts the setup and scheduled divisions, and offers none on a frozen competition", () => {
    const input = { canEdit: true, competitionStatus: "published", divisionStatuses: ["setup", "scheduled", "active", "completed"] };
    // Two of the four have not started (`setup`, `scheduled`).
    expect(unstartedDivisionsOffered({ ...input, frozen: false })).toBe(2);
    expect(unstartedDivisionsOffered({ ...input, frozen: true })).toBe(0);
  });
});
