// What the specs of the phone pad share (phone-pad-cricket, -badminton, -football): the courtside phone, the ledger, and what must be
// true of the pad whatever the sport. How to get at a control is e2e/helpers/phone-pad.ts. Not a spec, as _shared.ts here is not.
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { apiJson } from "../helpers";
import { keyBoxes, phoneGuardGone, phoneKeys, type KeyBox } from "../helpers/phone-pad";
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

/** Open the match's courtside link on a phone of its own: signed out, touch, and the size asked for. Closed by the test's end. */
export async function courtside(browser: Browser, request: APIRequestContext, fixtureId: string, size = viewport()): Promise<Page> {
  const link = await apiJson<{ secret: string }>(request, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: "Court 1" });
  expect(link.status, JSON.stringify(link.error)).toBeLessThan(300);
  const phone = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, storageState: { cookies: [], origins: [] } });
  closeAfterTest(() => phone.close());
  const page = await phone.newPage();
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
