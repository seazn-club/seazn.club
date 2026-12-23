import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expectNoHorizontalScroll } from "./helpers";
// Prices from the seed, never a literal — see price-kit.ts's own header for
// why a VALUE import of src/lib/currency here would collect ZERO TESTS
// (Node's ESM loader refuses currency.ts's bare `stripe-plans.json` import).
import { PASS_RUNGS, passLabel } from "./price-kit";
// Pure — zero runtime imports of its own (both of its own imports are
// `import type`), so this is safe to pull into the Playwright runtime
// directly, unlike currency.ts/pricing-matrix.ts.
import { PRICING_RAIL_SPORTS } from "../src/lib/pricing-rail";

// R14 (entitlements v18 W3): the /pricing redesign — a sport rail, an Event
// Pass TICKET (a two-slot stub: the price card + the pass/Pro crossover,
// replacing the retired M/L ladder), and a 320 per-plan ACCORDION beside the
// unchanged ≥768 comparison table. This spec REPLACES the deleted
// e2e/pricing-pro-plus.spec.ts — it is owed by this wave.
//
// W3 fix round 2: the rail is NINE sports now (carrom folded into "Board
// games", 3x3 at every width below 1280); the stub's two slots stack as
// full-width row cards, never a 2-up phone comparison; and "Size M" /
// "Event Pass M" are gone — both surfaces read "Event Pass" plainly, since
// one sellable rung leaves no L to contrast against.
//
// Anonymous throughout: /pricing is a marketing page, and every assertion
// here is about what an anonymous visitor sees with no interaction.
test.use({ storageState: { cookies: [], origins: [] } });

// Derived from the same authority pricing-v3.spec.ts already restates here
// for the same ESM reason — never re-typed as an independent literal.
const PRICING_PLAN_KEYS = ["community", ...PASS_RUNGS, "pro"];

/**
 * Every failing NODE, not one per violation.
 *
 * axe groups all of a rule's failures into a SINGLE violation object — one
 * `color-contrast` entry with N nodes — so `v.nodes[0]` reports one of them and
 * hides the rest. On this page that turned a single fix-and-rerun into five:
 * the lime eyebrow, then a slate label, then a purple one, then the same purple
 * inside a shared component, then this. Each rebuild revealed the next, and
 * each looked like "one last thing".
 */
const blockingNodes = (results: { violations: Array<{ id: string; impact?: string | null; nodes: Array<{ html: string }> }> }) =>
  results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.id} — ${n.html}`));

test.describe("pricing v18 — the box office redesign (R14)", () => {
  test("a card per purchasable plan, with its price and a matching comparison column — no click needed", async ({
    page,
  }) => {
    await page.goto("/pricing");

    // The three offers, visible with no interaction: the ticket (Event Pass),
    // Community and Pro.
    await expect(page.locator("[data-pass-stub]")).toBeVisible();
    // Scoped to the PRICE element, not a bare text match. `passLabel` is
    // the formatted pass price, and that string legitimately appears three times on this page —
    // the stub's price, the crossover sentence and the card's summary — so an
    // unscoped `getByText` is a strict-mode violation rather than a check. It
    // had never run before this, so nothing had said so.
    await expect(page.locator("[data-pass-price]")).toContainText(passLabel("event_pass"));
    await expect(page.getByText("Community", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Pro", { exact: true }).first()).toBeVisible();

    // The comparison table, unchanged markup — `data-pricing-matrix`, and
    // `data-pricing-column` per PRICING_PLAN_KEYS.
    const matrix = page.locator("[data-pricing-matrix]");
    await expect(matrix).toBeVisible();
    const columns = await matrix
      .locator("thead th[data-pricing-column]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-pricing-column")!));
    expect(columns).toEqual(PRICING_PLAN_KEYS);
  });

  test("the sport rail renders exactly the nine-sport board, plus its foot line — no click needed", async ({
    page,
  }) => {
    await page.goto("/pricing");
    const rail = page.locator("[data-pricing-rail]");
    await expect(rail).toBeVisible();
    const sports = await rail
      .locator("[data-rail-sport]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-rail-sport")!));
    expect(sports).toEqual([...PRICING_RAIL_SPORTS]);
    expect(sports.length).toBe(9);
    // `generic` is the board's foot line, never an eleventh rail slot;
    // `carrom` no longer has its own slot at all (W3 fix round 2 — folded
    // into "Board games").
    expect(sports).not.toContain("generic");
    expect(sports).not.toContain("carrom");
    await expect(rail.locator("[data-rail-footer]")).toBeVisible();
  });

  // W3 fix round 2, item 5: below 1280 the rail is an EVEN 3x3 grid, not the
  // old ragged wrap — asserted on layout, which only a browser can see.
  test("the sport rail lays out as an even 3x3 grid below 1280, nine across from 1280", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto("/pricing");
    const rail = page.locator("[data-pricing-rail]");
    const columns375 = await rail.evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
    );
    expect(columns375).toBe(3);
    await expectNoHorizontalScroll(page);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    const columns1280 = await rail.evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
    );
    expect(columns1280).toBe(9);
  });

  test("no 'Pro Plus' and no 'Event Pass L' text anywhere on the route", async ({ page }) => {
    await page.goto("/pricing");
    const body = page.locator("body");
    // Positive pair first: the page really rendered, so the negative checks
    // below cannot be satisfied by a blank page.
    await expect(body).toContainText(passLabel("event_pass"));
    await expect(body).not.toContainText("Pro Plus");
    await expect(body).not.toContainText("Event Pass L");
    const matrixColumns = await page
      .locator("[data-pricing-matrix] thead th[data-pricing-column]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-pricing-column")!));
    expect(matrixColumns, "the matrix columns are the free plan, the rungs that are sold, then Pro").toEqual(["community", ...PASS_RUNGS, "pro"]);
  });

  test("/pricing reads the [lang] PATH, not the cookie — a non-en locale renders non-English copy", async ({
    page,
  }) => {
    await page.goto("/es/pricing");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    // The positive: real Spanish copy the English page never carries.
    await expect(page.getByText("Gratis", { exact: true }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Community plan is free forever");
    // The rail's own Spanish names — proves the NEW R14 copy is translated,
    // not just the pre-existing chrome around it.
    await expect(page.locator('[data-rail-sport="football"]')).toHaveText("Fútbol");
    await expect(page.locator('[data-rail-sport="tabletennis"]')).toHaveText("Tenis de mesa");
  });

  test("at 320 the comparison is a per-plan accordion, never a horizontally-scrolling desktop table", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("/pricing");

    // The accordion is really there, attached AND visible — this is the
    // regression: a class present is not a class in effect.
    const accordion = page.locator("[data-pricing-accordion]");
    await expect(accordion).toBeVisible();
    const plans = await accordion
      .locator("[data-pricing-accordion-plan]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-pricing-accordion-plan")!));
    expect(plans).toEqual(PRICING_PLAN_KEYS);

    // The desktop table is not merely scrolled off-screen — it is `display:
    // none` at this width (`hidden md:block`), so it can contribute no
    // horizontal overflow at all. Asserted on the COMPUTED style, never the
    // class name.
    const tableDisplay = await page
      .locator("[data-pricing-matrix]")
      .evaluate((el) => getComputedStyle(el.closest(".scroll-x")!).display);
    expect(tableDisplay).toBe("none");

    // …and the page itself never scrolls sideways — the property a hidden
    // table and a native <details> accordion should jointly guarantee.
    await expectNoHorizontalScroll(page);

    // Opening one plan's accordion reveals its own values — proving the
    // disclosure is functional, not just present.
    const first = accordion.locator("[data-pricing-accordion-plan]").first();
    await first.locator("summary").click();
    await expect(first.locator("[data-pricing-accordion-row]").first()).toBeVisible();
  });

  test("axe: no serious/critical violations at desktop or 320 (the new scroll region carries tabindex + role + name)", async ({
    page,
  }) => {
    await page.goto("/pricing");
    const desktop = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(blockingNodes(desktop)).toEqual([]);

    await page.setViewportSize({ width: 320, height: 900 });
    await page.reload();
    const mobile = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(blockingNodes(mobile)).toEqual([]);
  });

  // The stub's price card is a full-width row card at every width, measured in a browser at 320.
  test("at 320 the ticket's stub price card is a full-width row card", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("/pricing");
    const priceSlot = page.locator('[data-pass-stub-slot="m"]');
    await expect(priceSlot).toBeVisible();

    const priceBox = await priceSlot.boundingBox();
    expect(priceBox, "the price slot's box").not.toBeNull();

    // One slot since 2026-11-16 (the pass/Pro comparison sentence was removed): it fills its column.
    const columnWidth = await priceSlot.evaluate(
      (el) => (el.parentElement as HTMLElement).getBoundingClientRect().width,
    );
    expect(priceBox!.width).toBeCloseTo(columnWidth, 0);

    await expectNoHorizontalScroll(page);

    // The price and its "/ event" suffix hold on one line — no orphaned
    // suffix two lines below the number.
    const priceLine = page.locator("[data-pass-price]");
    const priceLineBox = await priceLine.boundingBox();
    expect(priceLineBox, "the price line's box").not.toBeNull();
    // A single text line at this font size is well under 40px tall; an
    // orphaned wrap would roughly double it.
    expect(priceLineBox!.height).toBeLessThan(45);
  });

  // W3 fix round 2, item 2: "Size M" and "Event Pass M" named a distinction
  // no customer can act on with one sellable rung. Both surfaces now read
  // "Event Pass" plainly.
  test("names the pass plainly — no 'Size M' or 'Event Pass M' anywhere on the page", async ({
    page,
  }) => {
    await page.goto("/pricing");
    const body = page.locator("body");
    // Positive pair: the page really rendered the ticket.
    await expect(body).toContainText(passLabel("event_pass"));
    await expect(body).not.toContainText("Size M");
    await expect(body).not.toContainText("Event Pass M");
    await expect(
      page.locator('[data-pass-stub-slot="m"]').getByText("Event Pass", { exact: true }),
    ).toBeVisible();
  });

  // W3 fix round 2, item 3: "Write API access" is the one row no purchasable plan grants — it says Contact us under every plan
  // (plan limits PR 5: our team switches it on for one organisation) instead of reading as a flat "no".
  test("the staff-granted 'Write API access' row says Contact us, at desktop and 320", async ({
    page,
  }) => {
    await page.goto("/pricing");
    const desktopRow = page
      .locator("[data-pricing-matrix] tbody tr")
      .filter({ hasText: "Write API access" });
    await expect(desktopRow).toContainText("Contact us");

    await page.setViewportSize({ width: 320, height: 900 });
    await page.reload();
    const accordionRow = page.locator(
      '[data-pricing-accordion-row="pricing.matrix.api.write"]',
    );
    const firstDetails = page.locator("[data-pricing-accordion-plan]").first();
    await firstDetails.locator("summary").click();
    await expect(accordionRow.first()).toContainText("Contact us");
  });

  // plan-limits C7 (point 3): the right-hand end of Pro's longest cell ("Format maximum") read pale. The table's wrapper carries
  // `scroll-x-fade`, a PERMANENT gradient over its last 24px; at 1280 nothing scrolls, and the gradient sat on the last column's text.
  // Measured in the page, not read from a class: the gap from the last column's text to the wrapper's right edge has to be at least the
  // fade's own computed width, on every row.
  test("the comparison table's last column keeps its text clear of the right-edge fade, at 1280", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const matrix = page.locator("[data-pricing-matrix]");
    await expect(matrix).toBeVisible();
    const m = await matrix.evaluate((table) => {
      const wrapper = table.parentElement!;
      const fadeWidth = parseFloat(getComputedStyle(wrapper, "::after").width);
      const wrapperRight = wrapper.getBoundingClientRect().right;
      const lastCells = [...table.querySelectorAll("tr")]
        .map((tr) => [...tr.children] as HTMLElement[])
        .filter((cells) => cells.length > 2)
        .map((cells) => cells[cells.length - 1]!);
      const gaps = lastCells.map((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return wrapperRight - range.getBoundingClientRect().right;
      });
      return { fadeWidth, rows: lastCells.length, minGap: Math.min(...gaps) };
    });
    // Anti-vacuity: the fade exists and a whole table of rows was measured.
    expect(m.fadeWidth).toBeGreaterThan(0);
    expect(m.rows).toBeGreaterThan(20);
    expect(m.minGap, "a last-column cell's text runs under the fade").toBeGreaterThanOrEqual(m.fadeWidth);
  });

  // plan-limits C7 (point 1): the slideshow and the court screens are on every plan; what a plan adds is how fast they update.
  test("the Screens rows: slideshow and court screens ticked on every plan, instant updates and live scores ticked only where realtime is", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    const row = (label: RegExp) => page.locator("[data-pricing-matrix] tbody tr").filter({ hasText: label });
    for (const label of [/^\s*Slideshow/, /^\s*Court screens/]) {
      const cells = await row(label).locator("td").allInnerTexts();
      // The label cell, then one cell per plan column: all ticked.
      expect(cells.slice(1).map((c) => c.trim()), String(label)).toEqual(PRICING_PLAN_KEYS.map(() => "✓"));
    }
    const instant = await row(/^\s*Screens update instantly/).locator("td").allInnerTexts();
    expect(instant.slice(1).map((c) => c.trim()), "Community has no realtime, the pass and Pro do").toEqual(
      PRICING_PLAN_KEYS.map((plan) => (plan === "community" ? "—" : "✓")),
    );
    // The row beside it reads the SAME realtime cell, for live scores on the public pages (owner, 2026-12-11).
    const scores = await row(/^\s*Live scores update instantly/).locator("td").allInnerTexts();
    expect(scores.slice(1).map((c) => c.trim()), "the live-scores row follows the same entitlement").toEqual(instant.slice(1).map((c) => c.trim()));
  });

  // W3 fix round 2, item 6: a dedicated Platform fee FAQ entry, naming live
  // rates and saying who pays Stripe's own processing fee: the club, on top of
  // our cut, after each payment (owner ruling 2026-12-22, registrations/card-fee.ts).
  test("the FAQ has a dedicated Platform fee entry naming the live rates", async ({ page }) => {
    await page.goto("/pricing");
    await page.getByRole("heading", { name: "Frequently asked questions" }).scrollIntoViewIfNeeded();
    const faq = page.locator("text=What's the platform fee");
    await expect(faq).toBeVisible();
    const answerCard = faq.locator("xpath=ancestor::div[contains(@class,'card')][1]");
    await expect(answerCard).toContainText("exactly as Stripe charges it");
  });

  // plan-limits D7 (owner, 2026-12-13): a row with a note is a dotted-underline label, and the note is a bubble that opens on hover and on
  // keyboard focus, closes on Escape, and stays on the screen. The note's text is in the markup the whole time (`sr-only`, named by the
  // button's `aria-describedby`): `data-open` says whether it is the bubble that is showing. A phone's TAP (no hover) is the unit's
  // `hint-state.test.ts` and the capture script's; here the pointer is a mouse, whose second press also closes the bubble.
  const COURTS_ROW = "Courts streaming at once";
  const bubbleOf = (page: Page, trigger: Locator) =>
    trigger.getAttribute("aria-describedby").then((id) => page.locator(`[id="${id}"]`));
  const expectOnScreen = async (page: Page, bubble: Locator) => {
    const box = await bubble.boundingBox();
    expect(box, "the open bubble is laid out").not.toBeNull();
    const vp = page.viewportSize()!;
    expect(box!.x, "left edge").toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, "right edge").toBeLessThanOrEqual(vp.width);
    expect(box!.y, "top edge").toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height, "bottom edge").toBeLessThanOrEqual(vp.height);
  };

  for (const width of [1280, 768]) {
    test(`a noted row's bubble opens on hover and closes on Escape, on screen, at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/pricing");
      const row = page.locator("[data-pricing-matrix] tbody tr").filter({ hasText: COURTS_ROW });
      const trigger = row.locator("[data-hint-trigger]");
      await expect(trigger, "a real button").toHaveJSProperty("tagName", "BUTTON");
      const bubble = await bubbleOf(page, trigger);
      await expect(bubble, "the note is in the page before anything opens").toContainText("A stream sent from OBS does not count.");
      await expect(bubble).toHaveAttribute("data-open", "false");

      await trigger.hover();
      await expect(bubble).toHaveAttribute("data-open", "true");
      await expect(bubble).toBeVisible();
      await expectOnScreen(page, bubble);
      // Hover is the owner's way in, and the pointer can go to the bubble itself without it going away (WCAG 1.4.13).
      await bubble.hover();
      await expect(bubble).toHaveAttribute("data-open", "true");

      await page.keyboard.press("Escape");
      await expect(bubble).toHaveAttribute("data-open", "false");
      // Moving the pointer away and back brings it again: Escape dismissed the one showing, not the label.
      await page.mouse.move(0, 0);
      await trigger.hover();
      await expect(bubble).toHaveAttribute("data-open", "true");
      await page.mouse.move(0, 0);
      await expect(bubble).toHaveAttribute("data-open", "false");
    });
  }

  test("the last row's bubble flips above the label instead of running off the bottom of the screen", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.goto("/pricing");
    const row = page.locator("[data-pricing-matrix] tbody tr").filter({ hasText: "Write API access" });
    const trigger = row.locator("[data-hint-trigger]");
    await trigger.scrollIntoViewIfNeeded();
    // Park the label near the bottom edge of the window, where a bubble below it could not fit.
    await trigger.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - (window.innerHeight - 24)));
    await trigger.hover();
    const bubble = await bubbleOf(page, trigger);
    await expect(bubble).toHaveAttribute("data-open", "true");
    await expect(bubble).toHaveAttribute("data-side", "above");
    await expectOnScreen(page, bubble);
  });

  test("every noted row is reachable by keyboard: Tab opens each bubble in turn, Escape closes it, Enter brings it back", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    // The count is the page's own, not a floor typed here (which would turn a legitimate removal of a note into a red): every noted row
    // carries one bubble holding its note, so the labels that must be reachable are exactly the bubbles in the table. Zero is a failure,
    // and a row D7 added is named, so the walk cannot be passing over a different table.
    const total = await page.locator("[data-pricing-matrix] [data-hint-trigger]").count();
    expect(total, "anti-vacuity: the table has noted rows").toBeGreaterThan(0);
    expect(await page.locator("[data-pricing-matrix] [data-hint-bubble]").count(), "one bubble per label").toBe(total);
    await expect(
      page.locator("[data-pricing-matrix] tbody tr").filter({ hasText: COURTS_ROW }).locator("[data-hint-trigger]"),
      "the courts row is one of them",
    ).toHaveCount(1);
    // The table's own scroll region is the stop just before the first label.
    await page.locator('[role="region"][tabindex="0"]').filter({ has: page.locator("[data-pricing-matrix]") }).focus();
    const focused = page.locator("[data-pricing-matrix] [data-hint-trigger]:focus");
    let walked = 0;
    for (let i = 0; i < total + 3; i++) {
      await page.keyboard.press("Tab");
      if ((await focused.count()) === 0) break;
      const bubble = await bubbleOf(page, focused);
      await expect(bubble, `label ${walked + 1}: opens on focus`).toHaveAttribute("data-open", "true");
      walked++;
    }
    console.log(`keyboard walk: ${walked} of ${total} labels`);
    expect(walked, "every label is in the tab order, and none is skipped").toBe(total);

    // The last label is still focused: Escape closes its bubble, Enter opens it again, Enter once more closes it.
    await page.keyboard.press("Shift+Tab");
    const bubble = await bubbleOf(page, focused);
    await expect(bubble).toHaveAttribute("data-open", "true");
    await page.keyboard.press("Escape");
    await expect(bubble).toHaveAttribute("data-open", "false");
    await page.keyboard.press("Enter");
    await expect(bubble).toHaveAttribute("data-open", "true");
    await page.keyboard.press("Enter");
    await expect(bubble).toHaveAttribute("data-open", "false");
  });

  test("at 320 a press opens the bubble inside the accordion, a second press closes it, and the page never scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/pricing");
    const plan = page.locator("[data-pricing-accordion-plan]").first();
    await plan.locator("summary").click();
    const trigger = plan.locator('[data-pricing-accordion-row="pricing.matrix.streaming.courts_at_once.max"] [data-hint-trigger]');
    await trigger.scrollIntoViewIfNeeded();
    // The pointer is still where the summary was pressed, and the scroll has put the label under it: a mouse over a label opens its bubble
    // (that is the hover path, proved at 1280 and 768 above), so the closed state is read with the pointer taken away. A phone has no
    // pointer there at all; a touch never counts as hover.
    await page.mouse.move(0, 0);
    const bubble = await bubbleOf(page, trigger);
    await expect(bubble, "closed with nothing over it").toHaveAttribute("data-open", "false");

    await trigger.click();
    await expect(bubble).toHaveAttribute("data-open", "true");
    await expect(bubble).toContainText("A stream sent from OBS does not count.");
    await expectOnScreen(page, bubble);
    await expectNoHorizontalScroll(page);

    await trigger.click();
    await expect(bubble, "the second press closes it").toHaveAttribute("data-open", "false");

    // Escape, and a press outside it, both close it as well.
    await trigger.click();
    await expect(bubble).toHaveAttribute("data-open", "true");
    await page.keyboard.press("Escape");
    await expect(bubble).toHaveAttribute("data-open", "false");
    await trigger.click();
    await expect(bubble).toHaveAttribute("data-open", "true");
    await page.locator("[data-pricing-every-plan]").click();
    await expect(bubble).toHaveAttribute("data-open", "false");
  });

  // The two streaming rows (owner, 2026-12-13; the first reworded 2026-12-14). The figures are V577's, pinned against the page's own markup by
  // the unit tests (`pricing-page.test.tsx`, `pricing-stream-rows.test.tsx`); here the SHAPE is held on a real database: one plan says
  // "Unlimited streams", the others say what a match costs, and the courts rise from Community to the pass.
  test("the streaming rows: the Event Pass is the one plan that streams to your own channel without limit, and 'Courts streaming at once' rises Community, Pro, pass", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pricing");
    // Columns are found by their key, never by their position in PRICING_PLAN_KEYS: the pass column leaves the table while the pass is off
    // sale (config/on-sale.json), and then a position would read another plan's cell.
    const columns = await page.locator("[data-pricing-matrix] thead th[data-pricing-column]").evaluateAll((ths) =>
      ths.map((th) => (th as HTMLElement).dataset.pricingColumn!),
    );
    expect(columns.length, "anti-vacuity: the table has plan columns").toBeGreaterThan(0);
    const cells = async (label: string) =>
      (await page.locator("[data-pricing-matrix] tbody tr").filter({ hasText: label }).locator("td").allInnerTexts()).slice(1).map((c) => c.trim());
    const passAt = columns.indexOf("event_pass");
    // The cost of a match is the engine's number (`streamCost`), not one this spec types: the cell says "<n> Seazn credit(s) per match".
    const PER_MATCH_CELL = /^\d+ Seazn credits? per match$/;

    const own = await cells("Streaming to your own channel");
    expect(own, "one cell per plan column").toHaveLength(columns.length);
    // The owner's sentence, read from the dictionary the page renders it from (never retyped: the platforms it names have changed once already).
    const UNLIMITED = (JSON.parse(readFileSync(fileURLToPath(new URL("../src/dictionaries/en/marketing.json", import.meta.url)), "utf8")) as Record<string, string>)[
      "pricing.matrix.streaming.own_channel_free.unlimited"
    ]!;
    expect(UNLIMITED, "premise: the dictionary has the sentence").toContain("Unlimited");
    const unlimited = own.filter((c) => c.startsWith(UNLIMITED));
    if (passAt === -1) {
      // Off sale: the column is gone, and so is the promise; what is left is the cost of a match on Community and Pro.
      expect(unlimited, "the pass is off sale: nobody says 'Unlimited'").toEqual([]);
      for (const c of own) expect(c).toMatch(PER_MATCH_CELL);
    } else {
      expect(unlimited, "one column says it").toHaveLength(1);
      expect(own[passAt], "the pass is that column").toContain(UNLIMITED);
      expect(own[passAt], "with its courts under it").toMatch(/up to \d+ courts at once/);
      for (const [i, c] of own.entries()) if (i !== passAt) expect(c, `${columns[i]}: a match costs a credit`).toMatch(PER_MATCH_CELL);
    }

    const courts = (await cells(COURTS_ROW)).map(Number);
    expect(courts, "one figure per plan column").toHaveLength(columns.length);
    expect(courts.every(Number.isInteger), "numbers, not dashes").toBe(true);
    const at = (plan: string) => courts[columns.indexOf(plan)]!;
    expect(at("community")).toBeLessThan(at("pro"));
    if (passAt !== -1) expect(at("pro")).toBeLessThan(at("event_pass"));
  });
});
