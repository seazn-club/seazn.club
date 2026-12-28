// What Undo takes back on the phone pad: this scorer's own entries, newest first, one per tap. It stops at an entry somebody
// else recorded, on the organiser's page and on a device link alike.
//
// Sport-agnostic: the rule reads who recorded an entry and whether it was voided, never what it was, so no sport sweep.
import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "../../activity";
import { phoneUndoTarget } from "../undo-target";

type Entry = { id: string; mine: boolean; type: string; voids: string | null };

const mine = (id: string, type = "test.point"): Entry => ({ id, mine: true, type, voids: null });
const theirs = (id: string, type = "test.point"): Entry => ({ id, mine: false, type, voids: null });
const voidOf = (id: string, by: (voidId: string, type: string) => Entry = mine): Entry => ({
  ...by(`void-${id}`, "core.void"),
  voids: id,
});

/** The organiser's page has no device link; a courtside phone has one. The answer must be the same on both. */
const DOORS = [
  { door: "the organiser's page", deviceLinkId: null },
  { door: "a device link", deviceLinkId: "link-1" },
];

describe.each(DOORS)("phoneUndoTarget on $door", ({ deviceLinkId }) => {
  const undo = (ledger: readonly Entry[], heldId: string | null = null): string | null => {
    const events: ActivityEvent[] = ledger.map(({ id, type, voids }, i) => ({ id, seq: i + 1, type, payload: {}, voids }));
    const own = new Set(ledger.filter((entry) => entry.mine).map((entry) => entry.id));
    return phoneUndoTarget(events, heldId, own, deviceLinkId);
  };

  it("takes the held tap before anything else", () => {
    expect(undo([mine("a"), mine("b"), mine("held")], "held")).toBe("held");
    expect(undo([mine("a"), theirs("x"), mine("held")], "held")).toBe("held");
  });

  it("takes this scorer's own later entry before the one on hold, which is next", () => {
    expect(undo([mine("held"), mine("b")], "held")).toBe("b");
    expect(undo([mine("held"), mine("b"), voidOf("b")], "held")).toBe("held");
    expect(undo([mine("held"), theirs("x")], "held"), "somebody else's later entry").toBe("held");
  });

  it("the forfeit that a sanction on hold brings with it goes with it", () => {
    expect(undo([mine("held"), mine("out", "core.forfeit")], "held")).toBe("held");
  });

  it("goes back through this scorer's own entries, one per tap, and then stops", () => {
    expect(undo([mine("a"), mine("b")])).toBe("b");
    expect(undo([mine("a"), mine("b"), voidOf("b")])).toBe("a");
    expect(undo([mine("a"), mine("b"), voidOf("b"), voidOf("a")])).toBeNull();
  });

  it("takes the new entry after an undo, then goes on past the one already taken back", () => {
    expect(undo([mine("a"), mine("b"), voidOf("b"), mine("c")])).toBe("c");
    expect(undo([mine("a"), mine("b"), voidOf("b"), mine("c"), voidOf("c")])).toBe("a");
  });

  it("stops at somebody else's entry, and goes on once that entry has been voided", () => {
    expect(undo([mine("a"), theirs("x")])).toBeNull();
    expect(undo([mine("a"), theirs("x"), voidOf("x", theirs)])).toBe("a");
  });

  it("never takes back the start of the match, even when this scorer started it", () => {
    expect(undo([mine("start", "core.start")])).toBeNull();
    expect(undo([mine("start", "core.start"), mine("a"), voidOf("a")])).toBeNull();
  });

  it("has nothing to take back in an empty match", () => {
    expect(undo([])).toBeNull();
  });
});
