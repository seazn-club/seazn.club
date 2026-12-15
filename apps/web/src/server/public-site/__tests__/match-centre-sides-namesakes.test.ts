// P1 g5 — NAMESAKES on the match page. "Ana Silva vs Ana Silva" printed two identical blue "AS" tiles in the court card's
// header. The match page reads only the fixture's two entrants, so it tells namesakes apart PAIRWISE — the same rank-by-id
// rule the hub applies over the whole division (`colourSteps`), which gives the same answer for the usual case of exactly two
// namesakes. Driven through the real `buildSides` (the one place the match page's `Side`s are made) over hand-built entrant
// rows: no database, so it runs on every push.
//
// KNOWN LIMIT: with THREE namesakes in a division the hub ranks all three (0, 1, 2) but a match page only sees two of them,
// so the one holding rank 2 can wear step 1 here. The two sides of one header always differ; one person's colour can differ
// between the hub and her own match page. Accepted: closing it costs a division-wide read on every match page poll.
import { describe, expect, it } from "vitest";
import { buildSides } from "../match-centre-load";

interface Row {
  id: string;
  kind: string;
  status: string;
  display_name: string;
  badge_url: string | null;
  team_display: { logo_path: string | null; colors: unknown } | null;
}
const row = (id: string, name: string, over: Partial<Row> = {}): Row => ({
  id, kind: "individual", status: "confirmed", display_name: name, badge_url: null, team_display: null, ...over,
});

/** Run the real `buildSides` for a fixture between `home` and `away`. `shown` overrides the masked name per id. */
function sidesOf(home: Row | null, away: Row | null, shown: Record<string, string> = {}) {
  const rows = [home, away].filter((r): r is Row => r !== null);
  return buildSides(
    {
      home_entrant_id: home?.id ?? null,
      away_entrant_id: away?.id ?? null,
      home_slot_label: null,
      away_slot_label: null,
    },
    {
      rows,
      maskedNames: new Map(rows.map((r) => [r.id, shown[r.id] ?? r.display_name])),
      maskedFlags: new Map(rows.map((r) => [r.id, false])),
    },
    () => "Winner of R1",
    null,
  );
}

describe("buildSides — P1 g5: the two sides of one match page", () => {
  it("two entrants called 'Ana Silva' get two different tiles: the lower id keeps its name's colour, the other steps once", () => {
    const [home, away] = sidesOf(row("n9", "Ana Silva"), row("n1", "Ana Silva"));
    expect([home.name, away.name]).toEqual(["Ana Silva", "Ana Silva"]);
    expect(away.colourStep).toBeUndefined(); // n1 ranks first
    expect(home.colourStep).toBe(1);
    // The entrant's OWN colour is left alone — the stream overlay reads it as a kit colour.
    expect([home.colour, away.colour]).toEqual([null, null]);
    // The same rule whichever seat the lower id holds.
    const [h2, a2] = sidesOf(row("n1", "Ana Silva"), row("n9", "Ana Silva"));
    expect([h2.colourStep, a2.colourStep]).toEqual([undefined, 1]);
  });

  it("namesakes are decided on the name the page SHOWS: two masked names that read alike are namesakes", () => {
    const [home, away] = sidesOf(row("n9", "Ana Silva"), row("n1", "Ada Smith"), { n9: "A. S.", n1: "A. S." });
    expect([home.name, away.name]).toEqual(["A. S.", "A. S."]);
    expect([home.colourStep, away.colourStep]).toEqual([1, undefined]);
  });

  it("two LOST entrants (both read as '?') are no namesakes: a placeholder is no entrant", () => {
    // A stale reference the view no longer returns reads as the row "?" with its id kept. Two of them share a name by
    // accident of the fallback, not because two people do.
    const sides = buildSides(
      { home_entrant_id: "gone-1", away_entrant_id: "gone-2", home_slot_label: null, away_slot_label: null },
      { rows: [], maskedNames: new Map(), maskedFlags: new Map() },
      () => "Winner of R1",
      null,
    );
    expect(sides.map((s) => s.name)).toEqual(["?", "?"]); // premise: the fallback is what ran
    expect(sides.map((s) => s.colourStep)).toEqual([undefined, undefined]);
  });

  it("different names, a side with nobody in it yet, and a club colour of its own: no step anywhere", () => {
    const steps = (pair: ReturnType<typeof sidesOf>) => pair.map((s) => s.colourStep);
    expect(steps(sidesOf(row("n9", "Ana Silva"), row("n1", "Ben Jones")))).toEqual([undefined, undefined]);
    expect(steps(sidesOf(row("n9", "Ana Silva"), null))).toEqual([undefined, undefined]);
    const navy = row("n9", "Ana Silva", { kind: "team", team_display: { logo_path: null, colors: { home_primary: "#123456" } } });
    const pair = sidesOf(navy, row("n1", "Ana Silva"));
    expect(pair[0].colour).toBe("#123456");
    // The navy club takes no rank, so its namesake is the first palette-painted one and keeps the name colour.
    expect(steps(pair)).toEqual([undefined, undefined]);
  });
});
