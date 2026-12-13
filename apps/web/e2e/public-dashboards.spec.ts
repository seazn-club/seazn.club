import { test, expect } from "@playwright/test";
import {
  TAG,
  activeOrg,
  apiJson,
  expectNoHorizontalScroll,
  invalidateOrgEntitlements,
  setEntitlementOverrideSql,
  startBlankCompetition,
  withDb,
} from "./helpers";

// Entitlements v18 W2 T15/F (owner ruling 2026-09-03): **competitions are
// public by default, and a create is never refused over the public-dashboard
// cap — it degrades to private and says so.**
//
// Both halves are customer-facing controls in a client component, and
// `apps/web` vitest runs `environment: "node"` with no DOM, so neither can be
// seen from a unit test: a builder suite cannot tell which radio a wizard
// OPENS on, and cannot tell whether the degraded path renders a note or an
// error banner. The server-side degrade is pinned in
// `src/server/usecases/__tests__/public-dashboard-quota.test.ts`; this is the
// part only a browser can answer.
//
// SERIAL. It flips an org-wide `dashboard.public.max` override on the shared
// account, which any concurrently running spec that creates a public
// competition would feel — the file is named in `playwright.config.ts`'s
// SERIAL_SPECS for exactly that reason.
test.describe.configure({ mode: "serial" });

// A `finally` is NOT enough to restore the cap, and both tests below used to
// rely on one. On a test-level TIMEOUT Playwright never unwinds the test frame,
// so `finally` never starts — widening the timeout does not help, because the
// abandonment is not a budget problem. `afterEach` IS honoured, and an async
// hook's awaits complete. Prior art with the same reasoning:
// `billing-states.spec.ts:14-28`, which revokes a superadmin flag this way.
//
// This matters more here than almost anywhere: the value being restored is
// `dashboard.public.max = 0` on the SHARED account. Leak it and every public
// competition created by the rest of the run degrades to private — which is
// precisely the failure that took out ten smoke checks in this wave.
//
// The org id is captured BEFORE the override is written, or the hook is a
// no-op in exactly the runs that need it.
const cappedOrgIds = new Set<string>();

async function capPublicDashboards(orgId: string, value: number): Promise<void> {
  cappedOrgIds.add(orgId);
  await setEntitlementOverrideSql(orgId, "dashboard.public.max", value);
}

// Takes `request` because the SQL write is only HALF the restore. The resolver
// caches entitlements in Redis for up to 300s, so against a Redis-backed target
// (PROD_TARGET) putting the row back to 50 while the cache still holds 0 leaves
// the leak exactly as it was — every public competition the rest of the run
// creates degrades silently to private, which is the failure this hook exists to
// prevent and the one that took out ten smoke checks in this wave.
//
// The in-test restores below have always paired the two. This hook was added to
// cover the case they cannot — a test-level TIMEOUT abandons `finally` — and
// shipped with only the write, so it fixed the skipped-cleanup half and
// reintroduced the stale-cache half. Both, or neither.
//
// Every id gets its restore ATTEMPTED, and the set is cleared either way. This
// used to be a straight loop, which was safe only while both halves were
// incapable of throwing. `invalidateOrgEntitlements` now REPORTS a refused
// invalidation (W8/F10, helpers.ts) instead of failing open, so a straight
// loop would abandon the remaining ids' SQL writes AND skip the `clear()` on
// the first refusal — leaving `dashboard.public.max = 0` behind on an org,
// which is the precise leak this hook exists to prevent, and, this file being
// `mode: "serial"`, aborting every test after it as well. So: collect per-id
// failures, restore everything, clear, and only then rethrow, so the refusal
// is still LOUD without costing the cleanup it interrupted.
test.afterEach(async ({ request }) => {
  const failures: string[] = [];
  try {
    for (const id of cappedOrgIds) {
      try {
        await setEntitlementOverrideSql(id, "dashboard.public.max", 50);
        await invalidateOrgEntitlements(request, id);
      } catch (err) {
        failures.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    cappedOrgIds.clear();
  }
  if (failures.length > 0) {
    throw new Error(
      `afterEach: ${failures.length} entitlement restore(s) failed — ${failures.join("; ")}`,
    );
  }
});

/** The competition the API knows by this name, or fail loudly. */
async function fetchByName(
  request: Parameters<typeof apiJson>[0],
  name: string,
): Promise<{ id: string; slug: string; visibility: string }> {
  const list = await apiJson<{ items: { id: string; slug: string; name: string; visibility: string }[] }>(
    request,
    "/api/v1/competitions?limit=100",
  );
  const match = list.data!.items.find((c) => c.name === name);
  if (!match) throw new Error(`competition '${name}' not found in the org's list`);
  return match;
}

test("the wizard opens on Public, and at the cap it creates a PRIVATE competition with a note instead of a 402", async ({
  page,
}) => {
  const org = await activeOrg(page);
  const openName = `Public Default ${TAG}`;
  const cappedName = `Capped Default ${TAG}`;

  // Room to spare, so the first create is a clean read of the DEFAULT rather
  // than of the cap.
  await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
  await invalidateOrgEntitlements(page.request, org.id);

  try {
    await page.goto("/competitions/new");
    await startBlankCompetition(page);
    await page.getByPlaceholder("Summer Championship 2026").fill(openName);
    await page.getByLabel(/^Ends on/i).fill("2030-12-31");

    // THE DEFAULT, read off the control the organiser sees — deliberately
    // WITHOUT touching the visibility picker, because the thing under test is
    // what the wizard opens on. Until V396 this was Private.
    await expect(page.getByRole("radio", { name: /^public/i })).toBeChecked();
    await expect(page.getByRole("radio", { name: /^private/i })).not.toBeChecked();

    await page.getByRole("button", { name: /create/i }).click();
    // Match Day C8: Create lands on "Add your first division"; "Later" opens
    // the competition page.
    await expect(page.getByTestId("first-division-prompt")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("first-division-later").click();
    await page.waitForURL(/\/o\/[^/]+\/c\/(?!new$)[^/?]+$/, { timeout: 20_000 });
    // And the default REACHED the row, not just the radio: an untouched
    // picker whose value never got into the payload would look identical here.
    expect((await fetchByName(page.request, openName)).visibility).toBe("public");

    // Now the cap is met however many public dashboards the org already has:
    // a limit of 0 refuses the very first one, so this does not depend on
    // what any other spec left behind.
    await capPublicDashboards(org.id, 0);
    await invalidateOrgEntitlements(page.request, org.id);

    await page.goto("/competitions/new");
    await startBlankCompetition(page);
    await page.getByPlaceholder("Summer Championship 2026").fill(cappedName);
    await page.getByLabel(/^Ends on/i).fill("2030-12-31");
    await page.getByRole("button", { name: /create/i }).click();

    // NOT a 402, NOT an error, and NOT a redirect: the competition exists and
    // the organiser is told what happened to it, with a way to fix it and a
    // way onward.
    const note = page.getByTestId("public-quota-degraded");
    await expect(note).toBeVisible({ timeout: 20_000 });
    await expect(note).toContainText(cappedName);
    // A WAY ONWARD, and which way depends on the viewer's plan (v18 W3-B).
    //
    // This asserted a link named /upgrade|plan|billing/. Both specs here run as
    // the shared PRO org (AUTH_STATE), and a Pro org that has hit a cap has no
    // self-serve step left above it — so that assertion required the paywall to
    // offer a paying customer the plan they already pay for, which is the exact
    // defect W3-B removed. The honest route for them is a conversation.
    //
    // Pinned on the gate's own state attribute plus the rendered CTA, and the
    // old wording is asserted ABSENT: without that negative this would pass
    // again the day the beyond-plan card regressed to "See plans & upgrade".
    await expect(note.locator("[data-beyond-plan]")).toHaveAttribute("data-beyond-plan", "true");
    const onward = note.getByRole("link", { name: /contact us/i }).first();
    await expect(onward).toBeVisible();
    // The conversation is the contact page with its "other" card chosen (no mail client needed), never a mailto: link.
    await expect(onward).toHaveAttribute("href", "/contact?topic=other");
    await expect(note.getByRole("link", { name: /upgrade|plan|billing/i })).toHaveCount(0);
    // The form is GONE, so the same night cannot be created twice by a second
    // press of a button sitting under the note.
    await expect(page.getByRole("button", { name: /^create competition$/i })).toHaveCount(0);

    const created = await fetchByName(page.request, cappedName);
    expect(created.visibility).toBe("private");

    await note.getByRole("button", { name: /continue/i }).click();
    await page.waitForURL(new RegExp(`/c/${created.slug}$`), { timeout: 20_000 });
  } finally {
    // Never leave the shared account at a cap of 0 — a failure above would
    // otherwise degrade every public competition the rest of the run creates.
    await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
    await invalidateOrgEntitlements(page.request, org.id);
  }
});

test("the TEMPLATE GALLERY at the cap shows the same note — it does not redirect into a silently private competition", async ({
  page,
}) => {
  // T20 CRITICAL (reviewer pass 3, 2026-09-03). The wizard above proved the
  // MINORITY path: `/competitions/new` opens on the template gallery and
  // "start blank" is a button inside it, so the gallery is what most
  // organisers actually use. It POSTed /competitions/from-template and
  // redirected UNCONDITIONALLY, because `FromTemplateResult` carried no
  // visibility for it to diff — so a Free org at its cap created from a
  // template, landed on the competition page as if nothing had happened, and
  // shared a link that 404s for every fan (`public_fixtures_v` filters
  // `visibility = any('{public,unlisted}')`).
  //
  // Only a browser can answer this: the server-side degrade is unit-pinned in
  // `src/server/usecases/__tests__/templates.test.ts`, and no `environment:
  // "node"` test can see a redirect that should not have happened.
  //
  // slam128 for the same reason format-templates.spec.ts picks it: it sits
  // behind neither formats.double_elim nor formats.advanced, so the flow is
  // proven on the same tier whichever auth project runs it.
  const org = await activeOrg(page);
  const cappedName = `Capped Template ${TAG}`;

  await capPublicDashboards(org.id, 0);
  await invalidateOrgEntitlements(page.request, org.id);

  try {
    await page.goto(`/o/${org.slug}/c/new`);
    await expect(page.getByTestId("template-gallery")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("template-card-slam128").click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await sheet.getByLabel("Name", { exact: false }).fill(cappedName);
    await sheet.getByLabel("Ends on", { exact: false }).fill("2030-12-31");
    await page.getByTestId("template-detail-submit").click();

    const note = page.getByTestId("public-quota-degraded");
    await expect(note).toBeVisible({ timeout: 20_000 });
    await expect(note).toContainText(cappedName);
    // A WAY ONWARD, and which way depends on the viewer's plan (v18 W3-B).
    //
    // This asserted a link named /upgrade|plan|billing/. Both specs here run as
    // the shared PRO org (AUTH_STATE), and a Pro org that has hit a cap has no
    // self-serve step left above it — so that assertion required the paywall to
    // offer a paying customer the plan they already pay for, which is the exact
    // defect W3-B removed. The honest route for them is a conversation.
    //
    // Pinned on the gate's own state attribute plus the rendered CTA, and the
    // old wording is asserted ABSENT: without that negative this would pass
    // again the day the beyond-plan card regressed to "See plans & upgrade".
    await expect(note.locator("[data-beyond-plan]")).toHaveAttribute("data-beyond-plan", "true");
    const onward = note.getByRole("link", { name: /contact us/i }).first();
    await expect(onward).toBeVisible();
    // The conversation is the contact page with its "other" card chosen (no mail client needed), never a mailto: link.
    await expect(onward).toHaveAttribute("href", "/contact?topic=other");
    await expect(note.getByRole("link", { name: /upgrade|plan|billing/i })).toHaveCount(0);
    // THE REGRESSION: the redirect must NOT have fired. Asserted on the URL
    // rather than on the note alone — a note that renders for a beat while the
    // router navigates past it would satisfy the visibility check and still
    // ship the bug.
    expect(new URL(page.url()).pathname.endsWith("/c/new")).toBe(true);
    // And the "Use this template" button is gone with the form, so the same
    // event cannot be created twice by a second press.
    await expect(page.getByTestId("template-detail-submit")).toHaveCount(0);

    const created = await fetchByName(page.request, cappedName);
    expect(created.visibility).toBe("private");

    // The way onward still works — the competition exists, this is not an error.
    await page.getByTestId("template-degraded-continue").click();
    await page.waitForURL(new RegExp(`/c/${created.slug}$`), { timeout: 20_000 });
  } finally {
    await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
    await invalidateOrgEntitlements(page.request, org.id);
  }
});

// #240: a match nobody has scored for 24 hours is not live to a visitor. It is filed under Results and reads "Not
// finished". There is no way to wait a day, so its `match_states` row is aged directly, BEFORE the hub is first read
// (no cached document from before can answer). The second match stays fresh: without it "no Live pill" would also
// pass on a hub that never draws one. Needs `public_fixtures_v.live_stale` (V585).
test("a stale in-play match shows no Live pill and reads Not finished under Results", async ({ page, browser }) => {
  const org = await activeOrg(page);
  await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
  await invalidateOrgEntitlements(page.request, org.id);

  const comp = (await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `Stale Live ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  })).data!;
  const div = (await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  })).data!;
  await apiJson(page.request, `/api/v1/divisions/${div.id}/entrants`, "POST", [1, 2, 3, 4].map((seed) => (
    { kind: "individual", display_name: `Stale Player ${seed}`, seed }
  )));
  const stage = (await apiJson<{ id: string }>(page.request, `/api/v1/divisions/${div.id}/stages`, "POST", {
    seq: 1, kind: "league", name: "League", config: {},
  })).data!;
  const fixtures = (await apiJson<{ fixtures: { id: string }[] }>(page.request, `/api/v1/stages/${stage.id}/generate`, "POST")).data!.fixtures;
  expect((await apiJson(page.request, `/api/v1/divisions/${div.id}/start`, "POST")).status).toBeLessThan(300);
  const [stale, fresh] = [fixtures[0]!.id, fixtures[1]!.id];
  for (const id of [stale, fresh]) {
    const started = await apiJson(page.request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(started.status, `core.start on ${id}`).toBeLessThan(300);
  }
  const aged = await withDb((sql) => sql`update match_states set updated_at = now() - interval '25 hours' where fixture_id = ${stale} returning fixture_id`);
  expect(aged.length, "the rig aged one match's state").toBe(1);

  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const hub = await visitor.newPage();
    await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`);
    await hub.getByTestId("mh-filter-live").click();
    await expect(hub.getByTestId(`mh-match-${fresh}`).getByTestId("mh-match-live")).toBeVisible();
    await expect(hub.getByTestId(`mh-match-${stale}`)).toHaveCount(0);

    await hub.getByTestId("mh-filter-completed").click();
    const card = hub.getByTestId(`mh-match-${stale}`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Not finished");
    await expect(card.getByTestId("mh-match-live")).toHaveCount(0);
    await expect(card).not.toContainText("Ended");
  } finally {
    await visitor.close();
  }
});

// #239: "find your team" on the event page's Matches tab. A 4-team league: each entrant plays 3 of the 6 matches, so "only
// its matches" is 3 cards shown and 3 gone, and clearing brings all 6 back. The pick is in the URL, so a reload keeps it.
test("find your team lists only that team's matches, survives a reload and clears", async ({ page, browser }) => {
  const org = await activeOrg(page);
  await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
  await invalidateOrgEntitlements(page.request, org.id);

  const comp = (await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `Find Team ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  })).data!;
  const div = (await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  })).data!;
  const names = ["Kingfishers", "Ospreys", "Herons", "Swifts"];
  const entrants = (await apiJson<{ id: string; display_name: string }[]>(page.request, `/api/v1/divisions/${div.id}/entrants`, "POST",
    names.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1 })))).data!;
  const stage = (await apiJson<{ id: string }>(page.request, `/api/v1/divisions/${div.id}/stages`, "POST", {
    seq: 1, kind: "league", name: "League", config: {},
  })).data!;
  const fixtures = (await apiJson<{ fixtures: { id: string; home_entrant_id: string | null; away_entrant_id: string | null }[] }>(
    page.request, `/api/v1/stages/${stage.id}/generate`, "POST")).data!.fixtures;
  const king = entrants.find((e) => e.display_name === "Kingfishers")!.id;
  const mine = fixtures.filter((f) => f.home_entrant_id === king || f.away_entrant_id === king).map((f) => f.id);
  const theirs = fixtures.filter((f) => !mine.includes(f.id)).map((f) => f.id);
  expect([mine.length, theirs.length], "premise: 3 of the 6 are the Kingfishers'").toEqual([3, 3]);

  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const hub = await visitor.newPage();
    for (const width of [1280, 320]) {
      await hub.setViewportSize({ width, height: 900 });
      await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`);
      for (const id of [...mine, ...theirs]) await expect(hub.getByTestId(`mh-match-${id}`)).toBeVisible();

      await hub.getByTestId("mh-team-search").fill("king");
      await hub.getByTestId("mh-team-suggestions").getByRole("button", { name: "Kingfishers" }).click();
      await expect(hub).toHaveURL(new RegExp(`team=${king}`));
      for (const id of mine) await expect(hub.getByTestId(`mh-match-${id}`)).toBeVisible();
      for (const id of theirs) await expect(hub.getByTestId(`mh-match-${id}`)).toHaveCount(0);
      await expectNoHorizontalScroll(hub);

      await hub.reload();
      await expect(hub.getByTestId("mh-team-search")).toHaveValue("Kingfishers");
      for (const id of theirs) await expect(hub.getByTestId(`mh-match-${id}`)).toHaveCount(0);
      for (const id of mine) await expect(hub.getByTestId(`mh-match-${id}`)).toBeVisible();

      await hub.getByTestId("mh-team-clear").click();
      await expect(hub).not.toHaveURL(/team=/);
      for (const id of [...mine, ...theirs]) await expect(hub.getByTestId(`mh-match-${id}`)).toBeVisible();
    }
  } finally {
    await visitor.close();
  }
});

// #239: the same search in a BIG division (over 200 matches, so its rounds are folded and the page holds only the open one). A
// 21-team single league is 210 matches; a chosen team's 20 are read from every round and listed in place of the rounds.
test("find your team reaches the folded rounds of a big division", async ({ page, browser }) => {
  const org = await activeOrg(page);
  await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
  await invalidateOrgEntitlements(page.request, org.id);

  const comp = (await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `Big Search ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  })).data!;
  const div = (await apiJson<{ id: string; slug: string }>(page.request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  })).data!;
  const entrants = (await apiJson<{ id: string }[]>(page.request, `/api/v1/divisions/${div.id}/entrants`, "POST",
    Array.from({ length: 21 }, (_, i) => ({ kind: "individual", display_name: `Squad ${String(i + 1).padStart(2, "0")}`, seed: i + 1 })))).data!;
  const stage = (await apiJson<{ id: string }>(page.request, `/api/v1/divisions/${div.id}/stages`, "POST", {
    seq: 1, kind: "league", name: "League", config: {},
  })).data!;
  const fixtures = (await apiJson<{ fixtures: { id: string; home_entrant_id: string | null; away_entrant_id: string | null }[] }>(
    page.request, `/api/v1/stages/${stage.id}/generate`, "POST")).data!.fixtures;
  expect(fixtures.length, "premise: over the paging line").toBe(210);
  const team = entrants[0]!.id;
  const mine = fixtures.filter((f) => f.home_entrant_id === team || f.away_entrant_id === team).map((f) => f.id);
  expect(mine.length, "premise: it plays 20 of them").toBe(20);

  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const hub = await visitor.newPage();
    for (const width of [1280, 320]) {
      await hub.setViewportSize({ width, height: 900 });
      await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`);
      await expect(hub.getByTestId("mh-round").first()).toBeVisible();

      await hub.getByTestId("mh-team-search").fill("squad 01");
      await hub.getByTestId("mh-team-search").press("Enter");
      await expect(hub).toHaveURL(new RegExp(`team=${team}`));
      for (const id of mine) await expect(hub.getByTestId(`mh-match-${id}`)).toBeVisible();
      await expect(hub.getByTestId("mh-round")).toHaveCount(0);
      await expectNoHorizontalScroll(hub);

      await hub.getByTestId("mh-team-clear").click();
      await expect(hub.getByTestId("mh-round").first()).toBeVisible();
    }
  } finally {
    await visitor.close();
  }
});

// #142: an upcoming match with no time and a side nobody is in yet is not listed under Upcoming. A knockout of four, unscheduled:
// the two semi-finals name their players and are listed; the final names nobody and is not, while the Knockout tab still draws it.
test("an untimed match with nobody in it is left off Upcoming and stays in the bracket", async ({ page, browser }) => {
  const org = await activeOrg(page);
  await setEntitlementOverrideSql(org.id, "dashboard.public.max", 50);
  await invalidateOrgEntitlements(page.request, org.id);

  const comp = (await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", {
    name: `Waiting Final ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  })).data!;
  const div = (await apiJson<{ id: string }>(page.request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  })).data!;
  await apiJson(page.request, `/api/v1/divisions/${div.id}/entrants`, "POST",
    ["Ash", "Birch", "Cedar", "Dogwood"].map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1 })));
  const stage = (await apiJson<{ id: string }>(page.request, `/api/v1/divisions/${div.id}/stages`, "POST", {
    seq: 1, kind: "knockout", name: "Cup", config: {},
  })).data!;
  const fixtures = (await apiJson<{ fixtures: { id: string; home_entrant_id: string | null; away_entrant_id: string | null }[] }>(
    page.request, `/api/v1/stages/${stage.id}/generate`, "POST")).data!.fixtures;
  const semis = fixtures.filter((f) => f.home_entrant_id !== null && f.away_entrant_id !== null);
  const waiting = fixtures.filter((f) => f.home_entrant_id === null && f.away_entrant_id === null);
  expect([semis.length, waiting.length], "premise: two seated semi-finals and one empty final").toEqual([2, 1]);

  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const hub = await visitor.newPage();
    await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`);
    for (const f of semis) await expect(hub.getByTestId(`mh-match-${f.id}`)).toBeVisible();
    await expect(hub.getByTestId(`mh-match-${waiting[0]!.id}`)).toHaveCount(0);
    await expect(hub.getByTestId("mh-filter-upcoming")).toHaveText(/\b2$/);

    await hub.goto(`/live/${org.slug}/${comp.slug}?tab=knockout`);
    await hub.getByTestId(/^mh-knockout-round-.+/).last().click();
    await expect(hub.getByTestId(`mh-match-${waiting[0]!.id}`)).toBeVisible();
  } finally {
    await visitor.close();
  }
});
