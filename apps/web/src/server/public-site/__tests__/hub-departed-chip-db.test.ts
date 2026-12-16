// W5 app PR A, Task 20 (X-SF-1 <- RB5-T10; ST-G20): the competition hub's table marks a leaver - driven through the REAL producer and
// the REAL consumer. The producer is the organiser's own door (`withdrawEntrantCascade`, the in-match disqualification's status write,
// Reinstate through `patchEntrant`); the consumer is `loadCompetitionHub` (the document the hub page serves) parsed by the wire schema
// and painted by `StandingsTableView`. A fixture on both ends would prove the fixture: this file never writes a `statuses` map by hand.
//
// Sequence (TEST-STRATEGY: a state transition, its reverse, its second call, the empty case): nobody left -> no chip anywhere; withdraw
// -> exactly her row wears `withdrawn`; the same withdrawal again changes nothing; Reinstate -> the chip is gone; disqualify -> exactly
// her row wears `disqualified` and NOT `withdrawn`; Reinstate again -> gone. Expected statuses are the engine's own vocabulary
// (`withdrawn` / `disqualified`) and the words are the en dictionary's owner-visible ones, typed here.
//
// differential: today (b6f93160a8) `buildTableView` takes no status and no hub row ever carries one - every "wears" assertion is red.
//
// Sports: EVERY builtin sport (the registry, not a list typed here) for the league table - the chip is sport-blind by design, and the
// sweep is what says so; badminton alone for the two-pool group (pool tables are sport-blind too, one sport carries the pool shape).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants, patchEntrant } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { scoreEvent } from "@/server/usecases/scoring";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { StandingsTableView } from "@/components/public-site/standings-table-view";
import { CompetitionHubDoc, type TableViewT } from "../competition-hub-schema";
import { loadCompetitionHub } from "../competition-hub";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type Kind = "individual" | "pair" | "team";
const moduleOf = (key: string): AnySportModule => builtinModules.find((m) => m.key === key) as AnySportModule;
const SPORTS = builtinModules.map((m) => m.key);

interface Rig {
  auth: AuthCtx;
  orgSlug: string;
  compSlug: string;
  ids: string[];
  stageId: string;
}

async function rig(sport: string, n: number, stage: { kind: "league" | "group"; config: Record<string, unknown> }): Promise<Rig> {
  const m = moduleOf(sport);
  const kind = (m.entrantModel?.defaultKind ?? "individual") as Kind;
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W5 T20 " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const d = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "o-" + randomUUID().slice(0, 6),
    sport_key: sport,
    variant_key: Object.keys(m.variants)[0]!,
    config: {},
  });
  const es = await createEntrants(auth, d.id, Array.from({ length: n }, (_, i) => ({ kind, display_name: `P${i + 1}`, seed: i + 1, members: [] })));
  const [made] = await createStages(auth, d.id, { seq: 1, kind: stage.kind, name: "Table", config: stage.config, progression: null });
  await startDivision(auth, d.id);
  const [{ slug: orgSlug }] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, orgSlug: orgSlug!, compSlug: comp.slug, ids: es.map((e) => e.id), stageId: made!.id };
}

/** The hub document as the page serves it, parsed by the wire schema (a row key the schema does not know would be dropped here). */
async function tablesOf(r: Rig): Promise<TableViewT[]> {
  const raw = await loadCompetitionHub(r.orgSlug, r.compSlug, new Date(), { uncached: true });
  expect(raw, "the hub document loads").not.toBeNull();
  return CompetitionHubDoc.parse(raw).tables;
}

/** Every departed chip the page PAINTS, by table: `${status}:${entrantId}` for each chip element in the real component's markup. */
function paintedChips(tables: readonly TableViewT[]): string[][] {
  return tables.map((view) => {
    const html = renderToStaticMarkup(createElement(StandingsTableView, { view, dict: en as Dict, testid: "mh" }));
    return [...html.matchAll(/data-testid="mh-(withdrawn|disqualified)-([0-9a-f-]+)"/g)].map((m) => `${m[1]}:${m[2]}`);
  });
}
const WORDS = { withdrawn: "Withdrawn", disqualified: "Disqualified" } as const;

describe.runIf(HAS_DB)("X-SF-1: the hub marks the leaver (real producer, real consumer, every sport)", () => {
  it("premise: the registry is not empty (a sweep over nothing is a pass over nothing)", () => {
    expect(SPORTS.length).toBeGreaterThanOrEqual(10);
  });

  for (const sport of SPORTS) {
    it(`X-SF-1 ${sport}: withdraw -> chip; again -> unchanged; Reinstate -> gone; disqualify -> its own chip; Reinstate -> gone`, async () => {
      const r = await rig(sport, 4, { kind: "league", config: { legs: 1 } });
      const her = r.ids[1]!;

      // empty case: nobody has left - no chip on any row, and no row carries a status key
      let tables = await tablesOf(r);
      expect(tables, "premise: the league's one table").toHaveLength(1);
      expect(tables[0]!.rows.map((x) => x.entrantId).sort(), "premise: all four are listed").toEqual([...r.ids].sort());
      expect(tables[0]!.rows.some((x) => x.status !== undefined)).toBe(false);
      expect(paintedChips(tables)).toEqual([[]]);

      // withdraw -> exactly her row wears `withdrawn`
      await withdrawEntrantCascade(r.auth, her);
      tables = await tablesOf(r);
      expect(tables[0]!.rows.filter((x) => x.status !== undefined).map((x) => [x.entrantId, x.status])).toEqual([[her, "withdrawn"]]);
      expect(paintedChips(tables)).toEqual([[`withdrawn:${her}`]]);
      const html = renderToStaticMarkup(createElement(StandingsTableView, { view: tables[0]!, dict: en as Dict, testid: "mh" }));
      expect(html, "the chip's word is the page's").toMatch(new RegExp(`data-testid="mh-withdrawn-${her}"[^>]*>${WORDS.withdrawn}</span>`));

      // a second withdrawal of the same entrant is refused (B3 I-2: a departed entrant entering a door again changes nothing) - the chip stands
      await expect(withdrawEntrantCascade(r.auth, her)).rejects.toThrow(/already withdrawn/);
      expect(paintedChips(await tablesOf(r))).toEqual([[`withdrawn:${her}`]]);

      // Reinstate -> the chip is gone
      await patchEntrant(r.auth, her, { status: "confirmed" });
      tables = await tablesOf(r);
      expect(tables[0]!.rows.some((x) => x.status !== undefined), "after Reinstate no row carries a status").toBe(false);
      expect(paintedChips(tables)).toEqual([[]]);

      // disqualify -> its own chip, never the withdrawn one
      await withdrawEntrantCascade(r.auth, her, { as: "disqualified" });
      tables = await tablesOf(r);
      expect(paintedChips(tables)).toEqual([[`disqualified:${her}`]]);
      expect(tables[0]!.rows.find((x) => x.entrantId === her)!.status).toBe("disqualified");
      const dq = renderToStaticMarkup(createElement(StandingsTableView, { view: tables[0]!, dict: en as Dict, testid: "mh" }));
      expect(dq).toMatch(new RegExp(`data-testid="mh-disqualified-${her}"[^>]*>${WORDS.disqualified}</span>`));

      // and back again
      await patchEntrant(r.auth, her, { status: "confirmed" });
      expect(paintedChips(await tablesOf(r))).toEqual([[]]);
    }, 120_000);
  }

  it("X-SF-1 a two-pool group: the chip sits on her row in HER pool's table only, and the other pool prints none (badminton: pools are sport-blind)", async () => {
    const r = await rig("badminton", 8, { kind: "group", config: { legs: 1, pools: { count: 2 } } });
    const her = r.ids[0]!;
    // A pool's table has no rows until something in it is decided (the late-entry suite's own premise), so one line of each pool is
    // decided first: her pool's line is one of HERS (she wins it), the other pool's is any line. Pools are read from the stored fixtures.
    const lines = await sql<{ id: string; pool_id: string; home_entrant_id: string; away_entrant_id: string }[]>`
      select id, pool_id, home_entrant_id, away_entrant_id from fixtures where stage_id = ${r.stageId} order by round_no, seq_in_round, id`;
    // She plays two of her pool's three lines (and wins them) before she leaves: under RB5-W3 that is past half, so her results STAND and
    // her row stays in the table; an expunge (under half) removes her row's results and, in a pool, her row with them.
    const hers = lines.filter((l) => l.home_entrant_id === her || l.away_entrant_id === her);
    expect(hers, "premise: three lines of hers in a pool of four").toHaveLength(3);
    const otherPool = lines.find((l) => l.pool_id !== hers[0]!.pool_id)!;
    expect(new Set(lines.map((l) => l.pool_id)).size, "premise: the stored fixtures sit in two pools").toBe(2);
    for (const l of hers.slice(0, 2)) await post(r.auth, l.id, "core.forfeit", { by: l.home_entrant_id === her ? l.away_entrant_id : l.home_entrant_id, reason: "walkover" });
    await post(r.auth, otherPool.id, "core.forfeit", { by: otherPool.home_entrant_id, reason: "walkover" });
    const before = await tablesOf(r);
    expect(before, "premise: one table per pool").toHaveLength(2);
    expect(paintedChips(before)).toEqual([[], []]);
    await withdrawEntrantCascade(r.auth, her);
    const tables = await tablesOf(r);
    const holder = tables.findIndex((v) => v.rows.some((x) => x.entrantId === her));
    expect(holder, "premise: she is listed in one pool's table").toBeGreaterThanOrEqual(0);
    const painted = paintedChips(tables);
    expect(painted[holder]).toEqual([`withdrawn:${her}`]);
    expect(painted.filter((_, i) => i !== holder)).toEqual([[]]);
    expect(painted.flat(), "exactly one chip on the whole hub").toHaveLength(1);
  }, 120_000);
});

// Task 18 (#285, #288): a late player in a running Swiss is LISTED before any round seats her (0 points, "Joins round N"), the mark
// goes once she is paired, and a withdrawn player is drawn below every active one while the STORED table (what the pairing and the cut
// read) keeps its own order. Real producers: the organiser's Add (`createEntrants`, which stamps the late player's first round), Pair
// next (`generateStageFixtures`), the quick result and Withdraw; the consumer is the hub document the page serves.
describe.runIf(HAS_DB)("Task 18: a Swiss lists the late player and puts the withdrawn last (real producer, real consumer)", () => {
  async function swissAfterRoundOne() {
    const { auth } = await seedOrg("pro");
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "T18 " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
    const d = await createDivision(auth, comp.id, { name: "Open", slug: "o-" + randomUUID().slice(0, 6), sport_key: "badminton", variant_key: "bwf", config: {} });
    const es = await createEntrants(auth, d.id, Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `S${i + 1}`, seed: i + 1, members: [] })));
    const [stage] = await createStages(auth, d.id, { seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 3 }, progression: null });
    await startDivision(auth, d.id);
    await generateStageFixtures(auth, stage!.id); // Pair round 1: S1 v S3, S2 v S4
    const boards = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} and round_no = 1 order by seq_in_round`;
    for (const b of boards) {
      await scoreEvent(auth, b.id, { expected_seq: 0, type: "core.start", payload: {} });
      for (const seq of [1, 2]) await scoreEvent(auth, b.id, { expected_seq: seq, type: "badminton.game.summary", payload: { home: 21, away: 10 } });
    }
    const [{ slug: orgSlug }] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
    return { auth, d, stageId: stage!.id, ids: es.map((e) => e.id), orgSlug: orgSlug!, compSlug: comp.slug };
  }
  const hubTable = async (r: { orgSlug: string; compSlug: string }) => {
    const raw = await loadCompetitionHub(r.orgSlug, r.compSlug, new Date(), { uncached: true });
    expect(raw, "the hub document loads").not.toBeNull();
    const tables = CompetitionHubDoc.parse(raw).tables;
    expect(tables, "premise: the Swiss's one table").toHaveLength(1);
    return tables[0]!;
  };

  it("two players added during round 1 are listed on 0 points as 'Joins round 2' until Pair next seats them; then the mark is gone", async () => {
    const r = await swissAfterRoundOne();
    const late = await createEntrants(r.auth, r.d.id, ["L1", "L2"].map((n) => ({ kind: "individual" as const, display_name: n, members: [] })));
    const lateIds = late.map((e) => e.id);

    let table = await hubTable(r);
    const listed = table.rows.filter((x) => lateIds.includes(x.entrantId));
    expect(listed, "both late players have a row (counted)").toHaveLength(2);
    const pointsAt = table.columns.findIndex((c) => c.key === "points");
    expect(pointsAt, "premise: the table has a points column").toBeGreaterThanOrEqual(0);
    for (const row of listed) {
      expect([row.rank, row.cells[pointsAt]], "no place yet, 0 points").toEqual([null, "0"]);
      expect(row.markers?.map((m) => [m.kind, m.text]), "the words of the mark").toEqual([["joins", "Joins round 2"]]);
    }
    expect(table.rows.slice(-2).map((x) => x.entrantId).sort(), "listed after every ranked player").toEqual([...lateIds].sort());
    // the stored table - what the pairing reads - does not hold them
    const [stored] = await sql<{ rows: { entrantId: string }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId}`;
    expect(stored!.rows.map((x) => x.entrantId).sort(), "the stored table is the four who were seated").toEqual([...r.ids].sort());

    await generateStageFixtures(r.auth, r.stageId); // Pair round 2 seats everyone
    table = await hubTable(r);
    for (const id of lateIds) {
      const row = table.rows.find((x) => x.entrantId === id);
      expect(row, "still listed once paired").toBeDefined();
      expect(row!.markers?.some((m) => m.kind === "joins") ?? false, "the 'Joins round' mark is gone").toBe(false);
    }
  }, 120_000);

  it("a withdrawn player on 1 point is drawn below every active player; the stored table keeps her in her own place", async () => {
    const r = await swissAfterRoundOne();
    const [first] = await sql<{ rows: { entrantId: string; rank: number; points: number }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId}`;
    const winners = first!.rows.filter((x) => x.points > 0).sort((a, b) => a.rank - b.rank);
    expect(winners, "premise: two boards, two winners on 1 point").toHaveLength(2);
    const her = winners[0]!.entrantId; // the table's FIRST place, so putting her last is a visible move
    await withdrawEntrantCascade(r.auth, her);

    const table = await hubTable(r);
    expect(table.rows[table.rows.length - 1]!.entrantId, "she is last").toBe(her);
    expect(table.rows[table.rows.length - 1]!.status).toBe("withdrawn");
    expect(table.rows.slice(0, -1).some((x) => x.status !== undefined), "nobody above her has left").toBe(false);
    // one winner left on 1 point, then the two who lost round 1: level on everything, so they SHARE second ("=2") - and she, who is no
    // longer in the field, is not counted in that tie
    expect(table.rows.slice(0, -1).map((x) => [x.rank, x.tied === true]), "the active players' places close up from 1").toEqual([[1, false], [2, true], [2, true]]);
    const [after] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId}`;
    expect(after!.rows.find((x) => x.entrantId === her)!.rank, "the stored table still holds her at her own place").toBeLessThan(4);
  }, 120_000);
});
