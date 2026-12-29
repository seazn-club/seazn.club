import { test, expect, type Browser } from "@playwright/test";
import { expectNoHorizontalScroll } from "../helpers";
import { codeOf, courtCard as CARD, linksOf, openRow, seedScreensRig as seedRig } from "../support/tv-screens-kit";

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
    await expect(page.getByTestId("tv-slideshow")).toHaveCount(1);
    await expect(page.getByTestId("tv-create"), "a Show on a TV for each court, the wall and the slideshow").toHaveCount(4);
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
    // The address without its scheme, the code in bold (review I3): what a person types on a TV. Once in the row's details.
    const host = new URL(page.url()).host;
    await expect(card1.getByTestId("tv-link-url")).toHaveText(`${host}/tv/${code1}`);
    await expect(card1.getByTestId("tv-link-url").locator("strong")).toHaveText(code1);
    await expect(card1.getByTestId("tv-details").getByText(code1), "it stands there once").toHaveCount(1);
    // Open is a real new-tab link to that address.
    await expect(card1.getByTestId("tv-open")).toHaveAttribute("target", "_blank");
    await expect(card1.getByTestId("tv-open")).toHaveAttribute("href", new RegExp(`/tv/${code1}$`));

    // --- The switch: ON marks the card Private and the TABLE says so; a reload shows the same (the panel reads the link back).
    await card1.getByTestId("tv-scoring-qr").check();
    await expect(card1.getByTestId("tv-private")).toHaveText("Private: anyone with this screen can score");
    expect((await linksOf(rig.competitionId))[0]!.scoring_qr, "the switch is the link's own state").toBe(true);
    await page.reload();
    // A page load is a list of collapsed rows: what a row says shut is its name, its short address and its status; Show on a TV is on the
    // row of the court that has no screen, with nothing to open; and the details (the switch, the address, the buttons) are not on the page.
    const row1 = CARD(page, c1!.id);
    await expect(row1.getByTestId("tv-row-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(row1.getByTestId("tv-row-address")).toHaveText(`/tv/${code1}`);
    await expect(row1.getByTestId("tv-row-status"), "Private is a status of the row, read without opening it").toHaveText("Private");
    await expect(row1.getByTestId("tv-details")).toBeHidden();
    await expect(row1.getByTestId("tv-copy")).toBeHidden();
    await expect(CARD(page, c2!.id).getByTestId("tv-row-toggle"), "a court with no screen has nothing to open").toHaveCount(0);
    await expect(CARD(page, c2!.id).getByTestId("tv-create"), "Show on a TV is on its closed row").toBeVisible();
    // A row is a real disclosure: the keyboard opens it (Enter) and closes it (Space).
    await row1.getByTestId("tv-row-toggle").focus();
    await page.keyboard.press("Enter");
    await expect(row1.getByTestId("tv-row-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(row1.getByTestId("tv-copy")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(row1.getByTestId("tv-row-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(row1.getByTestId("tv-copy")).toBeHidden();
    await openRow(CARD(page, c1!.id));
    await expect(CARD(page, c1!.id).getByTestId("tv-scoring-qr")).toBeChecked();
    await expect(CARD(page, c1!.id).getByTestId("tv-private")).toHaveCount(1);
    await expect(CARD(page, c2!.id).getByTestId("tv-private"), "only the court whose switch is on is marked").toHaveCount(0);
    await expect(CARD(page, c1!.id).getByTestId("tv-link-url")).toHaveText(new RegExp(`/tv/${code1}$`));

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
    await expect(card.getByTestId("tv-link-url")).not.toHaveText(new RegExp(`/tv/${code1}$`));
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
    await expect(card.getByTestId("tv-link-url")).not.toHaveText(new RegExp(`/tv/${code2}$`));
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
    // Named by its label sentence ALONE (exact): the help is its description, not part of the name (review m4).
    await expect(page.getByRole("switch", { name: "Score from a phone by scanning the QR", exact: true })).toBeChecked();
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
