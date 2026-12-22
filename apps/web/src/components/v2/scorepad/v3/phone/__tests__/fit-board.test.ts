// What the phone pad gives up as the screen gets shorter. The order and the sizes are the design's (2026-12-21 phone pad spec,
// section 7 "Heights"): gaps, joined lines, the over strip, a smaller score, the last-tap line, and only then the keys.
import { describe, expect, it } from "vitest";
import { fitBoard, missingKeys, type BoardFit } from "../fit-board";

/** The spec's heights with nothing given up, and the floor no key goes under. */
const FULL_KEYS = { run: 64, extra: 48, action: 56 };
const KEY_FLOOR = 44;
const TALLEST_RUN = 80;

/** One row per thing the board gives up, in the spec's order. */
const GIVES_UP: readonly [name: string, gone: (fit: BoardFit) => boolean][] = [
  ["gap", (fit) => fit.gap < 8],
  ["joined lines", (fit) => fit.linesJoined],
  ["strip", (fit) => !fit.strip],
  ["compact score", (fit) => fit.compact],
  ["last-tap line", (fit) => !fit.last],
  ["keys", ({ keys }) => keys.run < FULL_KEYS.run || keys.extra < FULL_KEYS.extra || keys.action < FULL_KEYS.action],
];
const HEIGHTS = Array.from({ length: 900 - 400 + 1 }, (_, i) => 900 - i);

describe("fitBoard", () => {
  it("gives things up in the spec's order as the height falls, one after another", () => {
    const firstGone = GIVES_UP.map(([name, gone]) => ({ name, at: HEIGHTS.find((height) => gone(fitBoard(height))) }));
    for (const { name, at } of firstGone) expect(at, `${name} is given up somewhere in the sweep`).toBeDefined();
    const heights = firstGone.map(({ at }) => at!);
    expect(heights, "each goes at a lower height than the one before it").toEqual([...new Set(heights)].sort((a, b) => b - a));
    let checked = 0;
    for (const height of HEIGHTS) {
      const gone = GIVES_UP.map(([, test]) => test(fitBoard(height)));
      expect(gone, `${height}: nothing is given up while something earlier in the order is kept`).toEqual([...gone].sort((a, b) => Number(b) - Number(a)));
      checked++;
    }
    expect(checked).toBe(501);
  });

  it("at 664 nothing is given up", () => {
    const fit = fitBoard(664);
    expect(GIVES_UP.filter(([, gone]) => gone(fit)).map(([name]) => name)).toEqual([]);
  });

  it("at 460 every key is at least 44, and at no height is one smaller", () => {
    expect(Math.min(...Object.values(fitBoard(460).keys))).toBeGreaterThanOrEqual(KEY_FLOOR);
    const smallest = Math.min(...HEIGHTS.flatMap((height) => Object.values(fitBoard(height).keys)));
    expect(smallest).toBe(KEY_FLOOR);
  });

  it("spare height grows the run keys, to at most 80, and no other key", () => {
    const runs = HEIGHTS.map((height) => fitBoard(height).keys.run);
    expect(Math.max(...runs)).toBe(TALLEST_RUN);
    expect(fitBoard(844).keys).toEqual({ ...FULL_KEYS, run: TALLEST_RUN });
    expect(runs, "never taller on a shorter screen").toEqual([...runs].sort((a, b) => b - a));
  });

  it("rows a board does not have count as room: the full block has none to give, one key and Undo have most of it", () => {
    const row = (height: "run" | "extra" | "action") => ({ height });
    expect(missingKeys([row("run"), row("run"), row("extra"), row("action")])).toBe(0);
    expect(missingKeys([row("run"), row("action")])).toBeGreaterThanOrEqual(FULL_KEYS.run + FULL_KEYS.extra);
  });
});
