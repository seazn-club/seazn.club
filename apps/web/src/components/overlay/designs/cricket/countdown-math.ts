// Per-sport overlay T6b (slice 2) — the Starting soon countdown's arithmetic, with NO timer anywhere.
//
// The countdown is drawn from the page's `Date.now()` ONCE, at mount (`countdown.tsx`), and from then on every digit is a
// CSS animation: a column of digits stepped one place at a time (`steps()`), started part-way through its cycle by a
// NEGATIVE delay so the first frame already shows the right number. No `setInterval` to drift, throttle or leak; the
// browser's own animation clock does the counting. This module is the pure half: given the remaining time at mount it
// answers which number to start on, and each column's cycle and delay.
//
// WHAT IS SHOWN. `ceil(remaining / 1 s)` seconds, never below zero: 00:00:03, 00:00:02, 00:00:01, 00:00:00, then — one
// second after the start time — "STARTING SHORTLY" in its place, until the match starts and the scene goes away. A start
// that has already passed at mount shows STARTING SHORTLY at once (no 00:00:00 flash); one more than 99:59:59 away draws
// no countdown (two hour digits is all the face has).
//
// THE REELS. Six columns, hours / minutes / seconds, tens and units. A column of `m` digits is `steps(m)` over a cycle of
// `m x unit` seconds, its digits stacked in DESCENDING order (element j shows digit m-1-j), so each step is one count down.
// With `N0 = ceil(R / 1 s)` seconds on the face at mount and `psi = N0 s - R` the time to its first tick, `n(t) =
// floor((t + psi) / 1 s)` ticks have passed at `t`, and a column of unit `u` reads `floor((N0 - n) / u) mod m`. That is a
// step index `floor((t + D) / (u s))` for the delay `D` below, taken mod the cycle — derived once in the comment above
// `delayOf`, and checked over every quarter-second of the whole countdown by `cricket-scenes.test.tsx` against the plain
// reading, never against this file.

/** The first moment after the start time at which STARTING SHORTLY replaces the numbers, in ms (the face's last second). */
export const SHORTLY_AFTER_MS = 1000;

/** Two hour digits is all the face has: 99:59:59. */
export const MAX_COUNT_SECONDS = 99 * 3600 + 59 * 60 + 59;

/** One column: `unit` is the seconds one of its digits is worth, `digits` how many it cycles through. */
export interface ReelSpec {
  id: "h10" | "h1" | "m10" | "m1" | "s10" | "s1";
  unit: number;
  digits: number;
}

/** Hours, minutes, seconds — tens first. Tens of minutes and seconds stop at 5. */
export const REEL_SPECS: readonly ReelSpec[] = [
  { id: "h10", unit: 36000, digits: 10 },
  { id: "h1", unit: 3600, digits: 10 },
  { id: "m10", unit: 600, digits: 6 },
  { id: "m1", unit: 60, digits: 10 },
  { id: "s10", unit: 10, digits: 6 },
  { id: "s1", unit: 1, digits: 10 },
];

export interface Reel extends ReelSpec {
  /** The cycle's length in ms: `digits` steps of `unit` seconds. */
  cycleMs: number;
  /** The animation delay in ms: negative, so the column starts part-way through its cycle. */
  delayMs: number;
}

export type Countdown =
  /** The start time has passed: STARTING SHORTLY now. */
  | { kind: "due" }
  /** More than 99:59:59 away: no countdown is drawn. */
  | { kind: "far" }
  | {
      kind: "counting";
      /** The seconds on the face at mount. */
      seconds: number;
      reels: readonly Reel[];
      /** When STARTING SHORTLY replaces the numbers, in ms after mount. */
      swapMs: number;
    };

const mod = (a: number, m: number): number => ((a % m) + m) % m;

/**
 * A column's animation delay, in ms (negative). With `A = floor(N0 / u)`-ish bookkeeping spelled out:
 *   rho = N0 mod u,  A = (N0 - rho) / u,  floor((N0 - n) / u) = A - floor((n + u - 1 - rho) / u),
 * and `floor((floor(x) + c) / u) = floor((x + c) / u)` for integers c, u, so the tick count folds into the clock:
 *   floor((N0 - n) / u) = A - floor((t + psi + 1 s (u - 1 - rho)) / (u s)).
 * The column shows element `j = floor((t + D) / (u s)) mod m` = digit `m - 1 - j`, so `D` is that offset plus whatever
 * multiple of one step makes `m - 1 - j` land on `A mod m`.
 */
function delayOf(spec: ReelSpec, n0: number, psiMs: number): number {
  const { unit: u, digits: m } = spec;
  const rho = n0 % u;
  const a = (n0 - rho) / u;
  const stepMs = u * 1000;
  const d = psiMs + 1000 * (u - 1 - rho) + mod(m - 1 - a, m) * stepMs;
  return -mod(d, m * stepMs);
}

/** What to draw for a start `remainingMs` from now (negative: it has passed). Pure. */
export function countdownOf(remainingMs: number): Countdown {
  if (!(remainingMs > 0)) return { kind: "due" };
  const n0 = Math.ceil(remainingMs / 1000);
  if (n0 > MAX_COUNT_SECONDS) return { kind: "far" };
  const psiMs = n0 * 1000 - remainingMs;
  return {
    kind: "counting",
    seconds: n0,
    swapMs: remainingMs + SHORTLY_AFTER_MS,
    reels: REEL_SPECS.map((spec) => ({ ...spec, cycleMs: spec.digits * spec.unit * 1000, delayMs: delayOf(spec, n0, psiMs) })),
  };
}

/** The digit the reel's column shows `tMs` after mount: CSS's `steps(m, end)` over `cycleMs`, `infinite`, started `delayMs`
 *  early — the browser's rule, restated so the unit test can run it without a browser. */
export function reelDigitAt(reel: Pick<Reel, "digits" | "cycleMs" | "delayMs">, tMs: number): number {
  const stepMs = reel.cycleMs / reel.digits;
  const element = Math.floor(mod(tMs - reel.delayMs, reel.cycleMs) / stepMs);
  return reel.digits - 1 - element;
}
