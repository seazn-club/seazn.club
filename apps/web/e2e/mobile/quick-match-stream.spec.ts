// The quick match page's camera card at every width: the offer, open and folded away, and the set-up with its code (design
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md; what the card does is walkthrough/quick-match-stream.spec.ts).
//
// WHERE IT RUNS. The card exists only where streaming is on. The e2e-mobile job's server has it off, so there this SKIPS by name; e2e.yml's
// e2e-seazn job, the one with SEAZN_HOSTED_LIVE=true, runs it at all seven widths, and its must-have-RUN step reds when a width is skipped or
// missing. Where streaming is on, a page without the card fails here: nothing in this file looks at whether it is there first.
//
// A file of its own, not a case in quick-match.spec.ts, because that job picks its specs by file, never by title.
import { test, expect, type Locator } from "@playwright/test";
import { expectNoHorizontalScroll } from "../helpers";
import { anonymousBrowser, askForCode, makeQuickMatch, streamCard, ui, uiCount } from "../helpers/quick-match-guest";
import { CARD_CASE_MS } from "../helpers/quick-match-stream-clock";
import { NAV_MS } from "../helpers/seazn-hosted-clock";
import { QUICK_MATCH_STREAM_MAX } from "../../src/lib/quick-match-constants";
import { hitFloor, paintedInsideViewport, projectTag, projectViewport } from "./_shared";

test.skip(process.env.SEAZN_HOSTED_LIVE !== "true", "streaming is off here, so the page has no camera card (e2e.yml's e2e-seazn job runs this)");

/** A long name: the card carries both on its picture. */
const SIDES = ["Priya Raghunathan & Tomasz Wisniewski", "The Extraordinarily Long-Named Doubles Pair"];
/** The house floor for a tap. */
const FINGER = 44;

test("the camera card: the offer, folded away and remembered, and the set-up hold at this width, every control 44px, nothing past the edge", async ({ browser }) => {
  test.setTimeout(CARD_CASE_MS);
  const ctx = await anonymousBrowser(browser, projectViewport()!);
  try {
    const page = await ctx.newPage();
    await makeQuickMatch(page, "Friday badminton at the Harbourside", SIDES);
    const card = streamCard(page);
    let boxes = 0;
    let controls = 0;
    const holds = async (step: string, tappable: Record<string, Locator>): Promise<void> => {
      await expect(card, `the card at ${step}`).toHaveAttribute("data-step", step, { timeout: NAV_MS });
      await expectNoHorizontalScroll(page);
      boxes += await paintedInsideViewport(card, `the card at ${step}, ${projectTag()}`);
      for (const [name, control] of Object.entries(tappable)) {
        await hitFloor(control, name, FINGER);
        controls += 1;
      }
    };

    const offer = { "Live Stream": page.getByTestId("qm-stream-open"), "the close button": page.getByTestId("qm-stream-collapse") };
    await holds("idle", offer);

    // Folded away: one row, with what is left on it; the page remembers it, and the row opens the card again.
    await page.getByTestId("qm-stream-collapse").click();
    const row = page.getByTestId("qm-stream-expand");
    await expect(row, "the row takes the focus of the button that is gone").toBeFocused();
    await expect(row).toContainText(ui("quickMatch.stream.idle.title"));
    await expect(row).toContainText(uiCount("quickMatch.stream.left", QUICK_MATCH_STREAM_MAX));
    await holds("idle", { "the folded card": row });
    await expect(page.getByTestId("qm-stream-open"), "the rest of the card is folded away").toHaveCount(0);
    await page.reload();
    await expect(row, "still folded on the next visit").toBeVisible({ timeout: NAV_MS });
    await row.click();
    await expect(page.getByTestId("qm-stream-collapse")).toBeFocused();
    await holds("idle", offer);

    await askForCode(page);
    await expect(card, "who can watch is said before anything is filmed").toContainText(ui("quickMatch.stream.notice"));
    await holds("setup", { Cancel: page.getByTestId("qm-stream-cancel") });

    expect(boxes, "anti-vacuity: boxes measured").toBeGreaterThan(20);
    expect(controls, "anti-vacuity: controls measured").toBe(6);
  } finally {
    await ctx.close();
  }
});
