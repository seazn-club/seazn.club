// Which entry an answer corrects when it comes after the hold. By then the entry has the server's id, or is about to get it, and a correction is
// only safe on the newest entry that counts: it goes to the end of the match.
//
// Sport-agnostic: the rule reads who recorded an entry, its type and whether it was voided, never what it was, so no sport sweep.
import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "../../activity";
import { lateAnswerTarget } from "../follow-up";

type Entry = { id: string; type: string; mine: boolean; voids: string | null };

const mine = (id: string, type = "test.goal"): Entry => ({ id, type, mine: true, voids: null });
const theirs = (id: string, type = "test.goal"): Entry => ({ id, type, mine: false, voids: null });
const voidOf = (id: string): Entry => ({ id: `void-${id}`, type: "core.void", mine: false, voids: id });

/** The entry the question is about, by the id it had on hold: `goal` before the server's answer, gone from the match after it. */
const ASKED = { id: "goal", type: "test.goal" };

function target(ledger: readonly Entry[], alsoOwn: readonly string[] = []): string | null {
  const events: ActivityEvent[] = ledger.map(({ id, type, voids }, i) => ({ id, seq: i + 1, type, payload: {}, voids }));
  return lateAnswerTarget(ASKED, events, new Set([...ledger.filter((e) => e.mine).map((e) => e.id), ...alsoOwn]));
}

// The scorer's own set keeps the first id beside the server's.
describe.each([
  { name: "under its first id", id: "goal", alsoOwn: [] },
  { name: "under the server's id", id: "server-goal", alsoOwn: ["goal"] },
])("$name", ({ id, alsoOwn }) => {
  it("the newest entry is the one to correct", () => {
    expect(target([mine(id)], alsoOwn)).toBe(id);
    expect(target([mine("older"), theirs("x"), mine(id)], alsoOwn)).toBe(id);
  });

  it("nothing, once somebody else's entry stands after it; that one voided, it is again", () => {
    expect(target([mine(id), theirs("x", "test.card")], alsoOwn)).toBeNull();
    expect(target([mine(id), theirs("x", "test.card"), voidOf("x")], alsoOwn)).toBe(id);
  });

  it("nothing, once this scorer has recorded something after it", () => {
    expect(target([mine(id), mine("later", "test.card")], alsoOwn)).toBeNull();
  });

  // The goal before it is this scorer's newest that stands. It is not the one that was asked about.
  it("nothing, once it is voided, and never the goal before it", () => {
    expect(target([mine(id), voidOf(id)], alsoOwn)).toBeNull();
    expect(target([mine("older"), mine(id), voidOf(id)], alsoOwn)).toBeNull();
  });
});

it("nothing, once this scorer has recorded another of the same type: that one was not asked about", () => {
  expect(target([mine("goal"), mine("later")])).toBeNull();
});

it("another scorer's entry of the same type is not it", () => {
  expect(target([theirs("x")], ["goal"])).toBeNull();
});

it("nothing in an empty match", () => {
  expect(target([])).toBeNull();
});
