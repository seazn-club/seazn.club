// What the specs of the phone pad share (phone-pad-cricket, -badminton, -football, -hockey, -icehockey): the courtside phone, the ledger, and what
// must be true of the pad whatever the sport. How to get at a control is e2e/helpers/phone-pad.ts. Not a spec, as _shared.ts here is not.
import { expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { apiJson } from "../helpers";
import { keyBoxes, phoneEnter, phoneGuardGone, phoneKeys, phonePad, phoneSheet, type KeyBox } from "../helpers/phone-pad";
import { DOUBLE_TAP_MS } from "../../src/components/v2/scorepad/v3/phone/tap-guard";
import { projectTag, projectViewport } from "./_shared";

export const viewport = () => projectViewport()!;
export const PHONE = () => viewport().width < 768;

/** The shortest screen the pad takes the phone layout on is 440; this one is a small phone with the browser's bars shown. */
export const SHORT = { width: 320, height: 460 };
/** The same for a phone of the size most people have. */
export const MEDIUM_SHORT = { width: 390, height: 664 };

/** What one tap may cost: the pad's own pause after a sheet, the request, and the reads that follow it. A run's budget is counted from
 *  its taps, never a flat number beside them. */
const TAP_MS = DOUBLE_TAP_MS + 2_700;
export const LANDS_MS = 20_000;
export const budget = (taps: number) => Math.max(90_000, 60_000 + taps * TAP_MS);

export interface Entry {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}
export async function ledger(request: APIRequestContext, fixtureId: string): Promise<Entry[]> {
  const read = await apiJson<Entry[]>(request, `/api/v1/fixtures/${fixtureId}/events?since_seq=0`);
  expect(read.status, JSON.stringify(read.error)).toBe(200);
  return read.data!;
}

export async function post(request: APIRequestContext, fixtureId: string, type: string, payload: object): Promise<void> {
  const state = await apiJson<{ last_seq: number }>(request, `/api/v1/fixtures/${fixtureId}/state`);
  const sent = await apiJson(request, `/api/v1/fixtures/${fixtureId}/events`, "POST", { expected_seq: state.data!.last_seq, type, payload });
  expect(sent.status, `${type}: ${JSON.stringify(sent.error)}`).toBeLessThan(300);
}

/** The rules the test's own division was made with. */
export async function rulesOf<T>(request: APIRequestContext, divisionId: string): Promise<T> {
  const division = await apiJson<{ config: T }>(request, `/api/v1/divisions/${divisionId}`);
  expect(division.status, JSON.stringify(division.error)).toBe(200);
  return division.data!.config;
}

const opened: (() => Promise<void>)[] = [];
/** For a context a test opens itself. */
export const closeAfterTest = (close: () => Promise<void>): void => void opened.push(close);
/** Every spec that uses this file gives it to its `test.afterEach`. */
export async function closeOpened(): Promise<void> {
  for (const close of opened.splice(0)) await close();
}

/** A new screen of the pad takes no tap for `DOUBLE_TAP_MS`, and nobody has read it by then. Playwright's own look at what lies over a key can miss
 *  the glass, so every tap waits for it. The tests of a double tap use `touchscreen.tap`, which waits for nothing. */
export const tapsWaitForTheGlass = (page: Page): Promise<void> => page.addLocatorHandler(page.locator('[data-role="phone-tap-guard"]').first(), async () => {});

/** Open the match's courtside link on a phone of its own: signed out, touch, and the size asked for. Closed by the test's end. */
export async function courtside(browser: Browser, request: APIRequestContext, fixtureId: string, size = viewport()): Promise<Page> {
  const link = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: "Court 1" });
  expect(link.status, JSON.stringify(link.error)).toBeLessThan(300);
  const phone = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
  closeAfterTest(() => phone.close());
  const page = await phone.newPage();
  await tapsWaitForTheGlass(page);
  await page.goto(`/score/${link.data!.secret}`, { waitUntil: "load" });
  return page;
}

/** On a courtside link the page is the pad and nothing else: it cannot be scrolled down or sideways. The organiser's page lies behind
 *  the pad, as tall as ever, so there it is only held to its width. */
export async function expectNoScroll(page: Page, where: string): Promise<void> {
  const at = await page.evaluate(() => ({
    tall: document.documentElement.scrollHeight - window.innerHeight,
    wide: document.documentElement.scrollWidth - window.innerWidth,
    width: window.innerWidth,
  }));
  const tall = page.url().includes("/score/") ? 0 : at.tall;
  expect(at, where).toEqual({ tall, wide: 0, width: page.viewportSize()!.width });
}

/** Every key is a finger wide and high, and a tap in its middle meets the key and not something over it. */
export async function expectKeysInReach(page: Page, where: string): Promise<number> {
  await phoneGuardGone(page);
  const keys = await phoneKeys(page)
    .locator("[data-key]")
    .evaluateAll((all) =>
      all.map((key) => {
        const { x, y, width, height } = key.getBoundingClientRect();
        const met = document.elementFromPoint(x + width / 2, y + height / 2);
        return { id: key.getAttribute("data-key"), small: width < 44 || height < 44, missed: met === null || !(met === key || key.contains(met)) };
      }),
    );
  expect(keys.length, `${where}: there are keys`).toBeGreaterThan(0);
  expect(keys.filter(({ small, missed }) => small || missed), where).toEqual([]);
  return keys.length;
}

/** Remembers where the keys were first, and holds them to it at every later look. `read`: what else counts as one. */
export function keysThatStay(page: Page, read: (page: Page) => Promise<KeyBox[]> = keyBoxes) {
  let first: KeyBox[] | null = null;
  let looks = 0;
  let comparisons = 0;
  const moved: string[] = [];
  return {
    async look(when: string): Promise<void> {
      const now = await read(page);
      looks++;
      first ??= now;
      expect(now.map(({ id }) => id), `${when}: the same keys in the same order`).toEqual(first.map(({ id }) => id));
      for (const [index, box] of now.entries()) {
        for (const side of ["x", "y", "width", "height"] as const) {
          comparisons++;
          const by = box[side] - first[index]![side];
          if (Math.abs(by) > 0.5) moved.push(`${when}: ${box.id} ${side} by ${by.toFixed(1)}px`);
        }
      }
    },
    verdict(where: string): void {
      console.log(`[phone-pad ${projectTag()} ${where}] ${looks} looks at the keys, ${comparisons} comparisons, ${moved.length} moved`);
      expect(comparisons, "rig: something was compared").toBeGreaterThan(0);
      expect(moved).toEqual([]);
    },
  };
}

// A board with a clock and a column for each team (football, field hockey).

export type Side = "home" | "away";
export const SIDES: readonly Side[] = ["home", "away"];

/** The sizes of the projects `mobile-320` and `mobile-14`. The pad goes by the window it is in, and by nothing else of a project. */
export const NARROW = { width: 320, height: 568 };
export const COMMON = { width: 390, height: 844 };
export const named = ({ width, height }: { width: number; height: number }) => `${width}x${height}`;

export const at = (period: string, elapsed: number) => ({ period, elapsed });

export const board = (page: Page): Locator => phonePad(page).locator('[data-role="phone-board"]');
export const key = (page: Page, id: string): Locator => phonePad(page).locator(`[data-key="${id}"]`);
export const column = (page: Page, side: Side): Locator => phonePad(page).locator(`[data-role="phone-column"][data-side="${side}"]`);
export const score = (page: Page, side: Side): Locator => column(page, side).locator('[data-role="phone-score"]');
export const digits = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-digits"]');
export const clockWords = (page: Page): Locator => phonePad(page).locator('[data-role="phone-clock-words"]');
export const result = (page: Page): Locator => phonePad(page).locator('[data-role="phone-result"]');
/** The question that opens by itself after a goal or a card, and its answers. */
export const asked = (page: Page): Locator => phoneSheet(page).locator('[data-role="phone-follow-up"]');
export const answer = (page: Page, id: string): Locator => asked(page).locator(`[data-answer="${id}"]`);
export const answers = (page: Page): Promise<string[]> => asked(page).locator("[data-answer]").evaluateAll((all) => all.map((el) => el.getAttribute("data-answer")!));
export const kickRow = (page: Page, side: Side): Locator => phonePad(page).locator(`[data-role="phone-kick-row"][data-side="${side}"]`);
export const marksOf = (page: Page, side: Side): Promise<string[]> => kickRow(page, side).locator("[data-mark]").evaluateAll((all) => all.map((el) => el.getAttribute("data-mark")!));

/** What still counts: neither a taking back nor what one took back. */
export function standing(entries: readonly Entry[]): Entry[] {
  const gone = new Set(entries.filter(({ type }) => type === "core.void").map(({ payload }) => payload.event_id));
  return entries.filter(({ id, type }) => type !== "core.void" && !gone.has(id));
}
export const ofType = (entries: readonly Entry[], type: string) => entries.filter((entry) => entry.type === type).map(({ payload }) => payload);
export const withoutTime = (payload: Entry["payload"]) => Object.fromEntries(Object.entries(payload).filter(([field]) => field !== "at"));

export const BAR = ["phone-back", "phone-details", "phone-activity"];
/** Not a key of the sheet that is open: a question has a More of its own. */
export const CONTROLS = ["[data-key]", ...BAR.map((role) => `[data-role="${role}"]`)].map((what) => `${what}:not([data-role="phone-sheet"] *)`).join(", ");

/** Every key, and the three buttons of the bar. */
export const boxes = (page: Page): Promise<KeyBox[]> =>
  phonePad(page)
    .locator(CONTROLS)
    .evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { id: el.getAttribute("data-key") ?? el.getAttribute("data-role")!, x, y, width, height };
      }),
    );

/** Which controls there are, that each is a finger wide and high, and that nine taps on it, near every edge and in the middle, all meet it. */
export async function expectInReach(page: Page, where: string, ids: readonly string[]): Promise<number> {
  await phoneGuardGone(page);
  const found = await phonePad(page)
    .locator(CONTROLS)
    .evaluateAll((all) =>
      all.map((el) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        const xs = [left + 12, (left + right) / 2, right - 12];
        const ys = [top + 8, (top + bottom) / 2, bottom - 8];
        const missed = ys.flatMap((y) => xs.filter((x) => document.elementFromPoint(x, y)?.closest("button") !== el));
        return { id: el.getAttribute("data-key") ?? el.getAttribute("data-role")!, small: width < 44 || height < 44, missed: missed.length };
      }),
    );
  expect(found.map(({ id }) => id), where).toEqual(ids);
  expect(found.filter(({ small, missed }) => small || missed > 0), where).toEqual([]);
  return found.length;
}

/** All of the pad is on the screen at once: nothing in it scrolls, and nothing is past an edge. */
export async function expectFits(page: Page, where: string): Promise<void> {
  await expectNoScroll(page, where);
  const seen = await board(page).evaluate((el) => {
    const pad = el.closest('[data-role="phone-pad"]')!;
    const parts = [...pad.querySelectorAll("[data-key], [data-key] *, [data-role]")];
    const outside = parts.filter((part) => {
      const r = part.getBoundingClientRect();
      if (r.width === 0 || part.classList.contains("sr-only")) return false;
      return r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5;
    });
    const scrolls = [el, el.parentElement!].map((box) => box.scrollHeight - box.clientHeight).filter((more) => more > 1);
    return { parts: parts.length > 0, scrolls, outside: outside.map((part) => part.outerHTML.slice(0, 80)) };
  });
  expect(seen, where).toEqual({ parts: true, scrolls: [], outside: [] });
}

/** What the bar shows of what is not saved yet: the tick or the dot, and the words beside it. A screen reader has words of its own. */
export const saved = (page: Page): Promise<{ tick: number; dot: number; words: string }> =>
  phonePad(page)
    .locator('[data-role="v3-queue-status"]')
    .evaluate((el) => ({ tick: el.querySelectorAll("svg").length, dot: el.querySelectorAll(".rounded-full").length, words: el.querySelector<HTMLElement>(":scope > span:nth-of-type(2)")?.innerText ?? "" }));

export const middle = async (what: Locator): Promise<[number, number]> => {
  const { x, y, width, height } = (await what.boundingBox())!;
  return [x + width / 2, y + height / 2];
};
/** The bounce of a finger: two taps on one spot with nothing between them. Gives the spot. */
export async function doubleTap(page: Page, what: Locator): Promise<[number, number]> {
  await expect(what).toBeEnabled();
  await phoneGuardGone(page);
  const spot = await middle(what);
  await page.touchscreen.tap(...spot);
  await page.touchscreen.tap(...spot);
  return spot;
}
/** What a tap on this spot would meet now: the value `attribute` has there, or null. */
export const lies = (page: Page, [x, y]: [number, number], attribute: string): Promise<string | null> =>
  page.evaluate(([px, py, name]) => document.elementFromPoint(px, py)?.closest(`[${name}]`)?.getAttribute(name) ?? null, [x, y, attribute] as const);

/** The pad of a match that has started, on a phone of its own. A finished match opens on its start screen. */
export async function openPad(browser: Browser, request: APIRequestContext, match: { fixtureId: string }, size = viewport()): Promise<Page> {
  const page = await courtside(browser, request, match.fixtureId, size);
  await onThePad(page);
  return page;
}
export async function onThePad(page: Page): Promise<void> {
  await expect(board(page).or(phoneEnter(page)).first()).toBeVisible({ timeout: 30_000 });
  if ((await phoneEnter(page).count()) > 0) await phoneEnter(page).tap();
  await expect(board(page)).toBeVisible();
  await phoneGuardGone(page);
}
