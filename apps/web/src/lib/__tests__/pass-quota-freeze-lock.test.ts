// An Event Pass takes its competition out of the active count, and how long for (#347; owner ruling I2, 2026-12-06).
//
// The count, the freeze and the create refusal ask one predicate (`liveUnpassedCompetition`), and "a pass row exists" is not it: read that way,
// one purchase bought a free active slot for ever (#347). The bound: a competition that holds a pass is out of the count while the pass applies,
// and after that only while a division of it is started and unfinished, so nothing freezes in the middle of an event. Then it counts again.
// The competition's end date has no part in it any more.
//
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "@/server/usecases/competitions";
import { countActiveCompetitions, frozenCompetitionIds } from "@/server/usecases/entitlement-freeze";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

/** A pass whose first match was 10 days ago applies; one whose first match was 31 days ago does not (design §4: 30 days from the first match). */
const LIVE = 10;
const ENDED = 31;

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
    insert into competitions (org_id, name, slug, status)
    select ${orgId}, 'Plain ' || g || ' ' || ${s}, ${"plain-" + s + "-"} || g, 'live'
    from generate_series(1, ${n}) g`;
}

/** One `live` competition carrying an Event Pass bought and first played `daysAgo` days ago, with one division per status given. `created_at`
 *  is pinned in the past, so it is the LEAST recently active candidate: the one the freeze selector must pick first. Its end date is years gone
 *  in every case: the date decides nothing. */
async function seedPassedCompetition(orgId: string, daysAgo: number, divisions: { status: string; archived?: boolean }[] = []): Promise<string> {
  const s = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status, ends_on, created_at)
    values (${orgId}, ${"Passed " + s}, ${"passed-" + s}, 'live', '2020-02-01', timestamptz '2020-01-01 00:00:00+00')
    returning id`;
  await sql`
    insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
    select ${id}, ${orgId}, t, t, t + interval '2160 hours' from (select now() - make_interval(hours => ${daysAgo * 24}) as t) x`;
  await seedDivisions(orgId, id, divisions);
  await invalidateOrgEntitlements(orgId);
  return id;
}

async function seedDivisions(orgId: string, competitionId: string, divisions: { status: string; archived?: boolean }[]): Promise<void> {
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

describe.skipIf(!HAS_DB)("a passed competition is out of the active count while its pass applies or an event is under way (#347, I2)", () => {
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
  const takesASlot = async (daysAgo: number, divisions: { status: string; archived?: boolean }[] = []) => {
    await seedPlainActive(orgId, limit - 1);
    await seedPassedCompetition(orgId, daysAgo, divisions);
    const before = await countActiveCompetitions(orgId);
    const outcome = await create("the next one").then(
      () => "created",
      (e: { status?: number }) => e.status,
    );
    // The count and the refusal are one predicate: they must tell the same story.
    expect([before, outcome]).toEqual(before === limit ? [limit, 402] : [limit - 1, "created"]);
    return before === limit;
  };

  it("while the pass applies, whatever its divisions are doing", async () => {
    expect(await takesASlot(LIVE)).toBe(false);
  });

  it("REGRESSION (#347): once the pass has ended and no division is under way, it counts again and the next create is refused", async () => {
    expect(await takesASlot(ENDED)).toBe(true);
  });

  it("after the pass has ended, a started and unfinished division keeps it out: nothing is taken from an event in play", async () => {
    expect(await takesASlot(ENDED, [{ status: "completed" }, { status: "active" }])).toBe(false);
  });

  it("a division not started yet, a finished one and an archived one do not", async () => {
    expect(await takesASlot(ENDED, [{ status: "setup" }, { status: "scheduled" }, { status: "completed" }, { status: "active", archived: true }])).toBe(true);
  });

  it("a started division buys nothing for a competition with no pass", async () => {
    await seedPlainActive(orgId, limit);
    const [any] = await sql<{ id: string }[]>`select id from competitions where org_id = ${orgId} limit 1`;
    await seedDivisions(orgId, any!.id, [{ status: "active" }]);
    expect(await countActiveCompetitions(orgId)).toBe(limit);
  });

  it("the freeze follows: never while the pass applies or an event is under way, and the competition is the first to freeze after both", async () => {
    await seedPlainActive(orgId, limit);
    const compId = await seedPassedCompetition(orgId, LIVE, [{ status: "active" }]);
    expect([...(await frozenCompetitionIds(orgId))], "the pass applies").toEqual([]);
    await sql`
      update competition_passes set purchased_at = purchased_at - interval '504 hours', clock_started_at = clock_started_at - interval '504 hours',
             safety_stop_at = safety_stop_at - interval '504 hours' where competition_id = ${compId}`;
    expect([...(await frozenCompetitionIds(orgId))], "ended in the middle of the event").toEqual([]);
    await sql`update divisions set status = 'completed' where competition_id = ${compId}`;
    expect([...(await frozenCompetitionIds(orgId))], "ended, and the event is over").toEqual([compId]);
  });
});
