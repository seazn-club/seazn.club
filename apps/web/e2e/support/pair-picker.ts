// The add-entrant form's PAIR picker (G5 pair form, option B): two seats, a search box, the three most recently added players
// as chips, and "+ New player" opening the same New player panel the other kinds use. A pair is built by seating players: an
// existing one is found by typing its name into the search and tapping its chip; a new one is made in the New player panel
// (`NewPlayerDialog`), which seats it in the next free seat.
import { expect, type Locator } from "@playwright/test";
import { createNewPlayer } from "./new-player";

type Seat = 1 | 2;

/** The seat holds this player: filled, and showing the name. */
async function expectSeated(form: Locator, seat: Seat, name: string) {
  const seatEl = form.getByTestId(`entrants-add-pair-seat-${seat}`);
  await expect(seatEl, `seat ${seat} is filled`).toHaveAttribute("data-filled", "true");
  await expect(seatEl, `seat ${seat} shows ${name}`).toContainText(name);
}

/** A player Players already holds: type the name into the search (it looks across ALL players), tap the one chip it leaves. */
export async function seatExistingPlayer(form: Locator, name: string, seat: Seat): Promise<void> {
  await form.getByTestId("entrants-add-pair-search").fill(name);
  const chip = form.getByTestId("entrants-add-pair-chips").locator("button[data-person]").filter({ hasText: name });
  await expect(chip, `the search for "${name}" leaves exactly its chip`).toHaveCount(1);
  await chip.click();
  await expectSeated(form, seat, name);
}

/** A player Players does not hold yet: "+ New player", the panel's Full name, Add. The panel shuts and the player takes the next free seat. */
export async function seatNewPlayer(form: Locator, name: string, seat: Seat): Promise<void> {
  await createNewPlayer(form, name, "entrants-add-pair-new-open");
  await expect(form.page().getByTestId("new-player-dialog"), "the New player panel shuts once the player is made").toHaveCount(0);
  await expectSeated(form, seat, name);
}
