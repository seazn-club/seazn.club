// P1 group 2 (#315, #313 chain): the create-division request takes the division's stages, and division and stages are written
// in one transaction - a refusal leaves neither. Expected values come from the design (2026-12-14-p1-g2-create-flow-design.md),
// never from the code under test.
//
// Single-sport by construction: the generic `score` division proves the one-transaction write (no sport reads a stage write
// differently); Online Chess exists for `boardgame` only, and is the one refusal that needs the package row written first.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { HttpError, PaymentRequiredError } from "@/lib/errors";
import { includedRounds } from "@/lib/online-chess-package";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createStages } from "../stages";
import { seedOwner } from "./_external-play-seed";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

/** A league whose top four go on to a final: two stages, one of them fed from the other. */
const LEAGUE_THEN_FINAL = [
  { seq: 1, kind: "league" as const, name: "League", config: {} },
  {
    seq: 2,
    kind: "knockout" as const,
    name: "Final",
    config: {},
    progression: {
      sources: [{ stage: "previous" as const, take: [{ kind: "rankRange" as const, from: 1, to: 4 }] }],
      placement: "rank_order" as const,
      timing: "on_complete" as const,
    },
  },
];

async function competitionFor(auth: AuthCtx): Promise<string> {
  const competition = await createCompetition(auth, {
    name: `Atomic ${randomUUID().slice(0, 6)}`,
    visibility: "private",
    branding: {},
    ends_on: "2030-12-31",
  });
  return competition.id;
}

async function written(competitionId: string, orgId: string): Promise<{ divisions: number; stages: number; packages: number }> {
  const [row] = await sql<{ divisions: number; stages: number; packages: number }[]>`
    select (select count(*)::int from divisions where competition_id = ${competitionId}) as divisions,
           (select count(*)::int from stages s join divisions d on d.id = s.division_id where d.competition_id = ${competitionId}) as stages,
           (select count(*)::int from division_online_packages where org_id = ${orgId}) as packages`;
  return row!;
}

/** The division's stored stages, without `config.rngSeed` - a random draw seed each stage gets at insert. */
async function stagesOf(divisionId: string) {
  return sql`select seq, kind, name, config - 'rngSeed' as config, progression from stages where division_id = ${divisionId} order by seq`;
}

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("create division with its stages, in one transaction", () => {
  it("creates a division and its stages in one call, writing what createStages would", async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);

    const one = await createDivision(auth, competitionId, {
      name: "One call",
      sport_key: "generic",
      variant_key: "score",
      config: {},
      stages: LEAGUE_THEN_FINAL,
    });
    const two = await createDivision(auth, competitionId, { name: "Two calls", sport_key: "generic", variant_key: "score", config: {} });
    await createStages(auth, two.id, LEAGUE_THEN_FINAL);

    const got = await stagesOf(one.id);
    expect(got.length, "both stages are written").toBe(2);
    expect(got).toEqual(await stagesOf(two.id));
    expect(await written(competitionId, auth.orgId)).toEqual({ divisions: 2, stages: 4, packages: 0 });
  });

  it("a plan gate on the format refuses before anything is written, tagged part=format", async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${auth.orgId}, 'formats.double_elim', false, 'test - the plan gate')`;
    await invalidateOrgEntitlements(auth.orgId);

    const err = await createDivision(auth, competitionId, {
      name: "Gated",
      sport_key: "generic",
      variant_key: "score",
      config: {},
      stages: [{ seq: 1, kind: "double_elim", name: "Double", config: {} }],
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect(err).toMatchObject({ status: 402, featureKey: "formats.double_elim", extra: { part: "format" } });
    expect(await written(competitionId, auth.orgId)).toEqual({ divisions: 0, stages: 0, packages: 0 });
  });

  it("Online Chess: rounds the sent size does not cover are refused; no division, stage or package row", async () => {
    const owner = await seedOwner();
    const competitionId = await competitionFor(owner);
    const size = 16;
    const create = (name: string, rounds: number) =>
      createDivision(owner, competitionId, {
        name,
        sport_key: "boardgame",
        variant_key: "classical",
        config: { variant: "classical", onlinePlay: "lichess", clock: { base: 600, increment: 5 } },
        online_size: size,
        stages: [{ seq: 1, kind: "swiss", name: "Swiss", config: { rounds } }],
      });

    // The refusal is earned INSIDE the stage write, which reads the package row the same transaction has just written.
    const err = await create("Too long", includedRounds(size) + 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 422, code: "ONLINE_ROUNDS_NEED_SIZE", extra: { part: "format" } });
    expect(await written(competitionId, owner.orgId)).toEqual({ divisions: 0, stages: 0, packages: 0 });

    // The positive pair: rounds the size covers are written, package row and all, so the zeros above were not a rig that writes nothing.
    await create("Fits", includedRounds(size));
    expect(await written(competitionId, owner.orgId)).toEqual({ divisions: 1, stages: 1, packages: 1 });
  });
});
