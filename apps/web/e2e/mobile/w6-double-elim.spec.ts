// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// The three W6 double-elimination surfaces that carry NEW copy, read at every phone and tablet width (AGENTS rules 21-23): the long Entrants note a
// STARTED double elimination shows its late-player form, the Start refusal ("The draw needs updating - press Update draw first.") beside the
// Start button, and the "Waiting to join the bracket" strip with its one tap. Each must (a) leave the page with no horizontal scroll, (b) show its
// whole sentence - nothing in the chain from the text to the body is silently clipped (a reachable scroller is the only excused box, and every
// excused box must also be focusable, with a role and an accessible name: rule 23), and (c) for a control, be hit-testable at its centre (paint boxes lie: rule 2).
// The desktop proofs of the same states are in e2e/w6-double-elim-app-a.spec.ts; the expected sentences are the dictionaries' (`say`).
//
// W6 app B Task 16 fix wave A2 adds the surfaces that CHANGED in that wave, each read at every width: the double-elimination bracket's scroller on the organiser's page and the
// public page (ledger T86 / T87: a named, focusable group whose far edge fades and whose reset column is reached by scrolling), the big screen's slide (T74: the whole tree
// fits the screen, nothing to scroll on a kiosk), the Format reason bubble (T73: it stays inside the viewport) and the "If needed" word on the public Schedule tab (T72).
// One sport (the kit's badminton division) is the whole input space of these five: each reads layout (a scroller, a scale, a bubble's edge) or the stored reset columns (ext_key, status, outcome,
// seats), and no sport field chooses any of them; the registry sweep of the builders that DO read a sport is server/public-site/__tests__/if-needed-header.test.ts.
//
// The "Final places" card (Option A, owner 2026-12-02) is read at every width too, public and console, double elimination and single knockout (the describe at the foot of this file;
// the desktop proofs are e2e/final-places.spec.ts). ONE rule decides what a box that overflows is, for every test here: `classifyOverflow` (e2e/support/overflow-kinds.ts, unit-tested in
// src/__tests__/overflow-kinds.test.ts) - a reachable scroller, the public tab band's own edge bleed, or a clip. `expectNotCut` is `expectWhole` plus a geometric clipper check.
//
// No describe is serial: each test builds its own competition and division over the API (reaches), tagged with the project name so two width
// projects that land on the same TAG millisecond never share a row (_shared.ts `projectTag`).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, divisionPath, expandStageCard, expectNoHorizontalScroll, stageCardOf } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { addEntrant, deDivision, frameOf, homeWins, newCompetition, playable, say } from "../support/w6-double-elim-kit";
import { chipWord, completeStage, expectedChips, knockoutDivision, playOut, rulebookDoubleElim, rulebookKnockout, slugsOf } from "../support/final-places-kit";
import { projectTag } from "./_shared";
import { classifyOverflow } from "../support/overflow-kinds";

const STEP_MS = 20_000;
/** The PUBLIC dictionary (the live pages read it, not ui.json): the word the public Schedule shows for the reset. */
const EN_PUBLIC = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/public.json", import.meta.url)), "utf8")) as Record<string, string>;

/** The whole of `target`'s sentence is on screen: inside the viewport, and no box from it up to <body> hides overflow. EVERY box on the way whose content
 *  overflows is collected, and each is exactly one of three kinds:
 *   - a REACHABLE scroller (computed overflow-x auto/scroll): excused, and it must also be keyboard-reachable and named (rule 23: `tabindex` >= 0, a role,
 *     an accessible name - what axe's `scrollable-region-focusable` asks);
 *   - the EDGE BLEED of the public site's sticky tab band (`-mx-4 px-4`): a box that CONTAINS that band (it is the band's parent or grandparent, and the
 *     card is under it), overflow-x `visible`, ending inside the viewport and spilling no more than the band's own measured margin (`classifyOverflow`).
 *     `visible` clips nothing, and the same boxes read the same with the card removed from the page (found in a real browser at 768 and 320), so it is
 *     counted and reported. A spill from any box WITHOUT the band - a card-internal 12px, say - is not this and fails;
 *   - everything else is a clip (hidden / clip, or a visible spill that leaves the screen) and fails.
 *  Returns how many boxes were excused as scrollers, so a caller can tell "nothing overflowed" from "everything was excused". */
async function expectWhole(page: Page, target: Locator, label: string): Promise<number> {
  await target.scrollIntoViewIfNeeded();
  const m = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const overflowing: { desc: string; ox: string; tabIndex: number; role: string; name: string; spill: number; reach: number; bandBleed: number | null }[] = [];
    // The identity of the one excused edge bleed: a box that CONTAINS the public site's sticky tab band (`role="tablist"` in a `sticky` parent with a
    // negative side margin, `-mx-4`) - and the most it may spill is that margin, read here from the page.
    const bandBleedOf = (n: HTMLElement): number | null => {
      for (const tablist of Array.from(n.querySelectorAll<HTMLElement>('[role="tablist"]'))) {
        const band = tablist.parentElement;
        if (band === null) continue;
        const cs = getComputedStyle(band);
        const margin = -parseFloat(cs.marginRight);
        if (cs.position === "sticky" && margin > 0) return margin;
      }
      return null;
    };
    const nameOf = (n: HTMLElement): string => {
      const labelledBy = n.getAttribute("aria-labelledby");
      const fromIds = labelledBy ? labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim() : "";
      return (n.getAttribute("aria-label") ?? "").trim() || fromIds;
    };
    for (let node: HTMLElement | null = el as HTMLElement; node && node !== document.body; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        const ox = getComputedStyle(node).overflowX;
        const desc = `${node.tagName.toLowerCase()}[${node.getAttribute("data-testid") ?? ""}] ${node.scrollWidth}>${node.clientWidth} ${ox}`;
        const left = node.getBoundingClientRect().left;
        overflowing.push({ desc, ox, tabIndex: node.tabIndex, role: node.getAttribute("role") ?? "", name: nameOf(node), spill: node.scrollWidth - node.clientWidth, reach: left + node.scrollWidth, bandBleed: bandBleedOf(node) });
      }
    }
    return { left: r.left, right: r.right, width: r.width, height: r.height, vw, overflowing };
  });
  expect(m.width, `${label}: has a box`).toBeGreaterThan(0);
  expect(m.left, `${label}: starts inside the viewport`).toBeGreaterThanOrEqual(-1);
  expect(m.right, `${label}: ends inside the ${m.vw}px viewport`).toBeLessThanOrEqual(m.vw + 1);
  const { reachable, bleeds, clipped } = classifyOverflow(m.overflowing, m.vw);
  expect(clipped.map((b) => b.desc), `${label}: nothing from the text up to the page is clipped`).toEqual([]);
  // Rule 23: never let the exemption go unchecked - every box excused above is a scroller a keyboard can reach and a screen reader can name.
  for (const b of reachable) {
    expect(b.tabIndex, `${label}: the excused scroller ${b.desc} is keyboard-focusable`).toBeGreaterThanOrEqual(0);
    expect(b.role, `${label}: the excused scroller ${b.desc} has a role`).not.toBe("");
    expect(b.name, `${label}: the excused scroller ${b.desc} has an accessible name`).not.toBe("");
  }
  test.info().annotations.push({
    type: "excused-scrollers",
    description: `${label}: ${reachable.length} reachable scroller(s) and ${bleeds.length} edge bleed(s) of ${m.overflowing.length} overflowing boxes (${bleeds.map((b) => b.desc).join("; ")})`,
  });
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

/** `target` is whole AND not CUT: everything `expectWhole` asserts (inside the viewport, every overflowing box on the way is a reachable scroller, the public tab band's
 *  edge bleed or a failure, no page scroll - the ONE bleed rule, `classifyOverflow`), plus a geometric check of its own: every ancestor whose computed overflow-x is
 *  hidden/clip must CONTAIN the target's box. The public bracket and the Schedule rows sit under the sticky tab band whose `-mx-4` makes its parent and grandparent spill 16px
 *  while clipping nothing: that spill is `classifyOverflow`'s bleed, so it is no reason to skip the scan (wave A2 once swapped `expectWhole` for a clippers-only check on
 *  exactly those boxes; this keeps that check and puts the scan back). Returns how many clipping ancestors the geometric check read. */
async function expectNotCut(page: Page, target: Locator, label: string): Promise<number> {
  await expectWhole(page, target, label);
  const m = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cut: string[] = [];
    let clippers = 0;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const ox = getComputedStyle(n).overflowX;
      if (ox !== "hidden" && ox !== "clip") continue;
      clippers++;
      const b = n.getBoundingClientRect();
      if (r.left < b.left - 1 || r.right > b.right + 1) cut.push(`${n.tagName.toLowerCase()}[${n.getAttribute("data-testid") ?? ""}] ${Math.round(b.left)}..${Math.round(b.right)} vs ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return { left: r.left, right: r.right, width: r.width, vw: document.documentElement.clientWidth, cut, clippers };
  });
  expect(m.width, `${label}: has a box`).toBeGreaterThan(0);
  expect([m.left >= -1, m.right <= m.vw + 1], `${label}: inside the ${m.vw}px viewport (${Math.round(m.left)}..${Math.round(m.right)})`).toEqual([true, true]);
  expect(m.cut, `${label}: no clipping ancestor cuts it`).toEqual([]);
  await expectNoHorizontalScroll(page);
  return m.clippers;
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

// ---- W6 app B Task 16 fix wave A2: the bracket's scroller, the big screen, the Format bubble, the public Schedule ------------------------------------------------------
/** A public double elimination of eight with the reset ON (a bracket wider than every width this file runs at: the field of eight is 1392px of tree), and the public
 *  page's path. Eight, never four: a smaller field fits at 834 and would prove nothing about a scroller. */
async function publicEight(request: Parameters<typeof newCompetition>[0], label: string, o: { start?: boolean } = {}) {
  const comp = await newCompetition(request, `W6 mobile ${label} ${TAG}-${projectTag()}`, "public");
  const de = await deDivision(request, comp.id, label, 8, { start: o.start ?? true, stageConfig: { bracketReset: true } });
  const path = await divisionPath(request, de.divisionId);
  const [, orgSlug, compSlug, divSlug] = /^\/o\/([^/]+)\/c\/([^/]+)\/d\/([^/]+)/.exec(path)!;
  return { de, path, live: `/live/${orgSlug}/${compSlug}/${divSlug}` };
}

/** A sideways scroller says what it is (rule 23, and the wave's own claim): a focusable `group` with a name, a mask on it while there is more behind either edge, and the
 *  reset tile, the LAST column, is inside its box once it is scrolled to the end. Returns the mask at each end so a caller can tell "faded" from "never measured". */
async function expectBracketScroller(page: Page, scroller: Locator, reset: Locator, label: string): Promise<{ atStart: string; atEnd: string }> {
  await expect(scroller, `${label}: a scroller is on the page`).toBeAttached({ timeout: STEP_MS });
  await expectNotCut(page, scroller, label);
  const facts = await scroller.evaluate((el) => {
    const labelledBy = el.getAttribute("aria-labelledby");
    const fromId = labelledBy ? (document.getElementById(labelledBy)?.textContent ?? "").trim() : "";
    return {
      role: el.getAttribute("role"),
      tabIndex: (el as HTMLElement).tabIndex,
      ox: getComputedStyle(el).overflowX,
      name: (el.getAttribute("aria-label") ?? "").trim() || fromId,
      over: el.scrollWidth - el.clientWidth,
    };
  });
  expect([facts.role, facts.tabIndex, facts.ox], `${label}: a focusable group that scrolls sideways (rule 23)`).toEqual(["group", 0, "auto"]);
  expect(facts.name, `${label}: named`).not.toBe("");
  expect(facts.over, `${label}: the bracket is a real scroller at this width (anti-vacuity: a fitting tree would prove nothing)`).toBeGreaterThan(1);
  const maskOf = () => scroller.evaluate((el) => getComputedStyle(el).maskImage);
  await scroller.evaluate((el) => { el.scrollLeft = 0; });
  await expect.poll(maskOf, { message: `${label}: the far edge fades while there is more to the right`, timeout: STEP_MS }).not.toBe("none");
  const atStart = await maskOf();
  await scroller.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(maskOf, { message: `${label}: the fade moves to the near edge at the end`, timeout: STEP_MS }).not.toBe(atStart);
  const atEnd = await maskOf();
  expect(atEnd, `${label}: still faded on the left once scrolled to the end`).not.toBe("none");
  const [box, tile] = [await scroller.boundingBox(), await reset.boundingBox()];
  expect(tile, `${label}: the reset tile has a box`).not.toBeNull();
  expect(tile!.x + tile!.width, `${label}: the reset column is inside the scroller's box at the end (right edge)`).toBeLessThanOrEqual(box!.x + box!.width + 1);
  expect(tile!.x, `${label}: and its left edge is too`).toBeGreaterThanOrEqual(box!.x - 1);
  await expectHit(reset, `${label}: the reset tile`);
  return { atStart, atEnd };
}

test.describe("W6 double elimination, the A2 surfaces at this width", () => {
  test("the organiser's bracket says it scrolls, and its reset column is reached by scrolling", async ({ page, request }) => {
    test.setTimeout(120_000);
    const { path } = await publicEight(request, "Mobile console bracket");
    await page.goto(`${path}?tab=fixtures`);
    await dismissCookieBanner(page);
    const panel = page.getByTestId("bracket-panel-de");
    await expect(panel).toBeAttached({ timeout: STEP_MS });
    const scroller = panel.locator('[role="group"][tabindex="0"]').first();
    const name = await scroller.evaluate((el) => {
      const id = el.getAttribute("aria-labelledby");
      return { id, text: id ? (document.getElementById(id)?.textContent ?? "").trim() : "" };
    });
    expect(name.id, "T86: named by the card's own heading").not.toBeNull();
    expect(name.text, "T86: the heading has words").not.toBe("");
    await expectBracketScroller(page, scroller, panel.getByTestId("bracket-reset-if-needed"), "the organiser's bracket");
  });

  test("the public bracket says it scrolls, and its reset card is reached by scrolling", async ({ page, request }) => {
    test.setTimeout(120_000);
    const { live } = await publicEight(request, "Mobile public bracket");
    await page.goto(`${live}?tab=standings`);
    await dismissCookieBanner(page);
    const scroller = page.locator('[data-bracket="double-elim"]');
    await expect(scroller.first()).toBeAttached({ timeout: STEP_MS });
    const label = await scroller.first().getAttribute("aria-label");
    expect(label ?? "", "T87: the public scroller carries its own name").not.toBe("");
    await expectBracketScroller(page, scroller.first(), scroller.first().getByTestId("bracket-reset-if-needed"), "the public bracket");
  });

  test("the big screen's bracket slide fits the screen whole: the reset tile is on it, nothing scrolls", async ({ page, request }) => {
    test.setTimeout(120_000);
    const { live } = await publicEight(request, "Mobile present slide");
    await page.goto(`${live}/present`);
    // Mounted first (the masthead clock is set by an effect), as w4-knockout-app-a-public.spec.ts does: below lg (every width this file runs at) the board waits behind its "made for a
    // TV" card (ruling C1, `max-lg:hidden`), and its Show the board anyway has no handler before hydration. A hidden board has no width: the fitter would read 0 and answer scale 1.
    await expect(page.locator("header span.tabular-nums"), "the board mounted").toBeAttached({ timeout: STEP_MS });
    await dismissCookieBanner(page);
    const showBoard = page.getByTestId("kiosk-phone-card-show-board");
    await expect(showBoard, "premise: below lg the phone card stands in for the board").toBeVisible({ timeout: STEP_MS });
    await showBoard.click();
    await expect(page.getByTestId("kiosk-board"), "the viewer chose the board: it is displayed").toBeVisible({ timeout: STEP_MS });
    // ONE atomic read (the deck rotates its slides on a timer, so two reads could be two slides): null while the reset tile's slide is not the one up.
    const read = () =>
      page.evaluate(() => {
        const tileEl = document.querySelector('[data-testid="slide-reset-if-needed"]');
        const fitEl = tileEl?.closest('[data-testid="fit-to-width"]');
        if (!tileEl || !fitEl) return null;
        const f = fitEl.getBoundingClientRect();
        const t = tileEl.getBoundingClientRect();
        return {
          scale: Number(fitEl.getAttribute("data-scale")),
          fitLeft: f.left,
          fitRight: f.right,
          tileLeft: t.left,
          tileRight: t.right,
          vw: document.documentElement.clientWidth,
          scrolls: fitEl.scrollWidth > fitEl.clientWidth + 1,
          settled: (document.querySelector(".animate-slide-in")?.getAnimations() ?? []).every((a) => a.playState === "finished"),
        };
      });
    let m: Awaited<ReturnType<typeof read>> = null;
    for (let i = 0; i < 40; i++) {
      m = await read();
      if (m === null) await page.keyboard.press("ArrowRight"); // not on the bracket slide yet
      else if (m.settled && m.scale < 1) break; // the entrance has finished and the ResizeObserver has read the displayed host
      await page.waitForTimeout(400);
    }
    expect(m, "premise: the deck has the bracket slide, with the reset drawn inside the fitter").not.toBeNull();
    expect(m!.scale, "T74: the 1392px tree is scaled DOWN once the board is shown, at every width this file runs at").toBeLessThan(1);
    expect(m!.scale, "and never to nothing").toBeGreaterThan(0.1);
    expect([m!.fitLeft >= -1, m!.fitRight <= m!.vw + 1], `the fit box is inside the ${m!.vw}px viewport`).toEqual([true, true]);
    expect(m!.scrolls, "nothing inside it scrolls: a kiosk cannot").toBe(false);
    expect([m!.tileLeft >= -1, m!.tileRight <= m!.vw + 1], "the reset tile - the LAST column - is on screen").toEqual([true, true]);
    await expectNoHorizontalScroll(page);
  });

  test("the Format reason bubble stays inside the viewport", async ({ page, request }) => {
    test.setTimeout(120_000);
    const { de, path } = await publicEight(request, "Mobile format tip");
    const first = (await de.rows()).find(playable);
    expect(first, "premise: a line to play").toBeDefined();
    await homeWins(request, first!.id); // scoring has started, so the Format control is locked and says why
    await page.goto(`${path}?tab=fixtures`);
    await dismissCookieBanner(page);
    const button = page.getByTestId("division-rules-format");
    await button.scrollIntoViewIfNeeded();
    const vw = page.viewportSize()!.width;
    if (vw >= 768) await button.hover();
    else await button.click({ force: true });
    const tip = page.getByTestId("division-rules-format-reason");
    await expect(tip, "T73: the bubble says why").toBeVisible({ timeout: STEP_MS });
    await expect(tip).toHaveText(say("formatChange.err.FORMAT_LOCKED"));
    const r = await tip.boundingBox();
    expect([r!.x >= -1, r!.x + r!.width <= vw + 1], `the bubble sits inside the ${vw}px viewport (left ${r!.x}, right ${r!.x + r!.width})`).toEqual([true, true]);
    await expectNoHorizontalScroll(page);
  });

  test("the public Schedule tab reads the unplayed reset as \"If needed\", whole, and not as two slot labels", async ({ page, request }) => {
    test.setTimeout(120_000);
    const { de, live } = await publicEight(request, "Mobile schedule word");
    const reset = (await de.rows()).find((l) => l.ext_key === "gf-reset");
    expect(reset, "premise: the reset line exists").toBeDefined();
    await page.goto(`${live}?tab=schedule`);
    await dismissCookieBanner(page);
    const word = page.locator(`a[href$="/fixtures/${reset!.id}"]`).getByTestId("schedule-if-needed");
    await expect(word, "T72: the reset's row reads the word").toHaveCount(1, { timeout: STEP_MS });
    await expect(word).toHaveText(EN_PUBLIC["matchCentre.status.ifNeeded"]!);
    await expectNotCut(page, word, "the 'If needed' word");
    await expectHit(word, "the 'If needed' row");
    await expectNoHorizontalScroll(page);
  });
});

// Final places (Option A, owner 2026-12-02): the card above a finished bracket, read at every phone and tablet width (AGENTS rules 21-23). The card is the
// same DOM everywhere (a container query, never a second tree): each place is one row with its chip, the names truncate - a 43-character name must not
// widen the page - and the console's staff line sits under each name and WRAPS (a short sentence: it is never ellipsised, never clipped). The desktop proofs
// (the words, the places, the staff line against the oracle) are in e2e/final-places.spec.ts; here each state must (a) leave the page with no horizontal
// scroll, (b) keep every chip whole, (c) show each name whole or deliberately ellipsised WITH its full text on `title`, (d) actually truncate a NAME at a
// phone width (a name that fits proves nothing about the chain), and (e) read every staff line whole: wrapped, its widest line inside its box.
// The label names the division AND prefixes every entrant ("<label> P1 <tag>"), so it is three breakable words: the page's own h1 is text-4xl and
// one unbreakable 35-character word widens a 320px page by itself (not this card's defect), while the entrant names still run well past 43 characters.
const LONG_LABEL = "Wolfeschlegel Steinhausen Bergerdorff";

async function cardAfterReload(page: Page, url: string, what: string): Promise<Locator> {
  let first = true;
  await expect
    .poll(
      async () => {
        await page.goto(url);
        if (first) await dismissCookieBanner(page);
        first = false;
        return page.getByTestId("final-places").count();
      },
      { message: what, timeout: STEP_MS * 3, intervals: [500, 1_000, 2_000] },
    )
    .toBe(1);
  return page.getByTestId("final-places");
}

/** Every NAME under the card is whole, or ellipsised with its full text on `title`; at a phone width at least one really is cut, so the long-name chain
 *  (min-w-0 on every box from the card to the name) is exercised. */
async function expectNamesReachable(page: Page, card: Locator, testid: string, label: string): Promise<void> {
  const els = card.getByTestId(testid);
  const count = await els.count();
  expect(count, `${label}: the card has some`).toBeGreaterThan(0);
  let cut = 0;
  for (let i = 0; i < count; i++) {
    const el = els.nth(i);
    const text = ((await el.textContent()) ?? "").trim();
    await expectNameReachable(el, text, `${label} ${i + 1}`);
    if (await el.evaluate((node) => node.scrollWidth > node.clientWidth + 1)) cut++;
  }
  const vw = page.viewportSize()!.width;
  if (vw < 600) expect(cut, `${label}: at ${vw}px at least one is really truncated (the chain is exercised)`).toBeGreaterThan(0);
}

/** A staff line ("Out in losers' round 2") is a short sentence, not a name: it WRAPS, so it is read whole at every width. Whole means the widest line of its
 *  text fits its box (a 1px overflow still draws an ellipsis, which scrollWidth within 1px would not show), and it is never made to clip by design:
 *  no `text-overflow: ellipsis`, no `white-space: nowrap`. (Review round 2: "Out in semi-fina..." at 320px, console knockout.) */
async function expectStaffLinesWhole(card: Locator, label: string): Promise<void> {
  const els = card.getByTestId("final-places-sub");
  const count = await els.count();
  expect(count, `${label}: the card has some`).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const m = await els.nth(i).evaluate((node) => {
      const cs = getComputedStyle(node);
      const range = document.createRange();
      range.selectNodeContents(node);
      return { text: (node.textContent ?? "").trim(), boxW: node.clientWidth, textW: range.getBoundingClientRect().width, scrollW: node.scrollWidth, ellipsis: cs.textOverflow === "ellipsis", nowrap: cs.whiteSpace === "nowrap" || cs.whiteSpace === "pre" };
    });
    const at = `${label} ${i + 1} ("${m.text}")`;
    expect(m.ellipsis, `${at}: is not ellipsised`).toBe(false);
    expect(m.nowrap, `${at}: is allowed to wrap`).toBe(false);
    expect(m.textW, `${at}: its widest line (${m.textW}px) fits its ${m.boxW}px box`).toBeLessThanOrEqual(m.boxW + 0.5);
    expect(m.scrollW, `${at}: nothing of it overflows`).toBeLessThanOrEqual(m.boxW + 1);
  }
}

test.describe("Final places at this width", () => {
  test("a finished double elimination on the public page: every chip whole, long names truncated with their text on title, no staff line, no page scroll", async ({ page, request }) => {
    test.setTimeout(240_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `FP mobile pub ${tag}`, "public");
    const de = await deDivision(request, comp.id, LONG_LABEL, 8, { start: true });
    await playOut(request, de.rows);
    await completeStage(request, de.stageId);
    const want = rulebookDoubleElim(await de.rows());
    const { live } = await slugsOf(request, de.divisionId);
    const card = await cardAfterReload(page, `${live}?tab=standings`, "the finished card shows");
    await expect(card).toBeVisible();
    expect(await page.getByTestId("final-places-chip").allTextContents(), "the rulebook's places, in the card's words").toEqual(expectedChips(want));
    expect(await page.getByTestId("final-places-chip").allTextContents()).toContain(chipWord(5, true));
    await expect(card.getByTestId("final-places-sub"), "public: no staff line").toHaveCount(0);
    const longest = (await de.entrants()).map((e) => e.display_name).sort((a, b) => b.length - a.length)[0]!;
    expect(longest.length, "premise: a realistic long name").toBeGreaterThanOrEqual(43);
    await expectWhole(page, card, "the Final places card");
    for (const chip of await page.getByTestId("final-places-chip").all()) await expectWhole(page, chip, "a place chip");
    await expectNamesReachable(page, card, "final-places-name", "a name");
    await expectNoHorizontalScroll(page);
  });

  test("the organiser's console card: the staff line is read whole under each name, and the page does not scroll", async ({ page, request }) => {
    test.setTimeout(240_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `FP mobile staff ${tag}`);
    const de = await deDivision(request, comp.id, LONG_LABEL, 8, { start: true });
    await playOut(request, de.rows);
    await completeStage(request, de.stageId);
    await page.goto(await divisionPath(request, de.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const card = page.getByTestId("final-places");
    await expect(card, "the console's card").toBeVisible({ timeout: STEP_MS });
    await expect(card.getByTestId("final-places-sub")).toHaveCount(8);
    await expect(card.getByTestId("final-places-sub").first()).toHaveText(say("finalPlaces.exit.wonGrandFinal"));
    await expectWhole(page, card, "the console card");
    await expectNamesReachable(page, card, "final-places-name", "a name");
    await expectStaffLinesWhole(card, "a staff line");
    await expectNoHorizontalScroll(page);
  });

  test("the organiser's console knockout card: read whole in the stage card with the Bracket panel CLOSED, each staff line whole, and the page does not scroll", async ({ page, request }) => {
    // Review I-3: the card is not behind the Bracket button - a finished stage starts folded (PB1), so unfolding it is the one tap that reads the places.
    test.setTimeout(240_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `FP mobile ko staff ${tag}`);
    const ko = await knockoutDivision(request, comp.id, LONG_LABEL, 8, { start: true });
    await playOut(request, ko.rows);
    await completeStage(request, ko.stageId);
    const want = rulebookKnockout(await ko.rows());
    await page.goto(await divisionPath(request, ko.divisionId, "?tab=fixtures"));
    await dismissCookieBanner(page);
    const stage = stageCardOf(page, ko.stageId);
    await expect(stage).toBeVisible({ timeout: STEP_MS });
    await expandStageCard(stage);
    const card = stage.getByTestId("final-places");
    await expect(card, "the console's knockout card, read without opening the Bracket panel").toBeVisible({ timeout: STEP_MS });
    await expect(stage.getByTestId("stage-bracket"), "premise: the Bracket panel is closed").toHaveCount(0);
    expect(await card.getByTestId("final-places-chip").allTextContents()).toEqual(expectedChips(want, 4));
    expect(await card.getByTestId("final-places-chip").allTextContents()).toEqual(["1st", "2nd", chipWord(3, true)]);
    expect(await card.getByTestId("final-places-sub").allTextContents(), "one staff line per name: the final's two, then the two semi-final exits").toEqual([
      say("finalPlaces.exit.wonFinal"),
      say("finalPlaces.exit.lostFinal"),
      ...Array(2).fill(say("finalPlaces.exit.outIn", { round: say("bracket.round.semi").toLowerCase() })),
    ]);
    await expectWhole(page, card, "the console knockout card");
    for (const chip of await card.getByTestId("final-places-chip").all()) await expectWhole(page, chip, "a place chip");
    for (const sub of await card.getByTestId("final-places-sub").all()) await expectWhole(page, sub, "a staff line");
    await expectNamesReachable(page, card, "final-places-name", "a name");
    await expectStaffLinesWhole(card, "a staff line");
    await expectNoHorizontalScroll(page);
  });

  test("a finished single knockout on the public page: 1st, 2nd and the shared 3rd, whole, with the note", async ({ page, request }) => {
    test.setTimeout(240_000);
    const tag = `${TAG}-${projectTag()}`;
    const comp = await newCompetition(request, `FP mobile ko ${tag}`, "public");
    const ko = await knockoutDivision(request, comp.id, LONG_LABEL, 8, { start: true });
    await playOut(request, ko.rows);
    await completeStage(request, ko.stageId);
    const want = rulebookKnockout(await ko.rows());
    const { live } = await slugsOf(request, ko.divisionId);
    const card = await cardAfterReload(page, `${live}?tab=standings`, "the finished card shows");
    expect(await page.getByTestId("final-places-chip").allTextContents()).toEqual(expectedChips(want, 4));
    expect(await page.getByTestId("final-places-chip").allTextContents()).toEqual(["1st", "2nd", chipWord(3, true)]);
    await expect(card.getByTestId("final-places-note")).toBeVisible();
    await expectWhole(page, card, "the knockout card");
    await expectWhole(page, card.getByTestId("final-places-note"), "the note");
    await expectNamesReachable(page, card, "final-places-name", "a name");
    await expectNoHorizontalScroll(page);
  });
});
