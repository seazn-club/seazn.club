// An Event Pass takes its competition out of the active count, and how long for (#347; owner ruling I2, 2026-12-06, refined 2026-12-08).
//
// The count, the freeze and the create refusal ask one predicate (`liveUnpassedCompetition`), and "a pass row exists" is not it: read that way,
// one purchase bought a free active slot for ever (#347). The bound: a competition that holds a pass is out of the count while the pass applies,
// and after that only while a division of it is started and unfinished, so nothing freezes in the middle of an event, and only until 90 days
// after the pass ENDED. Then it counts again, finished or not. The competition's end date has no part in it any more.
//
// The public-dashboard count asks the same predicate, so every case below asks both counts and the create.
//
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PASS_UNDER_WAY_DAYS } from "@/lib/event-pass-window";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "@/server/usecases/competitions";
import { countActiveCompetitions, countPublicDashboards, entersActiveQuota, frozenCompetitionIds } from "@/server/usecases/entitlement-freeze";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

/** The design's and the ruling's hours, typed here and never imported: a pass ends 30 days after its first match (§4) or 90 after its purchase,
 *  and a competition still being played stays out of the count for 90 days after that END. */
const HOURS = { window: 720, stop: 2160, underWay: 2160 };
/** First played this many hours ago: the pass applies, or ended a day ago. */
const LIVE = 240;
const ENDED = HOURS.window + 24;

/** Community org with an explicit subscriptions row. A raw
 *  `insert into organizations` does NOT create one (only lib/auth.ts does), and
 *  the pass arm only fires while the resolved plan is 'community'. */
async function seedCommunityOrg(): Promise<{ orgId: string; auth: AuthCtx }> {
  const s = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`quota-${s}@test.local`}, 'Quota Owner', true) returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"Quota Org " + s}, ${"quota-org-" + s}, ${ownerId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  await sql`
    with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active'
      from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  await invalidateOrgEntitlements(orgId);
  return { orgId, auth: { orgId, via: "session", userId: ownerId, role: "owner", keyId: null } };
}

/** `n` plain ACTIVE (live) competitions, no pass, created just now — so they
 *  are all more recently active than the passed competition below, and the
 *  freeze selector picks the passed one when the org is one over quota. */
async function seedPlainActive(orgId: string, n: number): Promise<void> {
  if (n <= 0) return;
  const s = uniq();
  await sql`
    insert into competitions (org_id, name, slug, status, visibility)
    select ${orgId}, 'Plain ' || g || ' ' || ${s}, ${"plain-" + s + "-"} || g, 'live', 'private'
    from generate_series(1, ${n}) g`;
}

type Divisions = { status: string; archived?: boolean }[];
/** `unplayed`: nobody has started a match, so the pass ends at its stop. */
type Pass = { hoursAgo: number; unplayed?: boolean };

/** One `live` public competition carrying an Event Pass bought (and first played, unless `unplayed`) `hoursAgo` hours ago, with one division per
 *  status given. `created_at` is pinned in the past, so it is the LEAST recently active candidate: the one the freeze selector must pick first.
 *  Its end date is years gone in every case: the date decides nothing. */
async function seedPassedCompetition(orgId: string, pass: Pass, divisions: Divisions = []): Promise<string> {
  const s = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status, visibility, ends_on, created_at)
    values (${orgId}, ${"Passed " + s}, ${"passed-" + s}, 'live', 'public', '2020-02-01', timestamptz '2020-01-01 00:00:00+00')
    returning id`;
  await sql`
    insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
    select ${id}, ${orgId}, t, ${pass.unplayed ? null : sql`t`}, t + make_interval(hours => ${HOURS.stop})
      from (select now() - make_interval(hours => ${pass.hoursAgo}) as t) x`;
  await seedDivisions(orgId, id, divisions);
  await invalidateOrgEntitlements(orgId);
  return id;
}

async function seedDivisions(orgId: string, competitionId: string, divisions: Divisions): Promise<void> {
  for (const d of divisions) {
    await sql`
      insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version, status, archived_at)
      values (${competitionId}, ${orgId}, 'Open', ${"open-" + uniq()}, 'badminton', 'bwf', '{}', '1.0.0', ${d.status}, ${d.archived ? sql`now()` : null})`;
  }
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("a passed competition is out of the active count while its pass applies, and for at most 90 days more while an event is under way (#347, I2)", () => {
  let orgId: string;
  let auth: AuthCtx;
  let limit: number;

  beforeEach(async () => {
    ({ orgId, auth } = await seedCommunityOrg());
    // Read the ceiling rather than hard-coding it — the community cap has moved
    // three times (V112 2, V270 1, V311 5, V319 10) and this suite is about the
    // predicate, not the number.
    const resolved = await getLimit(orgId, "competitions.max_active");
    expect(resolved).not.toBeNull();
    limit = resolved as number;
  });

  const create = (name: string) =>
    createCompetition(auth, { ends_on: "2030-12-31", name: `${name} ${uniq()}`, visibility: "private", branding: {} });

  /** With the plan's ceiling one short of full, does the passed competition take the last slot? `false`: it is out of the count. */
  const takesASlot = async (pass: Pass, divisions: Divisions = []) => {
    await seedPlainActive(orgId, limit - 1);
    await seedPassedCompetition(orgId, pass, divisions);
    const before = await countActiveCompetitions(orgId);
    const dashboards = await countPublicDashboards(orgId);
    const outcome = await create("the next one").then(
      () => "created",
      (e: { status?: number }) => e.status,
    );
    // Both counts and the refusal are one predicate: they must tell the same story. The passed competition is the only public one.
    expect([before, dashboards, outcome]).toEqual(before === limit ? [limit, 1, 402] : [limit - 1, 0, "created"]);
    return before === limit;
  };

  it.each<[string, Divisions]>([
    ["no division", []],
    ["one not started", [{ status: "setup" }]],
    ["one under way", [{ status: "active" }]],
    ["one finished", [{ status: "completed" }]],
  ])("while the pass applies it is out, whatever its divisions are doing: %s", async (_, divisions) => {
    expect(await takesASlot({ hoursAgo: HOURS.window - 1 }, divisions)).toBe(false);
  });

  it("REGRESSION (#347): with no division under way it counts again as soon as the pass has ended, and the next create is refused", async () => {
    expect(await takesASlot({ hoursAgo: HOURS.window + 1 })).toBe(true);
  });

  it("after the pass has ended, a started and unfinished division keeps it out: nothing is taken from an event in play", async () => {
    expect(await takesASlot({ hoursAgo: ENDED }, [{ status: "completed" }, { status: "active" }])).toBe(false);
  });

  // The bound counts from the pass's END, whichever way it ended. Counted from the purchase or from the first match it would fall on another day.
  it.each<[string, Pass, boolean]>([
    ["ended 30 days after the first match, an hour before the 90 days are over", { hoursAgo: HOURS.window + HOURS.underWay - 1 }, false],
    ["ended 30 days after the first match, an hour after", { hoursAgo: HOURS.window + HOURS.underWay + 1 }, true],
    ["ended at the stop with no match started, an hour before", { hoursAgo: HOURS.stop + HOURS.underWay - 1, unplayed: true }, false],
    ["ended at the stop with no match started, an hour after", { hoursAgo: HOURS.stop + HOURS.underWay + 1, unplayed: true }, true],
  ])("a division still under way keeps it out only until 90 days after the pass ended: %s", async (_, pass, counts) => {
    expect(await takesASlot(pass, [{ status: "active" }])).toBe(counts);
  });

  it("the server's figure for that bound is the ruling's", () => {
    expect(PASS_UNDER_WAY_DAYS * 24).toBe(HOURS.underWay);
  });

  it("a division not started yet, a finished one and an archived one do not", async () => {
    expect(await takesASlot({ hoursAgo: ENDED }, [{ status: "setup" }, { status: "scheduled" }, { status: "completed" }, { status: "active", archived: true }])).toBe(true);
  });

  it("a started division buys nothing for a competition with no pass", async () => {
    await seedPlainActive(orgId, limit);
    const [any] = await sql<{ id: string }[]>`select id from competitions where org_id = ${orgId} limit 1`;
    await seedDivisions(orgId, any!.id, [{ status: "active" }]);
    expect(await countActiveCompetitions(orgId)).toBe(limit);
  });

  /** Let `hours` pass for this competition's pass. */
  const later = (competitionId: string, hours: number) => sql`
    update competition_passes set purchased_at = purchased_at - make_interval(hours => ${hours}), clock_started_at = clock_started_at - make_interval(hours => ${hours}),
           safety_stop_at = safety_stop_at - make_interval(hours => ${hours}) where competition_id = ${competitionId}`;

  it("the freeze follows: never while the pass applies or an event is under way, and the competition is the first to freeze after both", async () => {
    await seedPlainActive(orgId, limit);
    const compId = await seedPassedCompetition(orgId, { hoursAgo: LIVE }, [{ status: "active" }]);
    expect([...(await frozenCompetitionIds(orgId))], "the pass applies").toEqual([]);
    await later(compId, ENDED - LIVE);
    expect([...(await frozenCompetitionIds(orgId))], "ended in the middle of the event").toEqual([]);
    await sql`update divisions set status = 'completed' where competition_id = ${compId}`;
    expect([...(await frozenCompetitionIds(orgId))], "ended, and the event is over").toEqual([compId]);
  });

  it("90 days after the pass ended, an event still under way freezes at the next read: nothing is deleted, and room brings it back", async () => {
    await seedPlainActive(orgId, limit);
    const compId = await seedPassedCompetition(orgId, { hoursAgo: HOURS.window + HOURS.underWay - 1 }, [{ status: "active" }]);
    const held = () => sql`
      select (select count(*)::int from competitions where org_id = ${orgId}) as competitions, (select count(*)::int from divisions where org_id = ${orgId}) as divisions,
             (select count(*)::int from competition_passes where org_id = ${orgId}) as passes, (select visibility from competitions where id = ${compId}) as visibility`;
    const was = await held();
    expect([...(await frozenCompetitionIds(orgId))], "an hour before").toEqual([]);
    await later(compId, 2);
    // Nothing is written when the hour passes: the first read after it decides, and stores what it decided.
    const marked = async () => (await sql<{ id: string }[]>`select id from competitions where org_id = ${orgId} and frozen_at is not null`).map((r) => r.id);
    expect(await marked(), "no read yet").toEqual([]);
    expect([...(await frozenCompetitionIds(orgId))], "an hour after").toEqual([compId]);
    expect(await marked()).toEqual([compId]);
    expect(await held()).toEqual(was);
    await sql`update competitions set status = 'archived' where id = (select id from competitions where org_id = ${orgId} and id <> ${compId} limit 1)`;
    expect([...(await frozenCompetitionIds(orgId))], "one other archived").toEqual([]);
  });

  it("reopening asks the same question: free inside the 90 days, a slot after them", async () => {
    const compId = await seedPassedCompetition(orgId, { hoursAgo: HOURS.window + HOURS.underWay - 1 }, [{ status: "active" }]);
    await sql`update competitions set status = 'completed' where id = ${compId}`;
    expect(await entersActiveQuota(orgId, compId, "live"), "an hour before").toBe(false);
    await later(compId, 2);
    expect(await entersActiveQuota(orgId, compId, "live"), "an hour after").toBe(true);
  });
});
