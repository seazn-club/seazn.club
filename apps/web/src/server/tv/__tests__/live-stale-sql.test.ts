// The stale-live rule as the TV readers ask it (#240). The 24 hours are decided in SQL, once: `public_fixtures_v.live_stale`
// (V585), which the public pages read. The TV readers read BASE tables (a private competition and a quick match are not in that
// view), so they ask the SAME rule through `liveStaleSql` (server/engine-db/live-stale-sql.ts), the one shared fragment.
//
// The expected answer is never the helper's own: it is the VIEW's column for the same row, and the rule as V585 states it (in
// play, and the state row last written more than 24 hours ago; a missing state row is not stale; the comparison is strict).
// Single sport (badminton): the rule reads only `fixtures.status` and `match_states.updated_at`, which every sport writes
// through one writer; the readers' per-sport behaviour is `court-view-stale.test.ts`'s and the deck tests'.
//
// Real Postgres required; skipped without DATABASE_URL.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** One row of the sweep: the status it is put in, how old its state row is (null: no state row), and the answer V585 gives. */
interface Case {
  name: string;
  status: "in_play" | "scheduled" | "decided" | "abandoned";
  /** A SQL interval written against the transaction's `now()`; null leaves the fixture with no `match_states` row. */
  age: string | null;
  stale: boolean;
}

// Ten fixtures: a league of five.
const CASES: readonly Case[] = [
  { name: "in play, scored a minute ago", status: "in_play", age: "1 minute", stale: false },
  { name: "in play, scored 23 hours ago", status: "in_play", age: "23 hours", stale: false },
  { name: "in play, scored 25 hours ago", status: "in_play", age: "25 hours", stale: true },
  { name: "in play, no state row at all", status: "in_play", age: null, stale: false },
  // The boundary, strictly: `now() - 24 h` is the instant itself, which is NOT older than 24 hours.
  { name: "in play, exactly 24 hours (the boundary is not stale)", status: "in_play", age: "24 hours", stale: false },
  { name: "in play, one microsecond past 24 hours", status: "in_play", age: "24 hours 1 microsecond", stale: true },
  { name: "decided, state 25 hours old", status: "decided", age: "25 hours", stale: false },
  { name: "abandoned, state 25 hours old", status: "abandoned", age: "25 hours", stale: false },
  { name: "scheduled, state 25 hours old", status: "scheduled", age: "25 hours", stale: false },
  { name: "scheduled, no state row", status: "scheduled", age: null, stale: false },
];

describe.skipIf(!HAS_DB)("the shared stale-live fragment, against the public view's own column", () => {
  it("answers exactly as V585 does, for every status and age, boundary included", async () => {
    const league = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants: 5 });
    expect(league.fixtureIds.length, "premise: one fixture per case").toBe(CASES.length);
    await sql`update competitions set visibility = 'public', status = 'published' where id = ${league.competitionId}`;

    // ONE transaction: `now()` is the transaction's start, so the same instant stamps every state row below and is read by the
    // rule, and the boundary row is exactly 24 hours old rather than a hair over it.
    const read = await sql.begin(async (tx) => {
      for (const [i, c] of CASES.entries()) {
        const id = league.fixtureIds[i]!;
        await tx`update fixtures set status = ${c.status} where id = ${id}`;
        if (c.age !== null) {
          await tx`
            insert into match_states (fixture_id, last_seq, state, summary, updated_at)
            values (${id}, 1, '{}'::jsonb, ${tx.json({ headline: "1 - 0" })}, now() - ${c.age}::interval)`;
        }
      }
      return tx<{ id: string; view: boolean; helper: boolean }[]>`
        select f.id, v.live_stale as view, ${liveStaleSql(tx)} as helper
          from fixtures f
          join public_fixtures_v v on v.id = f.id
          left join match_states m on m.fixture_id = f.id
         where f.division_id = ${league.divisionId}`;
    });

    const byId = new Map(read.map((r) => [r.id, r]));
    let checked = 0;
    for (const [i, c] of CASES.entries()) {
      const row = byId.get(league.fixtureIds[i]!)!;
      expect(row, `premise: ${c.name} is in the view`).toBeDefined();
      expect(row.view, `${c.name}: the view says ${c.stale}`).toBe(c.stale);
      expect(row.helper, `${c.name}: the shared fragment says what the view says`).toBe(c.stale);
      checked++;
    }
    expect(checked).toBe(CASES.length);
    // Anti-vacuity: both answers occurred, so a fragment that is always false, or always true, cannot pass.
    expect(CASES.filter((c) => c.stale).length).toBeGreaterThan(0);
    expect(CASES.filter((c) => !c.stale).length).toBeGreaterThan(0);
  }, 120_000);

  it("a fixture the view does not list (a private competition) is read all the same", async () => {
    // The reason the fragment exists: the readers' competitions are not all in `public_fixtures_v`.
    const league = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants: 3 });
    const [stale, fresh, bare] = league.fixtureIds as [string, string, string];
    for (const id of league.fixtureIds) await sql`update fixtures set status = 'in_play' where id = ${id}`;
    await sql`
      insert into match_states (fixture_id, last_seq, state, summary, updated_at)
      values (${stale}, 1, '{}'::jsonb, '{}'::jsonb, now() - interval '25 hours'),
             (${fresh}, 1, '{}'::jsonb, '{}'::jsonb, now() - interval '1 hour')`;
    const inView = await sql`select 1 from public_fixtures_v where division_id = ${league.divisionId}`;
    expect(inView.length, "premise: a private competition is not in the public view").toBe(0);
    const rows = await sql<{ id: string; stale: boolean }[]>`
      select f.id, ${liveStaleSql(sql)} as stale
        from fixtures f left join match_states m on m.fixture_id = f.id
       where f.division_id = ${league.divisionId}`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.stale]))).toEqual({ [stale]: true, [fresh]: false, [bare]: false });
  }, 120_000);
});

describe("the readers ask the shared fragment, never their own 24 hours", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (rel: string) => readFileSync(join(here, rel), "utf8");
  const READERS = ["../court-view.ts", "../../slideshow-data.ts"] as const;

  it("each TV reader of base tables calls liveStaleSql and holds no interval of its own", () => {
    let scanned = 0;
    for (const rel of READERS) {
      const source = read(rel);
      scanned++;
      expect(source, `${rel} asks the shared fragment`).toContain("liveStaleSql(");
      expect(source, `${rel} states no 24 hours of its own`).not.toMatch(/interval\s+'24 hours'|24\s*\*\s*60|24\s*\*\s*3600|86_?400/);
    }
    expect(scanned, "anti-vacuity: both readers were scanned").toBe(READERS.length);
    // The one place the interval is written in TypeScript.
    expect(read("../../engine-db/live-stale-sql.ts")).toContain("interval '24 hours'");
  });
});
