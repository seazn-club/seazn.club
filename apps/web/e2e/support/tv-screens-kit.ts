// Seeding and reading for the organiser's Screens panel specs (hall TV court screens, Task 9): `e2e/tv/organiser-panel.spec.ts`
// (desktop, the full flow with signed-out TV statuses) and `e2e/mobile/screens-panel.spec.ts` (the seven widths). Not a spec (no
// `.spec.ts` suffix), so no project selects it.
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { TAG, activeOrg, addEntrantsViaApi, apiJson, createStageAndGenerate, seedVenueWithCourts, withDb } from "../helpers";

export interface ScreensRig {
  competitionId: string;
  compSlug: string;
  orgSlug: string;
  courts: { id: string; name: string }[];
}

/** A competition with three courts, each of the first `placed` holding one match of a four-entrant badminton league (six fixtures); the
 *  rest are courts of the venue that hold nothing (and so are not on the panel). `label` and a nonce keep one run's rows apart. */
export async function seedScreensRig(page: Page, request: APIRequestContext, label: string, placed: number): Promise<ScreensRig> {
  const org = await activeOrg(page);
  const nonce = Math.random().toString(36).slice(2, 7);
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Screens ${label} ${TAG}-${nonce}`,
    visibility: "public",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data.id}/divisions`, "POST", {
    name: "Open singles",
    sport_key: "badminton",
    variant_key: "bwf",
  });
  if (div.status >= 300 || !div.data) throw new Error(`division → ${div.status} ${JSON.stringify(div.error)}`);
  const names = ["Hana", "Arun", "Mei", "Joost"].map((n) => `${n} ${nonce}`);
  const ents = await addEntrantsViaApi(request, div.data.id, names);
  if (ents.status >= 300 || ents.ids.length !== names.length) throw new Error(`entrants → ${ents.status}`);
  const { fixtureIds } = await createStageAndGenerate(request, div.data.id, { kind: "league", name: "League" });
  const started = await apiJson(request, `/api/v1/divisions/${div.data.id}/start`, "POST");
  expect(started.status, `division start: ${JSON.stringify(started.error)}`).toBeLessThan(300);
  const { courts } = await seedVenueWithCourts(request, [`Court A-${nonce}`, `Court B-${nonce}`, `Court C-${nonce}`]);
  expect(fixtureIds.length, "a four-entrant round robin is six fixtures").toBeGreaterThanOrEqual(placed);
  for (const [i, fixtureId] of fixtureIds.slice(0, placed).entries()) {
    await withDb((sql) => sql`update fixtures set court_id = ${courts[i]!.id}, scheduled_at = now() where id = ${fixtureId}`);
  }
  return { competitionId: comp.data.id, compSlug: comp.data.slug, orgSlug: org.slug, courts };
}

/** A competition with nothing in it (no division, no court): enough to reach its Screens page and offer the wall. */
export async function seedBareCompetition(page: Page, request: APIRequestContext, label: string): Promise<{ competitionId: string; compSlug: string; orgSlug: string }> {
  const org = await activeOrg(page);
  const nonce = Math.random().toString(36).slice(2, 7);
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Screens ${label} ${TAG}-${nonce}`,
    visibility: "public",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  return { competitionId: comp.data.id, compSlug: comp.data.slug, orgSlug: org.slug };
}

export interface LinkRow {
  code: string;
  kind: string;
  court_id: string | null;
  scoring_qr: boolean;
  revoked: boolean;
}
/** Every link the competition has ever had, the table's own truth, oldest first. */
export async function linksOf(competitionId: string): Promise<LinkRow[]> {
  return withDb(
    (sql) => sql<LinkRow[]>`
      select code, kind, court_id, scoring_qr, (revoked_at is not null) as revoked
        from tv_links where competition_id = ${competitionId} order by created_at, id`,
  );
}

/** One court's card on the panel. */
export const courtCard = (page: Page, courtId: string): Locator => page.locator(`[data-testid="tv-court"][data-court-id="${courtId}"]`);

/** Open a row's details if they are not open, and wait until they are. A row WITH a screen is a disclosure button, collapsed on every
 *  page load (a row the organiser has just made a screen for is already open, so this taps only when it must). A row without a screen
 *  has no toggle at all: asking to open it is a failure, not a no-op. */
export async function openRow(card: Locator): Promise<void> {
  const toggle = card.getByTestId("tv-row-toggle");
  await expect(toggle, "a row with a screen has its toggle").toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(card.getByTestId("tv-details")).toBeVisible();
}

const CODE = /\/tv\/([A-Z2-7]{8})$/;
/** The 8-character code in a card's address field. */
export async function codeOf(card: Locator): Promise<string> {
  const value = await card.getByTestId("tv-link-url").inputValue();
  const m = CODE.exec(value);
  expect(m, `an 8-character screen address, got ${value}`).not.toBeNull();
  return m![1]!;
}
