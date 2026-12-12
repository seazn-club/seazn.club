// The Event Pass clock (plan 2026-12-06 Task C2; design §4): a pass starts at the first match that is started or scored, in any division, runs
// 30 days, and stops for good 90 days after it was bought, whichever comes first.
//
// Where the expected values come from: the ONE rulebook row below (design §4), typed here and nowhere derived from `pass_ends_at` or from the
// server's own constants. Every instant is forged in hours against the database's clock and sits at least a day from a boundary, or is a fixed
// literal, so nothing here depends on the wall clock or on two rows landing in different milliseconds.
//
// The match events go through the REAL doors (`scoreEvent`, the withdrawal cascade, the purchase writer): the stamp lives in the one append
// transaction, and a hand-written row would prove nothing about it. Real Postgres; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import { CORE_EVENT_SCHEMAS } from "@seazn/engine/core";
import { forEachSport } from "@seazn/engine/testkit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordPassPurchase } from "@/lib/billing";
import { sql, withTenant } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PASS_SAFETY_STOP_DAYS, PASS_WINDOW_DAYS, passEndsAtSql, passLiveSql, passStatusOfRow } from "@/lib/event-pass-window";
import { CASCADE_ONLY_FORFEIT_REASONS } from "@/lib/forfeit-phase-refusal";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { declaredVariant, seedBracket, type SeededBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import type { AuthCtx } from "@/server/api-v1/auth";
import { patchEntrant } from "../entrants";
import { competitionHasPlay, readPassRow } from "../event-pass";
import { resolveExternalPlay } from "../external-play/resolve";
import { holdForOrganiser, holdRefusedNoShow } from "../external-play/result";
import { scoreEvent } from "../scoring";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedOnlineChessRound } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;

/** Design §4: "It runs for 30 days, with a safety stop 90 days after purchase." A day is 24 hours. */
const DESIGN = { windowDays: 30, stopDays: 90 } as const;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A feature the pass grants and the free plan does not (the parity suite's own key); the first test proves that premise. */
const FEATURE = "realtime";

let orgId: string;

async function communityOrg(): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [{ id }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Clock " + s}, ${"clock-" + s}) returning id`;
  await setOrgPlan(id, "community");
  await invalidateOrgEntitlements(id);
  return id;
}

async function competition(org: string, status = "live"): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status) values (${org}, ${"Clock " + s}, ${"clock-" + s}, ${status}) returning id`;
  return id;
}

/** A pass bought `boughtDaysAgo` days ago whose first match was `firstMatchDay` days after the purchase (null: none yet). The stop is what
 *  the purchase writes, 90 days after it; `"unset"` is a row an app version without the column wrote. */
async function forgePass(
  competitionId: string,
  org: string,
  at: { boughtDaysAgo: number; firstMatchDay: number | null; stop?: "unset" },
): Promise<void> {
  const ago = (days: number) => sql`now() - make_interval(hours => ${Math.round(days * 24)})`;
  await sql`
    insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
    values (${competitionId}, ${org}, ${ago(at.boughtDaysAgo)},
            ${at.firstMatchDay === null ? null : ago(at.boughtDaysAgo - at.firstMatchDay)},
            ${at.stop === "unset" ? null : ago(at.boughtDaysAgo - DESIGN.stopDays)})`;
  await invalidateOrgEntitlements(org);
}

/** Where the competition's pass stands, read the way the layout and the competition page read it: `readPassRow`, then `passStatusOfRow`. */
async function passStatus(competitionId: string) {
  const [owner] = await sql<{ org_id: string }[]>`select org_id from competitions where id = ${competitionId}`;
  if (!owner) throw new Error(`no competition ${competitionId}`);
  const row = await readPassRow(owner.org_id, competitionId);
  if (!row) throw new Error(`no competition ${competitionId}`);
  return passStatusOfRow(row);
}

async function sqlHasFeature(org: string, competitionId: string): Promise<boolean> {
  const [row] = await sql<{ v: boolean }[]>`select org_has_feature(${org}, ${FEATURE}, ${competitionId}) as v`;
  return row!.v;
}

interface PassRow {
  purchased_at: Date;
  clock_started_at: Date | null;
  safety_stop_at: Date | null;
}
async function passRow(competitionId: string): Promise<PassRow> {
  const [row] = await sql<PassRow[]>`
    select purchased_at, clock_started_at, safety_stop_at from competition_passes where competition_id = ${competitionId}`;
  if (!row) throw new Error(`no pass on ${competitionId}`);
  return row;
}

async function ledger(fixtureId: string): Promise<string[]> {
  return (await sql<{ type: string }[]>`select type from score_events where fixture_id = ${fixtureId} order by seq`).map((r) => r.type);
}

/** The match's events that still stand, an expunge named as one. */
async function expunges(fixtureId: string): Promise<string[]> {
  const rows = await sql<{ type: string; expunge: boolean }[]>`
    select e.type, (e.payload -> 'expunge' = 'true'::jsonb) is true as expunge from score_events e
     where e.fixture_id = ${fixtureId} and e.type <> 'core.void' and not exists (select 1 from score_events v where v.voids_event_id = e.id) order by e.seq`;
  return rows.map((r) => (r.expunge ? `${r.type} expunge` : r.type));
}

/** Start the division's first match that still has both sides and no result. */
async function startNextMatch(auth: AuthCtx, divisionId: string): Promise<void> {
  const [next] = await sql<{ id: string }[]>`
    select id from fixtures where division_id = ${divisionId} and status = 'scheduled'
       and home_entrant_id is not null and away_entrant_id is not null order by round_no, seq_in_round limit 1`;
  if (!next) throw new Error("startNextMatch: no match left to play");
  await scoreEvent(auth, next.id, { expected_seq: 0, type: "core.start", payload: {} });
}

/** An online chess round of two boards; the first has `moves` on file, as a running game leaves them: on its own row, with nothing on the
 *  match's ledger until the game ends. No pass. */
async function onlineBoard(moves: string[]) {
  const r = await seedOnlineChessRound({ fixtures: 2, scheduledAt: new Date(Date.now() - 5 * 60_000) });
  const f = r.boards[0]!.fixtureId;
  await sql`insert into stage_round_opens (stage_id, org_id, round_no, opened_by, opened_at) values (${r.stageId}, ${r.orgId}, 1, ${r.ownerUserId}, now() - interval '5 minutes')`;
  await sql`
    insert into fixture_external_play (fixture_id, org_id, status, scheduled_at_basis, moves_uci, move_count, started_at)
    values (${f}, ${r.orgId}, 'pending', now() - interval '5 minutes', ${sql.json(moves)}, ${moves.length}, case when ${moves.length}::int > 0 then now() end)`;
  return { auth: r.owner, orgId: r.orgId, competitionId: r.competitionId, divisionId: r.divisionId, stageId: r.stageId, fixtureId: f, boards: r.boards };
}
/** The organiser settles the board. */
const settleOnline = async (at: { auth: AuthCtx; fixtureId: string }, kind: "no_result" | "double_walkover" | "home_wins") =>
  expect(await resolveExternalPlay(at.auth, at.fixtureId, kind, { defer: () => {}, room: { defer: () => {} } })).toEqual({ status: "finished" });

/** A running badminton stage whose competition holds a pass with no clock yet. One sport: the stamp never reads the sport (the sweep at the
 *  bottom holds every sport's event types). */
async function passedStage(stageKind: "knockout" | "league" | "swiss", entrants: number): Promise<SeededBracket & { seats: string[] }> {
  const s = await seedBracket({
    sport: "badminton",
    variant: declaredVariant("badminton", "bwf"),
    stageKind,
    entrants,
    ...(stageKind === "swiss" ? { stageConfig: { rounds: 2 } } : {}),
  });
  await forgePass(s.competitionId, s.auth.orgId, { boughtDaysAgo: 0, firstMatchDay: null });
  const [f] = await sql<{ home_entrant_id: string; away_entrant_id: string }[]>`
    select home_entrant_id, away_entrant_id from fixtures where id = ${s.fixtureIds[0]!}`;
  return { ...s, seats: [f!.home_entrant_id, f!.away_entrant_id] };
}

beforeAll(async () => {
  if (HAS_DB) orgId = await communityOrg();
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe.skipIf(!HAS_DB)("when an Event Pass applies", () => {
  it("premise: the feature is the pass's, not the free plan's", async () => {
    const bare = await competition(orgId);
    expect(await hasFeature(orgId, FEATURE, bare)).toBe(false);
    expect(await passStatus(bare)).toEqual({ kind: "none" });
  });

  const cases: { name: string; boughtDaysAgo: number; firstMatchDay: number | null; applies: boolean; status: string; stop?: "unset" }[] = [
    // 1. No match, ever: the safety stop is the only end.
    { name: "no match, day 89", boughtDaysAgo: 89, firstMatchDay: null, applies: true, status: "waiting" },
    { name: "no match, day 91", boughtDaysAgo: 91, firstMatchDay: null, applies: false, status: "ended" },
    // The same, on a row with no stop written: purchase + 90 days is still the stop.
    { name: "no match, no stop written, day 89", boughtDaysAgo: 89, firstMatchDay: null, applies: true, status: "waiting", stop: "unset" },
    { name: "no match, no stop written, day 91", boughtDaysAgo: 91, firstMatchDay: null, applies: false, status: "ended", stop: "unset" },
    // 2. First match on day 5: 30 days from there.
    { name: "first match on day 5, day 34", boughtDaysAgo: 34, firstMatchDay: 5, applies: true, status: "running" },
    { name: "first match on day 5, day 36", boughtDaysAgo: 36, firstMatchDay: 5, applies: false, status: "ended" },
    // 3. First match on day 75: the stop comes first, 15 days later (owner ruling Q2).
    { name: "first match on day 75, day 89", boughtDaysAgo: 89, firstMatchDay: 75, applies: true, status: "running" },
    { name: "first match on day 75, day 91", boughtDaysAgo: 91, firstMatchDay: 75, applies: false, status: "ended" },
  ];
  it.each(cases)("$name: applies = $applies", async (c) => {
    const comp = await competition(orgId);
    await forgePass(comp, orgId, c);
    expect({
      server: await hasFeature(orgId, FEATURE, comp),
      database: await sqlHasFeature(orgId, comp),
      status: (await passStatus(comp)).kind,
    }).toEqual({ server: c.applies, database: c.applies, status: c.status });
  });

  it("the server and the database agree at day {0, 29, 31, 89, 91} with no match and with a match on day 5", async () => {
    let checked = 0;
    for (const day of [0, 29, 31, 89, 91]) {
      for (const firstMatchDay of [null, 5] as const) {
        // A match on day 5 has not happened yet on day 0: the clock is not set.
        const played = firstMatchDay !== null && day >= firstMatchDay ? firstMatchDay : null;
        const comp = await competition(orgId);
        await forgePass(comp, orgId, { boughtDaysAgo: day, firstMatchDay: played });
        const end = Math.min(played === null ? Infinity : played + DESIGN.windowDays, DESIGN.stopDays);
        const label = `day ${day}, first match ${played ?? "none"}`;
        expect(await hasFeature(orgId, FEATURE, comp), `server, ${label}`).toBe(day < end);
        expect(await sqlHasFeature(orgId, comp), `database, ${label}`).toBe(day < end);
        checked++;
      }
    }
    console.log(`event pass clock: server/database parity checked=${checked}`);
    expect(checked).toBe(10);
  });

  it("the competition's status and end date end nothing: completed, archived and long past its end date all keep a live pass, and an ended pass stays ended on a live one", async () => {
    let checked = 0;
    for (const status of ["live", "completed", "archived"]) {
      for (const endsOn of ["2020-01-01", null]) {
        for (const [boughtDaysAgo, applies] of [[10, true], [40, false]] as const) {
          const comp = await competition(orgId, status);
          await sql`update competitions set ends_on = ${endsOn}::date where id = ${comp}`;
          await forgePass(comp, orgId, { boughtDaysAgo, firstMatchDay: 0 });
          const label = `${status}, ends ${endsOn}, day ${boughtDaysAgo}`;
          expect(await hasFeature(orgId, FEATURE, comp), `server, ${label}`).toBe(applies);
          expect(await sqlHasFeature(orgId, comp), `database, ${label}`).toBe(applies);
          checked++;
        }
      }
    }
    console.log(`event pass clock: status and end date combinations checked=${checked}`);
    expect(checked).toBe(12);
  });

  it("a competition completed on day 10 and reopened on day 12 still has its pass", async () => {
    const comp = await competition(orgId);
    await forgePass(comp, orgId, { boughtDaysAgo: 12, firstMatchDay: 0 });
    const before = await passStatus(comp);
    await sql`update competitions set status = 'completed' where id = ${comp}`;
    await sql`update competitions set status = 'live' where id = ${comp}`;
    await invalidateOrgEntitlements(orgId);
    expect(before.kind).toBe("running");
    expect(await passStatus(comp), "the same end, to the instant").toEqual(before);
    expect(await hasFeature(orgId, FEATURE, comp)).toBe(true);
  });

  it("the status carries the instant its state ends at", async () => {
    const t = new Date("2031-03-01T09:30:00.000Z"); // far ahead, so each state below is fixed by the row alone
    const past = new Date("2021-03-01T09:30:00.000Z");
    const at = async (purchased: Date, clock: Date | null) => {
      const comp = await competition(orgId);
      await sql`
        insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
        values (${comp}, ${orgId}, ${purchased}, ${clock}, ${new Date(purchased.getTime() + DESIGN.stopDays * DAY)})`;
      return passStatus(comp);
    };
    expect(await at(t, null)).toEqual({ kind: "waiting", stopsAt: new Date(t.getTime() + DESIGN.stopDays * DAY) });
    const five = new Date(t.getTime() + 5 * DAY);
    expect(await at(t, five)).toEqual({ kind: "running", endsAt: new Date(five.getTime() + DESIGN.windowDays * DAY) });
    expect(await at(past, null), "never played").toEqual({ kind: "ended", endedAt: new Date(past.getTime() + DESIGN.stopDays * DAY) });
    expect(await at(past, past), "played at once").toEqual({ kind: "ended", endedAt: new Date(past.getTime() + DESIGN.windowDays * DAY) });
  });
});

describe.skipIf(!HAS_DB)("pass_ends_at", () => {
  const ends = async (purchased: string, clock: string | null, stop: string | null, zone = "UTC") =>
    sql.begin(async (tx) => {
      await tx`select set_config('timezone', ${zone}, true)`;
      const [row] = await tx<{ at: Date }[]>`
        select pass_ends_at(${purchased}::timestamptz, ${clock}::timestamptz, ${stop}::timestamptz) as at`;
      return row!.at.toISOString();
    });
  const plus = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString();

  it("is the same instant in every session time zone, across both clock changes of the year", async () => {
    // London springs forward on 2031-03-30 and falls back on 2031-10-26: both windows below cross one.
    let checked = 0;
    for (const start of ["2031-03-15T12:00:00.000Z", "2031-10-10T12:00:00.000Z"]) {
      for (const zone of ["UTC", "Europe/London", "Pacific/Auckland"]) {
        expect(await ends(start, start, null, zone), `clock, ${zone}`).toBe(plus(start, DESIGN.windowDays));
        expect(await ends(start, null, null, zone), `stop, ${zone}`).toBe(plus(start, DESIGN.stopDays));
        checked += 2;
      }
    }
    console.log(`event pass clock: time zone combinations checked=${checked}`);
    expect(checked).toBe(12);
  });

  it("the server's figures are the design's, and the database's agree with them", async () => {
    expect([PASS_WINDOW_DAYS, PASS_SAFETY_STOP_DAYS]).toEqual([DESIGN.windowDays, DESIGN.stopDays]);
    const p = "2031-06-01T00:00:00.000Z";
    expect(await ends(p, p, null)).toBe(plus(p, PASS_WINDOW_DAYS));
    expect(await ends(p, null, null)).toBe(plus(p, PASS_SAFETY_STOP_DAYS));
  });

  it("no pass has no end: a left join that finds no row answers null, so nothing reads as applying", async () => {
    const bare = await competition(orgId);
    const [row] = await sql<{ at: Date | null; live: boolean | null }[]>`
      select ${passEndsAtSql(sql)} as at, ${passLiveSql(sql)} as live
        from competitions c left join competition_passes cp on cp.competition_id = c.id where c.id = ${bare}`;
    expect(row).toEqual({ at: null, live: null });
  });

  it("a written stop wins over purchase + 90 days, earlier or later", async () => {
    const p = "2031-06-01T00:00:00.000Z";
    expect(await ends(p, null, plus(p, 1))).toBe(plus(p, 1));
    expect(await ends(p, null, plus(p, 200))).toBe(plus(p, 200));
  });
});

describe.skipIf(!HAS_DB)("what starts the clock", () => {
  it("starting a match starts it, at the database's time", async () => {
    const s = await passedStage("knockout", 4);
    expect((await passRow(s.competitionId)).clock_started_at, "premise: waiting").toBeNull();
    const [{ t0 }] = await sql<{ t0: Date }[]>`select date_trunc('milliseconds', clock_timestamp()) as t0`;
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    const [{ t1 }] = await sql<{ t1: Date }[]>`select clock_timestamp() as t1`;
    const clock = (await passRow(s.competitionId)).clock_started_at;
    expect(clock).not.toBeNull();
    expect(clock!.getTime()).toBeGreaterThanOrEqual(t0.getTime());
    expect(clock!.getTime()).toBeLessThanOrEqual(t1.getTime());
    expect((await passStatus(s.competitionId)).kind).toBe("running");
  });

  it("a walkover an organiser records, with nothing started, starts it: it is a result", async () => {
    const s = await passedStage("knockout", 4);
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.forfeit", payload: { by: s.seats[0], reason: "walkover" } });
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
  });

  it("a withdrawal's forfeit as the first event does not start it", async () => {
    const s = await passedStage("knockout", 4);
    await withdrawEntrantCascade(s.auth, s.seats[0]!);
    expect(await ledger(s.fixtureIds[0]!), "premise: the cascade wrote its forfeit").toEqual(["core.forfeit"]);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();
  });

  it("a withdrawal's expunge as the first event does not start it, and the next match played does", async () => {
    const s = await passedStage("league", 4);
    await withdrawEntrantCascade(s.auth, s.seats[0]!);
    const events = await sql<{ type: string; expunge: boolean }[]>`
      select e.type, (e.payload -> 'expunge' = 'true'::jsonb) is true as expunge
        from score_events e join fixtures f on f.id = e.fixture_id where f.division_id = ${s.divisionId}`;
    expect(events.length, "premise: the cascade took her matches out").toBeGreaterThan(0);
    expect(events.every((e) => e.type === "core.abandon" && e.expunge)).toBe(true);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();

    await startNextMatch(s.auth, s.divisionId);
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
  });

  // A match nobody played, by every door that records one. Each door writes the event itself; the premise names the event it wrote.
  const DOUBLE_WALKOVER = { type: "core.forfeit", payload: { by: "both", reason: "walkover" } };
  const online = async (hold: (fixtureId: string) => Promise<unknown>, kind: "no_result" | "double_walkover", moves: string[] = []) => {
    const at = await onlineBoard(moves);
    await forgePass(at.competitionId, at.orgId, { boughtDaysAgo: 0, firstMatchDay: null });
    await hold(at.fixtureId);
    await settleOnline(at, kind);
    return at;
  };
  const unplayed: { name: string; wrote: { type: string; payload: Record<string, unknown> }; act: () => Promise<{ auth: AuthCtx; competitionId: string; divisionId: string; fixtureId: string }> }[] = [
    {
      name: "two opponents on one Swiss board both press Withdraw",
      wrote: { type: "core.forfeit", payload: { reason: "withdrew" } },
      act: async () => {
        const s = await passedStage("swiss", 4);
        await withdrawEntrantCascade(s.auth, s.seats[0]!);
        await withdrawEntrantCascade(s.auth, s.seats[1]!);
        return { ...s, fixtureId: s.fixtureIds[0]! };
      },
    },
    {
      name: "two opponents on one Swiss board leave, the first by a plain status change",
      wrote: DOUBLE_WALKOVER,
      act: async () => {
        const s = await passedStage("swiss", 4);
        await patchEntrant(s.auth, s.seats[0]!, { status: "withdrawn" });
        await withdrawEntrantCascade(s.auth, s.seats[1]!);
        return { ...s, fixtureId: s.fixtureIds[0]! };
      },
    },
    {
      name: "the organiser's Neither: both sides stayed away",
      wrote: DOUBLE_WALKOVER,
      act: async () => {
        const s = await passedStage("knockout", 4);
        await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, ...DOUBLE_WALKOVER });
        return { ...s, fixtureId: s.fixtureIds[0]! };
      },
    },
    {
      name: "a match abandoned before it started: rain",
      wrote: { type: "core.abandon", payload: { reason: "rain" } },
      act: async () => {
        const s = await passedStage("league", 4);
        await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.abandon", payload: { reason: "rain" } });
        return { ...s, fixtureId: s.fixtureIds[0]! };
      },
    },
    {
      name: "an online board's No result, with no move made",
      wrote: { type: "core.abandon", payload: { noResult: true } },
      act: () => online((fixtureId) => holdForOrganiser({ fixtureId, reason: "not_started" }), "no_result"),
    },
    {
      name: "an online board whose players both stayed away",
      wrote: DOUBLE_WALKOVER,
      act: () => online((fixtureId) => holdRefusedNoShow({ fixtureId, absent: "both", detail: "TEST" }), "double_walkover"),
    },
  ];
  /** What a purchase, and the migration's data step, ask of the same ledger: they must answer as the stamp did. */
  const hasPlay = async (competitionId: string) => {
    const [row] = await sql<{ v: boolean }[]>`select competition_has_play(${competitionId}) as v`;
    return row!.v;
  };
  it.each(unplayed)("nobody played ($name): it does not start, and the next match played starts it", async (c) => {
    const at = await c.act();
    const rows = await sql<{ type: string; payload: Record<string, unknown> }[]>`select type, payload from score_events where fixture_id = ${at.fixtureId} order by seq`;
    expect(rows, "premise: the one event the door wrote").toEqual([{ type: c.wrote.type, payload: expect.objectContaining(c.wrote.payload) }]);
    expect((await passRow(at.competitionId)).clock_started_at).toBeNull();
    expect(await hasPlay(at.competitionId)).toBe(false);
    await startNextMatch(at.auth, at.divisionId);
    expect((await passRow(at.competitionId)).clock_started_at).not.toBeNull();
    expect(await hasPlay(at.competitionId)).toBe(true);
  }, 60_000);

  it("an online game with moves, closed as No result: its only event is an abandon, and it was played, so it starts", async () => {
    const at = await online((fixtureId) => holdForOrganiser({ fixtureId, reason: "provider_error" }), "no_result", ["e2e4", "e7e5"]);
    expect(await ledger(at.fixtureId), "premise: nothing but the abandon").toEqual(["core.abandon"]);
    expect((await passRow(at.competitionId)).clock_started_at).not.toBeNull();
    expect(await hasPlay(at.competitionId)).toBe(true);
  }, 60_000);

  it("an online game with moves, taken out by a withdrawal before it ended: nothing of it stands, so the clock waits for the next match", async () => {
    const at = await onlineBoard(["e2e4", "e7e5"]);
    await forgePass(at.competitionId, at.orgId, { boughtDaysAgo: 0, firstMatchDay: null });
    await withdrawEntrantCascade(at.auth, at.boards[0]!.home.entrantId);
    expect(await expunges(at.fixtureId), "premise: the cascade's expunge, and nothing else").toEqual(["core.abandon expunge"]);
    expect((await passRow(at.competitionId)).clock_started_at).toBeNull();
    await startNextMatch(at.auth, at.divisionId);
    expect((await passRow(at.competitionId)).clock_started_at).not.toBeNull();
  }, 60_000);

  it("a note first, then the start: the clock starts at the start, the match's second event", async () => {
    const s = await passedStage("knockout", 4);
    const f = s.fixtureIds[0]!;
    await scoreEvent(s.auth, f, { expected_seq: 0, type: "core.note", payload: { text: "Court 2 is wet" } });
    expect((await passRow(s.competitionId)).clock_started_at, "a note is not play").toBeNull();
    await scoreEvent(s.auth, f, { expected_seq: 1, type: "core.start", payload: {} });
    expect(await ledger(f)).toEqual(["core.note", "core.start"]);
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
  });

  it("once started it never moves: a point, a Correct, an undo of everything and another match leave it where it was", async () => {
    const s = await passedStage("knockout", 4);
    const [a, b] = s.fixtureIds as [string, string];
    const start = await scoreEvent(s.auth, a, { expected_seq: 0, type: "core.start", payload: {} });
    // A known instant in place of the stamp's own, so "did not move" is an equality and never a race between milliseconds.
    const pinned = new Date(Date.now() - 3 * DAY);
    await sql`update competition_passes set clock_started_at = ${pinned} where competition_id = ${s.competitionId}`;
    const clock = async () => (await passRow(s.competitionId)).clock_started_at?.toISOString();

    const point = await scoreEvent(s.auth, a, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: s.seats[0] } });
    expect(await clock(), "a second event").toBe(pinned.toISOString());
    const corrected = await scoreEvent(s.auth, a, {
      expected_seq: 2,
      type: "badminton.rally",
      payload: { wonBy: s.seats[1] },
      replaces_event_id: point.event_id,
    });
    expect(await ledger(a), "premise: a Correct is a void and a replacement").toEqual(["core.start", "badminton.rally", "core.void", "badminton.rally"]);
    expect(await clock(), "a Correct").toBe(pinned.toISOString());
    await scoreEvent(s.auth, a, { expected_seq: 4, type: "core.void", payload: { event_id: corrected.event_id } });
    await scoreEvent(s.auth, a, { expected_seq: 5, type: "core.void", payload: { event_id: start.event_id } });
    expect(await clock(), "every event undone").toBe(pinned.toISOString());
    await scoreEvent(s.auth, b, { expected_seq: 0, type: "core.start", payload: {} });
    expect(await clock(), "another match").toBe(pinned.toISOString());
  });

  it("a Correct starts a clock that is still waiting: its replacement is play", async () => {
    const s = await passedStage("knockout", 4);
    const f = s.fixtureIds[0]!;
    await scoreEvent(s.auth, f, { expected_seq: 0, type: "core.start", payload: {} });
    const point = await scoreEvent(s.auth, f, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: s.seats[0] } });
    // The state a purchase leaves when it commits beside the match's first events: a pass that did not see them, still waiting.
    await sql`update competition_passes set clock_started_at = null where competition_id = ${s.competitionId}`;
    await scoreEvent(s.auth, f, {
      expected_seq: 2,
      type: "badminton.rally",
      payload: { wonBy: s.seats[1] },
      replaces_event_id: point.event_id,
    });
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
  });

  it("a match in another competition of the same organisation starts nothing here", async () => {
    const s = await passedStage("knockout", 4);
    const other = await competition(s.auth.orgId);
    await forgePass(other, s.auth.orgId, { boughtDaysAgo: 0, firstMatchDay: null });
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
    expect((await passRow(other)).clock_started_at).toBeNull();
  });

  it("scoring never waits for a pass another transaction holds: the point lands, and the next one starts the clock", async () => {
    const s = await passedStage("knockout", 4);
    const f = s.fixtureIds[0]!;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const ready = new Promise<void>((r) => (locked = r));
    // A refund in flight: it holds the pass row and has not committed.
    const holder = sql.begin(async (tx) => {
      await tx`select 1 from competition_passes where competition_id = ${s.competitionId} for update`;
      locked();
      await held;
    });
    await ready;
    try {
      const first = scoreEvent(s.auth, f, { expected_seq: 0, type: "core.start", payload: {} });
      const won = await Promise.race([first.then(() => "landed"), new Promise((r) => setTimeout(() => r("waited"), 10_000))]);
      expect(won).toBe("landed");
      expect(await ledger(f)).toEqual(["core.start"]);
    } finally {
      release();
      await holder;
    }
    expect((await passRow(s.competitionId)).clock_started_at, "skipped, not queued").toBeNull();
    await scoreEvent(s.auth, f, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: s.seats[0] } });
    expect((await passRow(s.competitionId)).clock_started_at).not.toBeNull();
  }, 60_000);
});

describe.skipIf(!HAS_DB)("buying a pass", () => {
  const buy = (s: { auth: AuthCtx; competitionId: string }) =>
    recordPassPurchase({ orgId: s.auth.orgId, competitionId: s.competitionId, paymentIntent: `pi_clock_${randomUUID()}`, passKey: "event_pass" });
  const unpassed = (stageKind: "knockout" | "league" = "knockout") =>
    seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind, entrants: 4 });

  it("before any match: the clock waits, and the stop is 90 days after the purchase", async () => {
    const s = await unpassed();
    expect((await buy(s)).recorded).toBe(true);
    const row = await passRow(s.competitionId);
    expect(row.clock_started_at).toBeNull();
    expect(row.safety_stop_at!.getTime() - row.purchased_at.getTime()).toBe(DESIGN.stopDays * DAY);
  });

  it("after play has started: the clock starts at the purchase", async () => {
    const s = await unpassed();
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    await buy(s);
    const row = await passRow(s.competitionId);
    expect(row.clock_started_at).toEqual(row.purchased_at);
  });

  // The upgrade page words its offer by the same question the purchase answers (plan C2b): "the 30 days start at its first match" before play,
  // "the 30 days start when you buy" after. So `competitionHasPlay` and the purchase's own stamp must agree in every state, or the page would
  // promise a start the purchase then does not give.
  it("the buy page asks the purchase's own question: no and a waiting clock before play, yes and a started clock after", async () => {
    const before = await unpassed();
    expect(await competitionHasPlay(before.competitionId)).toBe(false);
    await buy(before);
    expect((await passRow(before.competitionId)).clock_started_at, "no play: the clock waits").toBeNull();

    const after = await unpassed();
    await scoreEvent(after.auth, after.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    expect(await competitionHasPlay(after.competitionId)).toBe(true);
    await buy(after);
    const row = await passRow(after.competitionId);
    expect(row.clock_started_at, "play: the clock starts at the purchase").toEqual(row.purchased_at);
  });

  it("the buy page's question, after a withdrawal and nothing else: no (nobody has played)", async () => {
    const s = await unpassed();
    const [f] = await sql<{ home_entrant_id: string }[]>`select home_entrant_id from fixtures where id = ${s.fixtureIds[0]!}`;
    await withdrawEntrantCascade(s.auth, f!.home_entrant_id);
    expect(await ledger(s.fixtureIds[0]!), "premise").toEqual(["core.forfeit"]);
    expect(await competitionHasPlay(s.competitionId)).toBe(false);
  });

  it("after a withdrawal and nothing else: nobody has played, so the clock waits", async () => {
    const s = await unpassed();
    const [f] = await sql<{ home_entrant_id: string }[]>`select home_entrant_id from fixtures where id = ${s.fixtureIds[0]!}`;
    await withdrawEntrantCascade(s.auth, f!.home_entrant_id);
    expect(await ledger(s.fixtureIds[0]!), "premise").toEqual(["core.forfeit"]);
    await buy(s);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();
  });

  it("after a match that was played and then abandoned: its own start and score count, so the clock starts", async () => {
    const s = await unpassed("league");
    const [f] = await sql<{ home_entrant_id: string }[]>`select home_entrant_id from fixtures where id = ${s.fixtureIds[0]!}`;
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: f!.home_entrant_id } });
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 2, type: "core.abandon", payload: { reason: "rain" } });
    await buy(s);
    const row = await passRow(s.competitionId);
    expect(row.clock_started_at).toEqual(row.purchased_at);
  });

  // A match a withdrawal took out of the table: nothing of it stands, on the court or online, finished or not. The cascade is the real one; it
  // takes back a result and leaves the start, so `stands` names what is still on the match's ledger beside the expunge.
  const onCourt = async (finish: boolean) => {
    const s = await unpassed("league");
    const f = s.fixtureIds[0]!;
    const [row] = await sql<{ home: string; away: string }[]>`select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${f}`;
    await scoreEvent(s.auth, f, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(s.auth, f, { expected_seq: 1, type: "badminton.rally", payload: { wonBy: row!.home } });
    if (finish) await scoreEvent(s.auth, f, { expected_seq: 2, type: "core.forfeit", payload: { by: row!.away, reason: "retired" } });
    return { ...s, fixtureId: f, leaver: row!.home };
  };
  const online = async (finish: boolean) => {
    const at = await onlineBoard(["e2e4", "e7e5"]);
    const leaver = at.boards[0]!.home.entrantId;
    if (finish) {
      // Two more matches of hers, so that one played of three is under half and the cascade removes the result.
      const others = [at.boards[1]!.home.entrantId, at.boards[1]!.away.entrantId];
      for (const [i, other] of others.entries()) {
        await sql`
          insert into fixtures (stage_id, division_id, org_id, round_no, seq_in_round, ext_key, status, home_entrant_id, away_entrant_id)
          values (${at.stageId}, ${at.divisionId}, ${at.orgId}, ${i + 2}, 1, ${`clock-${randomUUID().slice(0, 8)}`}, 'scheduled', ${leaver}, ${other})`;
      }
      await holdForOrganiser({ fixtureId: at.fixtureId, reason: "provider_error" });
      await settleOnline(at, "home_wins");
    }
    return { ...at, leaver };
  };
  const taken: { name: string; stands: string[]; act: () => Promise<{ auth: AuthCtx; competitionId: string; divisionId: string; fixtureId: string; leaver: string }> }[] = [
    { name: "on the court, with a result", stands: ["core.start", "core.abandon expunge"], act: () => onCourt(true) },
    { name: "on the court, still in play", stands: ["core.start", "badminton.rally", "core.abandon expunge"], act: () => onCourt(false) },
    { name: "online, with a result", stands: ["core.start", "core.abandon expunge"], act: () => online(true) },
    { name: "online, with moves and no result", stands: ["core.abandon expunge"], act: () => online(false) },
  ];
  it.each(taken)("after a match played ($name) and then taken out by a withdrawal: nothing stands, so the clock waits for the next match", async (c) => {
    const at = await c.act();
    await withdrawEntrantCascade(at.auth, at.leaver);
    expect(await expunges(at.fixtureId), "premise: what the cascade left").toEqual(c.stands);
    await buy(at);
    expect((await passRow(at.competitionId)).clock_started_at).toBeNull();
    await startNextMatch(at.auth, at.divisionId);
    expect((await passRow(at.competitionId)).clock_started_at).not.toBeNull();
  }, 60_000);

  it("after such a match came back with a Reinstate: it stands again, so the clock starts", async () => {
    const at = await onCourt(true);
    await withdrawEntrantCascade(at.auth, at.leaver);
    await patchEntrant(at.auth, at.leaver, { status: "confirmed" });
    expect(await expunges(at.fixtureId), "premise: the expunge is taken back").not.toContain("core.abandon expunge");
    await buy(at);
    const row = await passRow(at.competitionId);
    expect(row.clock_started_at).toEqual(row.purchased_at);
  });

  it("after a match abandoned before it started, and nothing else: the clock waits", async () => {
    const s = await unpassed("league");
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.abandon", payload: { reason: "rain" } });
    await buy(s);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();
  });

  it("after a double walkover and nothing else: nobody has played, so the clock waits", async () => {
    const s = await unpassed();
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.forfeit", payload: { by: "both", reason: "walkover" } });
    await buy(s);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();
  });

  it("after a match that was started and taken back: nothing stands, so the clock waits", async () => {
    const s = await unpassed();
    const start = await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 1, type: "core.void", payload: { event_id: start.event_id } });
    await buy(s);
    expect((await passRow(s.competitionId)).clock_started_at).toBeNull();
  });

  it("a second delivery of the same payment moves neither the purchase, the clock nor the stop", async () => {
    const s = await unpassed();
    const intent = `pi_clock_${randomUUID()}`;
    const args = { orgId: s.auth.orgId, competitionId: s.competitionId, paymentIntent: intent, passKey: "event_pass" as const };
    expect((await recordPassPurchase(args)).recorded).toBe(true);
    await sql`
      update competition_passes
         set purchased_at = purchased_at - interval '240 hours', safety_stop_at = safety_stop_at - interval '240 hours'
       where competition_id = ${s.competitionId}`;
    const before = await passRow(s.competitionId);
    await scoreEvent(s.auth, s.fixtureIds[0]!, { expected_seq: 0, type: "core.start", payload: {} });
    const played = await passRow(s.competitionId);
    expect((await recordPassPurchase(args)).recorded).toBe(false);
    expect(await passRow(s.competitionId)).toEqual(played);
    expect([played.purchased_at, played.safety_stop_at]).toEqual([before.purchased_at, before.safety_stop_at]);
  });
});

describe.skipIf(!HAS_DB)("what the tenant role may do to a pass", () => {
  it("it may start a waiting clock of its own organisation, and nothing else", async () => {
    const mine = await competition(orgId);
    await forgePass(mine, orgId, { boughtDaysAgo: 1, firstMatchDay: null });
    const foreignOrg = await communityOrg();
    const foreign = await competition(foreignOrg);
    await forgePass(foreign, foreignOrg, { boughtDaysAgo: 1, firstMatchDay: null });
    const start = (id: string) => withTenant(orgId, async (tx) => (await tx`update competition_passes set clock_started_at = now() where competition_id = ${id}`).count);
    const refused = async (p: Promise<unknown>) => p.then(() => "allowed", (e: { code?: string }) => e.code);

    expect(await start(foreign), "another organisation's pass").toBe(0);
    expect(await start(mine), "a waiting clock").toBe(1);
    expect(await start(mine), "a started clock does not restart").toBe(0);
    expect(
      await withTenant(orgId, async (tx) => (await tx`update competition_passes set clock_started_at = null where competition_id = ${mine}`).count),
      "nor does it clear",
    ).toBe(0);
    const waiting = await competition(orgId);
    await forgePass(waiting, orgId, { boughtDaysAgo: 1, firstMatchDay: null });
    // 42501: insufficient privilege (a column with no grant, and a row the policy's check refuses).
    for (const [label, write] of [
      ["the purchase date", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set purchased_at = now() where competition_id = ${waiting}`))],
      ["the stop", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set safety_stop_at = now() where competition_id = ${waiting}`))],
      // Each write alone is refused by the policy as well; beside a legal start only the column grant stands in the way.
      ["the stop, beside a start", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set clock_started_at = now(), safety_stop_at = now() where competition_id = ${waiting}`))],
      ["a start that is no start", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set clock_started_at = null where competition_id = ${waiting}`))],
      // A start is dated by the database: the present, and nothing before or after it.
      ["a start 400 days ago", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set clock_started_at = now() - interval '9600 hours' where competition_id = ${waiting}`))],
      ["a start two minutes ago", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set clock_started_at = now() - interval '2 minutes' where competition_id = ${waiting}`))],
      ["a start in two minutes", () => withTenant(orgId, async (tx) => void (await tx`update competition_passes set clock_started_at = now() + interval '2 minutes' where competition_id = ${waiting}`))],
      ["a delete", () => withTenant(orgId, async (tx) => void (await tx`delete from competition_passes where competition_id = ${waiting}`))],
    ] as const) {
      expect(await refused(write()), label).toBe("42501");
    }
    expect((await passRow(waiting)).clock_started_at, "and none of them left a trace").toBeNull();
  });

  // Naming a row makes Postgres ask the read policy too, which hides another organisation's pass by itself. A write that names none does not.
  it("a write that names no pass reaches its own organisation's waiting ones only", async () => {
    const [own, other] = [await communityOrg(), await communityOrg()];
    const [mine, foreign] = [await competition(own), await competition(other)];
    await forgePass(mine, own, { boughtDaysAgo: 1, firstMatchDay: null });
    await forgePass(foreign, other, { boughtDaysAgo: 1, firstMatchDay: null });
    expect(await withTenant(own, async (tx) => (await tx`update competition_passes set clock_started_at = now()`).count)).toBe(1);
    expect((await passRow(mine)).clock_started_at).not.toBeNull();
    expect((await passRow(foreign)).clock_started_at).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("starts_pass_clock", () => {
  /** Two online boards of one round: the first has moves on file, the second has a game with none. */
  let moved: string;
  let unmoved: string;
  beforeAll(async () => {
    const r = await seedOnlineChessRound({ fixtures: 2, scheduledAt: new Date(Date.now() - 5 * 60_000) });
    [moved, unmoved] = [r.boards[0]!.fixtureId, r.boards[1]!.fixtureId];
    for (const [f, moves] of [[moved, ["e2e4"]], [unmoved, []]] as const) {
      await sql`
        insert into fixture_external_play (fixture_id, org_id, status, scheduled_at_basis, moves_uci, move_count)
        values (${f}, ${r.orgId}, 'pending', now(), ${sql.json(moves)}, ${moves.length})`;
    }
  });
  /** Of a match with no online game unless one is named. */
  const starts = async (type: string, payload: unknown = {}, fixtureId: string = randomUUID()) => {
    const [row] = await sql<{ v: boolean | null }[]>`select starts_pass_clock(${fixtureId}, ${type}, ${sql.json(payload as never)}) as v`;
    return row!.v;
  };

  it("no forfeit reason that only a withdrawal may record starts it; every other reason does", async () => {
    let cascade = 0;
    for (const reason of CASCADE_ONLY_FORFEIT_REASONS) {
      expect(await starts("core.forfeit", { by: "x", reason }), reason).toBe(false);
      cascade++;
    }
    const reasons = (CORE_EVENT_SCHEMAS["core.forfeit"].shape.reason as { options: readonly string[] }).options;
    let others = 0;
    for (const reason of reasons.filter((r) => !(CASCADE_ONLY_FORFEIT_REASONS as readonly string[]).includes(r))) {
      expect(await starts("core.forfeit", { by: "x", reason }), reason).toBe(true);
      others++;
    }
    console.log(`event pass clock: forfeit reasons checked=${cascade + others} (cascade-only ${cascade})`);
    expect(cascade).toBeGreaterThan(0);
    expect(others).toBeGreaterThan(0);
  });

  /** The events that close a match without saying it was played. */
  const CLOSINGS: [string, string, Record<string, unknown>, { withMoves: boolean }][] = [
    ["a withdrawal's forfeit", "core.forfeit", { by: "x", reason: "withdrew" }, { withMoves: true }],
    ["a forfeit by both sides", "core.forfeit", { by: "both", reason: "walkover" }, { withMoves: true }],
    ["an abandon", "core.abandon", { reason: "rain" }, { withMoves: true }],
    ["the organiser's No result", "core.abandon", { reason: "x", noResult: true }, { withMoves: true }],
    ["a withdrawal's expunge, which takes the match out of the table", "core.abandon", { reason: "withdrawn", expunge: true }, { withMoves: false }],
  ];
  it("an event that closes a match is play only if that match has online moves on file, and an expunge never is", async () => {
    let checked = 0;
    for (const [name, type, payload, { withMoves }] of CLOSINGS) {
      expect(
        { none: await starts(type, payload), unmoved: await starts(type, payload, unmoved), moved: await starts(type, payload, moved) },
        name,
      ).toEqual({ none: false, unmoved: false, moved: withMoves });
      checked++;
    }
    console.log(`event pass clock: closing events checked=${checked}`);
    expect(checked).toBe(5);
    expect(await starts("core.note", { text: "x" }, moved), "an annotation is never play").toBe(false);
  });

  it("a forfeit by one side is a result, and a payload without the fields is an answer, never null", async () => {
    expect(await starts("core.forfeit", { by: "x", reason: "walkover" })).toBe(true);
    expect(await starts("core.forfeit", {})).toBe(true);
    expect(await starts("core.abandon", {})).toBe(false);
  });

  /** Design §4: the first match "scored or started". Started, scored, or awarded to one side, is play; taking back, annotating, pausing, naming who
   *  is on the court, and abandoning is not. One line per event type the engine's kernel declares, so a type it adds tomorrow fails here until it is classed. */
  const KERNEL: Record<keyof typeof CORE_EVENT_SCHEMAS, boolean> = {
    "core.start": true,
    "core.forfeit": true,
    "core.abandon": false,
    "core.settle": true,
    // Time called on a timed match: the app admits it only once the match is under way (lib/time-called-policy.ts).
    "core.time_called": true,
    "core.void": false,
    "core.finalize": false,
    "core.note": false,
    "core.award": false,
    "core.suspend": false,
    "core.resume": false,
    "core.lineup.substitution": false,
    "core.lineup.replacement": false,
    "core.lineup.position": false,
    "core.lineup.retirement": false,
    "core.lineup.entry": false,
  };

  it("every event type the engine declares is classed: each kernel type as listed, and every sport's own types start it", async () => {
    expect(Object.keys(KERNEL).sort()).toEqual(Object.keys(CORE_EVENT_SCHEMAS).sort());
    let kernel = 0;
    for (const [type, expected] of Object.entries(KERNEL)) {
      expect(await starts(type), type).toBe(expected);
      kernel++;
    }
    const types: string[] = [];
    const sports = forEachSport(({ module }) => {
      types.push(...Object.keys(module.eventSchemas ?? {}).filter((t) => !(t in CORE_EVENT_SCHEMAS)));
    });
    const rows = await sql<{ type: string; v: boolean | null }[]>`
      select t.type, starts_pass_clock(gen_random_uuid(), t.type, '{}'::jsonb) as v from unnest(${types}::text[]) as t(type)`;
    expect(rows.filter((r) => r.v !== true).map((r) => r.type)).toEqual([]);
    console.log(`event pass clock: event types checked=${kernel + rows.length} (kernel ${kernel}, sports' own ${rows.length})`, sports);
    expect(kernel).toBeGreaterThan(0);
    expect(rows.length).toBe(types.length);
    expect(rows.length).toBeGreaterThan(0);
  });
});
