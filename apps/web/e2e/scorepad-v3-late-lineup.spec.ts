import { test, expect, type Page } from "@playwright/test";
import { apiJson, expectNoHorizontalScroll, pickCricketPeople, seedRosteredFixture, TAG } from "./helpers";
import { ledger, openLiveConsole, pad } from "./scorepad-v3-football-kit";

// P0 (staging match #1, 2026-12-11). A cricket match was started with the lineup panel reading "11/11 starting" (an UNSAVED
// draft built from the roster), neither side's lineup was ever saved, and the pad then said "No roster available yet." with
// nothing to do about it; the fixture sat in play and the server refused every late save ("lineup is locked").
//
// What this proves, in a real browser, through the real console and the real server:
//   1. the staging state: a match STARTED with no lineup; the pad's empty picker carries an "Open lineup" button;
//   2. the button opens the Lineup panel; both editors say "Not saved yet" and warn that a save cannot be changed;
//   3. each side saves ONCE while the match is in play; a saved side is locked (the second side only); the pad then names
//      the openers from the saved rows and the first ball records;
//   4. a lineup that was saved before the start stays locked in play (the negative of 3), and the server says so;
//   5. once play is on the ledger a missing lineup can no longer be added, and the console does not offer to.
// The decision behind 3 and 5 is the orchestrator's product recommendation (lib/lineup-late-save.ts), not yet owner-approved.
test.describe.configure({ mode: "parallel" });

const lineupBarButton = (page: Page) => page.locator('button[aria-controls="console-panel-lineup"]');
const card = (page: Page, side: "home" | "away") => page.getByTestId(`lineup-team-${side}`);
const save = (page: Page, side: "home" | "away") => card(page, side).getByRole("button", { name: "Save lineup", exact: true });

test("cricket: a match started with no lineup - the pad's empty picker opens the editor, each side saves once, and the first ball records", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const h1 = `V3 LL Bat1 ${TAG}`;
  const h2 = `V3 LL Bat2 ${TAG}`;
  const a1 = `V3 LL Bowl1 ${TAG}`;
  const a2 = `V3 LL Bowl2 ${TAG}`;
  const fx = await seedRosteredFixture(page.request, {
    label: `V3 Cricket LateLineup ${TAG}`,
    sportKey: "cricket",
    variantKey: "t20",
    home: [{ fullName: h1 }, { fullName: h2 }],
    away: [{ fullName: a1 }, { fullName: a2 }],
    skipLineups: true,
  });
  // Premise: the staging state. Started through the console's own control; nothing saved for either side.
  await openLiveConsole(page, fx);
  for (const entrantId of [fx.homeEntrantId, fx.awayEntrantId]) {
    const read = await apiJson<{ slots: unknown[] }>(page.request, `/api/v1/fixtures/${fx.fixtureId}/lineups/${entrantId}`);
    expect(read.data?.slots ?? [], "premise: no lineup row is saved").toHaveLength(0);
  }

  // 1. The empty picker says so, and now has a way out.
  const strip = pad(page).locator('[data-role="context-strip"]');
  await strip.getByRole("button", { name: /^Striker(:|$)/ }).click();
  await expect(strip.getByText("No roster available yet.").first()).toBeVisible({ timeout: 10_000 });
  const open = strip.getByTestId("pad-open-lineup").first();
  await expect(open, "the way out sits beside the sentence").toHaveText("Open lineup");

  // 2. It opens the Lineup panel; both drafts say they are not saved, and the note says a save is final.
  await expect(page.locator("#console-panel-lineup")).toBeHidden();
  await open.click();
  await expect(page.locator("#console-panel-lineup")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("lineup-unsaved"), "both sides: Not saved yet").toHaveCount(2);
  await expect(page.getByTestId("lineup-unsaved").first()).toHaveText("Not saved yet");
  await expect(page.getByTestId("lineup-late-note"), "both sides carry the one-chance note").toHaveCount(2);
  await expectNoHorizontalScroll(page);

  // 3. Home saves; its card locks (no Save, no cue), away is still open: the second side only.
  await save(page, "home").click();
  await expect(save(page, "home"), "a saved side is locked").toHaveCount(0, { timeout: 20_000 });
  await expect(card(page, "home").getByTestId("lineup-unsaved")).toHaveCount(0);
  await expect(save(page, "away"), "the other side can still be saved").toBeVisible();
  await expect(card(page, "away").getByTestId("lineup-unsaved")).toHaveCount(1);
  await save(page, "away").click();
  await expect(save(page, "away")).toHaveCount(0, { timeout: 20_000 });
  expect(
    (await ledger(page.request, fx.fixtureId)).map((e) => e.type),
    "saving a lineup writes no event: the ledger is still just the start",
  ).toEqual(["core.start"]);

  // The Striker picker opened in step 1 is still open (saving remounts nothing), and it now names the saved squad: no reload.
  for (const name of [h1, h2]) {
    await expect(strip.getByRole("button", { name, exact: true }), `the open picker fills from the saved rows: ${name}`).toBeVisible({
      timeout: 10_000,
    });
  }
  // Close it: the helper below opens each picker by tapping its chip, and a tap on an open picker's chip shuts it.
  await strip.getByRole("button", { name: /^Striker(:|$)/ }).click();
  await expect(strip.getByRole("button", { name: h1, exact: true })).toHaveCount(0);

  // The pad names the openers from the SAVED rows, and the first ball records (the engine refused it before).
  await pickCricketPeople(page, { striker: h1, nonStriker: h2, bowler: a1 });
  await pad(page).getByRole("button", { name: "1", exact: true }).click();
  await expect
    .poll(async () => (await ledger(page.request, fx.fixtureId)).filter((e) => e.type === "cricket.ball").length, { timeout: 30_000 })
    .toBe(1);

  // 5. With a ball on the ledger a lineup can no longer be added to a locked side, and the server says why.
  const late = await apiJson(page.request, `/api/v1/fixtures/${fx.fixtureId}/lineups/${fx.homeEntrantId}`, "PUT", {
    slots: [{ person_id: fx.personIds[h1], slot: "starting", order_no: 1, roles: [] }],
  });
  expect(late.status, "a saved side stays locked in play").toBe(422);
  expect(late.error?.code).toBe("LINEUP_LOCKED");
});

test("cricket: a lineup saved BEFORE the start stays locked in play (the negative pair), and the button never offers itself", async ({ page }) => {
  test.setTimeout(120_000);
  const fx = await seedRosteredFixture(page.request, {
    label: `V3 Cricket EarlyLineup ${TAG}`,
    sportKey: "cricket",
    variantKey: "t20",
    home: [{ fullName: `V3 EL Bat1 ${TAG}` }, { fullName: `V3 EL Bat2 ${TAG}` }],
    away: [{ fullName: `V3 EL Bowl1 ${TAG}` }, { fullName: `V3 EL Bowl2 ${TAG}` }],
  });
  await openLiveConsole(page, fx);

  await lineupBarButton(page).click();
  await expect(page.locator("#console-panel-lineup")).toBeVisible({ timeout: 10_000 });
  await expect(card(page, "home")).toBeVisible();
  await expect(save(page, "home"), "home was saved before the start: locked").toHaveCount(0);
  await expect(save(page, "away"), "away was saved before the start: locked").toHaveCount(0);
  await expect(page.getByTestId("lineup-unsaved"), "nothing to prompt").toHaveCount(0);
  await expect(page.getByTestId("lineup-late-note")).toHaveCount(0);
  await expect(pad(page).getByTestId("pad-open-lineup"), "the pad has no roster gap to offer help for").toHaveCount(0);

  const refused = await apiJson(page.request, `/api/v1/fixtures/${fx.fixtureId}/lineups/${fx.homeEntrantId}`, "PUT", {
    slots: [{ person_id: fx.personIds[`V3 EL Bat1 ${TAG}`], slot: "starting", order_no: 1, roles: [] }],
  });
  expect(refused.status).toBe(422);
  expect(refused.error?.code).toBe("LINEUP_LOCKED");
});

test("football: once play is on the ledger a missing lineup cannot be added - the console offers no Save, and the server refuses", async ({ page }) => {
  test.setTimeout(120_000);
  const fx = await seedRosteredFixture(page.request, {
    label: `V3 FB LateLineup ${TAG}`,
    sportKey: "football",
    variantKey: "11-a-side",
    home: [{ fullName: `V3 FBL Home ${TAG}`, positionKey: "FW" }],
    away: [{ fullName: `V3 FBL Away ${TAG}`, positionKey: "GK" }],
    skipLineups: true,
  });
  await openLiveConsole(page, fx);

  // Before any play: the missing lineup can still be saved (the editor is open, in the same panel).
  await lineupBarButton(page).click();
  await expect(save(page, "home")).toBeVisible({ timeout: 10_000 });
  await expect(card(page, "home").getByTestId("lineup-unsaved")).toBeVisible();

  // A goal goes on the ledger (a rosterless goal is a real, recordable thing: scorepad-v3-football-no-roster.spec.ts).
  await pad(page).locator('[data-tile-id="goal-home"]').click();
  await expect
    .poll(async () => (await ledger(page.request, fx.fixtureId)).filter((e) => e.type === "football.goal").length, { timeout: 30_000 })
    .toBe(1);

  await expect(save(page, "home"), "play is on the ledger: the editor closes").toHaveCount(0, { timeout: 20_000 });
  await expect(save(page, "away")).toHaveCount(0);
  const refused = await apiJson(page.request, `/api/v1/fixtures/${fx.fixtureId}/lineups/${fx.homeEntrantId}`, "PUT", {
    slots: [{ person_id: fx.personIds[`V3 FBL Home ${TAG}`], slot: "starting", order_no: 1, roles: [] }],
  });
  expect(refused.status).toBe(422);
  expect(refused.error?.code).toBe("LINEUP_LOCKED");
  // `HttpError.extra` merges into the error body (server/api-v1/http.ts errorResponse): the reason rides beside the code.
  expect((refused.error as { reason?: string } | undefined)?.reason, "the refusal names why").toBe("play_recorded");
  expect((await ledger(page.request, fx.fixtureId)).filter((e) => e.type === "football.goal")).toHaveLength(1);
});
