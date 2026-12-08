// W7a app PR B, defect round-order (progress.md "Ruling: round order"): Auto-schedule places americano and mexicano round
// N+1 no earlier than the END of round N's slot. Players play round after round, and a mexicano round N+1 is drawn from
// round N's table, so a round placed before the previous one has finished is a board nobody can play. Found in the Task 14
// walkthrough (americano-night, 25-minute slots + a 5-minute gap): round 1 at 11:00, round 2 at 12:00, round 3 at 11:30,
// round 4 at 10:00.
//
// Driven through the REAL Auto-schedule (`autoSchedule` BUILD + `applySchedule`, the Schedule tab's button), then read back
// from Postgres. The verdict for every round r >= 2: its EARLIEST start is no earlier than round r-1's LATEST end (start +
// the division's match minutes). Every case counts the rounds it checked, and zero checked is a failure.
//
// EXPECTED VALUES: the slot and gap are americano-night's own `scheduleDefaults` (the template file); the row counts are
// the engine's own draw (`generateAmericano`); the round-order rule is the ruling above. Nothing is read off the code under
// test.
//
// single-sport: generic - placement reads the stage kind, round_no, the slot columns and the division's settings, never a
// sport field (template-placement-sweep.test.ts sweeps every offered sport through the same placement).
//
// differential: today (before the fix) the americano stage kind is outside the scheduler's round sequences
// (schedule/rounds.ts ROUND_SEQUENCE_STAGE_KINDS), so its round_no reaches no placer and the rounds land in any order.
import { afterAll, describe, expect, it } from "vitest";
import { EngineError } from "@seazn/engine/core";
import { generateAmericano, type HardConstraint } from "@seazn/engine/scheduling";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { ScheduleConflict } from "@/server/api-v1/schemas";
import night from "@/server/templates/catalog/americano-night.json";
import { createEntrants } from "../entrants";
import { applySchedule, autoSchedule, moveFixture, putScheduleSettings, startDivision, validateSchedule } from "../schedule";
import { drawNextMexicanoRound } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { createCourt, createVenue } from "../venues";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const STAGE = night.divisions[0]!.stages[0]!;
/** americano-night's own slot and gap (ruling 329): 25-minute matches, a 5-minute gap. */
const MATCH_MINUTES = STAGE.scheduleDefaults.matchMinutes;
const GAP_MINUTES = STAGE.scheduleDefaults.gapMinutes;
const MIN = 60_000;
const START = "2030-08-01T09:00:00.000Z";

interface Row {
  id: string;
  round_no: number;
  scheduled_at: Date | null;
  court_id: string | null;
}

const rowsOf = (stageId: string) =>
  sql<Row[]>`select id, round_no, scheduled_at, court_id from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;

/** The engine's own americano draw size: rows for `n` players at `courts` courts over `rounds` rounds. */
const engineRows = (n: number, courts: number, rounds: number): number =>
  generateAmericano(Array.from({ length: n }, (_, i) => `p${i + 1}`), { courtCount: courts, rounds, drawSeed: 1 }).reduce((s, r) => s + r.matches.length, 0);

/** A venue with `n` courts and the division's settings: americano-night's slot and gap, those courts, a fixed start day.
 *  `hard` adds durable hard rules (with a window of `endAt`, and a loose whole-division cap so the auto pass's default day
 *  spread - applied only when an end date is set and no division cap is - stays out of the way). */
async function seatCourts(r: TruthRig, n: number, opts: { hard?: HardConstraint[]; endAt?: string } = {}): Promise<string[]> {
  const venue = await createVenue(r.auth, { name: "Club", sort: 0 });
  const courts: string[] = [];
  for (let i = 0; i < n; i++) courts.push((await createCourt(r.auth, venue.id, { name: `Court ${i + 1}`, sort: i, tags: [] })).id);
  await putScheduleSettings(r.auth, r.divisionId, {
    config: {
      startAt: START,
      ...(opts.endAt !== undefined ? { endAt: opts.endAt } : {}),
      matchMinutes: MATCH_MINUTES,
      gapMinutes: GAP_MINUTES,
      courts,
      perEntrantMinRest: 0,
      blackouts: [],
      sessionWindows: [],
      ...(opts.hard !== undefined
        ? {
            constraints: {
              noBackToBack: false,
              startWindows: [],
              fieldFairness: "off" as const,
              parallelism: "mixed" as const,
              crossPersonClash: "warn" as const,
              hard: [{ type: "max_fixtures_per_day" as const, count: 1000, scope: { kind: "division" as const, divisionId: r.divisionId } }, ...opts.hard],
            },
          }
        : {}),
    },
    tz: "UTC",
  });
  return courts;
}

/** The Schedule tab's Auto-schedule: BUILD, then apply what it proposed. */
async function autoPlace(auth: AuthCtx, stageId: string): Promise<void> {
  const build = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: build.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
}

/**
 * The verdict: every row holds a time and a court, and each round's earliest start is at or after the previous round's
 * latest end. Returns the rounds checked (round 2 onward) and the breaches, one line each.
 */
function roundOrder(rows: readonly Row[], label: string): { checked: number; breaches: string[] } {
  const breaches: string[] = [];
  for (const r of rows) if (r.scheduled_at === null || r.court_id === null) breaches.push(`${label} ${r.id} round ${r.round_no}: no time or no court`);
  const rounds = [...new Set(rows.map((r) => r.round_no))].sort((a, b) => a - b);
  let checked = 0;
  for (let i = 1; i < rounds.length; i++) {
    const prev = rows.filter((r) => r.round_no === rounds[i - 1] && r.scheduled_at !== null);
    const cur = rows.filter((r) => r.round_no === rounds[i] && r.scheduled_at !== null);
    const prevEnd = Math.max(...prev.map((r) => r.scheduled_at!.getTime() + MATCH_MINUTES * MIN));
    const curStart = Math.min(...cur.map((r) => r.scheduled_at!.getTime()));
    checked++;
    if (curStart < prevEnd) {
      breaches.push(
        `${label}: round ${rounds[i]} starts ${new Date(curStart).toISOString().slice(11, 16)} before round ${rounds[i - 1]} ends ${new Date(prevEnd).toISOString().slice(11, 16)}`,
      );
    }
  }
  if (breaches.length > 0) console.info(breaches.join("\n"));
  return { checked, breaches };
}

/** Each round's slots as `HH:MM@court-index` (court index in the venue's order), for the log a reader compares by eye. */
function layout(rows: readonly Row[], courts: readonly string[]): string {
  const rounds = [...new Set(rows.map((r) => r.round_no))].sort((a, b) => a - b);
  return rounds
    .map((n) => `r${n} ` + rows.filter((r) => r.round_no === n).map((r) => `${r.scheduled_at?.toISOString().slice(11, 16) ?? "--:--"}@c${courts.indexOf(r.court_id ?? "") + 1}`).join(","))
    .join(" | ");
}

describe("americano and mexicano rounds keep their order on the timetable (ruling: round order)", () => {
  it("RB7-A9 premise: americano-night declares the slot and gap this file places with", () => {
    expect([MATCH_MINUTES, GAP_MINUTES], "25-minute slots and a 5-minute gap (ruling 329)").toEqual([25, 5]);
  });

  // 12 players: three courts seat all twelve (c* = 3); two courts seat eight and four sit out, and a sit-out quartet can fill
  // a free court early - so two courts are drawn on a two-court venue AND on a three-court venue. The last row draws three
  // courts on a two-court venue (m-2).
  const AMERICANO_CASES = [
    { players: 12, courtCount: 3, venueCourts: 3, rounds: 11 },
    { players: 12, courtCount: 2, venueCourts: 2, rounds: 11 },
    { players: 12, courtCount: 2, venueCourts: 3, rounds: 11 },
    // More matches a round than courts (3 on 2): a round runs in two waves, and its last wave gates the next round. No
    // deadlock (every row placed) and no breach.
    { players: 12, courtCount: 3, venueCourts: 2, rounds: 11 },
  ] as const;

  it.skipIf(!HAS_DB)("RB7-A9 americano: Auto-schedule places round N+1 no earlier than round N's slot ends (12 players; 3 and 2 courts; 11 rounds)", async () => {
    const tally = { cases: 0, rounds: 0, rows: 0 };
    const breaches: string[] = [];
    for (const c of AMERICANO_CASES) {
      const label = `americano n=${c.players} c=${c.courtCount} venue=${c.venueCourts}`;
      const r = await truthRig({ mode: "americano", players: c.players, rounds: c.rounds, stageConfig: { courtCount: c.courtCount }, start: false });
      await seatCourts(r, c.venueCourts);
      await autoPlace(r.auth, r.stageId);
      const rows = await rowsOf(r.stageId);
      expect(rows.length, `${label}: rows = the engine's own draw`).toBe(engineRows(c.players, c.courtCount, c.rounds));
      expect(new Set(rows.map((x) => x.round_no)).size, `${label}: every round drawn`).toBe(c.rounds);
      const v = roundOrder(rows, label);
      expect(v.checked, `${label}: rounds checked`).toBe(c.rounds - 1);
      breaches.push(...v.breaches);
      tally.cases++;
      tally.rounds += v.checked;
      tally.rows += rows.length;
    }
    expect(tally.cases, "anti-vacuity: cases run").toBe(AMERICANO_CASES.length);
    expect(tally.rounds, "anti-vacuity: rounds checked").toBe(AMERICANO_CASES.reduce((s, c) => s + c.rounds - 1, 0));
    expect(breaches, "every round after the previous round's end").toEqual([]);
    console.info(`round order americano: ${tally.cases} cases, ${tally.rounds} rounds checked, ${tally.rows} rows`);
  }, 600_000);

  const MEXICANO_CASES = [
    { players: 12, courtCount: 3, venueCourts: 3, presses: 4 },
    { players: 12, courtCount: 2, venueCourts: 3, presses: 4 },
  ] as const;

  it.skipIf(!HAS_DB)("RB7-M9 mexicano: each press's round is placed no earlier than the previous round's slot ends; the played rounds keep their slots", async () => {
    const tally = { cases: 0, rounds: 0, kept: 0 };
    const breaches: string[] = [];
    for (const c of MEXICANO_CASES) {
      const label = `mexicano n=${c.players} c=${c.courtCount} venue=${c.venueCourts}`;
      const r = await truthRig({ mode: "mexicano", players: c.players, stageConfig: { courtCount: c.courtCount }, start: false });
      await seatCourts(r, c.venueCourts);
      await autoPlace(r.auth, r.stageId); // press 1 is Generate: round 1 only
      await startDivision(r.auth, r.divisionId);
      for (let press = 2; press <= c.presses; press++) {
        expect(await playRoundGeneric(r, press - 1), `${label}: round ${press - 1} played`).toBeGreaterThan(0);
        const before = new Map((await rowsOf(r.stageId)).map((x) => [x.id, `${x.scheduled_at?.toISOString()}|${x.court_id}`]));
        expect((await drawNextMexicanoRound(r.auth, r.stageId)).created, `${label}: round ${press} drawn`).toBeGreaterThan(0);
        await autoPlace(r.auth, r.stageId);
        const rows = await rowsOf(r.stageId);
        for (const x of rows.filter((y) => before.has(y.id))) {
          expect(`${x.scheduled_at?.toISOString()}|${x.court_id}`, `${label}: a played row keeps its slot after press ${press}`).toBe(before.get(x.id));
          tally.kept++;
        }
      }
      const rows = await rowsOf(r.stageId);
      expect(new Set(rows.map((x) => x.round_no)).size, `${label}: one round a press`).toBe(c.presses);
      const v = roundOrder(rows, label);
      expect(v.checked, `${label}: rounds checked`).toBe(c.presses - 1);
      breaches.push(...v.breaches);
      tally.cases++;
      tally.rounds += v.checked;
    }
    expect(tally.cases, "anti-vacuity: cases run").toBe(MEXICANO_CASES.length);
    expect(tally.rounds, "anti-vacuity: rounds checked").toBe(MEXICANO_CASES.reduce((s, c) => s + c.presses - 1, 0));
    expect(tally.kept, "anti-vacuity: played rows checked for their slot").toBeGreaterThan(0);
    expect(breaches, "every round after the previous round's end").toEqual([]);
    console.info(`round order mexicano: ${tally.cases} cases, ${tally.rounds} rounds checked, ${tally.kept} played rows kept`);
  }, 600_000);

  // A late arrival redraws the unstarted rounds IN PLACE (Task 8): updated rows keep their slots, inserted rows are unslotted,
  // and a second Auto-schedule places them. With 7 players a two-court draw seats one court a round; the eighth fills the
  // second. The inserted rows must keep the round order too.
  //
  // What the second Auto-schedule does NOT promise is that an updated row keeps its slot: it is a BUILD over every unplayed
  // row (template-placement-sweep.test.ts RB7-A9 says so), and here it cannot. Before the join a round holds one court, so
  // round 2 may start on the idle court the moment round 1 ends (09:25); after the join round 2 fills both courts, and the
  // court round 1 used is free only after its 5-minute gap (09:30). Keeping round 2's row at 09:25 would end round 2 at 09:55
  // and push round 3 off its kept 09:50 - the round order and every kept slot cannot all hold. The kept slot is asserted at
  // the redraw, and the order after the second Auto-schedule.
  it.skipIf(!HAS_DB)("RB7-A9 americano: after a late-join redraw (kept rows on their slots), the second Auto-schedule places the inserted rows and keeps the rounds in order", async () => {
    const ROUNDS = 7;
    const r = await truthRig({ mode: "americano", players: 7, rounds: ROUNDS, stageConfig: { courtCount: 2 }, start: false });
    const courts = await seatCourts(r, 2);
    await autoPlace(r.auth, r.stageId);
    const placed = await rowsOf(r.stageId);
    expect(placed.length, "seven players: the engine's one court a round").toBe(engineRows(7, 2, ROUNDS));
    const first = roundOrder(placed, "before the join");
    expect(first.checked, "rounds checked before the join").toBe(ROUNDS - 1);
    expect(first.breaches, "in order before the join").toEqual([]);

    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Late eighth"}, ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late eighth", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never);
    const redrawn = await rowsOf(r.stageId);
    expect(redrawn.length, "the redraw holds the engine's rows for eight").toBe(engineRows(8, 2, ROUNDS));
    const was = new Map(placed.map((x) => [x.id, x]));
    const inserted = redrawn.filter((x) => !was.has(x.id));
    expect(inserted.length, "inserted rows = the engine's difference").toBe(engineRows(8, 2, ROUNDS) - engineRows(7, 2, ROUNDS));
    for (const x of inserted) expect([x.scheduled_at, x.court_id], `${x.id}: inserted unslotted`).toEqual([null, null]);
    let keptAtRedraw = 0;
    for (const x of redrawn.filter((y) => was.has(y.id))) {
      expect(`${x.scheduled_at?.toISOString()}|${x.court_id}`, `${x.id}: the redraw keeps an updated row's slot`).toBe(`${was.get(x.id)!.scheduled_at?.toISOString()}|${was.get(x.id)!.court_id}`);
      keptAtRedraw++;
    }
    expect(keptAtRedraw, "anti-vacuity: updated rows checked at the redraw").toBe(engineRows(7, 2, ROUNDS));

    await autoPlace(r.auth, r.stageId); // the second Auto-schedule
    const final = await rowsOf(r.stageId);
    const v = roundOrder(final, "after the join");
    expect(v.checked, "rounds checked after the join").toBe(ROUNDS - 1);
    expect(v.breaches, "in order after the join").toEqual([]);
    expect(final.map((x) => x.id).sort(), "the second Auto-schedule keeps the same rows").toEqual(redrawn.map((x) => x.id).sort());
    const placedInserted = final.filter((x) => !was.has(x.id) && x.scheduled_at !== null && x.court_id !== null).length;
    expect(placedInserted, "every inserted row placed").toBe(inserted.length);
    const moved = final.filter((x) => was.has(x.id) && x.scheduled_at?.getTime() !== was.get(x.id)!.scheduled_at?.getTime()).length;
    console.info(`round order late join: ${v.checked} rounds checked, ${keptAtRedraw} kept at the redraw, ${placedInserted} inserted placed, ${moved} updated rows re-timed by the BUILD`);
    console.info(`late join before: ${layout(placed, courts)}`);
    console.info(`late join after:  ${layout(final, courts)}`);
  }, 600_000);

  // The other half of "keep the existing rows' slots": a row that has STARTED or been SCORED is never re-timed by a later BUILD. A
  // late arrival after round 2 is played redraws rounds 3-7 only (Task 8); the second Auto-schedule places the inserted rows,
  // keeps the rounds in order, and leaves every played row of rounds 1-2 on its exact slot (time AND court).
  it.skipIf(!HAS_DB)("RB7-A9 americano: a late join after round 2 is played - the second Auto-schedule never re-times a played row and keeps the rounds in order", async () => {
    const ROUNDS = 7;
    const PLAYED = 2;
    const r = await truthRig({ mode: "americano", players: 7, rounds: ROUNDS, stageConfig: { courtCount: 2 }, start: false });
    const courts = await seatCourts(r, 2);
    await autoPlace(r.auth, r.stageId);
    await startDivision(r.auth, r.divisionId);
    for (let n = 1; n <= PLAYED; n++) expect(await playRoundGeneric(r, n), `round ${n} played`).toBe(1);
    const played = (await rowsOf(r.stageId)).filter((x) => x.round_no <= PLAYED);
    const status = await sql<{ id: string; status: string }[]>`select id, status from fixtures where id in ${sql(played.map((x) => x.id))}`;
    expect(status.length, "premise: rounds 1-2 read back").toBe(PLAYED);
    for (const x of status) expect(["decided", "finalized"], `premise: ${x.id} is played (status ${x.status})`).toContain(x.status);

    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${r.auth.orgId}, ${"Late eighth"}, ${sql.json({})}) returning id`;
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Late eighth", members: [{ person_id: p!.id, is_captain: false, roles: [] }] }] as never);
    const redrawn = await rowsOf(r.stageId);
    const inserted = redrawn.filter((x) => x.scheduled_at === null);
    expect(inserted.length, "the redraw inserted a second court in each unplayed round").toBe(ROUNDS - PLAYED);
    expect(inserted.every((x) => x.round_no > PLAYED), "no row inserted into a played round").toBe(true);

    await autoPlace(r.auth, r.stageId); // the second Auto-schedule
    const final = await rowsOf(r.stageId);
    let kept = 0;
    for (const x of played) {
      const now = final.find((y) => y.id === x.id)!;
      expect(`${now.scheduled_at?.toISOString()}|${now.court_id}`, `${x.id} (round ${x.round_no}, played): never re-timed`).toBe(`${x.scheduled_at?.toISOString()}|${x.court_id}`);
      kept++;
    }
    expect(kept, "anti-vacuity: played rows checked").toBe(PLAYED);
    expect(final.filter((x) => x.scheduled_at === null || x.court_id === null), "every row placed").toEqual([]);
    const v = roundOrder(final, "late join after round 2");
    expect(v.checked, "rounds checked").toBe(ROUNDS - 1);
    expect(v.breaches, "in order").toEqual([]);
    console.info(`late join after round ${PLAYED}: ${kept} played rows kept, ${v.checked} rounds checked; ${layout(final, courts)}`);
  }, 600_000);

  // R27 "after a withdrawal" (T15 F13a, round-order m-6): a leave after round 2 redraws rounds 3-7 for seven players - one court a round, so
  // each round's second row is gone and a court stands free beside every round: room for a later round to be placed early.
  it.skipIf(!HAS_DB)("RB7-A9 americano: after a withdrawal's redraw the next Auto-schedule keeps the rounds in order and never re-times a played row", async () => {
    const ROUNDS = 7;
    const PLAYED = 2;
    const r = await truthRig({ mode: "americano", players: 8, rounds: ROUNDS, stageConfig: { courtCount: 2 }, start: false });
    const courts = await seatCourts(r, 2);
    await autoPlace(r.auth, r.stageId);
    await startDivision(r.auth, r.divisionId);
    for (let n = 1; n <= PLAYED; n++) expect(await playRoundGeneric(r, n), `round ${n} played`).toBe(2);
    const played = (await rowsOf(r.stageId)).filter((x) => x.round_no <= PLAYED);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    const redrawn = await rowsOf(r.stageId);
    expect(redrawn.length, "rounds 3-7 hold the engine's rows for seven").toBe(played.length + engineRows(7, 2, ROUNDS - PLAYED));

    await autoPlace(r.auth, r.stageId);
    const final = await rowsOf(r.stageId);
    let kept = 0;
    for (const x of played) {
      const now = final.find((y) => y.id === x.id)!;
      expect(`${now.scheduled_at?.toISOString()}|${now.court_id}`, `${x.id} (round ${x.round_no}, played): never re-timed`).toBe(`${x.scheduled_at?.toISOString()}|${x.court_id}`);
      kept++;
    }
    expect(kept, "anti-vacuity: played rows checked").toBe(2 * PLAYED);
    const v = roundOrder(final, "after the withdrawal");
    expect(v.checked, "rounds checked").toBe(ROUNDS - 1);
    expect(v.breaches, "in order, every row placed").toEqual([]);
    console.info(`round order after a withdrawal: ${v.checked} rounds checked; ${layout(final, courts)}`);
  }, 600_000);

  // The smallest session (T15 F13a): one round has no round before it. Three matches on one court run one after the other from the start:
  // each slot is the match (25) and the gap (5), so the end barrier holds nothing back inside a round.
  it.skipIf(!HAS_DB)("RB7-A9 americano: a one-round session is placed whole - three matches on one court at 09:00, 09:30, 10:00", async () => {
    const r = await truthRig({ mode: "americano", players: 12, rounds: 1, stageConfig: { courtCount: 3 }, start: false });
    await seatCourts(r, 1);
    await autoPlace(r.auth, r.stageId);
    const rows = await rowsOf(r.stageId);
    expect(rows.length, "rows = the engine's own draw").toBe(engineRows(12, 3, 1));
    expect(rows.map((x) => x.scheduled_at?.toISOString().slice(11, 16)).sort()).toEqual(["09:00", "09:30", "10:00"]);
    expect(roundOrder(rows, "one round"), "no earlier round to check").toEqual({ checked: 0, breaches: [] });
  }, 600_000);

  // Fix round 1, I-1: the round order must not bring Swiss's rounds-per-day cap with it. A Swiss round seats every player
  // once, so there "rounds a day" IS "matches a player a day"; an americano with sit-outs is not (12 players on 2 courts: 4 sit
  // out each round). An every_person cap of `cap` matches a day must stay a per-PERSON cap: all 11 rounds fit one evening.
  it.skipIf(!HAS_DB)("RB7-A9 americano: an every_person cap of 8 matches a day stays per person - 12 players, 2 courts, 11 rounds all on one day", async () => {
    const PLAYERS = 12;
    const COURTS = 2;
    const ROUNDS = 11;
    // The case's own arithmetic (rulebook RB7-B1: nobody sits twice before everyone has sat once, so matches per person are
    // within one of each other): seats = R x 4c, and the most any person plays is ceil(seats / n).
    const seats = ROUNDS * 4 * COURTS;
    const cap = Math.ceil(seats / PLAYERS);
    expect([seats, cap], "88 seats over 12 players: at most 8 matches each").toEqual([88, 8]);
    expect(cap, "premise: a rounds-per-day reading of the cap would split the night").toBeLessThan(ROUNDS);
    const r = await truthRig({ mode: "americano", players: PLAYERS, rounds: ROUNDS, stageConfig: { courtCount: COURTS }, start: false });
    await seatCourts(r, COURTS, { endAt: "2030-08-04T23:00:00.000Z", hard: [{ type: "max_fixtures_per_day", count: cap, scope: { kind: "every_person" } }] });
    await autoPlace(r.auth, r.stageId);
    const rows = await rowsOf(r.stageId);
    expect(rows.length, "rows = the engine's own draw").toBe(engineRows(PLAYERS, COURTS, ROUNDS));
    expect(rows.filter((x) => x.scheduled_at === null || x.court_id === null), "every row placed").toEqual([]);
    const days = [...new Set(rows.map((x) => x.scheduled_at!.toISOString().slice(0, 10)))];
    expect(days, "all 11 rounds on one day").toEqual([START.slice(0, 10)]);
    const perPerson = new Map<string, number>();
    for (const f of await fixturesOf(r.stageId)) for (const p of f.people) perPerson.set(p, (perPerson.get(p) ?? 0) + 1);
    expect(perPerson.size, "anti-vacuity: every player counted").toBe(PLAYERS);
    expect(Math.max(...perPerson.values()), "no person over the cap").toBeLessThanOrEqual(cap);
    const v = roundOrder(rows, "cap 8");
    expect(v.checked, "rounds checked").toBe(ROUNDS - 1);
    expect(v.breaches, "in order").toEqual([]);
  }, 600_000);

  // Fix round 1, m-3: the move and validate producers reach an americano stage through the same seam. A drag of a round's court
  // to before the previous round has ended is refused by name; a board already out of order is flagged on validate.
  it.skipIf(!HAS_DB)("RB7-A9 americano: a move before the previous round ends is refused SCHEDULE_CONFLICT / round_order_end; validate flags an out-of-order board", async () => {
    const ROUNDS = 3;
    const r = await truthRig({ mode: "americano", players: 12, rounds: ROUNDS, stageConfig: { courtCount: 2 }, start: false });
    const courts = await seatCourts(r, 3);
    await autoPlace(r.auth, r.stageId);
    const rows = await rowsOf(r.stageId);
    expect(roundOrder(rows, "placed").breaches, "premise: placed in order").toEqual([]);
    const r1 = rows.filter((x) => x.round_no === 1);
    const r1LastStart = Math.max(...r1.map((x) => x.scheduled_at!.getTime()));
    const r1End = Math.max(...r1.map((x) => x.scheduled_at!.getTime() + MATCH_MINUTES * MIN));
    const target = rows.find((x) => x.round_no === 2)!;
    // Round 1's last start: a start floor alone would allow it, the end barrier does not.
    expect(r1LastStart, "premise: the target time is before round 1 ends").toBeLessThan(r1End);
    const free = courts.find((c) => !r1.some((x) => x.court_id === c)) ?? courts[2]!;
    const err = await moveFixture(r.auth, target.id, { scheduled_at: new Date(r1LastStart).toISOString(), court_id: free }).catch((e: unknown) => e);
    expect(EngineError.is(err, "SCHEDULE_CONFLICT"), "the move is refused").toBe(true);
    const named = ((err as EngineError).data as { conflicts: ScheduleConflict[] }).conflicts.filter((c) => c.details?.kind === "round_order_end" && c.fixture_id === target.id);
    expect(named.length, "the refusal names the end barrier on the moved court").toBeGreaterThan(0);
    expect(named[0]!.details).toMatchObject({ round_no: 2, other_round_no: 1 });
    const [kept] = await sql<{ scheduled_at: Date }[]>`select scheduled_at from fixtures where id = ${target.id}`;
    expect(kept!.scheduled_at.toISOString(), "nothing was written").toBe(target.scheduled_at!.toISOString());

    expect((await validateSchedule(r.auth, r.divisionId)).conflicts.filter((c) => c.details?.kind === "round_order_end"), "the placed board is clean").toEqual([]);
    // Out of order by a write the move gate never saw: round 3's first court at round 1's start, on round 1's... free court.
    const r3 = rows.find((x) => x.round_no === 3)!;
    await sql`update fixtures set scheduled_at = ${new Date(r1[0]!.scheduled_at!.getTime()).toISOString()}, court_id = ${free} where id = ${r3.id}`;
    const flagged = (await validateSchedule(r.auth, r.divisionId)).conflicts.filter((c) => c.details?.kind === "round_order_end" && c.fixture_id === r3.id);
    expect(flagged.length, "validate flags the out-of-order board").toBeGreaterThan(0);
  }, 600_000);
});
