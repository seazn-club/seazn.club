// P1 g5 — NAMESAKES on the match page, and on the poster that reads the same sides. One entrant has ONE colour everywhere: the hub,
// the division page and a match page all rank an entrant's namesakes over the WHOLE DIVISION (`colourSteps`, rank by id), so the
// match page reads the division's entrants too, not just the fixture's two. Ranking only the two sides gave the right answer when
// the namesakes met and a wrong one otherwise: Ana Silva (the later id) was pink on the hub and, on her own match page against Ben,
// blue - the other Ana's colour (re-review I1).
//
// Driven through the REAL producer, `readDivisionSides` (the roster read, the masking and the ranking) and then the real
// `buildSides`, over a fake `sql` that answers the two statements the producer issues - so the seam is proven from the query to
// the `Side`, not from a hand-built read. No database: it runs on every push. What it cannot see is the SQL text itself against
// `public_entrants_v` (the columns are the ones `readSides` already selects; the one new term is `where division_id = ...`, which
// the fake honours so a wrong division id would empty the roster and fail every case here).
import { describe, expect, it } from "vitest";
import { buildSides, readDivisionSides } from "../match-centre-load";

interface Row {
  id: string;
  division_id: string;
  kind: string;
  status: string;
  display_name: string;
  badge_url: string | null;
  team_display: { logo_path: string | null; colors: unknown } | null;
}
const DIV = "d1";
const row = (id: string, name: string, over: Partial<Row> = {}): Row => ({
  id, division_id: DIV, kind: "individual", status: "confirmed", display_name: name, badge_url: null, team_display: null, ...over,
});

type Consent = { entrant_id: string; consent: { public_name?: boolean } | null };

/** A `sql` that answers the two statements the producer issues and logs every one. `public_entrants_v` honours the `division_id`
 *  bound (its only parameter); `entrant_members` answers with the consents handed in (none: nobody opted out). */
function fakeSql(world: Row[], consents: Consent[] = []) {
  const log: string[] = [];
  const query = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("from public_entrants_v")) {
      log.push("public_entrants_v");
      return world
        .filter((r) => r.division_id === values[0])
        .map((r) => ({ id: r.id, kind: r.kind, status: r.status, display_name: r.display_name, badge_url: r.badge_url, team_display: r.team_display }));
    }
    if (text.includes("from entrant_members")) {
      log.push("entrant_members");
      return consents;
    }
    throw new Error(`unexpected statement: ${text}`);
  };
  // `sql(ids)` (the list helper) hands the array back; a tagged template is a statement.
  const sql = (first: unknown, ...rest: unknown[]) =>
    Array.isArray(first) && "raw" in first ? query(first as TemplateStringsArray, ...rest) : first;
  return { sql: sql as unknown as Parameters<typeof readDivisionSides>[0], log };
}

interface Opts {
  consents?: Consent[];
  division?: { youth: boolean; playerNameDisplay: string | null };
}

/** The two `Side`s of the fixture between `home` and `away` (an id, or null for an empty seat), through the real producer. */
async function sidesOf(world: Row[], home: string | null, away: string | null, opts: Opts = {}) {
  const { sql, log } = fakeSql(world, opts.consents);
  const fixture = { division_id: DIV, home_entrant_id: home, away_entrant_id: away, home_slot_label: null, away_slot_label: null };
  const read = await readDivisionSides(sql, fixture, opts.division ?? { youth: false, playerNameDisplay: null });
  const sides = buildSides(fixture, read, () => "Winner of R1", null);
  return { sides, read, log };
}
const steps = (sides: readonly { colourStep?: number }[]) => sides.map((s) => s.colourStep);

// The same three entrants as the hub's own namesake test (`competition-hub.test.ts`, "P1 g5"): ids deliberately NOT in name order,
// so the rank is the id's. There the hub gives n9 step 1 and n1 / n5 none; this page must say the same about the same entrants.
const DIVISION = [row("n9", "Ana Silva"), row("n1", "Ana Silva"), row("n5", "Ben Jones")];

describe("the match page ranks namesakes over the whole division (P1 g5, re-review I1)", () => {
  it("the later Ana against Ben - the case that gave her the other Ana's colour - wears the hub's step for her", async () => {
    const { sides } = await sidesOf(DIVISION, "n9", "n5");
    expect(sides.map((s) => s.name), "premise: the two sides are Ana and Ben").toEqual(["Ana Silva", "Ben Jones"]);
    expect(steps(sides), "n9 is the later of the two Anas: step 1, as on the hub; Ben is unique").toEqual([1, undefined]);
    // The first Ana against Ben keeps her name's colour, as on the hub.
    expect(steps((await sidesOf(DIVISION, "n5", "n1")).sides)).toEqual([undefined, undefined]);
  });

  it("two namesakes who meet differ, whichever seat the lower id holds", async () => {
    const { sides } = await sidesOf(DIVISION, "n9", "n1");
    expect(sides.map((s) => s.name)).toEqual(["Ana Silva", "Ana Silva"]);
    expect(steps(sides)).toEqual([1, undefined]); // n1 ranks first
    // The entrant's OWN colour is left alone - the stream overlay reads it as a kit colour.
    expect(sides.map((s) => s.colour)).toEqual([null, null]);
    expect(steps((await sidesOf(DIVISION, "n1", "n9")).sides)).toEqual([undefined, 1]);
  });

  it("three namesakes: each wears the step its rank gives it in the division, not the rank it has among the match's two", async () => {
    const three = [row("n9", "Ana Silva"), row("n1", "Ana Silva"), row("n5", "Ana Silva"), row("b1", "Ben Jones")];
    // Ranks by id (code-unit order): n1 -> 0, n5 -> 1, n9 -> 2. Ranking only n9 and n5 would give n9 step 1.
    expect(steps((await sidesOf(three, "n9", "n5")).sides)).toEqual([2, 1]);
    expect(steps((await sidesOf(three, "n9", "b1")).sides)).toEqual([2, undefined]);
    expect(steps((await sidesOf(three, "n1", "n5")).sides)).toEqual([undefined, 1]);
  });

  it("a withdrawn namesake still holds her rank: a withdrawal shifts nobody's colour", async () => {
    const withdrawn = [row("n9", "Ana Silva"), row("n1", "Ana Silva", { status: "withdrawn" }), row("n5", "Ben Jones")];
    const { sides } = await sidesOf(withdrawn, "n9", "n5");
    expect(steps(sides), "the same answer as with n1 still in the field").toEqual([1, undefined]);
  });

  it("another division's Ana is no namesake: the rank is per division", async () => {
    const elsewhere = [...DIVISION, row("z1", "Ana Silva", { division_id: "d2" })];
    expect(steps((await sidesOf(elsewhere, "n9", "n5")).sides), "z1 is in d2, not this division").toEqual([1, undefined]);
    // A division whose only Ana is one entrant has no namesake at all, even with another division's Ana beside it.
    const alone = [row("n1", "Ana Silva"), row("z1", "Ana Silva", { division_id: "d2" })];
    expect(steps((await sidesOf(alone, "n1", null)).sides)).toEqual([undefined, undefined]);
  });

  it("namesakes are decided on the name the page SHOWS: masked names that read alike are namesakes, a third entrant included", async () => {
    // A youth division prints "Ana S." for Ana Silva, Ana Smith and Ana Stone alike.
    const youth = [row("n9", "Ana Silva"), row("n1", "Ana Smith"), row("n5", "Ana Stone"), row("b1", "Ben Jones")];
    const { sides } = await sidesOf(youth, "n9", "b1", { division: { youth: true, playerNameDisplay: null } });
    expect(sides.map((s) => s.name), "premise: the page shows the masked names").toEqual(["Ana S.", "Ben J."]);
    expect(steps(sides), "n9 ranks third of the three masked Anas (n1, n5, n9)").toEqual([2, undefined]);
  });

  it("an entrant with a colour of its own takes no rank, as on the hub", async () => {
    const navy = row("n9", "Ana Silva", { kind: "team", team_display: { logo_path: null, colors: { home_primary: "#123456" } } });
    const { sides } = await sidesOf([navy, row("n1", "Ana Silva"), row("n5", "Ben Jones")], "n9", "n1");
    expect(sides[0]!.colour).toBe("#123456");
    // The navy club is not palette-painted, so its namesake is the first palette-painted one and keeps the name colour.
    expect(steps(sides)).toEqual([undefined, undefined]);
  });

  it("two LOST entrants (both read as '?') and an empty seat are no namesakes: a placeholder is no entrant", async () => {
    // A stale reference the view no longer returns reads as the row "?" with its id kept. Two of them share a name by accident of
    // the fallback, not because two people do.
    const lost = await sidesOf(DIVISION, "gone-1", "gone-2");
    expect(lost.sides.map((s) => s.name), "premise: the fallback is what ran").toEqual(["?", "?"]);
    expect(steps(lost.sides)).toEqual([undefined, undefined]);
    expect(steps((await sidesOf(DIVISION, "n9", null)).sides), "an empty seat opposite a namesake: the seated one still ranks").toEqual([1, undefined]);
  });

  it("the rows a page lists are the fixture's own sides, never the division's roster", async () => {
    const { read } = await sidesOf(DIVISION, "n9", "n5");
    expect(read.rows.map((r) => r.id).sort()).toEqual(["n5", "n9"]);
  });
});

describe("what the ranking costs a match page (no per-entrant reads)", () => {
  it("one statement for the division's entrants and one for their consents - the same at 3 entrants as at 40", async () => {
    expect((await sidesOf(DIVISION, "n9", "n5")).log).toEqual(["public_entrants_v", "entrant_members"]);
    const big = Array.from({ length: 40 }, (_, i) => row(`e${String(i).padStart(2, "0")}`, i % 2 === 0 ? "Ana Silva" : `Player ${i}`));
    const { log, sides } = await sidesOf(big, "e02", "e04");
    expect(log, "40 entrants, still two statements").toEqual(["public_entrants_v", "entrant_members"]);
    expect(steps(sides), "premise: the ranking ran over all of them (e00, e02, e04 ... share the name)").toEqual([1, 2]);
  });

  it("a division of teams needs no consent read, and a fixture with nobody seated reads nothing at all", async () => {
    const teams = [row("t1", "Riverside", { kind: "team" }), row("t2", "Hillside", { kind: "team" })];
    expect((await sidesOf(teams, "t1", "t2")).log).toEqual(["public_entrants_v"]);
    const empty = await sidesOf(DIVISION, null, null);
    expect(empty.log, "no seated side: no entrant to colour").toEqual([]);
    expect(empty.sides.map((s) => s.name)).toEqual(["Winner of R1", "Winner of R1"]);
  });
});
