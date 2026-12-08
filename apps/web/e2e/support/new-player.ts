// The add-entrant form's "+ New player" panel (owner, 2026-12-08). The panel is drawn outside the entry form's DOM, so
// it is found from the page; the success note stays on the form, under the button.
import { expect, type Locator } from "@playwright/test";

export async function createNewPlayer(form: Locator, name: string): Promise<Locator> {
  await form.getByTestId("new-player-open").click();
  const panel = form.page().getByTestId("new-player-dialog");
  await expect(panel).toBeVisible();
  await panel.getByTestId("new-player-name").fill(name);
  await panel.getByTestId("new-player-add").click();
  return panel;
}
