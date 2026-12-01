// Per-sport overlay T3: drive the PURE moment queue on a fake clock and record every airing — when each id folded in,
// held, folded out and left. Shared by the break-sequencer and undo-retract suites so neither re-derives timing from the
// reducer: the tests read the recorded instants and compare them with the exported constants.
import { momentIdOf, momentQueueReducer as reduce, type MomentQueueState, type QueueAction } from "../moment-queue";
import type { OverlayMoment } from "@/lib/overlay-moments";

export interface Airing {
  id: string;
  /** The face that was current when it entered `hold` (a corrected moment swaps it while it holds). */
  face: OverlayMoment;
  inAt: number;
  holdAt?: number;
  outAt?: number;
  /** When it left `current` (the next item promoted, or the queue went idle). */
  endAt?: number;
}

/** A recorder over one reducer's life: `step` applies one action at `now` and logs the transition it made. */
export class QueueDrive {
  state: MomentQueueState;
  now: number;
  readonly airings: Airing[] = [];
  /** Every id that ENTERED `hold`, in order, once per entry. */
  readonly holds: string[] = [];
  readonly faces: OverlayMoment[] = [];
  /** Called after every step with the committed state — e.g. `sponsorQueueLines`, as the hook runs it per commit. */
  onCommit: ((state: MomentQueueState, now: number) => void) | null = null;

  constructor(state: MomentQueueState, now = 0) {
    this.state = state;
    this.now = now;
    this.observe(null, state);
  }

  step(action: QueueAction): MomentQueueState {
    if ("now" in action && typeof action.now === "number") this.now = action.now;
    const prev = this.state;
    this.state = reduce(prev, action);
    this.observe(prev, this.state);
    this.onCommit?.(this.state, this.now);
    return this.state;
  }

  /** One tick at the current deadline (the hook's timer). False when nothing is armed. */
  fire(foldMs: number, holdMs: number): boolean {
    if (this.state.deadline === null) return false;
    this.step({ type: "tick", now: Math.max(this.now, this.state.deadline), foldMs, holdMs });
    return true;
  }

  /** Fire every armed timer up to (and including) `until`, or until idle. */
  runUntil(until: number, foldMs: number, holdMs: number): void {
    while (this.state.deadline !== null && this.state.deadline <= until) this.fire(foldMs, holdMs);
    this.now = Math.max(this.now, until);
  }

  /** Fire every timer until the queue is idle. Bounded, so a frozen queue fails rather than hangs. */
  runOut(foldMs: number, holdMs: number): void {
    for (let i = 0; i < 10_000 && this.fire(foldMs, holdMs); i++);
    if (this.state.deadline !== null) throw new Error("runOut: the queue never went idle");
  }

  private observe(prev: MomentQueueState | null, next: MomentQueueState): void {
    const prevId = prev?.current ? momentIdOf(prev.current) : null;
    const nextId = next.current ? momentIdOf(next.current) : null;
    const open = this.airings.at(-1);
    if (prevId !== null && (nextId !== prevId || (prev!.phase === "out" && next.phase === "in"))) {
      if (open !== undefined && open.endAt === undefined) open.endAt = this.now;
    }
    if (next.current === null) return;
    const promoted = nextId !== prevId || (prev?.phase === "out" && next.phase === "in");
    if (promoted) this.airings.push({ id: nextId!, face: next.current, inAt: this.now });
    const cur = this.airings.at(-1)!;
    if (next.phase === "hold" && prev?.phase !== "hold") {
      cur.holdAt = this.now;
      cur.face = next.current;
      this.holds.push(nextId!);
      this.faces.push(next.current);
    } else if (next.phase === "hold" && prev?.phase === "hold" && prev.current !== next.current) {
      cur.face = next.current; // a face swapped within the hold (R56)
    }
    if (next.phase === "out" && prev?.phase !== "out") cur.outAt = this.now;
  }
}

/** How many times `id` entered `hold`. */
export const holdCount = (d: QueueDrive, id: string): number => d.holds.filter((h) => h === id).length;
