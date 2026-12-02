// Truth run 2026-12-02 (RED 2): the printed Timetable and the printed Match sheet listed a stored VOID line ("Winner of R14·1 vs Loser of R14·1") as a match.
// A void line (`isStoredVoidLine`: abandoned, no outcome, no seats) is a match nobody plays, so no printed list of matches carries it - the division's timetable,
// its match sheets, and the competition timetable (every division's lines in one table).
//
// The EXPECTED numbers are the rulebook's: the reference owes exactly `doubleElimDeadLines(5).filter(dead === 2)` void lines at n = 5, and every other line of
// the 5-draw is a match - so the printed rows are the stored lines minus the reference's voids. Never a count taken from the filter under test.
// Single-sport (generic): the export reads stored columns (status, outcome, the two seats) that no sport's rule reads; the sport only picks a sheet's template,
// and the generic form is one section per line, which makes the count readable.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { isStoredVoidLine } from "@/lib/bye-line";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { buildCompetitionTimetable, buildDivisionDocModel } from "../exports";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const N = 5;
const PRINTED = "2026-07-20T09:00:00.000Z";

async function rig() {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Void print " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "generic", variant_key: "score", config: {} });
  await createEntrants(auth, division.id, Array.from({ length: N }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })));
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "Double", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const lines = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
    select id, status, outcome, home_entrant_id, away_entrant_id from fixtures where division_id = ${division.id}`;
  return { auth, competitionId: comp.id, divisionId: division.id, lines };
}

const rowsIn = (model: Awaited<ReturnType<typeof buildDivisionDocModel>>): number => model.sections.reduce((n, s) => n + (s.table?.rows.length ?? 0), 0);

describe.runIf(HAS_DB)("W6 truth run: the printed match lists leave a stored void line out", () => {
  it("the 5-draw owes the reference's void lines, and they are stored (anti-vacuity: the filter has something to remove)", async () => {
    const r = await rig();
    const owed = doubleElimDeadLines(N).filter((d) => d.dead === 2).length;
    expect(owed, "the reference owes a void line at n = 5").toBeGreaterThan(0);
    expect(r.lines.filter(isStoredVoidLine).length, "stored void lines are the reference's").toBe(owed);
    expect(r.lines.length - owed, "premise: real lines remain").toBeGreaterThan(0);
  }, 240_000);

  it("the division's Timetable prints a row per real line and none for a void line; the Match sheets print one sheet per undecided real line", async () => {
    const r = await rig();
    const owed = doubleElimDeadLines(N).filter((d) => d.dead === 2).length;
    const timetable = await buildDivisionDocModel(r.auth, r.divisionId, "timetable", { printedAt: PRINTED });
    expect(rowsIn(timetable), "Timetable rows = stored lines - the reference's void lines").toBe(r.lines.length - owed);
    const sheets = await buildDivisionDocModel(r.auth, r.divisionId, "scoresheet", { printedAt: PRINTED });
    expect(sheets.sections.length, "Match sheets = undecided stored lines - the reference's void lines (nothing is decided yet)").toBe(r.lines.length - owed);
  }, 240_000);

  it("the competition Timetable (every division, one table) leaves them out too", async () => {
    const r = await rig();
    const owed = doubleElimDeadLines(N).filter((d) => d.dead === 2).length;
    const doc = await buildCompetitionTimetable(r.auth, r.competitionId, { printedAt: PRINTED });
    expect(rowsIn(doc), "rows = stored lines - the reference's void lines").toBe(r.lines.length - owed);
  }, 240_000);
});
