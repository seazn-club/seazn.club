import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { activeOrg, apiJson, createCompetitionViaUi, loginUi, TAG } from "./helpers";

// Social-card regression net (PR #128 + home og:image fix). Two bugs it
// pins down: (1) the shared competition page emitted NO meta description /
// og:description / twitter:description when the competition had no
// description text — this Next build does not cascade the root layout's
// description; (2) the home page's page-level `openGraph` object replaced
// the inherited one wholesale, silently dropping the root file-convention
// og:image. Meta tags live in the server-rendered HTML, so assertions run
// on the fetched document, not the hydrated DOM.

function metaContent(html: string, attr: "name" | "property", key: string): string | null {
  // Next emits attribute orders both ways depending on the tag source.
  const a = html.match(new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`));
  const b = html.match(new RegExp(`<meta[^>]*content="([^"]*)"[^>]*${attr}="${key}"`));
  return a?.[1] ?? b?.[1] ?? null;
}

async function expectFullSocialCard(
  request: APIRequestContext,
  path: string,
): Promise<void> {
  const res = await request.get(path);
  expect(res.status(), `${path} should render`).toBe(200);
  const html = await res.text();

  for (const [attr, key] of [
    ["name", "description"],
    ["property", "og:description"],
    ["name", "twitter:description"],
  ] as const) {
    expect(metaContent(html, attr, key), `${path} must emit ${key}`).toBeTruthy();
  }

  const image = metaContent(html, "property", "og:image");
  expect(image, `${path} must emit og:image`).toBeTruthy();
  // The host comes from siteOrigin() (env-dependent: with no origin env set, as on a local or CI
  // harness server, http://localhost:3000; the real host on stg) — fetch the path against the server under test so
  // the assertion is host-agnostic and only proves the image route exists.
  const { pathname, search } = new URL(image!, res.url());
  const img = await request.get(pathname + search);
  expect(img.status(), `og:image of ${path} must be fetchable`).toBe(200);
  expect(img.headers()["content-type"], `og:image of ${path} must be an image`).toContain("image/");
}

test.describe("social cards (SEO meta)", () => {
  test("home emits a complete card including the root og:image", async ({ request }) => {
    await expectFullSocialCard(request, "/en");
  });

  test("marketing pages inherit the root card", async ({ request }) => {
    await expectFullSocialCard(request, "/pricing");
  });

  test("the chess page has its own card; another sport page keeps the root one", async ({ request }) => {
    await expectFullSocialCard(request, "/en/sports/chess");
    const imageOf = async (path: string) => {
      const html = await (await request.get(path)).text();
      return new URL(metaContent(html, "property", "og:image")!).pathname;
    };
    expect(await imageOf("/en/sports/chess")).toBe("/og/chess.png");
    expect(await imageOf("/en/sports/tennis")).toBe("/opengraph-image");
  });

  test("shared competition page emits a complete card even without a description", async ({
    page,
    request,
  }) => {
    // The wizard has no description field — exactly the state that used to
    // produce description: undefined and an empty card.
    await createCompetitionViaUi(page, `SEO Card ${TAG}`);
    const org = await activeOrg(page);
    const slug = page.url().match(/\/c\/([^/?]+)$/)![1]!;
    await expectFullSocialCard(request, `/live/${org.slug}/${slug}`);
  });

  test("/pricing emits SoftwareApplication, FAQPage, and BreadcrumbList JSON-LD matching live offers", async ({ request }) => {
    const res = await request.get("/en/pricing");
    expect(res.status()).toBe(200);
    const html = await res.text();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) =>
      JSON.parse(m[1]!) as { "@type": string; offers?: { price: string }[]; mainEntity?: unknown[] },
    );
    const app = blocks.find((b) => b["@type"] === "SoftwareApplication");
    const faq = blocks.find((b) => b["@type"] === "FAQPage");
    const crumb = blocks.find((b) => b["@type"] === "BreadcrumbList");
    expect(app?.offers?.some((o) => o.price === "0")).toBe(true);
    expect((app?.offers?.length ?? 0)).toBeGreaterThanOrEqual(2);
    expect((faq?.mainEntity?.length ?? 0)).toBeGreaterThan(3);
    expect(crumb).toBeDefined();
  });

  test("public club, competition, empty division, and cancelled/scheduled fixtures emit canonicals, noindex, SportsOrganization, and timezone-offset SportsEvent JSON-LD", async ({
    browser,
    playwright,
    baseURL,
  }) => {
    const ownerCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    await loginUi(ownerPage, `delivered+seo-${TAG}@resend.dev`);
    const ownerReq = ownerPage.request;
    const orgsRes = await apiJson<{ id: string; slug: string }[]>(ownerReq, "/api/orgs");
    expect(orgsRes.status).toBe(200);
    const org = orgsRes.data![0]!;
    const tzPatch = await apiJson(ownerReq, `/api/orgs/${org.id}`, "PATCH", { timezone: "Europe/London" });
    expect(tzPatch.status, JSON.stringify(tzPatch.error)).toBe(200);

    const orgSlug = org.slug;
    const anon = await playwright.request.newContext({ baseURL });
    try {
      // 1. Fresh empty org: club hub is 200 + canonical + noindex until a competition is published.
      const emptyRes = await anon.get(`/live/${orgSlug}`);
      expect(emptyRes.status()).toBe(200);
      const emptyHtml = await emptyRes.text();
      expect(emptyHtml).toMatch(/rel="canonical"[^>]*href="[^"]*\/live\//);
      expect(emptyHtml).toContain(`name="robots" content="noindex, nofollow"`);

      // 2. Publish competition with one empty division + one fixture division (scheduled + double-walkover fixture).
      const comp = await apiJson<{ id: string; slug: string }>(ownerReq, "/api/v1/competitions", "POST", {
        org_id: org.id,
        name: `SEO Open ${TAG}`,
        visibility: "public",
        starts_on: "2026-07-10",
        ends_on: "2026-07-12",
      });
      expect(comp.status, JSON.stringify(comp.error)).toBe(201);
      const compId = comp.data!.id;
      const compSlug = comp.data!.slug;

      const emptyDiv = await apiJson<{ slug: string }>(ownerReq, `/api/v1/competitions/${compId}/divisions`, "POST", {
        name: "Empty Div",
        sport_key: "generic",
        variant_key: "score",
        config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
      });
      expect(emptyDiv.status, JSON.stringify(emptyDiv.error)).toBe(201);

      const mainDiv = await apiJson<{ id: string; slug: string }>(ownerReq, `/api/v1/competitions/${compId}/divisions`, "POST", {
        name: "Main Div",
        sport_key: "generic",
        variant_key: "score",
        config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
      });
      expect(mainDiv.status, JSON.stringify(mainDiv.error)).toBe(201);
      const divId = mainDiv.data!.id;
      const divSlug = mainDiv.data!.slug;

      for (const name of ["Alpha", "Beta", "Gamma", "Delta"]) {
        const added = await apiJson<{ id: string }>(ownerReq, `/api/v1/divisions/${divId}/entrants`, "POST", {
          kind: "team",
          display_name: name,
        });
        expect(added.status, JSON.stringify(added.error)).toBe(201);
      }

      const stage = await apiJson<{ id: string }>(ownerReq, `/api/v1/divisions/${divId}/stages`, "POST", {
        name: "League",
        seq: 1,
        kind: "league",
      });
      expect(stage.status, JSON.stringify(stage.error)).toBe(201);

      const gen = await apiJson(ownerReq, `/api/v1/stages/${stage.data!.id}/generate`, "POST", {});
      expect(gen.status, JSON.stringify(gen.error)).toBe(200);

      const fxList = await apiJson<{ id: string }[]>(ownerReq, `/api/v1/divisions/${divId}/fixtures`);
      expect(fxList.status).toBe(200);
      expect(fxList.data!.length).toBeGreaterThanOrEqual(2);
      const fx1Id = fxList.data![0]!.id;
      const fx2Id = fxList.data![1]!.id;

      const sched = await apiJson(ownerReq, `/api/v1/fixtures/${fx1Id}`, "PATCH", {
        scheduled_at: "2026-07-12T14:00:00.000Z",
      });
      expect(sched.status, JSON.stringify(sched.error)).toBe(200);

      const pub = await apiJson(ownerReq, `/api/v1/competitions/${compId}`, "PATCH", { status: "published" });
      expect(pub.status, JSON.stringify(pub.error)).toBe(200);

      const started = await apiJson(ownerReq, `/api/v1/divisions/${divId}/start`, "POST");
      expect(started.status, JSON.stringify(started.error)).toBe(200);

      const dblWalkover = await apiJson(ownerReq, `/api/v1/fixtures/${fx2Id}/events`, "POST", {
        expected_seq: 0,
        type: "core.forfeit",
        payload: { by: "both", reason: "walkover" },
      });
      expect(dblWalkover.status, JSON.stringify(dblWalkover.error)).toBe(201);

      // Verify club hub dropped noindex & emits SportsOrganization.
      await expect
        .poll(async () => {
          const html = await (await anon.get(`/live/${orgSlug}`)).text();
          return !html.includes(`name="robots" content="noindex`) && html.includes(`"SportsOrganization"`);
        }, { timeout: 10_000 })
        .toBe(true);

      // Verify competition landing emits canonical & SportsEvent.
      const compHtml = await (await anon.get(`/live/${orgSlug}/${compSlug}`)).text();
      expect(compHtml).toContain(`rel="canonical"`);
      expect(compHtml).toContain(`"SportsEvent"`);

      // Verify empty division is noindexed while populated division is indexable.
      const emptyDivHtml = await (await anon.get(`/live/${orgSlug}/${compSlug}/${emptyDiv.data!.slug}`)).text();
      expect(emptyDivHtml).toContain(`name="robots" content="noindex, nofollow"`);

      const mainDivHtml = await (await anon.get(`/live/${orgSlug}/${compSlug}/${divSlug}`)).text();
      expect(mainDivHtml).not.toContain(`name="robots" content="noindex`);

      // Verify scheduled fixture startDate carries Europe/London summer offset (+01:00) & canonical.
      const fx1Html = await (await anon.get(`/live/${orgSlug}/${compSlug}/${divSlug}/fixtures/${fx1Id}`)).text();
      expect(fx1Html).toContain(`rel="canonical"`);
      expect(fx1Html).not.toContain(`name="robots" content="noindex`);
      const fx1Ld = JSON.parse(fx1Html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]!) as {
        startDate?: string;
      };
      expect(fx1Ld.startDate).toBe("2026-07-12T15:00:00+01:00");

      // Verify voided/double-walkover fixture carries noindex + canonical.
      const fx2Html = await (await anon.get(`/live/${orgSlug}/${compSlug}/${divSlug}/fixtures/${fx2Id}`)).text();
      expect(fx2Html).toContain(`rel="canonical"`);
      expect(fx2Html).toContain(`name="robots" content="noindex, nofollow"`);
    } finally {
      await anon.dispose();
      await ownerCtx.close();
    }
  });
});
