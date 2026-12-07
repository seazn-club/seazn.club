import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import {
  TAG,
  activeOrg,
  addEntrantsViaApi,
  apiJson,
  createStageAndGenerate,
  expectNoHorizontalScroll,
  seedVenueWithCourts,
  withDb,
} from "../helpers";

/**
 * Hall TV Task 9 (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md): the organiser's Screens panel, in a real browser, signed in
 * as the organiser (an owner), on the competition's own page `/o/{org}/c/{comp}/screens`. What the node-environment suites cannot see: the
 * way in from the competition page, the links a click really mints (and what a signed-OUT visitor gets from each), the switch and its
 * "Private" mark coming back true after a reload (the panel shows what the table holds), and a regenerate and a revoke turning the old
 * address into the static 404 a TV would land on.
 *
 * The competition is real (badminton league through the API), its courts are real (venue and court rows), and its matches are placed on
 * the courts by seed: placing is not the behaviour under test, it is what makes a court worth a screen. The links are made BY THE PANEL;
 * the table is read back only to prove what the panel did.
 *
 * Desktop project only (a spec outside e2e/mobile runs once): the panel's own width bar is the screenshots', and the no-scroll check below
 * runs at the project's width.
 */

interface Rig {
  competitionId: string;
  compSlug: string;
  orgSlug: string;
  courts: { id: string; name: string }[];
}

/** A competition with `courtCount` courts, each holding one match of a four-entrant badminton league (six fixtures); `placed` of the
 *  courts get a match, the rest are courts of the venue that hold nothing (and so are not on the panel). */
async function seedRig(page: Page, request: APIRequestContext, label: string, placed: number): Promise<Rig> {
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

interface LinkRow {
  code: string;
  kind: string;
  court_id: string | null;
  scoring_qr: boolean;
  revoked: boolean;
}
/** Every link the competition has ever had, the table's own truth, oldest first. */
async function linksOf(competitionId: string): Promise<LinkRow[]> {
  return withDb(
    (sql) => sql<LinkRow[]>`
      select code, kind, court_id, scoring_qr, (revoked_at is not null) as revoked
        from tv_links where competition_id = ${competitionId} order by created_at, id`,
  );
}

/** What a signed-out visitor (a TV) gets from an address: its status, and the page's own "not available" marker. */
async function asATv(browser: Browser, code: string): Promise<{ status: number | undefined; unavailable: boolean }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 720 } });
  try {
    const tv = await context.newPage();
    const res = await tv.goto(`/tv/${code}`);
    return { status: res?.status(), unavailable: (await tv.getByTestId("tv-not-found").count()) > 0 };
  } finally {
    await context.close();
  }
}

const CARD = (page: Page, courtId: string) => page.locator(`[data-testid="tv-court"][data-court-id="${courtId}"]`);
const CODE = /\/tv\/([A-Z2-7]{8})$/;
const codeOf = async (card: ReturnType<typeof CARD>): Promise<string> => {
  const value = await card.getByTestId("tv-link-url").inputValue();
  const m = CODE.exec(value);
  expect(m, `an 8-character screen address, got ${value}`).not.toBeNull();
  return m![1]!;
};

test.describe("organiser Screens panel", () => {
  test("a court gets its screen, the scoring QR switch and its Private mark survive a reload, Regenerate retires the old address, Revoke ends the screen", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const rig = await seedRig(page, request, "flow", 2);
    const [c1, c2] = rig.courts;
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens`);
    await expect(page.getByRole("heading", { level: 1, name: "Screens" })).toBeVisible();
    // The two courts that hold a match are cards; the third court of the venue holds nothing and is not. One wall card.
    await expect(page.getByTestId("tv-court")).toHaveCount(2);
    await expect(page.getByTestId("tv-wall")).toHaveCount(1);
    await expect(page.getByTestId("tv-create"), "a Show on a TV for each court and the wall").toHaveCount(3);
    await expect(page.getByTestId("tv-link-url")).toHaveCount(0);
    expect(await linksOf(rig.competitionId), "nothing exists until the organiser asks").toEqual([]);

    // --- Show on a TV: a court gets a link; a signed-out TV opens it; the scoring switch starts OFF.
    const card1 = CARD(page, c1!.id);
    await card1.getByTestId("tv-create").click();
    await expect(card1.getByTestId("tv-link-url")).toBeVisible();
    const code1 = await codeOf(card1);
    expect(await linksOf(rig.competitionId)).toEqual([{ code: code1, kind: "court", court_id: c1!.id, scoring_qr: false, revoked: false }]);
    await expect(card1.getByTestId("tv-scoring-qr")).not.toBeChecked();
    await expect(card1.getByTestId("tv-private")).toHaveCount(0);
    await expect(CARD(page, c2!.id).getByTestId("tv-create"), "the other court is untouched").toBeVisible();
    const live = await asATv(browser, code1);
    expect(live, "the address opens for a signed-out visitor").toEqual({ status: 200, unavailable: false });
    // Open is a real new-tab link to that address.
    await expect(card1.getByTestId("tv-open")).toHaveAttribute("target", "_blank");
    await expect(card1.getByTestId("tv-open")).toHaveAttribute("href", new RegExp(`/tv/${code1}$`));

    // --- The switch: ON marks the card Private and the TABLE says so; a reload shows the same (the panel reads the link back).
    await card1.getByTestId("tv-scoring-qr").check();
    await expect(card1.getByTestId("tv-private")).toHaveText("Private: anyone with this screen can score");
    expect((await linksOf(rig.competitionId))[0]!.scoring_qr, "the switch is the link's own state").toBe(true);
    await page.reload();
    await expect(CARD(page, c1!.id).getByTestId("tv-scoring-qr")).toBeChecked();
    await expect(CARD(page, c1!.id).getByTestId("tv-private")).toHaveCount(1);
    await expect(CARD(page, c2!.id).getByTestId("tv-private"), "only the court whose switch is on is marked").toHaveCount(0);
    await expect(CARD(page, c1!.id).getByTestId("tv-link-url")).toHaveValue(new RegExp(`/tv/${code1}$`));

    // --- The wall: its own link, and no scoring switch at all.
    const wall = page.getByTestId("tv-wall");
    await wall.getByTestId("tv-create").click();
    await expect(wall.getByTestId("tv-link-url")).toBeVisible();
    await expect(wall.getByTestId("tv-scoring-qr"), "a wall never has the switch").toHaveCount(0);
    await expect(wall.getByTestId("tv-private")).toHaveCount(0);
    const rows = await linksOf(rig.competitionId);
    expect(rows.filter((r) => r.kind === "wall")).toEqual([{ code: expect.stringMatching(/^[A-Z2-7]{8}$/), kind: "wall", court_id: null, scoring_qr: false, revoked: false }]);

    // --- Show QR: a symbol is drawn for the screen's address.
    await CARD(page, c1!.id).getByTestId("tv-qr-toggle").click();
    await expect(CARD(page, c1!.id).getByTestId("tv-qr-image")).toBeVisible();
    await expect(CARD(page, c1!.id).getByTestId("tv-qr-toggle")).toHaveAttribute("aria-expanded", "true");

    // --- Regenerate: asks first (Keep it changes nothing), then a NEW code, the switch kept; the old address is a static 404.
    const card = CARD(page, c1!.id);
    await card.getByTestId("tv-regenerate").click();
    await expect(card.getByTestId("tv-confirm")).toContainText("The old link stops working at once");
    await card.getByTestId("tv-confirm-keep").click();
    await expect(card.getByTestId("tv-confirm")).toHaveCount(0);
    expect((await linksOf(rig.competitionId)).filter((r) => r.kind === "court"), "Keep it sent nothing").toHaveLength(1);
    await card.getByTestId("tv-regenerate").click();
    await card.getByTestId("tv-confirm-yes").click();
    await expect(card.getByTestId("tv-confirm")).toHaveCount(0);
    await expect(card.getByTestId("tv-link-url")).not.toHaveValue(new RegExp(`/tv/${code1}$`));
    const code2 = await codeOf(card);
    expect(code2).not.toBe(code1);
    const afterRegen = (await linksOf(rig.competitionId)).filter((r) => r.kind === "court");
    expect(afterRegen, "the old row is retired, a new row is live").toEqual([
      { code: code1, kind: "court", court_id: c1!.id, scoring_qr: true, revoked: true },
      { code: code2, kind: "court", court_id: c1!.id, scoring_qr: true, revoked: false },
    ]);
    await expect(card.getByTestId("tv-scoring-qr"), "the switch is kept by the new link").toBeChecked();
    await expect(card.getByTestId("tv-qr"), "the old symbol is not left under the new code").toHaveCount(0);
    expect(await asATv(browser, code1), "the old address is gone").toEqual({ status: 404, unavailable: true });
    expect(await asATv(browser, code2), "the new one opens").toEqual({ status: 200, unavailable: false });

    // A second regenerate works on the new link (a sequence, not a single call).
    await card.getByTestId("tv-regenerate").click();
    await card.getByTestId("tv-confirm-yes").click();
    await expect(card.getByTestId("tv-link-url")).not.toHaveValue(new RegExp(`/tv/${code2}$`));
    const code3 = await codeOf(card);
    expect(new Set([code1, code2, code3]).size).toBe(3);

    // --- Revoke: asks first; then the card is back to Show on a TV and the address answers nothing.
    await card.getByTestId("tv-revoke").click();
    await expect(card.getByTestId("tv-confirm")).toContainText("Turn this screen off");
    await card.getByTestId("tv-confirm-yes").click();
    await expect(card.getByTestId("tv-create")).toBeVisible();
    await expect(card.getByTestId("tv-link-url")).toHaveCount(0);
    await expect(card.getByTestId("tv-scoring-qr"), "no switch on a card with no screen").toHaveCount(0);
    expect((await linksOf(rig.competitionId)).filter((r) => r.kind === "court" && !r.revoked), "no live court link remains").toEqual([]);
    expect(await asATv(browser, code3)).toEqual({ status: 404, unavailable: true });
    // The wall was not touched by any of it.
    await expect(page.getByTestId("tv-wall").getByTestId("tv-link-url")).toBeVisible();
    await page.reload();
    await expect(CARD(page, c1!.id).getByTestId("tv-create"), "a reload agrees: revoked").toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test("the way in: Open on the competition page leads to Screens, and the copy the organiser reads is the brief's", async ({ page, request }) => {
    const rig = await seedRig(page, request, "entry", 1);
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}`);
    await page.getByTestId("desk-open-menu-toggle").click();
    const item = page.getByTestId("desk-open-item-screens");
    await expect(item).toBeVisible();
    await expect(item).toHaveText("Screens");
    // The old Slideshow door is still there beside it.
    await expect(page.getByTestId("desk-open-item-slideshow")).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(new RegExp(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens$`));
    const card = CARD(page, rig.courts[0]!.id);
    await card.getByTestId("tv-create").click();
    await expect(card.getByTestId("tv-scoring-qr")).toBeVisible();
    // The three sentences, verbatim.
    await expect(card).toContainText("Score from a phone by scanning the QR");
    await expect(card).toContainText("The TV shows a QR code. Anyone who can see the screen can scan it and score this match. Untick to show the score only.");
    await card.getByTestId("tv-scoring-qr").check();
    await expect(card.getByTestId("tv-private")).toContainText("Private: anyone with this screen can score");
    // The switch is a real control with a name, reachable by keyboard.
    await expect(page.getByRole("switch", { name: "Score from a phone by scanning the QR" })).toBeChecked();
    await expectNoHorizontalScroll(page);
  });

  test("a competition with no match on a court says so and still offers the wall", async ({ page, request }) => {
    const rig = await seedRig(page, request, "empty", 0);
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens`);
    await expect(page.getByTestId("tv-courts-empty")).toContainText("No court has a match yet");
    await expect(page.getByTestId("tv-court")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open the schedule board" })).toHaveAttribute("href", `/o/${rig.orgSlug}/c/${rig.compSlug}/schedule`);
    const wall = page.getByTestId("tv-wall");
    await wall.getByTestId("tv-create").click();
    await expect(wall.getByTestId("tv-link-url")).toBeVisible();
    await expect(wall.getByTestId("tv-scoring-qr")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});
