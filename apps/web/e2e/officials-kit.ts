// Matches for officials to be on: what the Directory's Officials list and an official's page say about somebody's next assignment.
import type { APIRequestContext } from "@playwright/test";
import { addEntrantsViaApi, apiJson, createStageAndGenerate, withDb } from "./helpers";

/** A league of three in the signed-in organisation, with `officialName` on each of its three matches. They are a week off, an hour apart. */
export async function seedOfficiatedLeague(
  request: APIRequestContext,
  orgId: string,
  officialName: string,
  competition = "Winter League",
): Promise<{ competition: string; compSlug: string; divSlug: string; matches: number }> {
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: competition, visibility: "public" });
  if (!comp.data) throw new Error(`seedOfficiatedLeague: competition -> ${comp.status} ${JSON.stringify(comp.error)}`);
  const div = await apiJson<{ id: string; slug: string }>(request, `/api/v1/competitions/${comp.data.id}/divisions`, "POST", {
    name: "Open singles", sport_key: "generic", variant_key: "score",
  });
  if (!div.data) throw new Error(`seedOfficiatedLeague: division -> ${div.status} ${JSON.stringify(div.error)}`);
  const entrants = await addEntrantsViaApi(request, div.data.id, ["Ada", "Bo", "Cy"]);
  const { fixtureIds } = await createStageAndGenerate(request, div.data.id);
  if (entrants.ids.length !== 3 || fixtureIds.length !== 3) throw new Error(`seedOfficiatedLeague: ${entrants.ids.length} entrants made ${fixtureIds.length} matches`);
  await withDb(async (sql) => {
    for (const [i, id] of fixtureIds.entries()) {
      await sql`update fixtures set scheduled_at = now() + interval '7 days' + ${i} * interval '1 hour' where id = ${id}`;
      const placed = await sql`
        insert into fixture_officials (fixture_id, official_id, org_id, role_key, response)
        select ${id}, id, org_id, 'referee', 'accepted' from officials where org_id = ${orgId} and display_name = ${officialName}`;
      if (placed.count !== 1) throw new Error(`seedOfficiatedLeague: ${placed.count} officials called "${officialName}"`);
    }
  });
  return { competition, compSlug: comp.data.slug, divSlug: div.data.slug, matches: fixtureIds.length };
}
