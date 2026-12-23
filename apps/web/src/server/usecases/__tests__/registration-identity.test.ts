// Registration follow-up (2026-12-23): one person must not become two player records, and two people must not become one.
//
//  A. A solo sign-up made for oneself carries a date of birth (the ticked "I'm one of the players" already does, at the schema:
//     api-v1/__tests__/public-register-group-request.test.ts).
//  B. Whoever joins by team code or link gives their own date of birth; a refused join leaves the captain's row alone.
//  D. A signed-in player's record, and a record claimed by invite, keep the email they were matched by, only where it has none.
//  E. One email with two different dates of birth is two people. A different or shorter name alone is not.
//
// Expected values are what each test seeds or submits. Real Postgres required; skipped without DATABASE_URL.
// Sport: generic (one player per entrant is enough for identity) and football where a real squad is needed; neither sport's rules
// are read by the code under test.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { claimPerson, createClaimInvite } from "../person-claims";
import { confirmRegistration, putRegistrationSettings } from "../registrations";
import { joinTeamEntry, submitRegistrationGroup, type SubmitGroupContact } from "../registration-submit";
import { farFutureDate } from "./_registration-fixtures";
import { makeUser, seedFootballCatalog, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  ctx: { orgSlug: string; compSlug: string };
}

async function addDivision(auth: AuthCtx, competitionId: string, kind: "individual" | "team" | "pair"): Promise<string> {
  const division = await createDivision(auth, competitionId, {
    name: "Open " + randomUUID().slice(0, 6),
    ...(kind === "team"
      ? { sport_key: "football", variant_key: "default", config: {} }
      : { sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } }),
  });
  await putRegistrationSettings(auth, division.id, {
    enabled: true,
    entrant_kind: kind,
    fee_cents: 0,
    form_fields: [],
    opens_at: null,
    closes_at: null,
    capacity: null,
    refund_lock_at: null,
    allow_free_agents: kind === "team",
  });
  return division.id;
}

async function rig(kind: "individual" | "team" | "pair" = "individual"): Promise<Rig> {
  const { auth } = await seedOrg();
  await seedFootballCatalog();
  const competition = await createCompetition(auth, {
    name: "Identity Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: farFutureDate(),
    ends_on: farFutureDate(65),
  });
  const divisionId = await addDivision(auth, competition.id, kind);
  const [row] = await sql<{ org_slug: string }[]>`select slug as org_slug from organizations where id = ${auth.orgId}`;
  return { auth, divisionId, ctx: { orgSlug: row!.org_slug, compSlug: competition.slug } };
}

const mail = (base: string) => `${base}-${randomUUID().slice(0, 8)}@test.local`;

type RowInput = { name: string; dob?: string | null; email?: string | null; userId?: string | null };

/** One registration with these player rows, as the submit writes them, then the organiser's confirm (which makes the records). */
async function confirmEntry(r: Rig, players: RowInput[]): Promise<{ regId: string; entrantId: string }> {
  const [{ competition_id }] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${r.divisionId}`;
  const [group] = await sql<{ id: string }[]>`
    insert into registration_groups (competition_id, contact_name, contact_email, access_token_hash, currency)
    values (${competition_id}, 'Contact', ${mail("contact")}, ${`tok-${randomUUID()}`}, 'gbp') returning id`;
  const [reg] = await sql<{ id: string }[]>`
    insert into registrations (group_id, division_id, display_name) values (${group!.id}, ${r.divisionId}, ${players[0]!.name}) returning id`;
  for (const p of players) {
    await sql`
      insert into registration_players (registration_id, full_name, dob, email, user_id, source, consent_status)
      values (${reg!.id}, ${p.name}, ${p.dob ?? null}, ${p.email ?? null}, ${p.userId ?? null}, 'captain_entered',
              ${p.userId ? "granted" : "pending"})`;
  }
  const confirmed = await confirmRegistration(r.auth, reg!.id);
  return { regId: reg!.id, entrantId: confirmed.entrant_id as string };
}

/** `registration_players.person_id` by the name typed on the row. */
async function recordsOf(regId: string): Promise<Record<string, string | null>> {
  const rows = await sql<{ full_name: string; person_id: string | null }[]>`
    select full_name, person_id from registration_players where registration_id = ${regId}`;
  return Object.fromEntries(rows.map((x) => [x.full_name, x.person_id]));
}

async function seedPerson(orgId: string, over: { name: string; dob?: string | null; email?: string | null }): Promise<string> {
  const [p] = await sql<{ id: string }[]>`
    insert into persons (org_id, full_name, dob, email, lane, consent)
    values (${orgId}, ${over.name}, ${over.dob ?? null}, ${over.email ?? null}, 'player', '{}'::jsonb) returning id`;
  return p!.id;
}

async function person(id: string) {
  const [p] = await sql<{ full_name: string; email: string | null; dob: string | null }[]>`
    select full_name, email, to_char(dob, 'YYYY-MM-DD') as dob from persons where id = ${id}`;
  return p!;
}

const ADULT = "1990-05-01";
const OTHER_ADULT = "1988-11-20";

describe.skipIf(!HAS_DB)("A: a solo sign-up for oneself needs a date of birth", () => {
  const contact = (name: string, over: Partial<SubmitGroupContact> = {}): SubmitGroupContact => ({ name, email: mail("solo"), ...over });
  const solo = (r: Rig, c: SubmitGroupContact, players: { full_name: string; dob?: string }[]) =>
    submitRegistrationGroup(r.ctx, {
      contact: c,
      privacy_consent: true,
      entries: [{ division_id: r.divisionId, entrant_kind: "team", free_agent: true, players, answers: {} }],
    });

  it("refuses the registrant's own solo with no date anywhere, and writes nothing; the contact's date, or the row's, is enough", async () => {
    const r = await rig("team");
    await expect(solo(r, contact("Jo Solo"), [{ full_name: "Jo Solo" }])).rejects.toMatchObject({
      status: 422,
      message: expect.stringMatching(/date of birth/i),
    });
    await expect(solo(r, contact("Jo Solo"), []), "no row sent is the registrant themselves").rejects.toMatchObject({ status: 422 });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${r.divisionId}`;
    expect(n, "a refused sign-up leaves no entry").toBe(0);

    await solo(r, contact("Jo Solo", { dob: ADULT }), [{ full_name: "Jo Solo" }]);
    await solo(r, contact("Jo Solo"), [{ full_name: "Jo Solo", dob: ADULT }]);
  });

  it("a solo entered for somebody else still needs no date", async () => {
    const r = await rig("team");
    const res = await solo(r, contact("Sue Secretary"), [{ full_name: "Sam Player" }]);
    expect(res.entries).toHaveLength(1);
  });
});

describe.skipIf(!HAS_DB)("B: joining by team code or link needs the joiner's date of birth", () => {
  async function team(r: Rig, players: { full_name: string; dob?: string; email?: string }[]) {
    const res = await submitRegistrationGroup(r.ctx, {
      contact: { name: "Cap Tain", email: mail("cap") },
      privacy_consent: true,
      entries: [{ division_id: r.divisionId, entrant_kind: "team", team_name: "Team " + randomUUID().slice(0, 6), players, answers: {} }],
    });
    const entry = res.entries[0]!;
    const rows = await sql<{ id: string; full_name: string }[]>`
      select id, full_name from registration_players where registration_id = ${entry.registration_id}`;
    return { regId: entry.registration_id, code: entry.join_code!, slot: (name: string) => rows.find((x) => x.full_name === name)!.id };
  }

  it("refuses a join with no date, as a new player and on a captain's slot; the slot keeps the captain's date and stays open", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "Kid One", dob: ADULT }]);
    const refusal = { status: 422, message: expect.stringMatching(/date of birth/i) };
    await expect(joinTeamEntry({}, { join_code: t.code, player: { full_name: "New Joiner" }, privacy_consent: true })).rejects.toMatchObject(refusal);
    await expect(
      joinTeamEntry({}, { join_code: t.code, player_id: t.slot("Kid One"), player: { full_name: "Kid One" }, privacy_consent: true }),
    ).rejects.toMatchObject(refusal);

    const rows = await sql<{ full_name: string; dob: string; consent_status: string }[]>`
      select full_name, to_char(dob, 'YYYY-MM-DD') as dob, consent_status from registration_players where registration_id = ${t.regId}`;
    expect(rows).toEqual([{ full_name: "Kid One", dob: ADULT, consent_status: "pending" }]);

    const joined = await joinTeamEntry(
      {},
      { join_code: t.code, player_id: t.slot("Kid One"), player: { full_name: "Kid One", dob: ADULT }, privacy_consent: true },
    );
    expect(joined.consent_status).toBe("granted");
  });

  it("the date just given lands on the joiner's own record, so nobody asks again; a date already there is kept", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "No Date" }, { full_name: "Has Date", dob: ADULT }]);
    const before = await recordsOf(t.regId);
    await joinTeamEntry({}, { join_code: t.code, player_id: t.slot("No Date"), player: { full_name: "No Date", dob: OTHER_ADULT }, privacy_consent: true });
    await joinTeamEntry({}, { join_code: t.code, player_id: t.slot("Has Date"), player: { full_name: "Has Date", dob: OTHER_ADULT }, privacy_consent: true });
    expect(await recordsOf(t.regId), "both slots keep their own record").toEqual(before);
    expect((await person(before["No Date"]!)).dob).toBe(OTHER_ADULT);
    expect((await person(before["Has Date"]!)).dob, "the organiser's record is not rewritten").toBe(ADULT);
  });

  it("E: a join whose email belongs to somebody with ANOTHER date of birth does not become that person", async () => {
    const r = await rig("team");
    const family = mail("family");
    const parent = await seedPerson(r.auth.orgId, { name: "Pat Parent", dob: "1975-01-01", email: family });
    const t = await team(r, [{ full_name: "Ari Parent" }]);
    const own = (await recordsOf(t.regId))["Ari Parent"];
    expect(own).not.toBe(parent);
    await joinTeamEntry(
      {},
      { join_code: t.code, player_id: t.slot("Ari Parent"), player: { full_name: "Ari Parent", dob: ADULT, email: family }, privacy_consent: true },
    );
    expect((await recordsOf(t.regId))["Ari Parent"], "keeps the record of their own").toBe(own);
  });

  it("E: a slot the captain's email had put on somebody else's record gets a record of its own once the joiner's date differs", async () => {
    const r = await rig("team");
    const family = mail("family");
    const parent = await seedPerson(r.auth.orgId, { name: "Pat Parent", dob: "1975-01-01", email: family });
    // The captain typed the family's email and no date, so the confirm matched the parent: all it had to go on.
    const t = await team(r, [{ full_name: "Ari Parent", email: family }]);
    expect((await recordsOf(t.regId))["Ari Parent"]).toBe(parent);

    await joinTeamEntry(
      {},
      { join_code: t.code, player_id: t.slot("Ari Parent"), player: { full_name: "Ari Parent", dob: ADULT, email: family }, privacy_consent: true },
    );
    const now = (await recordsOf(t.regId))["Ari Parent"]!;
    expect(now).not.toBe(parent);
    expect(await person(now)).toEqual({ full_name: "Ari Parent", email: family, dob: ADULT });
    expect(await person(parent), "the parent's record is untouched").toEqual({ full_name: "Pat Parent", email: family, dob: "1975-01-01" });
    const members = await sql<{ person_id: string }[]>`
      select em.person_id from entrant_members em join registrations r on r.entrant_id = em.entrant_id where r.id = ${t.regId}`;
    expect(members.map((m) => m.person_id)).toEqual([now]);
  });
});

describe.skipIf(!HAS_DB)("D: the record keeps the email it was matched by", () => {
  it("a signed-in player's record keeps their email, so a later signed-out entry with no date finds them", async () => {
    const r = await rig();
    const { id: userId } = await makeUser("player");
    const email = mail("robin");
    const first = await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email, userId }]);
    const record = (await recordsOf(first.regId))["Robin Reyes"]!;
    expect((await person(record)).email).toBe(email);

    const later = await confirmEntry(r, [{ name: "Robin", email }]);
    expect((await recordsOf(later.regId))["Robin"]).toBe(record);
  });

  it("a signed-in player whose record already has an email keeps that one", async () => {
    const r = await rig();
    const { id: userId } = await makeUser("player");
    const kept = mail("kept");
    const first = await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email: kept, userId }]);
    const record = (await recordsOf(first.regId))["Robin Reyes"]!;
    await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email: mail("other"), userId }]);
    expect((await person(record)).email).toBe(kept);
  });

  it("claiming by invite saves the invited address on a record with none, and never replaces one", async () => {
    const { auth } = await seedOrg();
    const blank = await seedPerson(auth.orgId, { name: "Blank Email" });
    const named = await seedPerson(auth.orgId, { name: "Named Email", email: "organiser-typed@test.local" });
    for (const id of [blank, named]) {
      const user = await makeUser("claimer");
      const invite = await createClaimInvite(auth, id, user.email);
      await claimPerson(invite.secret, user.id, user.email);
      expect((await person(id)).email).toBe(id === blank ? user.email : "organiser-typed@test.local");
    }
  });

  // Two holders of one address match nobody ("several matches"), so a second copy would turn every later entry into one more record.
  it("an address another record already holds is not saved a second time: a later entry still finds that record", async () => {
    const r = await rig();
    const email = mail("robin");
    const onFile = await seedPerson(r.auth.orgId, { name: "Robin Reyes", email });
    const { id: userId } = await makeUser("player");
    const signedIn = await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email, userId }]);
    const linked = (await recordsOf(signedIn.regId))["Robin Reyes"]!;
    expect(linked, "premise: the account has a record of its own").not.toBe(onFile);
    const invited = await seedPerson(r.auth.orgId, { name: "R Reyes" });
    const claimer = await makeUser("claimer");
    await sql`update users set email = ${email} where id = ${claimer.id}`;
    await claimPerson((await createClaimInvite(r.auth, invited, email)).secret, claimer.id, email);

    const later = await confirmEntry(r, [{ name: "Robin", email }]);
    expect((await recordsOf(later.regId))["Robin"]).toBe(onFile);
  });

  it("a family address held by somebody with another date of birth is still saved", async () => {
    const r = await rig();
    const email = mail("family");
    await seedPerson(r.auth.orgId, { name: "Parent Reyes", dob: OTHER_ADULT, email });
    const { id: userId } = await makeUser("player");
    const first = await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email, userId }]);
    expect((await person((await recordsOf(first.regId))["Robin Reyes"]!)).email).toBe(email);
  });
});

describe.skipIf(!HAS_DB)("E: same email, different dates of birth is two people", () => {
  it("across two sign-ups: differing dates make two records; the same date under a shorter name, or no date, is the same person", async () => {
    const r = await rig();
    const email = mail("shared");
    const first = await confirmEntry(r, [{ name: "Alexandra Stone", dob: ADULT, email }]);
    const alex = (await recordsOf(first.regId))["Alexandra Stone"]!;

    const short = await confirmEntry(r, [{ name: "Alex", dob: ADULT, email }]);
    expect((await recordsOf(short.regId))["Alex"], "a shorter name alone still matches").toBe(alex);
    const dateless = await confirmEntry(r, [{ name: "A Stone", email }]);
    expect((await recordsOf(dateless.regId))["A Stone"], "one side has no date: still a match").toBe(alex);

    const child = await confirmEntry(r, [{ name: "Alexandra Stone", dob: OTHER_ADULT, email }]);
    const childRecord = (await recordsOf(child.regId))["Alexandra Stone"]!;
    expect(childRecord).not.toBe(alex);
    expect(await person(childRecord)).toEqual({ full_name: "Alexandra Stone", dob: OTHER_ADULT, email });
  });

  it("the same person again, after the address became shared, is found by name and date", async () => {
    const r = await rig();
    const email = mail("shared");
    const a = await confirmEntry(r, [{ name: "Alexandra Stone", dob: ADULT, email }]);
    const b = await confirmEntry(r, [{ name: "Bella Stone", dob: OTHER_ADULT, email }]);
    const again = await confirmEntry(r, [{ name: "Bella Stone", dob: OTHER_ADULT, email }]);
    expect((await recordsOf(again.regId))["Bella Stone"]).toBe((await recordsOf(b.regId))["Bella Stone"]);
    expect((await recordsOf(a.regId))["Alexandra Stone"]).not.toBe((await recordsOf(b.regId))["Bella Stone"]);
  });

  it("two players typed into ONE sign-up with one email: two records when their dates differ", async () => {
    const r = await rig("pair");
    const email = mail("family");
    const both = await confirmEntry(r, [
      { name: "Twin One", dob: ADULT, email },
      { name: "Twin Two", dob: OTHER_ADULT, email },
    ]);
    const records = await recordsOf(both.regId);
    expect(records["Twin One"]).toBeTruthy();
    expect(records["Twin Two"]).toBeTruthy();
    expect(records["Twin One"]).not.toBe(records["Twin Two"]);
    const members = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${both.entrantId}`;
    expect(members.map((m) => m.person_id).sort()).toEqual([records["Twin One"], records["Twin Two"]].sort());
  });
});
