// Shared by the Champions panel's two browser specs: `e2e/hub-champions.spec.ts` (desktop, one viewport set inside each test) and
// `e2e/mobile/hub-champions.spec.ts` (the seven width projects). One seeding through the product's own API and one set of page handles, so the
// two files cannot drift on how a decided competition is built or how the Overview is opened. Not a spec (no `.spec.ts` suffix): no project selects it.
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { TAG, apiJson, addEntrantsViaApi, createStageAndGenerate, scoreFixture } from "../helpers";

/** How long a bracket round may take to fill after the round before it is scored (a winner advances through the engine, not the request). */
export const FILL_POLL_MS = 20_000;

// ---------------------------------------------------------------------------
// The document's shapes, as far as this file reads them
// ---------------------------------------------------------------------------

export interface FixtureRow {
  id: string;
  round_no: number;
  seq_in_round: number;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  third_place?: boolean;
}
export interface HubDoc {
  tabs: string[];
  divisions: { slug: string; title?: { kind: string } }[];
  matches: { fixtureId: string; bucket: string; scheduledAt: string | null }[];
}
export interface Seeded {
  compSlug: string;
  divisionSlugs: string[];
  doc: HubDoc;
  /** Who the organiser's own rows say won, and whom they beat, per decided division slug. */
  champion: Record<string, { name: string; beaten?: string }>;
}

// ---------------------------------------------------------------------------
// Seeding, through the real API
// ---------------------------------------------------------------------------

export async function publicCompetition(request: APIRequestContext, label: string) {
  const res = await apiJson<{ id: string; slug: string; visibility: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `${label} ${TAG}-${Math.random().toString(36).slice(2, 6)}`,
    visibility: "public",
  });
  expect(res.status, JSON.stringify(res.error)).toBe(201);
  // A create over the public-dashboard cap degrades to private with a 201, and a private competition 404s off /live/*.
  expect(res.data!.visibility).toBe("public");
  return res.data!;
}

export async function genericDivision(request: APIRequestContext, competitionId: string, name: string) {
  const created = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name,
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(created.status, JSON.stringify(created.error)).toBe(201);
  const read = await apiJson<{ id: string; slug: string }>(request, `/api/v1/divisions/${created.data!.id}`);
  expect(read.status).toBe(200);
  return read.data!;
}

export async function divisionFixtures(request: APIRequestContext, divisionId: string) {
  const res = await apiJson<FixtureRow[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

export async function entrantNames(request: APIRequestContext, divisionId: string) {
  const res = await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return new Map(res.data!.map((e) => [e.id, e.display_name] as const));
}

/** A single-elimination stage's rounds in bracket order, each in seq order, third-place match left out. */
export function bracketRounds(rows: readonly FixtureRow[]): FixtureRow[][] {
  const byRound = new Map<number, FixtureRow[]>();
  for (const row of rows) {
    if (row.third_place === true) continue;
    byRound.set(row.round_no, [...(byRound.get(row.round_no) ?? []), row]);
  }
  return [...byRound.entries()].sort(([a], [b]) => a - b).map(([, round]) => round.sort((a, b) => a.seq_in_round - b.seq_in_round));
}

/** Score the first `scored[r]` fixtures of each round r, the HOME side winning 2-1. Round r+1 fills from round r's winners. */
export async function playRounds(request: APIRequestContext, divisionId: string, scored: readonly number[]) {
  for (const [r, count] of scored.entries()) {
    let targets: FixtureRow[] = [];
    await expect
      .poll(
        async () => {
          targets = (bracketRounds(await divisionFixtures(request, divisionId))[r] ?? []).slice(0, count);
          return targets.length === count && targets.every((f) => f.home_entrant_id !== null && f.away_entrant_id !== null);
        },
        { timeout: FILL_POLL_MS, message: `round ${r} never filled ${count} fixtures` },
      )
      .toBe(true);
    for (const fixture of targets) await scoreFixture(request, fixture.id, 2, 1);
  }
}

/** A 4-entrant knockout, played as far as `scored` says; returns who won the final if it was played. `entrants` names the four (default: `${name} 01..04`). */
export async function knockoutDivision(
  request: APIRequestContext,
  competitionId: string,
  name: string,
  scored: readonly number[],
  entrants?: readonly string[],
) {
  const division = await genericDivision(request, competitionId, name);
  if (entrants !== undefined) expect(entrants, "a knockout here is a 4-entrant draw").toHaveLength(4);
  const added = await addEntrantsViaApi(
    request,
    division.id,
    entrants !== undefined ? [...entrants] : Array.from({ length: 4 }, (_, i) => `${name} ${String(i + 1).padStart(2, "0")}`),
  );
  expect(added.ids).toHaveLength(4);
  const { fixtureIds } = await createStageAndGenerate(request, division.id, { kind: "knockout", name: "Cup" });
  expect(fixtureIds.length).toBeGreaterThan(0);
  const started = await apiJson(request, `/api/v1/divisions/${division.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  await playRounds(request, division.id, scored);
  if (scored.length < 2) return { division, result: undefined };
  const rounds = bracketRounds(await divisionFixtures(request, division.id));
  const final = rounds[rounds.length - 1]![0]!;
  const names = await entrantNames(request, division.id);
  return {
    division,
    result: { name: names.get(final.home_entrant_id!)!, beaten: names.get(final.away_entrant_id!)! },
  };
}

/** A 3-entrant league, every line played so that the SECOND entrant wins both of its matches (the sole rank 1, whatever the draw's seat order). */
export async function leagueDivision(request: APIRequestContext, competitionId: string, name: string) {
  const division = await genericDivision(request, competitionId, name);
  const added = await addEntrantsViaApi(request, division.id, [1, 2, 3].map((i) => `${name} ${String(i).padStart(2, "0")}`));
  expect(added.ids).toHaveLength(3);
  const { fixtureIds } = await createStageAndGenerate(request, division.id, { kind: "league", name: "League" });
  expect(fixtureIds).toHaveLength(3);
  const started = await apiJson(request, `/api/v1/divisions/${division.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  const winner = added.ids[1]!;
  for (const fixture of await divisionFixtures(request, division.id)) {
    // p1 is the home side: the winner takes whichever seat it was drawn into.
    await scoreFixture(request, fixture.id, fixture.away_entrant_id === winner ? 1 : 2, fixture.away_entrant_id === winner ? 2 : 1);
  }
  const names = await entrantNames(request, division.id);
  return { division, result: { name: names.get(winner)! } };
}

export async function hubDoc(request: APIRequestContext, orgSlug: string, compSlug: string) {
  const res = await apiJson<HubDoc>(request, `/api/v1/public/orgs/${orgSlug}/competitions/${compSlug}/hub`);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

export async function activeOrgSlug(request: APIRequestContext) {
  const orgs = await apiJson<{ id: string; slug: string }[]>(request, "/api/orgs");
  const active = (await request.storageState()).cookies.find((c) => c.name === "seazn_org")?.value;
  const org = orgs.data?.find((o) => o.id === active) ?? orgs.data?.[0];
  if (!org) throw new Error("no org for the e2e session");
  return org.slug;
}

// ---------------------------------------------------------------------------
// Page handles
// ---------------------------------------------------------------------------

export const hubUrl = (orgSlug: string, seeded: Seeded, query = "") => `/live/${orgSlug}/${seeded.compSlug}${query}`;

/** The Overview is the first tab, but the panel mounts only after the client has read `?tab=` - the first paint is the document's first tab. */
export async function openOverview(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByTestId("mh-overview")).toBeVisible();
}

export const rowOf = (page: Page, slug: string) => page.getByTestId(`mh-champions-row-${slug}`);
