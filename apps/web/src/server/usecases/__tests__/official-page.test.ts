// An official's own page in the Directory: the matches they still have to do in every competition, the days they blocked, and what became
// of their invite. Sport: a match is a duty whatever is played, so the matches here are of the generic sport.
//
// Expected values come from what the test seeded, never from the usecase. The mail provider is a fake: nothing is ever sent.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ deliver: vi.fn() }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));

import { sql } from "@/lib/db";
import { addYmdDays, zonedDateInput } from "@/lib/zoned-datetime";
import type { AuthCtx } from "@/server/api-v1/auth";
import { dispatchNow } from "@/server/email-outbox";
import { createOfficial, inviteOfficial, setOfficialBlackout } from "../officials";
import { officialPage, officialsUpNext } from "../officials-console";
import { createClaimInvite, revokeClaimInvite } from "../person-claims";
import { stubOutboxEnv } from "./_invite-mail";
import { seedFutureDivision, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "https://console.test";
/** 23:30 UTC is 08:30 of the next day here, all year. */
const TOKYO = "Asia/Tokyo";
const today = () => zonedDateInput(new Date(), TOKYO);
/** `days` from today at `hour` UTC, on the UTC calendar. */
const at = (days: number, hour: string) => `${addYmdDays(zonedDateInput(new Date(), "UTC"), days)}T${hour}:00.000Z`;

async function official(auth: AuthCtx, name: string): Promise<string> {
  return (await createOfficial(auth, { display_name: name, role_keys: ["referee"] })).id;
}

async function assign(auth: AuthCtx, officialId: string, fixtureId: string, when: string | null, more: { status?: string; response?: string; roles?: string[] } = {}) {
  await sql`update fixtures set scheduled_at = ${when}, status = ${more.status ?? "scheduled"} where id = ${fixtureId}`;
  for (const role of more.roles ?? ["referee"])
    await sql`
      insert into fixture_officials (fixture_id, official_id, org_id, role_key, response)
      values (${fixtureId}, ${officialId}, ${auth.orgId}, ${role}, ${more.response ?? "accepted"})`;
}

/** An organisation in Tokyo with an official, and the matches of two competitions to put them on. */
async function rig() {
  const { auth } = await seedOrg();
  await sql`update organizations set timezone = ${TOKYO} where id = ${auth.orgId}`;
  const named = async (name: string, slug: string) => {
    const { division, fixtures } = await seedFutureDivision(auth);
    await sql`update competitions set name = ${name}, slug = ${slug} where id = (select competition_id from divisions where id = ${division.id})`;
    return fixtures.map((f) => f.id);
  };
  return { auth, ana: await official(auth, "Ana"), cup: await named("City Open", "city-open"), league: await named("Winter League", "winter-league") };
}

describe.skipIf(!HAS_DB)("officialPage", () => {
  it("lists what is still to do in every competition, soonest first, a match once with all their roles in it", async () => {
    const { auth, ana, cup, league } = await rig();
    await assign(auth, ana, league[0]!, at(9, "12:00"));
    await assign(auth, ana, cup[0]!, at(2, "23:30"), { roles: ["referee", "judge"], response: "pending" });
    await assign(auth, ana, league[1]!, null);
    // Late, and still theirs until it is played.
    await assign(auth, ana, cup[1]!, at(-1, "12:00"), { status: "in_play" });
    // Not theirs: played, called off, said no to.
    await assign(auth, ana, cup[2]!, at(1, "12:00"), { status: "finalized" });
    await assign(auth, ana, cup[3]!, at(1, "12:00"), { status: "cancelled" });
    await assign(auth, ana, cup[4]!, at(1, "12:00"), { response: "declined" });
    await sql`
      update fixtures set home_entrant_id = null, away_entrant_id = null, home_slot_label = ${sql.json({ key: "slot.winner_match", params: { round: 1, seq: 2 } })},
        away_slot_label = null where id = ${league[1]!}`;
    const [names] = await sql<{ vs: string }[]>`
      select h.display_name || ' vs ' || a.display_name as vs from fixtures f join entrants h on h.id = f.home_entrant_id join entrants a on a.id = f.away_entrant_id
      where f.id = ${cup[0]!}`;

    const { assignments, official: row } = await officialPage(auth, ana);
    expect(row).toMatchObject({ id: ana, display_name: "Ana", claimed: false, invite_pending: false });
    expect(assignments.map((a) => a.fixtureId)).toEqual([cup[1], cup[0], league[0], league[1]]);
    expect(assignments[1]).toEqual({
      fixtureId: cup[0], title: names!.vs, scheduledAt: at(2, "23:30"),
      // 23:30 UTC is the next morning in Tokyo.
      day: addYmdDays(zonedDateInput(new Date(), "UTC"), 3),
      roles: [{ key: "judge", accepted: false }, { key: "referee", accepted: false }],
      competitionSlug: "city-open", competitionName: "City Open", divisionSlug: "open", divisionName: "Open", onBlockedDate: false,
    });
    expect(assignments[2]).toMatchObject({ competitionSlug: "winter-league", divisionSlug: "open", roles: [{ key: "referee", accepted: true }] });
    expect(assignments[3]).toMatchObject({ day: null, scheduledAt: null, title: "Winner of R1·2 vs TBD" });

    // The list says the same of them: as many in the next match's competition as the page has there.
    const { next } = (await officialsUpNext(auth, [ana])).get(ana)!;
    expect(next).toEqual({ competition: "City Open", matches: assignments.filter((a) => a.competitionName === "City Open").length });
  });

  it("a match on a blocked day is flagged, by the organisation's day, and one they declined is not there to flag", async () => {
    const { auth, ana, cup } = await rig();
    const morning = addYmdDays(zonedDateInput(new Date(), "UTC"), 5);
    await setOfficialBlackout(auth, ana, morning, "Holiday");
    // The evening before in UTC, and the evening of that day, which is the day after in Tokyo.
    await assign(auth, ana, cup[0]!, at(4, "23:30"));
    await assign(auth, ana, cup[1]!, at(5, "23:30"));
    await assign(auth, ana, cup[2]!, at(5, "03:00"), { response: "declined" });
    const page = await officialPage(auth, ana);
    expect(page.assignments.map((a) => [a.fixtureId, a.day, a.onBlockedDate])).toEqual([[cup[0], morning, true], [cup[1], addYmdDays(morning, 1), false]]);
    expect(page.blackouts).toEqual([{ date: morning, note: "Holiday" }]);
  });

  it("the days they blocked are the ones from today on, and a day gone by only while a match on it is still to do", async () => {
    const { auth, ana, cup } = await rig();
    for (const days of [30, -2, 0, -3]) await setOfficialBlackout(auth, ana, addYmdDays(today(), days));
    const noon = (days: number) => `${addYmdDays(today(), days)}T03:00:00.000Z`;
    await assign(auth, ana, cup[0]!, noon(-3));
    const page = await officialPage(auth, ana);
    expect(page.today).toBe(today());
    expect(page.blackouts.map((b) => b.date)).toEqual([-3, 0, 30].map((days) => addYmdDays(today(), days)));
  });

  it("nothing to do and nothing blocked is an empty page, and an official nobody ever invited has no person", async () => {
    const { auth, ana } = await rig();
    expect(await officialPage(auth, ana)).toMatchObject({ assignments: [], blackouts: [], person: null, invite: null });
  });

  it("another organisation's official is not found, whoever's matches and days are like them; nor is an id that is none", async () => {
    const [mine, theirs] = [await rig(), await rig()];
    const day = addYmdDays(today(), 4);
    for (const { auth, ana, cup } of [mine, theirs]) {
      await setOfficialBlackout(auth, ana, day);
      await assign(auth, ana, cup[0]!, `${day}T03:00:00.000Z`);
    }
    for (const id of [theirs.ana, randomUUID(), "daniel-mensah"]) await expect(officialPage(mine.auth, id), id).rejects.toMatchObject({ status: 404 });
    const own = await officialPage(mine.auth, mine.ana);
    expect([own.assignments.map((a) => a.fixtureId), own.blackouts.length]).toEqual([[mine.cup[0]], 1]);
    expect((await officialPage(theirs.auth, theirs.ana)).assignments.map((a) => a.fixtureId), "the pair: theirs opens for them").toEqual([theirs.cup[0]]);
  });
});

describe.skipIf(!HAS_DB)("officialPage, the invite", () => {
  const refusal = { ok: false, reason: "http", status: 422, errorName: "validation_error", detail: "refused" };
  const went = async () => ({ ok: true, providerId: `re_test_${randomUUID()}` });
  const address = () => `ana-${randomUUID().slice(0, 8)}@x.test`;
  beforeEach(() => {
    stubOutboxEnv();
    vi.stubEnv("EMAIL_OUTBOX_DISPATCH_UNPACED", "1");
    transport.deliver.mockReset().mockImplementation(went);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("open: the day it was sent, and the person behind it; once its email failed for good, that it did not arrive", async () => {
    const { auth, ana } = await rig();
    const sent = await inviteOfficial(auth, ana, address(), ORIGIN);
    const read = async () => (await officialPage(auth, ana)).invite;
    expect(await read(), "queued, and not tried yet").toEqual({ on: today(), notDelivered: false });
    await dispatchNow([sent.outboxId!]);
    expect(await read()).toEqual({ on: today(), notDelivered: false });
    expect((await officialPage(auth, ana)).person).toMatchObject({ id: sent.official.person_id, lane: "official", full_name: "Ana" });

    transport.deliver.mockImplementation(async () => refusal);
    const lost = await inviteOfficial(auth, ana, address(), ORIGIN);
    await dispatchNow([lost.outboxId!]);
    expect(await read()).toEqual({ on: today(), notDelivered: true });
    // It was accepted by the provider first, and came back later.
    transport.deliver.mockImplementation(went);
    const bounced = await inviteOfficial(auth, ana, address(), ORIGIN);
    await dispatchNow([bounced.outboxId!]);
    expect(await read()).toEqual({ on: today(), notDelivered: false });
    await sql`update email_outbox set status = 'bounced' where id = ${bounced.outboxId!}`;
    expect(await read()).toEqual({ on: today(), notDelivered: true });

    await revokeClaimInvite(auth, sent.official.person_id!);
    expect(await read(), "taken back").toBeNull();
  });

  it("an email that will be tried again has not failed", async () => {
    const { auth, ana } = await rig();
    transport.deliver.mockImplementation(async () => ({ ok: false, reason: "http", status: 503, errorName: "unavailable", detail: "busy" }));
    const { outboxId } = await inviteOfficial(auth, ana, address(), ORIGIN);
    await dispatchNow([outboxId!]);
    expect(transport.deliver, "premise: it was tried").toHaveBeenCalled();
    expect((await officialPage(auth, ana)).invite).toEqual({ on: today(), notDelivered: false });
  });

  it("only the open invite's own email counts, whichever screen it was sent from", async () => {
    const { auth, ana } = await rig();
    const to = address();
    transport.deliver.mockImplementation(async () => refusal);
    const first = await inviteOfficial(auth, ana, to, ORIGIN);
    await dispatchNow([first.outboxId!]);
    // The same address again, from the person's own record, and this one gets through.
    transport.deliver.mockImplementation(went);
    const personId = first.official.person_id!;
    const second = await createClaimInvite(auth, personId, to, { kind: "claim_invite", refType: "person", refId: personId, origin: ORIGIN, to });
    await dispatchNow([second.outboxId!]);
    expect((await officialPage(auth, ana)).invite).toEqual({ on: today(), notDelivered: false });
    await sql`update email_outbox set status = 'dead' where id = ${second.outboxId!}`;
    expect((await officialPage(auth, ana)).invite).toEqual({ on: today(), notDelivered: true });
  });

  it("two entries of one person say the same of their one invite", async () => {
    const { auth, ana } = await rig();
    const again = await official(auth, "Ana again");
    transport.deliver.mockImplementation(async () => refusal);
    const { outboxId, official: row } = await inviteOfficial(auth, ana, address(), ORIGIN);
    await dispatchNow([outboxId!]);
    await sql`update officials set person_id = ${row.person_id} where id = ${again}`;
    expect((await officialPage(auth, again)).invite).toEqual({ on: today(), notDelivered: true });
  });
});
