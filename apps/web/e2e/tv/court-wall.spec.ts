import { randomInt } from "node:crypto";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import {
  TAG,
  activeOrgIdFromRequest,
  addEntrantsViaApi,
  apiJson,
  createStageAndGenerate,
  expectNoHorizontalScroll,
  seedVenueWithCourts,
  withDb,
} from "../helpers";

/**
 * Hall TV Task 8 (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md): `/tv/{code}` for a competition's WALL in a real
 * browser, with no login, at the size of a hall TV. What the node-environment suites cannot see: the grid's real tracks and the size of the
 * cells they give (a cell is a container sized by the track it sits in), a last page that is not full keeping its cell size, the page turning
 * on a real 15 s clock while the screen's own poll goes on underneath, the dashed idle cell and the strip as painted, no scroll on either
 * axis, and the page carrying no QR and no code.
 *
 * The link is seeded straight into `tv_links` (the table the organiser's screens write), as the court spec does. The courts are real
 * (venue and court rows through the API); the fixtures are real league fixtures of a badminton division, placed on the courts by seed
 * (placing is not the behaviour under test). A few are STARTED through the real engine (`core.start` and `badminton.rally`), so the cells
 * draw the ledger's own figures; the rest are scheduled for today, so those cells are the dashed idle ones that say what is next.
 */

const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const newCode = (): string => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

/** The wall's page turn (`WALL_PAGE_MS`), with room for a poll and a render on a CI machine. */
const PAGE_MS = 15_000;
const TURN_TIMEOUT = PAGE_MS + 12_000;

/** Owner ruling 2026-12-07: a court screen (the board and the wall) is for 1280 px wide and above, a TV or a desktop; nothing here opens a
 *  phone or tablet width. The two sizes the wall is verified at: a TV's and a laptop's. */
const TV_MIN_WIDTH = 1280;
const WALL_SIZES = [
  [1920, 1080],
  [1280, 720],
] as const;

interface WallSeed {
  competitionId: string;
  orgId: string;
  /** The courts of the wall, in the order their fixtures were placed. */
  courts: { id: string; name: string }[];
  fixtureIds: string[];
  /** The entrants behind the fixtures that were started: the first `live` fixtures' home sides. */
  live: { fixtureId: string; courtName: string; homeId: string; awayId: string }[];
}

/** `courtCount` courts, each holding one fixture of a badminton league; the first `live` of them are started and have a rally played. */
async function seedWall(request: APIRequestContext, label: string, courtCount: number, live: number): Promise<WallSeed> {
  const nonce = Math.random().toString(36).slice(2, 7);
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `TV Wall ${label} ${TAG}-${nonce}`,
    visibility: "public",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data.id}/divisions`, "POST", {
    name: "Open singles",
    sport_key: "badminton",
    variant_key: "bwf",
  });
  if (div.status >= 300 || !div.data) throw new Error(`division → ${div.status} ${JSON.stringify(div.error)}`);
  // A round robin of six is fifteen fixtures: room for the twelve-court wall.
  const names = ["Hana", "Arun", "Mei", "Joost", "Priya", "Tomas"].map((n) => `${n} ${nonce}`);
  const ents = await addEntrantsViaApi(request, div.data.id, names);
  if (ents.status >= 300 || ents.ids.length !== names.length) throw new Error(`entrants → ${ents.status}`);
  const { fixtureIds } = await createStageAndGenerate(request, div.data.id, { kind: "league", name: "League" });
  expect(fixtureIds.length, "a six-entrant round robin is fifteen fixtures").toBeGreaterThanOrEqual(courtCount);
  const started = await apiJson(request, `/api/v1/divisions/${div.data.id}/start`, "POST");
  expect(started.status, `division start: ${JSON.stringify(started.error)}`).toBeLessThan(300);

  // Short names, so a cell's head is never truncated at nine to a screen.
  const { courts } = await seedVenueWithCourts(
    request,
    Array.from({ length: courtCount }, (_, i) => `W${String(i + 1).padStart(2, "0")}-${nonce}`),
  );
  const orgId = await activeOrgIdFromRequest(request);
  const placed = fixtureIds.slice(0, courtCount);
  for (const [i, fixtureId] of placed.entries()) {
    // Today, on its court: a started one stays on its court whatever its time, a scheduled one is "next" because it is planned today.
    await withDb((sql) => sql`update fixtures set court_id = ${courts[i]!.id}, scheduled_at = now() where id = ${fixtureId}`);
  }
  const liveOnes: WallSeed["live"] = [];
  for (const [i, fixtureId] of placed.slice(0, live).entries()) {
    const start = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
    expect(start.status, `core.start: ${JSON.stringify(start.error)}`).toBeLessThan(300);
    const fx = await apiJson<{ home_entrant_id: string; away_entrant_id: string }>(request, `/api/v1/fixtures/${fixtureId}`);
    const homeId = fx.data!.home_entrant_id;
    await rally(request, fixtureId, homeId);
    liveOnes.push({ fixtureId, courtName: courts[i]!.name, homeId, awayId: fx.data!.away_entrant_id });
  }
  return { competitionId: comp.data.id, orgId, courts, fixtureIds: placed, live: liveOnes };
}

async function rally(request: APIRequestContext, fixtureId: string, wonBy: string): Promise<void> {
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  const res = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", {
    expected_seq: state.data!.last_seq,
    type: "badminton.rally",
    payload: { wonBy },
  });
  expect(res.status, `badminton.rally: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

/** A live wall link, as the organiser's Create leaves it. */
async function createWallLink(seed: WallSeed): Promise<string> {
  const code = newCode();
  await withDb(
    (sql) => sql`
      insert into tv_links (code, kind, org_id, competition_id)
      values (${code}, 'wall', ${seed.orgId}, ${seed.competitionId})`,
  );
  return code;
}

/** A signed-out visitor's page at a TV's size. A width under 1280 is refused before any context opens: a phone or tablet size is never what
 *  the wall is verified at, so a spec cannot slip one in. */
async function anonymous(browser: Browser, width = 1920, height = 1080): Promise<{ page: Page; close: () => Promise<void> }> {
  if (width < TV_MIN_WIDTH) throw new Error(`court-wall.spec: ${width}px is under ${TV_MIN_WIDTH}px; court screens are verified at TV and laptop widths only`);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width, height } });
  return { page: await context.newPage(), close: () => context.close() };
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** What the browser PAINTED for the wall: the grid's real tracks, every cell's box, and what the page scrolls. */
async function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const grid = document.querySelector('[data-testid="tv-wall-grid"]');
    const style = grid ? getComputedStyle(grid) : null;
    const root = document.documentElement;
    const strip = document.querySelector('[data-testid="tv-strip"]');
    const frame = document.querySelector(".tv-stage-frame");
    return {
      tracks: style ? { cols: style.gridTemplateColumns.split(" ").length, rows: style.gridTemplateRows.split(" ").length } : null,
      grid: grid ? box(grid) : null,
      frame: frame ? box(frame) : null,
      strip: strip ? box(strip) : null,
      cells: [...document.querySelectorAll('[data-testid="tv-cell"]')].map((c) => ({
        box: box(c),
        name: (c.querySelector('[data-testid="tv-cell-name"]') as HTMLElement | null)?.innerText.trim() ?? "",
        nameClipped: (() => {
          const n = c.querySelector('[data-testid="tv-cell-name"]') as HTMLElement | null;
          return n === null ? false : n.scrollWidth > n.clientWidth + 1;
        })(),
        idle: c.getAttribute("data-idle"),
        borderStyle: getComputedStyle(c.querySelector(".tv-cell-in")!).borderTopStyle,
        // Everything the cell draws sits inside the cell: a figure or a name clipped by the cell's own overflow is a defect.
        stray: [
          ...c.querySelectorAll('[data-testid^="tv-figure"], [data-testid="tv-cell-next"], [data-testid="tv-cell-free"], [data-testid="tv-cell-name"]'),
        ].filter((el) => {
          const r = el.getBoundingClientRect();
          const cr = c.getBoundingClientRect();
          return r.left < cr.left - 1 || r.right > cr.right + 1 || r.top < cr.top - 1 || r.bottom > cr.bottom + 1;
        }).length,
      })),
      scroll: { sw: root.scrollWidth, sh: root.scrollHeight, iw: innerWidth, ih: innerHeight },
    };
  });
}

/** The wall fits the screen, its cells tile the grid without overlap and all one size, and nothing a cell draws is clipped. Returns the
 *  cell size, for a test that compares it across pages. */
function expectWellLaidOut(g: Awaited<ReturnType<typeof geometry>>, where: string, cols: number, rows: number, cells: number): { w: number; h: number } {
  expect(g.scroll.sw, `${where}: no horizontal scroll`).toBeLessThanOrEqual(g.scroll.iw);
  expect(g.scroll.sh, `${where}: no vertical scroll`).toBeLessThanOrEqual(g.scroll.ih);
  expect(g.tracks, `${where}: the grid's real tracks`).toEqual({ cols, rows });
  expect(g.cells.length, `${where}: cells drawn`).toBe(cells);
  const first = g.cells[0]!.box;
  for (const [i, c] of g.cells.entries()) {
    expect(Math.abs(c.box.width - first.width), `${where}: cell ${i} is the first's width`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(c.box.height - first.height), `${where}: cell ${i} is the first's height`).toBeLessThanOrEqual(1.5);
    expect(c.box.left, `${where}: cell ${i} inside the grid`).toBeGreaterThanOrEqual(g.grid!.left - 1);
    expect(c.box.right).toBeLessThanOrEqual(g.grid!.right + 1);
    expect(c.box.top).toBeGreaterThanOrEqual(g.grid!.top - 1);
    expect(c.box.bottom).toBeLessThanOrEqual(g.grid!.bottom + 1);
    expect(c.box.left, `${where}: cell ${i} inside the viewport`).toBeGreaterThanOrEqual(-1);
    expect(c.box.top).toBeGreaterThanOrEqual(-1);
    expect(c.box.right).toBeLessThanOrEqual(g.scroll.iw + 1);
    expect(c.box.bottom).toBeLessThanOrEqual(g.scroll.ih + 1);
    expect(c.stray, `${where}: cell ${i} draws nothing outside itself`).toBe(0);
    expect(c.nameClipped, `${where}: cell ${i}'s court name is not cut off`).toBe(false);
    for (const [j, d] of g.cells.entries()) {
      if (j <= i) continue;
      const apart = c.box.right <= d.box.left + 1 || d.box.right <= c.box.left + 1 || c.box.bottom <= d.box.top + 1 || d.box.bottom <= c.box.top + 1;
      expect(apart, `${where}: cells ${i} and ${j} do not overlap`).toBe(true);
    }
  }
  expect(first.width, `${where}: a cell is big enough to read`).toBeGreaterThan(120);
  expect(first.height, `${where}: a cell is big enough to read`).toBeGreaterThan(80);
  if (g.strip !== null) {
    expect(g.strip.top, `${where}: the strip sits below the grid`).toBeGreaterThanOrEqual(g.grid!.bottom - 1);
    expect(g.strip.bottom, `${where}: the strip is inside the frame`).toBeLessThanOrEqual(g.frame!.bottom + 1);
  }
  return { w: first.width, h: first.height };
}

const namesOn = async (page: Page): Promise<string[]> => (await geometry(page)).cells.map((c) => c.name);

test.describe("hall TV court wall", () => {
  // The seven phone and tablet width projects select only e2e/mobile/ (playwright.config.ts MOBILE_SPECS), so none picks this file up; if
  // that ever changed, a phone project would be running a TV screen's spec, which the owner's ruling rules out: fail loudly.
  test.beforeEach(async ({}, testInfo) => {
    expect(testInfo.project.name, "the wall spec runs in a desktop project, never a phone or tablet width project").not.toMatch(/^(mobile|tablet)-/);
  });

  test("the spec only ever opens a TV's width: every size it verifies at is 1280 px or more, and a phone or tablet width is refused", async ({ browser }) => {
    expect(WALL_SIZES.length, "anti-vacuity: the two sizes the wall is verified at").toBe(2);
    for (const [w, h] of WALL_SIZES) {
      expect(w, `${w}x${h} is a TV or laptop width`).toBeGreaterThanOrEqual(TV_MIN_WIDTH);
    }
    let refused = 0;
    for (const w of [320, 375, 768, 834, 1279]) {
      await expect(anonymous(browser, w, 900), `${w}px is refused`).rejects.toThrow(/court screens are verified at TV and laptop widths only/);
      refused++;
    }
    expect(refused, "anti-vacuity: five narrow widths tried").toBe(5);
    // 1280 itself is the floor and is allowed.
    const floor = await anonymous(browser, TV_MIN_WIDTH, 720);
    expect(floor.page.viewportSize()).toEqual({ width: TV_MIN_WIDTH, height: 720 });
    await floor.close();
  });

  test("a TV with no login draws every court as a cell in a 2 by 2 grid, the live ones with the ledger's figures and the idle one dashed with what is next, follows the ledger without a reload, and shows no QR and no code", async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const seed = await seedWall(request, "four", 4, 3);
    const code = await createWallLink(seed);
    const { page, close } = await anonymous(browser);
    try {
      const response = await page.goto(`/tv/${code}`);
      expect(response?.status()).toBe(200);
      const headers = response!.headers();
      expect(headers["cache-control"]).toContain("no-store");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-robots-tag"]).toContain("noindex");

      const screen = page.getByTestId("tv-screen");
      await expect(screen).toBeVisible();
      expect(await screen.evaluate((el) => el.tagName)).toBe("MAIN");
      await expect(page.getByTestId("tv-cell")).toHaveCount(4);
      await expect(page.getByTestId("tv-wall-page"), "four courts are one page: no page marker").toHaveCount(0);
      await expect(page.getByTestId("tv-board"), "a wall is not a board").toHaveCount(0);
      const g = await geometry(page);
      expectWellLaidOut(g, "four courts at 1920x1080", 2, 2, 4);
      expect([...g.cells.map((c) => c.name)].sort(), "every court of the competition is on the wall").toEqual(seed.courts.map((c) => c.name).sort());

      // Three live (a solid cell) and one idle (the dashed cell) that says who is next.
      expect(g.cells.filter((c) => c.idle === "false").length).toBe(3);
      const idle = g.cells.filter((c) => c.idle === "true");
      expect(idle.length).toBe(1);
      expect(idle[0]!.borderStyle, "the idle cell is dashed").toBe("dashed");
      for (const live of g.cells.filter((c) => c.idle === "false")) expect(live.borderStyle, "a live cell is not").not.toBe("dashed");
      await expect(page.locator('[data-testid="tv-cell"][data-idle="true"] [data-testid="tv-cell-next"]')).toBeVisible();
      // A live cell draws each side's figure: the ledger has the home side a rally up.
      const liveCell = page.locator('[data-testid="tv-cell"]', { hasText: seed.live[0]!.courtName });
      expect((await liveCell.getByTestId("tv-figure-0").innerText()) + (await liveCell.getByTestId("tv-figure-1").innerText())).toMatch(/^(10|01)$/);

      // No QR and no scoring path: the wall is the screen that shows every court, the QR belongs to one court's.
      await expect(page.locator('[data-testid^="tv-qr"]')).toHaveCount(0);
      expect(await page.locator("body").innerHTML()).not.toMatch(/\/score\/dl_|dl_[A-Za-z0-9_-]{20}/);
      const leaked = await page.evaluate((c) => {
        const found: string[] = [];
        if (document.body.innerText.includes(c)) found.push("innerText");
        for (const el of document.querySelectorAll("body *:not(script)")) {
          for (const a of el.getAttributeNames()) if ((el.getAttribute(a) ?? "").includes(c)) found.push(`${el.tagName}@${a}`);
        }
        return found;
      }, code);
      expect(leaked, "the code is nowhere in the DOM's text or attributes").toEqual([]);

      // Follows the ledger: one more rally for the first live court, no reload (a marker on `window` survives only without a navigation).
      await page.evaluate(() => ((window as unknown as { __tvKept: number }).__tvKept = 1));
      const first = seed.live[0]!;
      await rally(request, first.fixtureId, first.homeId);
      await expect
        .poll(async () => (await liveCell.getByTestId("tv-figure-0").innerText()) + (await liveCell.getByTestId("tv-figure-1").innerText()), {
          timeout: 45_000,
          intervals: [1_000],
        })
        .toMatch(/^(20|02)$/);
      expect(await page.evaluate(() => (window as unknown as { __tvKept?: number }).__tvKept), "the page was not reloaded").toBe(1);
    } finally {
      await close();
    }
  });

  test("twelve courts are pages of nine in a 3 by 3 grid: the page turns on a 15 s clock beside the poll and wraps, every court is on exactly one page, and the last page keeps the cell size; the sponsor strip sits below", async ({
    browser,
    request,
  }) => {
    test.setTimeout(150_000);
    const seed = await seedWall(request, "twelve", 12, 3);
    const sponsorName = `Wall Sponsor ${Math.random().toString(36).slice(2, 7)}`;
    // A title sponsor of this competition (a competition-scoped sponsor is a Pro placement, and the e2e org is Pro).
    await withDb(
      (sql) => sql`
        insert into sponsors (org_id, competition_id, name, tier, status, display_order)
        values (${seed.orgId}, ${seed.competitionId}, ${sponsorName}, 'title', 'active', 0)`,
    );
    const code = await createWallLink(seed);
    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${code}`);
      await expect(page.getByTestId("tv-wall-page")).toHaveText(/1\D+2/);
      await expect(page.getByTestId("tv-cell")).toHaveCount(9);
      const strip = page.getByTestId("tv-strip");
      await expect(strip, "the competition's title sponsor, in the strip").toContainText(sponsorName);
      await expect(page.getByTestId("tv-strip"), "one strip for the wall").toHaveCount(1);
      const one = await geometry(page);
      const size = expectWellLaidOut(one, "page 1 of 12 courts at 1920x1080", 3, 3, 9);
      const seen = [...one.cells.map((c) => c.name)];
      expect(one.strip, "the strip is drawn").not.toBeNull();
      expect(one.strip!.height, "the strip is thin").toBeLessThan(one.frame!.height * 0.09);

      // The page turns by itself (the poll runs every 5 or 10 s beside it and must not restart the 15 s clock): page 2 within the turn.
      await expect(page.getByTestId("tv-wall-page")).toHaveText(/2\D+2/, { timeout: TURN_TIMEOUT });
      await expect(page.getByTestId("tv-cell")).toHaveCount(3);
      const two = await geometry(page);
      const sameSize = expectWellLaidOut(two, "page 2 of 12 courts at 1920x1080", 3, 3, 3);
      expect(Math.abs(sameSize.w - size.w), "the last page keeps the cell's width").toBeLessThanOrEqual(1.5);
      expect(Math.abs(sameSize.h - size.h), "and its height").toBeLessThanOrEqual(1.5);
      seen.push(...two.cells.map((c) => c.name));
      expect([...seen].sort(), "every court is on exactly one page").toEqual(seed.courts.map((c) => c.name).sort());
      expect(new Set(seen).size).toBe(12);

      // And it wraps.
      await expect(page.getByTestId("tv-wall-page")).toHaveText(/1\D+2/, { timeout: TURN_TIMEOUT });
      await expect(page.getByTestId("tv-cell")).toHaveCount(9);
      expect(await namesOn(page)).toEqual(one.cells.map((c) => c.name));
    } finally {
      await close();
    }
  });

  test("the wall fits the screen with no scroll on either axis, at a TV's size and at a laptop's, for one, four, nine and twelve courts", async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const seed = await seedWall(request, "fit", 12, 4);
    const code = await createWallLink(seed);
    let checked = 0;
    let cellsSeen = 0;
    // The courts come off the wall by taking their fixtures off them: 12, then 9, 4 and 1 (downwards, so each step only removes).
    for (const [count, cols, rows] of [
      [12, 3, 3],
      [9, 3, 3],
      [4, 2, 2],
      [1, 1, 1],
    ] as const) {
      for (const fixtureId of seed.fixtureIds.slice(count)) await withDb((sql) => sql`update fixtures set court_id = null where id = ${fixtureId}`);
      for (const [w, h] of WALL_SIZES) {
        const { page, close } = await anonymous(browser, w, h);
        try {
          const shown = Math.min(count, 9);
          await page.goto(`/tv/${code}`);
          await expect(page.getByTestId("tv-cell")).toHaveCount(shown);
          expectWellLaidOut(await geometry(page), `${count} courts at ${w}x${h}`, cols, rows, shown);
          await expectNoHorizontalScroll(page);
          // Every cell fully visible, not just inside the arithmetic: all of its box is in the viewport, and what the browser puts at its
          // centre is the cell itself (nothing paints over it).
          const cells = page.getByTestId("tv-cell");
          for (let i = 0; i < shown; i++) {
            const cell = cells.nth(i);
            await expect(cell, `${count} courts at ${w}x${h}: cell ${i} is visible`).toBeVisible();
            await expect(cell, `${count} courts at ${w}x${h}: cell ${i} is wholly in the viewport`).toBeInViewport({ ratio: 1 });
            expect(
              await cell.evaluate((el) => {
                const r = el.getBoundingClientRect();
                const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return top !== null && el.contains(top);
              }),
              `${count} courts at ${w}x${h}: nothing paints over cell ${i}'s centre`,
            ).toBe(true);
            cellsSeen++;
          }
          checked++;
        } finally {
          await close();
        }
      }
    }
    expect(checked, "anti-vacuity: four walls at two sizes").toBe(8);
    // 9 + 9 + 4 + 1 cells at each of the two sizes; the nine-court wall (3 by 3, the full screen) is two of the eight walls.
    expect(cellsSeen, "anti-vacuity: every cell of every wall was checked").toBe((9 + 9 + 4 + 1) * WALL_SIZES.length);
  });

  // At the bottom of the screen the kiosk chrome sat on the lower cells' names (review of task 10). On a wall it sits over the header
  // band, and there it covers neither the logo, the title nor the page marker. Only a browser can see any of that (kiosk-controls.css).
  test("the wall's full-screen button and wake note cover no cell, no logo, no title and no page marker, with a long competition name", async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const seed = await seedWall(request, "chrome", 12, 0);
    const code = await createWallLink(seed);
    await withDb(
      (sql) => sql`update competitions set name = 'Westside Badminton Club Winter Championships 2026 for Veterans and Juniors' where id = ${seed.competitionId}`,
    );
    let checked = 0;
    for (const held of [true, false]) {
      for (const [w, h] of WALL_SIZES) {
        const { page, close } = await anonymous(browser, w, h);
        try {
          // Headless Chromium refuses a wake lock, so both answers are played: held (the button alone) and unsupported (the note too).
          await page.addInitScript((answers) => {
            const sentinel = { released: false, release: async () => {}, addEventListener() {}, removeEventListener() {} };
            Object.defineProperty(Navigator.prototype, "wakeLock", { configurable: true, get: () => (answers ? { request: async () => sentinel } : undefined) });
          }, held);
          await page.goto(`/tv/${code}`);
          await expect(page.getByTestId("tv-wall-page")).toBeVisible();
          await expect(page.getByTestId("tv-fullscreen")).toBeAttached();
          await page.mouse.move(w / 2, h / 2);
          await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "true");
          await expect(page.getByTestId("tv-wake-note")).toHaveCount(held ? 0 : 1);
          const found = await page.evaluate(() => {
            const painted = (el: Element) => getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().width > 0;
            const meets = (a: Element, b: Element) => {
              const x = a.getBoundingClientRect();
              const y = b.getBoundingClientRect();
              return x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
            };
            const chrome = [...document.querySelectorAll('[data-testid="tv-wake-note"], [data-testid="tv-fullscreen"]')].filter(painted);
            const under = [...document.querySelectorAll(".tv-wall-mark, .tv-wall-title, .tv-wall-page, .tv-wall-grid > *")].filter(painted);
            return {
              chrome: chrome.length,
              under: under.length,
              covered: chrome.flatMap((c) => under.filter((u) => meets(c, u)).map((u) => `${(c as HTMLElement).dataset.testid} over ${u.className}`)),
              outside: chrome.filter((c) => c.getBoundingClientRect().left < 0 || c.getBoundingClientRect().right > innerWidth || c.getBoundingClientRect().top < 0).length,
            };
          });
          const where = `${w}x${h}, wake lock ${held ? "held" : "unsupported"}`;
          // The logo, the page marker, nine cells, and the title - which gives its place to the note.
          expect(found.chrome, `${where}: premise, the chrome measured`).toBe(held ? 1 : 2);
          expect(found.under, `${where}: premise, what it could cover`).toBe(held ? 12 : 11);
          expect(found.covered, where).toEqual([]);
          expect(found.outside, where).toBe(0);
          checked++;
        } finally {
          await close();
        }
      }
    }
    expect(checked, "anti-vacuity: two wake answers at two sizes").toBe(4);
  });

  // Owner, 2026-12-07: a long name shrinks to fit before it is cut. Only a browser measures this; the node suite holds the sheet's
  // rules (side-names.test.tsx). A cell's two names are one size, and take a row each when they do not fit side by side.
  test("a long name on a wall cell is shrunk and kept whole: both sides are one size, a short side is never cut, and two long names take a row each", async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const seed = await seedWall(request, "names", 4, 3);
    const code = await createWallLink(seed);
    const [uneven, both, short] = seed.live;
    const ids = [uneven!, both!, short!].flatMap((m) => [m.homeId, m.awayId]);
    expect(new Set(ids).size, "premise: three matches, six different sides").toBe(6);
    const PAIR = "Rosenthal-Whitcombe / Featherstonehaugh";
    const OTHER = "Christodoulopoulos / Wolfeschlegelsteinhausen";
    const NAMES = [PAIR, "Jo Al", `${PAIR} II`, OTHER, "Mo Li", "Bo Ek"];
    for (const [i, name] of NAMES.entries()) {
      await withDb((sql) => sql`update entrants set display_name = ${name} where id = ${ids[i]!}`);
    }
    const { page, close } = await anonymous(browser, 1280, 720);
    try {
      await page.goto(`/tv/${code}`);
      await expect(page.getByTestId("tv-cell")).toHaveCount(4);
      const sideNames = (court: string) =>
        page
          .getByTestId("tv-cell")
          .filter({ hasText: court })
          .locator(".tv-cell-na, .tv-cell-nb")
          .evaluateAll((els) =>
            els.map((el) => ({
              text: el.textContent ?? "",
              px: parseFloat(getComputedStyle(el).fontSize),
              top: Math.round(el.getBoundingClientRect().top),
              cut: [el, ...el.querySelectorAll(".tv-name-part")].some((e) => e.scrollWidth > e.clientWidth + 1),
            })),
          );

      const plain = await sideNames(short!.courtName);
      expect(plain.map((n) => n.text).sort(), "premise: this cell draws the two short names").toEqual([NAMES[4]!, NAMES[5]!].sort());
      expect(plain[0]!.top, "two short names share a row").toBe(plain[1]!.top);
      const full = plain[0]!.px;

      let checked = 0;
      for (const [court, want] of [
        [uneven!.courtName, [NAMES[0]!, NAMES[1]!]],
        [both!.courtName, [NAMES[2]!, NAMES[3]!]],
      ] as const) {
        const got = await sideNames(court);
        expect(got.map((n) => n.text).sort(), `premise: ${court}'s names`).toEqual([...want].sort());
        expect(got.map((n) => n.cut), `${court}: nothing is cut`).toEqual([false, false]);
        expect(got[0]!.px, `${court}: both sides one size`).toBe(got[1]!.px);
        expect(got[0]!.px, `${court}: not below 60% of today's`).toBeGreaterThanOrEqual(full * 0.6 - 0.1);
        checked++;
      }
      expect(checked).toBe(2);
      const long = await sideNames(both!.courtName);
      expect(long[0]!.px, "two long names are shrunk").toBeLessThan(full);
      expect(long[0]!.top, "and take a row each").not.toBe(long[1]!.top);
      await expectNoHorizontalScroll(page);
    } finally {
      await close();
    }
  });

  test("a wall with no court placed says so; a revoked wall and an unknown code are the neutral 404; a lowercase wall code redirects to its capitals", async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const seed = await seedWall(request, "empty", 2, 0);
    const code = await createWallLink(seed);
    const { page, close } = await anonymous(browser, 1280, 720);
    try {
      // Nothing on a court: a screen with the wall's words, not a 404 and not a blank page.
      for (const fixtureId of seed.fixtureIds) await withDb((sql) => sql`update fixtures set court_id = null where id = ${fixtureId}`);
      const res = await page.goto(`/tv/${code}`);
      expect(res?.status()).toBe(200);
      await expect(page.getByTestId("tv-wall-message")).toHaveAttribute("data-kind", "empty");
      await expect(page.getByTestId("tv-wall-message")).toContainText("No courts to show yet");
      await expect(page.getByTestId("tv-cell")).toHaveCount(0);
      await expectNoHorizontalScroll(page);

      await page.goto(`/tv/${code.toLowerCase()}`);
      await expect(page).toHaveURL(new RegExp(`/tv/${code}$`));

      await withDb((sql) => sql`update tv_links set revoked_at = now() where code = ${code}`);
      const gone = await page.goto(`/tv/${code}`);
      expect(gone?.status()).toBe(404);
      await expect(page.getByTestId("tv-not-found")).toContainText("Screen not available");
      for (const bad of ["ZZZZZZZZ", "nope"]) {
        expect((await page.goto(`/tv/${bad}`))?.status(), bad).toBe(404);
      }
    } finally {
      await close();
    }
  });

  test("a wall revoked while it is open says the link was replaced in place (no reload, no 404, no cells, no strip), keeps reading, and draws the wall again when its link answers again", async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const seed = await seedWall(request, "revoked-open", 2, 1);
    const sponsorName = `Wall Sponsor ${Math.random().toString(36).slice(2, 7)}`;
    await withDb(
      (sql) => sql`
        insert into sponsors (org_id, competition_id, name, tier, status, display_order)
        values (${seed.orgId}, ${seed.competitionId}, ${sponsorName}, 'title', 'active', 0)`,
    );
    const code = await createWallLink(seed);
    const { page, close } = await anonymous(browser, 1280, 720);
    const kept = () => page.evaluate(() => (window as unknown as { __tvKept?: number }).__tvKept);
    try {
      await page.goto(`/tv/${code}`);
      await expect(page.getByTestId("tv-cell")).toHaveCount(2);
      await expect(page.getByTestId("tv-strip"), "premise: the sponsor strip is drawn while the link is live").toContainText(sponsorName);
      await page.evaluate(() => ((window as unknown as { __tvKept: number }).__tvKept = 1));

      await withDb((sql) => sql`update tv_links set revoked_at = now() where code = ${code}`);
      // The open tab was a wall and now its link answers nothing: the wall's own unavailable words, on the same page.
      const message = page.getByTestId("tv-wall-message");
      await expect(message).toHaveAttribute("data-kind", "unavailable", { timeout: 45_000 });
      await expect(message).toContainText("Link replaced");
      await expect(page.getByTestId("tv-cell")).toHaveCount(0);
      await expect(page.getByTestId("tv-strip"), "the org's sponsor is not for a link that opens nothing").toHaveCount(0);
      await expect(page.getByTestId("tv-not-found"), "not the static 404 a reload would land on").toHaveCount(0);
      expect(await kept(), "the page was not reloaded").toBe(1);

      // Still reading (the neutral screen reads on the slow cadence): the link answering again brings the wall back, still no reload.
      await withDb((sql) => sql`update tv_links set revoked_at = null where code = ${code}`);
      await expect(page.getByTestId("tv-cell")).toHaveCount(2, { timeout: 90_000 });
      await expect(page.getByTestId("tv-strip")).toContainText(sponsorName);
      expect(await kept(), "and still not reloaded").toBe(1);
    } finally {
      await close();
    }
  });
});
