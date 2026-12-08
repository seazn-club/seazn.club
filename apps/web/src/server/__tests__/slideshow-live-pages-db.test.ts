// The organiser's noticeboard builds its slides from the database; more live matches, or a longer table, than a slide holds gets
// pages, never one list that runs off the screen. (The public builder's own counts are in public-slides.test.ts and
// slideshow-standings-pages.test.ts.)
// Single-sport (badminton): paging counts rows and never looks at the sport.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { buildDivisionSlides } from "@/server/slideshow-data";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe.skipIf(!HAS_DB)("the organiser board splits a long list over pages", () => {
  it("seventeen matches in play: sixteen on the first page, one on the second, both pinned in one group", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants: 7 });
    const fixtures = await sql<{ id: string }[]>`select id from fixtures where division_id = ${s.divisionId} order by round_no, seq_in_round`;
    expect(fixtures.length, "rig: a league of seven is 21 matches").toBe(21);
    for (const f of fixtures.slice(0, 17)) await post(s.auth, f.id, "core.start", {});

    const slides = await buildDivisionSlides(s.auth, s.divisionId, "Open");
    const live = slides.filter((x) => x.kind === "fixtures" && x.pinned === true);
    expect(live.map((x) => (x.kind === "fixtures" ? [x.items.length, x.page, x.pinGroup] : null))).toEqual([
      [16, { n: 1, of: 2 }, `live:${s.divisionId}`],
      [1, { n: 2, of: 2 }, `live:${s.divisionId}`],
    ]);
  }, 120_000);

  it("a table of ten: two standings pages, ranks running on", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants: 10 });
    const first = (await sql<{ id: string }[]>`select id from fixtures where division_id = ${s.divisionId} order by round_no, seq_in_round limit 1`)[0]!;
    // One result, so the table is not level and has a first place.
    await post(s.auth, first.id, "core.start", {});
    await post(s.auth, first.id, "badminton.game.summary", { home: 21, away: 10 });
    await post(s.auth, first.id, "badminton.game.summary", { home: 21, away: 12 });

    const tables = (await buildDivisionSlides(s.auth, s.divisionId, "Open")).filter((x) => x.kind === "standings");
    expect(tables.map((x) => (x.kind === "standings" ? [x.page, x.level, x.rows.map((r) => r.rank)] : null))).toEqual([
      [{ n: 1, of: 2 }, false, ["1", "2", "3", "4", "5", "6", "7", "8"]],
      [{ n: 2, of: 2 }, false, ["9", "10"]],
    ]);
  }, 120_000);
});
