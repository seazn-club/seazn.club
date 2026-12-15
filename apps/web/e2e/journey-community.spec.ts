import { test, expect } from "@playwright/test";
import {
  TAG,
  apiJson,
  activeOrg,
  addEntrantsViaApi,
  communityLimit,
  createCompetitionViaUi,
  createStageAndGenerate,
  scoreRemainingFixtures,
  divisionPath,
} from "./helpers";
import { TV_VIEWPORT, onAir } from "./support/channel-kit";

// The free tier runs a real (small) tournament end-to-end, and every plan
// ceiling bites with the contextual UpgradeGate (`data-feature` carries the
// same feature_key as the 402 — the stable selector).
test.use({ storageState: "e2e/.auth/community.json" });

test.describe.serial("community lifecycle", () => {
  const PLAYERS = ["North", "East", "South", "West"];
  let competitionId: string;
  let competitionSlug: string;
  let divisionId: string;
  let divisionSlug: string;
  let crowdedDivisionId: string; // created in the limits test; never started
  let limitsCompetitionId: string; // the limits test's own competition
  let fixtureIds: string[] = [];

  test("run a full small tournament on the free plan", async ({ page, request }) => {
    // On CI the dev server pays first-compile for the slideshow AND the public
    // division page inside this single test — 60s is not enough on a 2-core
    // runner (Turbopack took ~14s + ~19s for those two routes alone).
    test.slow();

    // A failed earlier attempt leaves its competition behind, and BOTH free
    // ceilings then 402 the wizard on retry: competitions.max_active counts
    // draft/published/live, and dashboard.public.max counts public rows in
    // ANY status. Retire leftovers on both axes (TAG differs per attempt —
    // match on the stable prefix).
    const leftovers = await apiJson<{ items: { id: string; name: string }[] }>(
      request,
      "/api/v1/competitions",
    );
    for (const c of leftovers.data?.items ?? []) {
      if (c.name.startsWith("Village Cup ") || c.name.startsWith("Limits ")) {
        await apiJson(request, `/api/v1/competitions/${c.id}`, "PATCH", {
          status: "archived",
          visibility: "private",
        });
      }
    }

    competitionId = await createCompetitionViaUi(page, `Village Cup ${TAG}`, "public");
    const comp = await apiJson<{ slug: string }>(request, `/api/v1/competitions/${competitionId}`);
    competitionSlug = comp.data!.slug;

    const div = await apiJson<{ id: string; slug: string }>(
      request,
      `/api/v1/competitions/${competitionId}/divisions`,
      "POST",
      {
        name: "Village",
        sport_key: "generic",
        variant_key: "score",
        config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
      },
    );
    expect(div.status).toBe(201);
    divisionId = div.data!.id;
    divisionSlug = div.data!.slug;

    const bulk = await addEntrantsViaApi(request, divisionId, PLAYERS);
    expect(bulk.status).toBeLessThan(300);

    const gen = await createStageAndGenerate(request, divisionId);
    fixtureIds = gen.fixtureIds;
    expect(fixtureIds.length).toBe(6); // 4 entrants, single RR

    // Start from the console (same UI moment the pro journey exercises).
    // Fixtures are pre-generated → quick-start refreshes without redirecting;
    // poll the API for the status flip (the button label churns meanwhile).
    await page.goto(await divisionPath(page.request, divisionId));
    await page.getByRole("button", { name: "Start tournament" }).click();
    // Start now confirms first (design 2026-09-20) — the button opens a dialog
    // and POSTs nothing. Selected by testid, not by copy: the confirm carries
    // the same "Start tournament" label as the trigger.
    //
    // The competition is still a PUBLIC DRAFT (the wizard creates drafts and
    // Start never publishes one), so the confirmation says it is listed once published
    // and links to its settings — owner decision 2026-09-27. The pro journey
    // publishes first and sees no note: the other half of the pair.
    const draftNote = page.getByTestId("start-confirm-draft");
    await expect(draftNote).toHaveText(/^Still a draft\. Listed once you publish\./);
    await expect(draftNote.getByRole("link")).toHaveAttribute(
      "href",
      new RegExp(`/c/${competitionSlug}/settings$`),
    );
    await page.getByTestId("start-confirm-confirm").click();
    await expect
      .poll(
        async () =>
          (await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data
            ?.status,
        { timeout: 20_000 },
      )
      .toBe("active");

    await scoreRemainingFixtures(request, fixtureIds);

    // Standings render for the free org (names render as rowheaders).
    await page.goto(await divisionPath(page.request, divisionId, "?tab=standings"));
    for (const name of PLAYERS) {
      await expect(page.getByRole("row", { name: new RegExp(`\\b${name}\\b`) }).first()).toBeVisible(
        { timeout: 20_000 },
      );
    }

    // Slideshow page renders (live updates are Pro; the noticeboard is not). Hall TV slideshow (Task 9): the board is the channel,
    // a TV screen (1920x1080: no phone width for it), and its frame names the division it shows.
    await page.setViewportSize(TV_VIEWPORT);
    await page.goto(`/slideshow/divisions/${divisionId}`);
    await onAir(page);
    await expect(page.getByTestId("tvc-division")).toContainText("Village", { timeout: 20_000 });

    // Public site + JSON — community gets its public dashboard. The division
    // page defaults to the schedule tab; names as bare text hide in a filter
    // <option>, so anchor on the visible fixture links.
    const orgSlug = (await activeOrg(page)).slug;
    await page.goto(`/live/${orgSlug}/${competitionSlug}/${divisionSlug}`);
    await expect(
      page.getByRole("link", { name: new RegExp(`\\b${PLAYERS[0]!}\\b`) }).first(),
    ).toBeVisible({ timeout: 20_000 });
    const pub = await apiJson<unknown[]>(
      request,
      `/api/v1/public/orgs/${orgSlug}/competitions/${competitionSlug}/divisions/${divisionSlug}/standings`,
    );
    expect(pub.status).toBe(200);
  });

  test("the entrant over the community cap is blocked: 402 + contextual upgrade gate", async ({
    page,
    request,
  }) => {
    // Retire the Village Cup so its public row does not occupy the community
    // dashboard.public.max = 1 slot (this test's Limits comp is private, so the
    // active-competition cap has room either way).
    if (competitionId) {
      await apiJson(request, `/api/v1/competitions/${competitionId}`, "PATCH", {
        status: "archived",
        visibility: "private",
      });
    }
    const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
      name: `Limits ${TAG}`,
      visibility: "private",
    });
    limitsCompetitionId = comp.data!.id;
    const div = await apiJson<{ id: string }>(
      request,
      `/api/v1/competitions/${comp.data!.id}/divisions`,
      "POST",
      {
        name: "Open",
        sport_key: "generic",
        variant_key: "score",
        config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
      },
    );
    crowdedDivisionId = div.data!.id;

    // The community entrant cap, read from the matrix rather than hard-coded —
    // it has been moved by migrations more than once (V319 32 → 64, the plan-limits
    // re-cut back down) and a typed figure went green-then-red each time. Deriving
    // it keeps the assertion from drifting with the packaging again.
    const entrantCap = await communityLimit("entrants.per_division.max");

    // exactly `entrantCap` fit…
    const filled = await addEntrantsViaApi(
      request,
      crowdedDivisionId,
      Array.from({ length: entrantCap }, (_, i) => `P${i + 1}`),
    );
    expect(filled.status).toBeLessThan(300);

    // …the one over the cap 402s with the feature key…
    const overflow = await apiJson(
      request,
      `/api/v1/divisions/${crowdedDivisionId}/entrants`,
      "POST",
      { kind: "individual", display_name: "One Too Many" },
    );
    expect(overflow.status).toBe(402);
    expect(overflow.error?.code).toBe("PAYMENT_REQUIRED");

    // …and the same attempt through the panel renders the UpgradeGate.
    //
    // TWO prompts carry this key at the limit, and they are told apart on purpose. The desk's plan-limit notice (above the add form)
    // offers a COMPACT UpgradeGate: an anchor, inside `plan-cap-offer`, there from the page load. The refusal of the add renders the
    // full UpgradeGate: a div, only after the click. `a[...]` and `div[...]` are the two, and neither can satisfy the other.
    const KEY = '[data-feature="entrants.per_division.max"]';
    const noticeOffer = page.getByTestId("plan-cap-offer").locator(`a${KEY}`);
    const refusalGate = page.locator(`div${KEY}`);
    await page.goto(await divisionPath(page.request, crowdedDivisionId, "?tab=entrants"));
    // Before the click: the notice's prompt is the only one on the page, and the refusal's is not there yet.
    await expect(noticeOffer, "the notice offers the raise at the limit, from the page load").toBeVisible({ timeout: 20_000 });
    await expect(page.locator(KEY), "before the add: the notice's prompt alone").toHaveCount(1);
    await expect(refusalGate, "before the add: no refusal prompt yet").toHaveCount(0);
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Gate Trigger");
    await page.getByRole("button", { name: "Add entrant", exact: true }).click();
    // After the click: the refusal's own prompt, which the notice's anchor cannot be.
    await expect(refusalGate, "the refused add renders its own UpgradeGate").toBeVisible({ timeout: 20_000 });
    await expect(refusalGate.locator("xpath=ancestor-or-self::*[@data-testid='plan-cap-offer']"), "and it is not the notice's").toHaveCount(0);
    // Both are on the page, each once, and the notice's is still there.
    await expect(page.locator(KEY), "after the add: the notice's prompt and the refusal's").toHaveCount(2);
    await expect(noticeOffer).toHaveCount(1);
  });

  test("5th division in a competition is Pro-only (free cap: 4)", async ({ request }) => {
    const GENERIC = {
      sport_key: "generic",
      variant_key: "score",
      config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
    };
    // The limits competition holds one division; divisions 2–4 fit the V319 cap…
    for (const name of ["Reserves", "Thirds", "Fourths"]) {
      const fit = await apiJson(
        request,
        `/api/v1/competitions/${limitsCompetitionId}/divisions`,
        "POST",
        { name, ...GENERIC },
      );
      expect(fit.status).toBe(201);
    }
    // …the 5th is the paid layer.
    const fifth = await apiJson(
      request,
      `/api/v1/competitions/${limitsCompetitionId}/divisions`,
      "POST",
      { name: "Fifths", ...GENERIC },
    );
    expect(fifth.status).toBe(402);
    expect(fifth.error?.code).toBe("PAYMENT_REQUIRED");
  });

  test("the active-competition ceiling bites in the wizard", async ({ page, request }) => {
    // Community runs up to `competitions.max_active` competitions — read from
    // the matrix, since V319 moved it (5 → 10) and a hard-coded "2nd competition
    // 402s" quietly came back 201. The Limits comp already holds a slot; create
    // up to the cap, then the next 402s. Loop rather than count: sibling specs
    // sharing this community org may already occupy slots.
    const maxActive = await communityLimit("competitions.max_active");
    const fillIds: string[] = [];
    let ceiling: Awaited<ReturnType<typeof apiJson>> | null = null;
    for (let i = 0; i <= maxActive; i++) {
      const r = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31",
        name: `Ceiling ${i} ${TAG}`,
        visibility: "private",
      });
      if (r.status === 402) {
        ceiling = r;
        break;
      }
      expect(r.status).toBe(201);
      fillIds.push(r.data!.id);
    }
    expect(ceiling?.status).toBe(402);
    // The server's refusal is the authority, and it names the quota that bit
    // (the message is `Plan upgrade required: <feature>`).
    expect(ceiling?.error?.code).toBe("PAYMENT_REQUIRED");
    expect(ceiling?.error?.message).toContain("competitions.max_active");
    // …on the template path too: a create from a template is a create for the
    // quota, and the server refuses it at the ceiling whatever the page shows.
    const fromTemplate = await apiJson(request, "/api/v1/competitions/from-template", "POST", {
      template_key: "super-groups",
      name: `Ceiling template ${TAG}`,
      ends_on: "2030-12-31",
      visibility: "private",
      sport_key: "generic",
      variant_key: "score",
      entrant_kind: "individual",
      entrant_count: 12,
    });
    expect(fromTemplate.status).toBe(402);
    expect(fromTemplate.error?.code).toBe("PAYMENT_REQUIRED");
    expect(fromTemplate.error?.message).toContain("competitions.max_active");

    // …and the wizard says so UP FRONT (#319) instead of letting the organiser
    // fill a form that is refused on submit: the limit notice (with its upgrade
    // gate for the quota that bit) is shown, and "Start from blank" and every
    // template card are disabled — there is no path to the form at the ceiling.
    await page.goto("/competitions/new");
    await expect(page.getByTestId("template-gallery")).toBeVisible({ timeout: 20_000 });
    const notice = page.getByTestId("template-create-blocked");
    await expect(notice).toBeVisible();
    await expect(notice.locator('[data-feature="competitions.max_active"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("template-start-blank")).toBeDisabled();
    // `button[...]` — the card's own sport chip and over-limit line share the testid prefix but are not buttons.
    const cards = page.locator('button[data-testid^="template-card-"]');
    const cardCount = await cards.count();
    expect(cardCount, "the gallery lists the catalog's templates").toBeGreaterThan(0);
    for (let i = 0; i < cardCount; i++) {
      await expect(cards.nth(i), `template card ${i} is disabled at the ceiling`).toBeDisabled();
    }
    // Nothing opened: no blank form, no detail sheet.
    await expect(page.getByPlaceholder("Summer Championship 2026")).toHaveCount(0);

    // Free the slots this test consumed so sibling specs on the shared community
    // org keep their quota.
    for (const id of fillIds) {
      await apiJson(request, `/api/v1/competitions/${id}`, "PATCH", {
        status: "archived",
        visibility: "private",
      });
    }
  });

  test("plain exports are free since V285 (branded chrome stays Pro)", async ({ request }) => {
    // V285 flipped community `exports` to true — clean tables + "Powered by
    // seazn.club" footer; `exports.branded` (courtside chrome) stays Pro.
    const res = await request.get(
      `/api/v1/competitions/${competitionId}/exports/timetable`,
    );
    expect(res.status()).toBe(200);
  });

  test("advanced formats (ladder) are gated for community", async ({ request }) => {
    // Use the un-started limits division — stage edits on an active division
    // would fail for lifecycle reasons before the paywall is consulted.
    const res = await apiJson(request, `/api/v1/divisions/${crowdedDivisionId}/stages`, "POST", {
      seq: 1,
      kind: "ladder",
      name: "Ladder",
      config: { challengeRange: 2 },
    });
    expect(res.status).toBe(402);
    expect(res.error?.code).toBe("PAYMENT_REQUIRED");
  });
});
