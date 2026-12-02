// W6 app PR B, Task 16 fix wave A1 (item 2; the Task 14 model run's read of `publish.ts`): a stored VOID line (`isStoredVoidLine`: abandoned, no
// outcome, no seats) is no match - it holds no time, no court, no venue and no pin, and a quick Start's rolling times (doc 12 §1.A,
// `roundMinutes`) are not written across it. The sweep excluded only a BYE line (`byeLineSql`), which has no arm for a stored void line, and it
// wrote its round's time by round, so a double elimination's draw-dead line was dated at Start.
//
// EXPECTED values: the reference's `doubleElimDeadLines` (packages/reference, written from the rulebook by a separate hand) for the field size
// owes exactly which lines are void; the slot predicate is the app's one `holdsSlot` (time, court, venue or pin, lib/rebuild-slots.ts). Nothing
// typed from what the app stores. Real Postgres. Single sport (badminton): the sweep reads status, seats and rounds, no sport field.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { isByeLine, isStoredVoidLine } from "@/lib/bye-line";
import { holdsSlot } from "@/lib/rebuild-slots";
import { storedVoidLineSql } from "@/server/engine-db/system-bye-sql";
import { CreateStage } from "@/server/api-v1/schemas";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { putScheduleSettings, startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { createCourt, createVenue } from "../venues";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const dbDescribe = HAS_DB ? describe : describe.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Row {
  id: string;
  ext_key: string | null;
  round_no: number;
  status: string;
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_slot_label: unknown;
  away_slot_label: unknown;
  scheduled_at: Date | null;
  court_id: string | null;
  venue_id: string | null;
  schedule_locked: boolean;
}

const rowsOf = (stageId: string) =>
  sql<Row[]>`
    select id, ext_key, round_no, status, outcome, home_entrant_id, away_entrant_id, home_slot_label, away_slot_label, scheduled_at, court_id, venue_id, schedule_locked
      from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;

const ROUND_MINUTES = 45;

async function scene(n: number, opts: { generateFirst: boolean; beforeStart?: (s: { auth: AuthCtx; divisionId: string; stageId: string; courtId: string }) => Promise<void> }) {
  const { auth } = await seedOrg("pro");
  const slug = randomUUID().slice(0, 6);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "A1 void start " + slug, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + slug, sport_key: "badminton", variant_key: "bwf", config: {} });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `B${i + 1}`, seed: i + 1, members: [] })),
  );
  const [de] = await createStages(auth, division.id, CreateStage.parse({ seq: 1, kind: "double_elim", name: "Double", config: { bracketReset: true }, progression: null }));
  const venue = await createVenue(auth, { name: "Hall " + slug, sort: 0 });
  const court = await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] });
  await putScheduleSettings(auth, division.id, {
    config: { startAt: "2030-08-01T09:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts: [court.id], perEntrantMinRest: 0, blackouts: [], sessionWindows: [], roundMinutes: ROUND_MINUTES },
    tz: "UTC",
  });
  if (opts.generateFirst) await generateStageFixtures(auth, de!.id);
  await opts.beforeStart?.({ auth, divisionId: division.id, stageId: de!.id, courtId: court.id });
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: de!.id };
}

dbDescribe("W6 A1 item 2: a quick Start dates no stored void line of a double elimination", () => {
  // The reference owes the void lines for the drawn field: a line with TWO dead seats is no match at all (`dead: 2`; one dead seat is a bye). The sizes
  // it owes one for are 5 (one), 9 (three), 10 (two) and 11 (one); the others owe none, so a sweep over them would check nothing.
  for (const [n, generateFirst] of [[5, false], [5, true], [9, false], [10, false], [11, false]] as const) {
    it(`n=${n}${generateFirst ? " (generated before Start)" : ""}: every void line the rulebook owes holds NO slot, and every match line is dated (the positive pair)`, async () => {
      const owed = doubleElimDeadLines(n).filter((l) => l.dead === 2);
      expect(owed.length, "anti-vacuity: the reference owes this field a void line").toBeGreaterThan(0);
      const s = await scene(n, { generateFirst });
      const rows = await rowsOf(s.stageId);
      const voids = rows.filter(isStoredVoidLine);
      expect(voids.length, "the stored void lines are exactly the ones the reference owes").toBe(owed.length);
      const held = voids.filter(holdsSlot);
      expect(held.map((v) => v.ext_key), "no void line holds a time, a court, a venue or a pin").toEqual([]);
      // the positive pair: every line that is a match (neither void nor a bye line) is dated, so the exclusion is per line, not "the sweep did nothing"
      const matches = rows.filter((r) => !isStoredVoidLine(r) && !isByeLine(r));
      expect(matches.length, "anti-vacuity: the stage has matches").toBeGreaterThan(0);
      expect(matches.filter((r) => r.scheduled_at === null).map((r) => r.ext_key), "every match line got its round's rolling time").toEqual([]);
      // the rolling times step by `roundMinutes` between the rounds that HAVE a match: a round holding only void and bye lines is no round to time,
      // so it must not take a step either (counting it would leave a gap of one `roundMinutes` after it)
      const times = [...new Set(matches.map((r) => r.scheduled_at!.getTime()))].sort((a, b) => a - b);
      const steps = times.slice(1).map((t, i) => (t - times[i]!) / 60_000);
      expect(steps.length, "anti-vacuity: the stage has several timed rounds").toBeGreaterThan(2);
      expect(steps.filter((m) => m !== ROUND_MINUTES), "every timed round follows the previous one by exactly roundMinutes").toEqual([]);
    }, 300_000);
  }

  it("a frozen, fully placed double elimination still starts: its unplaced void line owes the rolling sweep nothing", async () => {
    // Starting an already-built frozen board is the intended path (the sweep refuses a frozen board only when it has something to write). Every match
    // line holds its slot; the void line holds none - it never may - so counting its round as one still to time would refuse the Start with SCHEDULE_LOCKED.
    const placed: string[] = [];
    const s = await scene(5, {
      generateFirst: true,
      beforeStart: async ({ divisionId, stageId, courtId }) => {
        const rows = await rowsOf(stageId);
        const matches = rows.filter((r) => !isStoredVoidLine(r) && !isByeLine(r) && r.status === "scheduled");
        for (const [i, r] of matches.entries()) {
          await sql`update fixtures set scheduled_at = ${new Date(Date.parse("2030-08-01T09:00:00.000Z") + i * 45 * 60_000).toISOString()}, court_id = ${courtId} where id = ${r.id}`;
          placed.push(r.id);
        }
        await sql`update divisions set schedule_locked = true where id = ${divisionId}`;
      },
    });
    expect(placed.length, "anti-vacuity: the match lines were placed before the freeze").toBeGreaterThan(0);
    const rows = await rowsOf(s.stageId);
    const voids = rows.filter(isStoredVoidLine);
    expect(voids.length, "premise: the field of five owes one void line").toBe(1);
    expect(voids.filter(holdsSlot), "the void line still holds nothing").toEqual([]);
  }, 300_000);
});

// The sweep's exclusion is `storedVoidLineSql`, the SQL twin of `isStoredVoidLine` (lib/bye-line.ts). Start can only meet a real void line (no seat on either
// side), so the arms for a SEATED side are reached by no Start; the whole shape is checked here instead, against the TS twin, over every combination of
// status, outcome and seat: a line holding ONE seat (a bye's shape, or a lone finalist) is never void, whichever side it holds. Expected values are the TS
// twin's own reading (an independent statement of the same shape), and the one combination that is void is named, not derived.
dbDescribe("W6 A1 item 2 (fix round 1, M10): storedVoidLineSql agrees with isStoredVoidLine on every combination of status, outcome and seat", () => {
  const SEAT = "00000000-0000-4000-8000-0000000000aa";
  const evaluate = async (status: string, outcome: object | null, home: string | null, away: string | null): Promise<boolean> => {
    const [row] = await sql<{ v: boolean }[]>`
      select ${storedVoidLineSql(sql, "t")} as v
        from (select ${status}::text as status, ${outcome === null ? null : sql.json(outcome as never)}::jsonb as outcome, ${home}::uuid as home_entrant_id, ${away}::uuid as away_entrant_id) t`;
    return row!.v;
  };
  it("a line is void only when abandoned, with no outcome and no seat on EITHER side - the home-only and away-only shapes are not", async () => {
    let checked = 0;
    const voids: string[] = [];
    for (const status of ["abandoned", "scheduled", "cancelled", "decided"]) {
      for (const outcome of [null, { kind: "win", winner: SEAT }]) {
        for (const home of [null, SEAT]) {
          for (const away of [null, SEAT]) {
            const want = isStoredVoidLine({ status, outcome, home_entrant_id: home, away_entrant_id: away });
            const got = await evaluate(status, outcome, home, away);
            const label = `${status} / outcome ${outcome === null ? "none" : "win"} / home ${home === null ? "empty" : "seated"} / away ${away === null ? "empty" : "seated"}`;
            expect(got, label).toBe(want);
            if (got) voids.push(label);
            checked++;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: every combination was asked").toBe(4 * 2 * 2 * 2);
    expect(voids, "exactly one combination is void: abandoned, no outcome, nobody seated").toEqual(["abandoned / outcome none / home empty / away empty"]);
  });
});

// The sweep writes a round's time across the round, so the one `unplayed` predicate sits in the SELECT (which rounds exist) and again in the UPDATE (which lines
// of a round). The UPDATE's copy is defence in depth: no draw puts a void line in a round that also holds a match, so on a real field the select alone keeps the
// void line undated. That is read from the rulebook's oracle, not assumed: for every field size in range, a void line sits in the losers' first round (its seats
// are two first-round losers' byes) and every other line of that round is dead too.
describe("W6 A1 item 2: a void line never shares its round with a match (why the select's exclusion is the one the data sees)", () => {
  it("fields of 5 to 40: the losers' first round holds a void line only when it holds no match", () => {
    let withVoid = 0;
    for (let n = 5; n <= 40; n++) {
      let frame = 2;
      while (frame < n) frame *= 2;
      const firstRound = doubleElimDeadLines(n).filter((l) => l.round === 1);
      if (!firstRound.some((l) => l.dead === 2)) continue;
      withVoid++;
      expect(firstRound.length, `n=${n}: every line of the losers' first round has a dead seat, so none is a match`).toBe(frame / 4);
    }
    expect(withVoid, "anti-vacuity: the sizes that owe a void line were read").toBeGreaterThan(5);
  });
});
