// Namesakes — two entrants of one division with the same name — must not wear
// the same tile on a PUBLIC page (P1 g5; owner: colour only, NO "(1 of 2)" on
// public pages). The tile colour is derived from the NAME (`autoColour`), so
// "Ana Silva" and "Ana Silva" came out as two identical blue "AS" tiles.
//
// `apps/web` vitest is `environment: "node"`: this file proves the helper, the
// palette arithmetic and the markup the real `EntityLogo` emits for the colour
// the helper hands it. The page-level wiring is proven beside each producer
// (competition-hub, match-centre-load, results grid, standings table).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AUTO_PALETTE, autoColour, EntityLogo } from "../entity-logo";
import { colourSteps, namesakeSlots } from "../namesake-colours";

const E = (id: string, name: string, colour?: string | null) => ({ id, name, ...(colour === undefined ? {} : { colour }) });

/** The palette slot a colour sits in, read off the palette's own declaration. */
const slotOf = (hex: string): number => AUTO_PALETTE.indexOf(hex as (typeof AUTO_PALETTE)[number]);

describe("namesakeSlots — who shares a name, and in what order", () => {
  it("ranks each name's namesakes by id (first = 0), whatever order they arrive in, and leaves unique names out", () => {
    const entrants = [
      E("z9", "Ana Silva"),
      E("a1", "  ana silva "), // same name: case and surrounding space are normalised, exactly as `autoColour` does
      E("m5", "Ben Jones"), // unique
      E("v3", "Valley FC"),
      E("v1", "Valley FC"),
      E("v2", "valley fc"),
      E("w2", "Wei Chen"),
      E("w1", "Wei Chen"),
      E("q0", "Zoe"), // unique
    ];
    const slots = namesakeSlots(entrants);

    expect(Object.fromEntries(slots)).toEqual({ a1: 0, z9: 1, v1: 0, v2: 1, v3: 2, w1: 0, w2: 1 });
    // The same field in the opposite order gives the same answer (the rank is
    // the id's, never the arrival order's).
    expect(namesakeSlots([...entrants].reverse())).toEqual(slots);

    // ANTI-VACUITY: every namesake group has exactly one rank-0 member, so
    // counting them counts the groups — and zero groups is a failure, not a pass.
    const groups = [...slots.values()].filter((rank) => rank === 0).length;
    expect(groups).toBe(3);
    expect(groups).toBeGreaterThan(0);
    // Unique names are absent, not mapped to 0.
    expect(slots.has("m5")).toBe(false);
    expect(slots.has("q0")).toBe(false);
  });

  it("the empty field and a field of unique names find no group", () => {
    expect(namesakeSlots([]).size).toBe(0);
    // Sampled over many names so "no group" is not one lucky input.
    const unique = Array.from({ length: 50 }, (_, i) => E(`id${i}`, `Entrant number ${i}`));
    expect(unique.length).toBe(50);
    expect(namesakeSlots(unique).size).toBe(0);
  });

  it("one entrant listed twice is one entrant, not a namesake of itself", () => {
    expect(namesakeSlots([E("a", "Ana Silva"), E("a", "Ana Silva")]).size).toBe(0);
  });
});

describe("colourSteps — how far each namesake's tile moves off its name's colour", () => {
  /** The colour an entrant's tile ends up wearing: its name's, moved on by its step. */
  const tileOf = (e: { id: string; name: string }, steps: Map<string, number>) => autoColour(e.name, steps.get(e.id) ?? 0);

  it("first namesake keeps its name's colour (no step); the next moves to the NEXT palette slot", () => {
    const steps = colourSteps([E("b", "Ana Silva"), E("a", "Ana Silva")]);
    // `a` ranks first, so it has no step: it renders `autoColour("Ana Silva")`, today's colour.
    expect(steps.has("a")).toBe(false);
    expect(steps.get("b")).toBe(1);
    const base = slotOf(autoColour("Ana Silva"));
    expect(base).toBeGreaterThanOrEqual(0);
    // Expected from the palette's own declaration, never from the offset arithmetic under test.
    expect(tileOf(E("b", "Ana Silva"), steps)).toBe(AUTO_PALETTE[(base + 1) % AUTO_PALETTE.length]);
    expect(tileOf(E("b", "Ana Silva"), steps)).not.toBe(tileOf(E("a", "Ana Silva"), steps));
  });

  it("a full table: every namesake of one name wears a DIFFERENT palette slot, up to the palette's size", () => {
    const n = AUTO_PALETTE.length;
    const field = Array.from({ length: n }, (_, i) => E(`id${String(i).padStart(2, "0")}`, "Ana Silva"));
    const steps = colourSteps(field);
    const painted = field.map((e) => tileOf(e, steps));
    expect(painted.length).toBe(n);
    expect(new Set(painted).size).toBe(n);
  });

  it("LIMIT, stated: more namesakes than palette entries repeat — the 17th wears the first's colour", () => {
    const n = AUTO_PALETTE.length;
    const field = Array.from({ length: n + 1 }, (_, i) => E(`id${String(i).padStart(2, "0")}`, "Ana Silva"));
    const steps = colourSteps(field);
    const painted = field.map((e) => tileOf(e, steps));
    expect(new Set(painted).size).toBe(n);
    expect(painted[n]).toBe(painted[0]);
  });

  it("a name nobody shares has no step — the sample of unique names is walked, not assumed", () => {
    const unique = Array.from({ length: 40 }, (_, i) => E(`u${i}`, `Entrant number ${i}`));
    expect(unique.length).toBe(40);
    expect(colourSteps(unique).size).toBe(0);
  });

  it("an entrant's OWN paintable colour wins: it has no step, and takes no rank from its namesakes", () => {
    const steps = colourSteps([
      E("a", "Valley FC", "#123456"), // a club that chose navy
      E("b", "Valley FC"),
      E("c", "Valley FC"),
    ]);
    expect(steps.has("a")).toBe(false);
    // `b` is now the FIRST palette-painted namesake, so it keeps the name colour; only `c` moves.
    expect(steps.has("b")).toBe(false);
    expect(steps.get("c")).toBe(1);
    // Alone among the palette-painted, a namesake of a navy club needs no step.
    expect(colourSteps([E("a", "Valley FC", "#123456"), E("b", "Valley FC")]).size).toBe(0);
  });

  it("a colour CSS would refuse does not count as the entrant's own — it is painted from the palette, so it steps", () => {
    const steps = colourSteps([E("a", "Valley FC", "puce"), E("b", "Valley FC", "puce")]);
    expect([...steps]).toEqual([["b", 1]]);
  });
});

describe("namesakes through the REAL EntityLogo", () => {
  const bg = (markup: string) => /background:(#[0-9a-f]{6})/i.exec(markup)?.[1];

  it("two 'Ana Silva' render two different tiles, both still reading AS; the badge and a club colour still win", () => {
    const steps = colourSteps([E("a1", "Ana Silva"), E("a2", "Ana Silva")]);
    const tile = (id: string, extra: { src?: string | null; colour?: string | null } = {}) =>
      renderToStaticMarkup(
        <EntityLogo src={extra.src ?? null} name="Ana Silva" colour={extra.colour ?? null} colourStep={steps.get(id)} size={20} />,
      );

    const first = tile("a1");
    const second = tile("a2");
    expect(bg(first)).toBe(autoColour("Ana Silva")); // unchanged for the first namesake
    expect(bg(second)).toBeDefined();
    expect(bg(second)).not.toBe(bg(first));
    expect(first).toContain(">AS<");
    expect(second).toContain(">AS<");

    // A badge still wins over the step; an own club colour wins over it too.
    expect(tile("a2", { src: "https://x/b.png" })).toContain("<img");
    expect(bg(tile("a2", { colour: "#123456" }))).toBe("#123456");
  });

  it("a unique name's tile is byte-identical with and without the namesake pass", () => {
    const entrants = [E("a1", "Ana Silva"), E("a2", "Ana Silva"), E("b1", "Ben Jones")];
    const steps = colourSteps(entrants);
    const withPass = renderToStaticMarkup(<EntityLogo name="Ben Jones" colourStep={steps.get("b1")} />);
    const without = renderToStaticMarkup(<EntityLogo name="Ben Jones" />);
    expect(steps.has("b1")).toBe(false);
    expect(withPass).toBe(without);
  });
});

describe("autoColour — the offset", () => {
  it("offset 0 / omitted is today's colour; offset k is k slots on, wrapping at the palette's size", () => {
    const n = AUTO_PALETTE.length;
    for (const name of ["Ana Silva", "Valley FC", "Zoe", "Wei Chen"]) {
      expect(autoColour(name, 0), name).toBe(autoColour(name));
      for (const k of [1, 2, n - 1, n, n + 3]) {
        expect(autoColour(name, k), `${name} +${k}`).toBe(AUTO_PALETTE[(slotOf(autoColour(name)) + k) % n]);
      }
    }
  });

  it("refuses an offset that is not a whole, non-negative number — a rank is never anything else", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => autoColour("Ana Silva", bad), String(bad)).toThrow(RangeError);
    }
  });
});
