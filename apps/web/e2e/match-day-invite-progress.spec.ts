/**
 * Match Day online: the pop-up an Open round turns into, and the round panel's "Sending invites" line, TAPPED against the real server.
 *
 * The e2e servers have no mail provider, so every email the open queues ends `dead` inside the open. That is the first half of the test, through
 * the product alone: the pop-up says who nobody could reach. An email still on its way, and one the provider took, are then written the way
 * the outbox keeps them (`seedSeatInvite`), and the pop-up and the line read them from there. The counts at waiting, part sent and finished through
 * the real sender are vitest's (external-play-invite-progress.test.ts).
 *
 * Expected copy comes from the dictionary, never from the page.
 */
import { test, expect, type Page } from "@playwright/test";
import { LINE_POLL_MS, OPEN_POLL_MS } from "../src/components/v2/match-day/invite-progress-state";
import { expectNoHorizontalScroll } from "./helpers";
import { closeInviteProgress, focus, inviteProgress, openRoundPanel } from "./match-day-online-kit";
import { fill, longName, seedOnlineRound, seedSeatInvite, uiEn } from "./match-room-kit";

const NAMES = () => [longName(), "Ana Petrova", "Bo Lindqvist", "Chen Wei"];
const WIDTHS = [320, 768, 1280] as const;
/** The smallest press on a phone. */
const TAP_PX = 44;

/** No sideways scroll at any width, and at 320 every named press is at least 44px each way. Counts the widths. */
async function fitsEveryWidth(page: Page, presses: readonly string[]): Promise<number> {
  let checked = 0;
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(page);
    if (width === 320) {
      for (const id of presses) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box, `${id} is drawn`).not.toBeNull();
        expect(Math.min(box!.width, box!.height), `${id} at 320`).toBeGreaterThanOrEqual(TAP_PX);
      }
    }
    checked += 1;
  }
  return checked;
}

test("Open round becomes its progress: who got no email is named; while emails go out the line stands in the panel, through a reload; the last one ends it", async ({ page, request }) => {
  test.setTimeout(240_000);
  const r = await seedOnlineRound(request, NAMES(), { open: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openRoundPanel(page, r, "before");
  await page.getByTestId("md-round-open-cta").click();
  await page.getByTestId("md-round-confirm-confirm").click();

  // The confirmation has made way for the progress of the same press.
  const popup = page.getByRole("dialog", { name: fill("matchDay.progress.title.open", { round: 1 }) });
  await expect(popup).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("md-round-confirm")).toHaveCount(0);
  await expect(popup).toContainText(fill("matchDay.progress.sent.other", { sent: 0, count: 4 }));
  const problems = page.getByTestId("md-invite-problem");
  // Nobody could be reached, on both boards: more than three problems of one kind are one note, with their boards.
  await expect(problems, "one note for the four").toHaveCount(1);
  await expect(problems).toContainText(fill("matchDay.progress.problem.many.notDelivered", { count: 4, boards: "1, 2" }));
  await expect(problems).toContainText(uiEn["matchDay.progress.problem.many.notDeliveredTodo"]!);
  await expect(page.getByTestId("md-invite-progress-close")).toHaveText(uiEn["matchDay.progress.done"]!);
  expect(await fitsEveryWidth(page, ["md-invite-progress-close"])).toBe(WIDTHS.length);
  await page.setViewportSize({ width: 1280, height: 900 });
  await closeInviteProgress(page);
  await expect(focus(page), "the round behind it is checking in").toHaveAttribute("data-state", "checkin");

  // Board 1's two emails have gone, board 2's are on their way: a reload finds the line, without the pop-up.
  const [b1, b2] = [r.boards[0]!, r.boards[1]!];
  for (const colour of ["white", "black"] as const) {
    await seedSeatInvite(b1.fixtureId, colour, "sent");
    await seedSeatInvite(b2.fixtureId, colour, "sending");
  }
  await page.reload();
  const line = page.getByTestId("md-invite-line");
  await expect(line).toContainText(fill("matchDay.progress.line", { sent: 2, total: 4 }), { timeout: 30_000 });
  await expect(inviteProgress(page)).toHaveCount(0);
  expect(await fitsEveryWidth(page, ["md-invite-line-show"])).toBe(WIDTHS.length);

  // Show progress, on a phone: the same pop-up, mid-send. Close leaves the line where it was.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByTestId("md-invite-line-show").click();
  await expect(page.getByRole("dialog", { name: fill("matchDay.progress.title.opening", { round: 1 }) })).toBeVisible();
  const group = page.getByTestId("md-invite-group");
  await expect(group, "two boards are one line").toHaveCount(1);
  await expect(group).toContainText(fill("matchDay.progress.boards", { from: 1, to: 2 }));
  await expect(group).toContainText(fill("matchDay.progress.group.sending", { sent: 2, total: 4 }));
  await expect(group).toContainText(fill("matchDay.progress.checkin.open", { here: 0, total: 4 }));
  expect(await fitsEveryWidth(page, ["md-invite-progress-close"])).toBe(WIDTHS.length);
  await closeInviteProgress(page);
  await expect(line).toBeVisible();

  // The last emails go while the pop-up is up: it says so by itself, and the line has gone when it closes.
  await page.getByTestId("md-invite-line-show").click();
  for (const colour of ["white", "black"] as const) await seedSeatInvite(b2.fixtureId, colour, "sent");
  await expect(popup).toContainText(fill("matchDay.progress.allSent.other", { count: 4 }), { timeout: OPEN_POLL_MS + 20_000 });
  await expect(page.getByTestId("md-invite-progress-close")).toHaveText(uiEn["matchDay.progress.done"]!);
  await closeInviteProgress(page);
  await expect(line).toHaveCount(0, { timeout: LINE_POLL_MS + 20_000 });
});
