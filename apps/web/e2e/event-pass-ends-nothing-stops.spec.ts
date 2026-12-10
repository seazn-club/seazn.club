import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  TAG,
  apiJson,
  loginUi,
  withDb,
  invalidateOrgEntitlements,
  divisionPath,
  addEntrantsViaApi,
  communityLimit,
  expectNoHorizontalScroll,
} from "./helpers";

/**
 * Event Pass programme, Task C4 (owner rulings, 2026-12-08): nothing stops in the middle of an event when a pass ends. Two of the three
 * rulings are screens, and they are proven here in the browser on a real COMMUNITY org whose competition holds a forged pass that the test
 * ENDS by moving its clock into the past (the sponsor invoice, the third ruling, is the walkthrough `walkthrough/sponsor-invoices.spec.ts`,
 * because its money half needs the Stripe sandbox):
 *
 *  1. An EXISTING LADDER keeps taking challenges. The pass ends, the organiser opens the ladder console and issues a challenge from it:
 *     the ladder gains a fixture, no paywall marker is on the panel, and no refusal banner shows. (A NEW ladder or Americano stage stays
 *     refused; that is `server/usecases/__tests__/ladder-after-plan-ends.test.ts`, with the stage routes.)
 *  2. A NEW SAVE POINT REPLACES ONLY THE OLDEST. A pass that keeps five save points ends, and Community keeps two. A division holding five
 *     takes a sixth from the history panel and still holds FIVE: one was replaced, nothing else was deleted, and the notice names the
 *     one that went and the plan's figure (the PLAN's, read from the matrix below, never typed here).
 *
 *  3. A DIVISION THAT ALREADY USES SUSPENSIONS KEEPS THEM (C4b, 2026-12-10). The pass ends while a ban waits for the organiser. The
 *     Discipline tab still lists it and the organiser can confirm it from the tab; the rules are shown read-only behind the upgrade
 *     prompt, because changing them still takes the plan.
 *
 * Why a browser, when the use cases are covered: the notice's count is read from the create's own answer in `history-panel.tsx`, and the
 * ladder panel used to carry its own paywall branch. A node-only suite cannot see either render.
 *
 * ANTI-VACUITY. Each test asserts its PREMISE before the claim: the pass is live (the panel offers what it offers on a pass) and then
 * the plan is the Community plan (`communityLimit` read from the matrix; the held count is derived from it, held = limit + 3).
 *
 * Own org, own owner, own competition: nothing here touches the shared Pro user's org budget, so it belongs in the parallel project.
 */

const GENERIC_CONFIG = {
  resultMode: "score",
  allowDraws: true,
  points: { w: 3, d: 1, l: 0 },
  progressScore: false,
};

const hex = () => randomBytes(4).toString("hex");

interface SeededOrg {
  orgId: string;
  orgSlug: string;
  ownerEmail: string;
}

/** A COMMUNITY org with its own fresh owner, explicitly on the free plan (the same seed as open-scheduling.spec.ts). */
async function seedCommunityOrg(): Promise<SeededOrg> {
  const tag = hex();
  const ownerEmail = `delivered+pe-owner-${TAG}-${tag}@resend.dev`;
  return withDb(async (sql) => {
    const [owner] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${ownerEmail}, ${"PE Owner " + tag}, true)
      returning id`;
    const orgSlug = `pe-org-${TAG}-${tag}`;
    const [org] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, status, created_by)
      values (${"PE Org " + tag}, ${orgSlug}, 'active', ${owner!.id})
      returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${org!.id}, ${owner!.id}, 'owner')`;
    const [group] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status)
      values (${owner!.id}, 'community', 'active')
      returning id`;
    await sql`update organizations set subscription_id = ${group!.id} where id = ${org!.id}`;
    return { orgId: org!.id, orgSlug, ownerEmail };
  });
}

async function loginAsOwner(page: Page, email: string): Promise<void> {
  await loginUi(page, email);
  await page.request.post("/api/onboarding/complete", { data: {} }).catch(() => undefined);
}

/**
 * The pass on a competition, LIVE or ENDED, by its own clock (the three columns `pass_ends_at` reads), never by a status flag:
 *  - live: bought 10 days ago, first match 9 days ago, so 21 of its 30 days are left;
 *  - ended: bought 1000 hours ago, first match 744 hours (31 days) ago, so it ended a day ago (the stop is 90 days from purchase).
 * The hours are the design's, a day clear of every boundary on purpose.
 */
async function setPass(
  request: import("@playwright/test").APIRequestContext,
  org: SeededOrg,
  competitionId: string,
  state: "live" | "ended",
): Promise<void> {
  const [boughtHoursAgo, firstMatchHoursAgo] = state === "live" ? [240, 216] : [1000, 744];
  await withDb(
    (sql) => sql`
      insert into competition_passes (competition_id, org_id, pass_key, purchased_at, clock_started_at, safety_stop_at)
      values (${competitionId}, ${org.orgId}, 'event_pass',
              now() - make_interval(hours => ${boughtHoursAgo}), now() - make_interval(hours => ${firstMatchHoursAgo}),
              now() - make_interval(hours => ${boughtHoursAgo}) + make_interval(hours => 2160))
      on conflict (competition_id) do update
        set purchased_at = excluded.purchased_at, clock_started_at = excluded.clock_started_at, safety_stop_at = excluded.safety_stop_at`,
  );
  await invalidateOrgEntitlements(request, org.orgId);
}

async function seedCompetitionAndDivision(
  request: import("@playwright/test").APIRequestContext,
  label: string,
): Promise<{ compId: string; compSlug: string; divisionId: string; divSlug: string }> {
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `${label} ${TAG} ${hex()}`,
    visibility: "private",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string; slug: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: `Div ${hex()}`,
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  return { compId: comp.data!.id, compSlug: comp.data!.slug, divisionId: div.data!.id, divSlug: div.data!.slug };
}

test.describe("Nothing stops in the middle of an event when a pass ends (C4)", () => {
  test("an existing ladder keeps taking challenges from the console after the pass ends", async ({ page }) => {
    const request = page.request; // the owner who signs in below; the `request` fixture is the shared Pro account
    const org = await seedCommunityOrg();
    await loginAsOwner(page, org.ownerEmail);
    const rig = await seedCompetitionAndDivision(request, "Pass ladder");
    // The pass is what allows the ladder to be created: a Community org is refused a ladder stage.
    await setPass(request, org, rig.compId, "live");
    const added = await addEntrantsViaApi(request, rig.divisionId, ["Rung 1", "Rung 2", "Rung 3", "Rung 4"]);
    expect(added.status).toBe(201);
    const stage = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${rig.divisionId}/stages`, "POST", [
      { seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 3 } },
    ]);
    expect(stage.status, `the ladder stage on a live pass: ${JSON.stringify(stage.error)}`).toBe(201);
    const stageId = stage.data![0]!.id;
    const [r1, r2] = added.ids;
    const first = await apiJson(request, `/api/v1/stages/${stageId}/challenges`, "POST", { challenger_id: r2, opponent_id: r1 });
    expect(first.status, "premise: a challenge goes through while the pass runs").toBe(201);

    const fixtureCount = async () =>
      withDb(async (sql) => (await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`)[0]!.n);
    expect(await fixtureCount()).toBe(1);

    // The pass ends. Premise, the plan really is gone: a NEW ladder stage is refused (402) on another division of the same competition.
    await setPass(request, org, rig.compId, "ended");
    const other = await apiJson<{ id: string }>(request, `/api/v1/competitions/${rig.compId}/divisions`, "POST", {
      name: `Other ${hex()}`,
      sport_key: "generic",
      variant_key: "score",
      config: GENERIC_CONFIG,
    });
    expect(other.status).toBe(201);
    const refused = await apiJson(request, `/api/v1/divisions/${other.data!.id}/stages`, "POST", [
      { seq: 1, kind: "ladder", name: "New ladder", config: {} },
    ]);
    expect(refused.status, "premise: a NEW ladder is still refused once the pass has ended").toBe(402);

    // The console: the ladder panel takes the challenge from its two pickers and its button.
    const url = await divisionPath(request, rig.divisionId, "?tab=fixtures");
    await page.goto(url);
    // The two pickers by their labels, as formats.spec.ts finds them, never by their position among the page's selects.
    const challenger = page.getByLabel("Challenger");
    const opponent = page.getByLabel(/challenges \(must be above\)/i);
    await expect(challenger).toBeVisible({ timeout: 30_000 });
    await expect(opponent).toBeVisible();
    await expect(page.locator('[data-feature="formats.advanced"]'), "no paywall on an existing ladder").toHaveCount(0);

    // Rung 4 challenges Rung 3: upward, inside the stage's reach of 3, and not the pair that played.
    await challenger.selectOption({ label: "Rung 4" });
    await opponent.selectOption({ label: "Rung 3" });
    await page.getByRole("button", { name: /issue challenge/i }).click();
    await expect.poll(fixtureCount, { message: "the challenge wrote a fixture", timeout: 20_000 }).toBe(2);
    await expect(challenger, "the form cleared: the console took the challenge").toHaveValue("", { timeout: 20_000 });
    await expect(page.locator("p.text-red-600"), "…and no refusal banner").toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });

  test("a new save point replaces only the oldest when the division holds more than the plan keeps", async ({ page }) => {
    const request = page.request; // the owner who signs in below; the `request` fixture is the shared Pro account
    const org = await seedCommunityOrg();
    await loginAsOwner(page, org.ownerEmail);
    const rig = await seedCompetitionAndDivision(request, "Pass save points");
    await setPass(request, org, rig.compId, "live");
    await addEntrantsViaApi(request, rig.divisionId, ["Bolt", "Wire", "Coil", "Fuse"]);

    // What Community keeps and what the pass keeps both come from the matrix, never typed here: the division holds what the pass allows,
    // so the test cannot go stale with either figure. A pass that kept no more than Community would make the whole test vacuous.
    const keeps = await communityLimit("schedule.checkpoints.max");
    const held = await withDb(async (sql) => {
      const [row] = await sql<{ int_value: number | null }[]>`
        select int_value from plan_entitlements where plan_key = 'event_pass' and feature_key = 'schedule.checkpoints.max'`;
      return row?.int_value ?? 0;
    });
    expect(held, "premise: the pass keeps more save points than Community").toBeGreaterThan(keeps);

    // While the pass runs it keeps `held`: the premise is that these are all accepted and none is replaced.
    for (let i = 1; i <= held; i++) {
      const made = await apiJson<{ evicted?: unknown }>(request, `/api/v1/divisions/${rig.divisionId}/checkpoints`, "POST", {
        label: `sp ${i}`,
      });
      expect(made.status, `save point ${i} on the pass: ${JSON.stringify(made.error)}`).toBe(201);
      expect(made.data?.evicted ?? null, `save point ${i} replaced nothing while the pass kept ${held}`).toBeNull();
    }
    const heldNow = async () =>
      withDb(async (sql) =>
        (await sql<{ n: number }[]>`select count(*)::int as n from division_checkpoints where division_id = ${rig.divisionId} and kind = 'manual'`)[0]!.n,
      );
    expect(await heldNow(), "premise: the division holds more than Community keeps").toBe(held);

    await setPass(request, org, rig.compId, "ended");

    await page.goto(`/o/${org.orgSlug}/c/${rig.compSlug}/d/${rig.divSlug}/schedule?tab=history`);
    const input = page.getByLabel("Save point label");
    await expect(input).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("checkpoint-row"), "the panel lists what is held").toHaveCount(held);
    await expect(page.getByText("was replaced", { exact: false }), "no notice before a save").toHaveCount(0);

    const label = `after the pass ${hex()}`;
    await input.fill(label);
    await page.getByRole("button", { name: "Save point", exact: true }).click();

    // The save succeeded, the list is the SAME LENGTH (one replaced, none else deleted), the oldest is the one that went, and the notice
    // names it with the plan's figure.
    const notice = page.getByText("was replaced", { exact: false });
    await expect(notice).toBeVisible({ timeout: 20_000 });
    await expect(notice).toContainText("sp 1");
    await expect(notice).toContainText(`${keeps} save points`);
    await expect(page.getByTestId("checkpoint-row"), "nothing but the oldest was deleted").toHaveCount(held);
    // A row's text runs the label into the date ("sp 212/8/2026, ..."), so each label is matched as its OWN element, exactly: a substring
    // would also match "sp 10", or a label that runs into a date.
    const labelOf = (text: string) => page.getByTestId("checkpoint-row").getByText(text, { exact: true });
    await expect(labelOf(label), "the new save point is listed").toHaveCount(1);
    await expect(labelOf("sp 1"), "the oldest is the one that went").toHaveCount(0);
    for (let i = 2; i <= held; i++) {
      await expect(labelOf(`sp ${i}`), `sp ${i} kept`).toHaveCount(1);
    }
    expect(await heldNow(), "the database agrees").toBe(held);
    await expect(page.locator('[data-feature="schedule.checkpoints.max"]'), "a notice, not a paywall").toHaveCount(0);

    await page.setViewportSize({ width: 375, height: 667 });
    await expect(notice).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("a division that already uses suspensions keeps its Discipline tab after the pass ends, and a ban can be confirmed from it", async ({ page }) => {
    const request = page.request; // the owner who signs in below; the `request` fixture is the shared Pro account
    const org = await seedCommunityOrg();
    await loginAsOwner(page, org.ownerEmail);
    const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
      ends_on: "2030-12-31",
      name: `Pass discipline ${TAG} ${hex()}`,
      visibility: "private",
    });
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    // Football: the sport has a card model, so it has a Discipline tab at all.
    const div = await apiJson<{ id: string; slug: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
      name: `Prem ${hex()}`,
      sport_key: "football",
      variant_key: "11-a-side",
    });
    expect(div.status, JSON.stringify(div.error)).toBe(201);
    const divisionId = div.data!.id;
    // The pass is what lets the rules be written and a ban be raised: Community is refused both.
    await setPass(request, org, comp.data!.id, "live");
    const rules = await apiJson(request, `/api/v1/divisions/${divisionId}/discipline-rules`, "PUT", {
      enabled: true,
      rules: { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 1 }] },
    });
    expect(rules.status, `premise: the rules can be written on a live pass: ${JSON.stringify(rules.error)}`).toBe(200);
    const playerName = `Sent Off ${TAG} ${hex()}`;
    const player = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: playerName, consent: { public_name: true } });
    expect(player.status, JSON.stringify(player.error)).toBe(201);
    const entrants = await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", [
      { kind: "team", display_name: `Rovers ${hex()}`, seed: 1, members: [{ person_id: player.data!.id }] },
      { kind: "team", display_name: `City ${hex()}`, seed: 2 },
    ]);
    expect(entrants.status, JSON.stringify(entrants.error)).toBe(201);
    const ban = await apiJson<{ id: string; status: string }>(request, `/api/v1/divisions/${divisionId}/suspensions`, "POST", {
      person_id: player.data!.id,
      matches_total: 2,
      reason: "violent conduct",
    });
    expect(ban.status, `premise: a ban can be recorded on a live pass: ${JSON.stringify(ban.error)}`).toBe(201);
    expect(ban.data!.status).toBe("pending");

    // The pass ends. Premise, the plan really is gone: changing the rules is refused (402), and a division that never used suspensions is
    // refused the list too.
    await setPass(request, org, comp.data!.id, "ended");
    const refused = await apiJson(request, `/api/v1/divisions/${divisionId}/discipline-rules`, "PUT", {
      enabled: false,
      rules: { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 1 }] },
    });
    expect(refused.status, "premise: changing the rules needs the plan again").toBe(402);
    const fresh = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
      name: `Fresh ${hex()}`,
      sport_key: "football",
      variant_key: "11-a-side",
    });
    expect(fresh.status).toBe(201);
    const untouched = await apiJson(request, `/api/v1/divisions/${fresh.data!.id}/suspensions`, "GET");
    expect(untouched.status, "premise: a division that never used suspensions is still gated").toBe(402);

    const statusOf = async () =>
      withDb(async (sql) => (await sql<{ status: string }[]>`select status from suspensions where id = ${ban.data!.id}`)[0]!.status);

    // The tab: the queue is there with the waiting ban, the rules are read-only, and the prompt says why.
    await page.goto(`/o/${org.orgSlug}/c/${comp.data!.slug}/d/${div.data!.slug}?tab=discipline`);
    await expect(page.getByTestId("discipline-panel")).toBeVisible({ timeout: 30_000 });
    const pending = page.getByTestId("pending-row").filter({ hasText: playerName });
    await expect(pending, "the ban that was waiting is still listed").toBeVisible();
    const prompt = page.locator('[data-feature="discipline.enforced"]');
    await expect(prompt, "the upgrade prompt is where the rules would be changed").toHaveCount(1);
    await expect(prompt).toContainText("Your suspensions keep working");
    await expect(page.getByRole("button", { name: "Save rules" }), "the rules cannot be saved").toHaveCount(0);
    await expect(page.getByLabel("Enforce suspensions in this division"), "…and the switch is locked").toBeDisabled();
    await expectNoHorizontalScroll(page);

    // The organiser confirms the ban from the tab: it becomes active, in the page and in the database.
    await pending.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByTestId("active-row").filter({ hasText: playerName }), "the confirmed ban is listed as active").toBeVisible({ timeout: 20_000 });
    await expect(pending).toHaveCount(0);
    expect(await statusOf(), "the database agrees").toBe("active");

    await page.setViewportSize({ width: 375, height: 667 });
    await expect(page.getByTestId("discipline-panel")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
