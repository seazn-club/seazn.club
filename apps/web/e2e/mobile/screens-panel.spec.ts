// Hall TV court screens, Task 9 review I2: the organiser's Screens panel at the seven widths (mobile-320/360/se/14/430, tablet-768/834 —
// MOBILE_SPECS in playwright.config.ts). The desktop flow with signed-out TV statuses is `e2e/tv/organiser-panel.spec.ts`; this file
// owns what only a narrow screen can break: the whole create / switch / regenerate / revoke flow with no horizontal scroll at any step,
// every control a 44px target that a tap really reaches, and the screen's code READABLE (the 16px read-only field cuts the address before
// its code at 320, so the same address is printed as wrapping plain text with the code in bold, review I3).
//
// Not serial: the two tests share no state. Each makes its own competition (names carry the project tag and a nonce, so seven width
// projects running at once never meet each other's rows).

import { test, expect, type Locator } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, overflowingIn } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { assertTapFloor, projectTag, projectViewport } from "./_shared";
import { codeOf, courtCard, linksOf, openRow, seedBareCompetition, seedScreensRig } from "../support/tv-screens-kit";

/** The switch's whole row is its tap target (the 20px checkbox sits inside a label that is the row). */
const switchRow = (card: Locator): Locator => card.locator("label", { has: card.page().getByTestId("tv-scoring-qr") });

/** Every control a card with a screen offers clears the 44px floor, hit-tested at both edges: a count comes back, so a card that
 *  rendered none of them is a failure and not a clean. */
async function expectCardTapFloors(card: Locator, where: string): Promise<number> {
  const controls: [string, Locator][] = [
    ["the row's own toggle", card.getByTestId("tv-row-toggle")],
    ["Copy link", card.getByTestId("tv-copy")],
    ["Show QR", card.getByTestId("tv-qr-toggle")],
    ["Open", card.getByTestId("tv-open")],
    ["the address field", card.getByTestId("tv-link-url")],
    ["the scoring switch's row", switchRow(card)],
    ["Regenerate", card.getByTestId("tv-regenerate")],
    ["Revoke", card.getByTestId("tv-revoke")],
  ];
  for (const [name, locator] of controls) await assertTapFloor(locator, `${where}: ${name}`);
  return controls.length;
}

/** The slideshow card's own controls: no scoring switch (a slideshow has none), so seven with its row's toggle, each a 44px target a tap really reaches. */
async function expectSlideshowTapFloors(card: Locator, where: string): Promise<number> {
  const controls: [string, Locator][] = [
    ["the row's own toggle", card.getByTestId("tv-row-toggle")],
    ["Copy link", card.getByTestId("tv-copy")],
    ["Show QR", card.getByTestId("tv-qr-toggle")],
    ["Open", card.getByTestId("tv-open")],
    ["the address field", card.getByTestId("tv-link-url")],
    ["Regenerate", card.getByTestId("tv-regenerate")],
    ["Revoke", card.getByTestId("tv-revoke")],
  ];
  for (const [name, locator] of controls) await assertTapFloor(locator, `${where}: ${name}`);
  return controls.length;
}

/** The screen's code is on the page, whole and in bold, wrapping inside its card and inside the viewport (never truncated, never
 *  scrolled): the line a person reads and types on a TV. */
async function expectCodeReadable(card: Locator, code: string, where: string): Promise<void> {
  const text = card.getByTestId("tv-link-text");
  await expect(text, `${where}: the address text`).toBeVisible();
  await expect(text.locator("strong"), `${where}: the code is the bold part`).toHaveText(code);
  const m = await text.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const strong = el.querySelector("strong")!.getBoundingClientRect();
    const css = getComputedStyle(el);
    return {
      left: r.left,
      right: r.right,
      codeLeft: strong.left,
      codeRight: strong.right,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      textOverflow: css.textOverflow,
      whiteSpace: css.whiteSpace,
      viewport: document.documentElement.clientWidth,
      host: location.host,
    };
  });
  expect(m.textOverflow, `${where}: not an ellipsis`).not.toBe("ellipsis");
  expect(m.scrollWidth, `${where}: the text wraps instead of scrolling or clipping`).toBeLessThanOrEqual(m.clientWidth + 1);
  expect(m.codeLeft, `${where}: the code starts on screen`).toBeGreaterThanOrEqual(0);
  expect(m.codeRight, `${where}: the code ends on screen`).toBeLessThanOrEqual(m.viewport);
  expect(await text.innerText(), `${where}: host, path and code, no scheme`).toBe(`${m.host}/tv/${code}`);
}

test.describe("organiser Screens panel at this width", () => {
  test("create, switch, regenerate and revoke: no horizontal scroll at any step, every control a 44px target, the code readable", async ({ page, request }) => {
    test.setTimeout(240_000);
    const tag = projectTag();
    const rig = await seedScreensRig(page, request, `m-${tag}`, 2);
    const [c1, c2] = rig.courts;
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens`, { waitUntil: "load" });
    await dismissCookieBanner(page);
    await expect(page.getByRole("heading", { level: 1, name: "Screens" })).toBeVisible();
    await expect(page.getByTestId("tv-court"), "two courts hold a match").toHaveCount(2);
    await expectNoHorizontalScroll(page);
    // Nothing offered yet but the buttons that make a screen: each a floor-sized target.
    let floors = 0;
    for (const create of await page.getByTestId("tv-create").all()) {
      await assertTapFloor(create, "Show on a TV");
      floors++;
    }
    expect(floors, "a Show on a TV for each court, the wall and the slideshow").toBe(4);

    // --- Show on a TV
    const card = courtCard(page, c1!.id);
    await card.getByTestId("tv-create").click();
    await expect(card.getByTestId("tv-link-url")).toBeVisible();
    const code1 = await codeOf(card);
    await expectCodeReadable(card, code1, `${tag} after create`);
    await expectNoHorizontalScroll(page);
    expect(await expectCardTapFloors(card, `${tag} after create`), "eight controls measured").toBe(8);

    // --- The switch: named by its sentence alone, ON marks the card Private, the table and a reload agree.
    const sw = page.getByRole("switch", { name: "Score from a phone by scanning the QR", exact: true });
    await expect(sw, "one switch: the court that has a screen").toHaveCount(1);
    await card.getByTestId("tv-scoring-qr").check();
    await expect(card.getByTestId("tv-private")).toBeVisible();
    expect((await linksOf(rig.competitionId))[0]!.scoring_qr).toBe(true);
    await expectNoHorizontalScroll(page);
    await page.reload({ waitUntil: "load" });
    await dismissCookieBanner(page);
    // A page load is a list of collapsed rows: no horizontal scroll with every row shut, a floor-sized toggle on the row that has a screen,
    // and Show on a TV on the closed row of the court that has none (a floor-sized target there too).
    await expect(courtCard(page, c1!.id).getByTestId("tv-row-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(courtCard(page, c1!.id).getByTestId("tv-details")).toBeHidden();
    await assertTapFloor(courtCard(page, c1!.id).getByTestId("tv-row-toggle"), `${tag} the closed row's toggle`);
    await assertTapFloor(courtCard(page, c2!.id).getByTestId("tv-create"), `${tag} Show on a TV on a closed row`);
    await expectNoHorizontalScroll(page);
    await openRow(courtCard(page, c1!.id));
    await expect(courtCard(page, c1!.id).getByTestId("tv-scoring-qr")).toBeChecked();
    await expect(courtCard(page, c2!.id).getByTestId("tv-link-url"), "the other court has no screen").toHaveCount(0);
    await expectNoHorizontalScroll(page);

    // --- The QR opens inside the viewport.
    await card.getByTestId("tv-qr-toggle").click();
    const qr = card.getByTestId("tv-qr-image");
    await expect(qr).toBeVisible();
    const box = await qr.boundingBox();
    expect(box, "the QR has a box").not.toBeNull();
    expect(box!.x, "the QR starts on screen").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "the QR ends on screen").toBeLessThanOrEqual(projectViewport()?.width ?? 1280);
    await expectNoHorizontalScroll(page);
    await card.getByTestId("tv-qr-toggle").click();

    // --- The wall: its own card, no switch, the code readable there too.
    const wall = page.getByTestId("tv-wall");
    await wall.getByTestId("tv-create").click();
    await expect(wall.getByTestId("tv-link-url")).toBeVisible();
    await expect(wall.getByTestId("tv-scoring-qr"), "a wall never has the switch").toHaveCount(0);
    await expectCodeReadable(wall, await codeOf(wall), `${tag} wall`);
    await expectNoHorizontalScroll(page);

    // --- Regenerate: asks first on a floor-sized pair of buttons; the new code replaces the old in the text AND the field.
    await card.getByTestId("tv-regenerate").click();
    await expect(card.getByTestId("tv-confirm")).toBeVisible();
    await assertTapFloor(card.getByTestId("tv-confirm-yes"), `${tag} Yes, regenerate`);
    await assertTapFloor(card.getByTestId("tv-confirm-keep"), `${tag} Keep it`);
    await expectNoHorizontalScroll(page);
    await card.getByTestId("tv-confirm-yes").click();
    await expect(card.getByTestId("tv-confirm")).toHaveCount(0);
    await expect(card.getByTestId("tv-link-url")).not.toHaveValue(new RegExp(`/tv/${code1}$`));
    const code2 = await codeOf(card);
    expect(code2).not.toBe(code1);
    await expectCodeReadable(card, code2, `${tag} after regenerate`);
    await expect(card.getByTestId("tv-scoring-qr"), "the switch is kept by the new link").toBeChecked();
    await expectNoHorizontalScroll(page);

    // --- Revoke: asks first, then the card is back to Show on a TV.
    await card.getByTestId("tv-revoke").click();
    await expect(card.getByTestId("tv-confirm")).toBeVisible();
    await assertTapFloor(card.getByTestId("tv-confirm-yes"), `${tag} Yes, revoke`);
    await card.getByTestId("tv-confirm-yes").click();
    await expect(card.getByTestId("tv-create")).toBeVisible();
    await expect(card.getByTestId("tv-link-text"), "no address text on a card with no screen").toHaveCount(0);
    expect((await linksOf(rig.competitionId)).filter((r) => r.kind === "court" && !r.revoked), "no live court link remains").toEqual([]);
    await assertTapFloor(card.getByTestId("tv-create"), `${tag} Show on a TV after revoke`);
    await expectNoHorizontalScroll(page);
  });

  test("the slideshow card: a floor-sized tap target on every division's box, a 43-character division name wraps inside its box, nothing clipped, no horizontal scroll at any step", async ({ page, request }) => {
    test.setTimeout(240_000);
    const tag = projectTag();
    const rig = await seedScreensRig(page, request, `ss-${tag}`, 1);
    const long = "Mixed Doubles Under Fourteen Championship A";
    expect(long.length, "premise: the division name is 43 characters").toBe(43);
    for (const name of [long, `Veterans ${tag}`]) {
      const made = await apiJson(request, `/api/v1/competitions/${rig.competitionId}/divisions`, "POST", { name, sport_key: "badminton", variant_key: "bwf" });
      expect(made.status, `division ${name}: ${JSON.stringify(made.error)}`).toBeLessThan(300);
    }
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens`, { waitUntil: "load" });
    await dismissCookieBanner(page);
    await expect(page.getByRole("heading", { level: 1, name: "Screens" })).toBeVisible();
    const show = page.getByTestId("tv-slideshow");
    await expect(show.getByTestId("tv-slideshow-reach"), "who can see it is said before the link exists").toBeVisible();
    await assertTapFloor(show.getByTestId("tv-create"), `${tag} the slideshow's Show on a TV`);
    await expectNoHorizontalScroll(page);

    await show.getByTestId("tv-create").click();
    await expect(show.getByTestId("tv-link-url")).toBeVisible();
    const code = await codeOf(show);
    await expectCodeReadable(show, code, `${tag} slideshow after create`);
    await expect(show.getByTestId("tv-scoring-qr"), "a slideshow has no scoring switch").toHaveCount(0);
    expect(await expectSlideshowTapFloors(show, `${tag} slideshow after create`), "seven controls measured").toBe(7);

    // One box per division (the rig's own, the 43-character one and the third), each ticked, each label a floor-sized target.
    const boxes = show.getByTestId("tv-division");
    await expect(boxes).toHaveCount(3);
    let labels = 0;
    for (let i = 0; i < 3; i++) {
      await expect(boxes.nth(i), "every division starts ticked").toBeChecked();
      await assertTapFloor(boxes.nth(i).locator("xpath=ancestor::label"), `${tag} division box ${i + 1}`);
      labels++;
    }
    expect(labels, "three division labels measured").toBe(3);
    await expectNoHorizontalScroll(page);

    // The no-clip scan over the whole card: the long name wraps (overflow-wrap) inside its box, so nothing of it is cut off.
    const names = await show.getByTestId("tv-division").evaluateAll((els) => els.map((el) => (el.closest("label")?.textContent ?? "").trim()));
    expect(names, "the 43-character name is drawn whole").toContain(long);
    const { clipped, truncatedByDesign } = await overflowingIn(page, '[data-testid="tv-slideshow"]', "*", "the slideshow card was not in the DOM");
    expect(clipped, `${tag}: nothing in the slideshow card is clipped`).toEqual([]);
    // The ONE thing in the card cut with an ellipsis on purpose is the read-only address field: it holds the full URL for Copy and a
    // select-all and cannot wrap, so the panel prints the same address again as wrapping text beneath it (`tv-link-text`, asserted just after).
    // It is named here by its own measure, so a second truncated element (a division's name, the title) is still a failure.
    const address = await show.getByTestId("tv-link-url").evaluateAll((els) => els.map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}px content in ${el.clientWidth}px`));
    expect(address.length, "the address field is the one exempt element, and it is there").toBe(1);
    const others = [...truncatedByDesign];
    for (const one of address) {
      const at = others.indexOf(one);
      if (at !== -1) others.splice(at, 1);
    }
    expect(others, `${tag}: and nothing but the address field is cut with an ellipsis`).toEqual([]);
    await expect(show.getByTestId("tv-link-text"), "the address, in full, as wrapping text beside the field that cuts it").toBeVisible();

    // Untick two: the last box is locked and says why, and the page still does not scroll sideways.
    await boxes.nth(1).uncheck();
    await expect(boxes.nth(1)).not.toBeChecked();
    await boxes.nth(2).uncheck();
    await expect(boxes.nth(2)).not.toBeChecked();
    await expect(show.getByTestId("tv-divisions-last")).toBeVisible();
    await expect(boxes.nth(0), "the last ticked box is locked").toBeDisabled();
    await expectNoHorizontalScroll(page);
    await page.reload({ waitUntil: "load" });
    await openRow(page.getByTestId("tv-slideshow"));
    await expect(page.getByTestId("tv-slideshow").getByTestId("tv-division").nth(0), "the ticks survive a reload").toBeChecked();
    await expect(page.getByTestId("tv-slideshow").getByTestId("tv-division").nth(1)).not.toBeChecked();
    await expectNoHorizontalScroll(page);
  });

  test("the way in: the competition page's tools lead to Screens (the More fold on a phone, the Open menu from 768), and the empty panel still offers the wall", async ({ page, request }) => {
    const width = projectViewport()?.width ?? 0;
    const tag = projectTag();
    const rig = await seedBareCompetition(page, request, `way-${tag}`);
    await page.goto(`/o/${rig.orgSlug}/c/${rig.compSlug}`, { waitUntil: "load" });
    await dismissCookieBanner(page);
    let entry: Locator;
    let slideshow: Locator;
    if (width < 768) {
      // A phone: Slideshow, Screens, View Public Page, QR and Settings are folded into More; Open is the desktop row's.
      await expect(page.getByTestId("desk-open-menu-toggle"), "no Open menu on a phone").toBeHidden();
      await page.getByTestId("desk-tools-more-toggle").click();
      // The fold's rows are links.
      entry = page.getByTestId("desk-tools-more").getByRole("link", { name: "Screens", exact: true });
      slideshow = page.getByTestId("desk-tools-more").getByRole("link", { name: /Slideshow/ });
    } else {
      // From 768 the More fold is md:hidden and the Open menu's rows are role="menuitem", not links: address them by test id.
      await page.getByTestId("desk-open-menu-toggle").click();
      entry = page.getByTestId("desk-open-item-screens");
      slideshow = page.getByTestId("desk-open-item-slideshow");
    }
    await expect(entry).toBeVisible();
    await assertTapFloor(entry, `${tag} the Screens entry`);
    await expect(slideshow, "Slideshow is still there beside it").toBeVisible();
    await expectNoHorizontalScroll(page);
    await entry.click();
    await expect(page).toHaveURL(new RegExp(`/o/${rig.orgSlug}/c/${rig.compSlug}/screens$`));
    await expect(page.getByRole("heading", { level: 1, name: "Screens" })).toBeVisible();

    // The empty panel: the words and the way to the schedule, and the wall is still offered on a floor-sized button.
    await expect(page.getByTestId("tv-courts-empty")).toBeVisible();
    await assertTapFloor(page.getByRole("link", { name: "Open the schedule board" }), `${tag} Open the schedule board`);
    const wall = page.getByTestId("tv-wall");
    await assertTapFloor(wall.getByTestId("tv-create"), `${tag} the wall's Show on a TV`);
    await wall.getByTestId("tv-create").click();
    await expect(wall.getByTestId("tv-link-url")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
