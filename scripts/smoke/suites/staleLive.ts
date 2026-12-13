// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { courtCard } from "../court-status-line.ts";
import { newSession, call, check, signIn, smokeDb, tag, html, v1, v1data } from "../harness.ts";

/**
 * #240 (2026-12-13): a match nobody has scored for 24 hours is not live on the public hub. It is filed under Results and
 * reads "Not finished"; the next event makes it live again.
 *
 * Smoke because the rule spans a database view (`public_fixtures_v.live_stale`), the hub builder and the public poll, and
 * smoke is the only gate a PR gets automatically. There is no way to wait 24 hours, so the state row's `updated_at` is
 * aged directly; everything else goes through the real routes. The hub is read only AFTER the ageing, so no cached
 * document from before it can answer.
 *
 * Own free org: a community org may publish one public competition, which is all this needs.
 */
export async function staleLiveSuite(): Promise<void> {
  const free = newSession();
  const ver = await signIn(free, `delivered+stalelive_${tag}@resend.dev`);
  const orgs = (await call(free, "/api/orgs")) as { id: string; slug: string }[];
  const org = orgs.find((o) => o.id === ver.org_id)!;

  const comp = v1data<{ id: string; slug: string }>(
    await v1(free, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Stale Live ${tag}`, visibility: "public" }),
  );
  const div = v1data<{ id: string; slug: string }>(
    await v1(free, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name: "Open", sport_key: "generic", variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    }),
  );
  await v1(free, `/api/v1/divisions/${div.id}/entrants`, "POST", [1, 2, 3, 4].map((seed) => (
    { kind: "individual", display_name: `Stale Player ${seed} ${tag}`, seed }
  )));
  const stage = v1data<{ id: string }>(
    await v1(free, `/api/v1/divisions/${div.id}/stages`, "POST", { seq: 1, kind: "league", name: "L", config: {} }),
  );
  const gen = v1data<{ fixtures: { id: string }[] }>(await v1(free, `/api/v1/stages/${stage.id}/generate`, "POST"));
  await v1(free, `/api/v1/divisions/${div.id}/start`, "POST");

  // Two matches started and left in play: one is aged below, one stays fresh (the positive pair).
  const [stale, fresh] = [gen.fixtures[0].id, gen.fixtures[1].id];
  for (const id of [stale, fresh]) {
    const started = await v1(free, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    check(`stale live: the match starts through the real events route (${started.status})`, started.status < 300);
  }
  const sql = smokeDb();
  try {
    const aged = await sql`update match_states set updated_at = now() - interval '25 hours' where fixture_id = ${stale} returning fixture_id`;
    check(`stale live: the rig aged exactly one match's state (${aged.length})`, aged.length === 1);
  } finally {
    await sql.end();
  }

  type HubOut = {
    matches: { fixtureId: string; bucket: string; header: { live: boolean; statusLine: { key: string } | null } }[];
  };
  const hubRes = await v1(newSession(), `/api/v1/public/orgs/${org.slug}/competitions/${comp.slug}/hub`);
  const hub = v1data<HubOut | undefined>(hubRes);
  const of = (id: string) => hub?.matches.find((m) => m.fixtureId === id);
  check(`stale live: the anonymous hub serves 200 with both matches (${hubRes.status}, ${hub?.matches.length ?? 0})`, hubRes.status === 200 && !!of(stale) && !!of(fresh));
  check(
    "stale live: the idle match is filed under completed, is not live and reads Not finished",
    of(stale)?.bucket === "completed" && of(stale)?.header.live === false && of(stale)?.header.statusLine?.key === "matchCentre.status.not_finished",
  );
  check("stale live: the fresh match is still live", of(fresh)?.bucket === "live" && of(fresh)?.header.live === true);
  check(
    "stale live: the hub counts exactly the fresh match as live",
    (hub?.matches.filter((m) => m.bucket === "live").length ?? -1) === 1,
  );

  // The match page's poll body carries the flag its live island reads.
  const poll = v1data<{ live_stale?: boolean }>(await v1(newSession(), `/api/v1/public/fixtures/${stale}`));
  check("stale live: the public match poll says live_stale", poll.live_stale === true);

  // The server-rendered match page, read from the court card's status line: the body as a whole always holds "Not finished" (the dictionary
  // travels in a script). The fresh match's page is the pair: its card is drawn and does not read it.
  const pageOf = async (id: string) => {
    const page = await html(newSession(), `/live/${org.slug}/${comp.slug}/${div.slug}/fixtures/${id}`);
    return { status: page.status, ...courtCard(page.body) };
  };
  const [stalePage, freshPage] = [await pageOf(stale), await pageOf(fresh)];
  check(
    `stale live: the idle match's page reads Not finished on its court card (${stalePage.status}, ${stalePage.statusLine})`,
    stalePage.status === 200 && stalePage.statusLine === "Not finished",
  );
  check(
    `stale live: the fresh match's court card is drawn without it (${freshPage.status}, ${freshPage.statusLine})`,
    freshPage.status === 200 && freshPage.drawn && freshPage.statusLine !== "Not finished",
  );
}
