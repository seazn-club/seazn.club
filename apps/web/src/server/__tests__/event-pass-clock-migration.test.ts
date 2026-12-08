// Section 2 of the Event Pass migration, the pass clock (plan 2026-12-06 Task C2; owner ruling I1, refined), through the shared migration
// harness: a scratch schema migrated by the real Flyway to the migration before it, seeded with every kind of pass a database can hold, then
// taken through it. The file is found by its NAME SUFFIX, never by its number.
//
// What is held: a pass that applies today and whose competition has been played starts its clock at the migration; one that has not been played
// waits for its first match; for both the 90-day stop counts from the migration and never from the purchase; a pass that had already ended
// stays ended. A withdrawal alone, a match nobody came to, one abandoned before it started, one a withdrawal took out, and one
// started and taken back, are not play.
//
// Expected values: the design's 30 and 90 days (§4), typed here. The migration's own instant is bracketed by the database clock read just
// before and just after it, and every answer is asked a day from the boundary, so no millisecond decides a test.
// Second call: the data step, taken from the file's own text and run again, changes no row. Empty case: a database with no pass. Another sport: N/A (the event type is the input, and the app suite sweeps every sport's).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const MIGRATION_SUFFIX = "__event_pass_clock_and_credits.sql";
/** Design §4. */
const DESIGN = { windowDays: 30, stopDays: 90 } as const;
const DAY = 86_400_000;

interface Event {
  type: string;
  payload?: Record<string, unknown>;
  /** The index of the event this one takes back. */
  voids?: number;
}
interface Seed {
  /** Days before the migration the pass was bought. */
  boughtDaysAgo: number;
  status?: string;
  /** Days from today to the competition's end date. */
  endsInDays?: number;
  events?: Event[];
}
/** What the rule before this file said of each row is in the comment beside it (V343: ended when completed, archived or 7 days past its end). */
const SEEDS = {
  played: { boughtDaysAgo: 80, events: [{ type: "core.start" }, { type: "badminton.rally" }] }, // applied
  unplayed: { boughtDaysAgo: 3 }, // applied
  oldUnplayed: { boughtDaysAgo: 120 }, // applied: the old rule never looked at the purchase date
  withdrawalOnly: { boughtDaysAgo: 5, events: [{ type: "core.forfeit", payload: { by: "x", reason: "withdrew" } }] }, // applied
  doubleWalkover: { boughtDaysAgo: 5, events: [{ type: "core.forfeit", payload: { by: "both", reason: "walkover" } }] }, // applied
  abandonedUnstarted: { boughtDaysAgo: 5, events: [{ type: "core.abandon", payload: { reason: "rain" } }] }, // applied
  playedThenAbandoned: { boughtDaysAgo: 5, events: [{ type: "core.start" }, { type: "core.abandon", payload: { reason: "rain" } }] }, // applied
  playedThenExpunged: { boughtDaysAgo: 5, events: [{ type: "core.start" }, { type: "core.abandon", payload: { reason: "withdrawn", expunge: true } }] }, // applied
  takenBack: { boughtDaysAgo: 5, events: [{ type: "core.start" }, { type: "core.void", voids: 0 }] }, // applied
  completed: { boughtDaysAgo: 5, status: "completed", events: [{ type: "core.start" }] }, // ended
  archived: { boughtDaysAgo: 5, status: "archived" }, // ended
  longPastItsEnd: { boughtDaysAgo: 5, endsInDays: -30, events: [{ type: "core.start" }] }, // ended
} satisfies Record<string, Seed>;
type SeedName = keyof typeof SEEDS;

let seeded: MigrationScratch;
let empty: MigrationScratch;
let notices: string[] = [];
let emptyNotices: string[] = [];
const ids = new Map<SeedName, string>();
let before: Date;
let after: Date;

const clockOf = async (db: postgres.Sql) => (await db<{ t: Date }[]>`select clock_timestamp() as t`)[0]!.t;

beforeAll(async () => {
  if (!HAS_DB) return;
  seeded = await openMigrationScratch(MIGRATION_SUFFIX);
  empty = await openMigrationScratch(MIGRATION_SUFFIX);
  const db = seeded.db;
  await db`insert into sports (key, name, module_version, position_catalog) values ('badminton', 'Badminton', '1.0.0', '{}') on conflict (key) do nothing`;
  const s = randomUUID().slice(0, 8);
  const [org] = await db<{ id: string }[]>`insert into organizations (name, slug) values (${"Clock " + s}, ${"clock-" + s}) returning id`;
  for (const [name, seed] of Object.entries(SEEDS) as [SeedName, Seed][]) ids.set(name, await seedPass(db, org!.id, seed));
  before = await clockOf(db);
  notices = await seeded.apply();
  after = await clockOf(db);
  emptyNotices = await empty.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
  await empty?.close();
});

interface Row {
  clock_started_at: Date | null;
  safety_stop_at: Date | null;
}
async function row(name: SeedName): Promise<Row> {
  const [r] = await seeded.db<Row[]>`select clock_started_at, safety_stop_at from competition_passes where competition_id = ${ids.get(name)!}`;
  if (!r) throw new Error(`no pass seeded for ${name}`);
  return r;
}
/** Does the pass apply `days` after the migration, when its first match is `firstMatchDay` days after it (or already in the row)? */
async function applies(name: SeedName, days: number, firstMatchDay?: number): Promise<boolean> {
  const [r] = await seeded.db<{ v: boolean }[]>`
    select pass_ends_at(purchased_at,
                        ${firstMatchDay === undefined ? seeded.db`clock_started_at` : seeded.db`${new Date(after.getTime() + firstMatchDay * DAY)}::timestamptz`},
                        safety_stop_at) > ${new Date(after.getTime() + days * DAY)}::timestamptz as v
      from competition_passes where competition_id = ${ids.get(name)!}`;
  return r!.v;
}
const within = (d: Date | null, plusDays = 0) => {
  expect(d).not.toBeNull();
  // The driver reads microseconds down to a millisecond, so the lower bound allows that one.
  expect(d!.getTime()).toBeGreaterThanOrEqual(before.getTime() + plusDays * DAY - 1);
  expect(d!.getTime()).toBeLessThanOrEqual(after.getTime() + plusDays * DAY);
};

describe.skipIf(!HAS_DB)("Event Pass migration §2: the pass clock", () => {
  it("played already: the clock starts at the migration, so it applies 29 days later and not 31, though it was bought 80 days before", async () => {
    const r = await row("played");
    within(r.clock_started_at);
    within(r.safety_stop_at, DESIGN.stopDays);
    expect([await applies("played", DESIGN.windowDays - 1), await applies("played", DESIGN.windowDays + 1)]).toEqual([true, false]);
  });

  it("not played yet: the clock waits; a first match 10 days later starts it, and it applies 29 days after that match and not 31", async () => {
    const r = await row("unplayed");
    expect(r.clock_started_at).toBeNull();
    within(r.safety_stop_at, DESIGN.stopDays);
    expect([await applies("unplayed", 10 + DESIGN.windowDays - 1, 10), await applies("unplayed", 10 + DESIGN.windowDays + 1, 10)]).toEqual([true, false]);
  });

  it("bought 120 days before and not played: it applies the day after and on day 89, not on day 91 (the stop counts from the migration)", async () => {
    expect((await row("oldUnplayed")).clock_started_at).toBeNull();
    expect([await applies("oldUnplayed", 1), await applies("oldUnplayed", DESIGN.stopDays - 1), await applies("oldUnplayed", DESIGN.stopDays + 1)]).toEqual([true, true, false]);
  });

  it("a withdrawal alone, a match nobody came to, one abandoned before it started, one a withdrawal took out, and one started and taken back, are not play: each waits for a first match", async () => {
    let checked = 0;
    for (const name of ["withdrawalOnly", "doubleWalkover", "abandonedUnstarted", "playedThenExpunged", "takenBack"] as const) {
      const r = await row(name);
      expect(r.clock_started_at, name).toBeNull();
      within(r.safety_stop_at, DESIGN.stopDays);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("played and then abandoned: the match's own start counts, so the clock starts", async () => {
    within((await row("playedThenAbandoned")).clock_started_at);
  });

  it("a pass that had already ended stays ended: completed, archived, or long past its end date", async () => {
    let checked = 0;
    for (const name of ["completed", "archived", "longPastItsEnd"] as const) {
      const r = await row(name);
      expect(r.clock_started_at, name).toBeNull();
      within(r.safety_stop_at);
      expect(await applies(name, 0), name).toBe(false);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("every pass row was dated, and the count it prints is the count of each kind", async () => {
    const [{ n, undated }] = await seeded.db<{ n: number; undated: number }[]>`
      select count(*)::int as n, (count(*) filter (where safety_stop_at is null))::int as undated from competition_passes`;
    console.log(`event-pass migration §2 pass rows checked=${n}`);
    expect({ n, undated }).toEqual({ n: Object.keys(SEEDS).length, undated: 0 });
    const line = notices.find((l) => l.includes("§2"));
    expect(line, JSON.stringify(notices)).toBeDefined();
    // 2 played; 7 waiting; 3 ended — counted from SEEDS above.
    expect(line).toMatch(/started 2\b.*waiting 7\b.*ended 3\b/);
  });

  it("run again ten days later, the data step changes no row", async () => {
    const text = readFileSync(migrationLocation(MIGRATION_SUFFIX).file, "utf8");
    const step = text.split(/^(?=do \$\$$)/m).filter((b) => b.includes("event pass migration §2"));
    expect(step, "the one data step of section 2, as the file has it").toHaveLength(1);
    const body = step[0]!.slice(0, step[0]!.indexOf("\n$$;") + "\n$$;".length);
    const all = () => seeded.db<{ competition_id: string; clock: string | null; stop: string }[]>`
      select competition_id, clock_started_at::text as clock, safety_stop_at::text as stop from competition_passes order by competition_id`;
    // Ten days pass: a run that looked at dated rows would move each of them by ten days.
    await seeded.db`update competition_passes set clock_started_at = clock_started_at - interval '240 hours', safety_stop_at = safety_stop_at - interval '240 hours'`;
    const was = await all();
    await seeded.db.unsafe(body);
    const now = await all();
    expect(now).toEqual(was);
    console.log(`event-pass migration §2 rows unchanged by a second run checked=${now.length}`);
    expect(now).toHaveLength(Object.keys(SEEDS).length);
    await seeded.db`update competition_passes set clock_started_at = clock_started_at + interval '240 hours', safety_stop_at = safety_stop_at + interval '240 hours'`;
  });

  it("empty case: a database with no pass applies cleanly and says so", () => {
    const line = emptyNotices.find((l) => l.includes("§2"));
    expect(line, JSON.stringify(emptyNotices)).toBeDefined();
    expect(line).toMatch(/started 0\b.*waiting 0\b.*ended 0\b/);
  });

  it("expand-only: the app version still running may go on writing a pass without the new columns, and it resolves", async () => {
    const [org] = await empty.db<{ id: string }[]>`insert into organizations (name, slug) values ('Window', 'window') returning id`;
    const [comp] = await empty.db<{ id: string }[]>`
      insert into competitions (org_id, name, slug, status) values (${org!.id}, 'Window cup', 'window-cup', 'live') returning id`;
    await empty.db`insert into competition_passes (competition_id, org_id, stripe_payment_intent, pass_key) values (${comp!.id}, ${org!.id}, 'pi_window', 'event_pass')`;
    const [r] = await empty.db<{ live: boolean; old: boolean }[]>`
      select org_has_feature(${org!.id}, 'realtime', ${comp!.id}) as live, pass_applies('live', null, current_date) as old`;
    expect(r).toEqual({ live: true, old: true });
  });
});

async function seedPass(db: postgres.Sql, orgId: string, seed: Seed): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [comp] = await db<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status, ends_on)
    values (${orgId}, ${"Clock " + s}, ${"clock-" + s}, ${seed.status ?? "live"},
            ${seed.endsInDays === undefined ? null : db`current_date + ${seed.endsInDays}::int`}) returning id`;
  await db`
    insert into competition_passes (competition_id, org_id, purchased_at)
    values (${comp!.id}, ${orgId}, now() - make_interval(hours => ${seed.boughtDaysAgo * 24}))`;
  const events = seed.events ?? [];
  // A division and a match exist on every row: "no play" is an empty ledger, never a competition with no match.
  const [div] = await db<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
    values (${comp!.id}, ${orgId}, 'Open', ${"open-" + s}, 'badminton', 'bwf', '{}', '1.0.0') returning id`;
  const [stage] = await db<{ id: string }[]>`
    insert into stages (division_id, org_id, seq, kind, name) values (${div!.id}, ${orgId}, 1, 'league', 'S1') returning id`;
  const [fixture] = await db<{ id: string }[]>`
    insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round) values (${stage!.id}, ${div!.id}, ${orgId}, 1, 1) returning id`;
  const written: string[] = [];
  for (const [i, e] of events.entries()) {
    const [ev] = await db<{ id: string }[]>`
      insert into score_events (id, fixture_id, seq, type, payload, recorded_at, voids_event_id)
      values (${randomUUID()}, ${fixture!.id}, ${i + 1}, ${e.type}, ${db.json((e.payload ?? {}) as never)}, now(),
              ${e.voids === undefined ? null : written[e.voids]!}) returning id`;
    written.push(ev!.id);
  }
  return comp!.id;
}
