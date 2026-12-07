// W7a app PR B, T15 fix round 3 (re-review 2, E-1 and D-3): a registration that leaves a drawn americano or mexicano, and who takes its place.
// E-1: a solo sign-up placed on an entry with no player of its own IS that entry's player, so releasing the placement is a player leaving. D-3: the
// player promoted into a place freed at exactly 32 is seated once the leaver has gone. Driven through the registration doors; rows read back from the database.
// Expected values: the rulebook (RB7-O5, O7, O8, E14) and the rulings of 2026-12-07, never the code under test.
import { afterAll, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { americanoFieldAt, americanoStoredTable } from "../americano";
import { admitPromotedAfterLeave } from "../americano-roster";
import { assignSoloSignUp } from "../registration-assign";
import { confirmRegistration, putRegistrationSettings, withdrawRegistrationOrganiser, withdrawRegistrationPublic } from "../registrations";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { drawNextMexicanoRound, generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { seedRegistration } from "./_registration-fixtures";
import { fixturesOf, playRoundGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));
/** The next withdrawal cascade throws once (a process cut off part-way), then runs as it is. */
const cascade = vi.hoisted(() => ({ fail: false, failed: 0 }));
vi.mock("../withdrawal", async (io) => {
  const real = await io<typeof import("../withdrawal")>();
  return {
    ...real,
    withdrawEntrantCascade: (...args: Parameters<typeof real.withdrawEntrantCascade>) => {
      if (!cascade.fail) return real.withdrawEntrantCascade(...args);
      cascade.fail = false;
      cascade.failed++;
      return Promise.reject(new Error("cut off"));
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

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const open = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled");
const presentAt = (r: TruthRig, round: number) => withTenant(r.auth.orgId, async (tx) => (await americanoFieldAt(tx, r.stageId, round)).present);
const presenceOf = async (r: TruthRig, person: string) =>
  (await sql<{ joined_before_round: number; left_after_round: number | null; returned_before_round: number | null }[]>`
    select joined_before_round, left_after_round, returned_before_round from americano_presence where stage_id = ${r.stageId} and person_id = ${person}`)[0];
const redraws = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;
const statusOf = async (entrantId: string) => (await sql<{ status: string }[]>`select status from entrants where id = ${entrantId}`)[0]?.status;
const membersOf = async (entrantId: string) => (await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${entrantId}`).map((m) => m.person_id);

const settings = (r: TruthRig, over: Record<string, unknown> = {}) =>
  putRegistrationSettings(r.auth, r.divisionId, {
    enabled: true, entrant_kind: "team", payment_method: "offline", fee_cents: 0, form_fields: [], opens_at: null, closes_at: null, capacity: null, refund_lock_at: null, approval: "auto", ...over,
  } as never);
const signUp = (r: TruthRig, name: string, over: Record<string, unknown> = {}) =>
  seedRegistration(r.competitionId, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: name, players: [{ name }], ...over } as never);

describe("E-1 a solo sign-up who was the entry's only player", () => {
  async function onlyPlayer(mode: Mode) {
    const r = await truthRig({ mode, players: 7, rounds: 4, kind: "team", generate: false, start: false, ...BADMINTON });
    await settings(r);
    const team = await signUp(r, "Empty Team", { players: [] });
    const entrantId = (await confirmRegistration(r.auth, team.registration.id)).entrant_id!;
    expect(await membersOf(entrantId), "premise: an entry with no player").toEqual([]);
    await generateStageFixtures(r.auth, r.stageId);
    const bea = await signUp(r, "Bea New");
    await sql`update registrations set free_agent = true, status = 'confirmed' where id = ${bea.registration.id}`;
    await assignSoloSignUp(r.auth, { registration_id: bea.registration.id, target_registration_id: team.registration.id });
    const [person] = await membersOf(entrantId);
    expect((await open(r)).some((f) => f.people.includes(person!)), `${mode}: premise - she is seated`).toBe(true);
    return { r, entrantId, person: person!, bea, team };
  }
  const owed = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'pair_dissolve_owed'`)[0]!.n;
  const GO = {
    "the solo withdraws": (g: Awaited<ReturnType<typeof onlyPlayer>>) => withdrawRegistrationPublic(g.bea.registration.id, g.bea.access_token),
    "the team withdraws": (g: Awaited<ReturnType<typeof onlyPlayer>>) => withdrawRegistrationOrganiser(g.r.auth, g.team.registration.id),
  } as const;
  for (const name of Object.keys(GO) as (keyof typeof GO)[]) {
    it.skipIf(!HAS_DB)(`RB7-O8 ${name}: the leave is recorded and no unplayed round holds them, before and after Start, in both modes`, async () => {
      // differential: the release deletes the member first, so nothing finds the person who is leaving: they stay seated all night.
      let checked = 0;
      for (const mode of MODES) {
        for (const started of [false, true]) {
          const at = `${mode} ${started ? "after" : "before"} Start`;
          const g = await onlyPlayer(mode);
          const { r, person } = g;
          if (started) {
            await startDivision(r.auth, r.divisionId);
            for (const f of (await open(r)).filter((x) => x.round_no === 1)) await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
          }
          const was = await redraws(r);
          await GO[name](g);
          expect((await sql<{ status: string }[]>`select status from registrations where id = ${(name === "the solo withdraws" ? g.bea : g.team).registration.id}`)[0]!.status, at).toBe("withdrawn");
          // Settled once: the release and the entry's own withdrawal never both redraw (a mexicano's started round 1 is not drawn again at all).
          expect((await redraws(r)) - was, `${at}: redraws`).toBe(mode === "mexicano" && started ? 0 : 1);
          expect(await presenceOf(r, person), `${at}: the leave, by round`).toMatchObject({ left_after_round: started ? 1 : 0 });
          const unplayed = (await open(r)).filter((f) => f.round_no > (started ? 1 : 0) || f.status === "scheduled");
          expect(unplayed.some((f) => f.people.includes(person)), `${at}: in no unplayed round`).toBe(false);
          expect((await presentAt(r, started ? 2 : 1)).length, at).toBe(7);
          // Owed only where nothing else finds the entry again: the team's own withdrawal is retried through its registration.
          expect(await owed(r), `${at}: owed rows`).toBe(started && name === "the solo withdraws" ? 1 : 0);
          if (started) {
            // RB7-O8: points played stay named. The stored table names a player through their entry.
            const table = await withTenant(r.auth.orgId, (tx) => americanoStoredTable(tx, r.stageId));
            expect(table.map((x) => x.entrantId), `${at}: still on the stored table`).toContain(g.entrantId);
            expect(await statusOf(g.entrantId), at).toBe("withdrawn");
          }
          checked++;
        }
      }
      expect(checked).toBe(4);
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("RB7-O8 after Start a cascade that fails never blocks the solo's withdrawal: it stays owed and the second try finishes it", async () => {
    // differential: without the owed row the entry would stay in the field with nothing left that names it.
    const g = await onlyPlayer("americano");
    const { r, person } = g;
    await startDivision(r.auth, r.divisionId);
    for (const f of (await open(r)).filter((x) => x.round_no === 1)) await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
    cascade.fail = true;
    await GO["the solo withdraws"](g);
    expect(cascade.failed, "premise: the cascade was cut off once").toBe(1);
    expect(await statusOf(g.entrantId), "still in the field").not.toBe("withdrawn");
    expect(await membersOf(g.entrantId), "and still names the player").toEqual([person]);
    await GO["the solo withdraws"](g);
    expect(await statusOf(g.entrantId)).toBe("withdrawn");
    expect(await presenceOf(r, person)).toMatchObject({ left_after_round: 1 });
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-O8 the solo of an entry already withdrawn changes no round, and after Start the table still names them", async () => {
    // differential: the release after Start deletes the player row, so the stored table loses the points they played.
    let checked = 0;
    for (const started of [false, true]) {
      const at = `${started ? "after" : "before"} Start`;
      const g = await onlyPlayer("americano");
      const { r } = g;
      if (started) {
        await startDivision(r.auth, r.divisionId);
        for (const f of (await open(r)).filter((x) => x.round_no === 1)) await scoreEvent(r.auth, f.id, { expected_seq: 0, type: "core.start", payload: {} });
      }
      await withdrawEntrantCascade(r.auth, g.entrantId);
      expect(await statusOf(g.entrantId), `${at}: premise`).toBe("withdrawn");
      const [rounds, was] = [await fixturesOf(r.stageId), await redraws(r)];
      await GO["the solo withdraws"](g);
      expect([await redraws(r), await owed(r)], `${at}: no redraw, nothing owed`).toEqual([was, 0]);
      expect(await fixturesOf(r.stageId), at).toEqual(rounds);
      if (started) {
        const table = await withTenant(r.auth.orgId, (tx) => americanoStoredTable(tx, r.stageId));
        expect(table.map((x) => x.entrantId), `${at}: still named`).toContain(g.entrantId);
      }
      checked++;
    }
    expect(checked).toBe(2);
  }, 180_000);
});

describe("D-3 a place freed at exactly 32 after Start", () => {
  it.skipIf(!HAS_DB)("RB7-O5 O7 E14 the player promoted from the waiting list is in the field from the next round", async () => {
    // differential: the promotion is seated while the leaver still counts, so the arrival is past 32 and skipped; nothing asks again.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 31, rounds: 3, kind: "team", generate: false, start: false, stageConfig: { courtCount: 8 } });
      await settings(r, { capacity: 1 });
      const seated = await signUp(r, "Ann");
      await confirmRegistration(r.auth, seated.registration.id);
      await generateStageFixtures(r.auth, r.stageId);
      await startDivision(r.auth, r.divisionId);
      await playRoundGeneric(r, 1);
      const waiting = await signUp(r, "Wes", { status: "waitlisted" });
      expect((await presentAt(r, 2)).length, `${mode}: premise - 32`).toBe(32);
      await withdrawRegistrationOrganiser(r.auth, seated.registration.id);
      const [reg] = await sql<{ status: string; entrant_id: string | null }[]>`select status, entrant_id from registrations where id = ${waiting.registration.id}`;
      expect(reg!.status, `${mode}: premise - promoted`).toBe("confirmed");
      const [wes] = await membersOf(reg!.entrant_id!);
      const present = await presentAt(r, 2);
      expect([present.length, present.includes(wes!)], mode).toEqual([32, true]);
      expect(await presenceOf(r, wes!), mode).toMatchObject({ joined_before_round: 2, left_after_round: null });
      if (mode === "mexicano") await drawNextMexicanoRound(r.auth, r.stageId);
      expect((await open(r)).filter((f) => f.round_no === 2).flatMap((f) => f.people), `${mode}: 32 on eight courts`).toContain(wes);
      checked++;
    }
    expect(checked).toBe(2);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-O7 B9 a promoted player the session already took in is left as they are", async () => {
    // Back from round 3 after leaving in round 1: the two sit-outs the return raised are kept apart, so leaving again before round 3 takes them back.
    // differential of the guard: the return recorded a second time keeps the raised number as the one to go back to.
    const r = await truthRig({ mode: "mexicano", players: 9, rounds: 9 });
    await playRoundGeneric(r, 1);
    await drawNextMexicanoRound(r.auth, r.stageId);
    await playRoundGeneric(r, 2);
    await sql`update americano_presence set left_after_round = 1, returned_before_round = 3, sit_out_baseline = 2, baseline_before_return = 0
               where stage_id = ${r.stageId} and person_id = ${r.persons[0]!}`;
    const row = () => sql`select joined_before_round, sit_out_baseline, left_after_round, returned_before_round, baseline_before_return
                            from americano_presence where stage_id = ${r.stageId} and person_id = ${r.persons[0]!}`;
    const [before] = await row();
    await admitPromotedAfterLeave(r.auth.orgId, r.divisionId, r.ids[0]!);
    expect((await row())[0]).toEqual(before);
  }, 60_000);
});
