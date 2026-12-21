import { test, expect } from "@playwright/test";
import {
  TAG,
  apiJson,
  addEntrantsViaApi,
  createStageAndGenerate,
  divisionPath,
  expectNoHorizontalScroll,
  openPublishDialog,
  openScheduleTab,
} from "./helpers";
import { uiString } from "./spectator-w2-kit";

// Batch Task 13 (#96, #100): the division schedule page shows Board, Times and Courts, then "More" holding Health, Constraints,
// Officials and History; and Publish asks who sees the times before it goes. One organiser's walk through both.
//
// A PRIVATE competition, as every sibling scheduling spec seeds: its dialog says only the organisation sees the times, which is
// the truth for it. The public wording is the dictionary's own `board.publishConfirm.body`.

test("an old ?tab=health link lands with More as the current tab; another tab opens through More; Publish asks first", async ({
  page,
  request,
}) => {
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `Tabs ${TAG}`,
    visibility: "private",
  });
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Tabs",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divisionId = div.data!.id;
  await addEntrantsViaApi(request, divisionId, ["Bolt", "Wire", "Coil", "Fuse"]);
  await createStageAndGenerate(request, divisionId);

  const more = page.getByTestId("schedule-more-menu-toggle");

  // An address that worked before the tabs folded: Health, which now lives under More.
  await page.goto(await divisionPath(request, divisionId, "/schedule?tab=health"));
  await expect(more, "More is the current tab while Health is open").toHaveAttribute("aria-current", "page", { timeout: 30_000 });
  // ...and it wears the open tab's name, so the switch says where you are.
  await expect(more).toContainText(uiString("en", "schedule.tab.health"));
  await expect(page.getByTestId("schedule-tab-board")).not.toHaveAttribute("aria-current", "page");

  // Another tab inside More, reached the way a person reaches it: the menu, then its item.
  await openScheduleTab(page, "officials");
  await expect(more).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("schedule-more-item-officials")).toHaveAttribute("aria-current", "page");
  await expectNoHorizontalScroll(page);

  // Back to the board, where More is no longer the current tab.
  await openScheduleTab(page, "board");
  await expect(page.getByTestId("schedule-tab-board")).toHaveAttribute("aria-current", "page");
  await expect(more).not.toHaveAttribute("aria-current", "page");

  // Publish: the button's own words (one short word, the full name as its accessible name), then a dialog that says who sees the
  // times and that nothing is sent.
  const publish = page.getByTestId("board-publish-schedule");
  await expect(publish).toHaveText(uiString("en", "board.publishShort"), { timeout: 30_000 });
  await expect(publish).toHaveAccessibleName(uiString("en", "board.publish"));
  const dialog = await openPublishDialog(page);
  await expect(dialog.getByRole("heading", { name: uiString("en", "board.publishConfirm.title") })).toBeVisible();
  await expect(page.getByTestId("board-publish-body")).toHaveText(uiString("en", "board.publishConfirm.bodyPrivate"));
  await expectNoHorizontalScroll(page);

  await page.getByTestId("board-publish-confirm").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(async () => (await apiJson<{ status: string }>(request, `/api/v1/divisions/${divisionId}`)).data!.status, {
      message: "publishing through the dialog moves the division to scheduled",
      timeout: 30_000,
    })
    .toBe("scheduled");
  await expect(page.getByText(uiString("en", "board.publishNoticePrivate"))).toBeVisible();
});
