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
 * Hall TV Task 7 (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md): `/tv/{code}` in a real browser, with no
 * login, at the size of a hall TV. What the node-environment suites cannot see: the first paint arriving with the board already
 * drawn, the screen following the ledger WITHOUT a reload (the hook's own poll), a retired code turning the same open tab into the
 * "Link replaced" screen, the kiosk chrome appearing on input and fading after idle, and the headers Next actually serves.
 *
 * The link is seeded straight into `tv_links` (the table the organiser's screens write; the managing UI is a later task), as
 * Regenerate does it: the old row is stamped revoked and a new row gets a new code.
 *
 * The match is badminton (a sport with its own design), played through the real engine: a core.start and `badminton.rally`
 * events, never a status patch, so the figures the screen draws are the ledger's own.
 */

const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const newCode = (): string => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

interface Seed {
  competitionId: string;
  courtId: string;
  fixtureId: string;
  /** The entrant who WINS the rallies the test plays first (home), and the other. */
  home: { id: string; name: string };
  away: { id: string; name: string };
  orgId: string;
}

async function seedBadmintonCourt(request: APIRequestContext, label: string): Promise<Seed> {
  const nonce = Math.random().toString(36).slice(2, 7);
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `TV ${label} ${TAG}-${nonce}`,
    visibility: "public",
  });
  if (comp.status >= 300 || !comp.data) throw new Error(`competition → ${comp.status} ${JSON.stringify(comp.error)}`);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data.id}/divisions`, "POST", {
    name: "Open singles",
    sport_key: "badminton",
    variant_key: "bwf",
  });
  if (div.status >= 300 || !div.data) throw new Error(`division → ${div.status} ${JSON.stringify(div.error)}`);
  const names = { home: `Hana ${nonce}`, away: `Arun ${nonce}` };
  const ents = await addEntrantsViaApi(request, div.data.id, [names.home, names.away]);
  if (ents.status >= 300 || ents.ids.length !== 2) throw new Error(`entrants → ${ents.status}`);
  const { fixtureIds } = await createStageAndGenerate(request, div.data.id, { kind: "knockout", name: "Cup" });
  expect(fixtureIds, "a two-entrant knockout is one fixture").toHaveLength(1);
  const started = await apiJson(request, `/api/v1/divisions/${div.data.id}/start`, "POST");
  expect(started.status, `division start: ${JSON.stringify(started.error)}`).toBeLessThan(300);

  const { courts } = await seedVenueWithCourts(request, [`TV Court ${nonce}`]);
  const court = courts[0]!;
  const fixtureId = fixtureIds[0]!;
  const fx = await apiJson<{ home_entrant_id: string; away_entrant_id: string }>(request, `/api/v1/fixtures/${fixtureId}`);
  // The draw seats the two entrants; which of them is "home" is the fixture's word, not the name order above.
  const homeId = fx.data!.home_entrant_id;
  const home = homeId === ents.ids[0] ? { id: ents.ids[0]!, name: names.home } : { id: ents.ids[1]!, name: names.away };
  const away = homeId === ents.ids[0] ? { id: ents.ids[1]!, name: names.away } : { id: ents.ids[0]!, name: names.home };
  const orgId = await activeOrgIdFromRequest(request);
  // Placing on the court is seed, not the behaviour under test.
  await withDb((sql) => sql`update fixtures set court_id = ${court.id} where id = ${fixtureId}`);
  const start = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
  expect(start.status, `core.start: ${JSON.stringify(start.error)}`).toBeLessThan(300);
  return { competitionId: comp.data.id, courtId: court.id, fixtureId, home, away, orgId };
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

/** A live court link, as the organiser's Create leaves it. */
async function createLink(seed: Seed): Promise<string> {
  const code = newCode();
  await withDb(
    (sql) => sql`
      insert into tv_links (code, kind, org_id, competition_id, court_id)
      values (${code}, 'court', ${seed.orgId}, ${seed.competitionId}, ${seed.courtId})`,
  );
  return code;
}

/** Regenerate: the old row is retired (never handed out again) and a new code opens the same court. */
async function regenerate(seed: Seed, oldCode: string): Promise<string> {
  await withDb((sql) => sql`update tv_links set revoked_at = now() where code = ${oldCode}`);
  return createLink(seed);
}

async function anonymous(browser: Browser, width = 1920, height = 1080): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width, height } });
  return { page: await context.newPage(), close: () => context.close() };
}

/** The figure drawn in a side's half, by the entrant behind the side (the plates say who is where). */
async function figuresByEntrant(page: Page, seed: Seed): Promise<{ home: string; away: string }> {
  const plate0 = (await page.getByTestId("tv-plate-0").innerText()).trim();
  const homeIsFirst = plate0.includes(seed.home.name);
  expect(homeIsFirst || plate0.includes(seed.away.name), `plate 0 names one of the two entrants: "${plate0}"`).toBe(true);
  const f0 = (await page.getByTestId("tv-figure-0").innerText()).trim();
  const f1 = (await page.getByTestId("tv-figure-1").innerText()).trim();
  return homeIsFirst ? { home: f0, away: f1 } : { home: f1, away: f0 };
}

test.describe("hall TV court screen", () => {
  test("a TV with no login draws the court, follows the ledger without a reload, and keeps its code out of the page", async ({ browser, request }) => {
    test.setTimeout(120_000);
    const seed = await seedBadmintonCourt(request, "board");
    // Home wins two rallies, away one: the figures are 2 and 1 whichever half each plays from.
    await rally(request, seed.fixtureId, seed.home.id);
    await rally(request, seed.fixtureId, seed.home.id);
    await rally(request, seed.fixtureId, seed.away.id);
    const code = await createLink(seed);

    const { page, close } = await anonymous(browser);
    try {
      const response = await page.goto(`/tv/${code}`);
      expect(response?.status()).toBe(200);
      // What the server sent: never cached, no referrer, indexed by nobody.
      const headers = response!.headers();
      expect(headers["cache-control"]).toContain("no-store");
      expect(headers["referrer-policy"]).toBe("no-referrer");
      expect(headers["x-robots-tag"]).toContain("noindex");

      const screen = page.getByTestId("tv-screen");
      await expect(screen).toBeVisible();
      expect(await screen.evaluate((el) => el.tagName)).toBe("MAIN");
      await expect(screen).toHaveAttribute("lang", /^[a-z]{2}/);
      await expect(page.getByTestId("tv-board")).toHaveAttribute("data-state", "live");
      await expect(page.getByTestId("tv-board")).toHaveAttribute("data-sport", "badminton");
      expect(await figuresByEntrant(page, seed)).toEqual({ home: "2", away: "1" });
      await expectNoHorizontalScroll(page);

      // The code and the scoring link are props of the page's own script payload, never visible text or an attribute of the DOM.
      const leaked = await page.evaluate((c) => {
        const found: string[] = [];
        if (document.body.innerText.includes(c)) found.push("innerText");
        for (const el of document.querySelectorAll("body *:not(script)")) {
          for (const a of el.getAttributeNames()) if ((el.getAttribute(a) ?? "").includes(c)) found.push(`${el.tagName}@${a}`);
        }
        if (location.href.includes("/score")) found.push("url");
        return found;
      }, code);
      expect(leaked, "the code is nowhere in the DOM's text or attributes").toEqual([]);

      // Follows the ledger: one more rally for home, no reload (a marker on `window` survives only without a navigation).
      await page.evaluate(() => ((window as unknown as { __tvKept: number }).__tvKept = 1));
      await rally(request, seed.fixtureId, seed.home.id);
      await expect.poll(async () => (await figuresByEntrant(page, seed)).home, { timeout: 45_000, intervals: [1_000] }).toBe("3");
      expect((await figuresByEntrant(page, seed)).away).toBe("1");
      expect(await page.evaluate(() => (window as unknown as { __tvKept?: number }).__tvKept), "the page was not reloaded").toBe(1);
    } finally {
      await close();
    }
  });

  test("regenerating the link turns the open screen into the Link replaced words, and the new code draws the court", async ({ browser, request }) => {
    test.setTimeout(120_000);
    const seed = await seedBadmintonCourt(request, "replaced");
    await rally(request, seed.fixtureId, seed.home.id);
    const oldCode = await createLink(seed);

    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${oldCode}`);
      await expect(page.getByTestId("tv-board")).toHaveAttribute("data-state", "live");
      const newCode_ = await regenerate(seed, oldCode);
      // The open tab was showing, and now the link answers nothing: its own words, not "Screen not available".
      await expect(page.getByTestId("tv-unavailable")).toContainText("Link replaced", { timeout: 45_000 });

      // A fresh visit to the retired code is the neutral 404 screen, the new code draws the court.
      const gone = await page.goto(`/tv/${oldCode}`);
      expect(gone?.status()).toBe(404);
      await expect(page.getByTestId("tv-not-found")).toBeVisible();
      await expect(page.getByTestId("tv-not-found")).toContainText("Screen not available");
      const fresh = await page.goto(`/tv/${newCode_}`);
      expect(fresh?.status()).toBe(200);
      await expect(page.getByTestId("tv-board")).toHaveAttribute("data-state", "live");
    } finally {
      await close();
    }
  });

  test("the board fits the screen with no scroll on either axis, at a TV's size and at a laptop's, and stays inside the viewport", async ({ browser, request }) => {
    test.setTimeout(90_000);
    const seed = await seedBadmintonCourt(request, "fit");
    await rally(request, seed.fixtureId, seed.home.id);
    const code = await createLink(seed);
    let checked = 0;
    for (const [w, h] of [[1920, 1080], [1280, 720]] as const) {
      const { page, close } = await anonymous(browser, w, h);
      try {
        await page.goto(`/tv/${code}`);
        const board = page.getByTestId("tv-board");
        await expect(board).toHaveAttribute("data-state", "live");
        const fit = await page.evaluate(() => {
          const root = document.documentElement;
          const r = document.querySelector('[data-testid="tv-board"]')!.getBoundingClientRect();
          return { sw: root.scrollWidth, sh: root.scrollHeight, iw: innerWidth, ih: innerHeight, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        });
        expect(fit.sw, `${w}x${h}: no horizontal scroll`).toBeLessThanOrEqual(fit.iw);
        expect(fit.sh, `${w}x${h}: no vertical scroll`).toBeLessThanOrEqual(fit.ih);
        expect(fit.left, `${w}x${h}`).toBeGreaterThanOrEqual(0);
        expect(fit.top, `${w}x${h}`).toBeGreaterThanOrEqual(0);
        expect(fit.right, `${w}x${h}`).toBeLessThanOrEqual(fit.iw + 1);
        expect(fit.bottom, `${w}x${h}`).toBeLessThanOrEqual(fit.ih + 1);
        await expectNoHorizontalScroll(page);
        checked++;
      } finally {
        await close();
      }
    }
    expect(checked, "anti-vacuity: both sizes looked at").toBe(2);
  });

  test("an unknown and a malformed code are the same neutral screen, and a lowercase code redirects to its capitals", async ({ browser, request }) => {
    const seed = await seedBadmintonCourt(request, "neutral");
    const code = await createLink(seed);
    const { page, close } = await anonymous(browser, 1280, 720);
    try {
      for (const bad of ["ZZZZZZZZ", "nope", "AAAAAAA1"]) {
        const res = await page.goto(`/tv/${bad}`);
        expect(res?.status(), bad).toBe(404);
        await expect(page.getByTestId("tv-not-found")).toContainText("Screen not available");
      }
      await page.goto(`/tv/${code.toLowerCase()}`);
      await expect(page).toHaveURL(new RegExp(`/tv/${code}$`));
      await expect(page.getByTestId("tv-board")).toBeVisible();
    } finally {
      await close();
    }
  });

  test("the kiosk chrome shows on input, fades after idle, and the fullscreen button is in reach of a keyboard", async ({ browser, request }) => {
    test.setTimeout(90_000);
    const seed = await seedBadmintonCourt(request, "kiosk");
    await rally(request, seed.fixtureId, seed.home.id);
    const code = await createLink(seed);
    const { page, close } = await anonymous(browser);
    try {
      await page.goto(`/tv/${code}`);
      const screen = page.getByTestId("tv-screen");
      // After the idle window the cursor and the chrome are gone (REVEAL_MS is 6 s in kiosk-controls.tsx).
      await expect(screen).toHaveAttribute("data-revealed", "false", { timeout: 20_000 });
      expect(await screen.evaluate((el) => getComputedStyle(el).cursor)).toBe("none");
      await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "false");
      // Input brings it back, and the button is the one control.
      await page.mouse.move(400, 400);
      await page.mouse.move(420, 410);
      await expect(screen).toHaveAttribute("data-revealed", "true");
      await expect(page.getByTestId("tv-fullscreen")).toBeVisible();
      await expect(page.getByTestId("tv-fullscreen")).toHaveAttribute("aria-pressed", "false");
      // A key press reveals too, with no pointer at all (a TV remote).
      await expect(screen).toHaveAttribute("data-revealed", "false", { timeout: 20_000 });
      await page.keyboard.press("ArrowRight");
      await expect(screen).toHaveAttribute("data-revealed", "true");

      // PRESSING the button must not pin the chrome on the board (review I1): a click leaves the button focused, and the chrome stays
      // up while it holds focus, so the press lets go. After the press and an idle window, the pointer rule AND the chrome are hidden,
      // nothing is focused, and the chrome is painted invisible (not merely flagged).
      await page.getByTestId("tv-fullscreen").click();
      await expect(page.getByTestId("tv-fullscreen"), "premise: the press did its work").toHaveAttribute("aria-pressed", "true");
      await expect(screen).toHaveAttribute("data-revealed", "false", { timeout: 20_000 });
      await expect(page.getByTestId("tv-kiosk")).toHaveAttribute("data-revealed", "false");
      expect(await page.evaluate(() => document.activeElement?.tagName), "the press let go of focus").toBe("BODY");
      await expect(page.getByTestId("tv-kiosk")).toHaveCSS("opacity", "0");
      expect(await screen.evaluate((el) => getComputedStyle(el).cursor), "and the pointer is hidden with it").toBe("none");
    } finally {
      await close();
    }
  });
});
