// Event Pass programme, Task C4, rule 2 (owner, 2026-12-08): a ladder that EXISTS keeps taking challenges after the plan that allowed it has ended.
//
// "Existing" means the stage was created while the plan or the pass allowed it: a stage that exists is proof enough, because CREATING a ladder
// (or an Americano) is gated on `formats.advanced` and stays gated. Both ways of losing the plan are driven through the real producers
// (`createStages`, `issueChallenge`): the pass ends (a Community org, a pass on the competition, the 30 days run out) and the club leaves Pro.
//
// Where the expected values come from, never from the code under test:
//   - the hours of a pass are the design's (30 days = 720 h; a day or more from every boundary) and the plan is read through the resolver
//     (`hasFeature`) as a PREMISE: a "still works" assertion beside a plan that never ended would be the whole test passing for nothing;
//   - the refusals that must survive are the ladder's own wire codes (`lib/ladder-error.ts`), spelled here;
//   - the ladder's reach is the stage's own `challengeRange` (2), set in the test, so the out-of-reach pair is derived from it.
// One sport (generic) on purpose: the gate and the use case read a stage's kind and config, never its sport (the same reason all-stages-free.test.ts
// gives); a ladder keeps no sport rule of its own.
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { createStages, issueChallenge } from "../stages";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const REACH = 2;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

async function division(auth: AuthCtx, competitionId: string, names: string[]) {
  const d = await createDivision(auth, competitionId, {
    name: "Ladder " + randomUUID().slice(0, 6),
    slug: "ladder-" + randomUUID().slice(0, 8),
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  } as never);
  const entrants = (await createEntrants(
    auth,
    d.id,
    names.map((name, i) => ({ kind: "individual" as const, display_name: name, seed: i + 1, members: [] })) as never,
  )) as { id: string }[];
  return { division: d, entrants };
}

interface Arm {
  label: string;
  build: () => Promise<{ auth: AuthCtx; competitionId: string; end: () => Promise<void> }>;
}

const ARMS: Arm[] = [
  {
    label: "the pass ends",
    build: async () => {
      const { auth } = await seedOrg("community");
      const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder pass " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
      // Bought 10 days ago, first match 9 days ago: 21 of the 30 days are left. Then it ends: first match 31 days ago.
      const set = (boughtHoursAgo: number, firstMatchHoursAgo: number) =>
        sql`
          insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
          values (${comp.id}, ${auth.orgId}, now() - make_interval(hours => ${boughtHoursAgo}), now() - make_interval(hours => ${firstMatchHoursAgo}),
                  now() - make_interval(hours => ${boughtHoursAgo}) + make_interval(hours => 2160))
          on conflict (competition_id) do update set purchased_at = excluded.purchased_at, clock_started_at = excluded.clock_started_at,
                                                    safety_stop_at = excluded.safety_stop_at`;
      await set(240, 216);
      await invalidateOrgEntitlements(auth.orgId);
      return {
        auth,
        competitionId: comp.id,
        end: async () => {
          await set(1000, 744);
          await invalidateOrgEntitlements(auth.orgId);
        },
      };
    },
  },
  {
    label: "the club leaves Pro",
    build: async () => {
      const { auth } = await seedOrg("pro");
      const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder pro " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
      return {
        auth,
        competitionId: comp.id,
        end: async () => {
          await setOrgPlan(auth.orgId, "community");
          await invalidateOrgEntitlements(auth.orgId);
        },
      };
    },
  },
];

const refusal = async (f: () => Promise<unknown>): Promise<{ status?: number; code?: string; featureKey?: string }> =>
  f().then(
    () => ({}),
    (e) => e as { status?: number; code?: string; featureKey?: string },
  );
const fixtureCount = async (stageId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`)[0]!.n;

describe.skipIf(!HAS_DB)("an existing ladder keeps taking challenges after the plan ends (C4 rule 2)", () => {
  it.each(ARMS)("$label: challenges go on, a second and a third too, and the ladder's own rules still apply", async (arm) => {
    const { auth, competitionId, end } = await arm.build();
    const { division: div, entrants } = await division(auth, competitionId, ["R1", "R2", "R3", "R4", "R5"]);
    const [ladder] = await createStages(auth, div.id, { seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: REACH } } as never);
    expect(await hasFeature(auth.orgId, "formats.advanced", competitionId), "premise: the plan allows a ladder now").toBe(true);
    // Challenge while the plan holds: the premise that the use case works at all on this rig.
    await issueChallenge(auth, ladder!.id, { challenger_id: entrants[1]!.id, opponent_id: entrants[0]!.id });
    expect(await fixtureCount(ladder!.id)).toBe(1);

    await end();
    expect(await hasFeature(auth.orgId, "formats.advanced", competitionId), "premise: the plan is gone").toBe(false);

    // The sequence, not one call: a first challenge, a second, and a third, each its own fixture, each in reach and upward.
    const pairs: [number, number][] = [[2, 1], [3, 2], [4, 3]];
    for (const [i, [challenger, opponent]] of pairs.entries()) {
      const out = await issueChallenge(auth, ladder!.id, { challenger_id: entrants[challenger]!.id, opponent_id: entrants[opponent]!.id });
      expect(out.fixture_id, `challenge ${i + 1}`).toBeTruthy();
      expect(await fixtureCount(ladder!.id), `after challenge ${i + 1}`).toBe(2 + i);
    }

    // What the ladder still refuses, with its own codes: the gate came off, the rules did not. Out of reach is derived from the stage's reach.
    const outOfReach = await refusal(() => issueChallenge(auth, ladder!.id, { challenger_id: entrants[REACH + 1]!.id, opponent_id: entrants[0]!.id }));
    expect(outOfReach, "reach").toMatchObject({ status: 422, code: "LADDER_CHALLENGE_OUT_OF_RANGE" });
    const downward = await refusal(() => issueChallenge(auth, ladder!.id, { challenger_id: entrants[0]!.id, opponent_id: entrants[1]!.id }));
    expect(downward, "direction").toMatchObject({ status: 422, code: "LADDER_CHALLENGE_NOT_UPWARD" });
    await patchEntrant(auth, entrants[2]!.id, { status: "withdrawn" } as never);
    const withdrawn = await refusal(() => issueChallenge(auth, ladder!.id, { challenger_id: entrants[3]!.id, opponent_id: entrants[2]!.id }));
    expect(withdrawn, "a withdrawn opponent").toMatchObject({ status: 422, code: "LADDER_ENTRANT_WITHDRAWN" });
    expect(await fixtureCount(ladder!.id), "the refusals wrote nothing").toBe(4);
  });

  it.each(ARMS)("$label: a NEW ladder or Americano stage is still refused (402 formats.advanced), and nothing is written", async (arm) => {
    const { auth, competitionId, end } = await arm.build();
    const { division: div } = await division(auth, competitionId, ["A", "B", "C", "D"]);
    await end();
    let refused = 0;
    for (const kind of ["ladder", "americano"]) {
      expect(await refusal(() => createStages(auth, div.id, { seq: 1, kind, name: kind, config: {} } as never)), kind).toMatchObject({
        status: 402,
        featureKey: "formats.advanced",
      });
      refused++;
    }
    expect(refused).toBe(2);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from stages where division_id = ${div.id}`;
    expect(n).toBe(0);
  });

  it("the arms are counted: both ways of losing the plan ran", () => {
    expect(ARMS.map((a) => a.label)).toEqual(["the pass ends", "the club leaves Pro"]);
  });
});
