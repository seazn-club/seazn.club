// W7a app PR B, fix round 4 (re-review 3, row 2 and M-2; a 33rd player confirmed before Start): a place that frees in a drawn americano or mexicano goes to
// the player who has waited longest, in the leaver's own redraw, so every court keeps its time, its place, its official and its scoring link.
// Driven through the real doors; the rows are read back from the database.
// Expected values: the rulebook (RB7-O5, O7, O8, E14) and the rulings of 2026-12-07, never the code under test.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { americanoFieldAt } from "../americano";
import { markAmericanoLeave } from "../americano-roster";
import { ensureDeviceLink, resolveDeviceLinkToken } from "../device-links";
import { createEntrants, deleteEntrant, patchEntrant } from "../entrants";
import { createOfficial, patchFixtureOfficials } from "../officials";
import { assignSoloSignUp } from "../registration-assign";
import { confirmRegistration, materialise, putRegistrationSettings, withdrawRegistrationOrganiser, withdrawRegistrationPublic } from "../registrations";
import { startDivision } from "../schedule";
import { drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { withCascadeLock, withdrawEntrantCascade } from "../withdrawal";
import { loadWithGroup, seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));
/** The next withdrawal cascade throws once, before it does anything; the next arrival written faults once. */
const fault = vi.hoisted(() => ({ cascade: false, join: false, hits: 0 }));
vi.mock("../withdrawal", async (io) => {
  const real = await io<typeof import("../withdrawal")>();
  return {
    ...real,
    withdrawEntrantCascade: (...args: Parameters<typeof real.withdrawEntrantCascade>) => {
      if (!fault.cascade) return real.withdrawEntrantCascade(...args);
      fault.cascade = false;
      fault.hits++;
      return Promise.reject(new Error("cut off"));
    },
  };
});
vi.mock("../americano-presence", async (io) => {
  const real = await io<typeof import("../americano-presence")>();
  return {
    ...real,
    writeJoin: async (...args: Parameters<typeof real.writeJoin>) => {
      if (!fault.join) return real.writeJoin(...args);
      fault.join = false;
      fault.hits++;
      await real.writeJoin(...args);
      throw new Error("the arrival faulted after its row was written");
    },
  };
});

const HAS_DB = !!process.env.DATABASE_URL;
const MODES = ["americano", "mexicano"] as const;
type Mode = (typeof MODES)[number];
const BADMINTON = {
  sport: "badminton",
  variant: Object.keys(builtinModules.find((m) => m.key === "badminton")!.variants)[0]!,
  config: { entrants: { kinds: ["individual", "team"], defaultKind: "team" } },
};

beforeEach(() => Object.assign(fault, { cascade: false, join: false, hits: 0 }));
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const open = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled");
const seatedIn = async (r: TruthRig, round: number) => (await open(r)).filter((f) => f.round_no === round).flatMap((f) => f.people);
const presentAt = (r: TruthRig, round: number) => withTenant(r.auth.orgId, async (tx) => (await americanoFieldAt(tx, r.stageId, round)).present);
const redraws = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;
const statusOf = async (entrantId: string) => (await sql<{ status: string }[]>`select status from entrants where id = ${entrantId}`)[0]?.status;
const personOf = async (entrantId: string) => (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`)[0]!.person_id;
const newPerson = async (r: TruthRig, name: string) => (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, ${name}) returning id`)[0]!.id;

const settings = (r: TruthRig, over: Record<string, unknown> = {}) =>
  putRegistrationSettings(r.auth, r.divisionId, {
    enabled: true, entrant_kind: "team", payment_method: "offline", fee_cents: 0, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null, approval: "auto", ...over,
  } as never);
const signUp = (r: TruthRig, name: string, over: Record<string, unknown> = {}) =>
  seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, players: [{ name }], ...over } as never);
/** Confirmed with no organiser at the screen (a card payment): never refused, so past 32 they are on the list and in no round. */
async function paidSignUp(r: TruthRig, name: string) {
  const reg = await signUp(r, name);
  const entrantId = (await sql.begin(async (tx) => materialise(tx as never, await loadWithGroup(reg.registration.id), "team")))!;
  return { name, reg, entrantId, person: await personOf(entrantId) };
}

/** Every unstarted court's slot and official, as the schedule shows them. */
const slots = async (r: TruthRig, from: number) => [...(await sql`
  select f.round_no, f.seq_in_round, to_json(f.scheduled_at) #>> '{}' as at, f.venue, f.court_label, f.schedule_locked,
         (select json_agg(json_build_object('o', fo.official_id, 'role', fo.role_key, 'locked', fo.locked)) from fixture_officials fo where fo.fixture_id = f.id) as officials
    from fixtures f where f.stage_id = ${r.stageId} and f.round_no >= ${from} and f.status <> 'cancelled' order by f.round_no, f.seq_in_round`)];
/** Times and places on every court from round `from`, and on its LAST court (the one a smaller field loses) an official and a printed scoring link. */
async function scheduled(r: TruthRig, from: number, courts: number) {
  await sql`update fixtures set scheduled_at = timestamptz '2030-06-01 10:00+00' + (round_no * 60 + seq_in_round) * interval '1 minute', venue = 'Hall',
                                court_label = 'Court ' || seq_in_round, schedule_source = 'auto', schedule_locked = (seq_in_round = ${courts})
             where stage_id = ${r.stageId} and round_no >= ${from}`;
  const ref = await createOfficial(r.auth, { display_name: "Ref", role_keys: ["referee"] });
  const last = (await open(r)).find((f) => f.round_no === from && f.seq_in_round === courts);
  expect(last, `premise: round ${from} fills ${courts} courts`).toBeDefined();
  await patchFixtureOfficials(r.auth, last!.id, { set: [{ official_id: ref.id, role_key: "referee", locked: true }] });
  const { secret } = await ensureDeviceLink(r.auth, last!.id, null);
  const [before, drawn] = [await slots(r, from), await redraws(r)];
  return async (at: string) => {
    expect(await slots(r, from), `${at}: every court as it was`).toEqual(before);
    expect((await redraws(r)) - drawn, `${at}: one redraw`).toBe(1);
    const now = (await open(r)).find((f) => f.round_no === from && f.seq_in_round === courts);
    expect((await resolveDeviceLinkToken(secret)).fixture_id, `${at}: the printed link opens the last court`).toBe(now!.id);
  };
}

/** 31 players and Ann, drawn on eight courts: full. Ann's place is the registration's one. */
async function full(mode: Mode, over: Record<string, unknown> = {}) {
  const r = await truthRig({ mode, players: 31, rounds: 3, kind: "team", generate: false, start: false, stageConfig: { courtCount: 8 } });
  await settings(r, over);
  const ann = await signUp(r, "Ann");
  const annEntrant = (await confirmRegistration(r.auth, ann.registration.id)).entrant_id!;
  await generateStageFixtures(r.auth, r.stageId);
  expect((await presentAt(r, 1)).length, `${mode}: premise - 32`).toBe(32);
  return { r, ann, annEntrant };
}
/** The same, started, round 1 played, round 2 drawn and not begun, and Wes on the waiting list. */
async function fullStarted(mode: Mode) {
  const g = await full(mode, { capacity: 1 });
  await startDivision(g.r.auth, g.r.divisionId);
  await playRoundGeneric(g.r, 1);
  if (mode === "mexicano") await drawNextMexicanoRound(g.r.auth, g.r.stageId);
  const wes = await signUp(g.r, "Wes", { status: "waitlisted" });
  const promoted = async () => {
    const [reg] = await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${wes.registration.id}`;
    expect(reg!.status, `${mode}: premise - promoted`).toBe("confirmed");
    return personOf(reg!.entrant_id!);
  };
  return { ...g, promoted };
}

describe("a place freed at exactly 32 after Start", () => {
  it.skipIf(!HAS_DB)("RB7-O5 O7 O8 the promoted player takes it in the leaver's one redraw, and court 8 keeps its time, its place, its official and its link", async () => {
    // differential: the leave is drawn first, for 31 on seven courts, so court 8 goes; an americano's comes back bare, a mexicano's open round's never does.
    let checked = 0;
    for (const mode of MODES) {
      const { r, ann, promoted } = await fullStarted(mode);
      const kept = await scheduled(r, 2, 8);
      await withdrawRegistrationOrganiser(r.auth, ann.registration.id);
      const wes = await promoted();
      await kept(mode);
      expect([await seatedIn(r, 2), (await presentAt(r, 2)).length], `${mode}: 32 on eight courts, Wes among them`).toEqual([expect.arrayContaining([wes]), 32]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 240_000);

  for (const [finish, again] of [
    ["the registrant asks again", (r: TruthRig, ann: Awaited<ReturnType<typeof signUp>>) => withdrawRegistrationPublic(ann.registration.id, ann.access_token)],
    ["the organiser withdraws the entry", (r: TruthRig, _a: unknown, entrantId: string) => withdrawEntrantCascade(r.auth, entrantId)],
  ] as const) {
    it.skipIf(!HAS_DB)(`RB7-O5 O8 (M-2) the table withdrawal fails and ${finish}: the promoted player is seated then`, async () => {
      // differential: the promoted player was asked about once, while the leaver still counted, and never again.
      let checked = 0;
      for (const mode of MODES) {
        const { r, ann, annEntrant, promoted } = await fullStarted(mode);
        const kept = await scheduled(r, 2, 8);
        fault.cascade = true;
        await withdrawRegistrationOrganiser(r.auth, ann.registration.id);
        const wes = await promoted();
        expect([fault.hits, await statusOf(annEntrant), (await seatedIn(r, 2)).includes(wes)], `${mode}: premise - cut off, still in the field, Wes waiting`).toEqual([checked + 1, "confirmed", false]);
        await again(r, ann as never, annEntrant);
        expect(await statusOf(annEntrant), mode).toBe("withdrawn");
        await kept(mode);
        expect(await seatedIn(r, 2), mode).toContain(wes);
        checked++;
      }
      expect(checked).toBe(2);
    }, 240_000);
  }
});

describe("who is not given a place after Start", () => {
  /** The organiser's own add. */
  const entry = async (r: TruthRig, name: string) => {
    const person = await newPerson(r, name);
    const [made] = await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: name, members: [{ person_id: person, is_captain: false, roles: [] }] }] as never);
    return { entrantId: made!.id, person };
  };

  it.skipIf(!HAS_DB)("RB7-E14 a waiting player who leaves frees no place, so nobody else is taken in", async () => {
    // A mexicano between rounds: nothing is drawn again, so only the count keeps a 33rd out.
    const { r } = await full("mexicano");
    await startDivision(r.auth, r.divisionId);
    await playRoundGeneric(r, 1);
    const [wyn, xia] = [await paidSignUp(r, "Wyn"), await paidSignUp(r, "Xia")];
    await withdrawEntrantCascade(r.auth, wyn.entrantId);
    const present = await presentAt(r, 2);
    expect([present.length, present.includes(xia.person)]).toEqual([32, false]);
    await withdrawEntrantCascade(r.auth, r.ids[0]!);
    expect([(await presentAt(r, 2)).length, (await presentAt(r, 2)).includes(xia.person)], "a real place").toEqual([32, true]);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O7 B7 the place of a late joiner who never played is taken from the round they were to join, not the open one nobody redraws", async () => {
    // Round 2 is drawn for 31. Lou joins for round 3, so the session is full from there, and Wyn waits. Lou goes before round 2 is played.
    const r = await truthRig({ mode: "mexicano", players: 31, rounds: 4, kind: "team", stageConfig: { courtCount: 8 } });
    await settings(r);
    await playRoundGeneric(r, 1);
    await drawNextMexicanoRound(r.auth, r.stageId);
    const lou = await entry(r, "Lou");
    const wyn = await paidSignUp(r, "Wyn");
    const [drawn, courts] = [await redraws(r), await fixturesOf(r.stageId)];
    await withdrawEntrantCascade(r.auth, lou.entrantId);
    expect([await redraws(r), await fixturesOf(r.stageId)], "round 2 stands").toEqual([drawn, courts]);
    expect([(await presentAt(r, 2)).includes(wyn.person), (await presentAt(r, 3)).includes(wyn.person)], "in from round 3, with no bye in round 2").toEqual([false, true]);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O8 a player whose own withdrawal was cut off after their leave is not taken back in", async () => {
    // Their entry is still active, as the failed run left it, and their row says they left after round 1.
    const { r } = await full("americano");
    await startDivision(r.auth, r.divisionId);
    await playRoundGeneric(r, 1);
    await withTenant(r.auth.orgId, (tx) => markAmericanoLeave(tx, null, r.divisionId, r.ids[0]!));
    await withdrawEntrantCascade(r.auth, r.ids[1]!);
    const present = await presentAt(r, 2);
    expect([present.length, present.includes(r.persons[0]!)]).toEqual([30, false]);
  }, 120_000);
});

describe("players past 32 before Start", () => {
  const LEAVE = {
    "Withdraw": (r: TruthRig, i: number) => withdrawEntrantCascade(r.auth, r.ids[i]!),
    "PATCH withdrawn": (r: TruthRig, i: number) => patchEntrant(r.auth, r.ids[i]!, { status: "withdrawn" } as never),
    "Delete": (r: TruthRig, i: number) => deleteEntrant(r.auth, r.ids[i]!),
    "an entry emptied": (r: TruthRig, i: number) => patchEntrant(r.auth, r.ids[i]!, { members: [] } as never),
  } as const;
  it.skipIf(!HAS_DB)("RB7-O5 E14 each freed place takes exactly one, the one who has waited longest, in the leaver's one redraw, at every leaving door and in both modes", async () => {
    // differential: nobody asks again when a place frees, so an americano's 33rd plays no round all night and a mexicano's misses round 1.
    let checked = 0;
    for (const mode of MODES) {
      for (const door of Object.keys(LEAVE) as (keyof typeof LEAVE)[]) {
        const at = `${mode}, ${door}`;
        const { r } = await full(mode);
        const waiting = [await paidSignUp(r, "Wyn"), await paidSignUp(r, "Xia"), await paidSignUp(r, "Yan")];
        expect((await presentAt(r, 1)).length, `${at}: premise - still 32`).toBe(32);
        const kept = await scheduled(r, 1, 8);
        await LEAVE[door](r, 0);
        await kept(at);
        const inField = async () => {
          const [seated, present] = [await seatedIn(r, 1), await presentAt(r, 1)];
          expect(new Set(seated), `${at}: round 1 seats the field`).toEqual(new Set(present));
          return [present.length, ...waiting.map((w) => present.includes(w.person))];
        };
        expect(await inField(), `${at}: the first`).toEqual([32, true, false, false]);
        await LEAVE[door](r, 1);
        expect(await inField(), `${at}: then the second`).toEqual([32, true, true, false]);
        checked++;
      }
    }
    expect(checked).toBe(8);
  }, 600_000);

  it.skipIf(!HAS_DB)("RB7-O5 a player released past 32 waits from the release, behind one who signed up before it", async () => {
    // Ann left the draw when Bea was placed on her entry; Cal took the 32nd place and Wyn signed up past it. Then Bea goes, and Ann is past 32 as well.
    // differential: ordered by when the entry was made, or by when Ann left, she would pass Wyn.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 31, rounds: 3, kind: "team", generate: false, start: false, stageConfig: { courtCount: 8 }, ...BADMINTON });
      await settings(r);
      const ann = await signUp(r, "Ann");
      const annPerson = await personOf((await confirmRegistration(r.auth, ann.registration.id)).entrant_id!);
      await generateStageFixtures(r.auth, r.stageId);
      const bea = await signUp(r, "Bea");
      await sql`update registrations set free_agent = true, status = 'confirmed' where id = ${bea.registration.id}`;
      await assignSoloSignUp(r.auth, { registration_id: bea.registration.id, target_registration_id: ann.registration.id });
      await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Cal", members: [{ person_id: await newPerson(r, "Cal"), is_captain: false, roles: [] }] }] as never);
      const wyn = await paidSignUp(r, "Wyn");
      await withdrawRegistrationPublic(bea.registration.id, bea.access_token);
      const inField = async () => {
        const present = await presentAt(r, 1);
        return [present.length, present.includes(wyn.person), present.includes(annPerson)];
      };
      expect(await inField(), `${mode}: premise - 32, and the two of them waiting`).toEqual([32, false, false]);
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect(await inField(), `${mode}: Wyn first`).toEqual([32, true, false]);
      await withdrawEntrantCascade(r.auth, r.ids[1]!);
      expect(await inField(), `${mode}: then Ann`).toEqual([32, true, true]);
      expect(await seatedIn(r, 1), mode).toEqual(expect.arrayContaining([wyn.person, annPerson]));
      checked++;
    }
    expect(checked).toBe(2);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-O8 a fault seating the waiting player never blocks the leaver: they are gone, the rounds are drawn without them, and 31 play", async () => {
    let checked = 0;
    for (const mode of MODES) {
      const { r } = await full(mode);
      const wyn = await paidSignUp(r, "Wyn");
      fault.join = true;
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect([fault.hits, await statusOf(r.ids[0]!)], mode).toEqual([checked + 1, "withdrawn"]);
      const [present, seated] = [await presentAt(r, 1), await seatedIn(r, 1)];
      expect([present.length, present.includes(wyn.person), present.includes(r.persons[0]!)], `${mode}: the leave stands, the arrival does not`).toEqual([31, false, false]);
      expect([seated.length, seated.includes(wyn.person), seated.includes(r.persons[0]!)], `${mode}: seven courts`).toEqual([28, false, false]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-O8 a waiting player who is leaving themself is passed over", async () => {
    // Their own withdrawal is running, or their registration is withdrawn and the table withdrawal still owed: their entry is active until it ends.
    const { r } = await full("americano");
    const [wyn, xia, yan] = [await paidSignUp(r, "Wyn"), await paidSignUp(r, "Xia"), await paidSignUp(r, "Yan")];
    await sql`update registrations set status = 'withdrawn', withdrawn_at = now() where id = ${wyn.reg.registration.id}`;
    await withCascadeLock(r.auth.orgId, r.divisionId, xia.entrantId, () => withdrawEntrantCascade(r.auth, r.ids[0]!));
    const present = await presentAt(r, 1);
    expect([wyn, xia, yan].map((w) => present.includes(w.person))).toEqual([false, false, true]);
  }, 120_000);
});

describe("a withdrawal before Start that promotes from the waiting list", () => {
  it.skipIf(!HAS_DB)("RB7-O5 O8 eight on two courts are drawn again once: court 2 keeps its time, its place, its official and its link, in both modes", async () => {
    // differential: the leave is drawn for seven on one court, so court 2 is deleted and the promoted player's own redraw brings it back bare.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 7, rounds: 3, kind: "team", generate: false, start: false });
      await settings(r, { capacity: 1 });
      const ann = await signUp(r, "Ann");
      const annPerson = await personOf((await confirmRegistration(r.auth, ann.registration.id)).entrant_id!);
      await generateStageFixtures(r.auth, r.stageId);
      const wes = await signUp(r, "Wes", { status: "waitlisted" });
      const kept = await scheduled(r, 1, 2);
      await withdrawRegistrationPublic(ann.registration.id, ann.access_token);
      await kept(mode);
      const [reg] = await sql<{ entrant_id: string | null }[]>`select entrant_id from registrations where id = ${wes.registration.id}`;
      const seated = await seatedIn(r, 1);
      expect([seated.length, seated.includes(await personOf(reg!.entrant_id!)), seated.includes(annPerson)], mode).toEqual([8, true, false]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O8 with nobody to promote, or one who must still pay, the leaver's own redraw runs", async () => {
    let checked = 0;
    for (const mode of MODES) {
      for (const pays of [false, true]) {
        const at = `${mode}, ${pays ? "a promotion that seats nobody" : "an empty list"}`;
        const r = await truthRig({ mode, players: 7, rounds: 3, kind: "team", generate: false, start: false });
        await settings(r, { capacity: 1 });
        const ann = await signUp(r, "Ann");
        const annPerson = await personOf((await confirmRegistration(r.auth, ann.registration.id)).entrant_id!);
        await generateStageFixtures(r.auth, r.stageId);
        if (pays) {
          await settings(r, { capacity: 1, approval: "manual" });
          await signUp(r, "Wes", { status: "waitlisted" });
        }
        const drawn = await redraws(r);
        await withdrawRegistrationPublic(ann.registration.id, ann.access_token);
        const seated = await seatedIn(r, 1);
        expect([seated.length, seated.includes(annPerson), (await redraws(r)) - drawn], at).toEqual([4, false, 1]);
        checked++;
      }
    }
    expect(checked).toBe(4);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O5 E14 at 32 the place goes to the player already waiting, and the one just promoted waits behind them", async () => {
    let checked = 0;
    for (const mode of MODES) {
      const { r, ann } = await full(mode, { capacity: 1 });
      const wyn = await paidSignUp(r, "Wyn");
      await sql`update registration_settings set capacity = 2 where division_id = ${r.divisionId}`;
      const wes = await signUp(r, "Wes", { status: "waitlisted" });
      const kept = await scheduled(r, 1, 8);
      await withdrawRegistrationPublic(ann.registration.id, ann.access_token);
      await kept(mode);
      const [reg] = await sql<{ entrant_id: string | null }[]>`select entrant_id from registrations where id = ${wes.registration.id}`;
      const wesPerson = await personOf(reg!.entrant_id!);
      const inField = async () => {
        const present = await presentAt(r, 1);
        return [present.length, present.includes(wyn.person), present.includes(wesPerson)];
      };
      expect(await inField(), mode).toEqual([32, true, false]);
      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      expect(await inField(), `${mode}: the next place`).toEqual([32, true, true]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 240_000);
});
