// What the phone pad gives up as the screen gets shorter. The order and the sizes are the design's (2026-12-21 phone pad spec,
// section 7 "Heights"): the keys come in the mockup's three sizes, and a board too tall for its size gives up its gaps, a line, the
// strip's label, the large score, the strip and the last-tap line, in that order.
import { describe, expect, it } from "vitest";
import { fitBoard, missingKeys, type BoardFit } from "../fit-board";

/** The mockup's keys (`pad.html`, `--run`, `--ext`, `--act`, `--big`), and where each size starts. */
const TALL = { run: 80, extra: 54, action: 62, figure: 50 };
const MIDDLE = { run: 64, extra: 48, action: 56, figure: 42 };
const SHORT = { run: 54, extra: 44, action: 48, figure: 38 };
const TALL_FROM = 740;
const SHORT_TO = 540;
const KEY_FLOOR = 44;

/** One row per thing the board gives up, in the spec's order. */
const GIVES_UP: readonly [name: string, gone: (fit: BoardFit) => boolean][] = [
  ["gap", (fit) => fit.gap < 8],
  ["joined lines", (fit) => fit.linesJoined],
  ["strip label", (fit) => fit.strip !== "full"],
  ["large score", (fit) => fit.compact],
  ["strip", (fit) => fit.strip === "off"],
  ["last-tap line", (fit) => !fit.last],
  ["keys", ({ keys }) => keys.run < SHORT.run || keys.action < SHORT.action],
];
const HEIGHTS = Array.from({ length: 900 - 400 + 1 }, (_, i) => 900 - i);
const tappable = ({ keys }: BoardFit) => [keys.run, keys.extra, keys.action];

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
      for (const [index, at] of heights.entries()) expect(gone[index], `${height}: ${GIVES_UP[index]![0]} does not come back`).toBe(height <= at);
      checked++;
    }
    expect(checked).toBe(501);
  });

  it("the keys are the mockup's three sizes, by height alone", () => {
    const sized = { tall: 0, middle: 0, short: 0 };
    for (const height of HEIGHTS.filter((at) => at >= 460)) {
      const size = height >= TALL_FROM ? "tall" : height > SHORT_TO ? "middle" : "short";
      expect(fitBoard(height).keys, `${height}`).toEqual({ tall: TALL, middle: MIDDLE, short: SHORT }[size]);
      sized[size]++;
    }
    expect(sized).toEqual({ tall: 161, middle: 199, short: 81 });
  });

  it("at 664 nothing is given up; at 568 the strip and the last-tap line are both still there", () => {
    const fit = fitBoard(664);
    expect(GIVES_UP.filter(([, gone]) => gone(fit)).map(([name]) => name)).toEqual([]);
    expect(fitBoard(568)).toMatchObject({ strip: "row", last: true });
  });

  it("at no height is a key smaller than 44", () => {
    const smallest = Math.min(...HEIGHTS.flatMap((height) => tappable(fitBoard(height))));
    expect(smallest).toBe(KEY_FLOOR);
  });

  it("rows a board does not have count as room: the full block has none to give, one key and Undo have most of it", () => {
    const row = (height: "run" | "extra" | "action") => ({ height });
    expect(missingKeys([row("run"), row("run"), row("extra"), row("action")])).toBe(0);
    expect(missingKeys([row("run"), row("action")])).toBeGreaterThanOrEqual(SHORT.run + SHORT.extra);
  });
});
