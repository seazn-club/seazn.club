// Scorer sheets §4.4 (Task 9) — the organiser's print control on the competition schedule page: one QR sheets button in the board's
// button row (beside Lock and Publish; a QR icon and "QR sheets", the full name "Print scoring QR sheets" as its accessible name;
// inside Advanced on a phone, with the full name) that opens a pop-up with the Day (and, where offered, Division and Court)
// choices and a Download button (owner, 2026-12-15). The same button and pop-up sit on a division's Schedule tab.
//
// ── WHAT IS A REACH AND WHAT IS THE TEST (this folder's README rule) ───────
// REACH, over the API: a league division whose fixtures sit on three days —
// the last round's two matches moved to the ORG's today and two days on, the
// rest on the seed's 2026-09-15 — so the right default (today) is NOT the
// first option.
// THE TEST, in the browser: the picker opens at the org's today and offers
// exactly the org-clock days the fixtures sit on; Print sends the PICKED day;
// the file lands as a browser download under the server's filename; a 422
// "nothing on that day" renders the LOCALISED line (en, fr), never the
// server's English; a Community org without an Event Pass gets the same
// control (remote scoring is free on every plan, V488) and no upgrade pill.
// Every state is checked at 320/768/1280: no horizontal page scroll, the pop-up inside the viewport (a bottom sheet at 320), its
// controls hit-tested at their centre and at least 44px, the same controls in the same order at 320 and 1280. A refusal hands the
// Download button back and leaves it on screen and tappable.
//
// ── THE ROUTE IS STUBBED IN THE FIRST TEST, DELIBERATELY ────────────────────
// `POST /api/v1/competitions/{id}/exports/scorer-sheets` is Task 8's, built in
// parallel with this task. The first test answers it with `page.route` in
// exactly Task 8's contract (200 application/pdf + `attachment; filename=
// "scorer-sheets-<day>.pdf"`; a refusal in the v1 envelope with code
// NO_FIXTURES_ON_DAY), so what it proves is the BROWSER half: the request the
// control sends, the download it produces, the copy a refusal shows, at every
// width. Since the fold the real route is on this branch too, so the second
// test drives the SAME control against it, unstubbed: the file saved is Task
// 8's real PDF (one QR per match on the day, the scoring link never printed as
// text, the same QR on a reprint), and the refusal is the route's own 422.
// Scanning a QR taken from those bytes is Task 10's golden journey
// (scorer-sheets-print-scan.spec.ts), which prints through this control.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import {
  activeOrgIdFromRequest,
  apiJson,
  competitionPath,
  divisionPath,
  expectNoHorizontalScroll,
  orgTimezoneSql,
  seedScoredDivision,
  TAG,
  openPrintDialog,
  closePrintDialog,
} from "../helpers";
import { dismissConsent, freshOrg, waitForHydration } from "../directory-kit";
import { pdfLinkUris, pdfTextRuns } from "../pdf-uris";

const dict = (locale: "en" | "fr") =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../src/dictionaries/${locale}/ui.json`, import.meta.url)), "utf8"),
  ) as Record<string, string>;
const EN = dict("en");
const FR = dict("fr");

const WIDTHS = [320, 768, 1280] as const;
/** A page load, a seed, or a poll of the server's own record. */
const STEP_MS = 20_000;
/** A click or a local assertion: a fraction of a page load. */
const REACH_MS = 5_000;
/** Each budget is DERIVED from the journey its test performs (AGENTS.md 20). */
const budgetFor = (navs: number, acts: number, captures: number): number =>
  Math.max(60_000, navs * STEP_MS + (acts + captures * WIDTHS.length) * REACH_MS);

const DAY_MS = 86_400_000;
/** `YYYY-MM-DD` of an instant on `tz`'s wall clock — lib/scorer-sheets.ts's
 *  `localDateOf`, restated so the spec does not import app code. */
const localDate = (at: Date, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

async function setLocale(page: Page, locale: "en" | "fr" | "es") {
  await page.context().addCookies([
    { name: "seazn_locale", value: locale, url: new URL(test.info().project.use.baseURL!).origin },
  ]);
}

/** The board's action bar: where the print button sits, beside Lock and Publish. */
const actionBar = (page: Page) => page.getByTestId("schedule-action-bar");

/** The button that opens the pop-up is in the board's row from 768 and inside Advanced below it. Waits until the page is hydrated
 *  enough to press what is there: the button itself on the row, the Advanced toggle on a phone (the button waits inside it). */
async function waitForPrintButton(page: Page, width: number) {
  const entry = page.getByTestId(width < 768 ? "board-advanced-toggle" : "print-sheets-open");
  await expect(entry, `${width}px: the way to the print control is on screen`).toBeVisible({ timeout: STEP_MS });
  await waitForHydration(entry);
}

/** Paint is not reach (AGENTS.md 2): a tap at the control's centre must land
 *  on the control, and the control must be a 44px target (`min`: the board's
 *  toolbar buttons are 36px from lg, where a mouse is the norm, owner 2026-12-22). */
async function hitTest(control: Locator, label: string, min = 44) {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  expect(box, `${label}: no box`).not.toBeNull();
  const hit = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!at && (at === el || el.contains(at));
  });
  expect(hit, `${label}: elementFromPoint at centre is not the control`).toBe(true);
  expect(box!.height, `${label}: height under ${min}`).toBeGreaterThanOrEqual(min);
}

/** The controls in `scope` (itself included), by tag and first line of text,
 *  in DOM order — the membership-and-order diff (AGENTS phone composition),
 *  not box sizes. */
// A button with a shorter phone label is the same control, so it goes by its full name at every width.
const controlSet = (scope: Locator) =>
  scope.evaluate((root) =>
    [root, ...Array.from(root.querySelectorAll("*"))]
      .filter((el) => el.matches("select, button, a"))
      .map((el) => `${el.tagName.toLowerCase()}:${(el.querySelector(".max-md\\:hidden")?.textContent ?? (el as HTMLElement).innerText).split("\n")[0]!.trim()}`),
  );

/** Every box in the schedule board's action bar stays inside the bar's own
 *  column. A page-overflow check alone is blind to a box that eats the page's
 *  side gutter but stops at the viewport edge. That is what the Spanish solver
 *  group did at 320 on a Mac (x 16→320 in a 16→304 column, 0px of page
 *  overflow). CI's Linux text renders it about 20px wider, so there it ran 20px
 *  past the viewport (e2e run 36127251596). Returns the worst intrusion, for
 *  the message. */
async function expectActionBarInsideItsColumn(page: Page, label: string) {
  const bar = page.getByTestId("schedule-action-bar");
  if ((await bar.count()) === 0) return;
  const worst = await bar.evaluate((root) => {
    const col = root.getBoundingClientRect();
    let px = 0;
    let who = "";
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const out = Math.max(r.right - col.right, col.left - r.left);
      if (out > px) {
        px = out;
        who = `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ""} "${el.innerText.split("\n")[0]}"`;
      }
    }
    return { px: Math.round(px * 10) / 10, who };
  });
  expect(worst.px, `${label}: ${worst.who} runs ${worst.px}px outside the action bar's column`).toBeLessThanOrEqual(1);
}

/** One state at every width: the pop-up opened, layout checks, hit-tests, the first screenful attached, and the control-set parity
 *  320 vs 1280. The pop-up is the house dialog: a bottom sheet on a phone, a centred card from `sm`; either way it sits inside the
 *  viewport and its buttons are 44px targets. The button that opens it sits in the board's button row from 768 and inside Advanced on a phone.
 *  `error` — a refusal line on screen: it belongs INSIDE the pop-up.
 *  `widths` — the widths to shoot at (default: all three). Leaves the pop-up open at the last width.
 *  Returns how many times it pressed Download again to remake a refusal: the button is a different copy of the control on a phone (inside
 *  Advanced) than from 768 (in the row), so crossing 768 starts the pop-up closed and clean, and a refused state is made again there. */
async function capture(
  page: Page,
  control: Locator,
  testInfo: TestInfo,
  name: string,
  targets: Locator[],
  { error, widths = WIDTHS }: { error?: Locator; widths?: readonly number[] } = {},
): Promise<number> {
  let remade = 0;
  const perWidth: { w: number; controls: string[] }[] = [];
  const trigger = page.getByTestId("print-sheets-open");
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 900 });
    await openPrintDialog(page);
    if (error && !(await error.isVisible())) {
      await page.getByTestId("print-sheets-confirm").click();
      remade++;
    }
    await expect(control).toBeVisible();
    await expectNoHorizontalScroll(page);
    // The pop-up's own panel: inside the viewport, whatever the width.
    const panel = control.locator('[tabindex="-1"]').first();
    const box = await panel.boundingBox();
    expect(box, `${name} ${w}: the pop-up has a box`).not.toBeNull();
    expect(box!.x, `${name} ${w}: the pop-up starts inside the viewport`).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width, `${name} ${w}: the pop-up stays inside the viewport`).toBeLessThanOrEqual(w + 1);
    expect(box!.y + box!.height, `${name} ${w}: the pop-up ends inside the viewport`).toBeLessThanOrEqual(900 + 1);
    if (error) {
      await expect(error, `${name} ${w}: the refusal line is inside the pop-up`).toBeVisible();
      expect(await control.locator('[data-testid="print-sheets-error"]').count(), `${name} ${w}: ...and in it once`).toBe(1);
    }
    for (const [i, t] of targets.entries()) await hitTest(t, `${name} ${w} target ${i}`);
    await hitTest(page.getByTestId("print-sheets-cancel"), `${name} ${w} Close`);
    perWidth.push({ w, controls: await controlSet(control) });
    const popPath = testInfo.outputPath(`${name}-${w}-popup.png`);
    await control.screenshot({ path: popPath, animations: "disabled" });
    await testInfo.attach(`${name}-${w}-popup`, { path: popPath, contentType: "image/png" });
    // The button that opens it, on the page behind: in the board's action bar at every width (inside Advanced on a phone), a 44px
    // target below lg and the toolbar's 36px from lg. A refusal lives in the OPEN pop-up (opening it again starts clean), so a
    // refused state keeps it open across the widths and leaves the button to the idle states, which read the same widths.
    if (!error) {
      await closePrintDialog(page);
      await expectActionBarInsideItsColumn(page, `${name} ${w}`);
      await expect(actionBar(page).getByTestId("print-sheets-open"), `${name} ${w}: the button is in the board's action bar`).toBeVisible();
      // In the toolbar's row from 768; 36px from lg (1024), 44px below it.
      await hitTest(trigger, `${name} ${w} the QR sheets button`, w >= 1024 ? 36 : 44);
      const tbox = await trigger.boundingBox();
      expect(tbox, `${name} ${w}: the button has a box`).toBeTruthy();
      expect(tbox!.x + tbox!.width, `${name} ${w}: the button stays inside the viewport`).toBeLessThanOrEqual(w);
    }
    const barPath = testInfo.outputPath(`${name}-${w}-bar.png`);
    await actionBar(page).screenshot({ path: barPath, animations: "disabled" });
    await testInfo.attach(`${name}-${w}-bar`, { path: barPath, contentType: "image/png" });
  }
  expect(perWidth[0]!.controls.length, `${name}: the pop-up's control set is not empty`).toBeGreaterThan(0);
  expect(perWidth[0]!.controls, `${name}: same controls, same order at 320 and 1280`).toEqual(
    perWidth.at(-1)!.controls,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPrintDialog(page);
  return remade;
}

/** The REACH, over the API: a league division whose last round's two matches
 *  move to the ORG's today and two days on, every other match staying on the
 *  seed's 2026-09-15 — three printable days, today the default and NOT the
 *  first option. */
async function reachThreeDays(page: Page) {
  const seeded = await seedScoredDivision(page.request, [`Ada ${TAG}`, `Bo ${TAG}`, `Cy ${TAG}`, `Di ${TAG}`], {
    decide: false,
  });
  // A second division, empty: the Division select needs a choice, and "Open" keeps every match.
  const second = await apiJson(page.request, `/api/v1/competitions/${seeded.competitionId}/divisions`, "POST", {
    name: "Second",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(second.status, `adding a second division: ${JSON.stringify(second.error)}`).toBe(201);
  const secondDivisionId = (second.data as { id: string }).id;
  const orgId = await activeOrgIdFromRequest(page.request);
  // resolveVenueTz(org.timezone): the org's zone, else UTC.
  const tz = (await orgTimezoneSql(orgId)) ?? "UTC";
  const listed = await apiJson<{ id: string; round_no: number; seq_in_round: number }[]>(
    page.request,
    `/api/v1/divisions/${seeded.divisionId}/fixtures`,
  );
  // The LAST round's two matches move — the board refuses a round that
  // starts on an earlier day than the round before it (rule H6), so only
  // the final round can go later. One to the ORG's today, one two days on
  // (minute-rounded); every other match stays on the seed's 2026-09-15.
  const lastRound = Math.max(...(listed.data ?? []).map((f) => f.round_no));
  const last = (listed.data ?? [])
    .filter((f) => f.round_no === lastRound)
    .sort((a, b) => a.seq_in_round - b.seq_in_round);
  expect(last.length, "precondition: the last round has two matches").toBe(2);
  const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  const moves = [now, new Date(now.getTime() + 2 * DAY_MS)];
  for (const [i, at] of moves.entries()) {
    const res = await apiJson(page.request, `/api/v1/fixtures/${last[i]!.id}`, "PATCH", {
      scheduled_at: at.toISOString(),
    });
    expect(res.status, `re-dating match ${i} of the last round: ${JSON.stringify(res.error)}`).toBe(200);
  }
  const relisted = (
    await apiJson<{ scheduled_at: string | null; status: string }[]>(
      page.request,
      `/api/v1/divisions/${seeded.divisionId}/fixtures`,
    )
  ).data!;
  // The org-clock days the fixtures now sit on — what the SQL day list must
  // return — and the default the spec rules: today if it has fixtures.
  const expectedDays = [
    ...new Set(
      relisted
        .filter((f) => f.status === "scheduled" && f.scheduled_at !== null)
        .map((f) => localDate(new Date(f.scheduled_at!), tz)),
    ),
  ].sort();
  const today = localDate(now, tz);
  expect(expectedDays, "precondition: today is a printable day").toContain(today);
  expect(expectedDays.length, "precondition: three days on offer").toBe(3);
  expect(expectedDays[0], "precondition: the default is NOT the first option").not.toBe(today);
  const earlier = expectedDays[0]!;
  return { seeded, secondDivisionId, tz, today, earlier, expectedDays, todays: last[0]!.id, laterAt: moves[1]! };
}

test.describe("an organiser on a plan with device links", () => {
  test("the picker opens at the org's today; Print sends the picked day and saves the file; a refusal reads localised (en + fr)", async ({
    page,
    context,
  }, testInfo) => {
    // Navs: seed (~12 API calls ≈ 3 navs), 3 page loads. Acts: ~20.
    // Captures: 4 states (en idle, en refusal, fr idle, fr refusal).
    test.setTimeout(budgetFor(6, 20, 4));
    const { seeded, today, earlier, expectedDays } = await reachThreeDays(page);

    // Task 8's route, in its contract. Records every body the control sends.
    const sent: { date: string }[] = [];
    let answer: "pdf" | "none" = "pdf";
    await page.route(`**/api/v1/competitions/${seeded.competitionId}/exports/scorer-sheets`, async (route: Route) => {
      expect(route.request().method()).toBe("POST");
      const body = route.request().postDataJSON() as { date: string };
      sent.push(body);
      if (answer === "none") {
        await route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({
            ok: false,
            error: { code: "NO_FIXTURES_ON_DAY", message: "No fixtures to print on that day" },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="scorer-sheets-${body.date}.pdf"`,
          "cache-control": "private, no-store",
        },
        body: `%PDF-1.3 stub ${body.date}`,
      });
    });

    await context.clearCookies({ name: "seazn_locale" });
    await setLocale(page, "en");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await competitionPath(page.request, seeded.competitionId, "/schedule"));
    const control = page.getByTestId("print-sheets");
    const day = page.getByTestId("print-sheets-day");
    const submit = page.getByTestId("print-sheets-confirm");
    const trigger = page.getByTestId("print-sheets-open");
    await expect(trigger).toBeVisible({ timeout: STEP_MS });
    // On the row: a QR icon and the short word; the full name is the accessible name.
    await expect(trigger).toHaveText(EN["sheets.printShort"]!);
    await expect(trigger).toHaveAccessibleName(EN["sheets.print"]!);
    await waitForHydration(trigger);
    // The choices are not on the page: nothing but the one button until it is pressed.
    await expect(day, "closed on load").toBeHidden();
    await openPrintDialog(page);
    await expect(control).toBeVisible();

    // 1. Opens AT the org's today, offering exactly the org-clock days.
    await expect(day).toHaveValue(today);
    expect(await day.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(
      expectedDays,
    );
    await expect(submit).toHaveText(EN["sheets.download"]!, { useInnerText: true });
    await capture(page, control, testInfo, "en-1-idle", [day, submit]);

    // 2. Print today: one POST carrying today, one download under its name.
    const [first] = await Promise.all([page.waitForEvent("download"), submit.click()]);
    expect(first.suggestedFilename()).toBe(`scorer-sheets-${today}.pdf`);
    expect(readFileSync((await first.path())!, "latin1")).toBe(`%PDF-1.3 stub ${today}`);
    expect(sent).toEqual([{ date: today }]);
    await expect(submit).toBeEnabled();
    await expect(submit).toHaveText(EN["sheets.download"]!, { useInnerText: true });
    // It stays open for the next sheet.
    await expect(control).toBeVisible();

    // 3. Pick an earlier day: THAT day is what is sent and saved.
    await day.selectOption(earlier);
    const [second] = await Promise.all([page.waitForEvent("download"), submit.click()]);
    expect(second.suggestedFilename()).toBe(`scorer-sheets-${earlier}.pdf`);
    expect(sent.at(-1)).toEqual({ date: earlier });

    // 4. The route refuses (nothing left on that day): the LOCALISED line,
    //    never the server's English, no download — and the button handed back,
    //    on screen and tappable.
    answer = "none";
    // Refusals remade by `capture` after a change of width (see its comment): each is one more POST.
    let remade = 0;
    let downloads = 0;
    page.on("download", () => downloads++);
    await submit.click();
    const error = page.getByTestId("print-sheets-error");
    await expect(error).toHaveText(EN["sheets.error.noFixtures"]!);
    await expect(error).toHaveAttribute("role", "alert");
    await expect(page.locator("main")).not.toContainText("No fixtures to print on that day");
    await expect(submit).toBeEnabled();
    await expect(submit).toHaveText(EN["sheets.download"]!, { useInnerText: true });
    expect(downloads).toBe(0);
    remade += await capture(page, control, testInfo, "en-2-refused", [day, submit], { error });

    // 5. French: the same states read in French.
    answer = "pdf";
    await setLocale(page, "fr");
    await page.reload();
    await expect(trigger).toBeVisible({ timeout: STEP_MS });
    await waitForHydration(trigger);
    await expect(trigger).toHaveText(FR["sheets.printShort"]!);
    await expect(trigger).toHaveAccessibleName(FR["sheets.print"]!);
    await openPrintDialog(page);
    await expect(day).toHaveValue(today);
    await expect(submit).toHaveText(FR["sheets.download"]!, { useInnerText: true });
    await expect(control).toContainText(FR["sheets.day"]!);
    await capture(page, control, testInfo, "fr-1-idle", [day, submit]);
    answer = "none";
    await submit.click();
    await expect(error).toHaveText(FR["sheets.error.noFixtures"]!);
    await expect(submit).toBeEnabled();
    await expect(submit).toHaveText(FR["sheets.download"]!, { useInnerText: true });
    // The longer French line is the one that must not push the Download button off the screen.
    remade += await capture(page, control, testInfo, "fr-2-refused", [day, submit], { error });
    expect(sent.length, "every click sent exactly one POST").toBe(4 + remade);
  });

  test("against Task 8's REAL route, unstubbed: Print saves the day's real PDF, a reprint carries the same QR, and a day emptied since the page loaded reads the route's own 422 in French", async ({
    page,
    context,
  }) => {
    // Navs: seed (~12 API calls ≈ 3 navs), 2 page loads, 1 re-date. Acts: ~26.
    test.setTimeout(budgetFor(7, 26, 0));
    const { seeded, secondDivisionId, tz, today, earlier, todays, laterAt } = await reachThreeDays(page);
    await context.clearCookies({ name: "seazn_locale" });
    await setLocale(page, "fr");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(await competitionPath(page.request, seeded.competitionId, "/schedule"));
    const control = page.getByTestId("print-sheets");
    const day = page.getByTestId("print-sheets-day");
    const submit = page.getByTestId("print-sheets-confirm");
    const trigger = page.getByTestId("print-sheets-open");
    await expect(trigger).toBeVisible({ timeout: STEP_MS });
    await waitForHydration(trigger);
    await openPrintDialog(page);
    await expect(control).toBeVisible();
    await expect(day).toHaveValue(today);

    // 1. The real file, under the route's own filename: a PDF with ONE QR —
    //    today holds one match — whose link is a scoring link, never printed
    //    as text (the link is a bearer secret).
    const printToday = async () => {
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: STEP_MS }), submit.click()]);
      expect(download.suggestedFilename()).toBe(`scorer-sheets-${today}.pdf`);
      return readFileSync((await download.path())!);
    };
    const pdf = await printToday();
    expect(pdf.subarray(0, 5).toString("latin1"), "the saved file is a PDF").toBe("%PDF-");
    const uris = pdfLinkUris(pdf);
    expect(uris, "one QR, for today's one match").toHaveLength(1);
    const token = new URL(uris[0]!).pathname.match(/^\/score\/([^/]+)$/)?.[1];
    expect(token, `a scoring link: ${uris[0]}`).toBeTruthy();
    expect(pdfTextRuns(pdf).filter((r) => r.text.includes(token!))).toEqual([]);
    await expect(submit).toBeEnabled();

    // 2. A reprint carries the same QR: a link is ensured, never rotated.
    expect(pdfLinkUris(await printToday())).toEqual(uris);

    // 3a. One court of one division: a day with matches on both courts and one
    //     match with no court. The request carries the division and the court,
    //     the file is named for the court, only that court's matches print (their
    //     count read from the API, not the page), and the page says how many it
    //     left out.
    const division = page.getByTestId("print-sheets-division");
    const court = page.getByTestId("print-sheets-court");
    await expect(division).toBeVisible();
    await day.selectOption(earlier);
    const everyFixture = (
      await apiJson<{ id: string; scheduled_at: string | null; court_id: string | null; status: string }[]>(
        page.request,
        `/api/v1/divisions/${seeded.divisionId}/fixtures`,
      )
    ).data!;
    const onDay = everyFixture.filter(
      (f) => f.status === "scheduled" && f.scheduled_at !== null && localDate(new Date(f.scheduled_at), tz) === earlier,
    );
    const courtId = onDay[0]!.court_id!;
    const withoutCourt = onDay.find((f) => f.court_id !== courtId)!;
    expect(withoutCourt, "precondition: the day has a match on another court").toBeTruthy();
    const cleared = await apiJson(page.request, `/api/v1/fixtures/${withoutCourt.id}`, "PATCH", { court_id: null });
    expect(cleared.status, `clearing a court: ${JSON.stringify(cleared.error)}`).toBe(200);
    const onCourt = onDay.filter((f) => f.court_id === courtId).length;
    // The Court list follows the Day and Division picked: only courts with a match on that day in that division.
    const courtOptions = () => court.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    const sorted = (xs: string[]) => [...xs].sort();
    await division.selectOption(seeded.divisionId);
    await expect
      .poll(async () => sorted(await courtOptions()))
      .toEqual(sorted(["", ...new Set(onDay.map((f) => f.court_id!))]));
    await day.selectOption(today); // today holds one match, on one court
    await expect
      .poll(async () => sorted(await courtOptions()))
      .toEqual(sorted(["", everyFixture.find((f) => f.id === todays)!.court_id!]));
    await division.selectOption(secondDivisionId); // a division with no matches offers no court
    await expect.poll(courtOptions).toEqual([""]);
    await division.selectOption(seeded.divisionId);
    await day.selectOption(earlier);
    await court.selectOption(courtId);
    // The file names what the select showed: its label, lower-cased, runs of anything else as one dash.
    const slug = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const courtLabel = slug(await court.locator("option:checked").innerText());
    const divisionLabel = slug(await division.locator("option:checked").innerText());
    const [sentCourt, courtDownload] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith("/exports/scorer-sheets") && r.method() === "POST"),
      page.waitForEvent("download", { timeout: STEP_MS }),
      submit.click(),
    ]);
    expect(sentCourt.postDataJSON()).toEqual({ date: earlier, divisionId: seeded.divisionId, courtId });
    expect(courtDownload.suggestedFilename()).toBe(
      `scorer-sheets-division-${divisionLabel}-court-${courtLabel}-${earlier}.pdf`,
    );
    expect(pdfLinkUris(readFileSync((await courtDownload.path())!)), "one QR per match on that court").toHaveLength(onCourt);
    await expect(page.getByTestId("print-sheets-note")).toHaveText(FR["sheets.courtlessSkipped.one"]!);
    await court.selectOption("");
    await division.selectOption("");
    await day.selectOption(today);

    // 3. Today's one match moves off the day AFTER the page loaded: the list on
    //    screen still offers today, and the real route refuses it — its 422
    //    NO_FIXTURES_ON_DAY, read in French, never the route's English.
    const moved = await apiJson(page.request, `/api/v1/fixtures/${todays}`, "PATCH", {
      scheduled_at: new Date(laterAt.getTime() + 60 * 60_000).toISOString(),
    });
    expect(moved.status, `moving today's match: ${JSON.stringify(moved.error)}`).toBe(200);
    await expect(day).toHaveValue(today);
    let downloads = 0;
    page.on("download", () => downloads++);
    const answered = page.waitForResponse(
      (r) => r.url().endsWith("/exports/scorer-sheets") && r.request().method() === "POST",
    );
    await submit.click();
    const res = await answered;
    expect(res.status(), "the real route's refusal").toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NO_FIXTURES_ON_DAY");
    const error = page.getByTestId("print-sheets-error");
    await expect(error).toHaveText(FR["sheets.error.noFixtures"]!);
    await expect(page.locator("main")).not.toContainText("No fixtures to print on that day");
    await expect(submit).toBeEnabled();
    expect(downloads).toBe(0);

    // 4. The division's own board prints the same sheets for ITS division: no
    //    Division list, the division sent all the same, and a court to pick. No
    //    sideways scroll at 320 or 768.
    await page.goto(await divisionPath(page.request, seeded.divisionId, "/schedule"));
    await expect(trigger).toBeVisible({ timeout: STEP_MS });
    await waitForHydration(trigger);
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoHorizontalScroll(page);
      // At 320 Lock and Print sit inside Advanced; the helper opens it. The pop-up is the same at every width.
      await openPrintDialog(page);
      await expect(division, `${width}px: no Division list on a division's own board`).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await closePrintDialog(page);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPrintDialog(page);
    await expect(division).toHaveCount(0);
    await day.selectOption(earlier);
    await court.selectOption(courtId);
    const [sentOwn] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith("/exports/scorer-sheets") && r.method() === "POST"),
      page.waitForEvent("download", { timeout: STEP_MS }),
      submit.click(),
    ]);
    expect(sentOwn.postDataJSON()).toEqual({ date: earlier, divisionId: seeded.divisionId, courtId });
  });
});

test.describe("a Community organiser without an Event Pass", () => {
  // A fresh user and org nobody else touches (directory-kit's freshOrg): the
  // shared Pro org cannot be moved to Community without moving its whole group.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("gets the print control like any plan — no upgrade pill — and Download saves a real PDF with a scoring QR", async ({
    page,
  }) => {
    // Navs: login + org (2), seed (~3), 3 page loads + 1. Acts: ~6.
    test.setTimeout(budgetFor(9, 6, 0));
    await freshOrg(page, "sheets9");
    await dismissConsent(page);
    const seeded = await seedScoredDivision(page.request, [`Eli ${TAG}`, `Fay ${TAG}`], { decide: false });
    await setLocale(page, "en");
    const schedule = await competitionPath(page.request, seeded.competitionId, "/schedule");
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(schedule);
      await expect(page.locator("main h1.page-title")).toBeVisible({ timeout: STEP_MS });
      const control = page.getByTestId("print-sheets");
      // Closed on load: the one button (in Advanced on a phone) is all there is until it is pressed.
      await waitForPrintButton(page, width);
      await expect(page.getByTestId("print-sheets-day"), `${width}px: closed on load`).toBeHidden();
      await openPrintDialog(page);
      await expect(page.getByTestId("print-sheets-open"), `${width}px: the print control is on a Community org`).toBeVisible();
      await expect(control).toBeVisible();
      await expect(page.getByTestId("print-sheets-day")).toBeVisible();
      await expect(page.getByTestId("print-sheets-confirm")).toHaveText(EN["sheets.download"]!, { useInnerText: true });
      await expect(
        page.getByTestId("print-sheets-open").locator("xpath=ancestor::div[1]").locator("a[data-feature]"),
        `${width}px: no upgrade pill beside the print control`,
      ).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    }

    // The control is real, and so is the phone's way in: from a 320 screen, open the pop-up, press Download, and save a PDF carrying
    // one scoring QR per match on the day.
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(schedule);
    const submit = page.getByTestId("print-sheets-confirm");
    await waitForPrintButton(page, 320);
    await openPrintDialog(page);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: STEP_MS }), submit.click()]);
    const pdf = readFileSync((await download.path())!);
    expect(pdf.subarray(0, 5).toString("latin1"), "the saved file is a PDF").toBe("%PDF-");
    const uris = pdfLinkUris(pdf);
    expect(uris.length, "a QR for each match on the day").toBeGreaterThan(0);
    for (const uri of uris) expect(new URL(uri).pathname, uri).toMatch(/^\/score\/dl_[A-Za-z0-9_-]+$/);
  });
});
