// G5 T3 (#60, #216 residual): the line above the entrants list ("5 entrants · room for 27 more") and the number that tells two
// entrants of one name apart ("Gold Stars (1 of 2)"). Pure: the panel renders what these return.
//
// The expected figures are typed from the rule, never read back from the code under test: the field is who is still competing
// (registered / confirmed), the room is what the door still has (its cap less the places held, sign-ups that hold one included -
// the figure the registration hub's meter shows), and two names are "the same" by BUG 6's own rule (case, outer spaces and runs of
// spaces do not tell them apart).
import { describe, expect, it } from "vitest";
import { duplicateOrdinals, entrantCountLine } from "@/lib/entrant-count-line";

const row = (id: string, display_name: string, status = "registered") => ({ id, display_name, status });

describe("entrantCountLine", () => {
  const field = [row("e1", "A"), row("e2", "B"), row("e3", "C", "confirmed"), row("e4", "D"), row("e5", "E"), row("e6", "F", "withdrawn"), row("e7", "G", "disqualified")];

  it("counts who is competing, not the withdrawn or disqualified rows the table keeps", () => {
    expect(field.length, "premise: the list holds 7 rows").toBe(7);
    expect(entrantCountLine(field, null).live).toBe(5);
  });

  it("says the room the door has left: its cap less the places held", () => {
    expect(entrantCountLine(field, { doorCap: 32, held: 5 })).toEqual({ live: 5, room: 27 });
  });

  it("a sign-up let in holds a place without being an entrant, so the room is smaller than the entrants alone say", () => {
    expect(entrantCountLine(field, { doorCap: 32, held: 8 })).toEqual({ live: 5, room: 24 });
  });

  it("says no room when the door has no cap (Pro, a started division) or none is left or nothing was read", () => {
    expect(entrantCountLine(field, { doorCap: null, held: 5 }).room).toBeNull();
    expect(entrantCountLine(field, { doorCap: 5, held: 5 }).room).toBeNull();
    expect(entrantCountLine(field, { doorCap: 5, held: 9 }).room).toBeNull();
    expect(entrantCountLine(field, null).room).toBeNull();
    expect(entrantCountLine(field, undefined).room).toBeNull();
  });

  it("an empty division is zero entrants with the whole cap free", () => {
    expect(entrantCountLine([], { doorCap: 32, held: 0 })).toEqual({ live: 0, room: 32 });
  });
});

describe("duplicateOrdinals", () => {
  it("numbers entrants of one name in list order, and says how many share it", () => {
    const out = duplicateOrdinals([row("e1", "Gold Stars"), row("e2", "Blue Jays"), row("e3", "Gold Stars")]);
    expect(out.size, "two rows share a name, one does not").toBe(2);
    expect(out.get("e1")).toEqual({ n: 1, total: 2 });
    expect(out.get("e3")).toEqual({ n: 2, total: 2 });
    expect(out.has("e2")).toBe(false);
  });

  it("a withdrawn namesake is not counted and gets no number: the one still playing is not 'one of two'", () => {
    const out = duplicateOrdinals([row("e1", "Gold Stars"), row("e2", "Gold Stars", "withdrawn"), row("e3", "Gold Stars", "disqualified")]);
    expect(out.size).toBe(0);
  });

  it("case, outer spaces and runs of spaces do not make two names different (the rule the add form asks about)", () => {
    const out = duplicateOrdinals([row("e1", "Gold Stars"), row("e2", "  gold   STARS "), row("e3", "Gold Stars B")]);
    expect([...out.keys()]).toEqual(["e1", "e2"]);
    expect(out.get("e2")).toEqual({ n: 2, total: 2 });
  });

  it("three of a name are 1, 2 and 3 of 3; an empty list and all-different names have none", () => {
    const three = duplicateOrdinals([row("a", "X"), row("b", "x"), row("c", "X ")]);
    expect([...three.values()]).toEqual([{ n: 1, total: 3 }, { n: 2, total: 3 }, { n: 3, total: 3 }]);
    expect(duplicateOrdinals([]).size).toBe(0);
    expect(duplicateOrdinals([row("a", "X"), row("b", "Y")]).size).toBe(0);
  });

  it("a blank name matches nothing, so two blank rows are not 'the same'", () => {
    expect(duplicateOrdinals([row("a", ""), row("b", "   ")]).size).toBe(0);
  });
});
