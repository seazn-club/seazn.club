// The Directory's Officials list and what it does to several officials at once: one PAGE of the organisation's officials with a search and
// three filters, the roles of the ticked ones, and their invites. Sport: a match counts against an official's daily limit whatever is
// played, so the matches here are of the generic sport.
//
// Expected values come from what the test seeded, never from the usecase. The mail provider is a fake: nothing is ever sent.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ deliver: vi.fn() }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));

import { sql } from "@/lib/db";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import { addYmdDays, zonedDateInput } from "@/lib/zoned-datetime";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createOfficial, inviteOfficial } from "../officials";
import { inviteOfficials, listOfficialsPage, listOfficialRolesInUse, officialsUpNext, setOfficialsRoles } from "../officials-console";
import { stubOutboxEnv } from "./_invite-mail";
import { makeUser, seedFutureDivision, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "https://console.test";
const PER = LIST_PER_PAGE[0];
const ALL = { q: "", page: 1, per: PER as number, role: null, invited: null, freeOn: null };
const NOBODY = "11111111-1111-4111-8111-111111111111";

const names = (page: { items: { display_name: string }[] }) => page.items.map((o) => o.display_name);
const address = (who: string) => `${who}-${randomUUID().slice(0, 8)}@x.test`;

async function official(auth: AuthCtx, name: string, more: { roles?: string[]; max?: number; email?: string } = {}): Promise<string> {
  const row = await createOfficial(auth, {
    display_name: name,
    role_keys: more.roles ?? ["referee"],
    max_per_day: more.max ?? null,
    email: more.email ?? null,
  });
  return row.id;
}

const rolesOf = async (id: string) => (await sql<{ role_keys: string[] }[]>`select role_keys from officials where id = ${id}`)[0]!.role_keys;

/** The official's person gets an account, as when an invite is accepted. */
async function linkLogin(auth: AuthCtx, officialId: string): Promise<void> {
  const user = await makeUser("linked");
  const [person] = await sql<{ id: string }[]>`
    insert into persons (org_id, full_name, lane, user_id) values (${auth.orgId}, 'Linked', 'official', ${user.id}) returning id`;
  await sql`update officials set person_id = ${person!.id} where id = ${officialId}`;
}

describe.skipIf(!HAS_DB)("listOfficialsPage", () => {
  it("two full pages and one of ten, in name order whatever the capitals, and a page past the end is the last one", async () => {
    const { auth } = await seedOrg();
    const total = 2 * PER + 10;
    await sql`
      insert into officials (org_id, display_name)
      select ${auth.orgId}, case when n % 2 = 0 then 'OFFICIAL ' else 'official ' end || lpad(n::text, 3, '0') from generate_series(1, ${total}) n`;
    const seen: string[][] = [];
    for (const page of [1, 2, 3]) {
      const res = await listOfficialsPage(auth, { ...ALL, page });
      expect([res.total, res.page, res.pages], `page ${page}`).toEqual([total, page, 3]);
      seen.push(names(res));
    }
    expect(seen.map((page) => page.length)).toEqual([PER, PER, 10]);
    expect(seen.flat().map((name) => Number(name.slice(-3)))).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    const past = await listOfficialsPage(auth, { ...ALL, page: 99 });
    expect([past.page, names(past)]).toEqual([3, seen[2]]);
  });

  it("finds by name, reading %, _ and \\ as themselves, and only in its own organisation", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    for (const name of ["Ana Ruiz", "100% Fair", "snake_case", "back\\slash"]) await official(mine.auth, name);
    await official(theirs.auth, "Ana Elsewhere");
    const table: [q: string, found: string[]][] = [
      ["  ANA ", ["Ana Ruiz"]], ["%", ["100% Fair"]], ["_", ["snake_case"]], ["\\", ["back\\slash"]], ["nobody", []],
    ];
    for (const [q, found] of table) {
      const res = await listOfficialsPage(mine.auth, { ...ALL, q });
      expect([res.total, names(res)], q).toEqual([found.length, found]);
    }
    expect(table).toHaveLength(5);
  });

  it("role: whoever has it among theirs, and the roles to choose from are the ones somebody has", async () => {
    const { auth } = await seedOrg();
    expect(await listOfficialRolesInUse(auth), "nobody yet").toEqual([]);
    await official(auth, "Ana", { roles: ["referee", "judge"] });
    await official(auth, "Ben", { roles: ["judge"] });
    await official(auth, "Cat", { roles: ["table lead"] });
    const of = async (role: string) => names(await listOfficialsPage(auth, { ...ALL, role }));
    expect([await of("judge"), await of("referee"), await of("table lead"), await of("scorer")]).toEqual([["Ana", "Ben"], ["Ana"], ["Cat"], []]);
    expect(await listOfficialRolesInUse(auth)).toEqual(["judge", "referee", "table lead"]);
  });

  it("by invite: none (with an email or without, one that ran out counting as none), or an open one", async () => {
    stubOutboxEnv();
    transport.deliver.mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
    const { auth } = await seedOrg();
    await official(auth, "No email");
    await official(auth, "Email only", { email: address("only") });
    await linkLogin(auth, await official(auth, "Linked"));
    await inviteOfficial(auth, await official(auth, "Open invite"), address("open"), ORIGIN);
    const ran = await inviteOfficial(auth, await official(auth, "Ran out"), address("ran"), ORIGIN);
    await sql`update person_claims set expires_at = now() - interval '1 day' where id = ${ran.claim.id}`;
    const res = await listOfficialsPage(auth, { ...ALL, invited: "no" });
    expect(names(res)).toEqual(["Email only", "No email", "Ran out"]);
    // The other half of the people without a login: the ones the list calls Invited.
    const open = async (more: Partial<typeof ALL>) => {
      const { total, pages, ...page } = await listOfficialsPage(auth, { ...ALL, ...more, invited: "open" });
      return [total, pages, names(page)];
    };
    expect([await open({}), await open({ q: "email" })]).toEqual([[1, 1, ["Open invite"]], [0, 1, []]]);
    await inviteOfficial(auth, await official(auth, "Open too"), address("too"), ORIGIN);
    expect([await open({ per: 1, page: 2 }), await open({ q: "TOO" })], "a page of them, and a search among them").toEqual([[2, 2, ["Open too"]], [1, 1, ["Open too"]]]);
    const everyone = await listOfficialsPage(auth, ALL);
    expect(everyone.items.map((o) => [o.display_name, o.claimed, o.invite_pending])).toEqual([
      ["Email only", false, false], ["Linked", true, false], ["No email", false, false], ["Open invite", false, true], ["Open too", false, true], ["Ran out", false, false],
    ]);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
});

describe.skipIf(!HAS_DB)("listOfficialsPage, free on a day", () => {
  /** An organisation with six matches to hand out. */
  async function rig(timezone: string | null = null) {
    const { auth } = await seedOrg();
    await sql`update organizations set timezone = ${timezone} where id = ${auth.orgId}`;
    const { fixtures } = await seedFutureDivision(auth);
    expect(fixtures.length).toBeGreaterThanOrEqual(3);
    let next = 0;
    return {
      auth,
      /** Puts the official on another match, at this instant. Answers with the match. */
      assign: async (officialId: string, at: string, more: { response?: string; status?: string; roles?: string[] } = {}) => {
        const fixture = fixtures[next++]!.id;
        await sql`update fixtures set scheduled_at = ${at}, status = ${more.status ?? "scheduled"} where id = ${fixture}`;
        for (const role of more.roles ?? ["referee"])
          await sql`
            insert into fixture_officials (fixture_id, official_id, org_id, role_key, response)
            values (${fixture}, ${officialId}, ${auth.orgId}, ${role}, ${more.response ?? "accepted"})`;
      },
      free: async (freeOn: string) => names(await listOfficialsPage(auth, { ...ALL, freeOn })),
    };
  }
  const DAY = "2030-05-10";
  const NOON = `${DAY}T12:00:00Z`;

  it("a blocked day excludes, that day only", async () => {
    const { auth, free } = await rig();
    const blocked = await official(auth, "Blocked");
    await official(auth, "Open");
    await sql`insert into official_availability (org_id, official_id, date) values (${auth.orgId}, ${blocked}, ${DAY})`;
    expect([await free(DAY), await free("2030-05-11")]).toEqual([["Open"], ["Blocked", "Open"]]);
  });

  it("a limit of 2 with two matches excludes, with one it does not, and no limit never does", async () => {
    const { auth, assign, free } = await rig();
    const [two, one, unlimited] = [await official(auth, "Two of two", { max: 2 }), await official(auth, "One of two", { max: 2 }), await official(auth, "No limit")];
    await assign(two, NOON);
    // Not answered yet counts as well as accepted.
    await assign(two, `${DAY}T15:00:00Z`, { response: "pending" });
    // One match in two roles is one match.
    await assign(one, NOON, { roles: ["referee", "judge"] });
    await assign(unlimited, NOON);
    await assign(unlimited, `${DAY}T15:00:00Z`);
    expect(await free(DAY)).toEqual(["No limit", "One of two"]);
    expect(await free("2030-05-11")).toEqual(["No limit", "One of two", "Two of two"]);
  });

  it("a declined match and a cancelled one do not count", async () => {
    const { auth, assign, free } = await rig();
    for (const [name, more] of [["Declined", { response: "declined" }], ["Called off", { status: "cancelled" }], ["Busy", {}]] as const)
      await assign(await official(auth, name, { max: 1 }), NOON, more);
    expect(await free(DAY)).toEqual(["Called off", "Declined"]);
  });

  it("the day is the organisation's: 23:30 UTC is the next day in Kolkata", async () => {
    const { auth, assign, free } = await rig("Asia/Kolkata");
    await assign(await official(auth, "Late match", { max: 1 }), `${DAY}T23:30:00Z`);
    expect([await free(DAY), await free("2030-05-11"), await free("2030-05-12")]).toEqual([["Late match"], [], ["Late match"]]);
  });
});

describe.skipIf(!HAS_DB)("officialsUpNext", () => {
  const inDays = (days: number, hour = "12:00") => `${addYmdDays(zonedDateInput(new Date(), "UTC"), days)}T${hour}:00Z`;

  async function assign(auth: AuthCtx, officialId: string, fixtureId: string, at: string | null, more: { status?: string; response?: string; roles?: string[] } = {}) {
    await sql`update fixtures set scheduled_at = ${at}, status = ${more.status ?? "scheduled"} where id = ${fixtureId}`;
    for (const role of more.roles ?? ["referee"])
      await sql`
        insert into fixture_officials (fixture_id, official_id, org_id, role_key, response)
        values (${fixtureId}, ${officialId}, ${auth.orgId}, ${role}, ${more.response ?? "accepted"})`;
  }

  it("the next match's competition, with every match still to come there, and None for somebody with nothing ahead", async () => {
    const { auth } = await seedOrg();
    const [cup, league] = [await seedFutureDivision(auth), await seedFutureDivision(auth)];
    const [cupComp, leagueComp] = [{ name: "City Open", slug: "city-open" }, { name: "Winter League", slug: "winter-league" }];
    await sql`update competitions set name = ${cupComp.name}, slug = ${cupComp.slug} where id = (select competition_id from divisions where id = ${cup.division.id})`;
    await sql`update competitions set name = ${leagueComp.name}, slug = ${leagueComp.slug} where id = (select competition_id from divisions where id = ${league.division.id})`;
    const [ana, ben, cat, dan] = [await official(auth, "Ana"), await official(auth, "Ben"), await official(auth, "Cat"), await official(auth, "Dan")];
    const [c, l] = [cup.fixtures.map((f) => f.id), league.fixtures.map((f) => f.id)];

    // Ana: the league is next. Two roles in one match are one match, one without a time yet is still ahead, and so is one that is late.
    await assign(auth, ana, l[0]!, inDays(-1), { roles: ["referee", "judge"], status: "in_play" });
    await assign(auth, ana, l[1]!, inDays(9), { response: "pending" });
    await assign(auth, ana, l[2]!, null);
    await assign(auth, ana, c[0]!, inDays(2));
    // Ben: nothing that is still his to do.
    await assign(auth, ben, c[1]!, inDays(1), { response: "declined" });
    await assign(auth, ben, c[2]!, inDays(1), { status: "cancelled" });
    await assign(auth, ben, c[3]!, inDays(-3), { status: "finalized" });
    // Dan: the league again, before a later match and one without a time in the cup.
    await assign(auth, dan, l[3]!, inDays(3));
    await assign(auth, dan, c[4]!, inDays(20));
    await assign(auth, dan, c[5]!, null);

    const next = await officialsUpNext(auth, [ana, ben, cat, dan]);
    expect([...next.keys()].sort()).toEqual([ana, ben, cat, dan].sort());
    expect(next.get(dan)!.next).toEqual({ matches: 1, competition: "Winter League" });
    expect(next.get(ana)!.next).toEqual({ matches: 3, competition: "Winter League" });
    expect([next.get(ben)!.next, next.get(cat)!.next]).toEqual([null, null]);
  });

  it("the next blocked day, today included and yesterday not, and the day an open invite was sent, on the organisation's calendar", async () => {
    const { auth } = await seedOrg();
    await sql`update organizations set timezone = 'Pacific/Kiritimati' where id = ${auth.orgId}`;
    const today = zonedDateInput(new Date(), "Pacific/Kiritimati");
    const [ana, ben, cat] = [await official(auth, "Ana"), await official(auth, "Ben"), await official(auth, "Cat")];
    for (const [who, days] of [[ana, [-1, 12, 4]], [ben, [0]], [cat, [-1]]] as const)
      for (const day of days) await sql`insert into official_availability (org_id, official_id, date) values (${auth.orgId}, ${who}, ${addYmdDays(today, day)})`;
    for (const [who, sent, expires] of [[ana, "2026-10-27T18:00:00Z", "2099-01-01"], [ben, "2026-10-27T18:00:00Z", "2026-11-10"]] as const)
      await sql`
        with p as (insert into persons (org_id, full_name, lane) values (${auth.orgId}, 'P', 'official') returning id),
             c as (insert into person_claims (org_id, person_id, email, token_hash, created_at, expires_at)
                   select ${auth.orgId}, id, 'p@x.test', ${randomUUID()}, ${sent}, ${expires} from p returning person_id)
        update officials set person_id = c.person_id from c where officials.id = ${who}`;

    const next = await officialsUpNext(auth, [ana, ben, cat]);
    expect([ana, ben, cat].map((id) => next.get(id)!.blockedOn)).toEqual([addYmdDays(today, 4), today, null]);
    // 18:00 UTC is the next morning fourteen hours ahead. Ben's invite has run out.
    expect([ana, ben, cat].map((id) => next.get(id)!.invitedOn)).toEqual(["2026-10-28", null, null]);
  });

  it("asks nothing for nobody, and says nothing of another organisation's official", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const foreign = await official(theirs.auth, "Foreign");
    expect([(await officialsUpNext(mine.auth, [])).size, (await officialsUpNext(mine.auth, [foreign])).size, (await officialsUpNext(theirs.auth, [foreign])).size]).toEqual([0, 0, 1]);
  });
});

describe.skipIf(!HAS_DB)("setOfficialsRoles", () => {
  it("add keeps the roles they have, in their order, and gives nobody a role twice", async () => {
    const { auth } = await seedOrg();
    const [ana, ben, other] = [await official(auth, "Ana", { roles: ["judge", "referee"] }), await official(auth, "Ben", { roles: ["scorer"] }), await official(auth, "Other")];
    expect(await setOfficialsRoles(auth, [ana, ben, ana], ["referee", "umpire"], "add")).toBe(2);
    expect([await rolesOf(ana), await rolesOf(ben), await rolesOf(other)]).toEqual([["judge", "referee", "umpire"], ["scorer", "referee", "umpire"], ["referee"]]);
  });

  it("replace leaves only the ones given", async () => {
    const { auth } = await seedOrg();
    const [ana, ben] = [await official(auth, "Ana", { roles: ["judge", "referee"] }), await official(auth, "Ben", { roles: ["scorer"] })];
    expect(await setOfficialsRoles(auth, [ana, ben], ["umpire", "umpire"], "replace")).toBe(2);
    expect([await rolesOf(ana), await rolesOf(ben)]).toEqual([["umpire"], ["umpire"]]);
  });

  it("an official it does not know, or one of another organisation, changes nobody", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [ana, foreign] = [await official(mine.auth, "Ana"), await official(theirs.auth, "Foreign")];
    for (const unknown of [NOBODY, foreign])
      await expect(setOfficialsRoles(mine.auth, [ana, unknown], ["judge"], "add"), unknown).rejects.toMatchObject({ status: 404 });
    expect([await rolesOf(ana), await rolesOf(foreign)]).toEqual([["referee"], ["referee"]]);
  });

  it("a role nobody has and the picker does not offer changes nobody; one of the organisation's own is accepted", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const [ana, ben] = [await official(mine.auth, "Ana"), await official(mine.auth, "Ben", { roles: ["table_lead"] })];
    await official(theirs.auth, "Foreign", { roles: ["ring_master"] });
    for (const role of ["refere", "ring_master"])
      await expect(setOfficialsRoles(mine.auth, [ana], ["judge", role], "replace"), role).rejects.toMatchObject({ status: 422 });
    expect(await rolesOf(ana)).toEqual(["referee"]);
    expect(await setOfficialsRoles(mine.auth, [ana], ["table_lead"], "add")).toBe(1);
    expect([await rolesOf(ana), await rolesOf(ben)]).toEqual([["referee", "table_lead"], ["table_lead"]]);
  });

  it("wants 1 to 100 officials and at least one role", async () => {
    const { auth } = await seedOrg();
    const ana = await official(auth, "Ana");
    const refused: [ids: string[], roles: string[]][] = [[[], ["judge"]], [Array.from({ length: 101 }, () => randomUUID()), ["judge"]], [[ana], []]];
    for (const [ids, roles] of refused)
      await expect(setOfficialsRoles(auth, ids, roles, "replace"), `${ids.length} officials, ${roles.length} roles`).rejects.toMatchObject({ status: 422 });
    expect(await rolesOf(ana)).toEqual(["referee"]);
  });
});

describe.skipIf(!HAS_DB)("inviteOfficials", () => {
  type Delivered = { to: string; text: string };
  const mailed = () => transport.deliver.mock.calls.map(([mail]) => (mail as Delivered).to);
  const openInvites = async (officialId: string) =>
    (await sql<{ email: string }[]>`
      select c.email from person_claims c join officials o on o.person_id = c.person_id
      where o.id = ${officialId} and c.claimed_at is null and c.revoked_at is null`).map((c) => c.email);

  beforeEach(() => {
    stubOutboxEnv();
    vi.stubEnv("EMAIL_OUTBOX_DISPATCH_UNPACED", "1");
    transport.deliver.mockReset().mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("invites at the saved email, and says who was left out and why", async () => {
    const { auth } = await seedOrg();
    const to = address("ana");
    const [ana, silent, linked, pending] = [
      await official(auth, "Ana", { email: to }), await official(auth, "Silent"),
      await official(auth, "Linked", { email: address("linked") }), await official(auth, "Pending", { email: address("pending") }),
    ];
    await linkLogin(auth, linked);
    await inviteOfficial(auth, pending, address("pending"), ORIGIN);
    const before = await openInvites(pending);

    expect(await inviteOfficials(auth, [ana, silent, linked, pending, ana], ORIGIN)).toEqual({
      sent: [ana],
      skipped: [{ id: silent, reason: "no_email" }, { id: linked, reason: "linked" }, { id: pending, reason: "pending" }],
      failed: [],
    });
    expect(mailed(), "one mail, whoever was ticked twice").toEqual([to]);
    expect((transport.deliver.mock.calls[0]![0] as Delivered).text).toContain(`${ORIGIN}/claim/`);
    expect(await openInvites(ana)).toEqual([to]);
    expect(await openInvites(pending), "the invite they already have still works").toEqual(before);
    expect((await inviteOfficials(auth, [ana], ORIGIN)).skipped, "a second time").toEqual([{ id: ana, reason: "pending" }]);
  });

  it("an id in capitals is the same official, for an invite and for roles", async () => {
    const { auth } = await seedOrg();
    const to = address("ana");
    const ana = await official(auth, "Ana", { email: to });
    expect(ana.toUpperCase()).not.toBe(ana);
    expect(await inviteOfficials(auth, [ana.toUpperCase(), ana], ORIGIN)).toEqual({ sent: [ana], skipped: [], failed: [] });
    expect(mailed()).toEqual([to]);
    expect(await setOfficialsRoles(auth, [ana, ana.toUpperCase()], ["judge"], "replace")).toBe(1);
  });

  const refusal = { ok: false, reason: "http", status: 422, errorName: "validation_error", detail: "refused" };

  it("a mail that fails for good does not lose the others and is named, and its invite is taken back, so they can be invited again", async () => {
    const { auth } = await seedOrg();
    const bad = address("bad");
    const [ana, ben, cat] = [
      await official(auth, "Ana", { email: address("ana") }), await official(auth, "Ben", { email: bad }), await official(auth, "Cat", { email: address("cat") }),
    ];
    transport.deliver.mockImplementation(async (mail: Delivered) =>
      mail.to === bad ? refusal : { ok: true, providerId: `re_test_${randomUUID()}` });
    expect(await inviteOfficials(auth, [ana, ben, cat], ORIGIN)).toEqual({ sent: [ana, cat], skipped: [], failed: [ben] });
    expect([(await openInvites(ana)).length, await openInvites(ben), (await openInvites(cat)).length]).toEqual([1, [], 1]);
    transport.deliver.mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
    expect(await inviteOfficials(auth, [ana, ben, cat], ORIGIN), "the next time").toEqual({
      sent: [ben], skipped: [{ id: ana, reason: "pending" }, { id: cat, reason: "pending" }], failed: [],
    });
    expect(await openInvites(ben)).toEqual([bad]);
  });

  it("a mail that will be tried again counts as sent, and its invite stays", async () => {
    const { auth } = await seedOrg();
    const [busy, cut] = [address("busy"), address("cut")];
    const [ana, ben] = [await official(auth, "Ana", { email: busy }), await official(auth, "Ben", { email: cut })];
    transport.deliver.mockImplementation(async (mail: Delivered) => {
      if (mail.to === cut) throw new Error("the connection was cut");
      return { ok: false, reason: "http", status: 503, errorName: "unavailable", detail: "busy" };
    });
    expect(await inviteOfficials(auth, [ana, ben], ORIGIN)).toEqual({ sent: [ana, ben], skipped: [], failed: [] });
    expect(mailed().sort(), "premise: both were tried").toEqual([busy, cut].sort());
    expect([await openInvites(ana), await openInvites(ben)]).toEqual([[busy], [cut]]);
  });

  it("an invite this request did not make is never taken back: not one from before, nor one made while the mail was on its way", async () => {
    const { auth } = await seedOrg();
    const [ana, ben] = [await official(auth, "Ana", { email: address("ana") }), await official(auth, "Ben", { email: address("ben") })];
    await inviteOfficial(auth, ana, address("ana"), ORIGIN);
    const before = await openInvites(ana);
    const other = address("ben-other");
    transport.deliver.mockImplementation(async () => {
      await inviteOfficial(auth, ben, other, ORIGIN);
      return refusal;
    });
    expect(await inviteOfficials(auth, [ana, ben], ORIGIN)).toEqual({ sent: [], skipped: [{ id: ana, reason: "pending" }], failed: [ben] });
    expect([before.length, await openInvites(ana), await openInvites(ben)]).toEqual([1, before, [other]]);
  });

  it("two entries of one person get one invite", async () => {
    const { auth } = await seedOrg();
    const email = address("ana");
    const [ana, again] = [await official(auth, "Ana", { email }), await official(auth, "Ana again", { email })];
    const [person] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, lane) values (${auth.orgId}, 'Ana', 'official') returning id`;
    await sql`update officials set person_id = ${person!.id} where id in ${sql([ana, again])}`;
    expect(await inviteOfficials(auth, [ana, again], ORIGIN)).toEqual({ sent: [ana], skipped: [{ id: again, reason: "pending" }], failed: [] });
    expect(mailed()).toEqual([email]);
  });

  it("the other entries of a person whose mail fails have no invite either: each is named for its own reason", async () => {
    const { auth } = await seedOrg();
    const email = address("ana");
    const [ana, again, silent] = [await official(auth, "Ana", { email }), await official(auth, "Ana again", { email }), await official(auth, "Ana, no email")];
    const [person] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, lane) values (${auth.orgId}, 'Ana', 'official') returning id`;
    await sql`update officials set person_id = ${person!.id} where id in ${sql([ana, again, silent])}`;
    transport.deliver.mockImplementation(async () => refusal);
    expect(await inviteOfficials(auth, [ana, again, silent], ORIGIN)).toEqual({ sent: [], skipped: [{ id: silent, reason: "no_email" }], failed: [ana, again] });
    expect([mailed(), await openInvites(ana)]).toEqual([[email], []]);
  });

  it("an official it does not know, or one of another organisation, invites nobody", async () => {
    const [mine, theirs] = [await seedOrg(), await seedOrg()];
    const ana = await official(mine.auth, "Ana", { email: address("ana") });
    const foreign = await official(theirs.auth, "Foreign", { email: address("foreign") });
    for (const unknown of [NOBODY, foreign])
      await expect(inviteOfficials(mine.auth, [ana, unknown], ORIGIN), unknown).rejects.toMatchObject({ status: 404 });
    expect([mailed(), await openInvites(ana), await openInvites(foreign)]).toEqual([[], [], []]);
  });

  it("wants 1 to 50 officials and somebody signed in", async () => {
    const { auth } = await seedOrg();
    const ana = await official(auth, "Ana", { email: address("ana") });
    for (const ids of [[], Array.from({ length: 51 }, () => randomUUID())])
      await expect(inviteOfficials(auth, ids, ORIGIN), `${ids.length}`).rejects.toMatchObject({ status: 422 });
    await expect(inviteOfficials({ ...auth, via: "api_key", userId: null }, [ana], ORIGIN)).rejects.toMatchObject({ status: 403 });
    expect(mailed()).toEqual([]);
  });
});
