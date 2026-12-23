// Registration follow-up (2026-12-23): one person must not become two player records, and two people must not become one.
//
//  A. A solo sign-up made for oneself carries a date of birth (the ticked "I'm one of the players" already does, at the schema:
//     api-v1/__tests__/public-register-group-request.test.ts).
//  B. Whoever joins by team code or link gives their own date of birth; a refused join leaves the captain's row alone.
//  D. A signed-in player's record, and a record claimed by invite, keep the email they were matched by, only where it has none.
//  E. One email with two different dates of birth is two people. A different or shorter name alone is not.
//  F. A record with no date takes the first date given for it (never one linked to somebody else's login), so E holds from then on.
//  G. Two players of ONE entry are two people unless both the name and the date match: twins get two records and two places.
//  H. The joiner's date corrects the record their captain's typing made; a record with any other life is left as it was.
//  I. A signed-in person's own record is not used across the line between a child's date and an adult's.
//  J. Unlinking a login takes that login's email off the record.
//  K. A date that is no player's (an age outside 4 to 110) is refused at the sign-up and at the join, and nothing is written.
//
// Expected values are what each test seeds or submits. Real Postgres required; skipped without DATABASE_URL.
// Sport: generic (one player per entrant is enough for identity) and football where a real squad is needed; neither sport's rules
// are read by the code under test.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { consentLocked } from "@/lib/guardian";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { claimPerson, createClaimInvite, unlinkPerson } from "../person-claims";
import { approveRegistration } from "../registration-approval";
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

/** A free team entry a captain submits on the public form: confirmed at once, so every row has its record before anyone joins. */
async function team(r: Rig, players: { full_name: string; dob?: string; email?: string }[]) {
  const res = await submitRegistrationGroup(r.ctx, {
    contact: { name: "Cap Tain", email: mail("cap") },
    privacy_consent: true,
    entries: [{ division_id: r.divisionId, entrant_kind: "team", team_name: "Team " + randomUUID().slice(0, 6), players, answers: {} }],
  });
  const entry = res.entries[0]!;
  const rows = await sql<{ id: string; full_name: string }[]>`
    select id, full_name from registration_players where registration_id = ${entry.registration_id}`;
  return { regId: entry.registration_id, code: entry.join_code!, rows, slot: (name: string) => rows.find((x) => x.full_name === name)!.id };
}

/** The player opens the team's link: on the captain's slot when `slotId` is given, else as a new player. A guardian is always named;
 *  the server uses it only for a player under 18. */
async function join(
  t: { code: string },
  player: { full_name: string; dob: string; email?: string },
  opts: { slotId?: string; userId?: string } = {},
): Promise<string> {
  const res = await joinTeamEntry(
    { sessionUserId: opts.userId ?? null },
    {
      join_code: t.code,
      ...(opts.slotId ? { player_id: opts.slotId } : {}),
      player,
      ...(player.dob >= CHILD ? { guardian_name: "Gail Guardian", guardian_consent: true } : {}),
      privacy_consent: true,
    },
  );
  return res.player_id;
}

/** The record one roster row sits on. */
async function recordOfRow(rowId: string): Promise<string> {
  const [row] = await sql<{ person_id: string }[]>`select person_id from registration_players where id = ${rowId}`;
  return row!.person_id;
}

/** Who actually holds a place on the entry, sorted. */
async function membersOf(regId: string): Promise<string[]> {
  const rows = await sql<{ person_id: string }[]>`
    select em.person_id from entrant_members em join registrations r on r.entrant_id = em.entrant_id where r.id = ${regId}`;
  return rows.map((m) => m.person_id).sort();
}

const ADULT = "1990-05-01";
const OTHER_ADULT = "1988-11-20";
/** 13 in 2026: under 18 (a guardian is asked) and under 16 (`consentLocked`). */
const CHILD = "2013-03-09";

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
  it("refuses a join with no date, as a new player and on a captain's slot; the slot keeps the captain's date and stays open", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "Kid One", dob: ADULT }]);
    const refusal = { status: 422, message: expect.stringMatching(/date of birth is required/i) };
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

  it("the date just given lands on the joiner's own record, so nobody asks again", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "No Date" }]);
    const before = await recordsOf(t.regId);
    await join(t, { full_name: "No Date", dob: OTHER_ADULT }, { slotId: t.slot("No Date") });
    expect(await recordsOf(t.regId), "the slot keeps its record").toEqual(before);
    expect((await person(before["No Date"]!)).dob).toBe(OTHER_ADULT);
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

describe.skipIf(!HAS_DB)("F: a record with no date takes the first date given for it", () => {
  it("parent, then child, then both again, one email: the blank record is the parent's from the first date on, the child has their own", async () => {
    const r = await rig();
    const email = mail("family");
    const pat = await seedPerson(r.auth.orgId, { name: "Pat Parent", email });
    const parent = await confirmEntry(r, [{ name: "Pat Parent", dob: ADULT, email }]);
    expect((await recordsOf(parent.regId))["Pat Parent"]).toBe(pat);
    expect((await person(pat)).dob).toBe(ADULT);

    const child = await confirmEntry(r, [{ name: "Kit Parent", dob: CHILD, email }]);
    const kit = (await recordsOf(child.regId))["Kit Parent"]!;
    expect(kit).not.toBe(pat);
    expect(await person(kit)).toEqual({ full_name: "Kit Parent", dob: CHILD, email });

    // The second season, in another division of the same club: nobody becomes a third record.
    const [{ competition_id }] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${r.divisionId}`;
    const next: Rig = { ...r, divisionId: await addDivision(r.auth, competition_id, "individual") };
    expect((await recordsOf((await confirmEntry(next, [{ name: "Kit Parent", dob: CHILD, email }])).regId))["Kit Parent"]).toBe(kit);
    expect((await recordsOf((await confirmEntry(next, [{ name: "Pat", dob: ADULT, email }])).regId))["Pat"]).toBe(pat);
  });

  it("parent and child typed into ONE sign-up: the same two records, and two places", async () => {
    const r = await rig("pair");
    const email = mail("family");
    const pat = await seedPerson(r.auth.orgId, { name: "Pat Parent", email });
    const both = await confirmEntry(r, [
      { name: "Pat Parent", dob: ADULT, email },
      { name: "Kit Parent", dob: CHILD, email },
    ]);
    const records = await recordsOf(both.regId);
    expect(records["Pat Parent"]).toBe(pat);
    expect(await membersOf(both.regId)).toEqual([pat, records["Kit Parent"]!].sort());
    expect(new Set(await membersOf(both.regId)).size).toBe(2);
  });

  it("another club's blank record is not touched", async () => {
    const here = await rig();
    const there = await rig();
    const email = mail("family");
    const mine = await seedPerson(here.auth.orgId, { name: "Pat Parent", email });
    const theirs = await seedPerson(there.auth.orgId, { name: "Pat Parent", email });
    await confirmEntry(here, [{ name: "Pat Parent", dob: ADULT, email }]);
    expect((await person(mine)).dob).toBe(ADULT);
    expect((await person(theirs)).dob).toBeNull();
  });

  it("claimed and skipped: signed out never dates the linked record, a child never lands on it, and the player's own signed-in entry dates it", async () => {
    const r = await rig();
    const user = await makeUser("claimer");
    const linked = await seedPerson(r.auth.orgId, { name: "Pat Parent" });
    await claimPerson((await createClaimInvite(r.auth, linked, user.email)).secret, user.id, user.email);
    expect(await person(linked), "premise: claimed, the address saved, the date skipped").toMatchObject({ email: user.email, dob: null });

    // Signed out, an adult's email is still all there is to go on: the entry lands there, but nothing proves the date is theirs.
    const out = await confirmEntry(r, [{ name: "Pat Parent", dob: OTHER_ADULT, email: user.email }]);
    expect((await recordsOf(out.regId))["Pat Parent"]).toBe(linked);
    expect((await person(linked)).dob, "somebody else's login: never dated from a signed-out entry").toBeNull();

    const child = await confirmEntry(r, [{ name: "Kit Parent", dob: CHILD, email: user.email }]);
    const kit = (await recordsOf(child.regId))["Kit Parent"]!;
    expect(kit, "a child is not put on an account's record").not.toBe(linked);

    await confirmEntry(r, [{ name: "Pat Parent", dob: ADULT, email: user.email, userId: user.id }]);
    expect((await person(linked)).dob, "their own login: the date just given is theirs").toBe(ADULT);
    const again = await confirmEntry(r, [{ name: "Kit Parent", dob: CHILD, email: user.email }]);
    expect((await recordsOf(again.regId))["Kit Parent"]).toBe(kit);
  });

  it("a child who joins on a slot and is found by email on their own blank record is dated there, so the under-16 lock applies", async () => {
    const r = await rig("team");
    const email = mail("kit");
    const kit = await seedPerson(r.auth.orgId, { name: "Kit Junior", email });
    const t = await team(r, [{ full_name: "Kit Junior" }]);
    expect((await recordsOf(t.regId))["Kit Junior"], "premise: the captain's typing made another").not.toBe(kit);
    await join(t, { full_name: "Kit Junior", dob: CHILD, email }, { slotId: t.slot("Kit Junior") });
    expect((await recordsOf(t.regId))["Kit Junior"]).toBe(kit);
    expect(consentLocked((await person(kit)).dob)).toBe(true);
  });

  it("a child on a slot that sits on an adult account's undated record gets a record of their own", async () => {
    const r = await rig("team");
    const user = await makeUser("claimer");
    const linked = await seedPerson(r.auth.orgId, { name: "Pat Parent", email: user.email });
    await sql`update persons set user_id = ${user.id} where id = ${linked}`;
    const t = await team(r, [{ full_name: "Kit Junior", email: user.email }]);
    expect((await recordsOf(t.regId))["Kit Junior"], "premise: the address was all the confirm had").toBe(linked);
    await join(t, { full_name: "Kit Junior", dob: CHILD, email: user.email }, { slotId: t.slot("Kit Junior") });
    const kit = (await recordsOf(t.regId))["Kit Junior"]!;
    expect(kit).not.toBe(linked);
    expect(await membersOf(t.regId)).toEqual([kit]);
    expect((await person(linked)).dob).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("G: two players of one entry are two people unless name and date both match", () => {
  it("twins typed in together with one email and one date: two records, two places, and each is found again next time", async () => {
    const r = await rig("pair");
    const email = mail("twins");
    const both = await confirmEntry(r, [
      { name: "Ana Twin", dob: CHILD, email },
      { name: "Ben Twin", dob: CHILD, email },
    ]);
    const records = await recordsOf(both.regId);
    expect(records["Ana Twin"]).not.toBe(records["Ben Twin"]);
    expect(await membersOf(both.regId)).toEqual([records["Ana Twin"]!, records["Ben Twin"]!].sort());

    // Typed the other way round the second time.
    const again = await confirmEntry(r, [
      { name: "Ben Twin", dob: CHILD, email },
      { name: "Ana Twin", dob: CHILD, email },
    ]);
    expect(await recordsOf(again.regId)).toEqual(records);
  });

  it("the twin already on file keeps their record when the other is typed first", async () => {
    const r = await rig("pair");
    const email = mail("twins");
    const ana = await seedPerson(r.auth.orgId, { name: "Ana Twin", dob: CHILD, email });
    const both = await confirmEntry(r, [
      { name: "Ben Twin", dob: CHILD, email },
      { name: "Ana Twin", dob: CHILD, email },
    ]);
    const records = await recordsOf(both.regId);
    expect(records["Ana Twin"]).toBe(ana);
    expect(records["Ben Twin"]).not.toBe(ana);
  });

  it("twins joining a confirmed team by code, one parent's email: two records and two places", async () => {
    const r = await rig("team");
    const email = mail("twins");
    const t = await team(r, [{ full_name: "Cap Tain" }]);
    const ana = await recordOfRow(await join(t, { full_name: "Ana Twin", dob: CHILD, email }));
    const ben = await recordOfRow(await join(t, { full_name: "Ben Twin", dob: CHILD, email }));
    expect(ben).not.toBe(ana);
    const captain = (await recordsOf(t.regId))["Cap Tain"]!;
    expect(await membersOf(t.regId)).toEqual([captain, ana, ben].sort());
  });

  it("a joiner whose name and date find the record a teammate already holds gets their own", async () => {
    const r = await rig("team");
    const email = mail("kit");
    const onFile = await seedPerson(r.auth.orgId, { name: "Kit Junior", dob: ADULT, email });
    const t = await team(r, [{ full_name: "Kitty", dob: ADULT, email }]);
    expect((await recordsOf(t.regId))["Kitty"], "premise: a shorter name, same email and date").toBe(onFile);
    const joiner = await recordOfRow(await join(t, { full_name: "Kit Junior", dob: ADULT, email: mail("other") }));
    expect(joiner).not.toBe(onFile);
    expect(await membersOf(t.regId)).toEqual([onFile, joiner].sort());
  });

  it("a member the organiser added to the squad by hand is not a joiner with another name; the same name and date is", async () => {
    const r = await rig("team");
    const email = mail("family");
    const added = await seedPerson(r.auth.orgId, { name: "Ana Twin", dob: CHILD, email });
    const t = await team(r, [{ full_name: "Cap Tain" }]);
    await sql`insert into entrant_members (entrant_id, person_id) select entrant_id, ${added} from registrations where id = ${t.regId}`;
    const ben = await recordOfRow(await join(t, { full_name: "Ben Twin", dob: CHILD, email }));
    expect(ben).not.toBe(added);
    expect(await membersOf(t.regId)).toHaveLength(3);
    const ana = await recordOfRow(await join(t, { full_name: "Ana Twin", dob: CHILD, email }));
    expect(ana).toBe(added);
    expect(await membersOf(t.regId)).toHaveLength(3);
  });

  it("an undated pair with one email and two names is two people; the same name and date twice is one", async () => {
    const r = await rig("pair");
    const shared = mail("pair");
    const undated = await confirmEntry(r, [
      { name: "Ana Pair", email: shared },
      { name: "Ben Pair", email: shared },
    ]);
    expect(await membersOf(undated.regId)).toHaveLength(2);

    const typedTwice = await confirmEntry(r, [
      { name: "Ana Pair", dob: ADULT, email: shared },
      { name: "ana pair ", dob: ADULT, email: shared },
    ]);
    expect(await membersOf(typedTwice.regId)).toHaveLength(1);
  });

  it("a signed-in captain's second player: the account's own record is not given to a partner with another name", async () => {
    const r = await rig("team");
    const user = await makeUser("player");
    const t = await team(r, [{ full_name: "Cap Tain" }]);
    const self = await recordOfRow(await join(t, { full_name: "Robin Reyes", dob: ADULT, email: user.email }, { userId: user.id }));
    const partner = await recordOfRow(await join(t, { full_name: "Sam Reyes", dob: OTHER_ADULT, email: user.email }, { userId: user.id }));
    expect(partner).not.toBe(self);
    expect(await membersOf(t.regId)).toHaveLength(3);
  });

  it("a partner typed in above the signed-in player, with the same address and no date, does not take the account's record", async () => {
    const r = await rig("pair");
    const user = await makeUser("player");
    const own = await seedPerson(r.auth.orgId, { name: "Robin Reyes", dob: ADULT, email: user.email });
    await sql`update persons set user_id = ${user.id} where id = ${own}`;
    const both = await confirmEntry(r, [
      { name: "Sam Reyes", email: user.email },
      { name: "Rob", dob: ADULT, email: user.email, userId: user.id },
    ]);
    const records = await recordsOf(both.regId);
    expect(records["Rob"]).toBe(own);
    expect(await membersOf(both.regId)).toEqual([own, records["Sam Reyes"]!].sort());
    expect(records["Sam Reyes"]).not.toBe(own);
  });

  it("a teammate filled in on the captain's phone before the entry is approved: the captain keeps their record, blank email and all", async () => {
    const r = await rig("team");
    await sql`update registration_settings set approval = 'manual' where division_id = ${r.divisionId}`;
    const robin = await makeUser("robin");
    const own = await seedPerson(r.auth.orgId, { name: "Robin Reyes" });
    await sql`update persons set user_id = ${robin.id} where id = ${own}`;
    const res = await submitRegistrationGroup({ ...r.ctx, sessionUserId: robin.id }, {
      contact: { name: "Robin Reyes", email: robin.email, dob: ADULT },
      privacy_consent: true,
      entries: [{
        division_id: r.divisionId, entrant_kind: "team", team_name: "Team " + randomUUID().slice(0, 6), answers: {},
        registering_self: true, self_player_index: 0, players: [{ full_name: "Robin Reyes", is_captain: true }, { full_name: "Sam Stone" }],
      }],
    });
    const { registration_id: regId, join_code } = res.entries[0]!;
    const [slot] = await sql<{ id: string }[]>`
      select id from registration_players where registration_id = ${regId} and full_name = 'Sam Stone' and person_id is null`;
    const sam = { full_name: "Sam Stone", dob: OTHER_ADULT, email: mail("sam") };
    await join({ code: join_code! }, sam, { slotId: slot!.id, userId: robin.id });
    // One login speaks for one player of an entry. The joins made before this rule left it on both rows, and those entries still wait.
    const both = await sql`update registration_players set user_id = ${robin.id} where id = ${slot!.id} and user_id is null returning id`;
    expect(both, "the join left Robin's login off Sam's row").toHaveLength(1);

    await approveRegistration(r.auth, regId);
    const records = await recordsOf(regId);
    expect(records["Robin Reyes"]).toBe(own);
    expect(await person(own)).toEqual({ full_name: "Robin Reyes", dob: ADULT, email: robin.email });
    expect(await person(records["Sam Stone"]!)).toEqual({ full_name: "Sam Stone", dob: OTHER_ADULT, email: sam.email });
    expect(await membersOf(regId)).toEqual([own, records["Sam Stone"]!].sort());
  });

  it("two rows that shared one record part, with a place each, once one of them gives another date", async () => {
    const r = await rig("team");
    const email = mail("lee");
    const t = await team(r, [
      { full_name: "Sam Lee", email },
      { full_name: "Sam Lee", email },
    ]);
    expect(await membersOf(t.regId), "premise: one name, no dates, one email").toHaveLength(1);
    await join(t, { full_name: "Sam Lee", dob: ADULT, email }, { slotId: t.rows[0]!.id });
    await join(t, { full_name: "Sam Lee", dob: CHILD, email }, { slotId: t.rows[1]!.id });
    const [senior, junior] = [await recordOfRow(t.rows[0]!.id), await recordOfRow(t.rows[1]!.id)];
    expect(await membersOf(t.regId)).toEqual([senior, junior].sort());
    expect([(await person(senior)).dob, (await person(junior)).dob]).toEqual([ADULT, CHILD]);
  });
});

/** A second team division in the same competition. */
async function teamDivisionLike(r: Rig): Promise<string> {
  const [{ competition_id }] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${r.divisionId}`;
  return addDivision(r.auth, competition_id, "team");
}

describe.skipIf(!HAS_DB)("H: the joiner corrects the date their captain typed", () => {
  it.each([
    ["an adult typed for a child", ADULT, CHILD, true],
    ["a child typed for an adult", CHILD, ADULT, false],
  ])("%s: the record this entry made takes the joiner's date, the lock follows, and the next entry finds it", async (_what, typed, real, locked) => {
    const r = await rig("team");
    const email = mail("kit");
    const t = await team(r, [{ full_name: "Kit Junior", dob: typed }]);
    const made = (await recordsOf(t.regId))["Kit Junior"]!;
    expect((await person(made)).dob, "premise: the captain's date").toBe(typed);
    await join(t, { full_name: "Kit Junior", dob: real, email }, { slotId: t.slot("Kit Junior") });
    expect((await recordsOf(t.regId))["Kit Junior"]).toBe(made);
    expect(await person(made)).toEqual({ full_name: "Kit Junior", dob: real, email });
    expect(consentLocked((await person(made)).dob)).toBe(locked);

    const next = await confirmEntry({ ...r, divisionId: await teamDivisionLike(r) }, [{ name: "Kit", dob: real, email }]);
    expect((await recordsOf(next.regId))["Kit"], "no second record").toBe(made);
  });

  it("a record the organiser had before this entry keeps its date; the joiner gets their own, and the place", async () => {
    const r = await rig("team");
    const onFile = await seedPerson(r.auth.orgId, { name: "Kit Junior", dob: ADULT });
    const t = await team(r, [{ full_name: "Kit Junior", dob: ADULT }]);
    expect((await recordsOf(t.regId))["Kit Junior"], "premise: found by name and date").toBe(onFile);
    await join(t, { full_name: "Kit Junior", dob: CHILD, email: mail("kit") }, { slotId: t.slot("Kit Junior") });
    const own = (await recordsOf(t.regId))["Kit Junior"]!;
    expect(own).not.toBe(onFile);
    expect((await person(own)).dob).toBe(CHILD);
    expect(await person(onFile)).toEqual({ full_name: "Kit Junior", dob: ADULT, email: null });
    expect(await membersOf(t.regId)).toEqual([own]);
  });

  it.each<[string, (id: string, r: Rig) => Promise<unknown>]>([
    ["was on another entry, taken off its squad again", async (id, r) => {
      const other = await confirmEntry({ ...r, divisionId: await teamDivisionLike(r) }, [{ name: "Kit Junior", dob: ADULT }]);
      expect((await recordsOf(other.regId))["Kit Junior"], "premise: one record, two entries").toBe(id);
      await sql`delete from entrant_members em using registrations g where g.id = ${other.regId} and em.entrant_id = g.entrant_id and em.person_id = ${id}`;
    }],
    ["was put on another entry by hand", async (id, r) => {
      const [e] = await sql<{ id: string }[]>`
        insert into entrants (division_id, kind, display_name, status) values (${await teamDivisionLike(r)}, 'team', 'By hand', 'confirmed') returning id`;
      await sql`insert into entrant_members (entrant_id, person_id) values (${e!.id}, ${id})`;
    }],
    ["has a login", async (id) => sql`update persons set user_id = ${(await makeUser("claimer")).id} where id = ${id}`],
    ["was renamed", (id) => sql`update persons set full_name = 'Kit J.' where id = ${id}`],
    ["was given a gender", (id) => sql`update persons set gender = 'f' where id = ${id}`],
    ["had its public name switched off", (id) => sql`update persons set consent = '{"public_name": false}'::jsonb where id = ${id}`],
    ["was given a photo", (id) => sql`update persons set photo_path = 'org/p.jpg' where id = ${id}`],
    ["was given a reference", (id) => sql`update persons set external_ref = 'FA-1' where id = ${id}`],
    ["is in a club team", async (id, r) => {
      const [team] = await sql<{ id: string }[]>`insert into teams (org_id, name) values (${r.auth.orgId}, ${"T " + randomUUID().slice(0, 6)}) returning id`;
      await sql`insert into team_members (team_id, person_id) values (${team!.id}, ${id})`;
    }],
    ["is an official too", (id, r) => sql`insert into officials (org_id, person_id, display_name) values (${r.auth.orgId}, ${id}, 'Kit Junior')`],
    ["was given a sport profile", (id, r) => sql`insert into player_profiles (person_id, sport_key, org_id) values (${id}, 'football', ${r.auth.orgId})`],
    ["had another record merged into it", async (id, r) => {
      const other = await seedPerson(r.auth.orgId, { name: "Kit J" });
      await sql`update persons set merged_into = ${id} where id = ${other}`;
    }],
  ])("a record made by this entry that since %s keeps its date; the joiner gets their own", async (_what, touch) => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "Kit Junior", dob: ADULT }]);
    const made = (await recordsOf(t.regId))["Kit Junior"]!;
    await touch(made, r);
    await join(t, { full_name: "Kit Junior", dob: CHILD, email: mail("kit") }, { slotId: t.slot("Kit Junior") });
    const own = (await recordsOf(t.regId))["Kit Junior"]!;
    expect(own).not.toBe(made);
    expect((await person(own)).dob).toBe(CHILD);
    expect((await person(made)).dob).toBe(ADULT);
    expect(await membersOf(t.regId)).toEqual([own]);
  });
});

describe.skipIf(!HAS_DB)("H: a date the organiser has put right since", () => {
  it("is not replaced by the joiner's: they get their own record", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "Kit Junior", dob: ADULT }]);
    const made = (await recordsOf(t.regId))["Kit Junior"]!;
    await sql`update persons set dob = ${OTHER_ADULT} where id = ${made}`;
    await join(t, { full_name: "Kit Junior", dob: CHILD, email: mail("kit") }, { slotId: t.slot("Kit Junior") });
    expect((await recordsOf(t.regId))["Kit Junior"]).not.toBe(made);
    expect((await person(made)).dob).toBe(OTHER_ADULT);
  });
});

describe.skipIf(!HAS_DB)("E: several records share the email, and one has the date given", () => {
  it("that one is the match, under a shorter name too", async () => {
    const r = await rig();
    const email = mail("shared");
    const alexandra = await seedPerson(r.auth.orgId, { name: "Alexandra Stone", dob: ADULT, email });
    const bella = await seedPerson(r.auth.orgId, { name: "Bella Stone", dob: OTHER_ADULT, email });
    await seedPerson(r.auth.orgId, { name: "Cleo Stone", email });
    const alex = await confirmEntry(r, [{ name: "Alex", dob: ADULT, email }]);
    expect((await recordsOf(alex.regId))["Alex"]).toBe(alexandra);
    const bel = await confirmEntry(r, [{ name: "Bel", dob: OTHER_ADULT, email }]);
    expect((await recordsOf(bel.regId))["Bel"]).toBe(bella);
  });
});

describe.skipIf(!HAS_DB)("I: signed in, a child's record and an adult's are never one", () => {
  it("a parent who claimed their child's record signs themselves up: a record of their own without the login, found again signed in and signed out", async () => {
    const r = await rig();
    const parent = await makeUser("parent");
    const child = await seedPerson(r.auth.orgId, { name: "Kit Junior", dob: CHILD, email: parent.email });
    await claimPerson((await createClaimInvite(r.auth, child, parent.email)).secret, parent.id, parent.email);

    const row = { name: "Pat Parent", dob: ADULT, email: parent.email };
    const first = (await recordsOf((await confirmEntry(r, [{ ...row, userId: parent.id }])).regId))["Pat Parent"]!;
    expect(first).not.toBe(child);
    const [login] = await sql<{ user_id: string | null }[]>`select user_id from persons where id = ${first}`;
    expect(login!.user_id).toBeNull();
    expect((await recordsOf((await confirmEntry(r, [{ ...row, userId: parent.id }])).regId))["Pat Parent"], "again, signed in").toBe(first);
    expect((await recordsOf((await confirmEntry(r, [row])).regId))["Pat Parent"], "again, signed out").toBe(first);
    expect(await person(child)).toEqual({ full_name: "Kit Junior", dob: CHILD, email: parent.email });
  });

  it("the reverse: a child's entry carrying an adult's account does not land on the adult's record", async () => {
    const r = await rig();
    const parent = await makeUser("parent");
    const own = await seedPerson(r.auth.orgId, { name: "Pat Parent", dob: ADULT, email: parent.email });
    await sql`update persons set user_id = ${parent.id} where id = ${own}`;
    const entry = await confirmEntry(r, [{ name: "Kit Junior", dob: CHILD, email: parent.email, userId: parent.id }]);
    const kit = (await recordsOf(entry.regId))["Kit Junior"]!;
    expect(kit).not.toBe(own);
    expect((await person(kit)).dob).toBe(CHILD);
  });

  it("two different adult dates stay one record, with the date it had: more likely a typing slip", async () => {
    const r = await rig();
    const user = await makeUser("player");
    const first = await confirmEntry(r, [{ name: "Robin Reyes", dob: ADULT, email: user.email, userId: user.id }]);
    const record = (await recordsOf(first.regId))["Robin Reyes"]!;
    const slip = await confirmEntry(r, [{ name: "Robin Reyes", dob: "1990-01-05", email: user.email, userId: user.id }]);
    expect((await recordsOf(slip.regId))["Robin Reyes"]).toBe(record);
    expect((await person(record)).dob).toBe(ADULT);
  });
});

describe.skipIf(!HAS_DB)("J: unlinking the wrong claimer", () => {
  it("takes their email off the record, so their next entry is their own and the right player's address can be saved", async () => {
    const r = await rig();
    const wrong = await makeUser("wrong");
    const right = await makeUser("right");
    const record = await seedPerson(r.auth.orgId, { name: "Robin Reyes" });
    await claimPerson((await createClaimInvite(r.auth, record, wrong.email)).secret, wrong.id, wrong.email);
    expect((await person(record)).email, "premise: the claim saved the address").toBe(wrong.email);

    await unlinkPerson(r.auth, record);
    expect((await person(record)).email).toBeNull();
    const theirs = await confirmEntry(r, [{ name: "Wrong Person", email: wrong.email }]);
    expect((await recordsOf(theirs.regId))["Wrong Person"]).not.toBe(record);
    await claimPerson((await createClaimInvite(r.auth, record, right.email)).secret, right.id, right.email);
    expect((await person(record)).email).toBe(right.email);
  });

  it("keeps an address that is not the login's, and changes nothing on a record with no login", async () => {
    const { auth } = await seedOrg();
    const user = await makeUser("claimer");
    const record = await seedPerson(auth.orgId, { name: "Robin Reyes", email: "organiser-typed@test.local" });
    await claimPerson((await createClaimInvite(auth, record, user.email)).secret, user.id, user.email);
    await unlinkPerson(auth, record);
    await unlinkPerson(auth, record);
    expect((await person(record)).email).toBe("organiser-typed@test.local");
  });
});

describe.skipIf(!HAS_DB)("K: a date that is no player's is refused", () => {
  const thisYear = new Date().getUTCFullYear();
  /** A year typed as "15", the date a phone's box opens on, a toddler, next year. */
  const IMPOSSIBLE = ["0015-06-01", new Date().toISOString().slice(0, 10), `${thisYear - 3}-01-01`, `${thisYear + 1}-01-01`];
  const refusal = { status: 422, code: "DOB_INVALID" };

  it("at the sign-up: the registrant's own date, on the contact or the row, and a teammate's; no entry is left", async () => {
    const r = await rig("team");
    const submit = (contactDob: string | undefined, players: { full_name: string; dob?: string }[], solo: boolean, self = false) =>
      submitRegistrationGroup(r.ctx, {
        contact: { name: "Jo Solo", email: mail("jo"), dob: contactDob, guardian_name: "Gail Guardian", guardian_consent: true },
        privacy_consent: true,
        entries: [
          { division_id: r.divisionId, entrant_kind: "team", free_agent: solo, registering_self: self, self_player_index: self ? 0 : undefined, team_name: solo ? undefined : "Team " + randomUUID().slice(0, 6), players, answers: {} },
        ],
      });
    for (const dob of IMPOSSIBLE) {
      await expect(submit(dob, [{ full_name: "Jo Solo" }], true), `contact ${dob}`).rejects.toMatchObject(refusal);
      await expect(submit(undefined, [{ full_name: "Jo Solo", dob }], true), `own row ${dob}`).rejects.toMatchObject(refusal);
      await expect(submit(dob, [{ full_name: "Jo Solo", dob: ADULT }], false, true), `contact, though the row has one ${dob}`).rejects.toMatchObject(refusal);
      await expect(submit(undefined, [{ full_name: "Ana One" }, { full_name: "Ben Two", dob }], false), `teammate ${dob}`).rejects.toMatchObject(refusal);
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${r.divisionId}`;
    expect(n).toBe(0);
    await submit(undefined, [{ full_name: "Ana One" }, { full_name: "Ben Two", dob: CHILD }], false);
  });

  it("at the join, as a new player and on a slot: the slot keeps the captain's date and stays open for the real one", async () => {
    const r = await rig("team");
    const t = await team(r, [{ full_name: "Kit Junior", dob: ADULT }]);
    for (const dob of IMPOSSIBLE) {
      await expect(join(t, { full_name: "New Joiner", dob }), `new ${dob}`).rejects.toMatchObject(refusal);
      await expect(join(t, { full_name: "Kit Junior", dob }, { slotId: t.slot("Kit Junior") }), `slot ${dob}`).rejects.toMatchObject(refusal);
    }
    const rows = await sql<{ dob: string; consent_status: string }[]>`
      select to_char(dob, 'YYYY-MM-DD') as dob, consent_status from registration_players where registration_id = ${t.regId}`;
    expect(rows).toEqual([{ dob: ADULT, consent_status: "pending" }]);
    await join(t, { full_name: "Kit Junior", dob: CHILD }, { slotId: t.slot("Kit Junior") });
  });
});
