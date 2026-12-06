// Groups 1-2, G1 — the design's break cards are held to the ENGINE's declared breaks (spec §11.4, assumption as guard).
//
// Every name and size here is read from the engine module's own `naturalBreaks` (`kinds`, `breakSizeOf`) — never a table
// typed into this test. The three DATA files (`clock-goal/break-cards.ts`, `set/break-cards.ts`, `other/break-cards.ts`) are what G4b, G5b
// and group 3's H9 switch their designs to, and this holds the data to the engine so a break kind the engine adds or renames fails HERE,
// by name, until a design decides.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { breakSizeOf } from "@seazn/engine/sport";
import { forEachSport } from "@seazn/engine/testkit";
import { designFor } from "../designs";
import { CLOCK_GOAL_BREAK_CARDS, NO_CARD_BREAKS } from "../designs/clock-goal/break-cards";
import { OTHER_BREAK_CARDS } from "../designs/other/break-cards";
import { SET_BREAK_CARDS } from "../designs/set/break-cards";
import { GALLERY_SPONSOR_CARDS } from "../gallery-matrix";
import { planSponsors } from "@/lib/sponsor-plan";

type Natural = { kinds: readonly { kind: string; size: "minor" | "major" }[] };
const declaredOf = (m: { naturalBreaks?: unknown }): Natural["kinds"] => (m.naturalBreaks as Natural | undefined)?.kinds ?? [];
const moduleOf = (key: string) => {
  const m = builtinModules.find((x) => x.key === key);
  if (!m) throw new Error(`premise: the registry has no module ${key}`);
  return m;
};
const sorted = (xs: readonly string[]) => [...xs].sort();

/** Groups 1-3's tables, one map: sport key → the break kinds its design airs a card for. */
const TABLES: Readonly<Record<string, readonly string[]>> = { ...CLOCK_GOAL_BREAK_CARDS, ...SET_BREAK_CARDS, ...OTHER_BREAK_CARDS };

describe("every sport: a design airs cards only for breaks its engine declares", () => {
  it("designFor(k).breakCards ⊆ the module's declared kinds, for the whole registry (counted)", () => {
    let withBreaks = 0;
    const visited = forEachSport(({ key, module }) => {
      const declared = declaredOf(module).map((k) => k.kind);
      const cards = designFor(key).breakCards;
      expect(cards.filter((k) => !declared.includes(k)), `${key}: breakCards the engine never declares`).toEqual([]);
      if (declared.length > 0) withBreaks++;
    });
    expect(visited, "every registry sport visited").toBe(builtinModules.length);
    expect(visited).toBeGreaterThan(0);
    expect(withBreaks, "sports that declare breaks at all (cricket, football, …)").toBeGreaterThan(0);
  });

  it("a sport that declares no break has no card to air — the empty case answers none", () => {
    const none = builtinModules.filter((m) => declaredOf(m).length === 0);
    expect(none.length, "the registry has sports with no natural break (generic, boardgame)").toBeGreaterThan(0);
    for (const m of none) expect(designFor(m.key).breakCards, m.key).toEqual([]);
  });
});

describe("the group 1, 2 and 3 tables against the engine (counted)", () => {
  it("the three tables cover eight sports and share none", () => {
    const all = [CLOCK_GOAL_BREAK_CARDS, SET_BREAK_CARDS, OTHER_BREAK_CARDS].flatMap((t) => Object.keys(t));
    expect(all.length, "no sport is in two tables").toBe(new Set(all).size);
    expect(Object.keys(TABLES).sort()).toEqual(["badminton", "carrom", "football", "hockey", "icehockey", "tabletennis", "tennis", "volleyball"]);
  });

  it("the other design's sports that declare no break (chess, generic) are carded for nothing, and carrom is carded for every kind it declares", () => {
    let checked = 0;
    for (const key of ["boardgame", "generic"]) {
      expect(declaredOf(moduleOf(key)), `${key}: the engine declares no natural break, so the design has no card to decide`).toEqual([]);
      expect(key in OTHER_BREAK_CARDS, `${key}: no table row`).toBe(false);
      checked++;
    }
    expect(sorted(OTHER_BREAK_CARDS.carrom!), "carrom: a card for EVERY declared kind").toEqual(sorted(declaredOf(moduleOf("carrom")).map((k) => k.kind)));
    expect(checked).toBe(2);
  });

  it("breakCards ∪ (NO_CARD_BREAKS ∩ declared) === declared, breakCards ∩ NO_CARD_BREAKS === ∅, breakCards ⊆ declared", () => {
    let checked = 0;
    for (const [key, cards] of Object.entries(TABLES)) {
      const declared = declaredOf(moduleOf(key)).map((k) => k.kind);
      expect(declared.length, `premise: ${key} declares breaks`).toBeGreaterThan(0);
      expect(cards.length, `${key}: a design with no card at all is not a group design`).toBeGreaterThan(0);
      expect(cards.filter((k) => !declared.includes(k)), `${key}: card kinds the engine never declares`).toEqual([]);
      expect(cards.filter((k) => NO_CARD_BREAKS.includes(k)), `${key}: disjointness — a kind is carded or excepted, never both`).toEqual([]);
      const excepted = declared.filter((k) => NO_CARD_BREAKS.includes(k));
      // A new engine kind lands in neither list, so the union falls short of `declared` and this names it.
      expect(sorted([...cards, ...excepted]), `${key}: every declared kind is carded or a named exception`).toEqual(sorted(declared));
      checked++;
    }
    expect(checked).toBe(Object.keys(TABLES).length);
    expect(checked).toBe(8);
  });

  it("the exception is real where it is used: `after_goal` is declared by group 1's goal sports and by no set sport", () => {
    const carrying = Object.keys(TABLES).filter((k) => declaredOf(moduleOf(k)).some((d) => NO_CARD_BREAKS.includes(d.kind)));
    expect(carrying.sort()).toEqual(["football", "hockey", "icehockey"]);
    for (const k of Object.keys(SET_BREAK_CARDS)) expect(declaredOf(moduleOf(k)).map((d) => d.kind), k).not.toContain("after_goal");
  });

  it("a design that has switched to the table airs EXACTLY the table's kinds (G4b: the three clock-goal sports; G5b: the four set sports; H9: carrom)", () => {
    let switched = 0;
    for (const [key, cards] of Object.entries(TABLES)) {
      const got = designFor(key).breakCards;
      if (got.length === 0) continue;
      expect(sorted(got), `${key}: the design's breakCards equal the data file`).toEqual(sorted(cards));
      switched++;
    }
    // G4b switched the clock-goal design (3 sports) onto its table, G5b the set design (4 sports) and H9 the other design's carrom: all eight. Counted,
    // so the loop above never passes vacuously and a sport left off its switch (or a stray extra) fails here by name.
    const clockGoal = Object.keys(CLOCK_GOAL_BREAK_CARDS);
    expect(switched, "all eight sports have switched onto their tables").toBe(Object.keys(TABLES).length);
    expect(switched).toBe(8);
    expect(clockGoal.length).toBe(3);
  });
});

describe("per declared break: the size is the engine's, and the planner treats that size as spec §6.5 says", () => {
  // §6.5: a MAJOR break goes to a ticked title card's first claim; a MINOR break to the rotation.
  const AT = "2026-11-30T19:00:00.000Z";
  const plan = (size: "minor" | "major", kind: string, cards = GALLERY_SPONSOR_CARDS) =>
    planSponsors({
      breaks: [{ seq: 41, at: AT, kind, size }],
      windowSeqs: [41],
      settings: { enabled: true, frequency: "busy" },
      cards,
      assignedCards: [],
      assigned: [],
      operatorLog: [],
      nextPosition: 0,
      titleCursor: 0,
      now: Date.parse(AT) + 1_000,
      complete: true,
    }).newAssignments;

  it("21 declared breaks across the eight sports: breakSizeOf equals the declaration; major → title first claim, minor → rotation", () => {
    expect(GALLERY_SPONSOR_CARDS.some((c) => c.tier === "title"), "premise: a ticked title card").toBe(true);
    expect(GALLERY_SPONSOR_CARDS.some((c) => c.tier !== "title"), "premise: a non-title card to rotate").toBe(true);
    let majors = 0;
    let minors = 0;
    for (const key of Object.keys(TABLES)) {
      const natural = moduleOf(key).naturalBreaks as unknown as Natural;
      for (const decl of natural.kinds) {
        const size = breakSizeOf(natural as never, decl.kind);
        expect(size, `${key}/${decl.kind}: breakSizeOf equals the declaration`).toBe(decl.size);
        const [a, ...rest] = plan(size, decl.kind);
        expect(rest, `${key}/${decl.kind}: one break, one assignment`).toEqual([]);
        expect(a, `${key}/${decl.kind}: the planner assigned it`).toBeDefined();
        expect(a!.source, `${key}/${decl.kind} (${size})`).toBe(size === "major" ? "title" : "rotation");
        if (size === "major") majors++;
        else minors++;
      }
    }
    expect(majors + minors, "every declared break of the eight sports").toBe(21);
    expect(majors, "both tiers witnessed").toBeGreaterThan(0);
    expect(minors, "both tiers witnessed").toBeGreaterThan(0);
  });

  it("a major break with NO ticked title card falls to the rotation (the pair that proves the title row above is the title's)", () => {
    const noTitle = GALLERY_SPONSOR_CARDS.filter((c) => c.tier !== "title");
    expect(noTitle.length).toBeGreaterThan(0);
    const [a] = plan("major", "set_end", noTitle);
    expect(a!.source).toBe("rotation");
  });
});
