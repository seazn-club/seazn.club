// Hub Champions panel (owner 2026-12-02, Option A): the pure builder behind `divisions[].title`. It turns the ONE title derivation
// (`divisionTitleRead`: champion / joint / vacant, plus the deciding final a bracket named) into the wire shape - names resolved, the
// "Beat X in the Grand final" facts read off the deciding final. It derives NOTHING of its own: who won is `read`'s, never recomputed.
//
// Expected values are typed from the PRODUCT'S wire vocabulary (the three shapes, `beat`'s three facts), never produced by calling the builder
// twice. Every sweep reports how many shapes it checked and a zero is a failure (TEST-STRATEGY 2).
import { describe, expect, it } from "vitest";
import { hubDivisionTitle, type DecidingFinal, type DecidingForfeit } from "../hub-division-title";
import type { DivisionTitleRead } from "../champion";

const NAMES: Record<string, string> = { a: "Asha Rao", b: "Hiro Tanaka", c: "Chloe Martin", d: "Elena Rossi" };
const nameOf = (id: string): string | undefined => NAMES[id];
const final = (over: Partial<DecidingFinal> = {}): DecidingFinal => ({ home: "a", away: "b", roundLabel: "Grand final", forfeit: null, ...over });
const build = (read: DivisionTitleRead | null, finals: Record<string, DecidingFinal> = {}, names: (id: string) => string | undefined = nameOf) =>
  hubDivisionTitle({ read, nameOf: names, finalOf: (id) => finals[id] });

describe("hubDivisionTitle - the empty case first", () => {
  it("no title decided -> null (ABSENT on the wire, never an empty champion)", () => {
    expect(build(null)).toBeNull();
    // a final that exists but crowned nobody is the caller's null, not a phantom row
    expect(build(null, { f1: final() })).toBeNull();
  });
});

describe("hubDivisionTitle - the three shapes", () => {
  it("a bracket's champion names the beaten finalist and the round - whichever seat the champion sat in (the loser differs)", () => {
    const homeWon = build({ kind: "champion", champion: "a", fixtureId: "f1" }, { f1: final({ home: "a", away: "b" }) });
    const awayWon = build({ kind: "champion", champion: "a", fixtureId: "f1" }, { f1: final({ home: "b", away: "a" }) });
    expect(homeWon).toEqual({ kind: "champion", name: "Asha Rao", beat: { name: "Hiro Tanaka", round: "Grand final", walkover: false } });
    expect(awayWon).toEqual(homeWon);
    // the differential: a different champion in the same final names the OTHER seat as beaten
    const other = build({ kind: "champion", champion: "b", fixtureId: "f1" }, { f1: final({ home: "a", away: "b" }) });
    expect(other).toEqual({ kind: "champion", name: "Hiro Tanaka", beat: { name: "Asha Rao", round: "Grand final", walkover: false } });
  });

  it("joint winners name both, in the order the title gives them; no beat", () => {
    expect(build({ kind: "joint", winners: ["c", "d"], fixtureId: "f1" }, { f1: final({ home: "c", away: "d" }) })).toEqual({ kind: "joint", names: ["Chloe Martin", "Elena Rossi"] });
    expect(build({ kind: "joint", winners: ["d", "c"], fixtureId: "f1" })).toEqual({ kind: "joint", names: ["Elena Rossi", "Chloe Martin"] });
  });

  it("a vacant title is just the kind: no names, no loser (nobody won)", () => {
    expect(build({ kind: "vacant", fixtureId: "f1" }, { f1: final() })).toEqual({ kind: "vacant" });
    expect(build({ kind: "vacant" })).toEqual({ kind: "vacant" });
  });

  it("a TABLE's champion (no deciding fixture) is the name alone, even where a final is on hand", () => {
    expect(build({ kind: "champion", champion: "a" }, { f1: final() })).toEqual({ kind: "champion", name: "Asha Rao" });
  });
});

describe("hubDivisionTitle - the walkover claim is finalUnplayed's: only an explicit played: false", () => {
  it("false -> walkover true; true, absent, an empty tag and no tag -> false", () => {
    const cases: [string, DecidingForfeit | undefined, boolean][] = [
      ["played: false", { played: false }, true],
      ["played: true", { played: true }, false],
      ["tag without played", {}, false],
      ["null", null, false],
      ["absent", undefined, false],
    ];
    for (const [label, forfeit, expected] of cases) {
      const t = build({ kind: "champion", champion: "a", fixtureId: "f1" }, { f1: final({ forfeit }) });
      expect(t && t.kind === "champion" ? t.beat?.walkover : "no champion", label).toBe(expected);
    }
    expect(cases.length).toBe(5);
  });
});

describe("hubDivisionTitle - what it will not claim", () => {
  const champ: DivisionTitleRead = { kind: "champion", champion: "a", fixtureId: "f1" };
  it("a champion with an unreadable final is still the champion - the line is dropped, never guessed", () => {
    const cases: [string, Record<string, DecidingFinal>][] = [
      ["no such final", {}],
      ["no round name", { f1: final({ roundLabel: null }) }],
      ["a blank round name", { f1: final({ roundLabel: "" }) }],
      ["the opposite seat is empty", { f1: final({ home: "a", away: null }) }],
      ["the champion is on neither seat", { f1: final({ home: "c", away: "d" }) }],
      ["the beaten finalist is unnamed", { f1: final({ home: "a", away: "zz" }) }],
    ];
    for (const [label, finals] of cases) expect(build(champ, finals), label).toEqual({ kind: "champion", name: "Asha Rao" });
    expect(cases.length).toBe(6);
  });

  it("a crowned entrant nobody can name is no title (a blank winner row is worse than no row): champion, either joint winner", () => {
    const unknown = (id: string) => (id === "a" ? undefined : NAMES[id]);
    expect(build(champ, { f1: final() }, unknown)).toBeNull();
    expect(build({ kind: "champion", champion: "a", fixtureId: "f1" }, {}, (id) => (id === "a" ? "" : NAMES[id]))).toBeNull();
    expect(build({ kind: "joint", winners: ["c", "zz"], fixtureId: "f1" })).toBeNull();
    expect(build({ kind: "joint", winners: ["zz", "d"], fixtureId: "f1" })).toBeNull();
    // the positive pair: with every name known the same reads build
    expect(build({ kind: "joint", winners: ["c", "d"], fixtureId: "f1" })).not.toBeNull();
  });
});
