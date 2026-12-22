import { test, expect } from "@playwright/test";
import { apiJson, directoryPath } from "./helpers";
import { freshOrg, uniqueName, waitForHydration } from "./directory-kit";

// Rename regression: the People directory is now "Players" (labels + routes),
// and a player is added with a photo and a consent from the list.
test("directory reads 'Players', and adding a player asks for a photo and the consent to show it", async ({ page }) => {
  // /people is a back-compat redirect onto the Players list.
  await page.goto("/people");
  await expect(page).toHaveURL(/\/o\/[^/]+\/directory\/players$/);
  await expect(page.getByRole("link", { name: "Players" })).toBeVisible();

  // "Add player" opens the pop-up, which carries a photo picker.
  const add = page.getByRole("button", { name: "Add player" });
  await waitForHydration(add);
  await add.click();
  const panel = page.getByTestId("new-player-dialog");
  await expect(panel.getByLabel("Player photo")).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: "consents to public photo" })).toBeVisible();

  // /players resolves to the same list.
  await page.goto("/players");
  await expect(page).toHaveURL(/\/o\/[^/]+\/directory\/players$/);

  // Clubs: the "Clubs & Teams" lists have a search box, once there is something to search, and an
  // inline create control (badge/contact editing lives on the club's page).
  expect((await apiJson(page.request, "/api/v1/clubs", "POST", { name: uniqueName("E2E Labels FC") })).status).toBe(201);
  await page.goto(await directoryPath(page, "clubs"));
  await expect(page.getByRole("link", { name: "Clubs & Teams" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New club" })).toBeVisible();
  await expect(page.getByPlaceholder("Search by name or short name…")).toBeVisible();
});

// Bookmarks and links made while the sections were tabs of one page.
test("an old tab address still opens its section", async ({ page }) => {
  await page.goto("/directory?tab=venues");
  await expect(page).toHaveURL(/\/o\/[^/]+\/directory\/venues$/);
  await expect(page.getByRole("link", { name: "Venues", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Add venue" })).toBeVisible();
});

test.describe("a renamed organisation", () => {
  test.use({ storageState: { cookies: [], origins: [] } }); // an org of its own: a rename moves every address in it

  test("its old address opens the same section, with the same search", async ({ page }) => {
    const { orgId } = await freshOrg(page, "directory-renamed");
    const old = await directoryPath(page, "players");
    const name = uniqueName("Riverside Club");
    expect((await apiJson(page.request, `/api/orgs/${orgId}`, "PATCH", { name })).status).toBe(200);
    const now = await directoryPath(page, "players");
    expect(now, "premise: the rename moved the address").not.toBe(old);

    await page.goto(`${old}?q=ann`);
    await expect(page.getByTestId("directory-org")).toHaveText(name);
    const { pathname, search } = new URL(page.url());
    expect(pathname + search).toBe(`${now}?q=ann`);
  });
});
