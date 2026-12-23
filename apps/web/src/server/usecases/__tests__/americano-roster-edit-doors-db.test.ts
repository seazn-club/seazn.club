// W7a app PR B, T15 fix round 2 (the O-1 sweep): the doors that change WHO an entry is, on a drawn americano or mexicano. The session seats
// PERSONS, in pair entrants of its own, so an edit of an entry's roster never reached it: the old player stayed seated and the new one was
// never in the field. Each door is driven for real; the rows are read back from the database.
//
// Expected values, from the rulebook and the rulings: a leaver's unplayed rounds are drawn again without them (RB7-O8) and an arrival is
// seated (RB7-O5), so before Start the edit is a leave and, when the entry is again one person, an arrival. A player who played keeps their
// points, under their own entry (RB7-O8; the stored table names a player through it), so after Start the entry keeps its player and the edit
// is refused by name: withdraw them, then add the other.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { americanoFieldAt, americanoStoredTable, loadAmericanoStandings, readAmericanoFieldSize } from "../americano";
import { recordAmericanoNoShow } from "../americano-off-script";
import { createEntrants, patchEntrant, syncEntrantRosterFromSquad } from "../entrants";
import { commitImport, createImport } from "../imports";
import { assignSoloSignUp } from "../registration-assign";
import { joinTeamEntry, previewJoinEntry } from "../registration-submit";
import { rejectRegistration } from "../registration-approval";
import { confirmRegistration, putRegistrationSettings, sweepRegistrations, withdrawRegistrationOrganiser, withdrawRegistrationPublic } from "../registrations";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { completeStage, generateStageFixtures } from "../stages";
import { withTenant } from "@/lib/db";
import { setTeamSquad } from "../teams";
import { seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;
const LOCKED = "AMERICANO_ROSTER_LOCKED";
const MODES = ["americano", "mexicano"] as const;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const membersOf = async (entrantId: string) => (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId} order by person_id`).map((m) => m.person_id);
const newPerson = async (r: TruthRig, name: string) => (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, ${name}) returning id`)[0]!.id;
const seatedAnywhere = async (r: TruthRig, person: string) => (await fixturesOf(r.stageId)).some((f) => f.status !== "cancelled" && f.people.includes(person));
const presenceOf = async (r: TruthRig, person: string) =>
  (await sql<{ joined_before_round: number; left_after_round: number | null }[]>`select joined_before_round, left_after_round from americano_presence where stage_id = ${r.stageId} and person_id = ${person}`)[0];
const snapshotHolds = async (r: TruthRig, entrantId: string) => JSON.stringify(await sql`select rows from standings_snapshots where stage_id = ${r.stageId}`).includes(entrantId);
const presentAt = (r: TruthRig, round: number) => withTenant(r.auth.orgId, async (tx) => (await americanoFieldAt(tx, r.stageId, round)).present);

const teamSettings = (r: TruthRig) =>
  putRegistrationSettings(r.auth, r.divisionId, {
    enabled: true, entrant_kind: "team", payment_method: "offline", fee_cents: 0, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null, approval: "auto",
  } as never);
/** A confirmed team entry of one, by registration. */
async function soloTeam(r: TruthRig, name: string) {
  await teamSettings(r);
  const { registration } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, players: [{ name }] });
  const entrantId = (await confirmRegistration(r.auth, registration.id)).entrant_id!;
  return { registrationId: registration.id, entrantId };
}
async function freeAgent(r: TruthRig, name: string) {
  const { registration, access_token } = await seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, players: [{ name }] });
  await sql`update registrations set free_agent = true, status = 'confirmed' where id = ${registration.id}`;
  return { id: registration.id, token: access_token };
}
async function commitFile(r: TruthRig, player: string) {
  const [{ slug }] = await sql<{ slug: string }[]>`select slug from divisions where id = ${r.divisionId}`;
  const file = { filename: "roster.csv", contentType: "text/csv", buffer: Buffer.from(["Club,Team,Player,DOB,Number,Position,Captain,Division", `Solo SC,Solo,${player},1990-01-01,,,,${slug}`].join("\r\n"), "utf8") };
  const preview = await createImport(r.auth, file as never);
  return { preview, commit: () => commitImport(r.auth, preview.importId, null) };
}

interface Door {
  name: string;
  /** The entry of one person, made before Generate; `edit` is the door. `after`: how many people the entry holds then. */
  prepare: (r: TruthRig) => Promise<{ entrantId: string; edit: () => Promise<unknown> }>;
  after: 1 | 2;
  /** The join link and a placement check the roster cap (`position_catalog.lineup`): 1 for generic and carrom, 2 for badminton and tennis. */
  sport?: "badminton";
}
const DOORS: readonly Door[] = [
  {
    name: "PATCH members",
    after: 1,
    prepare: async (r) => {
      const [e] = await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Solo", members: [{ person_id: await newPerson(r, "Ann Old"), is_captain: false, roles: [] }] }] as never);
      const next = await newPerson(r, "Bea New");
      return { entrantId: e!.id, edit: () => patchEntrant(r.auth, e!.id, { members: [{ person_id: next, is_captain: false, roles: [] }] } as never) };
    },
  },
  {
    name: "the squad sync",
    after: 1,
    prepare: async (r) => {
      const [team] = await sql<{ id: string }[]>`insert into teams (org_id, name) values (${r.auth.orgId}, 'Solo') returning id`;
      const squad = (person_id: string) => setTeamSquad(r.auth, team!.id, [{ person_id, squad_number: null, default_position_key: null, is_captain: false, roles: [] }]);
      const old = await newPerson(r, "Ann Old");
      const next = await newPerson(r, "Bea New");
      await squad(old);
      const [e] = await createEntrants(r.auth, r.divisionId, [{ kind: "team", team_id: team!.id, members: [{ person_id: old, is_captain: false, roles: [] }] }] as never);
      return {
        entrantId: e!.id,
        edit: async () => {
          await squad(next);
          await syncEntrantRosterFromSquad(r.auth, e!.id);
        },
      };
    },
  },
  {
    name: "an import onto the entry",
    after: 2,
    prepare: async (r) => {
      await (await commitFile(r, "Ann Old")).commit();
      const [e] = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} order by created_at desc, id limit 1`;
      return { entrantId: e!.id, edit: async () => (await commitFile(r, "Bea New")).commit() };
    },
  },
  {
    name: "the join link",
    after: 2,
    sport: "badminton",
    prepare: async (r) => {
      const { registrationId, entrantId } = await soloTeam(r, "Ann Old");
      const code = `J${randomUUID().slice(0, 7).toUpperCase()}`;
      await sql`update registrations set join_code = ${code} where id = ${registrationId}`;
      return { entrantId, edit: () => joinTeamEntry({}, { join_code: code, player: { full_name: "Bea New", dob: "1990-01-01" }, privacy_consent: true, media_consent: false } as never) };
    },
  },
  {
    name: "a solo sign-up placed on it",
    after: 2,
    sport: "badminton",
    prepare: async (r) => {
      const { registrationId, entrantId } = await soloTeam(r, "Ann Old");
      const solo = await freeAgent(r, "Bea New");
      return { entrantId, edit: () => assignSoloSignUp(r.auth, { registration_id: solo.id, target_registration_id: registrationId }) };
    },
  },
];

const BADMINTON = {
  sport: "badminton",
  variant: Object.keys(builtinModules.find((m) => m.key === "badminton")!.variants)[0]!,
  config: { entrants: { kinds: ["individual", "team"], defaultKind: "team" } },
};

/** Round 1 under way: played out on generic, started on badminton (its own scorer; a started match is what the rule reads). */
async function playOn(r: TruthRig, door: Door) {
  if (door.sport === undefined) return playRoundGeneric(r, 1);
  const round = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
  for (const f of round) await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
  return round.length;
}

/** Seven players and the entry under test: eight on two courts, so everyone is seated in every round. */
async function session(mode: (typeof MODES)[number], door: Door, rounds = 4) {
  const r = await truthRig({ mode, players: 7, rounds, kind: "team", generate: false, start: false, ...(door.sport ? BADMINTON : {}) });
  const { entrantId, edit } = await door.prepare(r);
  const [old, ...rest] = await membersOf(entrantId);
  expect(rest, `${door.name}: premise - an entry of one`).toEqual([]);
  await generateStageFixtures(r.auth, r.stageId);
  expect(await seatedAnywhere(r, old!), `${door.name}: premise - seated`).toBe(true);
  return { r, entrantId, edit, old: old! };
}

describe("T15 fix round 2: an entry's player changed on a drawn session", () => {
  for (const door of DOORS) {
    it.skipIf(!HAS_DB)(`RB7-O8 O5 ${door.name} before Start: the old player leaves and the rounds are drawn again; an entry that is still one person is seated`, async () => {
      // differential: today the old player stays seated all night and the new one is in no round.
      let checked = 0;
      for (const mode of MODES) {
        const { r, entrantId, edit, old } = await session(mode, door);
        await edit();
        const now = await membersOf(entrantId);
        expect(now.length, `${mode}: premise - the roster was written`).toBe(door.after);
        expect(await seatedAnywhere(r, old), `${mode}: the old player is seated nowhere`).toBe(false);
        expect(await presenceOf(r, old), `${mode}: left before round 1`).toMatchObject({ left_after_round: 0 });
        const present = await presentAt(r, 1);
        if (door.after === 1) {
          expect(present.includes(now[0]!), `${mode}: the new player is in the field`).toBe(true);
          expect(present.length, `${mode}: eight again`).toBe(8);
          expect(await seatedAnywhere(r, now[0]!), `${mode}: and seated`).toBe(true);
        } else {
          expect(present.length, `${mode}: an entry of two seats nobody`).toBe(7);
          for (const p of now) expect(await seatedAnywhere(r, p), mode).toBe(false);
          expect(await snapshotHolds(r, entrantId), `${mode}: the stored table was refolded without them`).toBe(false);
        }
        await startDivision(r.auth, r.divisionId);
        checked++;
      }
      expect(checked).toBe(MODES.length);
    }, 120_000);

    it.skipIf(!HAS_DB)(`RB7-O8 ${door.name} after Start is refused by name, nothing written`, async () => {
      // differential: today it is written: the player who played is in the session under no entry, and the stored table drops them.
      let checked = 0;
      for (const mode of MODES) {
        const { r, entrantId, edit, old } = await session(mode, door);
        await startDivision(r.auth, r.divisionId);
        expect(await playOn(r, door), `${mode}: premise - round 1 is under way`).toBe(2);
        const before = await fixturesOf(r.stageId);
        await expect(edit(), mode).rejects.toMatchObject({ status: 422, code: LOCKED });
        expect(await membersOf(entrantId), `${mode}: the entry keeps its player`).toEqual([old]);
        expect(await fixturesOf(r.stageId), `${mode}: the rounds stand`).toEqual(before);
        expect((await presenceOf(r, old))?.left_after_round ?? null, `${mode}: no leave`).toBeNull();
        checked++;
      }
      expect(checked).toBe(MODES.length);
    }, 120_000);
  }

  it.skipIf(!HAS_DB)("a withdrawn entry's roster edited before Start brings nobody into the session", async () => {
    const { r, entrantId, edit, old } = await session("americano", DOORS[0]!);
    await patchEntrant(r.auth, entrantId, { status: "withdrawn" } as never);
    const before = await fixturesOf(r.stageId);
    await edit();
    const [next] = await membersOf(entrantId);
    expect(next, "premise: the roster was written").not.toBe(old);
    expect([await presenceOf(r, next!), await fixturesOf(r.stageId)]).toEqual([undefined, before]);
  });

  it.skipIf(!HAS_DB)("RB7-O5 a name with no person, given one after Start, joins as a late arrival; the same roster sent again changes nothing", async () => {
    const r = await truthRig({ players: 8, rounds: 4, start: false });
    const [walkIn] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Walk-in Wes", members: [] }] as never);
    await startDivision(r.auth, r.divisionId);
    await playRoundGeneric(r, 1);
    const wes = await newPerson(r, "Wes");
    const body = { members: [{ person_id: wes, is_captain: false, roles: [] }] } as never;
    const out = await patchEntrant(r.auth, walkIn!.id, body);
    expect((out as { late_entry?: unknown }).late_entry, "answered as every late arrival is").toMatchObject({ format: "americano", joined_before_round: 2 });
    expect((await presentAt(r, 2)).includes(wes)).toBe(true);
    const before = await fixturesOf(r.stageId);
    await patchEntrant(r.auth, walkIn!.id, body);
    expect(await fixturesOf(r.stageId), "the same person: nothing is drawn again").toEqual(before);
  });

  /** A seated team entry of one, and its slot's claim by the club's own record of the same human (same email, as #22 resolves it). */
  async function claimRig(mode: (typeof MODES)[number]) {
    const r = await truthRig({ mode, players: 7, rounds: 2, kind: "team", generate: false, start: false });
    const { registrationId, entrantId } = await soloTeam(r, "Ann Old");
    const code = `J${randomUUID().slice(0, 7).toUpperCase()}`;
    await sql`update registrations set join_code = ${code} where id = ${registrationId}`;
    const email = `ann-${randomUUID().slice(0, 6)}@test.local`;
    const [known] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, email) values (${r.auth.orgId}, 'Ann Old', ${email}) returning id`;
    const [old] = await membersOf(entrantId);
    expect(old, "premise: two records").not.toBe(known!.id);
    await generateStageFixtures(r.auth, r.stageId);
    const [slot] = await sql<{ id: string }[]>`select id from registration_players where registration_id = ${registrationId}`;
    const claim = () => joinTeamEntry({}, { join_code: code, player_id: slot!.id, player: { full_name: "Ann Old", dob: "1990-01-01", email }, privacy_consent: true, media_consent: false } as never);
    const slotPerson = async () => (await sql<{ person_id: string }[]>`select person_id from registration_players where id = ${slot!.id}`)[0]!.person_id;
    return { r, entrantId, old: old!, known: known!.id, claim, slotPerson };
  }
  const redraws = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;
  const tableOf = (r: TruthRig) => withTenant(r.auth.orgId, (tx) => americanoStoredTable(tx, r.stageId));

  it.skipIf(!HAS_DB)("a claim is the same human under the club's record: the seats, the field and the points follow, before Start, after it and once the session is complete; nothing is drawn again", async () => {
    // differential: today only the entry's member is repointed; the session still seats the old record, and their points have no entry to be named by.
    let checked = 0;
    for (const mode of MODES) {
      for (const when of ["before Start", "after round 1", "complete"] as const) {
        if (mode === "mexicano" && when === "complete") continue;
        const at = `${mode} ${when}`;
        const { r, entrantId, old, known, claim, slotPerson } = await claimRig(mode);
        if (when !== "before Start") {
          await startDivision(r.auth, r.divisionId);
          await playRoundGeneric(r, 1);
        }
        if (when === "complete") {
          await playRoundGeneric(r, 2);
          await completeStage(r.auth, r.stageId);
        }
        const before = await fixturesOf(r.stageId);
        const table = await tableOf(r);
        const presence = await presenceOf(r, old);
        await claim();
        expect([await membersOf(entrantId), await slotPerson()], `${at}: the entry is the club's record`).toEqual([[known], known]);
        const swap = (p: string) => (p === old ? known : p);
        const people = (fs: typeof before) => fs.map((f) => [f.id, f.home, f.away, f.status, [...f.people].sort()]);
        expect(people(await fixturesOf(r.stageId)), `${at}: the same courts, the seats moved`).toEqual(people(before.map((f) => ({ ...f, people: f.people.map(swap) }))));
        expect([await presenceOf(r, old), await presenceOf(r, known)], `${at}: their place in the field moved`).toEqual([undefined, presence]);
        expect((await presentAt(r, 1)).sort(), `${at}: the field is the same eight`).toEqual([...r.persons, known].sort());
        expect(await tableOf(r), `${at}: the table stands, under the same entry`).toEqual(table);
        if (when !== "before Start") expect(JSON.stringify(table), `${at}: premise - they are in the table`).toContain(entrantId);
        expect(await redraws(r), `${at}: nothing was drawn again`).toBe(0);
        checked++;
      }
    }
    expect(checked).toBe(5);
  }, 180_000);

  it.skipIf(!HAS_DB)("a claim takes the player's recorded no-show with them: the walkover still credits the other three, not the absentee", async () => {
    const { r, old, known, claim } = await claimRig("americano");
    await startDivision(r.auth, r.divisionId);
    const court = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.people.includes(old))!;
    await recordAmericanoNoShow(r.auth, court.id, [old]);
    const absent = async () => (await sql<{ person_id: string }[]>`select person_id from fixture_absences where fixture_id = ${court.id}`).map((a) => a.person_id);
    expect(await absent(), "premise: recorded").toEqual([old]);
    const table = await tableOf(r);
    await claim();
    expect(await absent()).toEqual([known]);
    expect(await tableOf(r), "nobody's points moved").toEqual(table);
  });

  it.skipIf(!HAS_DB)("a claim by a record that already plays in this session moves nothing: the slot keeps its own record, for the organiser's merge to judge", async () => {
    const { r, entrantId, old, claim, known, slotPerson } = await claimRig("americano");
    await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Ann twice", members: [{ person_id: known, is_captain: false, roles: [] }] }] as never);
    const before = await fixturesOf(r.stageId);
    expect(before.some((f) => f.people.includes(known)), "premise: both records are seated").toBe(true);
    await claim();
    expect([await membersOf(entrantId), await slotPerson()]).toEqual([[old], old]);
    expect(await fixturesOf(r.stageId)).toEqual(before);

    // On an entry the session does not seat (two people, added before Start): no row of the session holds them, and it is still two records in one field.
    const two = await claimRig("americano");
    await createEntrants(two.r.auth, two.r.divisionId, [{ kind: "team", display_name: "Duo", members: [two.known, await newPerson(two.r, "Dee")].map((person_id) => ({ person_id, is_captain: false, roles: [] })) }] as never);
    expect(await presenceOf(two.r, two.known), "premise: not in the session").toBeUndefined();
    await two.claim();
    expect([await membersOf(two.entrantId), await two.slotPerson()]).toEqual([[two.old], two.old]);
  });

  it.skipIf(!HAS_DB)("RB7-O8 a complete session's entry keeps its player too: the swap is refused by name", async () => {
    // differential: today it is written, and the next read of the table has no entry to name the player who played by.
    const { r, entrantId, edit, old } = await session("americano", DOORS[0]!, 2);
    await startDivision(r.auth, r.divisionId);
    for (const n of [1, 2]) await playRoundGeneric(r, n);
    await completeStage(r.auth, r.stageId);
    await expect(edit()).rejects.toMatchObject({ status: 422, code: LOCKED });
    expect(await membersOf(entrantId)).toEqual([old]);
  });

  it.skipIf(!HAS_DB)("the join page stops offering a new player once the session has started, so nobody fills in a form the entry refuses", async () => {
    const { r, entrantId } = await session("americano", DOORS.find((d) => d.name === "the join link")!);
    const [{ join_code }] = await sql<{ join_code: string }[]>`select join_code from registrations where entrant_id = ${entrantId}`;
    const offers = async () => (await previewJoinEntry(join_code)).allow_new_player;
    expect(await offers(), "before Start: the roster takes a second player").toBe(true);
    await startDivision(r.auth, r.divisionId);
    expect(await offers(), "after Start: it keeps its one").toBe(false);
  });

  it.skipIf(!HAS_DB)("RB7-R4 the import's preview names the row onto a running session's entry, before its commit refuses it", async () => {
    const door = DOORS.find((d) => d.name === "an import onto the entry")!;
    const { r } = await session("americano", door);
    await startDivision(r.auth, r.divisionId);
    const { preview, commit } = await commitFile(r, "Bea New");
    expect(preview.plan.issues.map((i) => [i.rowNo, i.code, i.severity])).toEqual([[2, LOCKED, "error"]]);
    await expect(commit()).rejects.toMatchObject({ status: 422, code: LOCKED, extra: { rows: [2] } });
  });
});

/** T15 fix round 2: the way back. A solo sign-up placed on Ann's entry takes her out of the draw (above); when the solo goes, the entry is Ann
 *  again. Each trigger is its own door; the release is theirs to make, so a seat that cannot be had never refuses it. */
describe("T15 fix round 2: a placed solo sign-up released from a drawn session's entry", () => {
  const redrawRows = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;

  /** Seven players and Ann, drawn; Bea is placed on Ann's entry before Start, so Ann has left the draw. */
  async function placed(mode: (typeof MODES)[number], players = 7, courts = 2) {
    const r = await truthRig({ mode, players, rounds: 4, kind: "team", generate: false, start: false, stageConfig: { courtCount: courts }, ...BADMINTON });
    const { registrationId, entrantId } = await soloTeam(r, "Ann Old");
    const [ann] = await membersOf(entrantId);
    const bea = await freeAgent(r, "Bea New");
    await generateStageFixtures(r.auth, r.stageId);
    await assignSoloSignUp(r.auth, { registration_id: bea.id, target_registration_id: registrationId });
    expect([(await presentAt(r, 1)).length, await seatedAnywhere(r, ann!)], `${mode}: premise - the entry of two seats nobody`).toEqual([players, false]);
    return { r, registrationId, entrantId, ann: ann!, bea };
  }
  const TRIGGERS = {
    "the solo withdraws": async (_r: TruthRig, bea: { id: string; token: string }) => void (await withdrawRegistrationPublic(bea.id, bea.token)),
    "the organiser rejects them": async (r: TruthRig, bea: { id: string }) => {
      // A paid entry awaiting approval may be placed (SOLO_ASSIGNABLE_STATUSES); Reject takes it on a manual-approval division.
      await sql`update registration_settings set approval = 'manual' where division_id = ${r.divisionId}`;
      await sql`update registrations set status = 'paid' where id = ${bea.id}`;
      await rejectRegistration(r.auth, bea.id);
    },
    "the expiry sweep": async (_r: TruthRig, bea: { id: string }) => {
      // Written by SQL: Assign refuses an unpaid entry, so no door builds a placed one whose pay window can run out. The sweep releases it all the same.
      await sql`update registrations set status = 'pending', amount_cents = 500 where id = ${bea.id}`;
      await sql`update registration_groups set payment_method = 'stripe', expires_at = now() - interval '1 hour' where id = (select group_id from registrations where id = ${bea.id})`;
      await sweepRegistrations("http://localhost");
    },
  } as const;
  const ENDS = { "the solo withdraws": "withdrawn", "the organiser rejects them": "rejected", "the expiry sweep": "expired" } as const;

  for (const name of Object.keys(TRIGGERS) as (keyof typeof TRIGGERS)[]) {
    it.skipIf(!HAS_DB)(`RB7-O5 ${name} before Start: the entry's own player is back in the field and the open rounds are drawn again with them`, async () => {
      // differential: without the arrival she is on the list, in no round, and nothing says so.
      let checked = 0;
      for (const mode of MODES) {
        const { r, entrantId, ann, bea } = await placed(mode);
        await TRIGGERS[name](r, bea);
        expect((await sql<{ status: string }[]>`select status from registrations where id = ${bea.id}`)[0]!.status, `${mode}: the release went through`).toBe(ENDS[name]);
        expect(await membersOf(entrantId), `${mode}: premise - released`).toEqual([ann]);
        expect([(await presentAt(r, 1)).length, (await presentAt(r, 1)).includes(ann)], `${mode}: eight again, Ann one of them`).toEqual([8, true]);
        expect((await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled" && f.round_no === 1).flatMap((f) => f.people), `${mode}: seated in round 1 (eight on two courts)`).toContain(ann);
        expect(await snapshotHolds(r, entrantId), `${mode}: the stored table was refolded with them`).toBe(true);
        await startDivision(r.auth, r.divisionId);
        checked++;
      }
      expect(checked).toBe(2);
    }, 120_000);
  }

  it.skipIf(!HAS_DB)("RB7-O5 O7 the solo withdraws after Start: the entry's own player joins from the next round, as a late joiner does", async () => {
    let checked = 0;
    for (const mode of MODES) {
      const { r, entrantId, ann, bea } = await placed(mode);
      await startDivision(r.auth, r.divisionId);
      for (const f of (await fixturesOf(r.stageId)).filter((x) => x.round_no === 1 && x.status !== "cancelled")) await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
      const round1 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 1);
      await withdrawRegistrationPublic(bea.id, bea.token);
      expect(await membersOf(entrantId), `${mode}: premise - released`).toEqual([ann]);
      expect([(await presentAt(r, 1)).includes(ann), (await presentAt(r, 2)).includes(ann)], `${mode}: not round 1, from round 2`).toEqual([false, true]);
      expect((await fixturesOf(r.stageId)).filter((f) => f.round_no === 1), `${mode}: the started round stands`).toEqual(round1);
      // A mexicano draws round 2 itself, with them in the field (O7); an americano's unstarted rounds are drawn again at once (O6).
      expect(await seatedAnywhere(r, ann), mode).toBe(mode === "americano");
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("the TEAM's own withdrawal releases its borrowed player too, and never seats the one who is leaving", async () => {
    let checked = 0;
    for (const started of [false, true]) {
      const { r, registrationId, entrantId, ann } = await placed("americano");
      if (started) await startDivision(r.auth, r.divisionId);
      const before = await redrawRows(r);
      await withdrawRegistrationOrganiser(r.auth, registrationId);
      expect(await membersOf(entrantId), "premise: the borrowed player was released").toEqual([ann]);
      expect([(await sql<{ status: string }[]>`select status from entrants where id = ${entrantId}`)[0]!.status, await seatedAnywhere(r, ann), (await presentAt(r, 1)).includes(ann)], `started ${started}`).toEqual(["withdrawn", false, false]);
      // The leaver was in no round: no arrival, so nothing to draw again.
      expect(await redrawRows(r), `started ${started}: nothing was drawn again`).toBe(before);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("an entry the organiser already put right is not admitted twice; a withdrawn entry is not admitted at all", async () => {
    // A mexicano: an americano drawn again over the same field is the same draw, which writes nothing and would hide a second arrival.
    const a = await placed("mexicano");
    await patchEntrant(a.r.auth, a.entrantId, { members: [{ person_id: a.ann, is_captain: false, roles: [] }] } as never);
    expect(await seatedAnywhere(a.r, a.ann), "premise: the organiser's own edit seated them").toBe(true);
    const rows = await redrawRows(a.r);
    await withdrawRegistrationPublic(a.bea.id, a.bea.token);
    expect(await redrawRows(a.r), "nothing left to release from the entry: no second redraw").toBe(rows);

    const b = await placed("americano");
    await patchEntrant(b.r.auth, b.entrantId, { status: "withdrawn" } as never);
    await withdrawRegistrationPublic(b.bea.id, b.bea.token);
    expect([await membersOf(b.entrantId), await seatedAnywhere(b.r, b.ann)]).toEqual([[b.ann], false]);
    expect(await presenceOf(b.r, b.ann), "still recorded as left").toMatchObject({ left_after_round: 0 });
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-E14 past 32 the release still goes through, and the organiser is told by what already counts the field", async () => {
    let checked = 0;
    for (const started of [false, true]) {
      const { r, entrantId, ann, bea } = await placed("mexicano", 31, 8);
      const p = await newPerson(r, "Cal Last");
      await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Cal", members: [{ person_id: p, is_captain: false, roles: [] }] }] as never);
      expect((await presentAt(r, 1)).length, "premise: 32 without Ann").toBe(32);
      if (started) await startDivision(r.auth, r.divisionId);
      await withdrawRegistrationPublic(bea.id, bea.token);
      expect([(await sql<{ status: string }[]>`select status from registrations where id = ${bea.id}`)[0]!.status, await membersOf(entrantId)], "the release went through").toEqual(["withdrawn", [ann]]);
      expect(await seatedAnywhere(r, ann), "not seated").toBe(false);
      expect(await readAmericanoFieldSize(r.auth, r.divisionId), "the field reads 33, one past the cap").toBe(33);
      if (!started) await expect(startDivision(r.auth, r.divisionId)).rejects.toMatchObject({ status: 422, code: "FORMAT_TOO_MANY_ENTRANTS" });
      else {
        const rows = await withTenant(r.auth.orgId, (tx) => loadAmericanoStandings(tx, r.stageId));
        expect(rows.find((x) => x.person_id === ann), "on the session's table, with no match and no bye").toMatchObject({ games: 0, byes: 0, total: 0 });
      }
      checked++;
    }
    expect(checked).toBe(2);
  }, 180_000);
});

/** The doors out that no americano test drove: each records the leave by round and draws the unplayed rounds again without the player (RB7-O8). The
 *  others are in americano-redraw-db.test.ts (Withdraw, Disqualify and the registrant's own withdrawal after Start, Delete) and withdrawal-americano. */
describe("T15 fix round 2: every other door out of a drawn session records the leave", () => {
  /** Seven players and one by registration, so the registration's own doors reach a seated player. */
  async function registered(mode: (typeof MODES)[number]) {
    const r = await truthRig({ mode, players: 7, rounds: 4, kind: "team", generate: false, start: false });
    const entry = await soloTeam(r, "Ann Old");
    const [ann] = await membersOf(entry.entrantId);
    await generateStageFixtures(r.auth, r.stageId);
    expect(await seatedAnywhere(r, ann!), "premise: seated").toBe(true);
    return { r, ...entry, ann: ann! };
  }
  type Reg = Awaited<ReturnType<typeof registered>>;
  const OUT: readonly { name: string; when: readonly ("before Start" | "after round 1")[]; status: string; go: (g: Reg) => Promise<unknown> }[] = [
    { name: "PATCH withdrawn", when: ["before Start"], status: "withdrawn", go: (g) => patchEntrant(g.r.auth, g.entrantId, { status: "withdrawn" } as never) },
    { name: "PATCH disqualified", when: ["before Start"], status: "disqualified", go: (g) => patchEntrant(g.r.auth, g.entrantId, { status: "disqualified" } as never) },
    { name: "the organiser's withdrawal of the registration", when: ["before Start", "after round 1"], status: "withdrawn", go: (g) => withdrawRegistrationOrganiser(g.r.auth, g.registrationId) },
    {
      // The registration is withdrawn and the table withdrawal after it never finished: the same request again runs it.
      name: "the owed table withdrawal, asked again",
      when: ["after round 1"],
      status: "withdrawn",
      go: async (g) => {
        await sql`update registrations set status = 'withdrawn', withdrawn_at = now() where id = ${g.registrationId}`;
        await withdrawRegistrationOrganiser(g.r.auth, g.registrationId);
      },
    },
  ];
  for (const door of OUT) {
    it.skipIf(!HAS_DB)(`RB7-O8 ${door.name}: ${door.when.join(" and ")}, in both modes`, async () => {
      let checked = 0;
      for (const mode of MODES) {
        for (const when of door.when) {
          const at = `${mode} ${when}`;
          const g = await registered(mode);
          const started = when === "after round 1";
          if (started) {
            await startDivision(g.r.auth, g.r.divisionId);
            await playRoundGeneric(g.r, 1);
          }
          await door.go(g);
          const [e] = await sql<{ status: string }[]>`select status from entrants where id = ${g.entrantId}`;
          expect(e!.status, at).toBe(door.status);
          expect(await presenceOf(g.r, g.ann), `${at}: the leave, by round`).toMatchObject({ left_after_round: started ? 1 : 0 });
          const open = (await fixturesOf(g.r.stageId)).filter((f) => f.status !== "cancelled" && f.round_no > (started ? 1 : 0));
          // A mexicano after round 1 has no open round: its next draw reads the leave.
          expect(open.length > 0, `${at}: premise - open rounds to read`).toBe(!(started && mode === "mexicano"));
          expect(open.some((f) => f.people.includes(g.ann)), `${at}: in no unplayed round`).toBe(false);
          checked++;
        }
      }
      expect(checked).toBe(door.when.length * MODES.length);
    }, 120_000);
  }
});
