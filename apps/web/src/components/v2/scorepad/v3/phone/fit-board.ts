"use client";

// What the innings board and the keys under it look like at each screen height. A phone in a browser is short: 664px for a 390
// wide one, 460 for the smallest. The pad must fit without scrolling, so it gives things up in a fixed order and only as far as
// it must: the gaps, the lines joined, the strip, the big score, the last-tap line, and only then the keys. The order is the
// phone app's board fit: each step takes away less of what the scorer needs than the next.
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { PhoneRow } from "./types";

export interface BoardFit {
  gap: 4 | 8;
  linesJoined: boolean;
  strip: boolean;
  compact: boolean;
  last: boolean;
  keys: { run: number; extra: number; action: number };
}

/** Height in px of each part, as the classes in innings-board.tsx, phone-pad.tsx and phone-shell.tsx draw them. */
const BAR = 48;
const LAST = 48;
const TITLE = 22;
const SCORE = 56;
const SCORE_COMPACT = 40;
const LINE = 20;
const PEOPLE = 3 * 24;
/** The strip's label with the notice beside it. Kept when the strip goes, because a notice can still come. */
const FOOT = 20;
const BALLS = 40;
const BOARD_PADDING = 12;
const KEYS_PADDING = 16;

const KEYS = { run: 64, extra: 48, action: 56 };
const KEY_MIN = 44;
const RUN_MAX = 80;
/** The rows of a full set of keys. */
const FULL_ROWS: readonly PhoneRow["height"][] = ["run", "run", "extra", "action"];
const keysHeight = (rows: readonly PhoneRow["height"][], gap: number) => rows.reduce((sum, row) => sum + KEYS[row], 0) + Math.max(0, rows.length - 1) * gap;

type Rung = Omit<BoardFit, "keys">;
const AS_DESIGNED: Rung = { gap: 8, linesJoined: false, strip: true, compact: false, last: true };
const SMALLEST: Rung = { gap: 4, linesJoined: true, strip: false, compact: true, last: false };
const RUNGS: readonly Rung[] = [
  AS_DESIGNED,
  { ...AS_DESIGNED, gap: 4 },
  { ...AS_DESIGNED, gap: 4, linesJoined: true },
  { ...AS_DESIGNED, gap: 4, linesJoined: true, strip: false },
  { ...SMALLEST, last: true },
  SMALLEST,
];

function needs({ gap, linesJoined, strip, compact, last }: Rung): number {
  const score = TITLE + (compact ? SCORE_COMPACT : SCORE) + (linesJoined ? 1 : 2) * LINE;
  const board = score + gap + PEOPLE + gap + FOOT + (strip ? BALLS : 0) + BOARD_PADDING;
  return BAR + board + (last ? LAST : 0) + keysHeight(FULL_ROWS, gap) + KEYS_PADDING;
}

/** The height that holds everything as designed, with no room to spare: what is drawn until the screen has been measured. */
export const DESIGN_HEIGHT = needs(AS_DESIGNED);

/** `height` is the pad's, from the top of the bar to the bottom of the keys, without the phone's own safe areas. */
export function fitBoard(height: number): BoardFit {
  const rung = RUNGS.find((candidate) => needs(candidate) <= height) ?? SMALLEST;
  const spare = height - needs(rung);
  if (rung === AS_DESIGNED) return { ...rung, keys: { ...KEYS, run: Math.min(RUN_MAX, KEYS.run + Math.floor(spare / 2)) } };
  if (spare >= 0) return { ...rung, keys: KEYS };
  // Too short even with everything given up: the keys shrink together, each reaching the floor at the same height.
  const canGive = FULL_ROWS.reduce((sum, row) => sum + KEYS[row] - KEY_MIN, 0);
  const share = Math.min(1, -spare / canGive);
  const shrunk = (full: number) => Math.floor(full - (full - KEY_MIN) * share);
  return { ...rung, keys: { run: shrunk(KEYS.run), extra: shrunk(KEYS.extra), action: shrunk(KEYS.action) } };
}

/** The room a board with fewer rows of keys has over a full set of them: a pad with one big key gives nothing up at 460. */
export function missingKeys(rows: readonly { height: PhoneRow["height"] }[]): number {
  const gap = 4;
  return Math.max(0, keysHeight(FULL_ROWS, gap) - keysHeight(rows.map(({ height }) => height), gap));
}

/** The variables phone-pad.tsx sizes its keys by. */
export function keyVariables({ gap, keys }: BoardFit): CSSProperties {
  return { "--phone-key-run": `${keys.run}px`, "--phone-key-extra": `${keys.extra}px`, "--phone-key-action": `${keys.action}px`, "--phone-key-gap": `${gap}px` } as CSSProperties;
}

/**
 * The height to fit, read off `probe`: an empty box that fills everything under the bar except the bottom safe area. Whatever
 * else shares that space with the board is taken off: `above`, over it (corrected rules, a clock), and `result`, under it. Null
 * until measured; the first reading is in a layout effect, so it is on screen from the first paint and nothing jumps.
 */
export function useUsableHeight(has: { above: boolean; result: boolean }): {
  height: number | null;
  probe: RefObject<HTMLDivElement | null>;
  above: RefObject<HTMLDivElement | null>;
  result: RefObject<HTMLParagraphElement | null>;
} {
  const probe = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = probe.current;
    if (box === null) return;
    const others = [has.above ? above.current : null, has.result ? result.current : null].filter((part) => part !== null);
    const measure = () => setHeight(BAR + Math.floor(box.getBoundingClientRect().height) - others.reduce((sum, part) => sum + part.offsetHeight, 0));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    for (const part of others) watch.observe(part);
    return () => watch.disconnect();
  }, [has.above, has.result]);
  return { height, probe, above, result };
}
