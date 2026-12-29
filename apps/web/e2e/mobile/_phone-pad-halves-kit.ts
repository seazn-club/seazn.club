// What the specs of a phone board of two halves share (phone-pad-badminton, -tennis): the board, where its parts are, and that a finger reaches them.
// What must be true of any phone pad is in _phone-pad-kit.ts. Not a spec.
import { expect, type Locator, type Page } from "@playwright/test";
import { phoneGuardGone, phonePad, type KeyBox } from "../helpers/phone-pad";
import { expectNoScroll } from "./_phone-pad-kit";

export const board = (page: Page): Locator => phonePad(page).locator('[data-role="phone-board"]');

/** What stands on a half and may not run over its edges. A sport's half has some of them. */
const FIGURES = ["points", "period", "serving", "server", "count", "call", "final-box"].map((part) => `[data-role="phone-${part}"]`).join(", ");

/** Where both halves, Undo and the row of keys are. The keys in the row share its width, so they are wider while one is away. */
export const boxes = (page: Page): Promise<KeyBox[]> =>
  phonePad(page)
    .locator('[data-half], [data-role="phone-last"] [data-key], [data-role="phone-key-row"]')
    .evaluateAll((all) =>
      all.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { id: el.getAttribute("data-half") ?? el.getAttribute("data-key") ?? "row", x, y, width, height };
      }),
    );

/** Nine taps a side, near every edge and in the middle, would all give that side the point; and every key is a finger wide and high. */
export async function expectInReach(page: Page, where: string, keys: readonly string[]): Promise<number> {
  await phoneGuardGone(page);
  const found = await phonePad(page)
    .locator('[data-half], [data-role="phone-last"] [data-key], [data-role="phone-keys"] [data-key]')
    .evaluateAll((all) =>
      all.map((el) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        const xs = [left + 12, (left + right) / 2, right - 12];
        const ys = [top + 8, (top + bottom) / 2, bottom - 8];
        const missed = ys.flatMap((y) => xs.filter((x) => document.elementFromPoint(x, y)?.closest("button") !== el));
        return { id: el.getAttribute("data-half") ?? el.getAttribute("data-key"), small: width < 44 || height < 44, missed: missed.length };
      }),
    );
  expect(found.map(({ id }) => id), where).toEqual(["home", "away", "undo", ...keys]);
  expect(found.filter(({ small, missed }) => small || missed > 0), where).toEqual([]);
  return found.length * 9;
}

/** The board and the keys are all on the screen at once: nothing in the pad scrolls, and nothing is past an edge. */
export async function expectFits(page: Page, where: string): Promise<void> {
  await expectNoScroll(page, where);
  const at = await board(page).evaluate((el, figures) => {
    const pad = el.closest('[data-role="phone-pad"]')!;
    const frame = el.parentElement!;
    const outside = [...pad.querySelectorAll("[data-half], [data-half] *, [data-key], [data-role='phone-result']")].filter((part) => {
      const r = part.getBoundingClientRect();
      if (r.width === 0 || part.classList.contains("sr-only")) return false;
      return r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5;
    });
    // A half is a box with its own edges: its figures and its games may not run over them.
    const over = [...pad.querySelectorAll<HTMLElement>("[data-half]")].flatMap((it) => {
      const box = it.getBoundingClientRect();
      return [...it.querySelectorAll(figures)]
        .filter((part) => { const r = part.getBoundingClientRect(); return r.left < box.left || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5; })
        .map((part) => part.getAttribute("data-role"));
    });
    return { scrolls: frame.scrollHeight - frame.clientHeight, outside: outside.map((part) => part.outerHTML.slice(0, 80)), over };
  }, FIGURES);
  expect(at, where).toEqual({ scrolls: 0, outside: [], over: [] });
}
