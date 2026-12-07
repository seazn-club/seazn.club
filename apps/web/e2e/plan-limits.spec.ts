import { test, expect, type APIRequestContext } from "@playwright/test";
import { TAG, apiJson, communityLimit, divisionPath, expectNoHorizontalScroll } from "./helpers";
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
