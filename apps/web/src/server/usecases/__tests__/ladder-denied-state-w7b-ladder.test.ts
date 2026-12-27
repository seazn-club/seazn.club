// W7b Task 8 (RB7-R5, R6, R7): the `formats.advanced` denied state for a LADDER, the sibling of americano-denied-state.test.ts.
//
// RB7-R5: `formats.advanced` gates americano and ladder (V471 left them paid). RB7-R6: an org without it is refused with
// guidance at the builder and at the server, one case for americano (that file) and one for ladder (this one). What is
// driven here is a FREE org, as the W7b truth run saw it (plan, premise I):
//   - the server: a ladder is refused 402 `formats.advanced` at createStages, replaceStages and the template path, and
//     nothing is written; on the wire the envelope carries `feature_key`, the key `<UpgradeGate>` reads;
//   - the builder: its live template locks lock the ladder card for that org, and lock nothing for a Pro org;
//   - RB7-R7: a ladder that already stands when the org loses the feature goes on. The rulebook's row kept
//     `issueChallenge` gated as an open item; the owner closed it the other way on 2026-12-08 (Event Pass programme C4, the
//     comment on `issueChallenge`): the plan gates CREATING a ladder, never a challenge on one. That the challenge is taken
//     is ladder-after-plan-ends.test.ts's; that its RESULT still moves the ladder is this file's.
//
// Expected values: the 402, its key and the gated kinds are the rulebook's; every ladder order is written by hand from
// RB7-D1 (a challenger who wins takes the rung, the defender and everyone between drop one).
// Single sport (generic) on purpose: the gate and the order read a stage's kind and config, never its sport.
// Real Postgres required; each test skips without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";

const HAS_DB = !!process.env.DATABASE_URL;

// The wire case goes through the real route handler (`requireResourceAuth`, the v1 envelope), signed in as the org's owner.
// The usecases below take their AuthCtx directly and never read this.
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
import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { STAGE_TEMPLATES, buildTemplateStages } from "@/lib/format-templates";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CompetitionTemplate } from "@/server/templates/schema";
import { POST as postStagesRoute } from "@/app/api/v1/divisions/[id]/stages/route";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { templateLocksForOrg } from "../format-gates";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures, issueChallenge, replaceStages } from "../stages";
import { instantiateTemplate } from "../templates";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** RB7-R5's key, as the rulebook names it. */
const FEATURE = "formats.advanced";
const REFUSED = { status: 402, featureKey: FEATURE };

/** The Ladder card's own stage, as the builder posts it. */
const LADDER = buildTemplateStages("ladder", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 })[0]!;
const ladderStage = () => ({ ...LADDER, seq: 1 }) as never;
const leagueStage = () => ({ seq: 1, kind: "league" as const, name: "League", config: {}, progression: null });

async function competition(auth: AuthCtx): Promise<string> {
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ld " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  return comp.id;
}

async function division(auth: AuthCtx, competitionId: string): Promise<string> {
  const d = await createDivision(auth, competitionId, {
    name: "Open " + randomUUID().slice(0, 6),
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  } as never);
  return d.id;
}

/** A competition template of one ladder division. No catalogue template holds a ladder, so `instantiateTemplate`
 *  (createFromTemplate's own transaction) is driven with this one, as americano-denied-state.test.ts drives it. */
const ladderTemplate = (): CompetitionTemplate =>
  ({
    key: "test-synthetic",
    version: 1,
    i18n: { nameKey: "templates.slam128.name", descriptionKey: "templates.slam128.desc" },
    divisions: [{
      i18nNameKey: "templates.slam128.div.main",
      sportKey: "generic",
      variantKey: "score",
      entrantKind: "individual",
      entrantCount: 8,
      cfgOverrides: GENERIC_CONFIG,
      stages: [{ i18nNameKey: "templates.stage.mainDraw", kind: LADDER.kind, config: LADDER.config }],
    }],
  }) as unknown as CompetitionTemplate;

const fromTemplate = (auth: AuthCtx) => instantiateTemplate(auth, ladderTemplate(), { name: "Ld tpl " + randomUUID().slice(0, 6), ends_on: "2030-12-31" });

const stagesOf = async (divisionId: string) =>
  sql<{ id: string; kind: string }[]>`select id, kind from stages where division_id = ${divisionId} order by seq`;
const competitionsOf = async (orgId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${orgId}`)[0]!.n;

/** What a door answered: its refusal, or "written" when the call went through. */
async function outcome(p: Promise<unknown>): Promise<{ status: number | "written"; featureKey?: string }> {
  try {
    await p;
    return { status: "written" };
  } catch (e) {
    const err = e as { status?: number; featureKey?: string };
    if (typeof err.status !== "number") throw e;
    return { status: err.status, ...(err.featureKey ? { featureKey: err.featureKey } : {}) };
  }
}

describe("RB7 the formats.advanced denied state for a ladder (W7b T8)", () => {
  it.skipIf(!HAS_DB)("RB7-R6 a Free org: a ladder is refused 402 with feature_key formats.advanced at createStages, replaceStages and the template path, and nothing is written", async () => {
    const { auth } = await seedOrg("community");
    const compId = await competition(auth);
    expect(await hasFeature(auth.orgId, FEATURE, compId), "premise: a Free org does not hold the feature").toBe(false);

    // createStages, twice: a second call answers the same.
    const created = await division(auth, compId);
    expect(await outcome(createStages(auth, created, ladderStage()))).toEqual(REFUSED);
    expect(await outcome(createStages(auth, created, ladderStage()))).toEqual(REFUSED);
    expect(await stagesOf(created)).toEqual([]);

    // On the wire: the envelope the builder's paywall reads.
    authState.userId = auth.userId!;
    const res = await postStagesRoute(
      new Request(`https://test.local/api/v1/divisions/${created}/stages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ladderStage()) }),
      { params: Promise.resolve({ id: created }) },
    );
    const body = (await res.json()) as { ok: boolean; error?: { code?: string; feature_key?: string } };
    expect([res.status, body.ok, body.error?.code, body.error?.feature_key]).toEqual([402, false, "PAYMENT_REQUIRED", FEATURE]);
    expect(await stagesOf(created)).toEqual([]);

    // replaceStages (the Format dialog's Save): the league it would replace stands.
    await createStages(auth, created, leagueStage());
    const before = await stagesOf(created);
    expect(before.map((s) => s.kind), "premise: a stage graph to lose").toEqual(["league"]);
    expect(await outcome(replaceStages(auth, created, [ladderStage()]))).toEqual(REFUSED);
    expect(await stagesOf(created)).toEqual(before);

    // The template path: no competition is left behind.
    const comps = await competitionsOf(auth.orgId);
    expect(await outcome(fromTemplate(auth))).toEqual(REFUSED);
    expect(await competitionsOf(auth.orgId)).toBe(comps);

    // The positive pair: the same calls on a Pro org are written, so it is the plan that refused and not the request.
    const { auth: pro } = await seedOrg("pro");
    const proDivision = await division(pro, await competition(pro));
    expect(await outcome(createStages(pro, proDivision, ladderStage()))).toEqual({ status: "written" });
    expect((await stagesOf(proDivision)).map((s) => s.kind)).toEqual(["ladder"]);
    expect(await outcome(fromTemplate(pro))).toEqual({ status: "written" });
  });

  it.skipIf(!HAS_DB)("RB7-R6 the builder locks the Ladder card for a Free org, naming formats.advanced, and not for a Pro org", async () => {
    expect(STAGE_TEMPLATES.map((t) => t.key), "premise: Ladder is a card of the builder").toContain("ladder");
    const { auth: free } = await seedOrg("community");
    const { auth: pro } = await seedOrg("pro");
    expect((await templateLocksForOrg(free.orgId, await competition(free))).ladder).toBe(FEATURE);
    expect(await templateLocksForOrg(pro.orgId, await competition(pro))).toEqual({});
  });

  it.skipIf(!HAS_DB)("RB7-R7 (owner 2026-12-08) an org that lost the feature: its ladder still takes a challenge and a result, and the order leapfrogs by RB7-D1", async () => {
    const { auth } = await seedOrg("pro");
    const compId = await competition(auth);
    const divisionId = await division(auth, compId);
    const players = await createEntrants(
      auth,
      divisionId,
      Array.from({ length: 6 }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
    );
    const ids = players.map((p) => p.id);
    const [stage] = await createStages(auth, divisionId, ladderStage());
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, divisionId);

    // The club leaves Pro. The premise is the real door's: a NEW ladder is refused this org now.
    await setOrgPlan(auth.orgId, "community");
    await invalidateOrgEntitlements(auth.orgId);
    expect(await outcome(createStages(auth, await division(auth, compId), ladderStage())), "premise: the feature is gone").toEqual(REFUSED);

    /** `challenger` beats `defender` (seeds) in a challenge issued and scored now; the ladder that is stored after it, top rung first. */
    const climbs = async (challenger: number, defender: number): Promise<string> => {
      const { fixture_id } = await issueChallenge(auth, stage!.id, { challenger_id: ids[challenger - 1]!, opponent_id: ids[defender - 1]! });
      await scoreEvent(auth, fixture_id, { expected_seq: 0, type: "core.start", payload: {} } as never);
      await scoreEvent(auth, fixture_id, { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 11 } } as never);
      const [row] = await sql<{ o: string[] }[]>`select config->'ladder_order' as o from stages where id = ${stage!.id}`;
      return row!.o.map((id) => ids.indexOf(id) + 1).join("");
    };
    // 1 2 3 4 5 6: P5 takes rung 2, and 2, 3 and 4 drop one.
    expect(await climbs(5, 2)).toBe("152346");
    // 1 5 2 3 4 6: P4 (rung 5) takes P2's rung 3, and 2 and 3 drop one.
    expect(await climbs(4, 2)).toBe("154236");
  });
});
