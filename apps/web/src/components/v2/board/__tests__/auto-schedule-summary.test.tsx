// Auto-schedule's confirmation says what it will use, and asks for courts first only when there is a real choice to make.
import { describe, expect, it } from "vitest";
import { needsCourtChoice } from "../auto-schedule-summary";

describe("needsCourtChoice", () => {
  it("asks when no court is picked and the organisation has more than one venue", () => {
    expect(needsCourtChoice({ pickedCourtIds: [], venueCount: 2 })).toBe(true);
  });

  it("does not ask with one venue: no court picked still means every court, as it always did", () => {
    expect(needsCourtChoice({ pickedCourtIds: [], venueCount: 1 })).toBe(false);
  });

  it("does not ask once a court is picked, however many venues there are", () => {
    expect(needsCourtChoice({ pickedCourtIds: ["court-a"], venueCount: 3 })).toBe(false);
  });
});
