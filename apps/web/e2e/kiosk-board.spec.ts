import {
  test,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from "@playwright/test";
import { TAG, apiJson, addEntrantsViaApi, createStageAndGenerate, expectNoHorizontalScroll } from "./helpers";
import { TV_VIEWPORT } from "./support/channel-kit";

// The public Present board, in a real browser (hall TV slideshow). The board is the CHANNEL (`components/tv/channel`), a TV screen, and
// every address draws the same screen on a desktop, a laptop and a TV; a phone is shown a short note instead (owner, 2026-12-13).
// The board's checks run at a hall TV's size (1920x1080) and nowhere else (owner, 2026-12-12: no phone width and no 720p for a TV
// screen); the one phone check is the note's.
// The channel's own clock (`tvc-clock`), competition name (`.tvc-competition`) and way back (`tvc-back`) are what this file reads.
//
// The unit suites (channel-screen.test.tsx, present-pages.test.tsx) pin what each page hands the screen. What only a browser can show:
//   - K-1: the board spanning a TV-size viewport, now that /present lives in the `(kiosk)` route group, outside the org chrome layout;
//   - the full screen button's place in the viewport's corner, and a press filling the screen;
//   - no consent banner over the board, with the hub beside it still carrying one;
//   - K-1: a bad /present link still reaching the branded /live 404, which inside `(kiosk)` only `(kiosk)/[orgSlug]/not-found.tsx`
//     provides;
//   - a renamed org or competition: the old printed URL still lands on a working board.
//
// Copy is never matched by text: the seeded org's locale is whatever the e2e session's org carries. Controls are found by test id.

/** One API round trip against a local production build, with headroom. */
const API_CALL_MS = 1_500;
const FLOOR_MS = 60_000;
/** Active org slug; competition create; then division create + read, entrants, stage create + generate. */
const SEED_CALLS = 1 + 1 + (2 + 1 + 2 + 1);
const SEED_BUDGET_MS = FLOOR_MS + SEED_CALLS * API_CALL_MS;

/** A hall TV: where the board is drawn and checked (the old 1280x800 laptop is not a TV size). */
const TV = TV_VIEWPORT;

async function activeOrgSlug(request: APIRequestContext) {
  const orgs = await apiJson<{ id: string; slug: string }[]>(request, "/api/orgs");
  const active = (await request.storageState()).cookies.find((c) => c.name === "seazn_org")?.value;
  const org = orgs.data?.find((o) => o.id === active) ?? orgs.data?.[0];
  if (!org) throw new Error("no org for the e2e session");
  return org.slug;
}

/** A league division with four entrants and its generated fixtures. */
async function seedLeagueDivision(request: APIRequestContext, competitionId: string, name: string) {
  const created = await apiJson<{ id: string }>(request, `/api/v1/competitions/${competitionId}/divisions`, "POST", {
    name,
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  expect(created.status, JSON.stringify(created.error)).toBe(201);
  const division = await apiJson<{ id: string; slug: string }>(request, `/api/v1/divisions/${created.data!.id}`);
  expect(division.status).toBe(200);

  const entrants = await addEntrantsViaApi(request, division.data!.id, ["North", "South", "East", "West"]);
  expect(entrants.ids).toHaveLength(4);
  const league = await createStageAndGenerate(request, division.data!.id);
  expect(league.fixtureIds.length).toBeGreaterThan(0);
  // Started: a division still in setup is on no channel address (it would show a table of zeros), so an unstarted one would hold on
  // the holding scene and the board's table, rail and way back would not be there to be measured.
  const started = await apiJson(request, `/api/v1/divisions/${division.data!.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  return { id: division.data!.id, slug: division.data!.slug, fixtureIds: league.fixtureIds };
}

async function seedKiosk(request: APIRequestContext) {
  const orgSlug = await activeOrgSlug(request);
  const comp = await apiJson<{ id: string; slug: string; visibility: string }>(
    request,
    "/api/v1/competitions",
    "POST",
    { ends_on: "2030-12-31", name: `Kiosk board ${TAG}-${Math.random().toString(36).slice(2, 6)}`, visibility: "public" },
  );
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  // A create over the public-dashboard cap degrades to private with a 201,
  // and a private competition 404s off /live/*.
  expect(comp.data!.visibility).toBe("public");

  const open = await seedLeagueDivision(request, comp.data!.id, "Open");
  return { orgSlug, compSlug: comp.data!.slug, divisionSlug: open.slug };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The channel's wall clock: set by an effect, rendered in both states. */
const clock = (page: Page) => page.getByTestId("tvc-clock");

/** Open a board and wait until the client has MOUNTED. The clock is set by an effect, so its presence means effects have run. */
async function openMounted(page: Page, path: string) {
  await page.goto(path);
  await expect(clock(page)).toBeAttached();
}

/** The board is DRAWN: its screen, its frame and its clock have painted boxes. The screen is `position: fixed` (`.tv-screen`, inset 0),
 *  so what is asked is the screen and what is in it, never a wrapper around it (a wrapper of a fixed child has no height, and
 *  Playwright reads an empty box as hidden: CI run 49120856218). A redirect that landed on a not-found or the unavailable view draws
 *  none of the three. */
async function expectBoardDrawn(page: Page) {
  await expect(page.getByTestId("tvc-screen"), "the channel's screen is painted").toBeVisible();
  await expect(page.getByTestId("tvc-frame"), "and its frame").toBeVisible();
  await expect(clock(page), "and its clock").toBeVisible();
}

test.describe("the Present board at a hall TV", () => {
  let seeded: Awaited<ReturnType<typeof seedKiosk>>;
  const divisionKiosk = () => `/live/${seeded.orgSlug}/${seeded.compSlug}/${seeded.divisionSlug}/present`;
  const competitionKiosk = () => `/live/${seeded.orgSlug}/${seeded.compSlug}/present`;
  const competitionHub = () => `/live/${seeded.orgSlug}/${seeded.compSlug}`;

  test.beforeAll(async ({ playwright }, testInfo) => {
    // A hook has its own clock; the test's `setTimeout` does not reach it.
    testInfo.setTimeout(SEED_BUDGET_MS);
    const request = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL,
      storageState: testInfo.project.use.storageState,
    });
    try {
      seeded = await seedKiosk(request);
    } finally {
      await request.dispose();
    }
  });

  test("1920: the board spans the viewport (K-1: no org chrome around /present)", async ({ page }) => {
    await page.setViewportSize(TV);
    await openMounted(page, divisionKiosk());

    await expectBoardDrawn(page);
    const box = await page.getByTestId("tvc-screen").boundingBox();
    expect(box, "the board root has a box").not.toBeNull();
    expect(box!.x, "board left edge").toBeLessThanOrEqual(1);
    expect(box!.width, "board width").toBeGreaterThanOrEqual(TV.width - 1);
    await expectNoHorizontalScroll(page);
  });

  // Owner 2026-12-06: the noticeboard has the hall TV's full screen button. The old board gave it a place in its header row; the channel
  // (hall TV slideshow, Task 8) has no header row for it, so the chrome sits where the court screens' does, in the viewport's own bottom
  // corner (components/kiosk/kiosk-controls.css), over the frame's foot. What only a browser can say is that it is there, that it covers
  // neither the competition's name, the clock nor the way back (the three things a hall reads from the top of the frame), and that its
  // two words stay on one line.
  test("1920: the full screen button sits in the viewport's bottom corner, clear of the name, the clock and the way back; a press fills the screen and lets go of focus", async ({ page }) => {
    await page.setViewportSize(TV);
    await openMounted(page, divisionKiosk());
    const button = page.getByTestId("tv-fullscreen");
    await expect(button).toBeAttached();
    await page.mouse.move(300, 300);
    await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "true");
    // No placement: the chrome is the viewport's own bottom row (the "inline" and "top" placements are the old header's and the court wall's).
    await expect(page.getByTestId("tv-kiosk")).not.toHaveAttribute("data-place", /.+/);
    await expect(button).toHaveAttribute("aria-pressed", "false");

    // The button, and the wake note left of it where this browser cannot hold the screen (headless Chromium cannot): the frame's, not the chrome's.
    const items = [button, ...((await page.getByTestId("tv-wake-note").count()) > 0 ? [page.getByTestId("tv-wake-note")] : [])];
    const boxOf = async (loc: Locator, what: string) => {
      const box = await loc.boundingBox();
      expect(box, `${what} has a box`).not.toBeNull();
      return box!;
    };
    const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    const top = [
      ["the competition's name", await boxOf(page.locator(".tvc-competition"), "the competition's name")],
      ["the clock", await boxOf(clock(page), "the clock")],
      ["the way back", await boxOf(page.getByTestId("tvc-back"), "the way back")],
    ] as const;
    expect(top.length, "anti-vacuity: three boxes the chrome must not cover").toBe(3);
    for (const item of items) {
      const box = await boxOf(item, "the chrome item");
      expect([box.x >= 0, box.x + box.width <= TV.width, box.y >= 0, box.y + box.height <= TV.height], "inside the viewport").toEqual([true, true, true, true]);
      expect(box.y + box.height / 2, "in the foot of the screen").toBeGreaterThan(TV.height * 0.8);
      for (const [what, other] of top) expect(apart(box, other), `clear of ${what}`).toBe(true);
    }
    // The button takes the corner: right of the middle, where the court screens' own button is.
    const corner = await boxOf(button, "the button");
    expect(corner.x + corner.width / 2, "the button is in the right half").toBeGreaterThan(TV.width / 2);
    // Beside the long note the button was squeezed and its two words stacked.
    const lines = await button.locator("span").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines, "the button's words are on one line").toBe(1);
    await expectNoHorizontalScroll(page);

    await button.click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    await expect(button).toHaveAttribute("aria-pressed", "true");
    expect(await button.evaluate((el) => document.activeElement === el), "a pressed button must not pin the chrome on the board").toBe(false);
  });

  // Capture review, 2026-12-13: the way back, up for about six seconds after any input, lay over the crest and the competition's name.
  // It is now an item of the frame's header between the names and the rail. What only a browser can say: that no box of the frame
  // under it overlaps its own, at a hall TV's size, with the chrome up.
  test("1920: the way back, up after any input, overlaps nothing: not the crest, the name, the rail, the clock, the sponsors, the full screen button or its note", async ({ page }) => {
    await page.setViewportSize(TV);
    await openMounted(page, divisionKiosk());
    await page.mouse.move(300, 300);
    await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "true");
    await expect(page.getByTestId("tvc-back")).toBeVisible();

    type Box = { x: number; y: number; width: number; height: number };
    const boxOf = async (loc: Locator, what: string): Promise<Box> => {
      const box = await loc.boundingBox();
      expect(box, `${what} has a box`).not.toBeNull();
      return box!;
    };
    const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

    const back = await boxOf(page.getByTestId("tvc-back"), "the way back");
    const header = await boxOf(page.locator(".tvc-bar"), "the header");
    const bug = await boxOf(page.locator(".tvc-bug"), "the names' box");
    const railItems = page.getByTestId("tvc-rail-item");
    const rail = await boxOf(page.locator(".tvc-rail"), "the rail");
    // Its place in the frame's own grid: inside the header band, right of the names' box, left of the rail's.
    expect([back.y >= header.y, back.y + back.height <= header.y + header.height], "inside the header's height").toEqual([true, true]);
    expect(back.x, "right of the names' box").toBeGreaterThanOrEqual(bug.x + bug.width - 1);
    expect(back.x + back.width, "left of the rail's box").toBeLessThanOrEqual(rail.x + 1);

    const others: [string, Box][] = [
      ["the crest", await boxOf(page.locator(".tvc-crest"), "the crest")],
      ["the competition's name", await boxOf(page.locator(".tvc-competition"), "the competition's name")],
      ["the clock", await boxOf(clock(page), "the clock")],
      ["the full screen button", await boxOf(page.getByTestId("tv-fullscreen"), "the full screen button")],
    ];
    if ((await page.getByTestId("tv-wake-note").count()) > 0) others.push(["the wake note", await boxOf(page.getByTestId("tv-wake-note"), "the wake note")]);
    // The division's own name under the competition's, when the frame draws one.
    if ((await page.getByTestId("tvc-division").count()) > 0) others.push(["the division's name", await boxOf(page.getByTestId("tvc-division"), "the division's name")]);
    const items = await railItems.count();
    expect(items, "anti-vacuity: the started division's scenes are on the rail").toBeGreaterThan(0);
    for (let i = 0; i < items; i++) others.push([`rail item ${i}`, await boxOf(railItems.nth(i), `rail item ${i}`)]);
    // The sponsors' strip: the public Present draws none, and a screen that does is measured too.
    if ((await page.getByTestId("tvc-strip").count()) > 0) others.push(["the sponsors' strip", await boxOf(page.getByTestId("tvc-strip"), "the sponsors' strip")]);
    expect(others.length, "anti-vacuity: the boxes the way back must not cover").toBeGreaterThanOrEqual(4 + items);
    for (const [what, box] of others) expect(apart(back, box), `the way back is clear of ${what}`).toBe(true);
    await expectNoHorizontalScroll(page);
  });

  // Capture review, 2026-12-13: the keep-awake note (a browser with no wake lock) lay over the sponsors' strip. It is now the frame's: one
  // line laid on its bottom edge, above the strip where the screen has one. Headless Chromium may or may not hold a lock, so the answer
  // is fixed here (none), and the note is certainly drawn. The public Present draws no strip, so the strip is measured only where there
  // is one; its offset is tied to the strip's own height token in the unit suite (channel-screen.test.tsx). What only a browser can say:
  // the note is inside the frame, on one line, and none of the screen's own boxes lies under it.
  test("1920: the keep-awake note, up after any input, is one line inside the frame and overlaps nothing: not the crest, the names, the rail, the clock, the way back, the full screen button or the sponsors' strip", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "wakeLock", { configurable: true, get: () => undefined });
    });
    await page.setViewportSize(TV);
    await openMounted(page, divisionKiosk());
    await page.mouse.move(300, 300);
    await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "true");
    await expect(page.getByTestId("tv-wake-note"), "no wake lock: the screen draws the note").toHaveCount(1);
    await expect(page.getByTestId("tv-kiosk").getByTestId("tv-wake-note"), "and the chrome draws none of its own").toHaveCount(0);

    type Box = { x: number; y: number; width: number; height: number };
    const boxOf = async (loc: Locator, what: string): Promise<Box> => {
      const box = await loc.boundingBox();
      expect(box, `${what} has a box`).not.toBeNull();
      return box!;
    };
    const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    const note = await boxOf(page.getByTestId("tv-wake-note"), "the note");
    const frame = await boxOf(page.getByTestId("tvc-frame"), "the frame");
    expect([note.x >= frame.x, note.x + note.width <= frame.x + frame.width, note.y >= frame.y, note.y + note.height <= frame.y + frame.height], "inside the frame").toEqual([true, true, true, true]);
    const lines = await page.getByTestId("tv-wake-note").evaluate((el) => {
      const style = getComputedStyle(el);
      return Math.round((el.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight));
    });
    expect(lines, "one line").toBe(1);
    expect(note.y + note.height / 2, "on the frame's foot").toBeGreaterThan(frame.y + frame.height * 0.8);

    const others: [string, Box][] = [
      ["the crest", await boxOf(page.locator(".tvc-crest"), "the crest")],
      ["the competition's name", await boxOf(page.locator(".tvc-competition"), "the competition's name")],
      ["the way back", await boxOf(page.getByTestId("tvc-back"), "the way back")],
      ["the clock", await boxOf(clock(page), "the clock")],
      ["the full screen button", await boxOf(page.getByTestId("tv-fullscreen"), "the full screen button")],
    ];
    if ((await page.getByTestId("tvc-division").count()) > 0) others.push(["the division's name", await boxOf(page.getByTestId("tvc-division"), "the division's name")]);
    const railItems = page.getByTestId("tvc-rail-item");
    const items = await railItems.count();
    expect(items, "anti-vacuity: the started division's scenes are on the rail").toBeGreaterThan(0);
    for (let i = 0; i < items; i++) others.push([`rail item ${i}`, await boxOf(railItems.nth(i), `rail item ${i}`)]);
    if ((await page.getByTestId("tvc-strip").count()) > 0) {
      const strip = await boxOf(page.getByTestId("tvc-strip"), "the sponsors' strip");
      others.push(["the sponsors' strip", strip]);
      expect(note.y + note.height, "above the strip").toBeLessThanOrEqual(strip.y);
    }
    expect(others.length, "anti-vacuity: the boxes the note must not cover").toBeGreaterThanOrEqual(5 + items);
    for (const [what, box] of others) expect(apart(note, box), `the note is clear of ${what}`).toBe(true);
    await expectNoHorizontalScroll(page);
  });

  // Owner 2026-12-13: a phone does not load the board at all. It is shown a short note that the screen is made for a TV, with this
  // page's own address to open on one. This is the one phone check in this file: a deliberate exception to the 1080p-only rule for TV
  // screens, because the note is not the board; no other phone width is checked. A touch context is what a phone is here: a narrow
  // viewport with a coarse pointer (components/tv/channel/phone-note.tsx).
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("a phone is shown the note and this page's address, never the board; the query is not carried", async ({ page }) => {
      const path = divisionKiosk();
      await page.goto(`${path}?lang=es&token=secret-abc`);
      await expect(page.getByTestId("tvc-phone-note")).toBeVisible();
      expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches), "the context is a touch one, or this proves nothing").toBe(true);

      const here = new URL(page.url());
      await expect(page.getByTestId("tvc-phone-note-address")).toHaveText(`${here.origin}${path}`);
      await expect(page.getByTestId("tvc-phone-note-address")).not.toContainText("secret-abc");
      await expect(page.getByTestId("tvc-phone-note-title")).not.toBeEmpty();
      await expect(page.getByTestId("tvc-phone-note-body")).not.toBeEmpty();

      // None of the board is on the page: no screen, no frame, no clock, and no way on to the live page.
      for (const id of ["tvc-screen", "tvc-frame", "tvc-clock", "tvc-back"]) {
        await expect(page.getByTestId(id), `${id} is not drawn`).toHaveCount(0);
      }
      await expectNoHorizontalScroll(page);
    });

    test("Copy address puts the page's address on the clipboard and says so", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto(divisionKiosk());
      const button = page.getByTestId("tvc-phone-note-copy");
      await expect(button).toBeVisible();
      await expect(button).toHaveAttribute("data-copied", "false");
      await button.click();
      await expect(button).toHaveAttribute("data-copied", "true");
      const address = await page.getByTestId("tvc-phone-note-address").innerText();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
    });
  });

  test("no cookie banner on a board link, and the hub it links to still has one", async ({ page }) => {
    // OWNER RULING (2026-09-16). The banner is mounted in the ROOT layout, so
    // only a real page can prove it is gone. Consent is cleared first: the
    // signed-in storage state may carry an earlier Accept, and then the hub
    // would show no banner either and the positive pair would prove nothing.
    await page.addInitScript(() => {
      try {
        localStorage.removeItem("seazn_cookie_consent");
        localStorage.removeItem("seazn_cookie_consent_version");
      } catch {
        // A blocked store means the banner shows anyway, which is the state this wants.
      }
    });
    const banner = page.getByTestId("cookie-consent");

    await page.setViewportSize(TV);
    await openMounted(page, competitionKiosk());
    await expect(banner, "the board at 1920").toHaveCount(0);

    await page.goto(competitionHub());
    await expect(banner, "the hub beside it").toBeVisible();
  });

  test("K-1: a /present link to a competition that does not exist gets the branded /live 404, not Next's bare page", async ({ page }) => {
    // The page's own notFound() is caught by the nearest not-found.tsx above
    // it. In the `(kiosk)` group that is `(kiosk)/[orgSlug]/not-found.tsx`;
    // without it the miss falls through to Next's built-in page. Since the org
    // door split (K fix round, F2) an ORG-level miss on /present is thrown by
    // the page too, so it reaches the same branded page — the test below.
    await page.setViewportSize(TV);
    const response = await page.goto(`/live/${seeded.orgSlug}/no-such-competition-${TAG.toLowerCase()}/present`);
    expect(response?.status(), "a 404 status").toBe(404);
    await expect(page.getByTestId("shared-not-found")).toBeVisible();
    await expect(page.getByTestId("tvc-screen"), "no board is drawn behind it").toHaveCount(0);
  });

  test("F2: a /present link whose ORG no longer exists reaches the same branded 404, which it did not before the door split", async ({ page }) => {
    // The new state the door split created. The kiosk layout used to 404 a
    // missing org itself, and a notFound() thrown in a LAYOUT skips its own
    // segment's boundary — measured on this tree 2026-09-16: the chrome hub's
    // missing-org 404 still comes back as Next's bare page for exactly that
    // reason. Now `publicOrgOrNull` defers and the PAGE throws, one segment
    // lower, where `(kiosk)/[orgSlug]/not-found.tsx` catches it.
    //
    // The competition slug is a real, live one, so the ORG is the only missing
    // half — otherwise this passes on the test above's case.
    await page.setViewportSize(TV);
    const response = await page.goto(`/live/no-such-org-${TAG.toLowerCase()}/${seeded.compSlug}/present`);
    expect(response?.status(), "a 404 status").toBe(404);
    await expect(page.getByTestId("shared-not-found")).toBeVisible();
    await expect(page.getByTestId("tvc-screen"), "no board is drawn behind it").toHaveCount(0);
  });
});

// A PRINTED or QR'd kiosk URL has to survive a rename (K fix round, F2 + F3).
// The unit suite (`(kiosk)/[orgSlug]/__tests__/present-rename.test.tsx`) pins
// the arguments the boards call `sharedRenameTarget` with and what they do with
// its answer — against a MOCK of it, and a mocked `next/navigation`. Nothing
// there drives a real rename through a real server, and both defects were found
// by driving the product rather than by reading it.
//
// Each case seeds its own state. The org case creates its OWN org: renaming the
// shared e2e org would move the ground under every spec running beside this one
// (playwright.config.ts's `serial` project exists for that class of state).
// Neither case touches its old URL BEFORE the rename — `revalidate = 30` would
// otherwise serve the pre-rename page back out of the ISR cache.
test.describe("a renamed slug still reaches the board (K fix round, F2 + F3)", () => {
  /** org create, competition create, division create + read, entrants, stage
   *  create + generate, the rename, plus headroom. */
  const RENAME_BUDGET_MS = FLOOR_MS + 14 * API_CALL_MS;
  const rand = () => Math.random().toString(36).slice(2, 6);
  /** The redirect target's PATH. Two shapes have to be absorbed, both measured
   *  here: Next sends `location` absolute, and the chrome hub's 308 sends the
   *  header TWICE — `headers()` joins those with ", ", which reads as a
   *  mismatch against either value. Read the raw list instead and require the
   *  values to agree, so a genuinely contradictory pair cannot pass. */
  const locationPath = (res: APIResponse) => {
    const values = res
      .headersArray()
      .filter((h) => h.name.toLowerCase() === "location")
      .map((h) => h.value.replace(/^https?:\/\/[^/]+/, ""));
    expect(new Set(values).size, `exactly one distinct location: ${values.join(" | ")}`).toBe(1);
    return values[0] ?? "";
  };

  /** A public competition with one league division, in whatever org the given
   *  context is active on. */
  async function seedBoard(request: APIRequestContext, label: string) {
    const comp = await apiJson<{ id: string; slug: string; visibility: string }>(
      request,
      "/api/v1/competitions",
      "POST",
      { ends_on: "2030-12-31", name: `${label} ${TAG}-${rand()}`, visibility: "public" },
    );
    expect(comp.status, JSON.stringify(comp.error)).toBe(201);
    // Over the public-dashboard cap a create degrades to private with a 201,
    // and a private competition 404s off /live/* — every redirect below would
    // then be asserted against a board that was never served.
    expect(comp.data!.visibility).toBe("public");
    const division = await seedLeagueDivision(request, comp.data!.id, "Open");
    return { id: comp.data!.id, slug: comp.data!.slug, divisionSlug: division.slug };
  }

  test("a renamed COMPETITION: /present 308s at its own depth, and the division board keeps /{div}", async ({ page }) => {
    test.setTimeout(RENAME_BUDGET_MS);
    const orgSlug = await activeOrgSlug(page.request);
    const board = await seedBoard(page.request, "Kiosk rename comp");

    const renamed = await apiJson<{ slug: string }>(
      page.request,
      `/api/v1/competitions/${board.id}`,
      "PATCH",
      { name: `Kiosk renamed comp ${TAG}-${rand()}` },
    );
    expect(renamed.status, JSON.stringify(renamed.error)).toBe(200);
    expect(renamed.data!.slug, "the rename regenerated the slug").not.toBe(board.slug);

    // The hop itself, unfollowed. F3 was a 404 here, and a followed navigation
    // cannot tell a redirect from a page that simply rendered.
    const oldBoard = `/live/${orgSlug}/${board.slug}/present`;
    const newBoard = `/live/${orgSlug}/${renamed.data!.slug}/present`;
    const hop = await page.request.get(oldBoard, { maxRedirects: 0 });
    expect(hop.status(), "the competition board redirects rather than 404ing").toBe(308);
    expect(locationPath(hop)).toBe(newBoard);

    // One level deeper — the other board file — where the /{div} tail is what
    // a tail-less redirect would lose.
    const oldDiv = `/live/${orgSlug}/${board.slug}/${board.divisionSlug}/present`;
    const newDiv = `/live/${orgSlug}/${renamed.data!.slug}/${board.divisionSlug}/present`;
    const divHop = await page.request.get(oldDiv, { maxRedirects: 0 });
    expect(divHop.status(), "the division board redirects too").toBe(308);
    expect(locationPath(divHop), "the /{div} tail survives").toBe(newDiv);

    // A poster QR is FOLLOWED, not inspected: the old URL has to land on a
    // working board, not merely carry a Location header.
    await page.setViewportSize(TV);
    await openMounted(page, oldDiv);
    await expect(page).toHaveURL(new RegExp(`${escapeRegExp(newDiv)}$`));
    await expectBoardDrawn(page);
    await expect(page.getByTestId("shared-not-found")).toHaveCount(0);
  });

  test("a renamed ORG: /present keeps /{comp}, while the chrome hub beside it still lands on the org hub", async ({ page }) => {
    test.setTimeout(RENAME_BUDGET_MS);
    const created = await apiJson<{ id: string; slug: string }>(page.request, "/api/orgs", "POST", {
      name: `Kiosk rename org ${TAG}-${rand()}`,
    });
    expect(created.data?.id, JSON.stringify(created.error)).toBeTruthy();
    const oldOrgSlug = created.data!.slug;
    // Creating an org makes it this context's ACTIVE org, which is where the
    // competition lands — `POST /api/v1/competitions` carries no org id.
    const board = await seedBoard(page.request, "Kiosk rename org board");

    const renamed = await apiJson<{ slug: string }>(
      page.request,
      `/api/orgs/${created.data!.id}`,
      "PATCH",
      { name: `Kiosk renamed org ${TAG}-${rand()}` },
    );
    expect(renamed.status, JSON.stringify(renamed.error)).toBe(200);
    expect(renamed.data!.slug, "the rename regenerated the slug").not.toBe(oldOrgSlug);
    const newOrgSlug = renamed.data!.slug;

    // F2: this landed on /live/<new> — the org hub, not the board — because
    // the kiosk LAYOUT answered with the only param a layout has.
    const oldBoard = `/live/${oldOrgSlug}/${board.slug}/present`;
    const newBoard = `/live/${newOrgSlug}/${board.slug}/present`;
    const hop = await page.request.get(oldBoard, { maxRedirects: 0 });
    expect(hop.status(), "the board redirects").toBe(308);
    expect(locationPath(hop), "the /{comp} tail survives an ORG rename").toBe(newBoard);

    const oldDiv = `/live/${oldOrgSlug}/${board.slug}/${board.divisionSlug}/present`;
    const divHop = await page.request.get(oldDiv, { maxRedirects: 0 });
    expect(divHop.status(), "the division board redirects").toBe(308);
    expect(locationPath(divHop), "…and so does /{comp}/{div}").toBe(
      `/live/${newOrgSlug}/${board.slug}/${board.divisionSlug}/present`,
    );

    await page.setViewportSize(TV);
    await openMounted(page, oldBoard);
    await expect(page).toHaveURL(new RegExp(`${escapeRegExp(newBoard)}$`));
    await expectBoardDrawn(page);

    // TODAY'S behaviour, not the desired one — and the evidence behind the
    // comment in `(public)/live/[orgSlug]/[competitionSlug]/page.tsx`: the
    // chrome tree still drops the tail, because its layout redirects before the
    // page-level lookup can run. When that is fixed this expectation becomes
    // `/live/<new>/<comp>`; it is asserted so the fix cannot be silent.
    const chromeHop = await page.request.get(`/live/${oldOrgSlug}/${board.slug}`, {
      maxRedirects: 0,
    });
    expect(chromeHop.status(), "the chrome hub redirects").toBe(308);
    expect(locationPath(chromeHop), "chrome hub drops the tail (unfixed)").toBe(
      `/live/${newOrgSlug}`,
    );
  });
});
