// Whole-venue hours and dates: one write for every court ticked, all of them or none. Hours and dates are separate writes
// so that two people (or two tabs) editing one each cannot overwrite the other's. Generic sport only: nothing here reads
// the sport, a fixture is just an instant on a court.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, type Tx } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createApiKey } from "@/server/usecases/api-keys";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { PUT as putHoursRoute } from "@/app/api/v1/orgs/[id]/venues/[venueId]/hours/route";
import { DELETE as clearDatesRoute, PUT as putDatesRoute } from "@/app/api/v1/orgs/[id]/venues/[venueId]/dates/route";
import {
  archiveCourt,
  createCourt,
  createVenue,
  getVenue,
  putCourtCalendar,
  type CourtException,
  type CourtHoursRange,
} from "../venues";
import { clearVenueDates, putVenueDates, putVenueHours } from "../venue-calendar";

const HAS_DB = !!process.env.DATABASE_URL;

const WEEKDAYS: CourtHoursRange[] = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_min: 540, close_min: 1320 }));
const SUNDAY: CourtHoursRange[] = [{ weekday: 0, open_min: 600, close_min: 720 }];
const closed = (date: string): CourtException => ({ date, closed: true, open_min: null, close_min: null });
const special = (date: string): CourtException => ({ date, closed: false, open_min: 600, close_min: 900 });

const orgIds: string[] = [];

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [org] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"VCal " + suffix}, ${"vcal-" + suffix}) returning id`;
  orgIds.push(org!.id);
  return { orgId: org!.id, via: "session", userId: null, role: "owner", keyId: null };
}

/** A venue whose courts all hold `hours` and `exceptions`. */
async function seedVenue(
  auth: AuthCtx,
  courts: number,
  calendar: { hours: CourtHoursRange[]; exceptions: CourtException[] } = { hours: [], exceptions: [] },
): Promise<{ venueId: string; courtIds: string[] }> {
  const venue = await createVenue(auth, { name: `Hall ${randomUUID().slice(0, 6)}`, address: null, sort: 0 });
  const courtIds: string[] = [];
  for (let n = 1; n <= courts; n++) {
    const court = await createCourt(auth, venue.id, { name: `Court ${n}`, sort: n, tags: [] });
    await putCourtCalendar(auth, court.id, calendar);
    courtIds.push(court.id);
  }
  return { venueId: venue.id, courtIds };
}

/** One unplayed match on each court, all at `at`. */
async function seedMatches(auth: AuthCtx, courtIds: string[], at: string): Promise<void> {
  const comp = await createCompetition(auth, {
    name: `Comp ${randomUUID().slice(0, 6)}`,
    visibility: "private",
    branding: {},
    ends_on: "2030-12-31",
  });
  const division = await createDivision(auth, comp.id, {
    name: "Div",
    slug: `div-${randomUUID().slice(0, 6)}`,
    sport_key: "generic",
    variant_key: "score",
    config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const [stage] = await sql<{ id: string }[]>`
    insert into stages (division_id, seq, kind, name) values (${division.id}, 1, 'league', 'Stage 1') returning id`;
  for (const [i, courtId] of courtIds.entries()) {
    await sql`
      insert into fixtures (stage_id, division_id, round_no, seq_in_round, court_id, status, scheduled_at)
      values (${stage!.id}, ${division.id}, 1, ${i + 1}, ${courtId}, 'scheduled', ${at})`;
  }
}

async function calendarOf(auth: AuthCtx, venueId: string, courtId: string) {
  const court = (await getVenue(auth, venueId)).courts.find((c) => c.id === courtId);
  if (!court) throw new Error(`court ${courtId} is not in the venue read`);
  return { hours: court.hours, exceptions: court.exceptions };
}

/**
 * Runs `next` while another connection is part way through saving `courtId`: that save holds the court's row and has
 * written, not committed. It commits once `next` waits for it, or has ended without waiting. Answers how `next` ended.
 */
async function duringASave<T>(
  courtId: string,
  write: (tx: Tx) => Promise<unknown>,
  next: () => Promise<T>,
): Promise<PromiseSettledResult<T>> {
  let holding!: (pid: number) => void;
  const held = new Promise<number>((resolve) => (holding = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const save = sql.begin(async (tx) => {
    const [me] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await tx`select id from courts where id = ${courtId} for no key update`;
    await write(tx);
    holding(me!.pid);
    await released;
  });
  try {
    const pid = await held;
    let ended = false;
    const outcome = Promise.allSettled([next()]).then(([result]) => {
      ended = true;
      return result;
    });
    await expect
      .poll(async () => ended || (await sql`select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`).length > 0, { timeout: 10_000 })
      .toBe(true);
    release();
    return await outcome;
  } finally {
    release();
    await save;
  }
}

describe.skipIf(!HAS_DB)("whole-venue hours and dates", () => {
  afterAll(async () => {
    for (const id of orgIds) {
      // Matches first, then courts: both foreign keys refuse, and one `delete from organizations` cannot order them.
      await sql`delete from competitions where org_id = ${id}`;
      await sql`delete from courts where org_id = ${id}`;
      await sql`delete from organizations where id = ${id}`;
    }
  });

  it("getVenue reads one venue with its courts and calendars, archived courts included; another org gets a 404", async () => {
    const auth = await seedOrg();
    const calendar = { hours: SUNDAY, exceptions: [closed("2026-12-25")] };
    const { venueId, courtIds } = await seedVenue(auth, 2, calendar);
    await seedVenue(auth, 1);
    await archiveCourt(auth, courtIds[1]!);

    const venue = await getVenue(auth, venueId);
    expect(venue.id).toBe(venueId);
    expect(venue.courts.map((c) => c.id)).toEqual(courtIds);
    expect(venue.courts.map((c) => c.archived_at !== null)).toEqual([false, true]);
    expect(venue.courts[0]).toMatchObject(calendar);
    expect(venue.courts.every((c) => !Number.isNaN(+new Date(c.created_at)))).toBe(true);

    await expect(getVenue(await seedOrg(), venueId)).rejects.toMatchObject({ status: 404, code: "VENUE_NOT_FOUND" });
  });

  it("saving hours for six courts leaves their dates alone, and saving dates leaves their hours alone", async () => {
    const auth = await seedOrg();
    const dates = [closed("2026-12-25"), special("2026-12-26")];
    const { venueId, courtIds } = await seedVenue(auth, 6, { hours: SUNDAY, exceptions: dates });

    // A court sent twice is one court.
    expect(await putVenueHours(auth, venueId, { court_ids: [...courtIds, courtIds[0]!], hours: WEEKDAYS })).toEqual({
      courts: 6,
      strandedFixtureCount: 0,
      newlyStrandedFixtureCount: 0,
    });
    for (const id of courtIds) {
      expect(await calendarOf(auth, venueId, id)).toEqual({ hours: WEEKDAYS, exceptions: dates });
    }

    await putVenueDates(auth, venueId, {
      court_ids: courtIds, from: "2027-01-01", to: "2027-01-02", rule: { closed: true }, replace: false,
    });
    for (const id of courtIds) {
      expect(await calendarOf(auth, venueId, id)).toEqual({
        hours: WEEKDAYS,
        exceptions: [...dates, closed("2027-01-01"), closed("2027-01-02")],
      });
    }

    // An empty week is a real answer (open all day), and it still leaves the dates.
    await putVenueHours(auth, venueId, { court_ids: courtIds, hours: [] });
    expect(await calendarOf(auth, venueId, courtIds[5]!)).toEqual({
      hours: [],
      exceptions: [...dates, closed("2027-01-01"), closed("2027-01-02")],
    });
  });

  it("writes nothing when one court is another venue's, another organisation's or archived", async () => {
    const auth = await seedOrg();
    const before = { hours: SUNDAY, exceptions: [closed("2026-12-25")] };
    const { venueId, courtIds } = await seedVenue(auth, 3, before);
    const [mine, , archived] = courtIds as [string, string, string];
    await archiveCourt(auth, archived);
    const sibling = (await seedVenue(auth, 1)).courtIds[0]!;
    const otherOrg = await seedOrg();
    const foreign = await seedVenue(otherOrg, 1);

    const strangers = { sibling, foreign: foreign.courtIds[0]!, archived };
    for (const [who, stranger] of Object.entries(strangers)) {
      const court_ids = [mine, stranger];
      const range = { court_ids, from: "2026-12-24", to: "2026-12-26" };
      const refused = { status: 404, code: "COURT_NOT_FOUND" };
      await expect(putVenueHours(auth, venueId, { court_ids, hours: WEEKDAYS }), who).rejects.toMatchObject(refused);
      await expect(putVenueDates(auth, venueId, { ...range, rule: { closed: true }, replace: true }), who).rejects.toMatchObject(refused);
      await expect(clearVenueDates(auth, venueId, range), who).rejects.toMatchObject(refused);
      expect(await calendarOf(auth, venueId, mine), who).toEqual(before);
    }
    expect(await calendarOf(otherOrg, foreign.venueId, foreign.courtIds[0]!)).toEqual({ hours: [], exceptions: [] });

    await expect(putVenueHours(auth, foreign.venueId, { court_ids: foreign.courtIds, hours: WEEKDAYS }))
      .rejects.toMatchObject({ status: 404, code: "VENUE_NOT_FOUND" });
  });

  it("refuses overlapping hours before it writes", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 2, { hours: SUNDAY, exceptions: [] });
    await expect(
      putVenueHours(auth, venueId, {
        court_ids: courtIds,
        hours: [{ weekday: 1, open_min: 540, close_min: 720 }, { weekday: 1, open_min: 700, close_min: 900 }],
      }),
    ).rejects.toMatchObject({ status: 422, code: "COURT_HOURS_OVERLAP" });
    expect((await calendarOf(auth, venueId, courtIds[0]!)).hours).toEqual(SUNDAY);
  });

  it("closing a range over a special opening is a 409 naming the dates and writes nothing; replace goes through", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 3);
    const [plain, first, second] = courtIds as [string, string, string];
    await putCourtCalendar(auth, first, { hours: [], exceptions: [special("2026-12-26"), closed("2026-12-25")] });
    await putCourtCalendar(auth, second, { hours: [], exceptions: [special("2026-12-24"), special("2026-12-26"), special("2027-02-01")] });
    const close = { court_ids: courtIds, from: "2026-12-24", to: "2026-12-26", rule: { closed: true as const } };

    await expect(putVenueDates(auth, venueId, { ...close, replace: false })).rejects.toMatchObject({
      status: 409,
      code: "SPECIAL_OPENING_EXISTS",
      extra: { dates: ["2026-12-24", "2026-12-26"] },
    });
    expect((await calendarOf(auth, venueId, plain)).exceptions).toEqual([]);
    expect((await calendarOf(auth, venueId, first)).exceptions).toEqual([closed("2026-12-25"), special("2026-12-26")]);

    await putVenueDates(auth, venueId, { ...close, replace: true });
    const holiday = ["2026-12-24", "2026-12-25", "2026-12-26"].map(closed);
    expect((await calendarOf(auth, venueId, plain)).exceptions).toEqual(holiday);
    expect((await calendarOf(auth, venueId, first)).exceptions).toEqual(holiday);
    expect((await calendarOf(auth, venueId, second)).exceptions).toEqual([...holiday, special("2027-02-01")]);
  });

  it("asks only about an opening the write would change: the same times again go through, other times do not", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 2, { hours: [], exceptions: [closed("2026-12-25")] });
    const day = { court_ids: courtIds, from: "2026-12-25", to: "2026-12-25", replace: false };
    const open = (open_min: number, close_min: number) => ({ closed: false as const, open_min, close_min });

    // Over a closure there is nothing to ask about.
    await putVenueDates(auth, venueId, { ...day, rule: open(600, 900) });
    await putVenueDates(auth, venueId, { ...day, rule: open(600, 900) });
    await expect(putVenueDates(auth, venueId, { ...day, rule: open(600, 960) }))
      .rejects.toMatchObject({ code: "SPECIAL_OPENING_EXISTS" });
    expect((await calendarOf(auth, venueId, courtIds[1]!)).exceptions).toEqual([special("2026-12-25")]);
  });

  it("waits for a save of the same courts under way, then asks about the special opening that save set", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 1);
    const [court] = courtIds as [string];
    const second = await duringASave(
      court,
      (tx) => tx`
        insert into court_exceptions (court_id, org_id, date, closed, open_min, close_min)
        values (${court}, ${auth.orgId}, '2026-12-25', false, 600, 900)`,
      () => putVenueDates(auth, venueId, {
        court_ids: courtIds, from: "2026-12-25", to: "2026-12-25", rule: { closed: true }, replace: false,
      }),
    );
    expect(second).toMatchObject({ status: "rejected", reason: { code: "SPECIAL_OPENING_EXISTS" } });
    expect((await calendarOf(auth, venueId, court)).exceptions).toEqual([special("2026-12-25")]);
  }, 20_000);

  it("one court's calendar save waits for a whole-venue save too, so two overlapping weeks are never both stored", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 1);
    const [court] = courtIds as [string];
    const week = [{ weekday: 1, open_min: 600, close_min: 900 }];
    const second = await duringASave(
      court,
      (tx) => tx`
        insert into court_hours (court_id, org_id, weekday, open_min, close_min)
        values (${court}, ${auth.orgId}, 1, 540, 1320)`,
      () => putCourtCalendar(auth, court, { hours: week, exceptions: [] }),
    );
    expect(second).toMatchObject({ status: "fulfilled" });
    expect((await calendarOf(auth, venueId, court)).hours).toEqual(week);
  }, 20_000);

  it("clearing removes the dates in the range from the courts named, and nothing else", async () => {
    const auth = await seedOrg();
    const exceptions = [closed("2026-12-23"), closed("2026-12-24"), special("2026-12-26"), closed("2026-12-27")];
    const { venueId, courtIds } = await seedVenue(auth, 3, { hours: SUNDAY, exceptions });
    const [a, b, untouched] = courtIds as [string, string, string];

    const range = { court_ids: [a, b], from: "2026-12-24", to: "2026-12-26" };
    expect(await clearVenueDates(auth, venueId, range)).toEqual({ courts: 2, strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 });
    // Nothing left in the range: the same call again is not an error.
    expect(await clearVenueDates(auth, venueId, range)).toEqual({ courts: 2, strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 });
    for (const id of [a, b]) {
      expect(await calendarOf(auth, venueId, id)).toEqual({
        hours: SUNDAY,
        exceptions: [closed("2026-12-23"), closed("2026-12-27")],
      });
    }
    expect(await calendarOf(auth, venueId, untouched)).toEqual({ hours: SUNDAY, exceptions });
  });

  it("counts the matches outside the hours on the courts saved, and which of them this write left there", async () => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 3);
    // Tuesday 18 August 2026, 10:00 UTC; the organisation has no timezone set, so its day is UTC's. Court 3 has no match.
    await seedMatches(auth, courtIds.slice(0, 2), "2026-08-18T10:00:00.000Z");
    const day = { court_ids: courtIds, from: "2026-08-18", to: "2026-08-18" };
    const counts = (courts: number, strandedFixtureCount: number, newlyStrandedFixtureCount: number) =>
      ({ courts, strandedFixtureCount, newlyStrandedFixtureCount });

    const close = { ...day, rule: { closed: true as const }, replace: false };
    expect(await putVenueDates(auth, venueId, close)).toEqual(counts(3, 2, 2));
    // Closed already: both are still outside, and this write put neither there.
    expect(await putVenueDates(auth, venueId, close)).toEqual(counts(3, 2, 0));
    // The other court's match is outside too, but that court was not saved.
    expect(await putVenueDates(auth, venueId, { ...close, court_ids: [courtIds[0]!] })).toEqual(counts(1, 1, 0));

    expect(await clearVenueDates(auth, venueId, day)).toEqual(counts(3, 0, 0));
    expect(await putVenueHours(auth, venueId, { court_ids: courtIds, hours: SUNDAY })).toEqual(counts(3, 2, 2));
    // Opening the day by hand frees them; taking that opening away strands them again.
    expect(await putVenueDates(auth, venueId, { ...day, rule: { closed: false, open_min: 0, close_min: 1440 }, replace: false }))
      .toEqual(counts(3, 0, 0));
    expect(await clearVenueDates(auth, venueId, day)).toEqual(counts(3, 2, 2));
  });

  it("reads a closed date in the organisation's own day, not UTC's", async () => {
    const auth = await seedOrg();
    await sql`update organizations set timezone = 'Pacific/Auckland' where id = ${auth.orgId}`;
    const { venueId, courtIds } = await seedVenue(auth, 1);
    // 20:00 on the 18th in UTC is 08:00 on the 19th in Auckland (UTC+12 in August).
    await seedMatches(auth, courtIds, "2026-08-18T20:00:00.000Z");
    const close = (date: string) =>
      putVenueDates(auth, venueId, { court_ids: courtIds, from: date, to: date, rule: { closed: true }, replace: false });
    expect(await close("2026-08-18")).toMatchObject({ strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 });
    expect(await close("2026-08-19")).toMatchObject({ strandedFixtureCount: 1, newlyStrandedFixtureCount: 1 });
  });

  // An id is the same id in either case: the database reads it so.
  it.each([
    ["in upper case", (id: string) => [id.toUpperCase()]],
    ["in both cases", (id: string) => [id.toUpperCase(), id]],
  ])("a court id sent %s is one court, and its match is counted", async (_, sent) => {
    const auth = await seedOrg();
    const { venueId, courtIds } = await seedVenue(auth, 1);
    await seedMatches(auth, courtIds, "2026-08-18T10:00:00.000Z");
    expect(
      await putVenueDates(auth, venueId, {
        court_ids: sent(courtIds[0]!), from: "2026-08-18", to: "2026-08-18", rule: { closed: true }, replace: false,
      }),
    ).toEqual({ courts: 1, strandedFixtureCount: 1, newlyStrandedFixtureCount: 1 });
  });

  describe("routes", () => {
    /** An organisation with one two-court venue, and a caller holding a key of each scope. */
    async function door() {
      const auth = await seedOrg();
      // No plan grants API writes; the scope is under test here, not the plan.
      for (const feature of ["api.access", "api.write"]) {
        await sql`
          insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
          values (${auth.orgId}, ${feature}, true, 'test')`;
      }
      const { venueId, courtIds } = await seedVenue(auth, 2);
      const keyed = async (scope: "read" | "manage") => (await createApiKey(auth, { name: scope, scopes: [scope] })).secret;
      const secrets = { read: await keyed("read"), manage: await keyed("manage") };
      const send = async (
        route: typeof putHoursRoute,
        method: "PUT" | "DELETE",
        tail: "hours" | "dates",
        body: unknown,
        scope: keyof typeof secrets = "manage",
      ) => {
        const res = await route(
          new Request(`https://test.local/api/v1/orgs/${auth.orgId}/venues/${venueId}/${tail}`, {
            method,
            headers: { authorization: `Bearer ${secrets[scope]}`, "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
          { params: Promise.resolve({ id: auth.orgId, venueId }) },
        );
        return { status: res.status, body: await res.json() };
      };
      return { auth, venueId, courtIds, send };
    }

    it("a manage key writes hours, a closure and its removal; a read key writes none of them", async () => {
      const { auth, venueId, courtIds, send } = await door();
      const range = { court_ids: courtIds, from: "2026-12-24", to: "2026-12-26" };
      const calls = [
        [putHoursRoute, "PUT", "hours", { court_ids: courtIds, hours: WEEKDAYS }],
        [putDatesRoute, "PUT", "dates", { ...range, rule: { closed: true } }],
        [clearDatesRoute, "DELETE", "dates", range],
      ] as const;
      const empty = { hours: [], exceptions: [] };
      for (const [route, method, tail, body] of calls) {
        expect((await send(route, method, tail, body, "read")).status, `${method} ${tail}`).toBe(403);
      }
      expect(await calendarOf(auth, venueId, courtIds[0]!)).toEqual(empty);
      for (const [route, method, tail, body] of calls) {
        const res = await send(route, method, tail, body);
        expect(res, `${method} ${tail}`).toMatchObject({
          status: 200,
          body: { ok: true, data: { courts: 2, strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 } },
        });
      }
      expect(await calendarOf(auth, venueId, courtIds[1]!)).toEqual({ hours: WEEKDAYS, exceptions: [] });
    });

    it("the special-opening refusal carries its dates to the caller, for the form to name", async () => {
      const { courtIds, send } = await door();
      const day = { court_ids: courtIds, from: "2026-12-26", to: "2026-12-26" };
      expect((await send(putDatesRoute, "PUT", "dates", { ...day, rule: { closed: false, open_min: 600, close_min: 900 } })).status).toBe(200);
      expect(await send(putDatesRoute, "PUT", "dates", { ...day, rule: { closed: true } })).toMatchObject({
        status: 409,
        body: { ok: false, error: { code: "SPECIAL_OPENING_EXISTS", dates: ["2026-12-26"] } },
      });
    });

    it("refuses a body it cannot mean, and writes nothing", async () => {
      const { auth, venueId, courtIds, send } = await door();
      const range = { court_ids: courtIds, from: "2026-01-01", to: "2026-01-31" };
      const rule = { closed: true };
      const refused: Record<string, Parameters<typeof send>> = {
        "from after to": [putDatesRoute, "PUT", "dates", { ...range, from: "2026-02-01", rule }],
        "367 days": [putDatesRoute, "PUT", "dates", { ...range, to: "2027-01-02", rule }],
        "no such day": [putDatesRoute, "PUT", "dates", { ...range, to: "2026-02-30", rule }],
        "no courts": [putDatesRoute, "PUT", "dates", { ...range, court_ids: [], rule }],
        "closed with times": [putDatesRoute, "PUT", "dates", { ...range, rule: { closed: true, open_min: 1, close_min: 2 } }],
        "opens after it closes": [putDatesRoute, "PUT", "dates", { ...range, rule: { closed: false, open_min: 900, close_min: 600 } }],
        "clear, from after to": [clearDatesRoute, "DELETE", "dates", { ...range, from: "2026-02-01" }],
        "clear, 367 days": [clearDatesRoute, "DELETE", "dates", { ...range, to: "2027-01-02" }],
        // A week left out is not an empty week: it would open every court all day.
        "hours left out": [putHoursRoute, "PUT", "hours", { court_ids: courtIds }],
        "hours open after close": [putHoursRoute, "PUT", "hours", { court_ids: courtIds, hours: [{ weekday: 1, open_min: 900, close_min: 600 }] }],
      };
      let checked = 0;
      for (const [why, call] of Object.entries(refused)) {
        expect((await send(...call)).status, why).toBe(400);
        checked++;
      }
      expect(checked).toBe(10);
      expect(await calendarOf(auth, venueId, courtIds[0]!)).toEqual({ hours: [], exceptions: [] });

      // A date by the calendar the body is read with, but there is no year 0 to store it in.
      const yearZero = { ...range, from: "0000-12-31", to: "0001-01-01" };
      for (const call of [[putDatesRoute, "PUT", "dates", { ...yearZero, rule }], [clearDatesRoute, "DELETE", "dates", yearZero]] as Parameters<typeof send>[]) {
        expect(await send(...call), call[1]).toMatchObject({ status: 422, body: { ok: false, error: { code: "DATE_OUT_OF_RANGE" } } });
      }
      expect(await calendarOf(auth, venueId, courtIds[0]!)).toEqual({ hours: [], exceptions: [] });

      // The longest range allowed, 366 days with both ends counted.
      expect((await send(putDatesRoute, "PUT", "dates", { ...range, to: "2027-01-01", rule })).status).toBe(200);
      const { exceptions } = await calendarOf(auth, venueId, courtIds[0]!);
      expect([exceptions.length, exceptions[0]!.date, exceptions.at(-1)!.date]).toEqual([366, "2026-01-01", "2027-01-01"]);
    });
  });
});
