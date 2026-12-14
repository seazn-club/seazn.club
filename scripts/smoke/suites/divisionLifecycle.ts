// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { type Session, newSession, signIn, raw, call, check, html, tag, v1, v1data } from "../harness.ts";

/**
 * Growth-wave coverage the earlier suites miss (kept per feedback: every
 * feature exercised on the pro AND the free path where a free path exists):
 * device links, free official scoring, discovery, public
 * registration, ownership transfer, account export, and the in-app
 * downgrade → competition-freeze path. `proOrgId` (org2) must be Pro on
 * entry; the downgrade at the end deliberately flips it to community.
 *
 * "Public registration" is thinner than it reads above since RS001: the
 * submit-and-confirm and #402 self-link/guardian person-resolution flows are
 * gone (deleted public endpoint — see the comments in place below), so what
 * remains here is registration-settings PUT only.
 */
// PROMPT-38 (v3/09 §4): division delete on free, archive/restore on pro.
export async function divisionLifecycleSuite(admin: Session, proOrgId: string): Promise<void> {
  const genericDivision = {
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  };

  // --- Free path: a fresh org (no subscription row) is community — the
  // divisions.per_competition quota is 4 (V319 "free runs big"), and DELETE
  // frees a slot. Creating the org switches the active-org cookie onto it.
  await call(admin, "/api/orgs", "POST", { name: `Del Org ${tag}` });
  const comp = await v1(admin, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
    name: `Del Cup ${tag}`,
  });
  const compId = v1data<{ id: string }>(comp).id;
  const first = await v1(admin, `/api/v1/competitions/${compId}/divisions`, "POST", {
    name: "First",
    ...genericDivision,
  });
  check("del: free org creates division 1", first.status === 201);
  const firstId = v1data<{ id: string }>(first).id;
  for (const name of ["Filler 2", "Filler 3", "Filler 4"]) {
    await v1(admin, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name,
      ...genericDivision,
    });
  }
  const blocked = await v1(admin, `/api/v1/competitions/${compId}/divisions`, "POST", {
    name: "Fifth",
    ...genericDivision,
  });
  check("del: division 5 blocked on free (402, community's cap is 4)", blocked.status === 402);

  // Open registration blocks delete; closing it unblocks.
  await v1(admin, `/api/v1/divisions/${firstId}/registration-settings`, "PUT", {
    enabled: true,
    entrant_kind: "individual",
    fee_cents: 0,
    currency: "gbp",
    form_fields: [],
  });
  const regBlocked = await v1(admin, `/api/v1/divisions/${firstId}`, "DELETE");
  check(
    "del: open registration blocks delete (409 REGISTRATION_OPEN)",
    regBlocked.status === 409 && regBlocked.json.error?.code === "REGISTRATION_OPEN",
  );
  await v1(admin, `/api/v1/divisions/${firstId}/registration-settings`, "PUT", {
    enabled: false,
    entrant_kind: "individual",
    fee_cents: 0,
    currency: "gbp",
    form_fields: [],
  });

  const deleted = await v1(admin, `/api/v1/divisions/${firstId}`, "DELETE");
  check("del: setup division hard-deletes (204)", deleted.status === 204);
  const retried = await v1(admin, `/api/v1/competitions/${compId}/divisions`, "POST", {
    name: "Second",
    ...genericDivision,
  });
  check("del: delete lifted the free-plan gate", retried.status === 201);

  // --- Pro path: a resulted division 409s with the archive hint, archives,
  // hides from the console list, then restores with results intact.
  await raw(admin, "/api/orgs/active", "POST", { org_id: proOrgId });
  const proComp = await v1(admin, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
    name: `Arch Cup ${tag}`,
  });
  const proCompId = v1data<{ id: string }>(proComp).id;
  const div = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "Resulted",
    ...genericDivision,
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divId = v1data<{ id: string }>(div).id;
  await v1(
    admin,
    `/api/v1/divisions/${divId}/entrants`,
    "POST",
    ["DA", "DB"].map((n, i) => ({
      kind: "individual",
      display_name: n,
      seed: i + 1,
    })),
  );
  const stage = await v1(admin, `/api/v1/divisions/${divId}/stages`, "POST", {
    seq: 1,
    kind: "league",
    name: "League",
  });
  const gen = await v1(
    admin,
    `/api/v1/stages/${v1data<{ id: string }>(stage).id}/generate`,
    "POST",
  );
  const fixtureId = v1data<{ fixtures: { id: string }[] }>(gen).fixtures[0].id;
  await v1(admin, `/api/v1/divisions/${divId}/start`, "POST");
  await v1(admin, `/api/v1/fixtures/${fixtureId}/events`, "POST", {
    expected_seq: 0,
    type: "core.start",
    payload: {},
  });
  await v1(admin, `/api/v1/fixtures/${fixtureId}/events`, "POST", {
    expected_seq: 1,
    type: "generic.result",
    payload: { p1Score: 3, p2Score: 1 },
  });

  const hardDelete = await v1(admin, `/api/v1/divisions/${divId}`, "DELETE");
  check(
    "arch: resulted division delete 409s with archive hint",
    hardDelete.status === 409 &&
      hardDelete.json.error?.code === "DIVISION_HAS_RESULTS" &&
      (hardDelete.json.error as { archive?: boolean }).archive === true,
  );
  const archived = await v1(admin, `/api/v1/divisions/${divId}/archive`, "POST");
  check(
    "arch: archive succeeds on pro",
    archived.status === 200 &&
      v1data<{ archived_at: string | null }>(archived).archived_at !== null,
  );
  const listed = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`);
  check(
    "arch: archived division hidden from console list",
    v1data<{ id: string }[]>(listed).every((d) => d.id !== divId),
  );
  const restored = await v1(admin, `/api/v1/divisions/${divId}/archive`, "DELETE");
  check(
    "arch: restore round-trips",
    restored.status === 200 &&
      v1data<{ archived_at: string | null }>(restored).archived_at === null,
  );
  const fixture = await v1(admin, `/api/v1/fixtures/${fixtureId}`);
  check(
    "arch: results intact after restore",
    v1data<{ status: string }>(fixture).status === "decided",
  );

  // --- P1 group 2: one request writes a division and its format, or neither.
  const names = async () =>
    v1data<{ name: string }[]>(await v1(admin, `/api/v1/competitions/${proCompId}/divisions`)).map((d) => d.name);
  const whole = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "With format",
    ...genericDivision,
    stages: [{ seq: 1, kind: "league", name: "League" }],
  });
  check("atomic: create with stages answers 201", whole.status === 201);
  const wholeStages = await v1(admin, `/api/v1/divisions/${v1data<{ id: string }>(whole).id}/stages`);
  check(
    "atomic: the stages were written with the division",
    v1data<{ kind: string }[]>(wholeStages).map((s) => s.kind).join() === "league",
  );
  // #36: the page streams behind the division's loading.tsx (200 from the first byte), so assert its Fixtures content came.
  const proOrg = ((await call(admin, "/api/orgs")) as { id: string; slug: string }[]).find((o) => o.id === proOrgId)!;
  const proSlug = v1data<{ slug: string }>(await v1(admin, `/api/v1/competitions/${proCompId}`)).slug;
  const freshPage = await html(admin, `/o/${proOrg.slug}/c/${proSlug}/d/${v1data<{ slug: string }>(whole).slug}?tab=fixtures`);
  check(
    "atomic: the fresh division's page answers 200 with its Fixtures content",
    freshPage.status === 200 && freshPage.body.includes('data-testid="division-rules-strip"'),
  );
  const before = await names();
  const noRounds = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "No rounds",
    ...genericDivision,
    stages: [{ seq: 1, kind: "swiss", name: "Swiss" }],
  });
  check(
    "atomic: a Swiss without rounds is refused (422 STAGE_SWISS_ROUNDS_REQUIRED, part format)",
    noRounds.status === 422 &&
      noRounds.json.error?.code === "STAGE_SWISS_ROUNDS_REQUIRED" &&
      (noRounds.json.error as { part?: string }).part === "format",
  );
  check("atomic: and no division is left behind", (await names()).join() === before.join());

  // A second live division of one name is refused; restoring an archived one whose name is taken adds " (2)".
  const dupe = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "  with FORMAT ",
    ...genericDivision,
  });
  check(
    "names: duplicate create is 409 DIVISION_NAME_TAKEN",
    dupe.status === 409 && dupe.json.error?.code === "DIVISION_NAME_TAKEN",
  );
  const wholeId = v1data<{ id: string }>(whole).id;
  await v1(admin, `/api/v1/divisions/${wholeId}/archive`, "POST");
  const again = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "With format",
    ...genericDivision,
  });
  check("names: an archived division does not hold its name", again.status === 201);
  const back = await v1(admin, `/api/v1/divisions/${wholeId}/archive`, "DELETE");
  check("names: restore adds (2) to a taken name", v1data<{ name: string }>(back).name === "With format (2)");

  // Engine 12.1.0: football's 5-a-side preset reaches the product through `sync:sports`, so a division can take it.
  const fives = await v1(admin, `/api/v1/competitions/${proCompId}/divisions`, "POST", {
    name: "Fives",
    sport_key: "football",
    variant_key: "5-a-side",
  });
  check("presets: a football 5-a-side division is created (201)", fives.status === 201);

  // --- The new-division builder's Format step is server-rendered (#46, #48, #172). A fresh owner has run no division, so the
  // builder opens on football: its planner carries the Match length box, a knockout at football's own length is over the
  // planner's four hours, and League, a team sport's, is among the cards shown.
  const planner = newSession();
  await signIn(planner, `delivered+smoke-planner-${tag}@resend.dev`);
  const plannerComp = v1data<{ id: string; slug: string }>(
    await v1(planner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Planner ${tag}` }),
  );
  const plannerOrg = ((await call(planner, "/api/orgs")) as { slug: string }[])[0];
  const builder = await html(planner, `/o/${plannerOrg.slug}/c/${plannerComp.slug}/d/new`);
  check("planner: the new-division page renders", builder.status === 200);
  check("planner: the Format step has the Match length box", builder.body.includes('data-testid="division-builder-plan-minutes"'));
  check("planner: football's knockout says it is over the planner's hours", builder.body.includes('data-testid="division-builder-over-hours-knockout"'));
  const leagueCard = /<label[^>]*data-template="league"[^>]*>/.exec(builder.body)?.[0] ?? "";
  check("planner: the League card carries its estimate", builder.body.includes('data-testid="division-builder-estimate-league"'));
  check("planner: League is shown, not folded behind Show more, for a team sport", /class="flex /.test(leagueCard));
}
