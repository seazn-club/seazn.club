import { test, expect, type Locator, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, overflowingIn } from "../helpers";
import {
  activeOrgSlug,
  hubDoc,
  hubUrl,
  knockoutDivision,
  openOverview,
  publicCompetition,
  rowOf,
  type Seeded,
} from "../support/hub-champions-kit";
import { hitFloor, paintedInsideViewport, projectTag } from "./_shared";

// The competition hub's Champions panel at the seven width projects (320 / 360 / 375 / 390 / 430 / 768 / 834). The desktop file
// (e2e/hub-champions.spec.ts) drives the same panel at 1280 and switches viewport inside a test; it is NOT run by these projects
// (a spec outside e2e/mobile/ runs at its one desktop width), so a phone or a tablet browser never saw the panel until this file.
// Both files seed through the SAME helpers (e2e/support/hub-champions-kit.ts): a real finished bracket built through the product's API,
// never a fixture, and every expected NAME is read from the organiser's own entrant and fixture rows.
//
// WHAT IT HOLDS AT EVERY WIDTH (apps/web vitest is `environment: "node"`: markup, no cascade, no layout - none of this can be seen there):
//   1. EMPTY first - a competition with no decided title has NO panel; the decided one, opened the same way, has it.
//   2. The panel and one row per DECIDED division, in division order, the undecided division absent: the winner UNDER the division name on a
//      phone (< 768), BESIDE it at 768 and up - a composition, not a shrink.
//   3. No page scroll, and nothing clipped: `expectNoHorizontalScroll` for the page, `overflowingIn` (the repo's one clip scan) for the panel and
//      for the whole Overview that holds it, `paintedInsideViewport` for every painted box. The panel has no scroller, no deliberate ellipsis and no
//      screen-reader-only overhang, so each of those three exemptions is held to ZERO (AGENTS.md 23): a box that starts needing one must say why.
//   4. Long names: a 43-character name with spaces, and a worse one with none (a club name is typed without spaces more often than a surname is),
//      wrap INSIDE their row - the row, the panel and the page do not widen, and the name takes more than one line exactly when it is wider than its
//      cell. The `min-w-0` chain (the grid items: section, both cells) and `overflow-wrap: anywhere` are read off the computed style as well,
//      because each of the two alone still keeps a name inside its row: the behaviour cannot tell which guard went missing.
//   5. "All brackets" is a real 44px tap target - hit-tested with `elementFromPoint` at its top edge, centre and bottom edge (a bounding box is
//      paint, not a tap) - and a real tap on it lands on the Knockout tab.
//
// PROJECT GROUP / SERIAL. These run in the seven width projects only (`MOBILE_SPECS` in playwright.config.ts selects every
// e2e/mobile/*.spec.ts; `parallel` and `serial` ignore the directory - e2e-ci-wiring.test.ts pins both). The file is NOT in a serial describe: its
// tests only READ what `beforeAll` seeded, none depends on another's result, and a red must not skip the tests after it (AGENTS.md 21). The width
// projects set `fullyParallel: false`, so within one project the file's tests still run in source order on one worker.

// ---------------------------------------------------------------------------
// Budget (AGENTS.md 20): derived from what the seeding does, so a bigger bracket moves the ceiling with it.
// ---------------------------------------------------------------------------

const API_CALL_MS = 1_500;
const FLOOR_MS = 60_000;
/** API calls a 4-entrant knockout division costs: create + read, entrants, stage create + generate, start; then per scored round one fixtures
 *  read and two calls per score; and, once the final is played, the two reads that name its sides. */
const knockoutCalls = (scored: readonly number[]) => 6 + scored.reduce((calls, n) => calls + 1 + 2 * n, 0) + (scored.length >= 2 ? 2 : 0);
const FINISHED = [2, 1] as const; // both semi-finals, then the final
const SEMIS_ONLY = [2] as const;
const SEED_CALLS =
  1 + // the active org's slug
  2 + knockoutCalls(FINISHED) + knockoutCalls(FINISHED) + knockoutCalls(SEMIS_ONLY) + // the decided competition: two titles and a semi-finals-only draw
  2 + knockoutCalls([]); // the undecided one: a draw nobody has played
const SEED_BUDGET_MS = FLOOR_MS + SEED_CALLS * API_CALL_MS;

// ---------------------------------------------------------------------------
// The names (all four entrants of a division are long, so whichever side wins the final is a long name)
// ---------------------------------------------------------------------------

/** 43 characters each, with spaces and a hyphenated double surname: a realistic name that wraps at a space or the hyphen. */
const SPACED = [
  "Maximilian Montgomery-Featherstonehaugh III",
  "Bartholomew Wolfeschlegel-Ramsbottom Junior",
  "Alexandra Kowalczyk-Papadopoulos de la Cruz",
  "Christopher Llewellyn-Featherstone Fitzjohn",
] as const;
/** One unbroken token each (a real place name, then a club's suffix): the only name that can show a missing `min-w-0` / `overflow-wrap: anywhere`,
 *  because a name with spaces breaks at a space and never asks the cell to grow. 62 to 67 characters. */
const PLACE = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
const TOKENS = [`${PLACE}Town`, `${PLACE}Rovers`, `${PLACE}United`, `${PLACE}Athletic`] as const;
const LONG_NAME_CHARS = 43;
const DIVISION_SPACED = "Mens Open Singles Championship Division";
const DIVISION_TOKEN = "Veterans over fifty-five plus handicap";

/** The viewport each width project declares, so the file cannot run at a width it did not mean to (a project that changed its viewport, or a new
 *  project, fails here by name instead of passing at the wrong width). The break the owner states: phones stack, 768 and up sit beside. */
const PROJECT_WIDTH: Record<string, number> = {
  "mobile-320": 320,
  "mobile-360": 360,
  "mobile-se": 375,
  "mobile-14": 390,
  "mobile-430": 430,
  "tablet-768": 768,
  "tablet-834": 834,
};
const TABLET_FROM = 768;

/** The width this project runs at, checked against what the project declares. */
function widthOf(page: Page): number {
  const width = page.viewportSize()?.width;
  expect(width, "the project sets a viewport").toBeDefined();
  expect(PROJECT_WIDTH[projectTag()], `${projectTag()} is a width project this file knows`).toBe(width);
  return width!;
}

test.describe("competition hub: Champions panel at the width projects", () => {
  // Read-only after `beforeAll`, no test depends on another: default mode, NOT serial (see the header).
  test.describe.configure({ mode: "default" });

  let orgSlug = "";
  /** Two decided divisions (long names) and a third whose final is not played: "2 of 3 decided", with a Knockout tab. */
  let decided: Seeded;
  /** A draw nobody has played: nothing decided anywhere. */
  let undecided: Seeded;

  test.beforeAll(async ({ playwright }, testInfo) => {
    testInfo.setTimeout(SEED_BUDGET_MS);
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL,
      storageState: testInfo.project.use.storageState,
    });
    try {
      orgSlug = await activeOrgSlug(request);
      {
        const comp = await publicCompetition(request, "Hub Champions Widths");
        const spaced = await knockoutDivision(request, comp.id, DIVISION_SPACED, FINISHED, SPACED);
        const token = await knockoutDivision(request, comp.id, DIVISION_TOKEN, FINISHED, TOKENS);
        const juniors = await knockoutDivision(request, comp.id, "Juniors Draw", SEMIS_ONLY);
        decided = {
          compSlug: comp.slug,
          divisionSlugs: [spaced.division.slug, token.division.slug, juniors.division.slug],
          doc: await hubDoc(request, orgSlug, comp.slug),
          champion: { [spaced.division.slug]: spaced.result!, [token.division.slug]: token.result! },
        };
      }
      {
        const comp = await publicCompetition(request, "Hub Champions Widths Draw");
        const cup = await knockoutDivision(request, comp.id, "Draw Cup", []);
        undecided = { compSlug: comp.slug, divisionSlugs: [cup.division.slug], doc: await hubDoc(request, orgSlug, comp.slug), champion: {} };
      }
    } finally {
      await request.dispose();
    }
  });

  test("EMPTY first: a competition with no decided title has NO panel at this width - and the decided one, opened the same way, has it", async ({ page }) => {
    widthOf(page);
    expect(undecided.doc.divisions.length, "premise: the document lists the division").toBeGreaterThan(0);
    expect(undecided.doc.divisions.every((d) => d.title === undefined), "premise: no title anywhere in the document").toBe(true);
    await openOverview(page, hubUrl(orgSlug, undecided));
    await expect(page.getByTestId("mh-champions")).toHaveCount(0);
    await expect(page.getByTestId("mh-sec-champions")).toHaveCount(0);
    await expectNoHorizontalScroll(page);
    // The opposite, on the same tab: the page that has a decided division shows it, so the absence above is not a page that never rendered.
    await openOverview(page, hubUrl(orgSlug, decided));
    await expect(page.getByTestId("mh-champions")).toBeVisible();
  });

  test("one row per decided division, in division order: the winner UNDER the division name on a phone, BESIDE it from 768", async ({ page }) => {
    const width = widthOf(page);
    const [spacedSlug, tokenSlug, juniorsSlug] = decided.divisionSlugs as [string, string, string];
    // Premise, from the hub document the page renders from: two titles, on the divisions the organiser's own rows say are decided.
    expect(decided.doc.divisions.map((d) => [d.slug, d.title?.kind ?? null])).toEqual([
      [spacedSlug, "champion"],
      [tokenSlug, "champion"],
      [juniorsSlug, null],
    ]);
    await openOverview(page, hubUrl(orgSlug, decided));
    await expect(page.getByTestId("mh-champions")).toBeVisible();
    await expect(page.getByTestId("mh-champions-count")).toHaveText("2 of 3 decided");
    const rows = page.locator('[data-testid^="mh-champions-row-"]');
    await expect(rows, "one row per decided division").toHaveCount(2);
    await expect(rowOf(page, juniorsSlug), "the undecided division has no row").toHaveCount(0);
    expect(await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-testid"))), "division order").toEqual([
      `mh-champions-row-${spacedSlug}`,
      `mh-champions-row-${tokenSlug}`,
    ]);
    let checked = 0;
    for (const slug of [spacedSlug, tokenSlug]) {
      const row = rowOf(page, slug);
      const { name, beaten } = decided.champion[slug]!;
      await expect(row).toContainText(name);
      await expect(row).toContainText(`Beat ${beaten!} in the`);
      // The row's two cells: the division name, then the winner. One above the other below 768, side by side at 768 and up.
      const cells = await row.evaluate((li) => {
        const [division, winner] = [...li.children].map((c) => c.getBoundingClientRect());
        return { divisionLeft: division!.left, divisionRight: division!.right, divisionBottom: division!.bottom, winnerLeft: winner!.left, winnerTop: winner!.top };
      });
      if (width >= TABLET_FROM) {
        expect(cells.winnerLeft, `${slug} at ${width}: the winner sits beside the division name`).toBeGreaterThanOrEqual(cells.divisionRight - 0.5);
        expect(cells.winnerTop, `${slug} at ${width}: ...in the same band, not under it`).toBeLessThan(cells.divisionBottom);
      } else {
        expect(cells.winnerTop, `${slug} at ${width}: the winner sits under the division name`).toBeGreaterThanOrEqual(cells.divisionBottom - 0.5);
        expect(Math.abs(cells.winnerLeft - cells.divisionLeft), `${slug} at ${width}: in the same column as the division name`).toBeLessThanOrEqual(1);
      }
      checked++;
    }
    expect(checked, "rows whose composition was read").toBe(2);
  });

  test("no page scroll and nothing clipped: the page, the panel, every box in it, and the Overview that holds it", async ({ page }) => {
    widthOf(page);
    await openOverview(page, hubUrl(orgSlug, decided));
    const panel = page.getByTestId("mh-champions");
    await expect(panel).toBeVisible();
    await expectNoHorizontalScroll(page);
    const inPanel = await overflowingIn(page, '[data-testid="mh-champions"]', "*", "the Champions panel was not in the DOM");
    expect(inPanel.clipped, "a box in the panel holds more than it shows").toEqual([]);
    // Three exemptions the scan allows elsewhere, each held to ZERO here (AGENTS.md 23): nothing in this panel scrolls, is cut with an ellipsis
    // on purpose, or is screen-reader-only, so any box that lands in one of them is new and must be explained, not slipped past.
    expect(inPanel.scrollable, "the panel has no scroller").toEqual([]);
    expect(inPanel.truncatedByDesign, "the panel truncates nothing on purpose (a name WRAPS)").toEqual([]);
    expect(inPanel.screenReaderOnly, "the panel has no screen-reader-only overhang").toEqual([]);
    const inOverview = await overflowingIn(page, '[data-testid="mh-overview"]', "*", "the Overview was not in the DOM");
    expect(inOverview.clipped, "a box between the panel and the page holds more than it shows").toEqual([]);
    const painted = await paintedInsideViewport(panel, "the Champions panel");
    expect(painted, "boxes painted inside the viewport (zero would make the check above vacuous)").toBeGreaterThan(10);
  });

  /** The facts about one winner name that the long-name test reads, measured in the page. `natural` is the width the text wants on one line
   *  (the element briefly set to `white-space: nowrap`, read, and put back), `avail` the width it has. */
  async function measureName(name: Locator) {
    return name.evaluate((el) => {
      const cs = getComputedStyle(el);
      const lineHeight = parseFloat(cs.lineHeight);
      const box = el.getBoundingClientRect();
      const lines = Math.round(box.height / lineHeight);
      const avail = el.clientWidth;
      const before = (el as HTMLElement).style.whiteSpace;
      (el as HTMLElement).style.whiteSpace = "nowrap";
      const natural = el.scrollWidth;
      (el as HTMLElement).style.whiteSpace = before;
      const li = el.closest("li")!;
      const panel = el.closest('[data-testid="mh-champions"]')!;
      const min = (node: Element) => getComputedStyle(node).minWidth;
      return {
        lineHeight,
        lines,
        avail,
        natural,
        right: box.right,
        panelRight: panel.getBoundingClientRect().right,
        viewport: document.documentElement.clientWidth,
        rowSpill: li.scrollWidth - li.clientWidth,
        panelSpill: panel.scrollWidth - panel.clientWidth,
        overflowWrap: cs.overflowWrap,
        // The chain, where `min-width: auto` is more than a spelling of 0: a GRID ITEM. The section is one below `lg` (the Overview wrappers are
        // `display: contents`, so it sits in the Overview grid itself) and the row's two cells always are. The panel and the row are plain block boxes
        // (children of the section and the list), where Chrome reports `auto` as `0px` with or without the class - asserting them would pass whether
        // or not `min-w-0` were there, so they are left out rather than counted as guarded.
        chain: {
          section: min(panel.closest('[data-testid="mh-sec-champions"]')!),
          divisionCell: min(li.children[0]!),
          winnerCell: min(li.children[1]!),
        },
      };
    });
  }

  test("a 43-character champion wraps inside its row - spaced, and as one unbroken token - and the row, the panel and the page do not widen", async ({ page }) => {
    const width = widthOf(page);
    const [spacedSlug, tokenSlug] = decided.divisionSlugs as [string, string, string];
    await openOverview(page, hubUrl(orgSlug, decided));
    await expect(page.getByTestId("mh-champions")).toBeVisible();
    let measured = 0;
    for (const [slug, kind] of [[spacedSlug, "spaced"], [tokenSlug, "unbroken"]] as const) {
      const row = rowOf(page, slug);
      const { name, beaten } = decided.champion[slug]!;
      // Premise: the champion really is a long name (every entrant of the division is), so this is the long-name case and not a short one.
      expect(name.length, `${kind}: the champion's name is long`).toBeGreaterThanOrEqual(LONG_NAME_CHARS);
      expect(beaten!.length, `${kind}: so is the beaten finalist's, in the sentence under it`).toBeGreaterThanOrEqual(LONG_NAME_CHARS);
      const winnerName = row.getByText(name, { exact: true });
      await expect(winnerName).toBeVisible();
      const m = await measureName(winnerName);
      expect(Number.isFinite(m.lineHeight) && m.lineHeight > 0, `${kind}: the name has a pixel line height`).toBe(true);
      // Inside the row, the panel and the page: nothing widened to make room for it.
      expect(m.rowSpill, `${kind} at ${width}: the row holds more than it shows`).toBeLessThanOrEqual(1);
      expect(m.panelSpill, `${kind} at ${width}: the panel holds more than it shows`).toBeLessThanOrEqual(1);
      expect(m.right, `${kind} at ${width}: the name ends inside the panel`).toBeLessThanOrEqual(m.panelRight + 0.5);
      expect(m.right, `${kind} at ${width}: the name ends inside the viewport`).toBeLessThanOrEqual(m.viewport + 0.5);
      const inRow = await overflowingIn(page, `[data-testid="mh-champions-row-${slug}"]`, "*", `row ${slug} was not in the DOM`);
      expect(inRow.clipped, `${kind} at ${width}: a box in the row holds more than it shows`).toEqual([]);
      // It wraps exactly when it has to: more than one line iff the text wants more than its cell has. Derived from the page's own measure.
      if (m.natural > m.avail + 1) expect(m.lines, `${kind} at ${width}: ${m.natural}px of text in ${m.avail}px takes more than one line`).toBeGreaterThanOrEqual(2);
      else expect(m.lines, `${kind} at ${width}: it fits on one line`).toBe(1);
      // The unbroken token is wider than any phone's cell by a wide margin, so on a phone it MUST have broken mid-token: this is the premise
      // that makes the mechanism above something other than a name that happened to fit.
      if (kind === "unbroken" && width < TABLET_FROM) {
        expect(m.natural, `unbroken at ${width}: premise - the token is wider than its cell`).toBeGreaterThan(m.avail);
        expect(m.lines, `unbroken at ${width}: it broke inside the token`).toBeGreaterThanOrEqual(2);
      }
      // The chain, off the computed style: the grid items from the section down (`min-width: 0`), and the name and the sentence under it break
      // anywhere. Read directly because the behaviour above cannot see either alone: with `overflow-wrap: anywhere` a cell shrinks without
      // `min-w-0`, and with `min-w-0` a name breaks without `anywhere` - only losing BOTH widens the row (the combined mutant in the harness run).
      for (const [part, value] of Object.entries(m.chain)) expect(value, `${kind}: the ${part} may shrink (min-width)`).toBe("0px");
      expect(m.overflowWrap, `${kind}: the name breaks anywhere`).toBe("anywhere");
      const sentence = await row.locator("p", { hasText: "Beat" }).evaluate((el) => getComputedStyle(el).overflowWrap);
      expect(sentence, `${kind}: so does the "Beat ..." sentence`).toBe("anywhere");
      measured++;
    }
    expect(measured, "names measured").toBe(2);
    await expectNoHorizontalScroll(page);
  });

  test("'All brackets' is a real 44px tap target - hit-tested at its edges and centre - and a tap lands on the Knockout tab", async ({ page }) => {
    const width = widthOf(page);
    expect(decided.doc.tabs, "premise: the competition has a Knockout tab to go to").toContain("knockout");
    await openOverview(page, hubUrl(orgSlug, decided));
    const link = page.getByTestId("mh-champions-all");
    await expect(link).toHaveAttribute("href", "?tab=knockout");
    // `elementFromPoint` at the top edge, the centre and the bottom edge, after centring it under the sticky header; and the 44px floor on its height.
    await hitFloor(link, `'All brackets' at ${width}`, 44);
    const box = (await link.boundingBox())!;
    expect(box.width, `'All brackets' at ${width}: wide enough to hit`).toBeGreaterThanOrEqual(44);
    await link.click();
    await expect(page, "the tap navigates to the Knockout tab").toHaveURL(/[?&]tab=knockout/);
    await expect(page.getByTestId("mh-tab-panel-knockout")).toBeVisible();
    await expect(page.getByTestId("mh-knockout")).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
