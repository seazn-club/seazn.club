// The quick match page's camera card at every width: the offer, and the set-up with its code (design
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md; what the card does is walkthrough/quick-match-stream.spec.ts).
//
// WHERE IT RUNS. The card exists only where streaming is on. The e2e-mobile job's server has it off, so there this SKIPS by name; e2e.yml's
// e2e-seazn job, the one with SEAZN_HOSTED_LIVE=true, runs it at all seven widths, and its must-have-RUN step reds when a width is skipped or
// missing. Where streaming is on, a page without the card fails here: nothing in this file looks at whether it is there first.
//
// A file of its own, not a case in quick-match.spec.ts, because that job picks its specs by file, never by title.
import { test, expect, type Locator } from "@playwright/test";
import { expectNoHorizontalScroll } from "../helpers";
import { anonymousBrowser, askForCode, makeQuickMatch, streamCard, ui } from "../helpers/quick-match-guest";
import { CARD_CASE_MS } from "../helpers/quick-match-stream-clock";
import { NAV_MS } from "../helpers/seazn-hosted-clock";
import { hitFloor, paintedInsideViewport, projectTag, projectViewport } from "./_shared";

test.skip(process.env.SEAZN_HOSTED_LIVE !== "true", "streaming is off here, so the page has no camera card (e2e.yml's e2e-seazn job runs this)");

/** A long name: the card carries both on its picture. */
const SIDES = ["Priya Raghunathan & Tomasz Wisniewski", "The Extraordinarily Long-Named Doubles Pair"];
/** The house floor for a tap. */
const FINGER = 44;

test("the camera card: the offer and the set-up hold at this width, every control 44px, nothing past the edge", async ({ browser }) => {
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

    await holds("idle", { "Live Stream": page.getByTestId("qm-stream-open") });
    await askForCode(page);
    await expect(card, "who can watch is said before anything is filmed").toContainText(ui("quickMatch.stream.notice"));
    await holds("setup", { Cancel: page.getByTestId("qm-stream-cancel") });

    expect(boxes, "anti-vacuity: boxes measured").toBeGreaterThan(20);
    expect(controls, "anti-vacuity: controls measured").toBe(2);
  } finally {
    await ctx.close();
  }
});
