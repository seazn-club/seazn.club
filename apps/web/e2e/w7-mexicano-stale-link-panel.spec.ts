// W7a app PR B, staging check 2026-12-08 (stg-revoke-check.md): the Remote scoring panel of a mexicano match, open since BEFORE the round was
// drawn again. The redraw deletes the match and moves its link to the new match on the same court; Revoke and Revoke & reissue follow the link.
// The old panel used to keep "A scoring link is live" after a Revoke, and paint the reissued QR under the OLD players. Now the panel never shows
// the old match's link state: the page loads the new match with "The players in this match have changed", where the panel tells the truth.
// Driven through the real organiser console in a browser, at 1280 and 320; the server's own record is read back after each step.
//
// Evidence pictures: written only when W7A_EVIDENCE names a directory (`shot`).
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll, fixturePath } from "./helpers";
import { waitForHydration } from "./directory-kit";
import { holdRemoteScoringOpen, openConsolePanel } from "./helpers/console-panels";
import { fixturesOf, say, shot, startedSession, type Session } from "./support/w7-americano-kit";

type Side = { players: { person_id: string; name: string }[] };
type View = { rounds: { round_no: number; matches: { fixture_id: string; court: number; team1: Side; team2: Side }[] }[] };
type LiveLink = { id: string; fixture_id: string } | null;

const WIDTHS = [1280, 320] as const;
/** A page load, a seed step, or a poll of the server's own record. */
const STEP_MS = 20_000;

const view = async (request: APIRequestContext, s: Session) => (await apiJson<View>(request, `/api/v1/stages/${s.stageId}/americano`)).data!;
/** Round 1's match on court 1, and the four players in it. */
async function courtOne(request: APIRequestContext, s: Session) {
  const m = (await view(request, s)).rounds.find((r) => r.round_no === 1)!.matches.find((x) => x.court === 1)!;
  return { id: m.fixture_id, names: [...m.team1.players, ...m.team2.players].map((p) => p.name) };
}
async function withdraw(request: APIRequestContext, s: Session, name: string): Promise<void> {
  const entrants = (await apiJson<{ id: string; display_name: string }[]>(request, `/api/v1/divisions/${s.divisionId}/entrants`)).data!;
  const res = await apiJson(request, `/api/v1/entrants/${entrants.find((e) => e.display_name === name)!.id}/withdraw`, "POST");
  expect(res.status, JSON.stringify(res.error)).toBeLessThan(300);
}
const liveLink = async (request: APIRequestContext, fixtureId: string) =>
  (await apiJson<LiveLink>(request, `/api/v1/fixtures/${fixtureId}/device-links`)).data ?? null;

/** The match page with its Remote scoring panel open (held open past the console's idle close, as the staging check did). */
async function openPanel(page: Page, path: string) {
  await page.goto(path);
  const bar = page.locator('[data-role="console-panel-bar"]').first();
  await expect(bar).toBeAttached({ timeout: STEP_MS });
  await waitForHydration(bar);
  await openConsolePanel(page, "handover");
  const panel = page.locator('[data-role="device-link-panel"]');
  await expect(panel).toBeVisible({ timeout: STEP_MS });
  return panel;
}

test.describe("W7a-B a Remote scoring panel opened before a mexicano redraw", () => {
  for (const width of WIDTHS) {
    test(`${width}: Revoke, then Revoke & reissue, from the old panel: never a live link or a QR under the old players`, async ({ page, request }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
      await holdRemoteScoringOpen(page);
      const s = await startedSession(request, { mode: "mexicano", name: `Stale ${width}`, tag: TAG, players: 9, courtCount: 2, start: false });
      const before = await courtOne(request, s);
      expect((await apiJson(request, `/api/v1/fixtures/${before.id}/device-links`, "POST", {})).status, "a link for court 1").toBe(201);
      const path = await fixturePath(request, before.id);

      // --- Revoke -------------------------------------------------------------------------------------------------------------------
      let panel = await openPanel(page, path);
      await expect(panel.getByTestId("device-link-revoke"), "premise: the live line with Revoke").toBeVisible();
      await expect(page.getByText(before.names[0]!).first(), "premise: the page shows the player who is about to leave").toBeVisible();
      await shot(page, "w7a-stale-1-open-before-redraw");

      await withdraw(request, s, before.names[0]!);
      const moved = await courtOne(request, s);
      expect(moved.id, "premise: the redraw made a new match on court 1").not.toBe(before.id);
      expect((await liveLink(request, moved.id))?.id, "premise: the link moved with the court").toBeDefined();

      await panel.getByTestId("device-link-revoke").click();
      await panel.getByTestId("device-link-revoke-confirm").click();
      const notice = page.getByTestId("players-changed");
      await expect(notice).toContainText(say("pad.playersChanged"), { timeout: STEP_MS });
      for (const name of moved.names) await expect(page.getByText(name).first(), `${name} plays now`).toBeVisible({ timeout: STEP_MS });
      await expect(page.getByText(before.names[0]!), "the player who left is off the page").toHaveCount(0);
      expect(await liveLink(request, moved.id), "the server: the moved link is revoked").toBeNull();
      // Nothing on the page claims a live link or offers the old one's controls.
      await expect(page.getByText(say("dlink.liveUntilOver"))).toHaveCount(0);
      await expect(page.getByTestId("dlink-qr")).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await shot(page, "w7a-stale-2-after-revoke-players-changed");
      // The new match's panel says what is true: no link.
      panel = await openPanel(page, path);
      await expect(panel.getByTestId("device-link-mint"), "the new match has no link").toBeVisible();
      await shot(page, "w7a-stale-3-new-match-panel-no-link");

      // --- Revoke & reissue ---------------------------------------------------------------------------------------------------------
      expect((await apiJson(request, `/api/v1/fixtures/${moved.id}/device-links`, "POST", {})).status, "a link for the new court 1").toBe(201);
      panel = await openPanel(page, path);
      await expect(panel.getByTestId("device-link-reissue")).toBeVisible();
      await withdraw(request, s, moved.names[0]!);
      const again = await courtOne(request, s);
      expect(again.id, "premise: drawn again").not.toBe(moved.id);
      const followed = await liveLink(request, again.id);
      expect(followed, "premise: the link moved again").not.toBeNull();

      await panel.getByTestId("device-link-reissue").click();
      await panel.getByTestId("device-link-reissue-confirm").click();
      await expect(notice).toContainText(say("pad.playersChanged"), { timeout: STEP_MS });
      for (const name of again.names) await expect(page.getByText(name).first(), `${name} plays now`).toBeVisible({ timeout: STEP_MS });
      await expect(page.getByTestId("dlink-qr"), "no QR painted under the old players").toHaveCount(0);
      const reissued = await liveLink(request, again.id);
      expect(reissued?.id, "the server: a NEW link on the redrawn match").toBeDefined();
      expect(reissued!.id).not.toBe(followed!.id);
      await expectNoHorizontalScroll(page);
      await shot(page, "w7a-stale-4-after-reissue-players-changed");
      // Under the NEW names the panel shows the reissued link, and Show QR paints it.
      panel = await openPanel(page, path);
      await expect(panel.getByText(say("dlink.liveUntilOver"))).toBeVisible();
      await panel.getByTestId("device-link-show").click();
      await expect(panel.getByTestId("dlink-qr")).toBeVisible({ timeout: STEP_MS });
      expect((await liveLink(request, again.id))?.id, "Show QR re-shows the reissued link, never another").toBe(reissued!.id);
      await expectNoHorizontalScroll(page);
      await shot(page, "w7a-stale-5-new-names-reissued-qr");
      expect((await fixturesOf(request, s.divisionId)).length, "anti-vacuity: the division has matches").toBeGreaterThan(0);
    });
  }
});

// The same staging check: a mexicano is stored as an `americano` stage in mexicano mode, and its stage card's kind pill read "Americano".
test.describe("W7a-B the stage card of a mexicano says Mexicano", () => {
  for (const width of WIDTHS) {
    test(`${width}: the kind pill reads the format the organiser chose`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
      const s = await startedSession(request, { mode: "mexicano", name: `Pill ${width}`, tag: TAG, players: 8, courtCount: 2, start: false });
      await page.goto(await divisionPath(request, s.divisionId, "?tab=fixtures"));
      const pill = page.getByTestId("stage-kind-pill");
      await expect(pill).toHaveText(say("format.template.mexicano.label"), { timeout: STEP_MS });
      await expect(pill).not.toHaveText(say("templates.stageKind.americano"));
      await expectNoHorizontalScroll(page);
      await shot(page, "w7a-stale-6-mexicano-stage-pill");
    });
  }
});
