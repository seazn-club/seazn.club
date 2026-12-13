// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, call, check, signIn, tag, v1, v1data } from "../harness.ts";

/**
 * #239 (2026-12-13): "find your team" on the public event page. In a big division the tab reads a team's matches from every
 * round through `[divisionSlug]/hub-rounds?entrant=`, out of the cached hub document. Smoke because that route sits outside
 * /api/v1 and this is the only gate a PR gets automatically. A 4-team league: the team's 3 matches come back and the other
 * 3 do not, and a request naming neither a round nor a team is refused.
 *
 * Own free org: a community org may publish one public competition, which is all this needs.
 */
export async function hubTeamSearchSuite(): Promise<void> {
  const free = newSession();
  const ver = await signIn(free, `delivered+teamsearch_${tag}@resend.dev`);
  const orgs = (await call(free, "/api/orgs")) as { id: string; slug: string }[];
  const org = orgs.find((o) => o.id === ver.org_id)!;

  const comp = v1data<{ id: string; slug: string }>(
    await v1(free, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Team Search ${tag}`, visibility: "public" }),
  );
  const div = v1data<{ id: string; slug: string }>(
    await v1(free, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name: "Open", sport_key: "generic", variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    }),
  );
  const entrants = v1data<{ id: string }[]>(
    await v1(free, `/api/v1/divisions/${div.id}/entrants`, "POST", [1, 2, 3, 4].map((seed) => (
      { kind: "individual", display_name: `Search Player ${seed} ${tag}`, seed }
    ))),
  );
  const stage = v1data<{ id: string }>(
    await v1(free, `/api/v1/divisions/${div.id}/stages`, "POST", { seq: 1, kind: "league", name: "L", config: {} }),
  );
  const fixtures = v1data<{ fixtures: { id: string; home_entrant_id: string | null; away_entrant_id: string | null }[] }>(
    await v1(free, `/api/v1/stages/${stage.id}/generate`, "POST"),
  ).fixtures;

  const team = entrants[0].id;
  const playsIn = (f: (typeof fixtures)[number]) => f.home_entrant_id === team || f.away_entrant_id === team;
  const mine = fixtures.filter(playsIn).map((f) => f.id).sort();
  const theirs = fixtures.filter((f) => !playsIn(f)).map((f) => f.id);
  check(`team search: the team plays 3 of the 6 matches (${mine.length}, ${theirs.length})`, mine.length === 3 && theirs.length === 3);

  const path = `/live/${org.slug}/${comp.slug}/${div.slug}/hub-rounds`;
  const found = await v1(newSession(), `${path}?entrant=${team}`);
  const ids = (v1data<{ fixtureId: string }[] | undefined>(found) ?? []).map((m) => m.fixtureId).sort();
  check(
    `team search: the anonymous read answers 200 with exactly the team's matches (${found.status}, ${ids.length})`,
    found.status === 200 && JSON.stringify(ids) === JSON.stringify(mine),
  );
  check("team search: none of the other matches come with them", ids.length > 0 && theirs.every((id) => !ids.includes(id)));

  const neither = await v1(newSession(), path);
  check(`team search: asking for neither a round nor a team is refused (${neither.status})`, neither.status === 400);
}
