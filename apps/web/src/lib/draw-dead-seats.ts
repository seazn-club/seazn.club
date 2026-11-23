// W6 app PR A, Task 3 (RB6-B1, B2, B3, E6; ruling 305(c)): which seats of a double elimination's DRAW can never be filled,
// and the one spelling of the mark that says so. Pure and client-safe (no server import): the generator's output, the stored
// rows and the late-entry re-work all feed it the same generic line shape, so the rule exists once.
//
// The rule (rulebook "Draw-dead seats"), applied to a fixpoint over BOTH edges:
//   base  - a line drawn as a bye has no loser, so a seat fed by its LOSER is dead;
//   step  - a line with a dead seat is itself a bye (no loser); a line with TWO dead seats is void (no winner, no loser), so a
//           seat fed by its WINNER is dead too.
// 0 dead seats = a match, 1 = a draw bye, 2 = draw-dead (void, never a double walkover).
// Nothing but feeds and "drawn as a bye" is read: no status, outcome or entrant state, so a later departure never changes it.
import { BYE_SLOT_LABEL } from "@/lib/bye-line";

export type DrawFeed = { id: string; side: "winner" | "loser" };

/** One line of a draw, from the generator's output or from stored rows. `bye`: drawn as a structural bye (no loser). */
export interface DrawLine {
  id: string;
  bye: boolean;
  homeFrom?: DrawFeed;
  awayFrom?: DrawFeed;
}

export interface DrawDeadSeats {
  /** `${lineId}:home` / `${lineId}:away` for every dead seat. */
  seats: ReadonlySet<string>;
  /** line id → 1 (a draw bye) or 2 (draw-dead); lines with no dead seat are absent. */
  lines: ReadonlyMap<string, 1 | 2>;
  size: number; // seats.size
}

const SIDES = ["home", "away"] as const;

/** The one spelling of a seat's key in `DrawDeadSeats.seats`. */
export const drawSeatKey = (lineId: string, side: (typeof SIDES)[number]): string => `${lineId}:${side}`;

/**
 * The draw's dead seats. A feed naming an id that is not in `lines` (a cross-stage source) is "no feeder I can see": its seat
 * is never dead (the same direction `server/usecases/stages/bracket-seats.ts` documents for a feeder it cannot read).
 * A WB bye line (`bye: true`, no feeds) is the base of the rule, not a dead seat itself, so it is absent from `lines`.
 */
export function drawDeadSeats(lines: readonly DrawLine[]): DrawDeadSeats {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const seats = new Set<string>();
  const deadCount = new Map<string, number>();

  const feedOf = (l: DrawLine, side: (typeof SIDES)[number]) => (side === "home" ? l.homeFrom : l.awayFrom);
  /** A line with no loser: drawn as a bye, or holding a dead seat (so it is a bye or void). Today's generator cannot produce
   *  a loser edge out of a line that holds a dead seat (loser edges leave only WB lines, and a WB line is never dead), so only
   *  a synthetic chain exercises the second clause; it stays because the rule is stated on the frame for both edges (RB6 §5). */
  const hasNoLoser = (id: string) => byId.get(id)!.bye || (deadCount.get(id) ?? 0) >= 1;
  /** A line with no winner: both seats dead. */
  const hasNoWinner = (id: string) => (deadCount.get(id) ?? 0) >= 2;

  // Each pass can only ADD dead seats (monotone), so it ends in at most `2 * lines.length + 1` passes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const l of lines) {
      for (const side of SIDES) {
        const key = drawSeatKey(l.id, side);
        if (seats.has(key)) continue;
        const feed = feedOf(l, side);
        if (!feed || !byId.has(feed.id)) continue;
        const dead = feed.side === "loser" ? hasNoLoser(feed.id) : hasNoWinner(feed.id);
        if (!dead) continue;
        seats.add(key);
        deadCount.set(l.id, (deadCount.get(l.id) ?? 0) + 1);
        changed = true;
      }
    }
  }

  const out = new Map<string, 1 | 2>();
  for (const [id, n] of deadCount) out.set(id, n >= 2 ? 2 : 1);
  return { seats, lines: out, size: seats.size };
}

/** The label a draw-dead seat carries. Same key as BYE_SLOT_LABEL, so `isByeLine` / `byeLineSql` read it unchanged. */
export const DRAW_BYE_SLOT_LABEL = { key: BYE_SLOT_LABEL.key, params: { from: "draw" } } as const;

/** Whether a stored slot label is a draw mark (the bye key AND `params.from === "draw"`). The ONE spelling. */
export function isDrawMark(label: unknown): boolean {
  if (label === null || typeof label !== "object") return false;
  const { key, params } = label as { key?: unknown; params?: unknown };
  if (key !== DRAW_BYE_SLOT_LABEL.key) return false;
  return params !== null && typeof params === "object" && (params as { from?: unknown }).from === DRAW_BYE_SLOT_LABEL.params.from;
}
