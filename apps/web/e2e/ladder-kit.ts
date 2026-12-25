// The organiser's ladder panel on a division's Fixtures tab (W7b T6), as the specs that press it read and work it. Players are found by name, never by
// their place in a list, and every press waits until the page is live: a control drawn before React is in takes the click and does nothing.
import { expect, type Locator, type Page } from "@playwright/test";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactly = (name: string) => ({ hasText: new RegExp(`^\\s*${esc(name)}\\s*$`) });

/** Every rung, top first. */
export const ladderRungs = (page: Page): Locator => page.getByTestId("ladder-rungs").locator(":scope > li");

/** One player's rung. */
export const ladderRung = (page: Page, name: string): Locator => ladderRungs(page).filter({ has: page.getByTestId("ladder-name").filter(exactly(name)) });

/** Who stands on the ladder, top rung first. */
export async function ladderNames(page: Page, count: number): Promise<string[]> {
  await expect(ladderRungs(page)).toHaveCount(count);
  return ladderRungs(page).getByTestId("ladder-name").allTextContents();
}

const form = (page: Page): Locator => page.getByTestId("ladder-challenge-form");

/** Everybody the form offers as the challenger. */
export async function offeredChallengers(page: Page): Promise<string[]> {
  const options = await form(page).getByTestId("ladder-challenger").locator('option:not([value=""])').allTextContents();
  return options.map((o) => o.replace(/^\d+\. /, ""));
}

/** Choose who challenges, and answer everybody the form then lists. */
export async function pickChallenger(page: Page, name: string): Promise<string[]> {
  const select = form(page).getByTestId("ladder-challenger");
  const id = await select.locator("option").filter({ hasText: new RegExp(`^\\d+\\. ${esc(name)}$`) }).getAttribute("value");
  const listed = form(page).getByTestId("ladder-opponent-name");
  await expect(async () => {
    await select.selectOption(id!);
    await expect(listed.first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return listed.allTextContents();
}

export const opponentChoice = (page: Page, name: string): Locator =>
  form(page).getByTestId("ladder-opponent").filter({ has: page.getByTestId("ladder-opponent-name").filter(exactly(name)) });

/** The whole of a challenge from the form, up to its answer: the form empties when it went through. */
export async function challengeInPanel(page: Page, challenger: string, opponent: string): Promise<void> {
  await pickChallenger(page, challenger);
  await opponentChoice(page, opponent).getByRole("radio").check();
  await page.getByTestId("ladder-create-challenge").click();
}

/** Open a rung's menu and choose an action: `challenge`, `move`, `away`, `back` or `leave`. */
export async function rungAction(page: Page, name: string, action: "challenge" | "move" | "away" | "back" | "leave"): Promise<void> {
  const row = ladderRung(page, name);
  const toggle = row.getByRole("button", { name: `Actions for ${name}`, exact: true });
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await row.getByTestId(new RegExp(`^ladder-menu-\\d+-item-${action}$`)).click();
}
