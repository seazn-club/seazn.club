import { test, expect } from "@playwright/test";
import { TAG, apiJson, directoryPath } from "./helpers";

// Add a team under a club on the club's page (Teams tab) and manage the
// persistent squad on the team's page — no spreadsheet import. Names are namespaced so this spec
// never collides with others sharing the per-run org.
test("add a team to a club and manage its squad", async ({ page }, testInfo) => {
  // Retry-safe + distinct from import.spec's `Harbour ${TAG}`: Playwright retries
  // reuse the module-level TAG, so a fixed club name 409s ("already exists") on a
  // retry (and would collide cross-spec in the same worker). The retry index
  // makes each attempt unique.
  const clubName = `Harbour ${TAG} ${testInfo.retry}`;
  const teamName = `Squad ${TAG}`;
  const playerName = `Squaddie ${TAG}`;

  const clubRes = await apiJson<{ id: string }>(page.request, "/api/v1/clubs", "POST", {
    name: clubName,
  });
  // Surface the real status: a bare `.data!.id` crashes with an opaque
  // "undefined (reading 'id')" that hides WHY the create failed (402 clubs.max
  // on the shared pro org, 409 on a retry's duplicate name, …).
  expect(
    clubRes.status,
    `POST /clubs failed (${clubRes.status}): ${JSON.stringify(clubRes.error)}`,
  ).toBe(201);
  const club = clubRes.data!;
  await apiJson(page.request, "/api/v1/persons", "POST", {
    full_name: playerName,
    consent: {},
    dob: null,
    gender: null,
    external_ref: null,
  });

  // Club → Teams tab: add a team directly under the club.
  await page.goto(`${await directoryPath(page, "clubs")}/${club.id}?tab=teams`);
  await page.getByPlaceholder("Riverside U12").fill(teamName);
  await page.getByRole("button", { name: "Add team" }).click();
  await page.getByRole("link", { name: teamName }).click();
  await expect(page.getByRole("heading", { level: 1, name: teamName })).toBeVisible();

  // Find the player, add them, save. Nobody is offered until a name is typed.
  await page.getByPlaceholder("Find player…").fill(playerName);
  await page.getByRole("button", { name: `+ ${playerName}` }).click();
  const save = page.getByRole("button", { name: /Save squad/ });
  await save.click();
  await expect(page.locator("main").getByText("1 player", { exact: true })).toBeVisible();
  await expect(save, "nothing is left to save").toBeDisabled();

  // Persisted: a fresh load of the page still shows the player.
  await page.reload();
  await expect(page.getByText(playerName)).toBeVisible();
});
