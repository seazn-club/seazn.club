// W7a Task 5 (RB7-R5, R6): the `formats.advanced` denied state, observed at every door.
//
// RB7-R5: `formats.advanced` gates americano (mexicano included) and ladder (V471 left them paid). RB7-R6: an org without it is
// refused with guidance at the builder and at the server. This file proves, for an org whose plan grants the feature but a
// staff DENY override withholds it (the one lever that withholds a feature a plan grants):
//   - the server: americano and mexicano are refused 402 `formats.advanced` at createStages, replaceStages and the template
//     path, and nothing is written; on the wire the envelope carries `feature_key` (the key `<UpgradeGate>` reads);
//   - the builder: its template locks (the same live entitlement read both builder pages call) lock exactly the templates
//     whose stage kinds RB7-R5 names, and leave every other template open;
//   - the americano view: `GET /stages/{id}/americano` has no gate, so a stage that already stands answers 200 for a denied
//     org (the panel's old paywall branch had nothing to reach; Task 5 deletes it);
//   - the order: a format the product refuses (football, chess) is refused by name BEFORE the gate at each door, never 402.
//
// "No defect, pinned": with Task 3 landed every case here is green on this branch; the order cases were red on main before
// Task 3 (the template door answered 402, Task 1 obs. 5). Expected values: the 402 and its key are the rulebook's (RB7-R5);
// the gated kinds are RB7-R5's, typed once below; the team-only sport is read off the engine's own entrant models.
// R27: a second call answers the same 402; an empty batch meets no gate; withdrawal or void n/a (refused at create, nothing is
// minted); another sport: generic (score) and badminton (individuals) at every door, football and boardgame for the refusals.
// Real Postgres required; each test skips without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";

const HAS_DB = !!process.env.DATABASE_URL;

// The americano view is proven through its real route handler (`requireResourceAuth`, the v1 envelope), signed in as the
// org's owner. The usecases below take their AuthCtx directly and never read this.
const authState = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => ({ id: authState.userId }),
    getCurrentUser: async () => ({ id: authState.userId }),
    getActiveOrgId: async () => null,
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { randomUUID } from "node:crypto";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { CHESS_INDIVIDUAL_ONLY, CHESS_SPORT_KEY, PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only";
import { STAGE_TEMPLATES, buildTemplateStages } from "@/lib/format-templates";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS } from "@/lib/pair-format-rule";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CompetitionTemplate } from "@/server/templates/schema";
import { GET as getAmericanoRoute } from "@/app/api/v1/stages/[id]/americano/route";
import { POST as postStagesRoute } from "@/app/api/v1/divisions/[id]/stages/route";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { templateLocksForOrg } from "../format-gates";
import { createStages, generateStageFixtures, replaceStages } from "../stages";
import { createFromTemplate, instantiateTemplate } from "../templates";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const FEATURE = "formats.advanced";
/** RB7-R5, verbatim in substance: the stage kinds `formats.advanced` gates (mexicano is americano's `config.mode`). */
const RB7_R5_KINDS: ReadonlySet<string> = new Set(["americano", "ladder"]);
const AMERICANO = PAIR_MINTING_STAGE_KINDS[0]!;
const MODES = ["americano", "mexicano"] as const;
type Mode = (typeof MODES)[number];

/** The two sports R27 asks for: generic on its score variant, and badminton narrowed to individuals. Both play americano. */
const PLAYABLE = [
  { sport: "generic", variant: "score", config: GENERIC_CONFIG as Record<string, unknown> },
  { sport: "badminton", variant: "short", config: { entrants: { kinds: ["individual"], defaultKind: "individual" } } as Record<string, unknown> },
] as const;

async function org(opts: { deny?: boolean } = {}): Promise<AuthCtx> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  if (opts.deny) await deny(auth);
  await invalidateOrgEntitlements(auth.orgId);
  return auth;
}

/** A DENY override beats the plan: Pro grants `formats.advanced`, this org is refused it. */
async function deny(auth: AuthCtx): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
    values (${auth.orgId}, ${FEATURE}, false, 'test')
    on conflict (org_id, feature_key) do update set bool_value = false`;
  await invalidateOrgEntitlements(auth.orgId);
}

async function competition(auth: AuthCtx): Promise<string> {
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Dn " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  return comp.id;
}

async function division(auth: AuthCtx, sport: string, variant: string, config: Record<string, unknown> = {}): Promise<string> {
  const compId = await competition(auth);
  const d = await createDivision(auth, compId, { name: "Open", slug: "open-" + randomUUID().slice(0, 6), sport_key: sport, variant_key: variant, config } as never);
  return d.id;
}

const americano = (mode: Mode = "americano") =>
  ({ seq: 1, kind: AMERICANO as never, name: mode, config: { mode, courtCount: 2, rounds: 3 }, progression: null });
const league = (seq = 1) => ({ seq, kind: "league" as const, name: `L${seq}`, config: {}, progression: null });

const stagesOf = async (divisionId: string) =>
  sql<{ id: string; kind: string }[]>`select id, kind from stages where division_id = ${divisionId} order by seq`;
const competitionsOf = async (orgId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${orgId}`)[0]!.n;

/** What a door answered: its refusal, or "written" when the call went through. Never throws, so a mutant that opens one door
 *  is reported beside the doors it left shut. */
async function outcome(p: Promise<unknown>): Promise<{ status: number | "written"; code?: string; featureKey?: string }> {
  try {
    await p;
    return { status: "written" };
  } catch (e) {
    const err = e as { status?: number; code?: string; featureKey?: string; message?: string };
    if (typeof err.status !== "number") throw e;
    return { status: err.status, ...(err.code ? { code: err.code } : {}), ...(err.featureKey ? { featureKey: err.featureKey } : {}) };
  }
}

function template(sportKey: string, variantKey: string, entrantKind: "team" | "individual", mode: Mode, cfgOverrides?: Record<string, unknown>): CompetitionTemplate {
  return {
    key: "test-synthetic",
    version: 1,
    i18n: { nameKey: "templates.slam128.name", descriptionKey: "templates.slam128.desc" },
    divisions: [{
      i18nNameKey: "templates.slam128.div.main",
      sportKey,
      variantKey,
      entrantKind,
      entrantCount: 8,
      ...(cfgOverrides ? { cfgOverrides } : {}),
      stages: [{ i18nNameKey: "templates.stage.mainDraw", kind: AMERICANO, config: { mode, courtCount: 2, rounds: 3 } }],
    }],
  } as CompetitionTemplate;
}

async function seedIndividuals(auth: AuthCtx, divisionId: string, n = 8): Promise<void> {
  const persons: string[] = [];
  for (let i = 0; i < n; i++) {
    const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${"Dn " + (i + 1)}, ${sql.json({})}) returning id`;
    persons.push(p!.id);
  }
  await createEntrants(auth, divisionId, persons.map((person_id, i) => ({ kind: "individual", display_name: `P${i + 1}`, seed: i + 1, members: [{ person_id, is_captain: false, roles: [] }] })) as never);
}

/** The first sport whose engine entrant model holds no individual (a C9 sport: football today), with a variant: read off the registry. */
async function teamOnlySport(): Promise<{ key: string; variant: string }> {
  const out: { key: string; variant: string }[] = [];
  await forEachSportAsync(({ key, module }) => {
    if (key === CHESS_SPORT_KEY) return;
    if (!effectiveEntrantModel(module.entrantModel ?? null, null).kinds.includes("individual")) out.push({ key, variant: Object.keys(module.variants)[0]! });
  });
  expect(out.length, "premise: the registry declares a team-only sport").toBeGreaterThan(0);
  return out[0]!;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("RB7 the formats.advanced denied state (W7a Task 5)", () => {
  it.skipIf(!HAS_DB)("RB7-R6 an org without formats.advanced: americano and mexicano are refused 402 with feature_key formats.advanced at createStages, replaceStages and createFromTemplate, and nothing is written", async () => {
    const auth = await org({ deny: true });
    const refused = { status: 402, featureKey: FEATURE };
    const seen: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const { sport, variant, config } of PLAYABLE) {
      for (const mode of MODES) {
        // createStages
        const created = await division(auth, sport, variant, config);
        seen[`create ${sport} ${mode}`] = { ...(await outcome(createStages(auth, created, americano(mode)))), stages: (await stagesOf(created)).length };
        expected[`create ${sport} ${mode}`] = { ...refused, stages: 0 };
        // replaceStages (the Format dialog's Save): the league it would replace stands.
        const replaced = await division(auth, sport, variant, config);
        await createStages(auth, replaced, [league(1)]);
        const before = await stagesOf(replaced);
        expect(before.length, "premise: a stage graph to lose").toBe(1);
        const r = await outcome(replaceStages(auth, replaced, [americano(mode)]));
        seen[`replace ${sport} ${mode}`] = { ...r, standing: (await stagesOf(replaced)).map((s) => s.id).join() === before.map((s) => s.id).join() };
        expected[`replace ${sport} ${mode}`] = { ...refused, standing: true };
        // the template path (instantiateTemplate is createFromTemplate's transaction, driven with a synthetic template)
        const comps = await competitionsOf(auth.orgId);
        const tpl = template(sport, variant, "individual", mode, config);
        const t = await outcome(instantiateTemplate(auth, tpl, { name: "Dn tpl " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
        seen[`template ${sport} ${mode}`] = { ...t, competitions: (await competitionsOf(auth.orgId)) - comps };
        expected[`template ${sport} ${mode}`] = { ...refused, competitions: 0 };
      }
    }
    // The catalog's own americano template, through createFromTemplate itself (americano-night: tennis, individuals).
    const comps = await competitionsOf(auth.orgId);
    const night = await outcome(createFromTemplate(auth, { template_key: "americano-night", name: "Dn night " + randomUUID().slice(0, 6), ends_on: "2030-12-31" } as never));
    seen["template americano-night"] = { ...night, competitions: (await competitionsOf(auth.orgId)) - comps };
    expected["template americano-night"] = { ...refused, competitions: 0 };

    // The doors that answered otherwise, by name (a mutant that opens one door is named beside the ones it left shut).
    const wrong = Object.keys(expected).filter((k) => JSON.stringify(seen[k]) !== JSON.stringify(expected[k]));
    expect(wrong, "doors that did not answer 402 formats.advanced with nothing written").toEqual([]);
    expect(seen).toEqual(expected);
    // Anti-vacuity: 3 doors x 2 sports x 2 modes, plus the catalog template.
    expect(Object.keys(seen).length).toBe(3 * PLAYABLE.length * MODES.length + 1);

    // On the wire: the envelope carries feature_key, the key the paywall reads.
    authState.userId = auth.userId!;
    const wired = await division(auth, "generic", "score", GENERIC_CONFIG);
    const res = await postStagesRoute(
      new Request(`https://test.local/api/v1/divisions/${wired}/stages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(americano("mexicano")) }),
      ctx(wired),
    );
    const body = (await res.json()) as { ok: boolean; error?: { code?: string; feature_key?: string } };
    expect([res.status, body.ok, body.error?.code, body.error?.feature_key]).toEqual([402, false, "PAYMENT_REQUIRED", FEATURE]);
    expect(await stagesOf(wired)).toEqual([]);

    // R27: a second call answers the same 402; an empty batch meets no gate; a batch of other kinds meets no gate.
    const again = await division(auth, "generic", "score", GENERIC_CONFIG);
    expect(await outcome(createStages(auth, again, americano()))).toEqual(refused);
    expect(await outcome(createStages(auth, again, americano()))).toEqual(refused);
    expect(await outcome(createStages(auth, again, []))).toEqual({ status: "written" });
    expect(await stagesOf(again)).toEqual([]);
    expect(await outcome(createStages(auth, again, [league(1)]))).toEqual({ status: "written" });
  });

  it.skipIf(!HAS_DB)("RB7-R6 the builder locks americano and mexicano for that org (ladder too, RB7-R5) and leaves every other template open", async () => {
    // The expected set is read off the catalog's own stage kinds against RB7-R5's kinds, never off the gate under test.
    const knobs = { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 };
    const gated = STAGE_TEMPLATES.filter((t) => buildTemplateStages(t.key, knobs).some((s) => RB7_R5_KINDS.has(s.kind))).map((t) => t.key).sort();
    expect(gated).toEqual(expect.arrayContaining(["americano", "mexicano"]));
    expect(gated.length).toBeGreaterThanOrEqual(2);
    const open = STAGE_TEMPLATES.map((t) => t.key).filter((k) => !gated.includes(k));
    expect(open.length, "premise: templates the gate leaves open").toBeGreaterThan(0);

    const denied = await org({ deny: true });
    const locks = await templateLocksForOrg(denied.orgId, await competition(denied));
    expect(Object.keys(locks).sort()).toEqual(gated);
    for (const k of gated) expect(locks[k], k).toBe(FEATURE);
    let checked = 0;
    for (const k of open) {
      expect(locks[k], `${k} stays open`).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(STAGE_TEMPLATES.length - gated.length);

    // The positive pair: the same plan without the deny locks nothing. A second read answers the same.
    const allowed = await org();
    const compId = await competition(allowed);
    expect(await templateLocksForOrg(allowed.orgId, compId)).toEqual({});
    expect(await templateLocksForOrg(denied.orgId, await competition(denied))).toEqual(locks);
  });

  it.skipIf(!HAS_DB)("RB7-R5 the americano view answers 200 for a denied org (the panel has no paywall branch to reach)", async () => {
    // A stage made while the org held the feature, then the feature withheld (a downgrade, or a staff deny): the stage stands
    // and its view still reads. The route has no gate, so a 402 never reaches the panel.
    const auth = await org();
    authState.userId = auth.userId!;
    let checked = 0;
    for (const mode of MODES) {
      const divisionId = await division(auth, "generic", "score", GENERIC_CONFIG);
      await seedIndividuals(auth, divisionId);
      const [stage] = await createStages(auth, divisionId, americano(mode));
      await generateStageFixtures(auth, stage!.id);
      await deny(auth);
      expect(await outcome(createStages(auth, await division(auth, "generic", "score", GENERIC_CONFIG), americano(mode))), "premise: the org is denied").toEqual({ status: 402, featureKey: FEATURE });
      for (const call of ["first", "second"]) {
        const res = await getAmericanoRoute(new Request(`https://test.local/api/v1/stages/${stage!.id}/americano`), ctx(stage!.id));
        const body = (await res.json()) as { ok: boolean; data?: { mode: string; rounds: { matches: unknown[] }[] } };
        expect([res.status, body.ok, body.data?.mode], `${mode} ${call} call`).toEqual([200, true, mode]);
        expect(body.data!.rounds.length, `${mode}: rounds to show`).toBeGreaterThan(0);
        expect(body.data!.rounds[0]!.matches.length).toBe(2);
      }
      checked++;
      // Next mode starts from an org that holds the feature again.
      await sql`delete from org_entitlement_overrides where org_id = ${auth.orgId} and feature_key = ${FEATURE}`;
      await invalidateOrgEntitlements(auth.orgId);
    }
    expect(checked).toBe(MODES.length);
  });

  // The order cases: a format the product refuses answers by name before the gate, so a denied org is never offered an upgrade
  // for it. Pinned since Task 3 (refusal-before-gate at each door).
  it.skipIf(!HAS_DB)("RB7-R6 a denied org's football americano is refused PAIR_FORMAT_NEEDS_INDIVIDUALS at createStages, never 402", async () => {
    const auth = await org({ deny: true });
    const { key, variant } = await teamOnlySport();
    let checked = 0;
    for (const mode of MODES) {
      const divisionId = await division(auth, key, variant);
      expect(await outcome(createStages(auth, divisionId, americano(mode))), mode).toEqual({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
      expect(await stagesOf(divisionId)).toEqual([]);
      checked++;
    }
    expect(checked).toBe(MODES.length);
  });

  it.skipIf(!HAS_DB)("RB7-R6 a denied org's football americano is refused PAIR_FORMAT_NEEDS_INDIVIDUALS at replaceStages, never 402", async () => {
    const auth = await org({ deny: true });
    const { key, variant } = await teamOnlySport();
    let checked = 0;
    for (const mode of MODES) {
      const divisionId = await division(auth, key, variant);
      await createStages(auth, divisionId, [league(1)]);
      const before = await stagesOf(divisionId);
      expect(before.length, "premise: a stage graph to lose").toBe(1);
      expect(await outcome(replaceStages(auth, divisionId, [americano(mode)])), mode).toEqual({ status: 422, code: PAIR_FORMAT_NEEDS_INDIVIDUALS });
      expect(await stagesOf(divisionId)).toEqual(before);
      checked++;
    }
    expect(checked).toBe(MODES.length);
  });

  it.skipIf(!HAS_DB)("RB7-R6 a denied org's football and boardgame americano templates are refused by name at createFromTemplate, never 402", async () => {
    // differential: on main before Task 3 the template door answers 402 (Task 1 obs. 5); pinned since.
    const auth = await org({ deny: true });
    const { key, variant } = await teamOnlySport();
    const cases = [
      { label: key, tpl: (mode: Mode) => template(key, variant, "team", mode), code: PAIR_FORMAT_NEEDS_INDIVIDUALS },
      { label: CHESS_SPORT_KEY, tpl: (mode: Mode) => template(CHESS_SPORT_KEY, "classical", "individual", mode), code: CHESS_INDIVIDUAL_ONLY },
    ];
    let checked = 0;
    for (const c of cases) {
      for (const mode of MODES) {
        const r = await outcome(instantiateTemplate(auth, c.tpl(mode), { name: "Dn order " + randomUUID().slice(0, 6), ends_on: "2030-12-31" }));
        expect(r, `${c.label} ${mode}`).toEqual({ status: 422, code: c.code });
        checked++;
      }
    }
    expect(await competitionsOf(auth.orgId), "nothing written").toBe(0);
    expect(checked).toBe(cases.length * MODES.length);
  });
});
