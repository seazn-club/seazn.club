// P1 group 3, Task 1 (walkthrough #1, #2): a next stage that draws from a finished one gets its waiting matches written when its
// draft is worked out, so completing the groups needs no separate Generate on the next stage.
//
// Sport: generic, individual entrants - the path under test reads stages, seats and the draw's lines, never a sport rule
// (single-sport by this one reason; the per-sport instantiate sweep is template-instantiate-any.test.ts). The stage graphs
// swept are the catalogue's own, never typed here.
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { getTemplate, TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { isAnyDivision, resolveTemplate } from "@/server/templates/resolve";
import type { CompetitionTemplate, TemplateStage } from "@/server/templates/schema";
import { instantiateTemplate } from "../templates";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { completeStage, computeSeedProposal, createStages, generateStageFixtures, getSeedProposal } from "../stages";

vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn().mockResolvedValue(undefined) }));

const HAS_DB = !!process.env.DATABASE_URL;
const GENERIC = { sportKey: "generic", variantKey: "score", entrantKind: "individual" as const };

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Ko " + suffix}, ${"ko-" + suffix}) returning id`;
  await setOrgPlan(orgId, "pro");
  await invalidateOrgEntitlements(orgId);
  const mod = builtinModules.find((m) => m.key === "generic")!;
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values (${mod.key}, ${mod.key}, ${mod.version}, ${sql.json(mod.positions as never)}) on conflict (key) do nothing`;
  for (const [variantKey, config] of Object.entries(mod.variants)) {
    await sql`
      insert into sport_variants (sport_key, key, name, config, is_system)
      values (${mod.key}, ${variantKey}, ${variantKey}, ${sql.json((config ?? {}) as never)}, true) on conflict do nothing`;
  }
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}

/** A take of the first losers is a plate: its lines are drawn at its field's size, not from the source's table. */
const isPlate = (s: TemplateStage) => (s.progression?.sources ?? []).some((src) => src.take.some((t) => t.kind === "firstLosses"));

/** The catalogue's templates whose second stage is drawn from a finished first one. */
const SETUP_NEXT = TEMPLATE_CATALOG.filter((t) => {
  const second = t.divisions[0]!.stages[1];
  return second?.progression?.timing === "setup" && !isPlate(second);
}).map((t) => t.key);

/** The template as this file plays it: its own stage graph, on the generic sport. */
function onGeneric(key: string): CompetitionTemplate {
  const raw = getTemplate(key)!;
  const resolved = resolveTemplate(raw, raw.divisions.some(isAnyDivision) ? GENERIC : undefined);
  if (!resolved.ok) throw new Error(resolved.message);
  return {
    ...resolved.template,
    divisions: resolved.template.divisions.map((d) => ({
      ...d,
      ...GENERIC,
      cfgOverrides: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    })),
  };
}

/** The matches the second stage holds once it is drawn, from the template's own declarations: how many go through (the take over
 *  the first stage's pools) and the format of the stage they go to. */
function declaredMatches(stages: TemplateStage[]): number {
  const [first, second] = stages as [TemplateStage, TemplateStage];
  const pools = first.kind === "group" ? first.groups! : 1;
  const qualified = second.progression!.sources.flatMap((s) => s.take).reduce((n, t) => {
    if (t.kind === "topNPerGroup") return n + t.n * pools;
    if (t.kind === "bestNth") return n + t.count;
    if (t.kind === "rankRange") return n + (t.to - t.from + 1);
    return Number.NaN;
  }, 0);
  if (second.kind === "group") {
    const groups = second.groups!;
    const each = qualified / groups;
    return (groups * each * (each - 1)) / 2;
  }
  // The page playoff is four matches: qualifier 1, eliminator, qualifier 2, final. A single-elimination bracket with no third
  // place (no template here declares one) is one match fewer than its entrants.
  return second.kind === "page_playoff" ? 4 : qualified - 1;
}

type Stage = { id: string; seq: number; kind: string };
const stagesOf = (divisionId: string) =>
  sql<Stage[]>`select id, seq, kind from stages where division_id = ${divisionId} order by seq`;

const matchesOf = (stageId: string) =>
  sql<{ id: string; home: string | null; away: string | null; pool_id: string | null }[]>`
    select id, home_entrant_id as home, away_entrant_id as away, pool_id from fixtures where stage_id = ${stageId} order by id`;

const proposalsOf = async (stageId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from stage_seed_proposals where stage_id = ${stageId}`)[0]!.n;

/** Decide every match of the stage: the better seed wins 2-0. Returns how many were decided. */
async function decideBySeed(auth: AuthCtx, stageId: string): Promise<number> {
  const fx = await sql<{ id: string; home: string; away: string }[]>`
    select id, home_entrant_id as home, away_entrant_id as away from fixtures
    where stage_id = ${stageId} and home_entrant_id is not null and away_entrant_id is not null`;
  const seeds = new Map(
    (await sql<{ id: string; seed: number }[]>`select id, seed from entrants where id in ${sql([...new Set(fx.flatMap((f) => [f.home, f.away]))])}`).map(
      (r) => [r.id, r.seed] as const,
    ),
  );
  for (const f of fx) {
    const homeWins = seeds.get(f.home)! < seeds.get(f.away)!;
    await scoreEvent(auth, f.id, { expected_seq: 0, type: "core.start", payload: {} } as never);
    await scoreEvent(auth, f.id, { expected_seq: 1, type: "generic.result", payload: { p1Score: homeWins ? 2 : 0, p2Score: homeWins ? 0 : 2 } } as never);
  }
  return fx.length;
}

/** A division from a template, its entrants seeded 1..n, started (Start draws the first stage only). */
async function templateRig(key: string) {
  const auth = await seedOrg();
  const template = onGeneric(key);
  const out = await instantiateTemplate(auth, template, { name: `${key} ${randomUUID().slice(0, 6)}`, ends_on: "2030-12-31", visibility: "private" });
  const divisionId = out.divisions[0]!.id;
  const division = template.divisions[0]!;
  await createEntrants(auth, divisionId, Array.from({ length: division.entrantCount }, (_, i) => ({
    kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [],
  })));
  await startDivision(auth, divisionId);
  return { auth, divisionId, stages: await stagesOf(divisionId), declared: division.stages };
}

/** A league of `entrants` feeding the top `take` into a knockout that waits for it (`timing: "setup"`), the league drawn. */
async function leagueToKnockout(entrants: number, take: number) {
  const auth = await seedOrg();
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ko " + randomUUID().slice(0, 6), visibility: "private", branding: {} });
  const [variant] = await sql<{ key: string; config: Record<string, unknown> }[]>`
    select key, config from sport_variants where sport_key = 'generic' and is_system and key = 'score'`;
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + randomUUID().slice(0, 6), sport_key: "generic", variant_key: variant!.key, config: variant!.config } as never);
  await createEntrants(auth, division.id, Array.from({ length: entrants }, (_, i) => ({
    kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [],
  })));
  const [league, knockout] = await createStages(auth, division.id, [
    { seq: 1, kind: "league", name: "League", config: {} },
    {
      seq: 2,
      kind: "knockout",
      name: "Finals",
      config: { thirdPlace: false },
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: take }] }], placement: "rank_order", timing: "setup" },
    },
  ] as never);
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, leagueId: league!.id, koId: knockout!.id };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as HttpError);
const lock = (divisionId: string, locked: boolean) => sql`update divisions set schedule_locked = ${locked} where id = ${divisionId}`;

describe.skipIf(!HAS_DB)("completing a source writes the next stage's waiting matches and a draft (#1, #2)", () => {
  it("completing the groups of a template division writes the next stage's waiting matches and a draft", async () => {
    let checked = 0;
    for (const key of SETUP_NEXT) {
      const r = await templateRig(key);
      const [first, second] = r.stages;
      expect(await matchesOf(second!.id), `${key}: premise - Start drew the first stage only`).toHaveLength(0);
      expect(await decideBySeed(r.auth, first!.id), `${key}: the first stage was played`).toBeGreaterThan(0);

      const out = await completeStage(r.auth, first!.id);
      expect(out.completed, key).toBe(true);
      expect(out.seed_proposal?.status, `${key}: the draft`).toBe("draft");

      const matches = await matchesOf(second!.id);
      expect(matches.length, `${key}: the whole stage is drawn`).toBe(declaredMatches(r.declared));
      expect(matches.filter((m) => m.home !== null || m.away !== null), `${key}: nobody is seated before the draft is confirmed`).toEqual([]);
      expect(await proposalsOf(second!.id), key).toBe(1);
      checked++;
    }
    console.log(`[start-next-stage] templates whose second stage waits for the first: ${checked} (${SETUP_NEXT.join(", ")})`);
    // Anti-vacuity: an empty or renamed catalogue must fail, not pass with nothing checked.
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it("a second compute writes no second set of matches", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    await completeStage(r.auth, r.leagueId);
    const first = await matchesOf(r.koId);
    expect(first, "premise: a knockout of 4 is three matches").toHaveLength(3);
    const again = await computeSeedProposal(r.auth, r.koId);
    expect(again.status).toBe("draft");
    expect((await matchesOf(r.koId)).map((m) => m.id)).toEqual(first.map((m) => m.id));
  });

  it("groups into Super groups get waiting matches and a draft", async () => {
    const r = await templateRig("super-groups");
    const [first, second] = r.stages;
    expect(second!.kind, "premise: the second tier is a group stage").toBe("group");
    await decideBySeed(r.auth, first!.id);
    const out = await completeStage(r.auth, first!.id);
    expect(out.seed_proposal?.status).toBe("draft");
    const matches = await matchesOf(second!.id);
    expect(matches.length).toBe(declaredMatches(r.declared));
    expect(matches.filter((m) => m.pool_id === null), "every match belongs to a super group").toEqual([]);
    expect(new Set(matches.map((m) => m.pool_id)).size, "one pool per super group").toBe(r.declared[1]!.groups);
    expect(matches.filter((m) => m.home !== null || m.away !== null)).toEqual([]);
  });

  it("a frozen timetable refuses SCHEDULE_LOCKED and writes nothing", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    await lock(r.divisionId, true);

    // The completion stands (the freeze binds writes to the timetable, not the lifecycle): what it could not write, it says by name.
    const completed = await refusal(completeStage(r.auth, r.leagueId));
    expect(completed?.code).toBe("STAGE_COMPLETED_SEEDING_FAILED");
    expect(completed?.extra?.cause).toBe("SCHEDULE_LOCKED");
    const [league] = await sql<{ status: string }[]>`select status from stages where id = ${r.leagueId}`;
    expect(league!.status).toBe("complete");
    expect(await matchesOf(r.koId)).toHaveLength(0);
    expect(await proposalsOf(r.koId)).toBe(0);

    const direct = await refusal(computeSeedProposal(r.auth, r.koId));
    expect(direct?.status).toBe(422);
    expect(direct?.code).toBe("SCHEDULE_LOCKED");
    expect(await matchesOf(r.koId)).toHaveLength(0);
    expect(await proposalsOf(r.koId)).toBe(0);

    await lock(r.divisionId, false);
    expect((await computeSeedProposal(r.auth, r.koId)).status).toBe("draft");
    expect(await matchesOf(r.koId)).toHaveLength(3);

    // Over matches already there the freeze refuses nothing: a draft seats nobody and writes no match.
    await lock(r.divisionId, true);
    expect((await computeSeedProposal(r.auth, r.koId)).status).toBe("draft");
    expect(await matchesOf(r.koId)).toHaveLength(3);
  });

  it("matches drawn under other rules refuse SEEDING_SLOTS_MISMATCH", async () => {
    // The final is drawn for the top two; the rule then changes to the top four, so two qualifiers have no seat.
    const r = await leagueToKnockout(4, 2);
    await generateStageFixtures(r.auth, r.koId);
    await decideBySeed(r.auth, r.leagueId);
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,to}', '4') where id = ${r.koId}`;

    const completed = await refusal(completeStage(r.auth, r.leagueId));
    expect(completed?.extra?.cause).toBe("SEEDING_SLOTS_MISMATCH");
    const direct = await refusal(computeSeedProposal(r.auth, r.koId));
    expect(direct?.status).toBe(422);
    expect(direct?.code).toBe("SEEDING_SLOTS_MISMATCH");
    expect(await matchesOf(r.koId), "never a second set of matches").toHaveLength(1);
    expect(await proposalsOf(r.koId)).toBe(0);

    // The same with no seat marked on the match at all: it is still a stage that has matches, so nothing is written over it.
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,to}', '2') where id = ${r.koId}`;
    await sql`update fixtures set home_slot_label = null, away_slot_label = null where stage_id = ${r.koId}`;
    const unmarked = await refusal(computeSeedProposal(r.auth, r.koId));
    expect(unmarked?.code).toBe("SEEDING_SLOTS_MISMATCH");
    expect(await matchesOf(r.koId)).toHaveLength(1);
    const [labels] = await sql<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${r.koId} and (home_slot_label is not null or away_slot_label is not null)`;
    expect(labels!.n, "the refusal changed nothing").toBe(0);
    expect(await getSeedProposal(r.auth, r.koId)).toBeNull();
  });
});
