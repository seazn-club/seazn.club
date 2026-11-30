// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// The three W6 double-elimination surfaces that carry NEW copy, read at every phone and tablet width (AGENTS rules 21-23): the long Entrants note a
// STARTED double elimination shows its late-player form, the Start refusal ("The draw needs updating - press Update draw first.") beside the
// Start button, and the "Waiting to join the bracket" strip with its one tap. Each must (a) leave the page with no horizontal scroll, (b) show its
// whole sentence - nothing in the chain from the text to the body is silently clipped (a reachable scroller is the only excused box, and every
// excused box must also be focusable, with a role and an accessible name: rule 23), and (c) for a control, be hit-testable at its centre (paint boxes lie: rule 2).
// The desktop proofs of the same states are in e2e/w6-double-elim-app-a.spec.ts; the expected sentences are the dictionaries' (`say`).
//
// No describe is serial: each test builds its own competition and division over the API (reaches), tagged with the project name so two width
// projects that land on the same TAG millisecond never share a row (_shared.ts `projectTag`).
import { test, expect, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll, stageCardOf } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { addEntrant, deDivision, frameOf, newCompetition, say } from "../support/w6-double-elim-kit";
import { projectTag } from "./_shared";

const STEP_MS = 20_000;

/** The whole of `target`'s sentence is on screen: inside the viewport, and no box from it up to <body> hides overflow. EVERY box on the way whose content
 *  overflows is collected (never only the reachable kind); the ones with computed overflow-x auto/scroll are the excused, REACHABLE scrollers, and each of
 *  those must also be keyboard-reachable and named (rule 23: `tabindex` >= 0, a role, an accessible name - what axe's `scrollable-region-focusable`
 *  asks). Everything else is a clip and fails. Returns how many boxes were excused, so a caller can report it (and a test can tell "nothing overflowed"
 *  from "everything was excused"). */
async function expectWhole(page: Page, target: Locator, label: string): Promise<number> {
  await target.scrollIntoViewIfNeeded();
  const m = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const overflowing: { desc: string; ox: string; tabIndex: number; role: string; name: string }[] = [];
    const nameOf = (n: HTMLElement): string => {
      const labelledBy = n.getAttribute("aria-labelledby");
      const fromIds = labelledBy ? labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim() : "";
      return (n.getAttribute("aria-label") ?? "").trim() || fromIds;
    };
    for (let node: HTMLElement | null = el as HTMLElement; node && node !== document.body; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        const ox = getComputedStyle(node).overflowX;
        const desc = `${node.tagName.toLowerCase()}[${node.getAttribute("data-testid") ?? ""}] ${node.scrollWidth}>${node.clientWidth} ${ox}`;
        overflowing.push({ desc, ox, tabIndex: node.tabIndex, role: node.getAttribute("role") ?? "", name: nameOf(node) });
      }
    }
    return { left: r.left, right: r.right, width: r.width, height: r.height, vw: document.documentElement.clientWidth, overflowing };
  });
  expect(m.width, `${label}: has a box`).toBeGreaterThan(0);
  expect(m.left, `${label}: starts inside the viewport`).toBeGreaterThanOrEqual(-1);
  expect(m.right, `${label}: ends inside the ${m.vw}px viewport`).toBeLessThanOrEqual(m.vw + 1);
  const reachable = m.overflowing.filter((b) => b.ox === "auto" || b.ox === "scroll");
  const clipped = m.overflowing.filter((b) => b.ox !== "auto" && b.ox !== "scroll").map((b) => b.desc);
  expect(clipped, `${label}: nothing from the text up to the page is clipped`).toEqual([]);
  // Rule 23: never let the exemption go unchecked - every box excused above is a scroller a keyboard can reach and a screen reader can name.
  for (const b of reachable) {
    expect(b.tabIndex, `${label}: the excused scroller ${b.desc} is keyboard-focusable`).toBeGreaterThanOrEqual(0);
    expect(b.role, `${label}: the excused scroller ${b.desc} has a role`).not.toBe("");
    expect(b.name, `${label}: the excused scroller ${b.desc} has an accessible name`).not.toBe("");
  }
  test.info().annotations.push({ type: "excused-scrollers", description: `${label}: ${reachable.length} of ${m.overflowing.length} overflowing boxes excused` });
  await expectNoHorizontalScroll(page);
  return reachable.length;
}

/** The element holding a long name shows it whole, or deliberately ellipsised WITH the full name in its title. A name cut by `overflow: hidden` and no
 *  ellipsis, or an ellipsis with no title, hides the name (the 43-character name that exposed the disclosure clip). */
async function expectNameReachable(el: Locator, name: string, label: string): Promise<void> {
  const r = await el.evaluate((node) => {
    const cs = getComputedStyle(node);
    return { text: node.textContent ?? "", whole: node.scrollWidth <= node.clientWidth + 1, ellipsis: cs.textOverflow === "ellipsis", title: node.getAttribute("title") ?? "" };
  });
  expect(r.text, `${label}: holds the full name`).toContain(name);
  expect(r.whole || (r.ellipsis && r.title.includes(name)), `${label}: the name is whole (${r.whole}), or ellipsised with its title (ellipsis ${r.ellipsis}, title "${r.title}")`).toBe(true);
}

/** The centre of a control is the control (or inside it), not an overlay, a sticky bar or a clipped ancestor. */
async function expectHit(target: Locator, label: string): Promise<void> {
  await target.waitFor({ state: "attached" });
  const hit = await target.evaluate((el) => {
    // CENTRE it first, never "scroll if needed": Playwright counts a control that sits wholly under the page's sticky header as already in view and
    // does not scroll, so at 430 (a taller viewport, the form already on screen) the name field was probed while the header covered it - the CI run
    // red twice on exactly that. The hit-test below is unchanged: it still fails for a real overlay at the control's centre.
    el.scrollIntoView({ block: "center", inline: "nearest" });
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { w: r.width, h: r.height, ok: top !== null && (top === el || el.contains(top)) };
  });
  expect(hit.w, `${label}: has a width`).toBeGreaterThan(0);
  expect(hit.h, `${label}: has a height`).toBeGreaterThan(0);
  expect(hit.ok, `${label}: its centre hits the control`).toBe(true);
}

test.describe("W6 double elimination at this width", () => {
  test("the long Entrants note of a started double elimination wraps whole, and the add form is reachable", async ({ page, request }) => {
    test.setTimeout(120_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `W6 mobile note ${tag}`);
    const de = await deDivision(request, comp.id, "Mobile note", 7, { start: true });
    await page.goto(await divisionPath(request, de.divisionId, "?tab=entrants"));
    await dismissCookieBanner(page);
    const note = page.getByTestId("entrants-knockout-late-note");
    await expect(note, "the double-elimination variant").toHaveText(say("entrants.doubleElimLate.note"), { timeout: STEP_MS });
    await expectWhole(page, note, "the Entrants note");
    // It is the LONG one: at a phone it wraps onto more than one line (a note that fits one line would prove nothing about wrapping).
    const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || "20")));
    const vw = page.viewportSize()!.width;
    if (vw < 600) expect(lines, `at ${vw}px the note wraps`).toBeGreaterThan(1);
    const form = page.locator("#add-entrant");
    await expectHit(form.getByRole("button", { name: say("entrants.add.submit") }), "the Add entrant button");
    await expectHit(form.getByLabel(say("entrants.add.name"), { exact: true }), "the name field");
  });

  test("the Start refusal of a crossed frame is read whole beside Start, and carries its own Update draw as a real tap", async ({ page, request }) => {
    test.setTimeout(120_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `W6 mobile refusal ${tag}`);
    const de = await deDivision(request, comp.id, "Mobile refusal", 4);
    expect((await addEntrant(request, de.divisionId, `Mobile P5 ${tag}`, 5)).status).toBe(201);
    expect(frameOf(5), "premise: the fifth crosses the frame of four").toBeGreaterThan(frameOf(4));
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const start = page.getByTestId("launch-start-division");
    await expectHit(start, "Start");
    await start.click();
    await page.getByTestId("start-confirm").getByTestId("start-confirm-confirm").click();
    const refusal = page.getByText(say("knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"), { exact: true });
    await expect(refusal, "refused by name").toBeVisible({ timeout: STEP_MS });
    await expectWhole(page, refusal, "the Start refusal");
    // W6 T14d (sign-off 4a): the refusal CARRIES Update draw - beside the sentence, no sheet to open, a real tap at every width (the stage card's own button,
    // 864-1370 px below and inside the Stage tools sheet at 320, stays as it was and is checked next).
    const own = page.getByTestId("start-refusal-update-draw");
    await expect(own, "the refusal carries Update draw").toBeVisible({ timeout: STEP_MS });
    await expect(own).toHaveText(say("schedule.updateDraw"));
    await expectHit(own, "the refusal's Update draw");
    const [refusalBox, ownBox] = [await refusal.boundingBox(), await own.boundingBox()];
    expect(Math.abs(ownBox!.y - refusalBox!.y), "the action sits beside its sentence, not a screen away").toBeLessThan(120);
    // Competition desk W3: below `md` the stage's controls fold into a sheet behind `stage-rail-trigger` (at >= 768 the rail is inline and the trigger
    // is `md:hidden`). OPEN the fold rather than weakening the hit-test below - gated on the TOGGLE being visible, never on a width literal (class 22).
    // Scoped to this division's stage card (a second card on the page must not make the toggle ambiguous).
    const railTrigger = stageCardOf(page, de.stageId).getByTestId("stage-rail-trigger");
    if (await railTrigger.isVisible()) await railTrigger.click();
    const update = page.getByTestId("stage-generate");
    await expect(update, "Update draw is in the DOM once the sheet is open").toBeAttached({ timeout: STEP_MS });
    await expect(update).toHaveText(say("schedule.updateDraw"));
    await expectHit(update, "Update draw");
    const banner = page.getByTestId("roster-drift-banner");
    await expectWhole(page, banner, "the roster drift banner");
    expect((await apiJson<{ status: string }>(request, `/api/v1/divisions/${de.divisionId}`)).data?.status, "nothing started").toBe("setup");
    // The tap itself: the same Generate lands, the refusal clears and Start is there to press (Update draw never starts the division).
    // The Stage tools sheet opened above is a modal: its backdrop covers the page and intercepts the tap (the CI run timed out at 320, 360 and 375 on
    // exactly that). Close it the way a person does - Escape, the sheet's own contract - and prove it is gone before tapping.
    if (await railTrigger.isVisible()) {
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("stage-rail-backdrop"), "the Stage tools sheet is closed before the refusal's own tap").toHaveCount(0);
    }
    await own.click();
    await expect(page.getByTestId("launch-update-draw-done"), "it says what the redraw did, as the stage card does").toContainText(say("schedule.notice.reconcileRedrawn"), { timeout: STEP_MS });
    await expect(page.getByTestId("launch-update-draw-done"), "and what to do next").toContainText(say("launch.updateDrawDone"));
    await expectWhole(page, page.getByTestId("launch-update-draw-done"), "the redraw notice");
    await expect(refusal, "the refusal is answered").toHaveCount(0);
    await expect(page.getByTestId("launch-start-division"), "Start can be pressed").toBeEnabled();
    await expectNoHorizontalScroll(page);
  });

  test("the waiting strip lists the newcomer whole and its one tap is a real tap", async ({ page, request }) => {
    test.setTimeout(120_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `W6 mobile strip ${tag}`);
    const de = await deDivision(request, comp.id, "Mobile strip", 5);
    expect((await apiJson(request, `/api/v1/divisions/${de.divisionId}/locks`, "PATCH", { schedule_locked: true })).status).toBe(200);
    // A realistic long name, the shape that exposed the disclosure clip in the phone-composition work.
    const name = `Waiting Larry Featherstonehaugh-Wetherspoon ${tag}`;
    expect((await addEntrant(request, de.divisionId, name, 6)).status).toBe(201);
    expect((await apiJson(request, `/api/v1/divisions/${de.divisionId}/start`, "POST")).status, "a frozen board starts with the newcomer waiting").toBe(200);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const strip = page.getByTestId("knockout-waiting");
    await expect(strip).toBeVisible({ timeout: STEP_MS });
    await expect(strip).toContainText(say("knockout.waiting.title"));
    const row = strip.getByTestId("knockout-waiting-row");
    await expect(row).toContainText(name);
    await expect(row).toContainText(say("knockout.waiting.sub"));
    // W6 T14d (sign-off 6a): ONE truth for the newcomer - the strip's tap, never also the roster-drift banner's Rebuild.
    await expect(page.getByTestId("roster-drift-banner"), "the older banner does not name her too").toHaveCount(0);
    await expect(page.getByTestId("roster-drift-rebuild")).toHaveCount(0);
    await expectWhole(page, strip, "the waiting strip");
    await expectWhole(page, row, "the waiting row");
    await expectNameReachable(row.locator("p", { hasText: name }).first(), name, "the waiting row's name");
    const tap = strip.getByTestId("knockout-waiting-place");
    await expect(tap).toHaveText(say("knockout.addToBracket"));
    await expectHit(tap, "Add to bracket");
    await tap.click();
    await expect(strip, "one tap, nobody waits").toHaveCount(0, { timeout: STEP_MS });
    await expectNoHorizontalScroll(page);
  });
});
