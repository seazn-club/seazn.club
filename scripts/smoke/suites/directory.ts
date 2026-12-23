// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { BASE, call, check, cookieHeader, html, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";

/**
 * The Directory (spec docs/superpowers/specs/2026-12-21-directory-redesign-design.md), over real HTTP, once on the free plan and once on Pro: nothing
 * in it is sold. Its landing page answers, a player made through the API is found on the Players list and has a page, one write sets the
 * weekly hours of two courts, and an address from before the sections had pages of their own opens the section it names. Each run is its own
 * owner and sign-in, nothing from SubsetCtx; SMOKE_ONLY=directory runs it alone.
 */
export async function directorySuite(): Promise<void> {
  for (const plan of ["free", "pro"] as const) {
    const label = (what: string) => `directory ${plan}: ${what}`;
    const owner = newSession();
    const { org_id: orgId } = await signIn(owner, `delivered+directory${plan}_${tag}@resend.dev`);
    if (plan === "pro") await setPlan(orgId, "pro", owner);
    const [org] = (await call(owner, "/api/orgs")) as { slug: string }[];
    const directory = `/o/${org!.slug}/directory`;

    // Anchored on `="`: only real markup carries the attribute.
    const landing = await html(owner, directory);
    check(label("the landing page answers"), landing.status === 200 && landing.body.includes('data-testid="directory-org"'));

    const name = `Smoke Player ${plan} ${tag}`;
    const added = await v1(owner, "/api/v1/persons", "POST", { full_name: name });
    check(label("a player is added (201)"), added.status === 201);
    const player = v1data<{ id: string }>(added).id;
    const list = await html(owner, `${directory}/players?q=${encodeURIComponent(name)}`);
    check(label("the Players list finds the player"), list.status === 200 && list.body.includes(`href="${directory}/players/${player}`));
    const page = await html(owner, `${directory}/players/${player}`);
    check(label("the player's page opens"), page.status === 200 && page.body.includes(`>${name}</h1>`));

    const venues = `/api/v1/orgs/${orgId}/venues`;
    const venue = v1data<{ id: string }>(await v1(owner, venues, "POST", { name: `Smoke Hall ${tag}` })).id;
    const courts: string[] = [];
    for (const court of ["Court 1", "Court 2"]) {
      courts.push(v1data<{ id: string }>(await v1(owner, `${venues}/${venue}/courts`, "POST", { name: court })).id);
    }
    const hours = [{ weekday: 6, open_min: 540, close_min: 1080 }];
    const saved = await v1(owner, `${venues}/${venue}/hours`, "PUT", { court_ids: courts, hours });
    check(label("one save sets the hours of two courts"), saved.status === 200);
    const back = v1data<{ id: string; courts: { id: string; hours: unknown }[] }[]>(await v1(owner, venues)).find((v) => v.id === venue)?.courts ?? [];
    check(
      label("both courts read back with those hours"),
      back.length === 2 && back.every((court) => courts.includes(court.id) && JSON.stringify(court.hours) === JSON.stringify(hours)),
    );

    const old = await fetch(`${BASE}${directory}?tab=venues`, { redirect: "manual", headers: { cookie: cookieHeader(owner) } });
    const at = new URL(old.headers.get("location") ?? "", BASE).pathname;
    check(label(`an old ?tab= address opens its section (got ${old.status} ${at})`), old.status >= 300 && old.status < 400 && at === `${directory}/venues`);
  }
}
