// P1 group 3, Task 1 (walkthrough #1, #2): a next stage that draws from a finished one gets its waiting matches written when its
// draft is worked out, so completing the groups needs no separate Generate on the next stage.
//
// Sport: generic, individual entrants - the path under test reads stages, seats and the draw's lines, never a sport rule
// (single-sport by this one reason; the per-sport instantiate sweep is template-instantiate-any.test.ts). The stage graphs
// swept are the catalogue's own, never typed here.
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import enErrors from "@/dictionaries/en/errors.json";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { runAdvance, type AdvanceOffer } from "@/lib/advance-stage";
import { ApiV1Error } from "@/lib/client-v1";
import { completedSeedingFailedText } from "@/lib/completed-seeding-failed";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { POST as seedProposalPOST } from "@/app/api/v1/stages/[id]/seed-proposal/route";
import { addStageProgression, addStageTiming } from "@/components/v2/stages-panel";
import { getTemplate, TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { isAnyDivision, resolveTemplate } from "@/server/templates/resolve";
import type { CompetitionTemplate, TemplateStage } from "@/server/templates/schema";
import { instantiateTemplate } from "../templates";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { completeStage, computeSeedProposal, confirmSeedProposal, createStages, deleteStage, generateStageFixtures, getSeedProposal, rebuildStageFixtures } from "../stages";
import { clearPoolEntrants, createCheckpoint, redoDivision, restoreCheckpoint, undoDivision } from "../history";

vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn().mockResolvedValue(undefined) }));
// The one seam mocked for the route cases below: who is asking. The route, the body parse, the usecase and the database are real.
const routeAuth = vi.hoisted(() => ({ current: null as null | AuthCtx }));
vi.mock("@/server/api-v1/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: async () => routeAuth.current,
}));

// The one interleaving no timing can force: what runs between a completion committing and its own compute. Null everywhere else.
const computeRace = vi.hoisted(() => ({ before: null as null | (() => Promise<void>) }));
vi.mock("../stages/seed-proposal", async (importOriginal) => {
  const real = await importOriginal<typeof import("../stages/seed-proposal")>();
  return {
    ...real,
    computeSeedProposal: async (...args: Parameters<typeof real.computeSeedProposal>) => {
      const before = computeRace.before;
      computeRace.before = null;
      await before?.();
      return real.computeSeedProposal(...args);
    },
  };
});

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
    // Anti-vacuity: an empty or renamed catalogue must fail, not pass with nothing checked. wc32 joined with its version 2.
    expect(SETUP_NEXT).toContain("wc32");
    expect(checked).toBeGreaterThanOrEqual(5);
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

const liveProposals = (stageId: string) =>
  sql<{ id: string; status: string }[]>`select id, status from stage_seed_proposals where stage_id = ${stageId} order by created_at, id`;

/** What the button's card offers for a source stage with every match played. */
const offerFor = (koId: string, state: AdvanceOffer["state"]): AdvanceOffer => ({
  nextStageId: koId, nextStageName: "Finals", target: "knockout", restorable: true, unfinished: 0, waitingOn: null, state,
});

/** POST /stages/{id}/seed-proposal through the real route. `body` undefined: no body at all (an API caller). */
async function postProposal(auth: AuthCtx, stageId: string, body?: Record<string, unknown>) {
  routeAuth.current = auth;
  const res = await seedProposalPOST(
    new Request(`http://localhost/api/v1/stages/${stageId}/seed-proposal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id: stageId }) },
  );
  const out = (await res.json()) as { data?: { id: string }; error?: { code: string } };
  expect(res.status, JSON.stringify(out)).toBe(201);
  return out.data!.id;
}

/** One press of the start button, with the real usecases behind its two requests. */
const press = (r: { auth: AuthCtx; leagueId: string; koId: string }) =>
  runAdvance(offerFor(r.koId, "finish"), undefined, {
    complete: () => completeStage(r.auth, r.leagueId),
    propose: () => postProposal(r.auth, r.koId, { keep_same_slate: true }),
  });

describe.skipIf(!HAS_DB)("a second press of the start button (review I4)", () => {
  it("on a stage the first press completed but could not draw, it draws: already complete is complete", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    await lock(r.divisionId, true);
    // The first press: the completion stands, the draw is refused by the frozen timetable.
    await expect(press(r)).rejects.toMatchObject({ code: "STAGE_COMPLETED_SEEDING_FAILED" });
    await lock(r.divisionId, false);
    // The second, from the same stale card: the server answers already_complete with no draft.
    await expect(press(r)).resolves.toBe("drawn");
    expect(await matchesOf(r.koId)).toHaveLength(3);
    expect((await liveProposals(r.koId)).map((p) => p.status)).toEqual(["draft"]);
  });

  it("two presses at once both end drawn, with one live draft", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    expect(await Promise.all([press(r), press(r)])).toEqual(["drawn", "drawn"]);
    expect(await matchesOf(r.koId)).toHaveLength(3);
    expect((await liveProposals(r.koId)).filter((p) => p.status === "draft")).toHaveLength(1);
  });

  it("a completion whose own compute lands after another press keeps the draft that press wrote", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    let other = "";
    computeRace.before = async () => {
      // The second press: the stage already reads complete, so it asks for the draft, and it takes the division lock first.
      other = await postProposal(r.auth, r.koId, { keep_same_slate: true });
    };
    const out = await completeStage(r.auth, r.leagueId);
    expect(other, "premise: the other press wrote a draft first").not.toBe("");
    expect(out.seed_proposal?.id).toBe(other);
    expect(await liveProposals(r.koId), "nothing was staled").toEqual([{ id: other, status: "draft" }]);
    expect((await confirmSeedProposal(r.auth, r.koId, { proposalId: other })).filled).toBe(4);
  });

  it("a stale tab's press keeps the draft another organiser is reading; the organiser's Recompute still replaces it", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    const drawn = (await completeStage(r.auth, r.leagueId)).seed_proposal!;
    // The stale tab: loaded before the draft, so its card says "no draft" and it asks for one.
    const outcome = await runAdvance(offerFor(r.koId, "open"), undefined, {
      complete: () => completeStage(r.auth, r.leagueId),
      propose: () => postProposal(r.auth, r.koId, { keep_same_slate: true }),
    });
    expect(outcome).toBe("drawn");
    expect(await liveProposals(r.koId), "the same draft, still live, nothing staled").toEqual([{ id: drawn.id, status: "draft" }]);

    // Recompute sends no flag (and an API caller no body): a new draft, the old one staled.
    const again = await postProposal(r.auth, r.koId);
    expect(again).not.toBe(drawn.id);
    expect((await liveProposals(r.koId)).map((p) => p.status)).toEqual(["stale", "draft"]);
  });
});

const enMsg = (key: MessageKey, vars?: Record<string, string | number>) => t(enUi as unknown as Dict, key, vars);

describe.skipIf(!HAS_DB)("a refusal of the match writer inside a completion says its cause (review m1)", () => {
  it("one qualifier: the cause and its numbers ride the wrap, and the desk says what to change", async () => {
    const r = await leagueToKnockout(4, 2);
    await decideBySeed(r.auth, r.leagueId);
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,to}', '1') where id = ${r.koId}`;
    const refused = await refusal(completeStage(r.auth, r.leagueId));
    expect(refused?.code).toBe("STAGE_COMPLETED_SEEDING_FAILED");
    expect(refused?.extra).toMatchObject({ cause: "STAGE_NOT_READY", reason: "seeded_pool_too_few_qualifiers", qualifiers: 1 });
    const said = completedSeedingFailedText(new ApiV1Error("SERVER ENGLISH", 409, refused!.code!, refused!.extra!), enMsg)!;
    expect(said).toContain(enMsg("schedule.error.tooFewQualifiers", { qualifiers: 1, stranded: 1 }));
    expect(said).not.toContain(enUi["schedule.error.completedSeedingUnknown"]);
  });

  it("a map that names no seat: the writer's seeding code reaches its own sentence", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    await sql`update stages set progression = jsonb_set(progression, '{placement}', '"seeded_map"') || ${sql.json({ map: [{ source: "nobody", slot: 1 }] })}::jsonb where id = ${r.koId}`;
    const refused = await refusal(completeStage(r.auth, r.leagueId));
    expect(refused?.code).toBe("STAGE_COMPLETED_SEEDING_FAILED");
    const cause = String(refused?.extra?.cause ?? "");
    expect(cause, "the engine's own code").toMatch(/^SEEDING_/);
    const sentence = (enErrors as Record<string, string>)[`seeding.${cause}`];
    expect(sentence, `premise: ${cause} has a sentence`).toBeTruthy();
    expect(completedSeedingFailedText(new ApiV1Error("SERVER ENGLISH", 409, refused!.code!, refused!.extra!), enMsg)).toContain(sentence!);
  });
});

describe.skipIf(!HAS_DB)("the remedy the SEEDING_SLOTS_MISMATCH sentence names really works (review I1)", () => {
  it("delete the waiting stage, Add stage again: its matches are drawn waiting, then the card's press and Confirm fill them", async () => {
    const r = await leagueToKnockout(4, 2);
    await generateStageFixtures(r.auth, r.koId);
    await decideBySeed(r.auth, r.leagueId);
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,to}', '4') where id = ${r.koId}`;
    expect((await refusal(completeStage(r.auth, r.leagueId)))?.extra?.cause).toBe("SEEDING_SLOTS_MISMATCH");
    // Rebuild is refused for every stage with seeding rules, which is why the sentence cannot name it.
    expect((await refusal(rebuildStageFixtures(r.auth, r.koId)))?.code).toBe("STAGE_NOT_ROOT");

    await deleteStage(r.auth, r.koId);
    // The form's own body after a league (P1 group 3): setup, so its Generate draws the matches and seats nobody.
    const [ko] = await createStages(r.auth, r.divisionId, { seq: 2, kind: "knockout", name: "Finals", config: {}, progression: addStageProgression(4, addStageTiming("league")) } as never);
    await generateStageFixtures(r.auth, ko!.id);
    const filled = async () => (await matchesOf(ko!.id)).filter((m) => m.home !== null && m.away !== null);
    expect(await matchesOf(ko!.id)).toHaveLength(3);
    expect(await filled()).toHaveLength(0);
    // The finished league's card now offers the start button ("open"), and Confirm seats the draw.
    expect(await runAdvance(offerFor(ko!.id, "open"), undefined, {
      complete: () => completeStage(r.auth, r.leagueId),
      propose: () => postProposal(r.auth, ko!.id, { keep_same_slate: true }),
    })).toBe("drawn");
    const draft = (await getSeedProposal(r.auth, ko!.id))!;
    await confirmSeedProposal(r.auth, ko!.id, { proposalId: draft.id });
    expect(await filled(), "both semi-finals are filled from the table").toHaveLength(2);
  });
});

// Review round 2: a draft names its stage's matches seat by seat. When a history step takes those matches away, the draft it leaves
// behind can never be confirmed and the card sends no request for a live one - so the step withdraws it, and the next press draws
// both again. Every history door deletes through one executor: Undo, Redo, a save-point restore and a pool clear.
describe.skipIf(!HAS_DB)("removing the waiting matches withdraws the draft that names them", () => {
  type Rig = { auth: AuthCtx; divisionId: string; leagueId: string; koId: string };

  /** The card as a reloaded page builds it once the source is complete: its draft's status comes from the page's own read. */
  const pressReloaded = async (r: Rig) =>
    runAdvance(offerFor(r.koId, "open"), (await getSeedProposal(r.auth, r.koId))?.status, {
      complete: () => completeStage(r.auth, r.leagueId),
      propose: () => postProposal(r.auth, r.koId, { keep_same_slate: true }),
    });

  async function confirmDraft(r: Rig) {
    const draft = (await getSeedProposal(r.auth, r.koId))!;
    expect(draft.status).toBe("draft");
    expect((await confirmSeedProposal(r.auth, r.koId, { proposalId: draft.id })).filled, "every qualifier is seated").toBe(4);
    const seated = (await matchesOf(r.koId)).filter((m) => m.home !== null && m.away !== null);
    expect(seated, "both semi-finals hold two players").toHaveLength(2);
  }

  async function pressed() {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    expect(await press(r)).toBe("drawn");
    expect(await matchesOf(r.koId), "premise: the press drew the knockout").toHaveLength(3);
    return r;
  }

  const statuses = async (stageId: string) => (await liveProposals(stageId)).map((p) => p.status);

  it("press, Undo, press, Confirm", async () => {
    const r = await pressed();
    await undoDivision(r.auth, r.divisionId);
    expect(await matchesOf(r.koId), "premise: Undo took the matches away").toHaveLength(0);
    expect(await statuses(r.koId)).toEqual(["stale"]);
    expect(await pressReloaded(r)).toBe("drawn");
    expect(await matchesOf(r.koId)).toHaveLength(3);
    expect(await statuses(r.koId)).toEqual(["stale", "draft"]);
    await confirmDraft(r);
  });

  it("Undo then Redo: the old draft stays withdrawn, and the next press proposes over the redrawn matches without a second set", async () => {
    const r = await pressed();
    const old = (await liveProposals(r.koId))[0]!;
    await undoDivision(r.auth, r.divisionId);
    await redoDivision(r.auth, r.divisionId);
    expect(await matchesOf(r.koId), "premise: Redo drew the matches again").toHaveLength(3);
    expect(await statuses(r.koId)).toEqual(["stale"]);
    expect((await refusal(confirmSeedProposal(r.auth, r.koId, { proposalId: old.id })))?.code).toBe("SEEDING_PROPOSAL_STALE");
    expect(await pressReloaded(r)).toBe("drawn");
    expect(await matchesOf(r.koId), "never a second set").toHaveLength(3);
    await confirmDraft(r);
  });

  it("restoring a save point from before the press", async () => {
    const r = await leagueToKnockout(4, 4);
    await decideBySeed(r.auth, r.leagueId);
    const before = await createCheckpoint(r.auth, r.divisionId, "before the knockout");
    expect(await press(r)).toBe("drawn");
    await restoreCheckpoint(r.auth, r.divisionId, before.id, true);
    expect(await matchesOf(r.koId), "premise: the restore took the matches away").toHaveLength(0);
    expect(await statuses(r.koId)).toEqual(["stale"]);
    expect(await pressReloaded(r)).toBe("drawn");
    await confirmDraft(r);
  });

  it("clearing a super group's pool", async () => {
    const r = await templateRig("super-groups");
    const [first, second] = r.stages;
    await decideBySeed(r.auth, first!.id);
    await completeStage(r.auth, first!.id);
    expect(await statuses(second!.id), "premise: the completion drafted").toEqual(["draft"]);
    const before = await matchesOf(second!.id);
    const out = await clearPoolEntrants(r.auth, before[0]!.pool_id!, true);
    expect(out.removed, "premise: the clear removed that pool's matches").toBeGreaterThan(0);
    expect((await matchesOf(second!.id)).length).toBe(before.length - out.removed);
    expect(await statuses(second!.id)).toEqual(["stale"]);
    // The way back: Undo restores the pool's matches, and the next press proposes over the whole stage again.
    await undoDivision(r.auth, r.divisionId);
    expect((await matchesOf(second!.id)).length, "premise: Undo restored the pool").toBe(before.length);
    expect(await pressReloaded({ auth: r.auth, divisionId: r.divisionId, leagueId: first!.id, koId: second!.id })).toBe("drawn");
    expect(await statuses(second!.id)).toEqual(["stale", "draft"]);
  });

  it("an Undo that removes no match of the stage leaves its draft live", async () => {
    // The guard is about removed matches, not about Undo: a generate on another stage, undone, leaves this draft as it was.
    const r = await pressed();
    await lock(r.divisionId, false);
    const [other] = await createStages(r.auth, r.divisionId, { seq: 3, kind: "league", name: "Friendly", config: {} } as never);
    await generateStageFixtures(r.auth, other!.id);
    expect((await matchesOf(other!.id)).length, "premise: the other stage drew matches").toBeGreaterThan(0);
    await undoDivision(r.auth, r.divisionId);
    expect(await matchesOf(other!.id), "premise: Undo took the other stage's matches").toHaveLength(0);
    expect(await statuses(r.koId)).toEqual(["draft"]);
    expect(await matchesOf(r.koId)).toHaveLength(3);
  });
});

// Review round 3: "delete the stage" is a way out only where Add stage can put it back, so the server says which it is.
describe.skipIf(!HAS_DB)("a mismatch refusal says whether the stage could be added again (review round 3)", () => {
  it("a knockout: yes, on the direct door and inside the completion", async () => {
    const r = await leagueToKnockout(4, 2);
    await generateStageFixtures(r.auth, r.koId);
    await decideBySeed(r.auth, r.leagueId);
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,to}', '4') where id = ${r.koId}`;
    const wrapped = await refusal(completeStage(r.auth, r.leagueId));
    expect(wrapped?.extra).toMatchObject({ cause: "SEEDING_SLOTS_MISMATCH", restorable: true });
    const direct = await refusal(computeSeedProposal(r.auth, r.koId));
    expect([direct?.code, direct?.extra?.restorable]).toEqual(["SEEDING_SLOTS_MISMATCH", true]);
  });

  it("Super groups: no, and the Undo its sentence names gets the organiser to a draft", async () => {
    const r = await templateRig("super-groups");
    const [first, second] = r.stages;
    expect(second!.kind).toBe("group");
    await generateStageFixtures(r.auth, second!.id);
    const drawnBefore = (await matchesOf(second!.id)).length;
    expect(drawnBefore, "premise: the second tier holds its waiting matches").toBeGreaterThan(0);
    await decideBySeed(r.auth, first!.id);
    const [{ n }] = await sql<{ n: number }[]>`
      select (progression->'sources'->0->'take'->0->>'n')::int as n from stages where id = ${second!.id}`;
    expect(n, "premise: a top-n-per-group take").toBeGreaterThan(0);
    await sql`update stages set progression = jsonb_set(progression, '{sources,0,take,0,n}', ${sql.json((n + 1) as never)}) where id = ${second!.id}`;

    const wrapped = await refusal(completeStage(r.auth, first!.id));
    expect(wrapped?.extra).toMatchObject({ cause: "SEEDING_SLOTS_MISMATCH", restorable: false });
    const direct = await refusal(computeSeedProposal(r.auth, second!.id));
    expect([direct?.code, direct?.extra?.restorable]).toEqual(["SEEDING_SLOTS_MISMATCH", false]);

    // What the sentence says: Undo until those matches are gone, then work out the draw again.
    let steps = 0;
    while ((await matchesOf(second!.id)).length > 0 && steps < 5) {
      await undoDivision(r.auth, r.divisionId);
      steps++;
    }
    expect(await matchesOf(second!.id), `matches gone after ${steps} Undo`).toHaveLength(0);
    expect((await computeSeedProposal(r.auth, second!.id)).status).toBe("draft");
    expect((await matchesOf(second!.id)).length, "drawn for the rules as they stand now").toBeGreaterThan(drawnBefore);
  });
});
