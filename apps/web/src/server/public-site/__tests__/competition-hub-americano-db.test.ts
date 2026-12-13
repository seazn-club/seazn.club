// #239: "find your team" in an americano. The draw seats individuals through pairs it mints (`pairEntrantsFor`), so a player's
// matches name a PAIR, never the player. Driven through the real generator (Generate on real persons) and the real hub build, then
// the consumers: the search options, the suggestions, the Matches tab and the `?entrant=` read. Expected ids are read off the
// stored fixtures' members, never off the code under test. Real Postgres required; skipped without DATABASE_URL.
// Single sport (generic) on purpose: one generator mints the pairs for every sport that plays an americano.
import { afterAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { sql } from "@/lib/db";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { GENERIC_CONFIG, seedOrg } from "@/server/usecases/__tests__/_seed";
import { truthRig } from "@/server/usecases/__tests__/_americano-truth-rig";
import { MatchesTab } from "@/components/public-site/matches-hub/matches-tab";
import enPublic from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { hubEntrantMatches } from "@/lib/hub-round-paging";
import { teamOptions } from "@/lib/hub-team-filter";
import { teamSuggestions } from "@/lib/team-suggestions";
import { loadCompetitionHub } from "../competition-hub";
import { CompetitionHubDoc } from "../competition-hub-schema";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const NAMES = ["Alice", "Bob", "Cara", "Dev", "Eve", "Finn", "Gail", "Hugo"];

/** Eight players, each one person, on a public americano. `team`: entered as one-person teams, which the draw also seats. */
async function rig(kind: "individual" | "team") {
  const r = await truthRig({ players: NAMES.length, generate: false, start: false, kind });
  for (const [i, name] of NAMES.entries()) {
    await sql`update persons set full_name = ${name} where id = ${r.persons[i]!}`;
    await sql`update entrants set display_name = ${name} where id = ${r.ids[i]!}`;
  }
  await generateStageFixtures(r.auth, r.stageId);
  await sql`update competitions set visibility = 'public' where id = ${r.competitionId}`;
  const [slugs] = await sql<{ org: string; comp: string; division: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as division from competitions c
    join organizations o on o.id = c.org_id join divisions d on d.id = ${r.divisionId} where c.id = ${r.competitionId}`;
  const doc = CompetitionHubDoc.parse(await loadCompetitionHub(slugs!.org, slugs!.comp, new Date(), { uncached: true }));
  return { r, doc, divisionSlug: slugs!.division };
}

async function hubOf(competitionId: string) {
  await sql`update competitions set visibility = 'public' where id = ${competitionId}`;
  const [slugs] = await sql<{ org: string; comp: string }[]>`
    select o.slug as org, c.slug as comp from competitions c join organizations o on o.id = c.org_id where c.id = ${competitionId}`;
  return CompetitionHubDoc.parse(await loadCompetitionHub(slugs!.org, slugs!.comp, new Date(), { uncached: true }));
}

/** The stored matches this person plays, whoever they sit with. */
async function playedBy(stageId: string, personId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select f.id from fixtures f
    where f.stage_id = ${stageId}
      and exists (select 1 from entrant_members em where em.entrant_id in (f.home_entrant_id, f.away_entrant_id) and em.person_id = ${personId})`;
  return rows.map((x) => x.id).sort();
}

describe.runIf(HAS_DB)("an americano's players in the public hub", () => {
  it.each(["individual", "team"] as const)("entered as %s: each player is one pick and finds every match they play", async (kind) => {
    const { r, doc, divisionSlug } = await rig(kind);
    const minted = (await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and session_pair`).map((x) => x.id);
    expect(minted.length, "premise: the draw minted pairs").toBeGreaterThan(0);
    const sides = new Set(doc.matches.flatMap((x) => x.header.sides.map((s) => s.entrantId)));
    expect(r.ids.filter((id) => sides.has(id)), "premise: no match seats a player directly").toEqual([]);

    const options = teamOptions(doc.teams, null);
    expect(options.map((o) => o.entrantId).sort()).toEqual([...r.ids].sort());
    const suggested = teamSuggestions(Object.fromEntries(options.map((o) => [o.entrantId, o.label])), "Alice");
    expect(suggested.map((s) => s.id), "'Alice' picks Alice").toEqual([r.ids[0]]);

    let checked = 0;
    for (const [i, id] of r.ids.entries()) {
      const expected = await playedBy(r.stageId, r.persons[i]!);
      expect(expected.length, `premise: ${NAMES[i]} plays`).toBeGreaterThan(0);
      expect(hubEntrantMatches(doc, divisionSlug, id).map((x) => x.fixtureId).sort(), NAMES[i]).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(NAMES.length);

    // The tab itself, on the same document.
    const alice = await playedBy(r.stageId, r.persons[0]!);
    expect(doc.matches.length, "premise: she does not play them all").toBeGreaterThan(alice.length);
    const html = renderToStaticMarkup(createElement(MatchesTab, { doc, dict: enPublic as Dict, locale: "en", now: Date.now(), initialTeam: r.ids[0]!, initialFilter: "upcoming" }));
    expect(doc.matches.filter((x) => html.includes(`data-testid="mh-match-${x.fixtureId}"`)).map((x) => x.fixtureId).sort()).toEqual(alice);

    // Ids only, and only ids the document already carries.
    const carried = new Set([...doc.teams.map((t) => t.entrantId), ...sides]);
    const linked = doc.teams.flatMap((t) => t.pairIds ?? []);
    expect(linked.length, "anti-vacuity").toBeGreaterThan(0);
    expect(linked.filter((id) => !carried.has(id))).toEqual([]);
    // A pair is not a player of itself: only the players' cards are linked, and only to minted pairs.
    expect(doc.teams.filter((t) => t.sessionPair === true && t.pairIds !== undefined)).toEqual([]);
    expect(linked.filter((id) => !minted.includes(id))).toEqual([]);
  });

});

// The other side of the same read: a pair somebody ENTERED is theirs to search for, and is nobody's session pair.
describe.runIf(HAS_DB)("entered pairs in the public hub", () => {
  it("every entered pair stays a pick; none is called a session pair or linked to one", async () => {
    const { auth } = await seedOrg("pro");
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Pairs open", visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Doubles", slug: "doubles", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG } as never);
    const persons: string[] = [];
    for (const name of NAMES) {
      const [p] = await sql<{ id: string }[]>`insert into persons (org_id, full_name, consent) values (${auth.orgId}, ${name}, ${sql.json({})}) returning id`;
      persons.push(p!.id);
    }
    const pairs = await createEntrants(
      auth,
      division.id,
      [0, 2, 4, 6].map((i, n) => ({
        kind: "pair" as const,
        display_name: `${NAMES[i]} / ${NAMES[i + 1]}`,
        seed: n + 1,
        members: [persons[i]!, persons[i + 1]!].map((person_id) => ({ person_id, is_captain: false, roles: [] })),
      })),
    );
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league" as never, name: "League", config: {} });
    await generateStageFixtures(auth, stage!.id);

    const doc = await hubOf(comp.id);
    expect(doc.teams.map((t) => t.kind), "premise: four pairs on the page").toEqual(["pair", "pair", "pair", "pair"]);
    expect(doc.teams.filter((t) => t.sessionPair !== undefined || t.pairIds !== undefined)).toEqual([]);
    expect(teamOptions(doc.teams, null).map((o) => o.entrantId).sort()).toEqual(pairs.map((e) => e.id).sort());
  });
});
