import { test, expect, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stageDefaultsFor } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { expectNoHorizontalScroll, TAG, withDb } from "../helpers";
import { phoneHalf } from "../helpers/phone-pad";
import { consentedAnonymousState } from "../scorepad-a11y-kit";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";

/**
 * Hall TV Task 10 (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
 * docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §5.5): "Show on a TV" on a quick match's home, in a real
 * browser. A GUEST makes the quick match through the setup form and holds nothing but its `/q/<token>` link; the screen it shows is a signed-out
 * TV opening `/tv/<code>`. What the node-environment suites cannot see: the button beside Share in the real row, the link a tap really makes (and
 * that rendering the home makes none), the scoring QR checkbox read back from the table after a reload, what a signed-out TV draws for each
 * state (up next with no countdown, the QR while the switch is on and gone once it is off), a regenerate and a revoke turning the old address into
 * the screen a TV would land on, and a long and an odd side name drawn without breaking the TV's layout or the sheet's.
 *
 * Quick-match TVs poll (the quick-match organisation has no realtime channel): the TV is allowed up to a minute to follow a change.
 *
 * Desktop project only (a spec outside e2e/mobile runs once); the sheet's own width bar is the screenshots', and the no-scroll checks below run
 * at the project's width and at the TV's 1280x720.
 */

const NAV_MS = 20_000;
const POLL_MS = 60_000;
const CODE = /\/tv\/([A-Z2-7]{8})$/;
/** The server admits 10 events a second for one match and one link. */
const EVENT_PACE_MS = 150;

const EN = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<string, string>;
const en = (key: string): string => {
  const text = EN[key];
  if (typeof text !== "string") throw new Error(`the en dictionary has no "${key}"`);
  return text;
};

/** A guest makes a league of two through the setup form (badminton, as quick-match-private-cache.spec.ts does: a spec cannot import another
 *  spec) and lands on its home. Returns the home token. */
async function createAsGuest(page: Page, name: string, sides: [string, string] = ["Ravi & Sam", "Priya & Tom"]): Promise<string> {
  await page.goto("/en/play");
  const form = page.getByTestId("qm-setup-form");
  await expect(form).toBeVisible();
  // The hydration signal: Start is live before the script runs (the no-script path); once it runs, blank rows disable it.
  await expect(page.getByTestId("qm-start")).toBeDisabled();
  await form.getByText("Badminton", { exact: true }).click();
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Side 1", { exact: true }).fill(sides[0]);
  await form.getByLabel("Side 2", { exact: true }).fill(sides[1]);
  await page.getByTestId("qm-start").click();
  await page.waitForURL(/\/q\/qm_[^/?#]+$/, { timeout: NAV_MS });
  return new URL(page.url()).pathname.replace(/^\/q\//, "");
}

interface LinkRow {
  code: string;
  scoring_qr: boolean;
  revoked: boolean;
}
/** Every screen link the quick match has ever had, the table's own truth, oldest first. */
async function linksOf(name: string): Promise<LinkRow[]> {
  return withDb(
    (sql) => sql<LinkRow[]>`
      select l.code, l.scoring_qr, (l.revoked_at is not null) as revoked
        from tv_links l join quick_matches q on q.id = l.quick_match_id
       where q.name = ${name} order by l.created_at, l.id`,
  );
}
const codeOf = async (page: Page): Promise<string> => {
  const value = await page.getByTestId("qm-tv-url").innerText();
  const m = CODE.exec(value);
  if (!m) throw new Error(`the screen address is not /tv/<code>: ${value}`);
  return m[1]!;
};

/** What a signed-out TV (no cookies, a 1280x720 window) gets from an address. */
async function asATv(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 720 } });
  return { page: await context.newPage(), close: () => context.close() };
}

/** Task 10 review I1: the up-next screen draws each side's name inside the board, in at most two lines (the sheet's clamp), and the TV's
 *  page never scrolls down. Measured in headless Chrome at 1280x720 without the clamp: the 60-W name drew 10 lines (bottom 943px) and the 30
 *  emoji 6 (bottom 793px), off a 720px board, and the page STILL did not scroll (the screen clips). So the inside-the-board check is the
 *  witness; the scroll check only guards the page. The node suites can read the clamp in the sheet but not what Chrome draws. */
async function expectNamesInsideBoard(page: Page): Promise<void> {
  const names = await page.getByTestId("tv-board").evaluate((board) => {
    const box = board.getBoundingClientRect();
    return [...board.querySelectorAll(".tv-vs-side b")].map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      // A unitless line-height may come back as the number itself rather than pixels: scale it by the font size then.
      const lh = style.lineHeight.endsWith("px") ? parseFloat(style.lineHeight) : parseFloat(style.lineHeight) * parseFloat(style.fontSize);
      return {
        text: (el.textContent ?? "").slice(0, 12),
        inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1,
        lines: Math.round(r.height / lh),
      };
    });
  });
  expect(names.length, "anti-vacuity: both up-next names were measured").toBe(2);
  for (const n of names) {
    expect(n.inside, `${n.text}… sits inside the board`).toBe(true);
    expect(n.lines, `${n.text}… draws at least one line`).toBeGreaterThanOrEqual(1);
    expect(n.lines, `${n.text}… takes at most two lines`).toBeLessThanOrEqual(2);
  }
  const down = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(down, "the TV does not scroll down").toBeLessThanOrEqual(0);
}

test.describe("quick match: Show on a TV", () => {
  test("the tap makes the screen with the scoring QR ON; a TV opens it; untick, Regenerate and Revoke change what the TV gets; the link is made once", async ({ browser }, info) => {
    test.setTimeout(240_000);
    const baseURL = info.project.use.baseURL;
    const name = `e2e tv ${TAG}-${Math.random().toString(36).slice(2, 7)}`;
    const guest = await browser.newContext({ storageState: await consentedAnonymousState(), baseURL });
    const tv = await asATv(browser);
    try {
      const page = await guest.newPage();
      await createAsGuest(page, name);

      // --- The button sits in Share's row, and the home made no link by being shown.
      const toggle = page.getByTestId("qm-tv-toggle");
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveText("Show on a TV");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("qm-share-actions").getByTestId("qm-tv-toggle"), "beside Copy").toHaveCount(1);
      expect(await linksOf(name), "nothing exists until the guest asks").toEqual([]);
      await page.reload();
      expect(await linksOf(name), "a reload makes none either").toEqual([]);

      // --- The first tap: one link, the scoring QR ON (the guest's default), the owner's copy on the sheet.
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-url")).toBeVisible();
      const code = await codeOf(page);
      expect(await linksOf(name)).toEqual([{ code, scoring_qr: true, revoked: false }]);
      await expect(page.getByTestId("qm-tv-scoring")).toBeChecked();
      await expect(page.getByTestId("qm-tv-private")).toHaveText("Private: anyone with this screen can score");
      await expect(page.getByTestId("qm-tv-sheet")).toContainText("Score from a phone by scanning the QR");
      await expect(page.getByTestId("qm-tv-open")).toHaveAttribute("target", "_blank");
      await expect(page.getByTestId("qm-tv-open")).toHaveAttribute("href", new RegExp(`/tv/${code}$`));
      const host = new URL(page.url()).host;
      const address = page.getByTestId("qm-tv-url");
      await expect(address).toHaveText(`${host}/tv/${code}`);
      await expect(address.locator("strong")).toHaveText(code);
      await expect(page.getByTestId("qm-tv-sheet").getByText(code), "it stands there once").toHaveCount(1);
      // A read-only field to a screen reader, and a click selects all of it: the next click on it does too.
      await expect(page.getByRole("textbox", { name: /^Screen link for / })).toHaveAttribute("aria-readonly", "true");
      for (const click of [1, 2]) {
        await address.click();
        expect(await page.evaluate(() => getSelection()!.toString().trim()), `click ${click} takes the whole address`).toBe(`${host}/tv/${code}`);
      }

      // --- A second tap closes the sheet; a third opens it on the SAME link (no second link is made).
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-sheet")).toHaveCount(0);
      await page.getByTestId("qm-tv-toggle").click();
      expect(await codeOf(page)).toBe(code);
      expect(await linksOf(name), "still the one link").toHaveLength(1);

      // --- A signed-out TV opens it: the quick match's one implicit court, up next (no match has started, no countdown), and the scoring QR.
      const res = await tv.page.goto(`/tv/${code}`);
      expect(res?.status()).toBe(200);
      await expect(tv.page.getByTestId("tv-board")).toHaveAttribute("data-state", "upnext");
      await expect(tv.page.getByTestId("tv-qr"), "the scoring QR while the switch is on").toBeVisible({ timeout: POLL_MS });
      await expectNoHorizontalScroll(tv.page);

      // --- Untick: the table says OFF, and after a reload the box is still clear; the TV loses its QR within its poll.
      await page.getByTestId("qm-tv-scoring").uncheck();
      await expect(page.getByTestId("qm-tv-private")).toHaveCount(0);
      expect((await linksOf(name))[0]).toEqual({ code, scoring_qr: false, revoked: false });
      await page.reload();
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-scoring"), "the sheet shows what the table holds").not.toBeChecked();
      expect(await codeOf(page), "the same link after a reload: the tap asks the server, which answers the one live link").toBe(code);
      await expect(tv.page.getByTestId("tv-qr")).toHaveCount(0, { timeout: POLL_MS });

      // --- Tick again, then Regenerate: it asks first; the old address stops, the new one draws, the switch is kept.
      await page.getByTestId("qm-tv-scoring").check();
      expect((await linksOf(name))[0]!.scoring_qr).toBe(true);
      await page.getByTestId("qm-tv-regenerate").click();
      await expect(page.getByTestId("qm-tv-confirm")).toBeVisible();
      expect(await linksOf(name), "nothing is changed before the confirm").toHaveLength(1);
      await page.getByTestId("qm-tv-confirm-yes").click();
      await expect.poll(async () => (await linksOf(name)).length).toBe(2);
      const second = await codeOf(page);
      expect(second).not.toBe(code);
      expect(await linksOf(name)).toEqual([
        { code, scoring_qr: true, revoked: true },
        { code: second, scoring_qr: true, revoked: false },
      ]);
      await expect(page.getByTestId("qm-tv-scoring")).toBeChecked();
      const retired = await tv.page.goto(`/tv/${code}`);
      expect(retired?.status(), "the retired address is the page a TV lands on").toBe(404);
      const fresh = await tv.page.goto(`/tv/${second}`);
      expect(fresh?.status()).toBe(200);
      await expect(tv.page.getByTestId("tv-board")).toHaveAttribute("data-state", "upnext");

      // --- Revoke: asks first; the sheet closes; the address is gone; the next tap makes a NEW link, ON again.
      await page.getByTestId("qm-tv-revoke").click();
      await expect(page.getByTestId("qm-tv-confirm")).toBeVisible();
      await page.getByTestId("qm-tv-confirm-yes").click();
      await expect(page.getByTestId("qm-tv-sheet")).toHaveCount(0);
      expect((await linksOf(name)).map((l) => l.revoked)).toEqual([true, true]);
      expect((await tv.page.goto(`/tv/${second}`))?.status()).toBe(404);
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-url")).toBeVisible();
      const third = await codeOf(page);
      expect([code, second]).not.toContain(third);
      expect((await linksOf(name)).at(-1)).toEqual({ code: third, scoring_qr: true, revoked: false });
      await expect(page.getByTestId("qm-tv-scoring")).toBeChecked();
    } finally {
      await tv.close();
      await guest.close();
    }
  });

  test("a long name, an emoji name and an RTL name draw on the TV inside the board in at most two lines with no scroll either way, and the sheet holds them without page scroll", async ({ browser }, info) => {
    test.setTimeout(180_000);
    const baseURL = info.project.use.baseURL;
    const name = `e2e tv odd ${TAG}-${Math.random().toString(36).slice(2, 7)}`;
    // The setup form's bound is 60 UTF-16 units: the widest legal name, 30 astral emoji (60 units), and an RTL one.
    const long = "W".repeat(60);
    const emoji = "😀".repeat(30);
    const guest = await browser.newContext({ storageState: await consentedAnonymousState(), baseURL });
    const tv = await asATv(browser);
    try {
      const page = await guest.newPage();
      await createAsGuest(page, name, [long, emoji]);
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-url")).toBeVisible();
      const code = await codeOf(page);
      await expectNoHorizontalScroll(page);
      // The sheet's own boxes stay inside the page.
      const overflow = await page.getByTestId("qm-tv-panel").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow, "the sheet does not scroll sideways").toBeLessThanOrEqual(0);

      const res = await tv.page.goto(`/tv/${code}`);
      expect(res?.status()).toBe(200);
      await expect(tv.page.getByTestId("tv-board")).toHaveAttribute("data-state", "upnext");
      await expectNoHorizontalScroll(tv.page);
      // Nothing of the TV's board is wider than its screen.
      const wide = await tv.page.getByTestId("tv-screen").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(wide, "the TV does not scroll sideways").toBeLessThanOrEqual(0);
      // ...nor taller: the 60-W name and the 30 emoji each sit inside the board, in at most two lines.
      await expectNamesInsideBoard(tv.page);

      // The RTL name: a second quick match, same checks.
      const rtlName = `e2e tv rtl ${TAG}-${Math.random().toString(36).slice(2, 7)}`;
      const other = await guest.newPage();
      await createAsGuest(other, rtlName, ["فريق النسور الذهبية", "نادي الصقور"]);
      await other.getByTestId("qm-tv-toggle").click();
      await expect(other.getByTestId("qm-tv-url")).toBeVisible();
      const rtlCode = await codeOf(other);
      await expectNoHorizontalScroll(other);
      const rtl = await tv.page.goto(`/tv/${rtlCode}`);
      expect(rtl?.status()).toBe(200);
      await expect(tv.page.getByTestId("tv-board")).toHaveAttribute("data-state", "upnext");
      await expectNoHorizontalScroll(tv.page);
      await expectNamesInsideBoard(tv.page);
    } finally {
      await tv.close();
      await guest.close();
    }
  });

  // Task 10b (owner 2026-12-07): the phone that scanned the screen wins the match with a wrong last point and its link dies with the
  // result. The person who set the match up takes it back from their own home, the way they would: the match's ⋯, Edit result. The
  // node suites prove the offer and the gate; only a browser shows the button on the page they land on, and the pad that comes back.
  test("a wrong winning point from the screen's scan: the setter voids it from Edit result, the match reopens and they record it again", async ({ browser }, info) => {
    test.setTimeout(240_000 + HOLD_MS * 4);
    const baseURL = info.project.use.baseURL;
    const name = `e2e tv undo ${TAG}-${Math.random().toString(36).slice(2, 7)}`;
    const guest = await browser.newContext({ storageState: await consentedAnonymousState(), baseURL });
    const phone = await browser.newContext({ storageState: await consentedAnonymousState(), baseURL, viewport: { width: 390, height: 844 } });
    try {
      const page = await guest.newPage();
      const home = await createAsGuest(page, name);
      await page.getByTestId("qm-tv-toggle").click();
      await expect(page.getByTestId("qm-tv-url")).toBeVisible();
      const code = await codeOf(page);

      // What the screen's QR holds, from the screen's own poll.
      const poll = (await (await phone.request.get(`/api/tv/${code}/view`)).json()) as {
        data: { scoring: { fixtureId: string; path: string } | null };
      };
      expect(poll.data.scoring, "premise: the screen offers a scoring link").not.toBeNull();
      const { fixtureId, path } = poll.data.scoring!;
      const secret = path.replace(/^\/score\//, "");

      // Every rally but the last, sent as the scanned link (tapping them all is the pad specs' job). The count is the engine's.
      const [match] = await withDb(
        (sql) => sql<{ home: string; away: string; variant: string }[]>`
          select f.home_entrant_id as home, f.away_entrant_id as away, d.variant_key as variant
            from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`,
      );
      const mod = builtinModules.find((m) => m.key === "badminton");
      expect(mod, "premise: the engine ships badminton").toBeDefined();
      const rules = mod!.configSchema.parse({ ...mod!.variants[match!.variant], ...stageDefaultsFor(mod!, "league", match!.variant) }) as {
        bestOf: number;
        setTo: number;
        finalSetTo: number;
      };
      const games = Math.ceil(rules.bestOf / 2);
      const points = Array.from({ length: games }, (_, i) => (i === rules.bestOf - 1 ? rules.finalSetTo : rules.setTo)).reduce((n, t) => n + t, 0);
      expect(points, "premise: a match of many points").toBeGreaterThan(5);
      let seq = 0;
      const send = async (type: string, payload: unknown) => {
        const res = await phone.request.post(`/api/v1/fixtures/${fixtureId}/events`, {
          headers: { authorization: `Bearer ${secret}` },
          data: { expected_seq: seq, type, payload },
        });
        expect(res.status(), await res.text()).toBe(201);
        seq = ((await res.json()) as { data: { seq: number } }).data.seq;
        await page.waitForTimeout(EVENT_PACE_MS);
      };
      await send("core.start", {});
      for (let i = 0; i < points - 1; i++) await send("badminton.rally", { wonBy: match!.home });

      // The wrong winning point, tapped on the scanned phone. Its link is spent: nothing left to undo there.
      const scanner = await phone.newPage();
      await scanner.goto(path);
      await phoneHalf(scanner, "home").click();
      await expect(scanner.getByTestId("scan-dead-link")).toBeVisible({ timeout: HOLD_MS + 30_000 });
      await expect(scanner.getByTestId("device-void-mine")).toHaveCount(0);

      // The setter, the natural way: their home, the match's ⋯, Edit result.
      await page.goto(`/q/${home}`);
      const row = page.getByTestId("qm-match").filter({ has: page.getByTestId("qm-edit-result") }).first();
      await expect(async () => {
        await row.getByTestId("qm-row-menu-toggle").click();
        await expect(row.getByTestId("qm-edit-result")).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: NAV_MS });
      await row.getByTestId("qm-edit-result").click();
      await page.waitForURL(/\/score\/dl_/, { timeout: NAV_MS });
      await expect(page.getByText(en("device.quickMatch.resultSavedScreen")), "says whose entry to take back").toBeVisible({ timeout: NAV_MS });
      const undo = page.getByTestId("device-void-mine");
      await expect(undo).toHaveCount(1);
      await expect(undo).toContainText(en("device.undoScreen"));
      await expectNoHorizontalScroll(page);
      await undo.click();

      // Reopened: the decided line is gone, the pad is back and takes the point the other way.
      const away = page.locator('[data-role="pad-v3"] button[data-role="v3-scorebug-half"][data-side="away"]');
      await expect(away).toBeVisible({ timeout: HOLD_MS + 30_000 });
      await expect(page.getByText(en("device.quickMatch.resultSavedScreen"))).toHaveCount(0);
      await away.click();
      await expect
        .poll(
          () =>
            withDb(
              (sql) => sql<{ won_by: string; own: boolean }[]>`
                select e.payload->>'wonBy' as won_by, (l.tv_link_id is null) as own
                  from score_events e join device_links l on l.id = e.device_link_id
                 where e.fixture_id = ${fixtureId} order by e.seq desc limit 1`,
            ),
          { timeout: HOLD_MS + 30_000 },
        )
        .toEqual([{ won_by: match!.away, own: true }]);
      const [after] = await withDb((sql) => sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`);
      expect(after!.status, "reopened and in play").toBe("in_play");
    } finally {
      await phone.close();
      await guest.close();
    }
  });
});
