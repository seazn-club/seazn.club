// Which entry an answer corrects when it comes after the hold. By then the entry has the server's id, or is about to get it, and a correction is
// only safe on the newest entry that counts: it goes to the end of the match.
//
// Sport-agnostic: the rule reads ids, order and voids, never what was recorded, so no sport sweep.
import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "../../activity";
import { lateAnswerTarget } from "../follow-up";

type Entry = { id: string; type: string; voids: string | null };

const entry = (id: string, type = "test.goal"): Entry => ({ id, type, voids: null });
const voidOf = (id: string): Entry => ({ id: `void-${id}`, type: "core.void", voids: id });

/** The question is about `goal`, the id it had on hold. The server has answered other entries of this scorer's too. */
function target(match: readonly Entry[], answered: Record<string, string> = {}): string | null {
  const events: ActivityEvent[] = match.map(({ id, type, voids }, i) => ({ id, seq: i + 1, type, payload: {}, voids }));
  return lateAnswerTarget("goal", events, new Map(Object.entries({ first: "older", ...answered })));
}

describe.each<{ name: string; id: string; answered: Record<string, string> }>([
  { name: "under its first id", id: "goal", answered: {} },
  { name: "under the server's id", id: "server-goal", answered: { goal: "server-goal" } },
])("$name", ({ id, answered }) => {
  it("the newest entry is the one to correct", () => {
    expect(target([entry(id)], answered)).toBe(id);
    expect(target([entry("older"), entry("x"), entry(id)], answered)).toBe(id);
  });

  it("nothing, once another entry stands after it, of the same kind or not; that one voided, it is again", () => {
    for (const type of ["test.goal", "test.card"]) {
      expect(target([entry(id), entry("x", type)], answered)).toBeNull();
      expect(target([entry(id), entry("x", type), voidOf("x")], answered)).toBe(id);
    }
  });

  // The goal before it is this scorer's newest that stands. It is not the one that was asked about.
  it("nothing, once it is voided, and never the goal before it", () => {
    expect(target([entry(id), voidOf(id)], answered)).toBeNull();
    expect(target([entry("older"), entry(id), voidOf(id)], answered)).toBeNull();
  });
});

it("nothing, once the server has refused it, and never the goal before it", () => {
  expect(target([entry("older")])).toBeNull();
});

it("the server's row is there and the first one not gone yet: still the same entry, and the newest", () => {
  expect(target([entry("server-goal"), entry("goal")], { goal: "server-goal" })).toBe("goal");
});

it("nothing in an empty match", () => {
  expect(target([])).toBeNull();
});
