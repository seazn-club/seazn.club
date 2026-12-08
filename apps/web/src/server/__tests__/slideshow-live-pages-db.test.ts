// The organiser's noticeboard builds its slides from the database; a hall with more live matches than a slide holds gets pages
// of "In play", never one list that runs off the screen. (The public builder's own counts are in public-slides.test.ts.)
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

describe.skipIf(!HAS_DB)("the organiser board splits a long live list over pages", () => {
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
});
