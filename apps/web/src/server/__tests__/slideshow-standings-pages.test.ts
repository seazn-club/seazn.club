// A table longer than a slide is split into pages, never cut at a number and never run off the bottom of the TV. Eight rows is
// what a 1280x720 screen holds at the board's own sizes (the screenshots of 2026-12-08); every page carries the whole table's
// columns, so the header repeats unchanged, and the ranks run on. (The organiser builder's wiring is in
// slideshow-live-pages-db.test.ts.)
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { buildPublicDivisionSlides, type Slide } from "@/server/slideshow-data";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";

type Standings = Extract<Slide, { kind: "standings" }>;

const PER_PAGE = 8;
const SIZES = [4, 8, 9, 16, 17, 33, 64];
/** The column sets the board can be asked to draw: plain, a points ratio, a Swiss's tie-breaks beside it, IIHF's split. */
const SHAPES = [
  // single-sport: one of the four table shapes the slide draws (the engine's result columns differ by sport); football is the three-result one
  { name: "football league", sport: "football", variant: "11-a-side", kind: "league" },
  // single-sport: one of the four table shapes: volleyball is the one with a ratio column
  { name: "volleyball league", sport: "volleyball", variant: null, kind: "league" },
  // single-sport: one of the four table shapes: a Swiss table, with its tie-break columns
  { name: "badminton swiss", sport: "badminton", variant: "bwf", kind: "swiss" },
  // single-sport: one of the four table shapes: ice hockey has the most result columns (overtime)
  { name: "IIHF ice hockey", sport: "icehockey", variant: "iihf", kind: "league" },
] as const;

const rowsOf = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    entrantId: `${prefix}${i + 1}`,
    played: 3,
    won: 2,
    drawn: 0,
    lost: 1,
    points: 3 * (n - i),
    rank: i + 1,
    metrics: { points_won: 900 - i, points_lost: 400 + i, sets_won: 200 - i, sets_lost: 20 + i, buchholz: 100 - i, buchholz_cut1: 90 - i, opp_diff: 50 - i },
  }));

async function standings(shape: (typeof SHAPES)[number], tables: { pool: string | null; rows: ReturnType<typeof rowsOf> }[]): Promise<Standings[]> {
  const m = builtinModules.find((x) => x.key === shape.sport);
  if (m === undefined) throw new Error(`premise: ${shape.sport} ships`);
  const variant = shape.variant ?? Object.keys(m.variants)[0]!;
  const doc = unpinnedRulesDoc({ module: m, kind: shape.kind, divisionConfig: m.variants[variant] });
  const slides = await buildPublicDivisionSlides({
    division: { id: "d1", name: "Open", sport_key: m.key, module_version: m.version },
    stages: [{ id: "s1", kind: shape.kind, name: "League", table_rules: doc }],
    pools: tables.flatMap((t) => (t.pool === null ? [] : [{ id: `pool-${t.pool}`, stage_id: "s1", key: t.pool }])),
    fixtures: [],
    standings: tables.map((t) => ({ stage_id: "s1", pool_id: t.pool === null ? null : `pool-${t.pool}`, rows: t.rows })),
    entrants: tables.flatMap((t) => t.rows.map((r) => ({ id: r.entrantId, display_name: `Entrant ${r.entrantId}` }))),
  });
  return slides.filter((x): x is Standings => x.kind === "standings");
}

describe("a standings table is split into pages of eight", () => {
  it("every size from 4 to 64 in every column set: all the rows, in order, ranks running on, the same columns on every page", async () => {
    let checked = 0;
    const seen = { ratio: 0, tiebreaks: 0, split: 0 };
    for (const shape of SHAPES) {
      for (const n of SIZES) {
        const pages = await standings(shape, [{ pool: null, rows: rowsOf("e", n) }]);
        const label = `${shape.name} x ${n}`;
        const of = Math.ceil(n / PER_PAGE);
        expect(pages, `${label}: pages`).toHaveLength(of);
        for (const [i, p] of pages.entries()) {
          expect(p.rows.length, `${label} page ${i + 1}`).toBeLessThanOrEqual(PER_PAGE);
          expect(p.page, `${label} page ${i + 1}`).toEqual(of > 1 ? { n: i + 1, of } : undefined);
          expect(p.caption, label).toBe("League");
          expect([p.columns, p.tiebreakColumns, p.level], `${label}: the header repeats`).toEqual([pages[0]!.columns, pages[0]!.tiebreakColumns, pages[0]!.level]);
        }
        const rows = pages.flatMap((p) => p.rows);
        expect(rows.map((r) => r.rank), `${label}: ranks`).toEqual(Array.from({ length: n }, (_, i) => String(i + 1)));
        expect(rows.map((r) => r.name), `${label}: entrants`).toEqual(Array.from({ length: n }, (_, i) => `Entrant e${i + 1}`));
        if (rows.every((r) => r.pointRatio !== undefined)) seen.ratio++;
        if ((pages[0]!.tiebreakColumns ?? []).length > 0) seen.tiebreaks++;
        if (pages[0]!.columns.some((c) => c.key === "otw")) seen.split++;
        checked++;
      }
    }
    expect(checked).toBe(SHAPES.length * SIZES.length);
    // anti-vacuity: the sweep did reach each column set the title claims
    expect(seen.ratio, "tables with a ratio column").toBeGreaterThan(0);
    expect(seen.tiebreaks, "tables with tie-break columns").toBe(SIZES.length);
    expect(seen.split, "IIHF's split tables").toBe(SIZES.length);
  });

  it("each pool is its own table: its own pages, its own caption, its ranks from one", async () => {
    const pages = await standings(SHAPES[0], [
      { pool: "A", rows: rowsOf("a", 10) },
      { pool: "B", rows: rowsOf("b", 5) },
    ]);
    expect(pages.map((p) => [p.caption, p.page, p.rows.map((r) => r.rank)])).toEqual([
      ["League — Group A", { n: 1, of: 2 }, ["1", "2", "3", "4", "5", "6", "7", "8"]],
      ["League — Group A", { n: 2, of: 2 }, ["9", "10"]],
      ["League — Group B", undefined, ["1", "2", "3", "4", "5"]],
    ]);
  });

  it("a table with no rows makes no slide", async () => {
    expect(await standings(SHAPES[0], [{ pool: null, rows: [] }])).toEqual([]);
  });
});
