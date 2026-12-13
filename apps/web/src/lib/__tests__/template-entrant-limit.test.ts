// `templateOverLimit` (plan limits PR 4, D8): the largest fixed field of a template against the plan's places per division. Pure. The
// cases are the boundary (a draw EQUAL to the limit fits, one above does not), the empty cases (no limit, no division) and a template of
// several divisions (the largest decides, since the limit is per division). Expected values are written from the rule, never read back from
// the function.
import { describe, expect, it } from "vitest";
import { templateOverLimit } from "@/lib/template-entrant-limit";

const div = (entrantCount: number) => ({ entrantCount });

describe("templateOverLimit", () => {
  it("a draw above the limit is over, and says both figures; the figure at the limit fits", () => {
    expect(templateOverLimit([div(128)], 64)).toEqual({ draw: 128, cap: 64 });
    expect(templateOverLimit([div(65)], 64)).toEqual({ draw: 65, cap: 64 });
    expect(templateOverLimit([div(64)], 64), "equal to the limit fits").toBeNull();
    expect(templateOverLimit([div(1)], 64)).toBeNull();
  });

  it("no limit is never over, whatever the draw (null: none, or not read)", () => {
    expect(templateOverLimit([div(1_000_000)], null)).toBeNull();
  });

  it("the empty case: a template with no division is over nothing, at any limit", () => {
    expect(templateOverLimit([], 16)).toBeNull();
    expect(templateOverLimit([], 0)).toBeNull();
  });

  it("several divisions: the largest decides, because the limit is per division, not the sum", () => {
    expect(templateOverLimit([div(8), div(16), div(12)], 16), "the sum is 36 but each fits").toBeNull();
    expect(templateOverLimit([div(8), div(24), div(12)], 16)).toEqual({ draw: 24, cap: 16 });
  });
});
