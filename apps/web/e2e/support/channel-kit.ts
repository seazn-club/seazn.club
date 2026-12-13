// Reading and stepping the hall TV channel in a real browser (hall TV slideshow, Task 9): the one board every old slideshow spec now
// drives. Not a spec (no `.spec.ts` suffix), so no project selects it.
//
// What the old specs knew and the channel does not: a board that rotates one slide at a time under an `h1`, with the whole slide
// list in a prop. The channel is one frame (`tvc-frame`) whose current scene is `tvc-turn` (a leaving scene is kept under the key
// `tvc-turn-out` for 0.6 s, aria-hidden, and must never be counted), and the arrow keys step its turns by hand (the same stepper the
// timer uses). A screen is on air only for a STARTED division: an unstarted one holds (`tvc-holding`), so every spec that wants a table
// or a bracket starts its division first.
//
// A TV is 1920x1080 here and nowhere else (owner, 2026-12-12: no phone width, no 768, no 720p for a TV screen).
import { expect, type Page } from "@playwright/test";

export const TV_VIEWPORT = { width: 1920, height: 1080 } as const;

/** What the scene on air is called: the key of the turn (`{divisionId}:{slide key}`, `live:{fixtureId}`, `holding`). */
export const turnKey = (page: Page): Promise<string | null> => page.getByTestId("tvc-turn").getAttribute("data-turn");

/** The kind of scene on air: champion, table, upnext, bracket, results, live or holding (the frame's own attribute). */
export const sceneKind = (page: Page): Promise<string | null> => page.getByTestId("tvc-frame").getAttribute("data-kind");

/** The channel has hydrated and drawn its first turn. The wall clock is set by an effect, and the key listener is attached by the
 *  same flush, so its presence means the arrow keys work. */
export async function onAir(page: Page): Promise<void> {
  await expect(page.getByTestId("tvc-turn"), "the channel drew a scene").toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId("tvc-clock"), "the channel hydrated (its clock is set by an effect)").toBeAttached({ timeout: 30_000 });
}

/** Step one turn by hand (the arrow key) and wait until the change has settled: a new key and no leaving scene under it. A playlist of
 *  one turn stays on its key, so a miss is no failure here; the caller reads the key it gets. */
export async function nextTurn(page: Page, by: 1 | -1 = 1): Promise<string | null> {
  const before = await turnKey(page);
  await page.keyboard.press(by === 1 ? "ArrowRight" : "ArrowLeft");
  await expect.poll(() => turnKey(page), { timeout: 2_000, intervals: [100] }).not.toBe(before).catch(() => undefined);
  await expect(page.getByTestId("tvc-turn-out")).toHaveCount(0, { timeout: 4_000 });
  return turnKey(page);
}

/** Press ArrowRight until `where` holds on the turn on air, at most `max` presses. True when it held. */
export async function stepUntil(page: Page, where: () => Promise<boolean>, max = 16): Promise<boolean> {
  for (let i = 0; i <= max; i++) {
    if (await where()) return true;
    await nextTurn(page);
  }
  return false;
}

/** Step until a scene of `kind` is on air (see `sceneKind`). True when one is. */
export const stepToScene = (page: Page, kind: string, max = 16): Promise<boolean> => stepUntil(page, async () => (await sceneKind(page)) === kind, max);

/** Every distinct turn of the cycle once, by hand, calling `visit` on each as it stands; stops when a key comes round again. Returns
 *  the keys it saw. (A refresh or the timer may step the screen between two presses: a reader that must see EVERY turn asserts on
 *  what this returns, never on its own idea of the cycle.) */
export async function walkCycle(page: Page, visit: (key: string, kind: string) => Promise<void>, max = 40): Promise<string[]> {
  const seen: string[] = [];
  let key = await turnKey(page);
  for (let i = 0; i < max && key !== null && !seen.includes(key); i++) {
    seen.push(key);
    await visit(key, (await sceneKind(page)) ?? "");
    key = await nextTurn(page);
  }
  return seen;
}

/** A table scene, read as ONE atomic snapshot (the rotation can put a scene change between two locator reads): its header, every
 *  cell's text and whether the cell is PAINTED (computed display, visibility and a box with area, not attachment: the tie-break
 *  columns are in the markup at every width and drawn from a 1536 px stage). */
export interface TableRead {
  /** The scene's title: the stage's name, or a pool's caption. */
  caption: string;
  header: string[];
  headerShown: boolean[];
  /** Each body row's cells in order, keyed by the entrant's name (the second cell). */
  rows: Record<string, { texts: string[]; shown: boolean[] }>;
  /** "2/3" on a long table's page, else null. */
  page: string | null;
  /** The document itself scrolls sideways. */
  pageScrolls: boolean;
}

/** Step the screen until a table scene titled `caption` is on air, and read it. Throws, naming the scenes it passed, when none is within
 *  `timeoutMs`: the old boards' `poll ... ArrowRight` loop, so a missing table fails loudly instead of timing out on a count. */
export async function readTable(page: Page, caption: string, opts: { timeoutMs?: number } = {}): Promise<TableRead> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const passed: string[] = [];
  for (;;) {
    const got = await page.evaluate((wanted) => {
      const turn = document.querySelector('[data-testid="tvc-turn"]');
      const table = turn?.querySelector('[data-testid="tvc-table"]') ?? null;
      const title = (table?.querySelector(".tvc-title")?.textContent ?? "").trim();
      const kind = document.querySelector('[data-testid="tvc-frame"]')?.getAttribute("data-kind") ?? "";
      if (table === null || title !== wanted) return { scene: `${kind}${title === "" ? "" : `: ${title}`}`, read: null };
      const painted = (el: Element) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
      };
      const text = (el: Element) => (el.textContent ?? "").trim();
      const head = [...(table.querySelector('[data-testid="tvc-colhead"]')?.querySelectorAll('[role="columnheader"]') ?? [])];
      const rows: Record<string, { texts: string[]; shown: boolean[] }> = {};
      for (const row of table.querySelectorAll('[data-testid="tvc-row"]')) {
        const cells = [...row.querySelectorAll('[role="cell"]')];
        rows[text(cells[1]!)] = { texts: cells.map(text), shown: cells.map(painted) };
      }
      const de = document.documentElement;
      return {
        scene: title,
        read: {
          caption: title,
          header: head.map(text),
          headerShown: head.map(painted),
          rows,
          page: table.querySelector('[data-testid="slide-page"]')?.textContent?.trim() ?? null,
          pageScrolls: de.scrollWidth > de.clientWidth,
        },
      };
    }, caption);
    if (got.read !== null) return got.read;
    passed.push(got.scene);
    if (Date.now() > deadline) throw new Error(`no table scene titled "${caption}" came on air; the scenes passed: ${passed.join(" | ")}`);
    await nextTurn(page);
  }
}
