// W6 Task 14c fix round 1 (review M1): the org home's competition card counts "N of M played" from `listCompetitionCardStats`. A double elimination's
// stored VOID line (`isStoredVoidLine`) is no match, so it is no part of M - the desk already took it out (competition-desk.ts, `countsAsMatch`); this twin
// left it in `total` and never in `played`, so the card could never read complete. Driven on Postgres, on a double elimination of five (the reference's
// `doubleElimDeadLines` owes one void line) whose every other line is decided or void, so "complete" has exactly one reading.
// The SQL twin (`storedVoidLineSql`) is also held to the TS predicate over the stored rows, so the two cannot drift.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { isStoredVoidLine } from "@/lib/bye-line";
import { storedVoidLineSql } from "@/server/engine-db/system-bye-sql";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { listCompetitionCardStats } from "../card-stats";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.runIf(HAS_DB)("W6 the competition card's M leaves out a void line", () => {
  it("W6 n=5: total is every non-cancelled line but the void one; the SQL twin agrees with the predicate; a revived line counts again", async () => {
    const m = builtinModules.find((x) => x.key === "badminton")!;
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 card " + suffix, visibility: "private", branding: {} });
    const variant = Object.keys(m.variants)[0]!;
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: variant, config: m.variants[variant] as Record<string, unknown> });
    await createEntrants(auth, division.id, Array.from({ length: 5 }, (_, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never);
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, division.id);

    const lines = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null; twin: boolean }[]>`
      select f.id, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id, ${storedVoidLineSql(sql, "f")} as twin
      from fixtures f where f.division_id = ${division.id}`;
    const voids = lines.filter(isStoredVoidLine);
    expect(doubleElimDeadLines(5).filter((d) => d.dead === 2).length, "anti-vacuity: the reference owes a void line").toBeGreaterThan(0);
    expect(voids.length).toBe(doubleElimDeadLines(5).filter((d) => d.dead === 2).length);
    // The SQL twin and the predicate say the same about every stored line (void lines AND the rest).
    for (const l of lines) expect(l.twin, `${l.id}: the SQL twin reads what isStoredVoidLine reads`).toBe(isStoredVoidLine(l));
    expect(lines.length - voids.length, "premise: other lines exist").toBeGreaterThan(0);

    const total = async () => (await listCompetitionCardStats(auth)).get(comp.id)!.total;
    const nonCancelled = lines.filter((l) => l.status !== "cancelled").length;
    expect(await total(), "M leaves the void line out").toBe(nonCancelled - voids.length);

    // The sequence: a line that stops being void counts again.
    await sql`update fixtures set status = 'scheduled' where id = ${voids[0]!.id}`;
    expect(await total(), "revived: M counts it").toBe(nonCancelled - voids.length + 1);
  }, 240_000);
});
