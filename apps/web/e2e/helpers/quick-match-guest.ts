// A guest and their quick match, for the specs of the camera card (walkthrough/quick-match-stream.spec.ts and
// mobile/quick-match-stream.spec.ts): a browser with no account, a quick match made through the setup form, and the card's own locators.
import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { consentedAnonymousState } from "../scorepad-a11y-kit";
import { NAV_MS } from "./seazn-hosted-clock";

type Vars = Record<string, string | number>;
const dictionary = (file: string): Record<string, string> =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/dictionaries/en/${file}`, import.meta.url)), "utf8")) as Record<string, string>;
const UI = dictionary("ui.json");
const MARKETING = dictionary("marketing.json");
/** An English line with its `{slots}` filled. A missing key or slot throws, rather than reading "undefined". */
function words(dict: Record<string, string>, key: string, vars: Vars): string {
  const text = dict[key];
  if (text === undefined) throw new Error(`the en dictionary has no "${key}"`);
  return text.replace(/\{(\w+)\}/g, (_, slot: string) => {
    if (!Object.hasOwn(vars, slot)) throw new Error(`"${key}" needs {${slot}}`);
    return String(vars[slot]);
  });
}
export const ui = (key: string, vars: Vars = {}): string => words(UI, key, vars);
/** A line that counts: `key.one` or `key.other`. */
export const uiCount = (key: string, count: number, vars: Vars = {}): string =>
  ui(`${key}.${new Intl.PluralRules("en").select(count)}`, { ...vars, count });
const mk = (key: string, vars: Vars = {}): string => words(MARKETING, key, vars);

/** A browser with no session and no cookie, the cookie banner already answered. The stand-in for Cloudflare's playback host answers a page
 *  that says it is one, and Cloudflare's own player script is not fetched: no spec here plays a real video. */
export async function anonymousBrowser(browser: Browser, viewport: { width: number; height: number }): Promise<BrowserContext> {
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), baseURL: test.info().project.use.baseURL, viewport });
  await ctx.route(/^https:\/\/playback\.fake\.invalid\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: '<!doctype html><title>video</title><body style="margin:0;background:#123;color:#fff;font:16px sans-serif;display:grid;place-items:center;height:100vh">fake video</body>',
    }));
  await ctx.route(/^https:\/\/embed\.cloudflarestream\.com\//, (route) => route.abort());
  return ctx;
}

export interface GuestQuickMatch {
  /** `/q/<token>`. The token scores the match: it goes to a browser or a request, never into a message. */
  path: string;
  /** The match up next: with two sides, the only one. */
  fixtureId: string;
}

/** Badminton singles, short games, every pair once, made the way a guest makes it. Leaves the page on the match's home. */
export async function makeQuickMatch(page: Page, name: string, sides: readonly string[]): Promise<GuestQuickMatch> {
  await page.goto("/en/play");
  const form = page.getByTestId("qm-setup-form");
  await expect(form).toBeVisible({ timeout: NAV_MS });
  // Blank sides hold Start disabled once React has the form (the server's own is enabled): typing before that is lost.
  await expect(page.getByTestId("qm-start")).toBeDisabled();
  await form.getByText(ui("sport.badminton"), { exact: true }).click();
  await form.getByText(ui("quickMatch.kind.individual"), { exact: true }).click();
  await form.getByLabel(mk("quickMatch.setup.nameLabel"), { exact: true }).fill(name);
  for (let n = 3; n <= sides.length; n += 1) await form.getByRole("button", { name: mk("quickMatch.setup.addSide") }).click();
  for (const [i, side] of sides.entries()) await form.getByLabel(mk("quickMatch.setup.sideLabel", { n: i + 1 }), { exact: true }).fill(side);
  await form.locator('select[name="variant_key"]').selectOption("short");
  await page.getByTestId("qm-start").click();
  await page.waitForURL(/\/q\/qm_[^/?#]+$/, { timeout: NAV_MS });
  const fixtureId = await page.locator('[data-testid="qm-match"][data-next="true"]').getAttribute("data-fixture-id");
  expect(fixtureId, "the home names the match up next").toBeTruthy();
  return { path: new URL(page.url()).pathname, fixtureId: fixtureId! };
}

/** The camera card. On a server with streaming on it is there; a spec that runs only on such a server must never pass without it. */
export const streamCard = (page: Page): Locator => page.getByTestId("qm-stream");

/** "Share video" on the card, on a phone with a share sheet (a stand-in: a test browser has none). Answers the path it handed over,
 *  `/watch/<code>`. The code plays the video: like the token, it goes to a browser or a request, never into a message. */
export async function sharedVideo(page: Page): Promise<string> {
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: async (sheet: ShareData) => void Object.assign(window, { sharedVideo: sheet }) });
  });
  await page.getByTestId("qm-stream-share").click();
  const sheet = await page.evaluate(() => (window as unknown as { sharedVideo?: ShareData }).sharedVideo ?? null);
  const link = new URL(sheet?.url ?? "", page.url());
  expect(link.origin === new URL(page.url()).origin && /^\/watch\/[A-Za-z0-9_-]{22}$/.test(link.pathname), "the share sheet has the watch link, on this site").toBe(true);
  expect(sheet!.title, "and a title that names nobody").toBe(ui("quickMatch.watch.meta.title"));
  return link.pathname;
}

/** Open the camera card, which starts closed while there is nothing to play. Tapped until it opens: the row is on the page before it works. */
export async function openStreamCard(page: Page): Promise<void> {
  await expect(async () => {
    const row = page.getByTestId("qm-stream-expand");
    if (await row.isVisible()) await row.click({ timeout: 2_000 });
    await expect(page.getByTestId("qm-stream-collapse")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: NAV_MS });
}

/** Tap Live Stream, and return what the QR code on screen says: the text a phone would read off it. */
export async function askForCode(page: Page): Promise<string> {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && /^\/q\/[^/]+\/stream\/[^/]+\/code$/.test(new URL(r.url()).pathname));
  await page.getByTestId("qm-stream-open").click();
  const answer = await answered;
  expect(answer.status(), "the match's stream code").toBe(200);
  await expect(page.getByTestId("qm-stream-qr"), "drawn as a QR code").toBeVisible({ timeout: NAV_MS });
  return ((await answer.json()) as { data: { text: string } }).data.text;
}
