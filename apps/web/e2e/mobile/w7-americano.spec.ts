// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// W7a app PR A Task 11 (RB7-M5, M6, L4a, L7, B4, B8, O1; OWNER 330) at every phone and tablet width: the americano/mexicano screens the desktop spec
// (e2e/w7-americano-app-a.spec.ts, "W7a T11 screens") proves in full - the rail's Draw next round (disabled naming the open courts, then enabled and one
// tap draws round 2), the two-line table with its tie line, shared places and credit mark, the session settings (editable, then read-only), and the court
// row's no-show checklist. Here each is read for what a narrow screen can break: no horizontal page scroll, nothing clipped, every control a real tap
// (hit-tested at its centre - paint boxes lie, AGENTS rule 2), and the rail's folded sheet OPENED before its controls are asserted (class 22: the Stage
// tools sheet folds the rail below `md`; the gate is the TOGGLE being visible, never a width literal).
//
// OVERFLOW: every overflowing box between a target and <body> is one of two kinds (class 23, `classifyOverflow`): a reachable scroller (excused only if
// focusable, with a role and a name) or a clip (a failure). The page scroll gate runs after every step.
//
// ANOTHER SPORT (R27): the second test builds the same session in badminton (the panel's score boxes are refused there until app PR B - Task 4's D1,
// so it reads the screens, never scores): the table, the settings and the disabled door still lay out at every width.
//
// APP PR B TASK 10 (RB7-T1, T2, T6, A6, S1; R24 picks 2-4): the timed setup (the minute chips, the Rounds stepper and its hint) and the court's
// "Call time" with its inline confirm, at every width: whole, tappable, and the Match actions panel OPENED by its toggle when the toggle shows.
//
// No describe is serial: each test builds its own competition over the API, tagged with the project (`projectTag`).
import { test, expect, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll, openStagePanel, stageCardOf } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { classifyOverflow } from "../support/overflow-kinds";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { builderAtFormat, fixturesOf, say, scoreGenericCourt, shot, startedSession } from "../support/w7-americano-kit";
import { projectTag } from "./_shared";

const STEP_MS = 20_000;

/** The target is whole: inside the viewport, and every overflowing box from it up to <body> is a reachable scroller (focusable, a role, a name) - never a clip. */
async function expectWhole(page: Page, target: Locator, label: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const m = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const overflowing: { desc: string; ox: string; tabIndex: number; role: string; name: string; spill: number; reach: number; bandBleed: number | null }[] = [];
    for (let node: HTMLElement | null = el as HTMLElement; node && node !== document.body; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        const ox = getComputedStyle(node).overflowX;
        overflowing.push({
          desc: `${node.tagName.toLowerCase()}[${node.getAttribute("data-testid") ?? ""}] ${node.scrollWidth}>${node.clientWidth} ${ox}`,
          ox, tabIndex: node.tabIndex, role: node.getAttribute("role") ?? "", name: (node.getAttribute("aria-label") ?? "").trim(),
          spill: node.scrollWidth - node.clientWidth, reach: node.getBoundingClientRect().left + node.scrollWidth, bandBleed: null,
        });
      }
    }
    return { left: r.left, right: r.right, width: r.width, vw, overflowing };
  });
  expect(m.width, `${label}: has a box`).toBeGreaterThan(0);
  expect(m.left, `${label}: starts inside the viewport`).toBeGreaterThanOrEqual(-1);
  expect(m.right, `${label}: ends inside the ${m.vw}px viewport`).toBeLessThanOrEqual(m.vw + 1);
  const { reachable, clipped } = classifyOverflow(m.overflowing, m.vw);
  expect(clipped.map((b) => b.desc), `${label}: nothing from the text up to the page is clipped`).toEqual([]);
  for (const b of reachable) {
    expect(b.tabIndex, `${label}: the excused scroller ${b.desc} is focusable`).toBeGreaterThanOrEqual(0);
    expect(b.role, `${label}: the excused scroller ${b.desc} has a role`).not.toBe("");
    expect(b.name, `${label}: the excused scroller ${b.desc} has a name`).not.toBe("");
  }
  await expectNoHorizontalScroll(page);
}

/** The centre of a control is the control (or inside it), not an overlay, a sticky bar or a clipped ancestor. */
async function expectHit(target: Locator, label: string): Promise<void> {
  await target.waitFor({ state: "attached" });
  const hit = await target.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { w: r.width, h: r.height, ok: top !== null && (top === el || el.contains(top)) };
  });
  expect(hit.w, `${label}: has a width`).toBeGreaterThan(0);
  expect(hit.h, `${label}: has a height`).toBeGreaterThan(0);
  expect(hit.ok, `${label}: its centre hits the control`).toBe(true);
}

/** Open the stage's folded rail (below `md` the controls sit in the Stage tools sheet), gated on the toggle being visible. Returns whether it opened one. */
async function openRail(page: Page, stageId: string): Promise<boolean> {
  const trigger = stageCardOf(page, stageId).getByTestId("stage-rail-trigger");
  if (!(await trigger.isVisible())) return false;
  await trigger.click();
  await expect(page.getByTestId("stage-rail-sheet")).toHaveAttribute("role", "dialog");
  return true;
}
async function closeRail(page: Page, opened: boolean): Promise<void> {
  if (!opened) return;
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("stage-rail-backdrop"), "the Stage tools sheet is closed").toHaveCount(0);
}

test.describe("W7a americano and mexicano at this width", () => {
  test("a generic mexicano of eight: the door, the table, the settings and the no-show, whole and tappable", async ({ page, request }) => {
    test.setTimeout(180_000);
    const session = await startedSession(request, { mode: "mexicano", name: "W7 T11 mobile", tag: projectTag() });
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const panel = page.getByLabel(say("americano.rotationAria"), { exact: true });
    await expect(panel).toBeVisible({ timeout: STEP_MS });

    // The door, disabled while round 1 plays: open the folded rail first (class 22), the reason names both courts.
    let opened = await openRail(page, session.stageId);
    const draw = page.getByTestId("stage-draw-next");
    await expect(draw, "Draw next round is in the DOM once the rail is open").toBeAttached({ timeout: STEP_MS });
    await expect(draw).toHaveText(say("americano.drawNext"));
    await expect(draw).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("stage-draw-next-hint")).toHaveText(say("americano.err.MEXICANO_ROUND_OPEN.many", { round: 1, courts: "1, 2" }));
    await expectHit(draw, "Draw next round (disabled)");
    await shot(page, "t11-door-disabled");
    await closeRail(page, opened);

    // The table: eight two-line rows and the tie line under them; the settings card above the round grid, editable.
    const standings = page.getByTestId("americano-standings");
    await expect(standings.locator('[data-testid^="americano-row-"]')).toHaveCount(8);
    await expectWhole(page, standings, "the table");
    await expectWhole(page, page.getByTestId("americano-tie-line"), "the tie line");
    const settings = page.getByTestId("americano-settings");
    await expectWhole(page, settings, "the settings");
    await expectHit(settings.locator('input[value="none"]'), "the bye credit choice");
    await shot(page, "t11-settings-editable");

    // Score round 1 in the panel - each court's link to the scorer is a real tap.
    const round1 = panel.locator("section", { has: page.getByRole("heading", { name: say("schedule.round", { n: 1 }), exact: true }) });
    for (let i = 0; i < 2; i++) {
      const li = round1.locator("li").nth(i);
      await expectHit(li.locator('[data-testid^="americano-score-"]'), `court ${i + 1}'s link to the scorer`);
      await scoreGenericCourt(page, request, li, 21, 15);
      await expect(li.getByText(say("americano.scored"))).toBeVisible({ timeout: STEP_MS });
    }
    // Shared places read "1=" and "5=" (four winners level, four losers level), whole at this width.
    const places = (await standings.locator('[data-testid^="americano-place-"]').allTextContents()).sort();
    expect(places).toEqual(["1=", "1=", "1=", "1=", "5=", "5=", "5=", "5="]);
    await expectWhole(page, standings, "the table with shared places");
    await shot(page, "t11-table-shared");
    // Read-only settings, with the reason.
    await expect(settings).toHaveAttribute("data-locked", "");
    await expectWhole(page, page.getByTestId("americano-settings-locked"), "the settings' locked reason");
    await shot(page, "t11-settings-locked");

    // The door opens; one tap draws round 2 (the sheet closes on the press).
    opened = await openRail(page, session.stageId);
    await expect(draw).not.toHaveAttribute("aria-disabled", "true", { timeout: STEP_MS });
    await shot(page, "t11-door-enabled");
    await expectHit(draw, "Draw next round (enabled)");
    await draw.click();
    await expect(panel.getByRole("heading", { name: say("schedule.round", { n: 2 }), exact: true })).toBeVisible({ timeout: STEP_MS });
    expect((await fixturesOf(request, session.divisionId)).filter((f) => f.round_no === 2).length).toBe(2);
    await expectNoHorizontalScroll(page);

    // The no-show on a round-2 court: the checklist of four, whole; recording credits the three who turned up (the credit mark, whole).
    const round2 = panel.locator("section", { has: page.getByRole("heading", { name: say("schedule.round", { n: 2 }), exact: true }) });
    const court = round2.locator("li").first();
    const open = court.getByRole("button", { name: say("americano.noShow.button") });
    await expectHit(open, "the no-show button");
    await open.click();
    const boxes = court.locator('input[type="checkbox"]');
    await expect(boxes).toHaveCount(4);
    await expectWhole(page, court, "the no-show checklist");
    for (const [i, box] of (await boxes.all()).entries()) await expectHit(box, `no-show player ${i + 1}`);
    await shot(page, "t11-no-show");
    await boxes.first().check();
    const record = court.getByRole("button", { name: say("americano.noShow.record") });
    await expectHit(record, "Record no-show");
    await record.click();
    const credited = standings.locator('[data-testid^="americano-credit-"]');
    await expect(credited).toHaveCount(3, { timeout: STEP_MS });
    await expectWhole(page, credited.first(), "the credit mark");
    await expectWhole(page, standings, "the table with a credit");
    await shot(page, "t11-table-credit");
  });

  test("badminton: the table, the settings and the disabled door lay out whole (another sport, no scoring)", async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await startedSession(request, { mode: "mexicano", name: "W7 T11 badminton", tag: projectTag(), sport: "badminton", variant: "bwf" });
    expect(TAG, "the run's tag").toBeTruthy();
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const standings = page.getByTestId("americano-standings");
    await expect(standings.locator('[data-testid^="americano-row-"]')).toHaveCount(8, { timeout: STEP_MS });
    await expectWhole(page, standings, "the table (badminton)");
    await expectWhole(page, page.getByTestId("americano-settings"), "the settings (badminton)");
    const opened = await openRail(page, session.stageId);
    const draw = page.getByTestId("stage-draw-next");
    await expect(draw).toBeAttached({ timeout: STEP_MS });
    await expect(draw).toHaveAttribute("aria-disabled", "true");
    await expectHit(draw, "Draw next round (badminton, disabled)");
    await closeRail(page, opened);
    await expectNoHorizontalScroll(page);
  });

  // W7a app PR B Task 5 (RB7-S1, S4; R24 pick 1): each court row is a link to the sport's scorer, and the stage's match length is set in the
  // stage's own editor - both whole and tappable at this width, with the folded panel opened first (class 22: a folded control is not visible).
  test("W7a-B T5 badminton: a court row is a whole, tappable link to the scorer and the stage's Best of is reachable", async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await startedSession(request, { mode: "americano", name: "W7B T5 mobile", tag: projectTag(), sport: "badminton", variant: "bwf", start: false });
    const fixtures = await fixturesOf(request, session.divisionId);
    expect(fixtures.length, "premise: the rotation drew courts").toBeGreaterThan(0);
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const panel = page.getByLabel(say("americano.rotationAria"), { exact: true });
    await expect(panel).toBeVisible({ timeout: STEP_MS });
    const links = panel.locator('[data-testid^="americano-score-"]');
    await expect(links, "one link per drawn court").toHaveCount(fixtures.length, { timeout: STEP_MS });
    await expect(panel.locator("input[type=number]"), "no score boxes").toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      await expectWhole(page, links.nth(i), `court ${i + 1}'s link`);
      await expectHit(links.nth(i), `court ${i + 1}'s link`);
      await expect(links.nth(i)).toHaveAttribute("href", /\/f\/\d+$/);
    }
    // The match length is the stage's rules: the editor opens from the (folded) stage tools and offers Best of.
    const card = stageCardOf(page, session.stageId);
    await openStagePanel(card, "format");
    const bestOf = page.getByTestId("stage-rule-field-bestOf");
    await expect(bestOf, "the editor offers Best of on an americano stage").toBeAttached({ timeout: STEP_MS });
    await expectWhole(page, bestOf, "Best of");
    await expectNoHorizontalScroll(page);
  });

  test("W7a-B T7: past 32 players the builder's Americano and Mexicano cards are greyed with the field cap's guidance, whole at this width", async ({ page, request }) => {
    test.setTimeout(120_000);
    const compId = await builderAtFormat(page, request, `W7B T7 cap ${projectTag()}`, AMERICANO_MAX_PLAYERS + 1);
    try {
      for (const key of ["americano", "mexicano"]) {
        const card = page.locator(`label[data-template="${key}"]`);
        await expect(card).toHaveAttribute("data-max-gated", "");
        await expect(card.locator("input")).toBeDisabled();
        const reason = page.getByTestId(`division-builder-max-reason-${key}`);
        await expect(reason).toHaveText(say("americano.err.AMERICANO_FIELD_CAP", { max: AMERICANO_MAX_PLAYERS }));
        await expectWhole(page, reason, `${key}'s cap reason`);
      }
      await expectNoHorizontalScroll(page);
      await page.locator('label[data-template="americano"]').scrollIntoViewIfNeeded();
      await shot(page, `t7-builder-cap-${projectTag()}`);
    } finally {
      await apiJson(request, `/api/v1/competitions/${compId}`, "PATCH", { status: "archived", visibility: "private" });
    }
  });
  test("W7a-B T10 tennis: timed rounds' minute chips and Rounds stepper, then the court's Call time at 0-0 and its confirm, whole and tappable", async ({ page, request }) => {
    test.setTimeout(180_000);
    // R27: another sport than the desktop spec's badminton - tennis (the engine declares its americano points entry), Time at 0-0.
    const tennis = builtinModules.find((m) => m.key === "tennis")!;
    expect(tennis.americano, "premise: tennis declares a points entry").toBeDefined();
    const session = await startedSession(request, { mode: "americano", name: "W7B T10 mobile", tag: projectTag(), sport: "tennis", variant: "tour", start: false, rounds: 2 });
    await page.goto(await divisionPath(request, session.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const settings = page.getByTestId("americano-settings");
    await expect(settings).toBeVisible({ timeout: STEP_MS });
    const timed = settings.locator('input[value="timed"]');
    await expectHit(timed, "the timed rounds choice");
    await timed.check();
    const minutes = settings.getByTestId("americano-round-minutes");
    await expect(minutes, "the minutes open at 12").toHaveAttribute("data-minutes", "12");
    await expectWhole(page, minutes, "the minute chips");
    for (const m of ["10", "12", "15", "20", "other"]) await expectHit(settings.getByTestId(`americano-round-minutes-${m}`), `the ${m} chip`);
    await settings.getByTestId("americano-round-minutes-15").click();
    await expect(minutes).toHaveAttribute("data-minutes", "15");
    const rounds = settings.getByTestId("americano-rounds");
    await expectWhole(page, rounds, "the Rounds setting");
    await shot(page, `t10-settings-timed-${projectTag()}`);
    await settings.getByTestId("americano-settings-save").click();
    await expect
      .poll(async () => (await apiJson<{ config: { matchLength?: string; roundMinutes?: number } }>(request, `/api/v1/stages/${session.stageId}`)).data?.config, { timeout: STEP_MS })
      .toMatchObject({ matchLength: "timed", roundMinutes: 15 });

    // Start the session and court 1, then open its scorer: Call time sits in Match actions (the panel bar below the pad on phones).
    expect((await apiJson(request, `/api/v1/divisions/${session.divisionId}/start`, "POST")).status).toBeLessThan(300);
    await page.reload();
    const link = page.locator('[data-testid^="americano-score-"]').first();
    await expect(link).toBeVisible({ timeout: STEP_MS });
    const fixtureId = (await link.getAttribute("data-testid"))!.slice("americano-score-".length);
    expect((await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} })).status).toBe(201);
    await page.goto((await link.getAttribute("href"))!);
    await dismissCookieBanner(page);
    const toggle = page.getByTestId("match-actions-toggle");
    await expect(toggle).toBeAttached({ timeout: STEP_MS });
    if (await toggle.isVisible()) await toggle.click();
    const call = page.getByTestId("pad-time-call");
    await expect(call).toBeAttached({ timeout: STEP_MS });
    await expectWhole(page, call, "Call time");
    await expectHit(call, "Call time");
    await expectWhole(page, page.getByTestId("pad-round-length"), "the round length");
    await call.click();
    const confirm = page.getByTestId("pad-time-confirm-panel");
    await expect(confirm).toContainText(say("pad.timeCall.confirmTitle", { score: "0–0" }));
    await expectWhole(page, confirm, "the Call time confirm");
    await expectHit(page.getByTestId("pad-time-keep-playing"), "Keep playing");
    await expectHit(page.getByTestId("pad-time-confirm"), "the confirm's Call time");
    await shot(page, `t10-call-time-confirm-${projectTag()}`);
    // Keep playing closes the confirm and writes nothing.
    await page.getByTestId("pad-time-keep-playing").click();
    await expect(confirm).toHaveCount(0);
    expect((await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`)).data?.last_seq, "nothing written").toBe(1);
    await expectNoHorizontalScroll(page);
  });
});
