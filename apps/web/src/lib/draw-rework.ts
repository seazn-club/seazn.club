// W6 app PR A, Task 9 (RB6-L1..L4, B6; calls 13, 14, 25, 38): the pure core of a late entry into a double elimination.
//
// A late player who takes a winners'-bracket round-1 bye turns that line back into a match, so the draw's dead seats are worked out
// AGAIN with that bye gone. The rule itself exists once (`drawDeadSeats`, lib/draw-dead-seats.ts): this module only compares its new answer
// with the marks the stage stores and says what changes. Pure and client-safe (no `tx`), so a sweep can drive it over constructed states.
//
// Where the byes come from. A `DrawLine.bye` is what the DRAW produced, which a stored row cannot say on its own: a departure also stamps
// the plain bye label, and `isByeLine` reads both. The draw's own record is the draw mark on the seat a bye's LOSER would have filled
// (Generate wrote it from the generator's byes, Task 4), so a caller builds `bye` from THAT mark - never from `isByeLine` or the plain label -
// and names the line the late entry reopened as `asMatch`. A mark is only ever removed here, never added (guard below).
import { drawDeadSeats, drawSeatKey, type DrawLine } from "@/lib/draw-dead-seats";

/** A seat of a stored line that carries the draw mark. */
export interface StoredMark {
  lineId: string;
  side: "home" | "away";
}

/** One line of the stage as the re-work reads it. */
export interface ReworkLine extends DrawLine {
  /** Void today (abandoned, no outcome). */
  void: boolean;
  /** A settled draw bye: who advanced and into which line, else null. */
  settledBye: { holderId: string; nextId: string } | null;
}

export interface DrawRework {
  /** Seats whose draw mark goes (the seat is live again): the label becomes the feeder's match label. */
  unmark: { fixtureId: string; side: "home" | "away" }[];
  /** Void lines that lose a mark: no longer void, back to `scheduled`. */
  reopen: string[];
  /** Settled draw byes that are matches again: the holder leaves the next seat and waits on this line. */
  takeBack: { fixtureId: string; holderId: string; nextId: string }[];
  /** The first next line a take-back would empty that has started, else null. */
  blockedBy: string | null;
}

/** The re-work found the stored marks and the draw's lines disagreeing in a way it will not paper over. */
export class DrawReworkError extends Error {
  constructor(why: string) {
    super(`planDrawReworkOf: ${why}`);
    this.name = "DrawReworkError";
  }
}

/** The stage kinds a late entry re-works the draw's dead seats in: the ones whose losers' bracket holds draw-dead seats. The ONE predicate
 *  the admission's four touch points read (`loserFed`, the losers'-bracket condition, the lock set, the re-work itself). */
export function reworksDrawOnLateEntry(kind: string): boolean {
  return kind === "double_elim";
}

const NOTHING: DrawRework = { unmark: [], reopen: [], takeBack: [], blockedBy: null };

/**
 * What a late entry changes in the draw's dead seats once `asMatch` (a winners'-bracket round-1 line the draw produced as a bye) is a match.
 * `startedIds` are the lines `fixtureStartedSql` reads as started. Reads only; never throws on a line that was not a draw bye (a
 * departure's bye): that changes nothing in the draw.
 *
 *  - unmark: every stored mark `drawDeadSeats` no longer finds;
 *  - reopen: a void line that lost a mark (it has at most one dead seat now, so it is no longer void);
 *  - takeBack: a settled draw bye that lost its mark (it is a match again, so its holder leaves the line it advanced into);
 *  - blockedBy: the first take-back whose next line has started (case (1) closes on it, RB6-L4, call 25).
 */
export function planDrawReworkOf(
  lines: readonly ReworkLine[],
  marks: readonly StoredMark[],
  startedIds: ReadonlySet<string>,
  asMatch?: string,
): DrawRework {
  if (asMatch === undefined || !lines.some((l) => l.id === asMatch && l.bye)) return NOTHING;
  const after = drawDeadSeats(lines.map((l) => (l.id === asMatch ? { ...l, bye: false } : l)));
  const stored = new Set(marks.map((m) => drawSeatKey(m.lineId, m.side)));
  // Guard (an assumption made an assertion): a late entry only turns a bye into a match, so the dead set can only SHRINK. A seat the
  // draw would now mark that the stage does not carry means the stored marks and the lines have drifted apart.
  for (const key of after.seats) {
    if (!stored.has(key)) throw new DrawReworkError(`the draw would mark ${key}, which the stage does not carry`);
  }
  const unmark = marks.filter((m) => !after.seats.has(drawSeatKey(m.lineId, m.side))).map((m) => ({ fixtureId: m.lineId, side: m.side }));
  const touched = new Set(unmark.map((u) => u.fixtureId));
  const reopen = lines.filter((l) => l.void && touched.has(l.id)).map((l) => l.id);
  const takeBack = lines.flatMap((l) =>
    l.settledBye !== null && touched.has(l.id) ? [{ fixtureId: l.id, holderId: l.settledBye.holderId, nextId: l.settledBye.nextId }] : [],
  );
  const blockedBy = takeBack.find((t) => startedIds.has(t.nextId))?.nextId ?? null;
  return { unmark, reopen, takeBack, blockedBy };
}
