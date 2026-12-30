// What the phone boards of table tennis and volleyball have in common: both count points in games or sets on the engine's one kernel for them, and their
// halves say it the same way.
import type { EventEnvelope } from "@seazn/engine/core";
import type { PhoneBoardKey, PhoneHalf } from "../phone/types";
import type { GuidedSheetSpec, PadHostView, TapEvent } from "../types";

type Side = "home" | "away";
type Final = NonNullable<PhoneHalf["final"]>;
type Payload = Readonly<Record<string, unknown>>;
interface Period {
  home?: number;
  away?: number;
  closed?: boolean;
}
interface Match {
  sets?: readonly Period[];
  setsWon?: { home?: number; away?: number };
}

export const otherSide = (side: Side): Side => (side === "home" ? "away" : "home");
/** Points won in the match so far. */
export const pointsWon = ({ sets = [] }: Match, side: Side): number => sets.reduce((sum, set) => sum + (set[side] ?? 0), 0);
/** The finished ones, the top side's points first, whoever won it. */
export const finishedOf = ({ sets = [] }: Match): readonly Period[] => sets.filter(({ closed }) => closed === true);
export const periodText = (set: Period): string => `${set.home ?? 0}–${set.away ?? 0}`;

/** From so many boxes on there is no room for the word over each, only for its number (`halves-board.tsx`). */
const MANY = 4;

/** A box for every period, also for the one the end came in, which nobody won. */
export function finalOf({ sets = [], setsWon }: Match, side: Side, winner: Side | null, words: { period: (n: number) => string; total: string }): Final {
  const played = sets.filter((set) => set.closed === true || (set.home ?? 0) + (set.away ?? 0) > 0);
  return {
    boxes: played.map((set, index) => ({
      label: played.length >= MANY ? String(index + 1) : words.period(index + 1),
      value: String(set[side] ?? 0),
      won: set.closed === true && (set[side] ?? 0) > (set[otherSide(side)] ?? 0),
    })),
    total: { label: words.total, value: String(setsWon?.[side] ?? 0), won: winner === side },
  };
}

/** The entry the last line is about. Undefined: this pad's fold refuses it. An answer that comes late is a correction, which until it is sent stands last
 *  here and before its void there. */
export function newestEntry(view: PadHostView): { type: string; payload: Payload } | undefined {
  const entry: EventEnvelope | undefined = view.events.at(-1);
  if (entry === undefined || !(view.foldedEvents ?? view.events).some(({ id }) => id === entry.id)) return undefined;
  return { type: entry.type, payload: (entry.payload ?? {}) as Payload };
}

/** The wide pad's two numbers on one step. What may be typed and what is recorded are the wide pad's own. */
export function bothScores(wide: GuidedSheetSpec, titleText: string): GuidedSheetSpec {
  return { ...wide, steps: [{ id: "points", kind: "numbers", title: "pad.badminton.phone.game", titleText, fields: wide.steps.filter((step) => step.kind === "number") }] };
}

/** The tap of a half, with who serves this point in it, once the scorer has said so. */
export function withServer(tap: TapEvent, serving: string, server: string | null): TapEvent {
  return { ...tap, payload: { ...tap.payload, serving, ...(server === null ? {} : { server }) } };
}

/** The sheets that the keys and More's rows open now. The pad closes the sheet of a key that goes. */
export function sheetsOf<Sheet>(keys: readonly PhoneBoardKey[], sheets: Readonly<Record<string, Sheet>>): Record<string, Sheet> {
  const opened = keys.flatMap(({ press }) => (press !== null && "sheet" in press ? [press.sheet] : []));
  return Object.fromEntries(Object.entries(sheets).filter(([name]) => opened.includes(name)));
}
