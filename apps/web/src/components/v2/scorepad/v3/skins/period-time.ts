// v3/skins/period-time.ts — time within the periods, for field hockey and ice hockey: how long each period is, how long a
// card or penalty has left, and what the clock's face reads. Every stamp is whole seconds PLAYED in its period; only the
// face counts down.
//
// The capture app's `periodTime.ts` is the model. This differs once: `timeLeft` counts on over the end of a period, where the
// app shows no time until the next one has begun.
import type { GameTimeShape } from "@/lib/period-clock";

/** The phases with no match clock, so with no length: before the start, and the shoot-out. The engine's own words. */
const UNTIMED: ReadonlySet<string> = new Set(["pre", "SHOOTOUT"]);

interface LengthCfg {
  readonly periods?: { readonly count?: unknown; readonly minutes?: unknown };
  readonly overtime?: { readonly minutes?: unknown } | null;
  readonly periodSeconds?: Readonly<Record<string, number>>;
}

/**
 * Each timed phase's length in seconds. `order` is the module's `playPhases(cfg)`: its first `periods.count` timed phases are
 * the periods, the rest overtime. A phase without a length is absent, never 0: a clock counting down from 0 would read over.
 *
 * The engine keeps its table (`phaseLengths`) private, so this repeats its rule: `periodSeconds` counts only where it says
 * what the minutes cannot, periods of unequal length. One that gives a whole group one length is ignored, and the minutes win.
 * `period-time.test.ts` holds the two together through the engine's own `expiresAt`.
 */
export function periodLengths(cfg: unknown, order: readonly string[]): Readonly<Record<string, number>> {
  const { periods, overtime, periodSeconds = {} } = (cfg ?? {}) as LengthCfg;
  const count = periods?.count;
  if (typeof count !== "number") return {};
  const timed = order.filter((phase) => !UNTIMED.has(phase));
  return Object.fromEntries([
    ...groupLengths(timed.slice(0, count), periods?.minutes, periodSeconds),
    ...groupLengths(timed.slice(count), overtime?.minutes, periodSeconds),
  ]);
}

function groupLengths(
  group: readonly string[],
  minutes: unknown,
  given: Readonly<Record<string, number>>,
): (readonly [string, number])[] {
  if (typeof minutes !== "number") return [];
  const oneLength = group.every((phase) => given[phase] === given[group[0]!]);
  return group.map((phase) => [phase, (oneLength ? undefined : given[phase]) ?? minutes * 60]);
}

/**
 * Seconds left at `now`, counted over the end of a period: what this period still has, each whole period on the way, then up
 * to the end. A clock that ran past its period's length has nothing left to give there, and in the last period, where the engine
 * puts an end past the length for want of a next one, the time left stands still. 0: over. Null: no end, or a phase or a length
 * nobody knows. Before the start nothing has been served, so all of it is left.
 */
export function timeLeft(
  expiresAt: GameTimeShape | undefined,
  now: GameTimeShape,
  order: readonly string[],
  lengths: Readonly<Record<string, number>>,
): number | null {
  if (expiresAt === undefined) return null;
  const due = order.indexOf(expiresAt.period);
  const current = order.indexOf(now.period);
  if (due < 0 || current < 0) return null;
  if (due < current) return 0;
  if (due === current) return Math.max(0, expiresAt.elapsed - Math.min(now.elapsed, lengths[now.period] ?? now.elapsed));
  let left = expiresAt.elapsed;
  for (const phase of order.slice(current, due)) {
    if (UNTIMED.has(phase)) continue;
    const length = lengths[phase];
    if (length === undefined) return null;
    left += phase === now.period ? Math.max(0, length - now.elapsed) : length;
  }
  return left;
}

/** What the clock's face reads after `elapsed` seconds of a period. Counting down it stands at 0:00 past the length, while the
 *  stamps go on. Without a length there is nothing to count down from, so it is the time played. */
export function faceSeconds(elapsed: number, length: number | undefined, direction: "up" | "down"): number {
  return direction === "up" || length === undefined ? elapsed : Math.max(0, length - elapsed);
}
