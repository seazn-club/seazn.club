// Event Pass programme, Task C4b: the ONE function that says whether discipline runs in a division (`discipline-gate.ts`), read by every
// gate of the Discipline feature. The sequences through the real doors are in discipline-after-plan-ends.test.ts; this suite holds what
// belongs to the function itself:
//   - "already uses" (the owner's words, 2026-12-10): a `discipline_rules` row with `enabled = true`, OR at least one row in `suspensions`
//     (any status). The table below is every combination of the two, each suspension status, and the plan holding / gone;
//   - the tenancy: a division of ANOTHER organisation never opens a gate for the caller, whatever it holds (the refusal is the 402 it was
//     before, not a 404 or a row);
//   - a staff deny is not a lapse: a live staff override that denies the key keeps the gate shut (a suspended organisation does not: C4's other
//     kept rules still work for it). The doors answered with real rows under a deny are in discipline-after-plan-ends.test.ts;
//   - the order of the reads: the division's own rows first, the staff override only for a division that uses discipline;
//   - the sports: the Discipline tab exists for the sports whose module declares a discipline model, swept over the registry.
// Expected values come from the owner's rule (above), never from the code under test. Every sweep reports how many it checked.
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import {
  createManualSuspension,
  decideSuspension,
  disciplineEnforcedForFixture,
  getDisciplineRules,
  listSuspensions,
  putDisciplineRules,
  suspensionsForFixture,
} from "../discipline";
import { disciplineAccessFor, disciplineAccessIn, requireDisciplineAccess } from "../discipline-gate";
import { makeAssignment, makeClaimedOfficial, seedFootballDivision, type FootballCtx as Ctx } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const RULES = { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 2 }] };
const PAYWALL = { status: 402, featureKey: "discipline.enforced" };

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const outcome = async (f: () => Promise<unknown>): Promise<{ ok: true } | { status?: number; code?: string; featureKey?: string }> =>
  f().then(
    () => ({ ok: true as const }),
    (e: { status?: number; code?: string; featureKey?: string }) => ({ status: e.status, code: e.code, featureKey: e.featureKey }),
  );
const compOf = async (divisionId: string) =>
  (await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${divisionId}`)[0]!.competition_id;
async function setRules(ctx: Ctx, divisionId: string, enabled: boolean): Promise<void> {
  await sql`
    insert into discipline_rules (org_id, division_id, enabled, rules)
    values (${ctx.orgId}, ${divisionId}, ${enabled}, ${sql.json(RULES as never)})
    on conflict (division_id) do update set enabled = excluded.enabled`;
}
/** A suspension written raw, as the detector writes one, in any status. */
async function suspension(ctx: Ctx, divisionId: string, status: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into suspensions (org_id, division_id, person_id, status, source, rule_key, bucket, reason, matches_total)
    values (${ctx.orgId}, ${divisionId}, ${ctx.personX}, ${status}, 'auto_dismissal', ${"red:" + randomUUID()}, 0, 'Red card', 1)
    returning id`;
  return id;
}
async function secondDivision(ctx: Ctx): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
    select competition_id, org_id, 'Reserves', ${"reserves-" + randomUUID().slice(0, 6)}, sport_key, variant_key, config, module_version
    from divisions where id = ${ctx.divisionId}
    returning id`;
  await sql`insert into stages (division_id, org_id, seq, kind, name) values (${id}, ${ctx.orgId}, 1, 'league', 'League')`;
  return id;
}
async function lapsed(): Promise<Ctx> {
  // Community, no pass: the plan is gone. (The plan holding is `seedFootballDivision("pro")`.)
  return seedFootballDivision("community");
}

type Access = "plan" | "kept" | "none";

describe.skipIf(!HAS_DB)("discipline access: the one predicate (C4b)", () => {
  // Each row: what the division holds, and what the owner's rule says. `rules` is the enabled flag of a rules row (null = no row);
  // `status` is the status of one suspension row (null = none).
  const TABLE: { label: string; rules: boolean | null; status: string | null; kept: boolean }[] = [
    { label: "no rules row, no suspension", rules: null, status: null, kept: false },
    { label: "a rules row, ENABLED, no suspension", rules: true, status: null, kept: true },
    { label: "a rules row, DISABLED, no suspension", rules: false, status: null, kept: false },
    ...(["pending", "active", "served", "waived"] as const).flatMap((s) => [
      { label: `no rules row, one ${s} suspension`, rules: null, status: s, kept: true },
      { label: `a rules row, DISABLED, one ${s} suspension`, rules: false, status: s, kept: true },
      { label: `a rules row, ENABLED, one ${s} suspension`, rules: true, status: s, kept: true },
    ]),
  ];

  it("the plan gone: a division is kept exactly when it holds an enabled rules row or any suspension", async () => {
    let checked = 0;
    for (const row of TABLE) {
      const ctx = await lapsed();
      if (row.rules !== null) await setRules(ctx, ctx.divisionId, row.rules);
      if (row.status !== null) await suspension(ctx, ctx.divisionId, row.status);
      expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), row.label).toBe<Access>(row.kept ? "kept" : "none");
      checked++;
    }
    expect(checked, `combinations checked: ${checked}`).toBe(TABLE.length);
    expect(TABLE.some((r) => r.kept) && TABLE.some((r) => !r.kept), "the table has both answers").toBe(true);
  }, 120_000);

  it("the plan holding: the answer is `plan` whatever the division holds, and the plan wins over `kept`", async () => {
    const empty = await seedFootballDivision("pro");
    expect(await disciplineAccessIn(empty.orgId, empty.divisionId), "nothing held").toBe<Access>("plan");
    const used = await seedFootballDivision("pro");
    await setRules(used, used.divisionId, true);
    await suspension(used, used.divisionId, "active");
    expect(await disciplineAccessIn(used.orgId, used.divisionId), "rules and a ban held").toBe<Access>("plan");
  }, 60_000);

  it("the answer is per division: one division's rows never open its sibling's gate", async () => {
    const ctx = await lapsed();
    const sibling = await secondDivision(ctx);
    await setRules(ctx, ctx.divisionId, true);
    await suspension(ctx, ctx.divisionId, "active");
    const competitionId = await compOf(ctx.divisionId);
    const answers = await disciplineAccessFor(ctx.orgId, competitionId, [ctx.divisionId, sibling]);
    expect([...answers.entries()].sort()).toEqual(
      [[ctx.divisionId, "kept"], [sibling, "none"]].sort() as [string, Access][],
    );
    expect(await disciplineAccessIn(ctx.orgId, sibling)).toBe<Access>("none");
  }, 60_000);

  it("empty case: no division asked about, none answered", async () => {
    const ctx = await lapsed();
    const answers = await disciplineAccessFor(ctx.orgId, await compOf(ctx.divisionId), []);
    expect(answers.size).toBe(0);
  }, 60_000);

  it("a missing division is `none` for a lapsed org (the 404 is the caller's, inside its own transaction)", async () => {
    const ctx = await lapsed();
    expect(await disciplineAccessIn(ctx.orgId, randomUUID())).toBe<Access>("none");
  }, 60_000);

  it("requireDisciplineAccess: `none` is the 402 on `discipline.enforced`, `kept` and `plan` answer their kind", async () => {
    const none = await lapsed();
    expect(await outcome(() => requireDisciplineAccess(none.orgId, none.divisionId))).toMatchObject(PAYWALL);
    const kept = await lapsed();
    await setRules(kept, kept.divisionId, true);
    expect(await requireDisciplineAccess(kept.orgId, kept.divisionId)).toBe<Access>("kept");
    const plan = await seedFootballDivision("pro");
    expect(await requireDisciplineAccess(plan.orgId, plan.divisionId)).toBe<Access>("plan");
  }, 60_000);
});

describe.skipIf(!HAS_DB)("discipline access: another organisation's division never opens a gate (C4b tenancy)", () => {
  it("a Community organisation asking about a division that USES suspensions in another organisation is refused at every door, as before", async () => {
    const owner = await lapsed();
    await setRules(owner, owner.divisionId, true);
    const banId = await suspension(owner, owner.divisionId, "active");
    const stranger = await lapsed();
    expect(await disciplineAccessIn(owner.orgId, owner.divisionId), "premise: the owner's division is kept").toBe<Access>("kept");
    expect(await disciplineAccessIn(stranger.orgId, owner.divisionId), "the stranger's answer").toBe<Access>("none");

    const { fixtureId } = await makeAssignment(owner, (await makeClaimedOfficial(owner)).officialId);
    const doors: Record<string, unknown> = {
      list: await outcome(() => listSuspensions(stranger.auth, owner.divisionId)),
      confirm: await outcome(() => decideSuspension(stranger.auth, banId, { kind: "confirm" })),
      waive: await outcome(() => decideSuspension(stranger.auth, banId, { kind: "waive" })),
      adjust: await outcome(() => decideSuspension(stranger.auth, banId, { kind: "adjust", matchesTotal: 5 })),
      manual: await outcome(() => createManualSuspension(stranger.auth, owner.divisionId, { personId: stranger.personX, matchesTotal: 1, reason: "no" })),
      rules_read: await outcome(() => getDisciplineRules(stranger.auth, owner.divisionId)),
      rules_write: await outcome(() => putDisciplineRules(stranger.auth, owner.divisionId, { enabled: true, rules: RULES } as never)),
    };
    // The rules read finds its division through the caller's own tenant first, so a foreign division is the 404 it always was (before any
    // plan question); every other door asks the plan first, and the answer is the 402.
    for (const [door, result] of Object.entries(doors)) expect(result, door).toMatchObject(door === "rules_read" ? { status: 404 } : PAYWALL);
    expect(Object.keys(doors).length, "doors asked").toBe(7);
    expect(await disciplineEnforcedForFixture(stranger.orgId, fixtureId), "the line-up gate").toBe(false);
    expect(await suspensionsForFixture(stranger.auth, owner.divisionId, [owner.entrantA, owner.entrantB]), "the banner").toEqual([]);
    // The owner's ban is untouched by all of it.
    const [row] = await sql<{ status: string; matches_total: number }[]>`select status, matches_total from suspensions where id = ${banId}`;
    expect([row!.status, row!.matches_total]).toEqual(["active", 1]);
  }, 120_000);
});

describe.skipIf(!HAS_DB)("discipline access: a staff deny is not a lapse (C4b)", () => {
  async function keptDivision(): Promise<Ctx> {
    const ctx = await lapsed();
    await setRules(ctx, ctx.divisionId, true);
    await suspension(ctx, ctx.divisionId, "active");
    expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), "rig: kept before the staff action").toBe<Access>("kept");
    return ctx;
  }

  it("a live staff override that denies the key keeps the gate shut; an expired one does not; an override that grants it is `plan`", async () => {
    const ctx = await keptDivision();
    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason) values (${ctx.orgId}, 'discipline.enforced', false, 'test: staff deny')`;
    await invalidateOrgEntitlements(ctx.orgId);
    expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), "a live deny").toBe<Access>("none");
    await sql`update org_entitlement_overrides set expires_at = now() - interval '1 hour' where org_id = ${ctx.orgId} and feature_key = 'discipline.enforced'`;
    await invalidateOrgEntitlements(ctx.orgId);
    expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), "the deny has expired: a lapse again").toBe<Access>("kept");
    await sql`update org_entitlement_overrides set bool_value = true, expires_at = null where org_id = ${ctx.orgId} and feature_key = 'discipline.enforced'`;
    await invalidateOrgEntitlements(ctx.orgId);
    expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), "a staff grant").toBe<Access>("plan");
  }, 60_000);

  // The staff override is read only for a division that uses discipline (`overrideRow` is the resolver's own read): a Community call with nothing
  // held (a fixture page, a line-up save, the desk) costs the one read of the division's rows. The calls are counted at the resolver's read.
  it("the override is read only when a division that uses discipline is asked about", async () => {
    const ent = await import("@/lib/entitlements");
    const spy = vi.spyOn(ent, "overrideRow");
    try {
      const ctx = await lapsed();
      const used = await secondDivision(ctx);
      await setRules(ctx, used, true);
      const before = spy.mock.calls.length;
      expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId), "nothing held").toBe<Access>("none");
      expect(spy.mock.calls.length - before, "nothing held: no override read from the gate").toBe(0);
      expect(await disciplineAccessFor(ctx.orgId, await compOf(ctx.divisionId), [ctx.divisionId, used])).toEqual(
        new Map<string, Access>([[ctx.divisionId, "none"], [used, "kept"]]),
      );
      expect(spy.mock.calls.length - before, "a division that uses discipline: one override read for the whole batch").toBe(1);
    } finally {
      spy.mockRestore();
    }
  }, 60_000);

  it("leaving Pro is a lapse: the same division is kept, not refused", async () => {
    const ctx = await seedFootballDivision("pro");
    await setRules(ctx, ctx.divisionId, true);
    await setOrgPlan(ctx.orgId, "community");
    await invalidateOrgEntitlements(ctx.orgId);
    expect(await disciplineAccessIn(ctx.orgId, ctx.divisionId)).toBe<Access>("kept");
  }, 60_000);
});

describe.skipIf(!HAS_DB)("discipline access: the Discipline tab's data, swept over the sport registry (C4b)", () => {
  it("every sport with a discipline model answers the rules read of a kept division (read-only); every sport without one answers null", async () => {
    const ctx = await lapsed();
    const competitionId = await compOf(ctx.divisionId);
    const withModel: string[] = [];
    const withoutModel: string[] = [];
    for (const m of builtinModules) {
      const [variant] = Object.keys(m.variants);
      const cfg = m.configSchema.parse((variant ? m.variants[variant] : undefined) ?? {});
      await sql`
        insert into sports (key, name, module_version, position_catalog)
        values (${m.key}, ${m.key}, ${m.version}, ${sql.json(m.positions as never)})
        on conflict (key) do nothing`;
      const [{ id: divisionId }] = await sql<{ id: string }[]>`
        insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
        values (${competitionId}, ${ctx.orgId}, ${m.key}, ${m.key + "-" + randomUUID().slice(0, 6)}, ${m.key}, ${variant ?? null},
                ${sql.json(cfg as never)}, ${m.version})
        returning id`;
      await setRules(ctx, divisionId, true);
      const read = (await getDisciplineRules(ctx.auth, divisionId)) as { enabled: boolean; locked?: boolean } | null;
      if (m.discipline === undefined) {
        expect(read, `${m.key}: no discipline model, no tab`).toBeNull();
        withoutModel.push(m.key);
      } else {
        expect(read, `${m.key}: a model, so the tab reads`).not.toBeNull();
        expect([read!.enabled, read!.locked], `${m.key}: its stored rules, read-only`).toEqual([true, true]);
        withModel.push(m.key);
      }
    }
    expect(withModel.length, `sports with a model: ${withModel.join(", ")}`).toBeGreaterThan(0);
    expect(withoutModel.length, `sports without one: ${withoutModel.join(", ")}`).toBeGreaterThan(0);
    expect(withModel.length + withoutModel.length, "every sport in the registry was checked").toBe(builtinModules.length);
  }, 180_000);
});
