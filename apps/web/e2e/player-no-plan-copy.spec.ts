import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { TAG, apiJson, communityLimit, divisionPath } from "./helpers";
import { dismissConsent, freshOrg } from "./directory-kit";
import { activeOrgSlug } from "./spectator-w2-kit";
import { assertPlayerCopyClean, planCapFragments, scanPlayerCopy, type PlayerPage } from "../src/lib/player-plan-copy";

// Plan limits PR 2, task B4: a PLAYER is told none of the plan. The organiser's desk says "Pro raises this to ...", the cap and what an
// upgrade saves; the public pages say "Full · join the waiting list" and nothing else. This reads every public page a player can open for a
// Community division that is FULL with someone waiting (the one state a leak would show in), in all four languages, as a reader sees them
// (`innerText` of the body: scripts and styles are not read), against the organiser's own plan-cap sentences and each language's upgrade
// words (`lib/player-plan-copy.ts`).
//
// Anti-vacuity, three ways: the sweep reports how many pages it read and fails under 8; an EMPTY page is a failure, not a pass; and the
// scanner is shown to FIND a leak - it is pointed at the organiser's own desk page for the same division, which says all of it. A scan that
// cannot flag the desk proves nothing about the player's pages.
test.use({ storageState: { cookies: [], origins: [] } });

const LOCALES = ["en", "es", "fr", "nl"] as const;
const dictOf = (locale: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../src/dictionaries/${locale}/ui.json`, import.meta.url)), "utf8")) as Record<string, string>;

test("every public page of a full Community division is free of plan wording, in every language", async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  const cap = await communityLimit("entrants.per_division.max");
  expect(cap, "anti-vacuity: a cap a batch can reach").toBeGreaterThan(4);
  await freshOrg(page, "noplancopy");
  await dismissConsent(page);
  const { slug: orgSlug } = await activeOrgSlug(page.request);
  const comp = (
    await apiJson<{ id: string; slug: string }>(page.request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `No Plan Copy ${TAG}`, visibility: "public" })
  ).data!;
  const div = (
    await apiJson<{ id: string; slug: string }>(page.request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name: "Premier",
      sport_key: "football",
      variant_key: "11-a-side",
      config: {},
    })
  ).data!;
  expect(
    (
      await apiJson(page.request, `/api/v1/divisions/${div.id}/registration-settings`, "PUT", {
        enabled: true, entrant_kind: "team", fee_cents: 0, approval: "auto", form_fields: [], capacity: null,
      })
    ).status,
  ).toBe(200);
  expect((await apiJson(page.request, `/api/v1/divisions/${div.id}/entrants`, "POST", Array.from({ length: cap - 1 }, (_, i) => ({ kind: "team", display_name: `Seed ${i + 1}`, members: [] })))).status, "one place under the cap").toBe(201);

  // The last place goes to the first sign-up (its status page is a registration's), and the second waits (its page is the waiting list's).
  const capabilities: { group_id: string; access_token: string }[] = [];
  for (let n = 1; n <= 2; n++) {
    const res = await apiJson<{ group_id: string; access_token: string; entries: { status: string }[] }>(
      page.request,
      `/api/v1/public/orgs/${orgSlug}/competitions/${comp.slug}/register`,
      "POST",
      {
        contact: { name: `Rep ${n}`, email: `delivered+noplancopy-${TAG}-${n}@resend.dev` },
        privacy_consent: true,
        entries: [{ division_id: div.id, entrant_kind: "team", team_name: `Waiting FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} }],
      },
    );
    const status = res.data?.entries[0]?.status;
    if (n === 1) expect(status, "the first sign-up takes the last place").not.toBe("waitlisted");
    else expect(status, "the second waits: the division is full").toBe("waitlisted");
    capabilities.push({ group_id: res.data!.group_id, access_token: res.data!.access_token });
  }

  const dicts = Object.fromEntries(LOCALES.map((l) => [l, dictOf(l)])) as Record<(typeof LOCALES)[number], Record<string, string>>;
  const fragments = Object.fromEntries(LOCALES.map((l) => [l, planCapFragments(dicts[l])]));
  expect(fragments.en!.length, "anti-vacuity: the organiser's plan-cap sentences give the scanner phrases to look for").toBeGreaterThan(3);

  const baseURL = testInfo.project.use.baseURL!;
  const routes: [string, string][] = [
    ["organisation", `/live/${orgSlug}`],
    ["competition", `/live/${orgSlug}/${comp.slug}`],
    ["division", `/live/${orgSlug}/${comp.slug}/${div.slug}`],
    ["register", `/live/${orgSlug}/${comp.slug}/register`],
    ["registration status", `/live/${orgSlug}/${comp.slug}/register/status?rid=${capabilities[0]!.group_id}&token=${capabilities[0]!.access_token}`],
    ["waiting-list status", `/live/${orgSlug}/${comp.slug}/register/status?rid=${capabilities[1]!.group_id}&token=${capabilities[1]!.access_token}`],
  ];

  const pages: PlayerPage[] = [];
  for (const locale of LOCALES) {
    // A player: signed out, in this language.
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    await context.addCookies([{ name: "seazn_locale", value: locale, url: baseURL }]);
    await context.addInitScript(() => {
      localStorage.setItem("seazn_cookie_consent", "rejected");
      localStorage.setItem("seazn_cookie_consent_version", "2026-07-09");
    });
    const reader = await context.newPage();
    for (const [name, path] of routes) {
      const res = await reader.goto(path, { waitUntil: "load" });
      expect(res?.status(), `${name} in ${locale}`).toBe(200);
      const text = await reader.locator("body").innerText();
      pages.push({ where: `${name} (${path.split("?")[0]})`, locale, text });
      if (name === "register") {
        // The page opens on the Who step; the division card - and its "Full - join the waiting list" - is on the Entries step, one Continue
        // later (the server markup holds only the first step). A sweep that read the page at load would see none of the card, and a plan
        // line mounted on the card would pass it: so go to the step a player really reads, and read that too.
        await reader.locator("#reg-who-name").fill("Plan Copy Reader");
        await reader.locator("#reg-who-email").fill(`delivered+noplancopy-reader-${TAG}-${locale}@resend.dev`);
        await reader.getByRole("checkbox").first().check().catch(() => undefined);
        await reader.locator("#reg-who-dob").fill("1990-04-12").catch(() => undefined);
        await reader.getByTestId("reg-next").click();
        const full = dicts[locale]!["register.capacity.fullWaitlist"]!.replace(/\s+/g, " ");
        await expect(reader.locator("body"), `the Entries step tells a player the division is full in ${locale}`).toContainText(full);
        pages.push({ where: `register, Entries step (${path.split("?")[0]})`, locale, text: await reader.locator("body").innerText() });
      }
    }
    await context.close();
  }

  const scan = scanPlayerCopy(pages, { fragments });
  console.log(`player plan-copy sweep: pagesChecked=${scan.checked} findings=${scan.findings.length} empty=${scan.empty} locales=${LOCALES.length} routes=${routes.length}`);
  // Every route in every language, plus the register page's Entries step in every language (read after the Who step above).
  expect(scan.checked, "every route in every language was read").toBe(routes.length * LOCALES.length + LOCALES.length);
  assertPlayerCopyClean(scan, 8);

  // The control: the same scanner, pointed at the organiser's own page for this division, finds what the player's pages must not have.
  await page.goto(await divisionPath(page.request, div.id, "?tab=entrants"));
  await expect(page.getByTestId("plan-cap-notice")).toBeVisible({ timeout: 20_000 });
  const desk = await page.locator("body").innerText();
  const control = scanPlayerCopy([{ where: "the organiser's desk", locale: "en", text: desk }], { fragments });
  expect(control.findings.length, "the scanner finds the plan wording on the organiser's own page").toBeGreaterThan(0);
});
