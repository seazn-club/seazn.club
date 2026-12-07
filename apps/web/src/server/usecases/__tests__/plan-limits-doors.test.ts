// The plan's limits on saved teams (`teams.max`), active competitions (`competitions.max_active`) and divisions per competition
// (`divisions.per_competition.max`), judged at the doors that add one, at the figures the plan catalogue declares.
//
// Every case drives the REAL door (createTeam, commitImport, createCompetition, patchCompetition, createDivision, archiveDivision,
// restoreDivision) against a real Postgres. The figures are read from `plan_entitlements` (`planFiniteInt`, `planInt`) and read back
// through the resolver as a premise (`getLimit`), never typed here; the Event Pass's lift is the rule "the higher figure wins, and no
// figure beats a figure" written out below, not the resolver's own `betterInt`.
//
// The sequences: the cap-th is accepted and the next is refused, a second call after a refusal writes nothing, a removal frees a place
// again, an empty org takes its first. And the organisation that is ALREADY above a figure (it was within it when the figure dropped):
// nothing it holds stops working, and only creating one more is refused.
//
// Single-plan cases say why: the figures differ per plan (Community's are the tight ones, Pro's divisions figure is its own, and
// Pro has no competitions or entrants figure at all), so each door is swept over every plan that states a finite figure for it and
// the NULL plan is its own case. Real Postgres required (skipped without DATABASE_URL).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PaymentRequiredError } from "@/lib/errors";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt, planInt } from "@/lib/__tests__/_plan-catalogue";
import type { AuthCtx } from "@/server/api-v1/auth";
import { frozenCompetitionIds } from "../entitlement-freeze";
import { createCompetition, patchCompetition } from "../competitions";
import { archiveDivision, createDivision, patchDivision, restoreDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { commitImport, createImport } from "../imports";
import { createStages } from "../stages";
import { startDivision } from "../schedule";
import { createTeam, listTeams, setTeamClub } from "../teams";
import { seedOwner } from "./_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;
const TEAMS = "teams.max";
const COMPETITIONS = "competitions.max_active";
const DIVISIONS = "divisions.per_competition.max";

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

// ─── The rig ─────────────────────────────────────────────────────────────────────────────────────────────────

type Plan = "community" | "pro";

/** A fresh organisation on `plan` (the seed owner arrives on Pro). */
async function org(plan: Plan): Promise<AuthCtx> {
  const auth = await seedOwner();
  if (plan === "community") await setOrgPlan(auth.orgId, "community");
  await invalidateOrgEntitlements(auth.orgId);
  return auth;
}

/** `limit` as a premise: the figure the catalogue states for the plan IS what the resolver reads for the org. Returned for the case. */
async function figure(auth: AuthCtx, plan: Plan, key: string, competitionId?: string): Promise<number> {
  const stated = await planFiniteInt(sql, plan, key);
  expect(await getLimit(auth.orgId, key, competitionId), `premise: ${plan} reads back its ${key}`).toBe(stated);
  return stated;
}

/** The feature a door refused with, or null when it accepted. Any other failure is the test's, not an answer. */
async function refusedWith(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    if (err instanceof PaymentRequiredError) return err.featureKey;
    throw err;
  }
}

async function staffOverride(auth: AuthCtx, key: string, value: number | null): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
    values (${auth.orgId}, ${key}, ${value}, 'test - plan limits doors')`;
  await invalidateOrgEntitlements(auth.orgId);
}
async function dropOverride(auth: AuthCtx, key: string): Promise<void> {
  await sql`delete from org_entitlement_overrides where org_id = ${auth.orgId} and feature_key = ${key}`;
  await invalidateOrgEntitlements(auth.orgId);
}

/** The better of two per-competition figures, from the rule: a higher number wins and "no figure" (null, unlimited) beats every number. */
const better = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(a, b));

// ─── Teams ───────────────────────────────────────────────────────────────────────────────────────────────────

const teamsOf = async (orgId: string): Promise<number> => (await sql<{ n: number }[]>`select count(*)::int as n from teams where org_id = ${orgId}`)[0]!.n;
async function seedTeams(orgId: string, n: number): Promise<string[]> {
  if (n <= 0) return [];
  const rows = await sql<{ id: string }[]>`
    insert into teams (org_id, name) select ${orgId}, 'Seed ' || g from generate_series(1, ${n}) g returning id`;
  return rows.map((r) => r.id);
}

describe.skipIf(!HAS_DB)("teams: createTeam at the plan's saved-teams figure", () => {
  it("an empty organisation takes its first; the cap-th is accepted and the next is refused, naming teams.max, on every plan with a figure", async () => {
    const figures: number[] = [];
    for (const plan of ["community", "pro"] as const) {
      const auth = await org(plan);
      const cap = await figure(auth, plan, TEAMS);
      figures.push(cap);
      expect(cap, `${plan}: premise - a figure a loop can reach`).toBeGreaterThan(1);
      expect(await refusedWith(() => createTeam(auth, { name: "First" })), `${plan}: the empty case - the first team`).toBeNull();
      await seedTeams(auth.orgId, cap - 2);
      expect(await teamsOf(auth.orgId), `${plan}: premise - one place left`).toBe(cap - 1);
      expect(await refusedWith(() => createTeam(auth, { name: "Cap-th" })), `${plan}: the cap-th team`).toBeNull();
      expect(await teamsOf(auth.orgId)).toBe(cap);
      expect(await refusedWith(() => createTeam(auth, { name: "Over" })), `${plan}: one past the figure`).toBe(TEAMS);
      expect(await refusedWith(() => createTeam(auth, { name: "Over again" })), `${plan}: a second call is refused the same`).toBe(TEAMS);
      expect(await teamsOf(auth.orgId), `${plan}: neither refused team was written`).toBe(cap);
    }
    expect(new Set(figures).size, "anti-vacuity: the two plans state different figures, so a swapped plan is seen").toBe(2);
    expect(figures.length, "plans driven").toBe(2);
  }, 120_000);

  it("a removed team frees its place again (a second call after a removal)", async () => {
    const auth = await org("community");
    const cap = await figure(auth, "community", TEAMS);
    const ids = await seedTeams(auth.orgId, cap);
    expect(await refusedWith(() => createTeam(auth, { name: "Over" })), "premise: full").toBe(TEAMS);
    await sql`delete from teams where id = ${ids[0]!}`;
    expect(await refusedWith(() => createTeam(auth, { name: "Taker" })), "the freed place").toBeNull();
    expect(await refusedWith(() => createTeam(auth, { name: "Over again" })), "and full again").toBe(TEAMS);
    expect(await teamsOf(auth.orgId)).toBe(cap);
  });

  it("an organisation already above the figure keeps every team, can still edit them, and is only refused one more; removals bring it back under", async () => {
    const auth = await org("community");
    const cap = await figure(auth, "community", TEAMS);
    const above = 4;
    const ids = await seedTeams(auth.orgId, cap + above);
    expect(await teamsOf(auth.orgId), "premise: above the figure").toBe(cap + above);
    expect((await listTeams(auth)).length, "every team is still listed").toBe(cap + above);
    await expect(setTeamClub(auth, ids[0]!, null), "an existing team still edits").resolves.toMatchObject({ id: ids[0] });
    expect(await refusedWith(() => createTeam(auth, { name: "One more" })), "only creating one more is refused").toBe(TEAMS);
    for (const id of ids.slice(0, above)) await sql`delete from teams where id = ${id}`;
    expect(await teamsOf(auth.orgId), "premise: back at the figure").toBe(cap);
    expect(await refusedWith(() => createTeam(auth, { name: "At the figure" })), "at the figure the next is still refused").toBe(TEAMS);
    await sql`delete from teams where id = ${ids[above]!}`;
    expect(await refusedWith(() => createTeam(auth, { name: "Under the figure" })), "one under it takes one").toBeNull();
  }, 120_000);

  /** A team import: the file's own teams are the new ones (no division named, so no entrant is made). */
  const teamsCsv = (n: number, prefix: string): { filename: string; contentType: string; buffer: Buffer } => ({
    filename: "teams.csv",
    contentType: "text/csv",
    buffer: Buffer.from(
      ["Club,Team,Player,DOB,Number,Position,Captain", ...Array.from({ length: n }, (_, i) => `${prefix} Club ${i + 1},${prefix} Team ${i + 1},${prefix} Player ${i + 1},2014-01-0${(i % 8) + 1},${i + 1},,y`)].join("\r\n"),
      "utf8",
    ),
  });

  it("the import counts its new teams against the same figure: one that fits is committed, two past the figure are refused and nothing is written", async () => {
    const auth = await org("community");
    const cap = await figure(auth, "community", TEAMS);
    await seedTeams(auth.orgId, cap - 1);
    const tooMany = await createImport(auth, teamsCsv(2, "Over"));
    expect(tooMany.plan.issues, "premise: the file plans cleanly").toEqual([]);
    expect(tooMany.plan.stats.teams, "premise: the file creates two teams").toBe(2);
    expect(await refusedWith(() => commitImport(auth, tooMany.importId, "k-" + randomUUID())), "cap - 1 + 2").toBe(TEAMS);
    expect(await teamsOf(auth.orgId), "nothing was written").toBe(cap - 1);
    const fits = await createImport(auth, teamsCsv(1, "Fits"));
    expect(fits.plan.stats.teams, "premise: the file creates one team").toBe(1);
    expect(await refusedWith(() => commitImport(auth, fits.importId, "k-" + randomUUID())), "cap - 1 + 1").toBeNull();
    expect(await teamsOf(auth.orgId), "the cap-th team landed").toBe(cap);
    const next = await createImport(auth, teamsCsv(1, "Next"));
    expect(await refusedWith(() => commitImport(auth, next.importId, "k-" + randomUUID())), "one past the figure").toBe(TEAMS);
    expect(await teamsOf(auth.orgId)).toBe(cap);
  }, 120_000);
});

// ─── Competitions ────────────────────────────────────────────────────────────────────────────────────────────

const competitionBody = (label: string) =>
  ({ name: `${label} ${randomUUID().slice(0, 6)}`, visibility: "private", branding: {}, starts_on: "2030-11-01", ends_on: "2030-11-02" }) as never;
const mkCompetition = (auth: AuthCtx, label: string) => createCompetition(auth, competitionBody(label));
const statusOf = async (id: string): Promise<string> => (await sql<{ status: string }[]>`select status from competitions where id = ${id}`)[0]!.status;

describe.skipIf(!HAS_DB)("competitions: create and reopen at the plan's active-competitions figure", () => {
  it("the cap-th active competition is accepted and the next is refused, naming competitions.max_active; a second call writes nothing", async () => {
    const auth = await org("community");
    const cap = await figure(auth, "community", COMPETITIONS);
    expect(cap, "premise: a figure a loop can reach").toBeGreaterThan(0);
    for (let i = 1; i <= cap; i++) expect(await refusedWith(() => mkCompetition(auth, `Active ${i}`)), `competition ${i} of ${cap}`).toBeNull();
    expect(await refusedWith(() => mkCompetition(auth, "Over")), "one past the figure").toBe(COMPETITIONS);
    expect(await refusedWith(() => mkCompetition(auth, "Over again")), "a second call is refused the same").toBe(COMPETITIONS);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${auth.orgId}`;
    expect(n, "neither refused competition was written").toBe(cap);
  }, 120_000);

  it("archive one, create another, then reopen the first: the create takes the freed slot and the reopen is refused 402; reopening it once a slot is free works", async () => {
    const auth = await org("community");
    const cap = await figure(auth, "community", COMPETITIONS);
    const made = [];
    for (let i = 1; i <= cap; i++) made.push(await mkCompetition(auth, `Season ${i}`));
    const first = made[0]!;
    await patchCompetition(auth, first.id, { status: "archived" });
    expect(await statusOf(first.id), "premise: archived").toBe("archived");
    expect(await refusedWith(() => mkCompetition(auth, "Replacement")), "the archived one freed its slot: the create").toBeNull();
    // The organiser sees the same 402 a create gets (the paywall names competitions.max_active); the competition stays archived.
    expect(await refusedWith(() => patchCompetition(auth, first.id, { status: "draft" })), "the reopen is the step that is refused").toBe(COMPETITIONS);
    expect(await statusOf(first.id), "a refused reopen changes nothing").toBe("archived");
    expect(await refusedWith(() => patchCompetition(auth, first.id, { status: "draft" })), "a second reopen is refused the same").toBe(COMPETITIONS);
    await patchCompetition(auth, made[1]!.id, { status: "archived" });
    expect(await refusedWith(() => patchCompetition(auth, first.id, { status: "draft" })), "with a slot free again the reopen goes through").toBeNull();
    expect(await statusOf(first.id)).toBe("draft");
  }, 120_000);

  it("a plan with no figure takes more competitions than Community's figure (the unlimited case is its own answer)", async () => {
    const auth = await org("pro");
    expect(await planInt(sql, "pro", COMPETITIONS), "premise: Pro states no competitions figure").toBeNull();
    expect(await getLimit(auth.orgId, COMPETITIONS), "premise: the resolver reads it as unlimited").toBeNull();
    const communityCap = await planFiniteInt(sql, "community", COMPETITIONS);
    for (let i = 1; i <= communityCap + 1; i++) expect(await refusedWith(() => mkCompetition(auth, `Pro ${i}`)), `Pro competition ${i}`).toBeNull();
  }, 120_000);

  it("an organisation already above the figure with its events covered by a staff override: nothing is frozen or read-only, and only one more is refused", async () => {
    // The shape an organisation above a re-cut figure is left in (the figures drop with a staff override at its current usage, so its
    // existing events are untouched): the override is the organisation's figure, the catalogue's figure is the one it was cut from.
    const auth = await org("community");
    const cap = await figure(auth, "community", COMPETITIONS);
    const held = cap + 1;
    await staffOverride(auth, COMPETITIONS, held);
    const made: Awaited<ReturnType<typeof mkCompetition>>[] = [];
    for (let i = 1; i <= held; i++) made.push(await mkCompetition(auth, `Held ${i}`));
    expect(held, "premise: above the catalogue's figure").toBeGreaterThan(cap);
    expect((await frozenCompetitionIds(auth.orgId)).size, "nothing is frozen").toBe(0);
    for (const c of made) {
      await expect(patchCompetition(auth, c.id, { name: "Renamed " + c.id.slice(0, 4) }), `${c.slug}: still editable`).resolves.toMatchObject({ id: c.id });
    }
    expect(await refusedWith(() => mkCompetition(auth, "One more")), "only creating one more is refused").toBe(COMPETITIONS);
    await patchCompetition(auth, made[0]!.id, { status: "archived" });
    expect(await refusedWith(() => mkCompetition(auth, "Taker")), "an archived one frees its slot").toBeNull();
    expect(await refusedWith(() => patchCompetition(auth, made[0]!.id, { status: "draft" })), "and its reopen takes one, refused at the figure").toBe(COMPETITIONS);
  }, 180_000);
});

// ─── Divisions ───────────────────────────────────────────────────────────────────────────────────────────────

let divisionSeq = 0;
const mkDivision = (auth: AuthCtx, competitionId: string, label = "Div") => {
  divisionSeq += 1;
  return createDivision(auth, competitionId, {
    name: `${label} ${divisionSeq}`,
    slug: `${label.toLowerCase()}-${divisionSeq}-${randomUUID().slice(0, 4)}`,
    sport_key: "football",
    variant_key: "11-a-side",
    config: {},
  } as never);
};
const liveDivisionCount = async (competitionId: string): Promise<number> =>
  (await sql<{ n: number }[]>`select count(*)::int as n from divisions where competition_id = ${competitionId} and archived_at is null`)[0]!.n;
const buyPass = async (auth: AuthCtx, competitionId: string): Promise<void> => {
  await sql`insert into competition_passes (competition_id, org_id) values (${competitionId}, ${auth.orgId})`;
  await invalidateOrgEntitlements(auth.orgId);
};

describe.skipIf(!HAS_DB)("divisions: create, archive and restore at the plan's divisions-per-competition figure", () => {
  it("the cap-th division is accepted and the next is refused, naming divisions.per_competition.max, on Community and on Pro", async () => {
    const figures: number[] = [];
    for (const plan of ["community", "pro"] as const) {
      const auth = await org(plan);
      const competition = await mkCompetition(auth, `${plan} divisions`);
      const cap = await figure(auth, plan, DIVISIONS, competition.id);
      figures.push(cap);
      expect(await refusedWith(() => mkDivision(auth, competition.id)), `${plan}: the empty case - the first division`).toBeNull();
      for (let i = 2; i <= cap; i++) await mkDivision(auth, competition.id);
      expect(await liveDivisionCount(competition.id), `${plan}: premise - at the figure`).toBe(cap);
      expect(await refusedWith(() => mkDivision(auth, competition.id)), `${plan}: one past the figure`).toBe(DIVISIONS);
      expect(await refusedWith(() => mkDivision(auth, competition.id)), `${plan}: a second call is refused the same`).toBe(DIVISIONS);
      expect(await liveDivisionCount(competition.id), `${plan}: neither refused division was written`).toBe(cap);
    }
    expect(new Set(figures).size, "anti-vacuity: the two plans state different figures, so a swapped plan is seen").toBe(2);
  }, 240_000);

  it("an unplayed division archived frees its slot, and restoring it into a full competition is refused like a create", async () => {
    const auth = await org("community");
    const competition = await mkCompetition(auth, "archive");
    const cap = await figure(auth, "community", DIVISIONS, competition.id);
    const made: Awaited<ReturnType<typeof mkDivision>>[] = [];
    for (let i = 1; i <= cap; i++) made.push(await mkDivision(auth, competition.id));
    await archiveDivision(auth, made[0]!.id);
    expect(await refusedWith(() => mkDivision(auth, competition.id)), "the archived one freed its slot").toBeNull();
    expect(await refusedWith(() => restoreDivision(auth, made[0]!.id)), "its restore is a create: refused at the figure").toBe(DIVISIONS);
    await archiveDivision(auth, made[1]!.id);
    expect(await refusedWith(() => restoreDivision(auth, made[0]!.id)), "with a slot free again the restore goes through").toBeNull();
  }, 240_000);

  it("an Event Pass lifts the figure for ITS competition only, to the better of the plan's figure and the pass's (Community and Pro)", async () => {
    let checked = 0;
    for (const plan of ["community", "pro"] as const) {
      const auth = await org(plan);
      const passed = await mkCompetition(auth, `${plan} passed`);
      const plain = await mkCompetition(auth, `${plan} plain`);
      await buyPass(auth, passed.id);
      const planCap = await planFiniteInt(sql, plan, DIVISIONS);
      const passCap = await planInt(sql, "event_pass", DIVISIONS);
      const want = better(planCap, passCap);
      expect(want, `${plan}: premise - the pass states a finite figure above the plan's`).toBeGreaterThan(planCap);
      expect(await getLimit(auth.orgId, DIVISIONS, passed.id), `${plan}: the passed competition reads the better figure`).toBe(want);
      expect(await getLimit(auth.orgId, DIVISIONS, plain.id), `${plan}: a sibling without a pass keeps the plan's`).toBe(planCap);
      // Drive the doors at the boundary of each.
      for (let i = 1; i <= want!; i++) await mkDivision(auth, passed.id);
      expect(await refusedWith(() => mkDivision(auth, passed.id)), `${plan}: the passed competition refuses its ${want! + 1}th`).toBe(DIVISIONS);
      for (let i = 1; i <= planCap; i++) await mkDivision(auth, plain.id);
      expect(await refusedWith(() => mkDivision(auth, plain.id)), `${plan}: the sibling refuses its ${planCap + 1}th`).toBe(DIVISIONS);
      checked += 1;
    }
    expect(checked, "plans driven").toBe(2);
  }, 300_000);

  it("a competition already above the figure keeps playing: entrants join, it starts, a late entry is taken, and only a new division is refused", async () => {
    // Pro's figure was 20 before the re-cut and is 15 now: the organisation is left with more divisions than the figure.
    const auth = await org("pro");
    const competition = await mkCompetition(auth, "above");
    const cap = await figure(auth, "pro", DIVISIONS, competition.id);
    const held = cap + 3;
    await staffOverride(auth, DIVISIONS, held);
    const made = [];
    for (let i = 1; i <= held; i++) made.push(await mkDivision(auth, competition.id));
    await dropOverride(auth, DIVISIONS);
    expect(await getLimit(auth.orgId, DIVISIONS, competition.id), "premise: the figure is back to the catalogue's").toBe(cap);
    expect(await liveDivisionCount(competition.id), "premise: above the figure").toBe(held);

    const playing = made[0]!;
    const team = (n: string) => ({ kind: "team", display_name: n, members: [] }) as never;
    await createEntrants(auth, playing.id, [team("Reds"), team("Blues"), team("Greens")]);
    await createStages(auth, playing.id, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null });
    await startDivision(auth, playing.id);
    expect((await sql<{ status: string }[]>`select status from divisions where id = ${playing.id}`)[0]!.status, "it started").toBe("active");
    await expect(createEntrants(auth, playing.id, [team("Latecomers")]), "a late entry into the started division").resolves.toHaveLength(1);
    await expect(patchDivision(auth, made[1]!.id, { name: "Renamed" }), "another division still edits").resolves.toMatchObject({ id: made[1]!.id });

    expect(await refusedWith(() => mkDivision(auth, competition.id)), "only a new division is refused").toBe(DIVISIONS);
    for (const d of made.slice(1, 1 + 4)) await archiveDivision(auth, d.id);
    expect(await liveDivisionCount(competition.id), "premise: four archived, one under the figure").toBe(held - 4);
    expect(await refusedWith(() => mkDivision(auth, competition.id)), "one under the figure takes one").toBeNull();
    expect(await refusedWith(() => mkDivision(auth, competition.id)), "and then the figure holds").toBe(DIVISIONS);
  }, 300_000);
});
