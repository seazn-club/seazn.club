// W7a app PR B, T15 fix round 3 (re-review 2: N-2, N-1, N-3): who a draw is for. A player swapped before Start is one change of the field, and the next
// mexicano draw takes players no round has recorded yet. Driven through the real doors; the rows are read back from the database.
// Expected values: the rulebook (RB7-O5, O7, O8, B7, B9, E14), never the code under test.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { americanoFieldAt, loadAmericanoStandings } from "../americano";
import { createEntrants, patchEntrant } from "../entrants";
import { createOfficial, patchFixtureOfficials } from "../officials";
import { assignSoloSignUp } from "../registration-assign";
import { confirmRegistration, materialise, putRegistrationSettings, withdrawRegistrationPublic } from "../registrations";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { loadWithGroup, seedRegistration } from "./_registration-fixtures";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;
const MODES = ["americano", "mexicano"] as const;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const newPerson = async (r: TruthRig, name: string) => (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, ${name}) returning id`)[0]!.id;
const one = (person_id: string) => [{ person_id, is_captain: false, roles: [] }];
const open = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled");
const membersOf = async (entrantId: string) => (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`).map((m) => m.person_id);
const redraws = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;

describe("N-2 a player swapped before Start is one redraw", () => {
  it.skipIf(!HAS_DB)("RB7-O5 O8 the last court keeps its time, its court and its official, in both modes, with and without a stored court count", async () => {
    // differential: the leave is drawn first, over seven (one court), so court 2 is deleted and comes back bare; with no stored count it never comes back.
    let checked = 0;
    for (const mode of MODES) {
      for (const stored of [true, false]) {
        const at = `${mode}, courtCount ${stored ? "stored" : "absent"}`;
        const r = await truthRig({ mode, players: 8, rounds: 3, start: false, generate: false });
        if (!stored) await sql`update stages set config = config - 'courtCount' where id = ${r.stageId}`;
        await generateStageFixtures(r.auth, r.stageId);
        await sql`update fixtures set scheduled_at = timestamptz '2030-06-01 10:00+00' + seq_in_round * interval '15 minutes', venue = 'Hall',
                                      court_label = 'Court ' || seq_in_round, schedule_source = 'auto', schedule_locked = (seq_in_round = 2)
                   where stage_id = ${r.stageId}`;
        const ref = await createOfficial(r.auth, { display_name: "Ref", role_keys: ["referee"] });
        const court2 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.seq_in_round === 2);
        expect(court2, `${at}: premise - eight on two courts`).toBeDefined();
        await patchFixtureOfficials(r.auth, court2!.id, { set: [{ official_id: ref.id, role_key: "referee", locked: true }] });
        const slots = async () => [...(await sql`
          select f.round_no, f.seq_in_round, f.status, to_json(f.scheduled_at) #>> '{}' as at, f.venue, f.court_label, f.schedule_source, f.schedule_locked,
                 (select json_agg(json_build_object('o', fo.official_id, 'role', fo.role_key, 'locked', fo.locked)) from fixture_officials fo where fo.fixture_id = f.id) as officials
            from fixtures f where f.stage_id = ${r.stageId} order by f.round_no, f.seq_in_round`)];
        const before = await slots();
        const next = await newPerson(r, "Bea New");
        await patchEntrant(r.auth, r.ids[7]!, { members: one(next) } as never);
        expect(await slots(), `${at}: every court as it was`).toEqual(before);
        const rows = await open(r);
        expect([rows.some((f) => f.people.includes(r.persons[7]!)), rows.filter((f) => f.round_no === 1).flatMap((f) => f.people).includes(next)], `${at}: out, in`).toEqual([false, true]);
        expect(await redraws(r), `${at}: one redraw`).toBe(1);
        checked++;
      }
    }
    expect(checked).toBe(4);
  }, 180_000);

  it.skipIf(!HAS_DB)("RB7-O8 an entry emptied before Start still owes its leave's redraw", async () => {
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 8, rounds: 3, start: false });
      await patchEntrant(r.auth, r.ids[7]!, { members: [] } as never);
      expect((await open(r)).some((f) => f.people.includes(r.persons[7]!)), mode).toBe(false);
      expect(await redraws(r), mode).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("N-1 the next mexicano draw takes a player the session's field does not hold", () => {
  const BADMINTON = {
    sport: "badminton",
    variant: Object.keys(builtinModules.find((m) => m.key === "badminton")!.variants)[0]!,
    config: { entrants: { kinds: ["individual", "team"], defaultKind: "team" } },
  };
  const signUp = (r: TruthRig, name: string) =>
    seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, players: [{ name }] });
  const personOf = async (entrantId: string) => (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`)[0]!.person_id;
  const fieldAt = (r: TruthRig, round: number) => withTenant(r.auth.orgId, (tx) => americanoFieldAt(tx, r.stageId, round));
  const rowOf = async (r: TruthRig, person: string) =>
    (await sql<{ joined_before_round: number; sit_out_baseline: number; left_after_round: number | null }[]>`
      select joined_before_round, sit_out_baseline, left_after_round from americano_presence where stage_id = ${r.stageId} and person_id = ${person}`)[0];
  /** Every court of the round abandoned in play: terminal, and each of its four credited as a sat-out round (RB7-O3). */
  async function abandonRound(r: TruthRig, n: number): Promise<number> {
    const round = (await open(r)).filter((f) => f.round_no === n);
    for (const f of round) {
      await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(r.auth, f.id, { expected_seq: 1, type: "core.abandon", payload: { reason: "rain" } });
    }
    return round.length;
  }

  /** A started mexicano of 32 on eight courts and one player too many: an active entry of one person the session could not take. */
  async function thirtyThree(how: "released" | "signed up") {
    const r = await truthRig({ mode: "mexicano", players: 31, rounds: 4, kind: "team", generate: false, start: false, stageConfig: { courtCount: 8 }, ...BADMINTON });
    await putRegistrationSettings(r.auth, r.divisionId, {
      enabled: true, entrant_kind: "team", payment_method: "offline", fee_cents: 0, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null, approval: "auto",
    } as never);
    const ann = await signUp(r, "Ann");
    let her: string;
    if (how === "released") {
      // Bea is placed on Ann's entry before Start, so Ann leaves the draw; somebody else takes the 32nd place; Bea withdraws after Start.
      her = await personOf((await confirmRegistration(r.auth, ann.registration.id)).entrant_id!);
      await generateStageFixtures(r.auth, r.stageId);
      const bea = await signUp(r, "Bea");
      await sql`update registrations set free_agent = true, status = 'confirmed' where id = ${bea.registration.id}`;
      await assignSoloSignUp(r.auth, { registration_id: bea.registration.id, target_registration_id: ann.registration.id });
      await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Cal", members: one(await newPerson(r, "Cal")) }] as never);
      await startDivision(r.auth, r.divisionId);
      await withdrawRegistrationPublic(bea.registration.id, bea.access_token);
      expect(await rowOf(r, her), "premise: recorded as gone before round 1").toMatchObject({ left_after_round: 0 });
    } else {
      // Confirmed with no organiser at the screen (a card payment): never refused, so past 32 it is on the list and in no round.
      await createEntrants(r.auth, r.divisionId, [{ kind: "team", display_name: "Cal", members: one(await newPerson(r, "Cal")) }] as never);
      await generateStageFixtures(r.auth, r.stageId);
      await startDivision(r.auth, r.divisionId);
      const reg = await loadWithGroup(ann.registration.id);
      her = await personOf((await sql.begin((tx) => materialise(tx as never, reg, "team")))!);
      // Fix round 4: she waits for a place, on a row that says she was never in the field.
      expect(await rowOf(r, her), "premise: waiting, in no round").toEqual({ joined_before_round: 2, sit_out_baseline: 0, left_after_round: 1 });
    }
    expect(await abandonRound(r, 1), "premise: 32 on eight courts").toBe(8);
    return { r, her };
  }

  for (const how of ["released", "signed up"] as const) {
    it.skipIf(!HAS_DB)(`RB7-O7 B9 E14 a player ${how} past 32 is in the field from the round that seats them, level with the fewest sit-outs`, async () => {
      // differential: today the draw seats her from the list of entries and writes nothing: a released player still reads as gone (the next redraw
      // drops her and her sit-outs are no byes), and one signed up starts a sit-out short, so she sits before players who are level with her.
      const { r, her } = await thirtyThree(how);
      const before = await rowOf(r, her);
      await expect(drawNextMexicanoRound(r.auth, r.stageId)).rejects.toMatchObject({ status: 422, code: "AMERICANO_FIELD_CAP", message: expect.stringContaining("Withdraw players until 32 are left"), extra: { players: 33, max: 32, round: 2 } });
      expect(await rowOf(r, her), "refused: nothing written").toEqual(before);

      await withdrawEntrantCascade(r.auth, r.ids[0]!);
      await drawNextMexicanoRound(r.auth, r.stageId);
      expect((await open(r)).filter((f) => f.round_no === 2).flatMap((f) => f.people), "premise: 32 on eight courts, everyone plays").toContain(her);
      // All 32 of round 1 were credited once, so the field's fewest is 1 (B9).
      expect(await rowOf(r, her)).toEqual({ joined_before_round: 2, sit_out_baseline: 1, left_after_round: null });
      const field = await fieldAt(r, 2);
      expect([field.present.length, field.present.includes(her), field.rotation.get(her)]).toEqual([32, true, 1]);

      // Round 2 is drawn again for another leaver: 31 present, seven courts. She plays it or sits it out, and a sit-out is a bye (B7).
      await withdrawEntrantCascade(r.auth, r.ids[1]!);
      expect((await fieldAt(r, 2)).present, "still in the field").toContain(her);
      const plays = (await open(r)).some((f) => f.round_no === 2 && f.people.includes(her));
      expect(await abandonRound(r, 2), "premise: seven courts").toBe(7);
      const row = (await withTenant(r.auth.orgId, (tx) => loadAmericanoStandings(tx, r.stageId))).find((x) => x.person_id === her);
      expect(row?.byes, plays ? "credited on an abandoned court" : "credited as a sit-out").toBe(plays ? 0 : 1);
      expect((await fieldAt(r, 3)).rotation.get(her), "one more, either way").toBe(2);
    }, 180_000);
  }
});

describe("N-3 one PATCH's lock order", () => {
  it.skipIf(!HAS_DB)("a rename sent with a new roster waits for the division before it holds the entry's row", async () => {
    // Every other roster writer takes `division:` and then rows. differential: the row is updated first, so a writer holding the division and
    // waiting on that row deadlocks with this PATCH.
    const r = await truthRig({ players: 8, rounds: 3, start: false });
    const next = await newPerson(r, "Bea");
    let patch: Promise<unknown> | undefined;
    await sql.begin(async (holder) => {
      await holder`select pg_advisory_xact_lock(hashtext(${"division:" + r.divisionId}))`;
      const [{ pid }] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      patch = patchEntrant(r.auth, r.ids[0]!, { display_name: "Renamed " + randomUUID().slice(0, 4), members: one(next) } as never);
      patch.catch(() => undefined);
      await vi.waitFor(async () => {
        const [w] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`;
        expect(w!.n).toBe(1);
      }, { timeout: 10_000, interval: 50 });
      const free = await holder`select id from entrants where id = ${r.ids[0]!} for update skip locked`;
      expect(free.length, "the entry's row is not held while the PATCH waits").toBe(1);
    });
    await patch;
    expect(await membersOf(r.ids[0]!)).toEqual([next]);
  });
});
