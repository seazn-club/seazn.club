// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4): /present's bracket slide is drawn from the slide's wire, so the wire has to say which fixture is the reset and in which
// of its forms. `BracketSlideFixture.reset` ("if_needed" | "not_owed") is written by the slide builder from `resetFormOf` (the key, never `conditional`); an owed or a played
// reset carries no marker (it is an ordinary node), and neither does any line that is not the reset. Driven through the real public builder (`buildPublicDivisionSlides`), which
// the consumer test (`components/v2/__tests__/slideshow-reset.test.tsx`) reads the other end of. Pure, no DB.
// Sport-free by construction (M6): the reset's forms are told by stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and nothing in this renderer / builder reads a sport field to decide them, so ONE sport (or none) is the whole input space - the hub and match-page builders, which do take a sport, sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { describe, expect, it } from "vitest";
import { buildPublicDivisionSlides, type PublicSlideInput } from "../slideshow-data";

const entrants = [["e1", "Mexico"], ["e2", "Canada"], ["e3", "Japan"], ["e4", "Ghana"]].map(([id, display_name]) => ({ id: id!, display_name: display_name! }));
type Fx = PublicSlideInput["fixtures"][number];
const F = (id: string, round_no: number, seq_in_round: number, home: string | null, away: string | null, o: Partial<Fx> = {}): Fx => ({
  id, stage_id: "s1", round_no, seq_in_round, home_entrant_id: home, away_entrant_id: away, status: "scheduled", summary: null, ...o,
});
/** A four-entrant double elimination (k=2, GF 9, reset 10), the reset line in the stored form under test; `conditional` is false on it (a legacy row): the key tells it. */
const input = (reset: Partial<Fx> | null, resetKey: string | null = "gf-reset"): PublicSlideInput => ({
  division: { id: "d1", name: "Open" },
  stages: [{ id: "s1", kind: "double_elim", name: "Double" }],
  pools: [],
  fixtures: [
    F("w1", 1, 1, "e1", "e2"), F("w2", 1, 2, "e3", "e4"), F("wf", 2, 1, null, null), F("l1", 5, 1, null, null), F("lf", 6, 1, null, null),
    F("gf", 9, 1, "e1", "e2", { ext_key: "gf" }),
    ...(reset === null ? [] : [F("gfr", 10, 1, null, null, { ext_key: resetKey, conditional: false, ...reset })]),
  ],
  standings: [],
  entrants,
});
const FORMS: Record<"if_needed" | "owed" | "not_owed" | "played", Partial<Fx>> = {
  if_needed: { status: "scheduled", home_entrant_id: null, away_entrant_id: null },
  owed: { status: "scheduled", home_entrant_id: "e2", away_entrant_id: "e1" },
  not_owed: { status: "abandoned", home_entrant_id: null, away_entrant_id: null },
  played: { status: "decided", home_entrant_id: "e1", away_entrant_id: "e2", outcome: { kind: "win", winner: "e1", loser: "e2" } },
};
const wire = async (i: PublicSlideInput) => {
  const slides = await buildPublicDivisionSlides(i);
  const b = slides.find((s) => s.kind === "bracket");
  if (b?.kind !== "bracket") throw new Error("test rig: the division has a bracket slide");
  return Object.fromEntries(b.fixtures.map((f) => [f.id, f]));
};

describe("X-DE-11 the slide wire marks the reset by its form", () => {
  it("if_needed and not_owed are marked on the reset line alone; owed and played carry no marker; no other line is marked", async () => {
    const want: Record<keyof typeof FORMS, "if_needed" | "not_owed" | undefined> = { if_needed: "if_needed", not_owed: "not_owed", owed: undefined, played: undefined };
    let checked = 0;
    for (const form of Object.keys(FORMS) as (keyof typeof FORMS)[]) {
      const f = await wire(input(FORMS[form]));
      expect(f.gfr?.reset, form).toBe(want[form]);
      for (const id of ["w1", "w2", "wf", "l1", "lf", "gf"]) expect(f[id]?.reset, `${form}: ${id} is not the reset`).toBeUndefined();
      checked++;
    }
    expect(checked, "anti-vacuity: four forms").toBe(4);
    // the unneeded reset still rides as a void line (`noMatch`): the marker is in addition, the layout keeps counting it
    expect((await wire(input(FORMS.not_owed))).gfr?.noMatch).toBe(true);
  });

  it("told by the key: a void-shaped line with another key or `conditional` is not marked, and a reset-less division has no marker anywhere", async () => {
    const dead = await wire(input(FORMS.not_owed, "lb-r0-i0"));
    expect(dead.gfr?.reset, "a draw-dead line is no reset").toBeUndefined();
    expect(dead.gfr?.noMatch, "but it is still the void line it was").toBe(true);
    const none = await wire(input(null));
    expect(Object.values(none).length, "anti-vacuity: the six lines").toBe(6);
    expect(Object.values(none).filter((f) => f.reset !== undefined)).toEqual([]);
  });

  it("a reset row no form can read carries no marker and does not throw (a public reader never 500s over one bad row)", async () => {
    const odd = { status: "scheduled", home_entrant_id: "e1", away_entrant_id: null } satisfies Partial<Fx>;
    let f: Awaited<ReturnType<typeof wire>> = {};
    await expect((async () => { f = await wire(input(odd)); })()).resolves.toBeUndefined();
    expect(f.gfr?.reset).toBeUndefined();
  });
});

describe("X-DE-11 fix round 1 (I1) the \"Coming up\" row carries the reset's marker", () => {
  // "Coming up" holds six rows and an untimed reset is the last of the draw, so this rig leaves one earlier line out.
  const comingUp = async (i: PublicSlideInput) => {
    const slides = await buildPublicDivisionSlides({ ...i, fixtures: i.fixtures.filter((f) => f.id !== "w2") });
    const s = slides.find((x) => x.kind === "fixtures" && x.title === "Coming up");
    return s?.kind === "fixtures" ? s.items : [];
  };

  it("only an 'if needed' reset's row is marked; owed (an ordinary upcoming match), GF1 and every other upcoming line are not", async () => {
    const forms: Record<"if_needed" | "owed" | "not_owed" | "played", { marked: boolean; listed: boolean }> = {
      if_needed: { marked: true, listed: true },
      owed: { marked: false, listed: true },
      not_owed: { marked: false, listed: false }, // abandoned: not "scheduled", so not in Coming up at all
      played: { marked: false, listed: false },
    };
    let checked = 0;
    for (const form of Object.keys(forms) as (keyof typeof forms)[]) {
      const items = await comingUp(input(FORMS[form]));
      const rows = items.filter((x) => x.round === 10);
      expect(rows.length, `${form}: listed`).toBe(forms[form].listed ? 1 : 0);
      for (const x of rows) expect(x.ifNeeded, form).toBe(forms[form].marked ? true : undefined);
      expect(items.filter((x) => x.round !== 10 && x.ifNeeded !== undefined), `${form}: no other row is marked`).toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity: four forms").toBe(4);
    const items = await comingUp(input(FORMS.if_needed));
    expect(items.length, "anti-vacuity: the list holds the other upcoming lines too").toBeGreaterThan(1);
  });

  it("told by the key: a seatless scheduled line under another key (GF1 before the semi-finals) is not marked", async () => {
    const items = await comingUp({ ...input(null), fixtures: [F("gf", 9, 1, null, null, { ext_key: "gf" }), F("w1", 1, 1, "e1", "e2")] });
    expect(items.length, "anti-vacuity: both upcoming lines listed").toBe(2);
    expect(items.filter((x) => x.ifNeeded !== undefined)).toEqual([]);
  });
});
