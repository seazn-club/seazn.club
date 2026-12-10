// Event Pass programme, Task C4b (owner ruling, 2026-12-10): a division that ALREADY USES suspensions keeps them working after the
// plan that allowed them has ended, until the event is over. Turning suspensions on in a division that does not use them, and changing
// a division's discipline rules, still need a pass or Pro.
//
// "Already uses" is the owner's: the division holds a `discipline_rules` row with `enabled = true`, OR holds at least one row in
// `suspensions` (any status). This suite is the SEQUENCE through the real use cases, both ways of losing the plan (the pass ends; the club
// leaves Pro). The predicate's own table, the tenancy and the staff-refusal cases are in discipline-gate.test.ts.
//
// Where the expected values come from, never from the code under test:
//   - the plan is read through the resolver (`hasFeature`) as a PREMISE before and after: a "still works" assertion beside a plan that never
//     ended would be the whole test passing for nothing;
//   - the rules and the ban lengths are the test's INPUT (red = 2 matches), and every count below is the number of rows this test wrote;
//   - the ten doors are the ones the task brief lists (the list is spelled here and the suite reports how many it drove).
// One sport (football) on purpose: the gates read the org, the competition and the division, never the sport; the registry sweep over the
// sports that do / do not have a Discipline tab is in discipline-gate.test.ts.
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const transport = vi.hoisted(() => ({ deliver: vi.fn() }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: transport.deliver }));

import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { stubOutboxEnv } from "./_invite-mail";
import {
  createManualSuspension,
  decideSuspension,
  disciplineEnforcedForFixture,
  getDisciplineRules,
  listSuspensions,
  publicSuspensions,
  putDisciplineRules,
  suspensionsForFixture,
} from "../discipline";
import { getCompetitionDesk } from "../competition-desk";
import { putMyReport, submitMyReport } from "../match-reports";
import { scoreEvent } from "../scoring";
import { putLineup } from "../fixtures";
import { makeAssignment, makeClaimedOfficial, makeFixture, seedFootballDivision, type FootballCtx as Ctx } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const RULES = { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 2 }] };

/** The doors the brief lists under "what changes, in such a division" (1 to 6), one name per door. */
const DOORS = ["lineup", "banner", "list", "confirm", "waive", "adjust", "manual", "report", "desk", "rules-read"] as const;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

beforeEach(() => {
  stubOutboxEnv();
  transport.deliver.mockReset();
  transport.deliver.mockImplementation(async () => ({ ok: true, providerId: `re_test_${randomUUID()}` }));
});

const compOf = async (divisionId: string) =>
  (await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${divisionId}`)[0]!.competition_id;
const seqOf = async (fx: string) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fx}`)[0]!.s;
const write = async (ctx: Ctx, fx: string, type: string, payload: object) =>
  scoreEvent(ctx.auth, fx, { expected_seq: await seqOf(fx), type, payload } as never);
const slot = (person: string) => ({ person_id: person, slot: "starting", position_key: null, order_no: 1, roles: [] });

/** What a call came back with: nothing thrown, or the refusal's status / code / feature key. */
const outcome = async (f: () => Promise<unknown>): Promise<{ ok: true } | { status?: number; code?: string; featureKey?: string }> =>
  f().then(
    () => ({ ok: true as const }),
    (e: { status?: number; code?: string; featureKey?: string }) => ({ status: e.status, code: e.code, featureKey: e.featureKey }),
  );
const PAYWALL = { status: 402, featureKey: "discipline.enforced" };

const passSet = async (orgId: string, competitionId: string, boughtHoursAgo: number, firstMatchHoursAgo: number) => {
  await sql`
    insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
    values (${competitionId}, ${orgId}, now() - make_interval(hours => ${boughtHoursAgo}), now() - make_interval(hours => ${firstMatchHoursAgo}),
            now() - make_interval(hours => ${boughtHoursAgo}) + make_interval(hours => 2160))
    on conflict (competition_id) do update set purchased_at = excluded.purchased_at, clock_started_at = excluded.clock_started_at,
                                              safety_stop_at = excluded.safety_stop_at`;
  await invalidateOrgEntitlements(orgId);
};

interface Arm {
  label: string;
  plan: "community" | "pro";
  /** The plan is live now (a pass bought 10 days ago, first match 9 days ago) once the division exists. */
  start: (ctx: Ctx) => Promise<void>;
  /** ... and gone: the pass's 30 days run out / the club drops to Community. */
  end: (ctx: Ctx) => Promise<void>;
}
const ARMS: Arm[] = [
  {
    label: "the pass ends",
    plan: "community",
    start: async (ctx) => passSet(ctx.orgId, await compOf(ctx.divisionId), 240, 216),
    end: async (ctx) => passSet(ctx.orgId, await compOf(ctx.divisionId), 1000, 744),
  },
  {
    label: "the club leaves Pro",
    plan: "pro",
    start: async () => {},
    end: async (ctx) => {
      await setOrgPlan(ctx.orgId, "community");
      await invalidateOrgEntitlements(ctx.orgId);
    },
  },
];

/** A second division in the same competition: its own stage, two teams, X and Y on the same two sides. */
async function secondDivision(ctx: Ctx): Promise<Ctx> {
  const [{ id: divisionId }] = await sql<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
    select competition_id, org_id, 'Reserves', ${"reserves-" + randomUUID().slice(0, 6)}, sport_key, variant_key, config, module_version
    from divisions where id = ${ctx.divisionId}
    returning id`;
  const [{ id: stageId }] = await sql<{ id: string }[]>`
    insert into stages (division_id, org_id, seq, kind, name) values (${divisionId}, ${ctx.orgId}, 1, 'league', 'League') returning id`;
  const team = async (name: string, seed: number, person: string) => {
    const [{ id }] = await sql<{ id: string }[]>`
      insert into entrants (division_id, org_id, kind, display_name, seed) values (${divisionId}, ${ctx.orgId}, 'team', ${name}, ${seed}) returning id`;
    await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${id}, ${person}, ${ctx.orgId})`;
    return id;
  };
  return { ...ctx, divisionId, stageId, entrantA: await team("A2", 1, ctx.personX), entrantB: await team("B2", 2, ctx.personY) };
}

const pendingCount = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from suspensions where division_id = ${divisionId} and status = 'pending'`)[0]!.n;
const deskBans = async (ctx: Ctx, divisionId: string): Promise<number | null> => {
  const d = (await getCompetitionDesk(ctx.auth, await compOf(ctx.divisionId))).divisions.get(divisionId);
  expect(d, "rig: the division is on the desk").toBeDefined();
  const a = d!.attention.find((x) => x.kind === "bans_waiting");
  return a && a.kind === "bans_waiting" ? a.count : null;
};
/** A report filed by a claimed referee, naming `person` on a red card, through the real producer. */
async function fileRedCardReport(ctx: Ctx, person: string): Promise<void> {
  const ref = await makeClaimedOfficial(ctx);
  const { fixtureOfficialId } = await makeAssignment(ctx, ref.officialId);
  await putMyReport(ref.userId, fixtureOfficialId, { body: "eventful", incidents: [{ kind: "red_card", person_id: person, note: "violent conduct" }] });
  expect((await submitMyReport(ref.userId, fixtureOfficialId)).status, "rig: the report is filed").toBe("submitted");
}
const reportRows = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from suspensions where division_id = ${divisionId} and source = 'report'`)[0]!.n;

/** The division, the plan holding, rules ON, X ACTIVE (sent off in F1 through `scoreEvent`, folded, confirmed: 0 of 2) and three PENDING manual
 *  bans on Y (to confirm, to waive, to adjust). F1..F3 are the fixtures the sequence uses (seq_in_round 11..13: `makeAssignment` owns 1). */
async function rig(arm: Arm) {
  const ctx = await seedFootballDivision(arm.plan);
  await arm.start(ctx);
  await sql`update divisions set status = 'active' where id = ${ctx.divisionId}`;
  const competitionId = await compOf(ctx.divisionId);
  expect(await hasFeature(ctx.orgId, "discipline.enforced", competitionId), "premise: the plan allows discipline now").toBe(true);
  await putDisciplineRules(ctx.auth, ctx.divisionId, { enabled: true, rules: RULES } as never);
  const f1 = await makeFixture(ctx, 11, ctx.entrantA, ctx.entrantB);
  for (const [e, p] of [[ctx.entrantA, ctx.personX], [ctx.entrantB, ctx.personY]] as const)
    await putLineup(ctx.auth, f1, e, { slots: [slot(p)] } as never);
  await write(ctx, f1, "core.start", {});
  await write(ctx, f1, "football.card", { by: ctx.entrantA, person: ctx.personX, color: "red" });
  const pendingX = (await listSuspensions(ctx.auth, ctx.divisionId)).filter((s) => s.personId === ctx.personX);
  expect(pendingX.map((s) => [s.status, s.matchesTotal]), "rig: one pending ban for X, as long as the rule says").toEqual([["pending", 2]]);
  const x = await decideSuspension(ctx.auth, pendingX[0]!.id, { kind: "confirm" });
  expect([x.status, x.matchesServed, x.matchesTotal], "rig: X is banned, 0 of 2 served").toEqual(["active", 0, 2]);
  const y = [] as string[];
  for (const n of [1, 2, 3])
    y.push((await createManualSuspension(ctx.auth, ctx.divisionId, { personId: ctx.personY, matchesTotal: 1, reason: `manual ${n}` })).id);
  const f2 = await makeFixture(ctx, 12, ctx.entrantA, ctx.entrantB);
  return { ctx, competitionId, x: x.id, y, f2 };
}

describe.skipIf(!HAS_DB)("a division that already uses suspensions keeps them working after the plan ends (C4b)", () => {
  it.each(ARMS)("$label: every door works again, and changing the rules is still refused", async (arm) => {
    const { ctx, competitionId, x, y, f2 } = await rig(arm);
    const driven: string[] = [];
    const door = (name: (typeof DOORS)[number]) => driven.push(name);

    // The same doors while the plan holds: the positive pair of everything below, and the rules read says nothing is locked.
    const before = await getDisciplineRules(ctx.auth, ctx.divisionId);
    expect(before, "plan holds: the rules answer").not.toBeNull();
    expect((before as { locked?: boolean }).locked, "plan holds: nothing is locked").toBe(false);
    await expect(putLineup(ctx.auth, f2, ctx.entrantA, { slots: [slot(ctx.personX)] } as never)).rejects.toMatchObject({ status: 422, code: "SUSPENDED_PLAYER" });
    expect((await suspensionsForFixture(ctx.auth, ctx.divisionId, [ctx.entrantA, ctx.entrantB])).map((b) => [b.personName, b.served, b.total])).toEqual([["Xavier Smith", 0, 2]]);
    expect(await deskBans(ctx, ctx.divisionId), "plan holds: the desk counts the three pending bans").toBe(3);

    await arm.end(ctx);
    expect(await hasFeature(ctx.orgId, "discipline.enforced", competitionId), "premise: the plan has ended").toBe(false);

    // 1. The team-sheet check: an actively banned player is refused again, and the override still lets the organiser through, once, on the ledger.
    expect(await disciplineEnforcedForFixture(ctx.orgId, f2), "the gate the line-up reads").toBe(true);
    await expect(putLineup(ctx.auth, f2, ctx.entrantA, { slots: [slot(ctx.personX)] } as never)).rejects.toMatchObject({ status: 422, code: "SUSPENDED_PLAYER" });
    await putLineup(ctx.auth, f2, ctx.entrantA, { slots: [slot(ctx.personX)], eligibility_override: { reason: "appeal upheld" } } as never);
    const overridden = await sql<{ n: number }[]>`select count(*)::int as n from competition_events where competition_id = ${competitionId} and type = 'suspension.overridden'`;
    expect(overridden[0]!.n, "the override is one ledger row").toBe(1);
    door("lineup");

    // 2. The pad's banner lists the active ban again.
    expect((await suspensionsForFixture(ctx.auth, ctx.divisionId, [ctx.entrantA, ctx.entrantB])).map((b) => [b.personName, b.served, b.total])).toEqual([["Xavier Smith", 0, 2]]);
    door("banner");

    // 3. The list, and confirm, waive and adjust.
    const listed = await listSuspensions(ctx.auth, ctx.divisionId);
    expect(listed.map((s) => [s.status, s.personId]).sort()).toEqual([["active", ctx.personX], ["pending", ctx.personY], ["pending", ctx.personY], ["pending", ctx.personY]].sort());
    expect(listed.length, "X's ban and the three on Y").toBe(1 + y.length);
    door("list");
    expect((await decideSuspension(ctx.auth, y[0]!, { kind: "confirm" })).status).toBe("active");
    door("confirm");
    expect((await decideSuspension(ctx.auth, y[1]!, { kind: "waive" })).status).toBe("waived");
    door("waive");
    const adjusted = await decideSuspension(ctx.auth, y[2]!, { kind: "adjust", matchesTotal: 3 });
    expect([adjusted.status, adjusted.matchesTotal], "adjusted, still pending").toEqual(["pending", 3]);
    door("adjust");

    // 4. A manual suspension, and the referee's report: both are part of running the event.
    const manual = await createManualSuspension(ctx.auth, ctx.divisionId, { personId: ctx.personY, matchesTotal: 1, reason: "manual after the end" });
    expect([manual.status, manual.source]).toEqual(["pending", "manual"]);
    door("manual");
    expect(await reportRows(ctx.divisionId), "empty case: no report ban yet").toBe(0);
    await fileRedCardReport(ctx, ctx.personY);
    expect(await reportRows(ctx.divisionId), "the report raised its pending ban").toBe(1);
    door("report");

    // 5. The desk's count: pending now are the adjusted one, the manual one and the report's (confirmed and waived left the queue).
    expect(await pendingCount(ctx.divisionId), "rig: three rows are pending").toBe(3);
    expect(await deskBans(ctx, ctx.divisionId)).toBe(3);
    door("desk");

    // 6. The Discipline tab's data: the rules read, read-only (`locked`); changing them is still refused and writes nothing.
    const rules = (await getDisciplineRules(ctx.auth, ctx.divisionId)) as { enabled: boolean; rules: unknown; locked?: boolean };
    expect([rules.enabled, rules.rules, rules.locked], "the stored rules, read-only").toEqual([true, RULES, true]);
    door("rules-read");
    const stored = async () => (await sql<{ enabled: boolean; rules: unknown }[]>`select enabled, rules from discipline_rules where division_id = ${ctx.divisionId}`)[0]!;
    const rulesBefore = await stored();
    expect(await outcome(() => putDisciplineRules(ctx.auth, ctx.divisionId, { enabled: false, rules: { accumulation: [], dismissal: [] } } as never)), "turning rules off / changing them").toMatchObject(PAYWALL);
    expect(await stored(), "nothing was written").toEqual(rulesBefore);

    // The ungated reads are not changed by any of this.
    expect((await publicSuspensions(...(await slugs(ctx)))).map((s) => s.name)).toContain("X.S.");
    // X's own ban was not touched by any of it: still active, nothing served, two matches (a door that wrote to the wrong row would move it).
    const xRow = await sql<{ status: string; matches_served: number; matches_total: number }[]>`select status, matches_served, matches_total from suspensions where id = ${x}`;
    expect([xRow[0]!.status, xRow[0]!.matches_served, xRow[0]!.matches_total], "X's ban, untouched").toEqual(["active", 0, 2]);
    expect(driven, `doors driven: ${driven.length} of ${DOORS.length}`).toEqual([...DOORS]);
  }, 120_000);

  it.each(ARMS)("$label: a second division that never used suspensions stays gated while the first keeps working", async (arm) => {
    const { ctx, competitionId, y } = await rig(arm);
    const d2 = await secondDivision(ctx);
    await arm.end(ctx);
    expect(await hasFeature(ctx.orgId, "discipline.enforced", competitionId), "premise: the plan has ended").toBe(false);
    const gated: string[] = [];

    // The first division: a door that works, to show the second one is held back by its own history and not by a general opening.
    expect((await decideSuspension(ctx.auth, y[0]!, { kind: "confirm" })).status).toBe("active");

    // The second: no rules row, no suspension. Every door the first one has open answers as it did before the change.
    expect(await outcome(() => listSuspensions(ctx.auth, d2.divisionId)), "list").toMatchObject(PAYWALL);
    gated.push("list");
    expect(await outcome(() => getDisciplineRules(ctx.auth, d2.divisionId)), "rules read").toMatchObject(PAYWALL);
    gated.push("rules-read");
    expect(await outcome(() => createManualSuspension(ctx.auth, d2.divisionId, { personId: ctx.personY, matchesTotal: 1, reason: "no" })), "manual").toMatchObject(PAYWALL);
    gated.push("manual");
    expect(await outcome(() => putDisciplineRules(ctx.auth, d2.divisionId, { enabled: true, rules: RULES } as never)), "turning rules on").toMatchObject(PAYWALL);
    gated.push("rules-write");
    // Not listed here: the team-sheet check, the banner and the desk. A division that holds nothing has no ban for any of them to refuse, so
    // they answer "nothing" whether the gate is shut or open and could not fail. Each is witnessed against a REAL ban, shut by a staff deny
    // and opened again, in the test below.
    // The report bridge writes nothing here, and does in the first division: the observable pair.
    await fileRedCardReport(d2, ctx.personY);
    expect(await reportRows(d2.divisionId), "report: nothing raised in the division that never used suspensions").toBe(0);
    await fileRedCardReport(ctx, ctx.personY);
    expect(await reportRows(ctx.divisionId), "positive pair: the first division's report raised its ban").toBe(1);
    gated.push("report");
    // Nothing the second division was asked to do wrote a row or a rules row.
    const footprint = await sql<{ n: number }[]>`
      select (select count(*) from suspensions where division_id = ${d2.divisionId})::int
           + (select count(*) from discipline_rules where division_id = ${d2.divisionId})::int as n`;
    expect(footprint[0]!.n, "the second division holds no row of its own").toBe(0);
    expect(gated, `gated doors checked: ${gated.join(", ")}`).toEqual(["list", "rules-read", "manual", "rules-write", "report"]);
  }, 120_000);

  // A staff DENY on this very feature (an `org_entitlement_overrides` row with `bool_value = false`) keeps the gate shut in a division that uses
  // suspensions, and an expired or removed one gives the division its doors back. Every door is asked with REAL rows in the division (the
  // active ban on X, three pending on Y), so each refusal is one the open gate would not have made: the negative pair has a positive beside it.
  it.each(ARMS)("$label: a live staff deny shuts every door in a division that uses suspensions, and lifting it opens them again", async (arm) => {
    const { ctx, competitionId, y, f2 } = await rig(arm);
    await arm.end(ctx);
    expect(await hasFeature(ctx.orgId, "discipline.enforced", competitionId), "premise: the plan has ended").toBe(false);
    const asked = async () => ({
      lineup: await outcome(() => putLineup(ctx.auth, f2, ctx.entrantA, { slots: [slot(ctx.personX)] } as never)),
      enforced: await disciplineEnforcedForFixture(ctx.orgId, f2),
      banner: (await suspensionsForFixture(ctx.auth, ctx.divisionId, [ctx.entrantA, ctx.entrantB])).map((b) => b.personName),
      list: await outcome(() => listSuspensions(ctx.auth, ctx.divisionId)),
      decide: await outcome(() => decideSuspension(ctx.auth, y[0]!, { kind: "waive" })),
      manual: await outcome(() => createManualSuspension(ctx.auth, ctx.divisionId, { personId: ctx.personY, matchesTotal: 1, reason: "staff deny" })),
      rules: await outcome(() => getDisciplineRules(ctx.auth, ctx.divisionId)),
      desk: await deskBans(ctx, ctx.divisionId),
    });
    const open = await asked();
    expect(open.lineup, "open: the active ban is refused on the sheet").toMatchObject({ status: 422, code: "SUSPENDED_PLAYER" });
    expect([open.enforced, open.banner, open.list, open.decide, open.manual, open.rules], "open: kept").toEqual([true, ["Xavier Smith"], { ok: true }, { ok: true }, { ok: true }, { ok: true }]);
    // The desk is read last in the round, so it counts what the round left pending (Y's two untouched bans and the manual one): the rows, not a typed number.
    expect(open.desk, "open: the desk counts every pending ban").toBe(await pendingCount(ctx.divisionId));
    expect(open.desk, "rig: there are pending bans to count").toBeGreaterThan(0);

    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason) values (${ctx.orgId}, 'discipline.enforced', false, 'test: staff deny')`;
    await invalidateOrgEntitlements(ctx.orgId);
    const denied = await asked();
    expect(denied.lineup, "denied: the banned player is accepted on the sheet again (the check is off)").toEqual({ ok: true });
    expect(denied.enforced).toBe(false);
    expect(denied.banner, "denied: the banner is empty though an active ban exists").toEqual([]);
    expect(denied.list).toMatchObject(PAYWALL);
    expect(denied.decide).toMatchObject(PAYWALL);
    expect(denied.manual).toMatchObject(PAYWALL);
    expect(denied.rules).toMatchObject(PAYWALL);
    expect(denied.desk, "denied: no bans to review on the desk though pending bans exist").toBeNull();
    expect(await pendingCount(ctx.divisionId), "rig: pending bans exist while the desk shows none").toBeGreaterThan(0);

    await sql`delete from org_entitlement_overrides where org_id = ${ctx.orgId} and feature_key = 'discipline.enforced'`;
    await invalidateOrgEntitlements(ctx.orgId);
    const lifted = await asked();
    expect(lifted.banner, "lifted: the banner lists the ban again").toEqual(["Xavier Smith"]);
    expect(lifted.list, "lifted: the list answers").toEqual({ ok: true });
    expect(lifted.desk, "lifted: the desk counts the pending bans again").toBe(await pendingCount(ctx.divisionId));
  }, 120_000);

  it.each(ARMS)("$label: the rules are still saved and changed while a plan covers the division (the gate is not opened for good)", async (arm) => {
    const { ctx, competitionId } = await rig(arm);
    await putDisciplineRules(ctx.auth, ctx.divisionId, { enabled: true, rules: { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 3 }] } } as never);
    const [row] = await sql<{ rules: { dismissal: { ban_matches: number }[] } }[]>`select rules from discipline_rules where division_id = ${ctx.divisionId}`;
    expect(row!.rules.dismissal[0]!.ban_matches, "positive pair: with the plan the rules change").toBe(3);
    await arm.end(ctx);
    expect(await hasFeature(ctx.orgId, "discipline.enforced", competitionId)).toBe(false);
    expect(await outcome(() => putDisciplineRules(ctx.auth, ctx.divisionId, { enabled: true, rules: RULES } as never))).toMatchObject(PAYWALL);
  }, 120_000);
});

async function slugs(ctx: Ctx): Promise<[string, string, string]> {
  const [r] = await sql<{ o: string; c: string; d: string }[]>`
    select o.slug as o, c.slug as c, d.slug as d from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id where d.id = ${ctx.divisionId}`;
  return [r!.o, r!.c, r!.d];
}
