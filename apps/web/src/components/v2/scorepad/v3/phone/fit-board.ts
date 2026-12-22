"use client";

// What the innings board and the keys under it look like at each screen height. A phone in a browser is short: 664px for a 390
// wide one, 460 for the smallest. The keys come in three sizes, by height alone. A board that does not fit over its keys gives
// things up in a fixed order, and only as far as it must: the boxes, the previous over, the button in the bowler's row, then the
// gaps, the lines joined, the strip's label, the large score, the strip, the last-tap line. Each step takes away less of what the
// scorer needs than the next.
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { PhoneRow } from "./types";

export interface BoardFit {
  /** The boxes under the balls. */
  facts: boolean;
  /** The over before this one. */
  previous: boolean;
  /** A row tall enough for its button. */
  action: boolean;
  gap: 4 | 6 | 8;
  linesJoined: boolean;
  /** `row`: smaller balls and no label, with a notice beside them. */
  strip: "full" | "row" | "off";
  compact: boolean;
  last: boolean;
  /** Between the keys. The board's own gap, unless the board has made room for a tall last-tap line: the keys stay where they are. */
  keyGap: Rung["gap"];
  /** `figure` is the size of the number on a run key. */
  keys: { run: number; extra: number; action: number; figure: number };
}

/** Height in px of each part, as the classes in innings-board.tsx, phone-pad.tsx and phone-shell.tsx draw them. */
const BAR = 48;
const BOARD_TOP = 4;
const SCORE = { full: 22 + 67, compact: 20 + 48 };
const LINE = 20;
const PEOPLE = { full: 3 * 25, compact: 3 * 24 };
/** What a row with a button is taller than one without. */
const ACTION = 36 - 25;
/** `full` holds a notice of two lines as well: it takes the second from the balls. Off, the strip leaves the height of a line of
 *  notice, which can still come. */
const STRIP: Record<BoardFit["strip"], number> = { full: 20 + 40, row: 32, off: 16 };
const PREVIOUS = 20 + 32;
const FACTS = 54;
const LAST = 44;
const KEYS_PADDING = 4 + 8;

type Keys = BoardFit["keys"];
const TALL: Keys = { run: 80, extra: 54, action: 62, figure: 50 };
const MIDDLE: Keys = { run: 64, extra: 48, action: 56, figure: 42 };
const SHORT: Keys = { run: 54, extra: 44, action: 48, figure: 38 };
const keysAt = (height: number) => (height >= 740 ? TALL : height > 540 ? MIDDLE : SHORT);
const KEY_MIN = 44;
/** The rows of a full set of keys. */
const FULL_ROWS: readonly PhoneRow["height"][] = ["run", "run", "extra", "action"];
const keysHeight = (keys: Keys, rows: readonly PhoneRow["height"][], gap: number) => rows.reduce((sum, row) => sum + keys[row], 0) + Math.max(0, rows.length - 1) * gap;

type Rung = Omit<BoardFit, "keys" | "keyGap">;
const AS_DESIGNED: Rung = { facts: false, previous: false, action: false, gap: 8, linesJoined: false, strip: "full", compact: false, last: true };
const WITH_ACTION: Rung = { ...AS_DESIGNED, action: true };
const WITH_PREVIOUS: Rung = { ...WITH_ACTION, previous: true };
const JOINED: Rung = { ...AS_DESIGNED, gap: 6, linesJoined: true };
const NO_STRIP: Rung = { ...AS_DESIGNED, gap: 4, linesJoined: true, strip: "off", compact: true };
const SMALLEST: Rung = { ...NO_STRIP, last: false };
const RUNGS: readonly Rung[] = [
  { ...WITH_PREVIOUS, facts: true },
  WITH_PREVIOUS,
  WITH_ACTION,
  AS_DESIGNED,
  { ...AS_DESIGNED, gap: 6 },
  JOINED,
  { ...JOINED, strip: "row" },
  { ...JOINED, strip: "row", compact: true },
  NO_STRIP,
  SMALLEST,
];

function needs({ facts, previous, action, gap, linesJoined, strip, compact, last }: Rung, keys: Keys, keyGap = gap): number {
  const size = compact ? "compact" : "full";
  const detail = (previous ? gap + PREVIOUS : 0) + (facts ? gap + FACTS : 0);
  const board = BOARD_TOP + SCORE[size] + (linesJoined ? 1 : 2) * LINE + gap + PEOPLE[size] + (action ? ACTION : 0) + gap + STRIP[strip] + detail;
  return BAR + board + (last ? LAST : 0) + keysHeight(keys, FULL_ROWS, keyGap) + KEYS_PADDING;
}

/** The height that holds the board without its detail, with no room to spare: what is drawn until the screen has been measured. */
export const DESIGN_HEIGHT = needs(AS_DESIGNED, MIDDLE);

/** `height` is the pad's, from the top of the bar to the bottom of the keys, without the phone's own safe areas. `beyond` is what the
 *  last-tap line takes above its own height, for a refusal of several lines. It comes and goes, so only the board makes room for it. */
export function fitBoard(height: number, beyond = 0): BoardFit {
  const keys = keysAt(height);
  // Smaller keys make room again: for a strip under the middle size, for the previous over under the tall one. It stays away, or it
  // would come back on a screen shorter than one without it.
  const rungs = keys === SHORT ? [NO_STRIP, SMALLEST] : keys === MIDDLE ? RUNGS.filter(({ previous }) => !previous) : RUNGS;
  const rung = rungs.find((candidate) => needs(candidate, keys) <= height) ?? SMALLEST;
  const missing = needs(rung, keys) - height;
  const keyGap = rung.gap;
  if (missing <= 0) {
    if (beyond === 0) return { ...rung, keyGap, keys };
    // On from what is given up already. The line is there whatever the height, so the smallest board is the one that still counts it.
    const beside = rungs.slice(rungs.indexOf(rung)).find((candidate) => candidate.last && needs(candidate, keys, keyGap) + beyond <= height) ?? NO_STRIP;
    return { ...beside, keyGap, keys };
  }
  // Too short even with everything given up: the keys shrink together, each reaching the floor at the same height.
  const canGive = FULL_ROWS.reduce((sum, row) => sum + keys[row] - KEY_MIN, 0);
  const share = Math.min(1, missing / canGive);
  const shrunk = (full: number) => Math.floor(full - (full - KEY_MIN) * share);
  return { ...rung, keyGap, keys: { ...keys, run: shrunk(keys.run), extra: shrunk(keys.extra), action: shrunk(keys.action) } };
}

/** The room a board with fewer rows of keys has over a full set of them: a pad with one big key gives nothing up at 460. Counted
 *  with the smallest keys and gaps, so it is never more than there is. */
export function missingKeys(rows: readonly { height: PhoneRow["height"] }[]): number {
  return Math.max(0, keysHeight(SHORT, FULL_ROWS, SMALLEST.gap) - keysHeight(SHORT, rows.map(({ height }) => height), SMALLEST.gap));
}

/** The variables phone-pad.tsx sizes its keys by. */
export function keyVariables({ keyGap, keys }: BoardFit): CSSProperties {
  return {
    "--phone-key-run": `${keys.run}px`,
    "--phone-key-extra": `${keys.extra}px`,
    "--phone-key-action": `${keys.action}px`,
    "--phone-key-figure": `${keys.figure}px`,
    "--phone-key-gap": `${keyGap}px`,
  } as CSSProperties;
}

/**
 * The height to fit, read off `probe`: an empty box that fills everything under the bar except the bottom safe area. Whatever
 * else shares that space with the board is taken off: `above`, over it (corrected rules, a clock), and `result`, under it. Null
 * until measured; the first reading is in a layout effect, so it is on screen from the first paint and nothing jumps. `beyond` is what
 * the last-tap line is taller than its 44px. The height of that line depends on its words and the width, never on the fit.
 */
export function useUsableHeight(has: { above: boolean; result: boolean; refusal: string | null }): {
  height: number | null;
  beyond: number;
  probe: RefObject<HTMLDivElement | null>;
  above: RefObject<HTMLDivElement | null>;
  result: RefObject<HTMLParagraphElement | null>;
  last: RefObject<HTMLDivElement | null>;
} {
  const probe = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const last = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [beyond, setBeyond] = useState(0);
  useLayoutEffect(() => {
    const box = probe.current;
    if (box === null) return;
    const others = [has.above ? above.current : null, has.result ? result.current : null].filter((part) => part !== null);
    const line = last.current;
    const measure = () => {
      setHeight(BAR + Math.floor(box.getBoundingClientRect().height) - others.reduce((sum, part) => sum + part.offsetHeight, 0));
      setBeyond(Math.max(0, (line?.offsetHeight ?? 0) - LAST));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    for (const part of line === null ? others : [...others, line]) watch.observe(part);
    return () => watch.disconnect();
    // `has.refusal`: a new one is measured before it is painted.
  }, [has.above, has.result, has.refusal]);
  return { height, beyond, probe, above, result, last };
}
