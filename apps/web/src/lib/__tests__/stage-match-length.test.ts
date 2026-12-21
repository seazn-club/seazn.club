import { describe, expect, it } from "vitest";
import { ScheduleConfig } from "@/server/api-v1/schemas";
import { matchLengths } from "../stage-match-length";

// The division's length is 10 and stage "a" has its own 20: the resolver's whole contract, from the numbers a user types.
describe("matchLengths", () => {
  it("gives a stage its own length, every other stage the division's, and the longest of a run", () => {
    const l = matchLengths({ matchMinutes: 10, stageMatchMinutes: { a: 20 } });
    expect(l.of("a")).toBe(20);
    expect(l.of("b")).toBe(10);
    expect(l.longest(["a", "b"])).toBe(20);
    expect(l.longest(["b"])).toBe(10);
    // No stage named: the division's own length, not zero.
    expect(l.longest([])).toBe(10);
    // A config saved before stages had a length of their own has no such key at all.
    expect(matchLengths({ matchMinutes: 45 }).of("a")).toBe(45);
    // A stored value the schema would refuse is not a length: the stage plays at the division's.
    expect(matchLengths({ matchMinutes: 10, stageMatchMinutes: { a: 2.5, b: 1e9 } }).longest(["a", "b"])).toBe(10);
  });

  it("is what the saved config says: 0, 1441 and 2.5 minutes are refused, 20 is kept", () => {
    const parse = (m: number) => ScheduleConfig.safeParse({ matchMinutes: 30, stageMatchMinutes: { a: m } });
    expect(parse(20).success).toBe(true);
    for (const bad of [0, 1441, 2.5]) expect(parse(bad).success, `${bad}`).toBe(false);
    // An old stored config has no key; it still parses.
    expect(ScheduleConfig.parse({}).stageMatchMinutes).toBeUndefined();
  });
});
