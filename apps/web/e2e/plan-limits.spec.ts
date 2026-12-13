import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson, communityLimit, divisionPath, expectNoHorizontalScroll, planCapSql, withDb } from "./helpers";
import { dismissConsent, freshOrg } from "./directory-kit";
import { activeOrgSlug } from "./spectator-w2-kit";

// The plan's entrant cap (`entrants.per_division.max`) judged on the places a division holds, at the doors an organiser and a
// registrant use, and exempt once the division has started.
//
// A FRESH org on the Community plan (directory-kit's `freshOrg` explains why it arrives on Community and why it is never the shared
// Pro account): the cap under test is Community's, and every count here starts from nothing. The figure is READ from
// `plan_entitlements` (`communityLimit`), never typed.
test.use({ storageState: { cookies: [], origins: [] } });

const team = (n: string) => ({ kind: "team", display_name: n, members: [] });

async function seedFootballDivision(request: APIRequestContext, label: string): Promise<{ competitionId: string; competitionSlug: string; divisionId: string }> {
  const comp = (
    await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
      ends_on: "2030-12-31",
      name: `${label} ${TAG}`,
      visibility: "public",
    })
  ).data!;
  const div = (
    await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name: "Premier",
      sport_key: "football",
      variant_key: "11-a-side",
      config: {},
    })
  ).data!;
  return { competitionId: comp.id, competitionSlug: comp.slug, divisionId: div.id };
}

const addTeams = (request: APIRequestContext, divisionId: string, label: string, count: number) =>
  apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", Array.from({ length: count }, (_, i) => team(`${label} ${i + 1}`)));

test.describe.serial("the plan's entrant cap on a Community division", () => {
  test("the cap-th entrant is accepted, the next is refused 402 naming the cap, and a batch that does not fit writes nothing", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    expect(cap, "anti-vacuity: a cap a batch can reach").toBeGreaterThan(4);
    await freshOrg(page, "plancap");
    await dismissConsent(page);
    const { divisionId } = await seedFootballDivision(page.request, "Cap Cup");

    expect((await addTeams(page.request, divisionId, "Seed", cap - 1)).status).toBe(201);
    const batch = await addTeams(page.request, divisionId, "Batch", 2);
    expect(batch.status, "two more do not fit one place").toBe(402);
    expect(batch.error?.code).toBe("PAYMENT_REQUIRED");
    const listed = await apiJson<unknown[]>(page.request, `/api/v1/divisions/${divisionId}/entrants`);
    expect(listed.data?.length, "the refused batch wrote nothing").toBe(cap - 1);

    expect((await addTeams(page.request, divisionId, "Last", 1)).status, "the cap-th").toBe(201);
    expect((await addTeams(page.request, divisionId, "Extra", 1)).status, "the next").toBe(402);

    // The page renders the full division (the entrants tab) without a horizontal scroll.
    await page.goto(await divisionPath(page.request, divisionId, "?tab=entrants"));
    await expectNoHorizontalScroll(page);
  });

  test("a withdrawn entrant's place can be taken, and the withdrawn entrant cannot come back into a full division", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    await freshOrg(page, "plancap-wd");
    const { divisionId } = await seedFootballDivision(page.request, "Withdraw Cup");
    expect((await addTeams(page.request, divisionId, "Seed", cap)).status).toBe(201);
    const [first] = (await apiJson<{ id: string }[]>(page.request, `/api/v1/divisions/${divisionId}/entrants`)).data!;

    expect((await apiJson(page.request, `/api/v1/entrants/${first!.id}`, "PATCH", { status: "withdrawn" })).status).toBe(200);
    expect((await addTeams(page.request, divisionId, "Taker", 1)).status, "the freed place").toBe(201);
    const back = await apiJson(page.request, `/api/v1/entrants/${first!.id}`, "PATCH", { status: "confirmed" });
    expect(back.status, "Reinstate into a full division").toBe(402);
  });

  test("once the division has started, a late entry and a Reinstate go past the cap", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    await freshOrg(page, "plancap-live");
    const { divisionId } = await seedFootballDivision(page.request, "Live Cup");
    expect((await addTeams(page.request, divisionId, "Seed", cap)).status).toBe(201);
    const stage = await apiJson(page.request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: { legs: 1 } });
    expect(stage.status).toBe(201);
    const started = await apiJson(page.request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect([200, 201], "Start never asks the plan").toContain(started.status);

    expect((await addTeams(page.request, divisionId, "Late", 1)).status, "late entry past the cap").toBe(201);
    const all = (await apiJson<{ id: string; status: string }[]>(page.request, `/api/v1/divisions/${divisionId}/entrants`)).data!;
    expect(all.filter((e) => e.status !== "withdrawn").length, "the division holds more than the cap").toBeGreaterThan(cap);
    const target = all[0]!;
    expect((await apiJson(page.request, `/api/v1/entrants/${target.id}`, "PATCH", { status: "withdrawn" })).status).toBe(200);
    expect((await apiJson(page.request, `/api/v1/entrants/${target.id}`, "PATCH", { status: "confirmed" })).status, "Reinstate past the cap").toBe(200);

    await page.goto(await divisionPath(page.request, divisionId, "?tab=entrants"));
    await expectNoHorizontalScroll(page);
  });

  test("direct entrants and sign-ups share one allowance: the public places-left counts both, and the sign-up that would pass the cap waits", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    await freshOrg(page, "plancap-mix");
    const { competitionSlug, divisionId } = await seedFootballDivision(page.request, "Mixed Cup");
    const { slug: orgSlug } = await activeOrgSlug(page.request);
    const room = 3;
    const direct = cap - room;
    expect(
      (
        await apiJson(page.request, `/api/v1/divisions/${divisionId}/registration-settings`, "PUT", {
          enabled: true,
          entrant_kind: "team",
          fee_cents: 0,
          approval: "auto",
          form_fields: [],
          capacity: null,
        })
      ).status,
    ).toBe(200);
    expect((await addTeams(page.request, divisionId, "Direct", direct)).status).toBe(201);

    const info = async () => {
      const res = await apiJson<{ divisions: { division_id: string; remaining: number | null }[] }>(
        page.request,
        `/api/v1/public/orgs/${orgSlug}/competitions/${competitionSlug}/registration`,
      );
      return res.data!.divisions.find((d) => d.division_id === divisionId)!.remaining;
    };
    expect(await info(), "places left count the direct entrants").toBe(room);

    const statuses: string[] = [];
    for (let n = 1; n <= room + 1; n++) {
      const res = await apiJson<{ entries: { status: string }[] }>(page.request, `/api/v1/public/orgs/${orgSlug}/competitions/${competitionSlug}/register`, "POST", {
        contact: { name: `Rep ${n}`, email: `delivered+plancap-${TAG}-${n}@resend.dev` },
        privacy_consent: true,
        entries: [{ division_id: divisionId, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }],
      });
      statuses.push(res.data?.entries[0]?.status ?? `http ${res.status}`);
    }
    expect(statuses.slice(0, room).every((s) => s !== "waitlisted"), "the room left is taken").toBe(true);
    expect(statuses[room], "the sign-up past the cap waits").toBe("waitlisted");
    expect(await info(), "no place is left").toBe(0);
  });
});

// The other doors at the plan's figures, and the registration capacity an organiser may promise (plan limits PR 2). Same fresh Community
// org per test; every figure is READ from `plan_entitlements` (`communityLimit`), and "past the figure" is figure + 1.
test.describe.serial("teams, competitions and the registration capacity at the plan's figures", () => {
  const newCompetition = (request: APIRequestContext, name: string) =>
    apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${TAG}`, visibility: "public" });

  test("the cap-th saved team is accepted and the next is refused 402 naming teams.max", async ({ page }) => {
    const cap = await communityLimit("teams.max");
    expect(cap, "anti-vacuity: a cap a loop can reach").toBeGreaterThan(1);
    await freshOrg(page, "plancap-teams");
    const existing = (await apiJson<unknown[]>(page.request, "/api/v1/teams")).data!.length;
    for (let n = existing + 1; n <= cap; n++) {
      expect((await apiJson(page.request, "/api/v1/teams", "POST", { name: `Team ${n} ${TAG}` })).status, `team ${n} of ${cap}`).toBe(201);
    }
    const over = await apiJson(page.request, "/api/v1/teams", "POST", { name: `Over ${TAG}` });
    expect(over.status, "the team past the cap").toBe(402);
    expect(over.error, "the refusal names the saved-teams limit, not another plan limit").toMatchObject({ code: "PAYMENT_REQUIRED", feature_key: "teams.max" });
    expect((await apiJson<unknown[]>(page.request, "/api/v1/teams")).data!.length, "the refused team was not written").toBe(cap);
  });

  test("the cap-th active competition is accepted; archive one, create another, and reopening the first is the step that is refused", async ({ page }) => {
    const cap = await communityLimit("competitions.max_active");
    expect(cap, "anti-vacuity: a cap a loop can reach").toBeGreaterThan(0);
    await freshOrg(page, "plancap-comps");
    const made: string[] = [];
    for (let n = 1; n <= cap; n++) {
      const res = await newCompetition(page.request, `Season ${n}`);
      expect(res.status, `competition ${n} of ${cap}`).toBe(201);
      made.push(res.data!.id);
    }
    expect((await newCompetition(page.request, "Over")).status, "the competition past the cap").toBe(402);
    expect((await apiJson(page.request, `/api/v1/competitions/${made[0]}`, "PATCH", { status: "archived" })).status, "archive the first").toBe(200);
    expect((await newCompetition(page.request, "Replacement")).status, "the archived one freed its slot").toBe(201);
    const reopen = await apiJson(page.request, `/api/v1/competitions/${made[0]}`, "PATCH", { status: "draft" });
    expect(reopen.status, "reopening it needs a slot again: refused").toBe(402);
    // The competitions here are public, so the public-dashboard limit could answer too: the refusal must name the active-competition one.
    expect(reopen.error, "the refusal names the active-competitions limit").toMatchObject({ code: "PAYMENT_REQUIRED", feature_key: "competitions.max_active" });
  });

  test("a NEW capacity past the plan's cap is refused 422 CAPACITY_OVER_PLAN; one already stored above the cap is kept, lowered, but not raised", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    await freshOrg(page, "plancap-capacity");
    const { divisionId } = await seedFootballDivision(page.request, "Capacity Cup");
    const put = (capacity: number | null, closes_at: string | null = null) =>
      apiJson<{ capacity: number | null; closes_at: string | null }>(page.request, `/api/v1/divisions/${divisionId}/registration-settings`, "PUT", {
        enabled: true,
        entrant_kind: "team",
        fee_cents: 0,
        approval: "auto",
        form_fields: [],
        capacity,
        closes_at,
      });

    const over = await put(cap + 1);
    expect(over.status, "a new capacity past the cap").toBe(422);
    expect(over.error?.code).toBe("CAPACITY_OVER_PLAN");
    expect((over.error as { limit?: number }).limit, "the refusal carries the plan's limit").toBe(cap);
    expect((await put(cap)).status, "a capacity of exactly the cap").toBe(200);

    // The capacity a wider plan left in the row: put straight into the table, the way the data arrives after a downgrade.
    const stored = 2 * cap;
    await withDb((sql) => sql`update registration_settings set capacity = ${stored} where division_id = ${divisionId}`);
    const closes = "2031-01-01T00:00:00.000Z";
    const resave = await put(stored, closes);
    expect(resave.status, "the stored value, unchanged, with a new closes_at").toBe(200);
    expect(resave.data?.capacity, "the capacity stayed").toBe(stored);
    expect(new Date(resave.data?.closes_at ?? 0).toISOString(), "and the unrelated change landed").toBe(closes);
    expect((await put(stored + 1, closes)).status, "raising it").toBe(422);
    expect((await put(stored - 1, closes)).status, "lowering it, still above the cap").toBe(200);
  });
});

// Plan limits PR 2, task B4: the organiser's desk says where the entrant limit stands - near it, at it with who is waiting and the one
// offer, nothing once the division has started - on the entrants tab and on the registration hub's row. The sentences are the en
// dictionary's own with the figures put in (the cap READ from `plan_entitlements`, never typed), so a re-cut moves the test with it.
const ui = JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<string, string>;
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k]));
const grouped = (n: number) => new Intl.NumberFormat("en").format(n);
const form = (n: number) => new Intl.PluralRules("en").select(n);

test.describe.serial("the organiser's desk says where the entrant limit stands", () => {
  test("near the cap, then at it with someone waiting, then started: the strip follows, and the hub row carries it too", async ({ page }) => {
    const cap = await communityLimit("entrants.per_division.max");
    expect(cap, "anti-vacuity: a cap with a near band under it").toBeGreaterThan(4);
    await freshOrg(page, "plancap-desk");
    await dismissConsent(page);
    const { competitionSlug, divisionId } = await seedFootballDivision(page.request, "Desk Cup");
    const { slug: orgSlug } = await activeOrgSlug(page.request);
    const strip = page.getByTestId("plan-cap-notice");
    const entrantsTab = await divisionPath(page.request, divisionId, "?tab=entrants");

    // One place under the near band: nothing is drawn.
    const nearAt = Math.ceil((cap * 4) / 5);
    expect((await addTeams(page.request, divisionId, "Quiet", nearAt - 1)).status).toBe(201);
    await page.goto(entrantsTab);
    await expect(page.locator("#add-entrant")).toBeVisible({ timeout: 20_000 });
    await expect(strip, "under the near band: no strip").toHaveCount(0);

    // At 80%: the near line, with the dictionary's figures. No stage yet, so the format states no maximum and Pro raises the limit to ITS
    // OWN figure (read from the catalogue; a Pro with no limit reads the other sentence, which names none).
    const proRow = await planCapSql("entrants.per_division.max", "pro");
    expect(proRow, "premise: Pro has a row for places per division (undefined is no row)").not.toBeUndefined();
    const proPlaces: number | null = proRow ?? null;
    expect(proPlaces === null || proPlaces > cap, "premise: Pro raises the limit, or no near line would offer it").toBe(true);
    expect((await addTeams(page.request, divisionId, "Near", 1)).status).toBe(201);
    await page.goto(entrantsTab);
    await expect(strip).toHaveAttribute("data-limit-kind", "near", { timeout: 20_000 });
    await expect(page.getByTestId("plan-cap-limit")).toHaveText(
      proPlaces === null
        ? fill(ui[`planCap.nearNoMax.${form(nearAt)}`]!, { n: grouped(nearAt), cap: grouped(cap) })
        : fill(ui[`planCap.near.${form(nearAt)}`]!, { n: grouped(nearAt), cap: grouped(cap), max: grouped(proPlaces) }),
    );

    // Someone waits: registration is open and the division is about to fill; fill it, then sign two people up.
    expect(
      (
        await apiJson(page.request, `/api/v1/divisions/${divisionId}/registration-settings`, "PUT", {
          enabled: true, entrant_kind: "team", fee_cents: 0, approval: "auto", form_fields: [], capacity: null,
        })
      ).status,
    ).toBe(200);
    expect((await addTeams(page.request, divisionId, "Fill", cap - nearAt)).status).toBe(201);
    for (let n = 1; n <= 2; n++) {
      const res = await apiJson<{ entries: { status: string }[] }>(page.request, `/api/v1/public/orgs/${orgSlug}/competitions/${competitionSlug}/register`, "POST", {
        contact: { name: `Rep ${n}`, email: `delivered+plancap-desk-${TAG}-${n}@resend.dev` },
        privacy_consent: true,
        entries: [{ division_id: divisionId, entrant_kind: "team", team_name: `Waiting FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }],
      });
      expect(res.data?.entries[0]?.status, `sign-up ${n} waits`).toBe("waitlisted");
    }
    await page.goto(entrantsTab);
    await expect(strip).toHaveAttribute("data-limit-kind", "at", { timeout: 20_000 });
    await expect(page.getByTestId("plan-cap-limit")).toContainText(fill(ui["planCap.at"]!, { cap: grouped(cap) }));
    await expect(page.getByTestId("plan-cap-waiting")).toHaveText(fill(ui["planCap.atWaiting.other"]!, { count: 2 }));
    const offer = page.getByTestId("plan-cap-offer").locator("a");
    await expect(offer, "one offer").toHaveCount(1);
    await expect(offer).toHaveAttribute("href", /feature=entrants\.per_division\.max/);
    await expectNoHorizontalScroll(page);

    // The hub's row for the same division says so too, and its meter is measured against the cap.
    await page.goto(`/o/${orgSlug}/c/${competitionSlug}/registration`);
    const row = page.locator(`[data-registration-hub-row][data-division-id="${divisionId}"]`);
    await expect(row.getByTestId("plan-cap-notice")).toHaveAttribute("data-limit-kind", "at", { timeout: 20_000 });
    // No sign-up has been let in (the two wait) and every place is an entrant added here: the meter counts the places held - the same count
    // as the strip beside it - so it reads "32 of 32 places taken", never "0 of 32 registered" under "at your plan's limit".
    await expect(row).toContainText(fill(ui["reg.hub.row.capacity.places"]!, { count: grouped(cap), capacity: grouped(cap) }));
    await expect(row).not.toContainText(fill(ui["reg.hub.row.capacity.limited"]!, { count: 0, capacity: cap }));
    await expectNoHorizontalScroll(page);

    // Started: the plan no longer judges this division, so no plan strip is drawn on it.
    expect((await apiJson(page.request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: { legs: 1 } })).status).toBe(201);
    const started = await apiJson(page.request, `/api/v1/divisions/${divisionId}/start`, "POST");
    expect([200, 201], "Start never asks the plan").toContain(started.status);
    await page.goto(entrantsTab);
    await expect(page.locator("#add-entrant").or(page.getByTestId("entrants-roster-locked")).first()).toBeVisible({ timeout: 20_000 });
    // The plan no longer judges it: no limit part. The two sign-ups still wait and a league holds 100, so the waiting line is true and stays.
    await expect(strip, "a started division carries no plan-limit line").toHaveAttribute("data-limit-kind", "none");
    await expect(page.getByTestId("plan-cap-limit"), "no plan-limit part on a started division").toHaveCount(0);
    await expect(page.getByTestId("plan-cap-room"), "the two waiting sign-ups are still told about").toBeVisible();
  });
});
