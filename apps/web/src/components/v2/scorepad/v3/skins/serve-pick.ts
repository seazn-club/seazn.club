// Who serves the next point, where only the scorer can say it: before the first point of a match, and wherever the engine has lost it. No entry holds it.
// It goes into the match with the next point (`serving`), and from there the engine works the rest out. Until then it is a pick for a slot of the phone
// board's own (`PhoneBoardSpec.context`). Table tennis and volleyball.
import type { ContextStripSpec, DockChip, DockSpec, PadHostView } from "../types";
import type { PhoneQuestion } from "../phone/types";

type Side = "home" | "away";
type TFn = (key: string, vars?: Record<string, string | number>) => string;

/** The slot has the score in its name. So an answer counts for the point it was given for, is gone with that point, and is back when it is undone. */
export const serveSlot = (period: number, home: number, away: number): string => `phone-serve:${period}:${home}-${away}`;

/** Null: nobody has said it, or he took it back. */
export function pickedServer(view: PadHostView, slot: string): Side | null {
  const pick = view.contextOverrides[slot];
  return pick === "home" || pick === "away" ? pick : null;
}

/** The question for that slot, and the slot. `of`: which point it is about. */
export function serveQuestion(view: PadHostView, slot: string, of: string, names: Readonly<Record<Side, string>>, t: TFn): { question: PhoneQuestion; context: ContextStripSpec } {
  return {
    question: { id: slot, title: t("pad.phone.serve.who"), of, slots: [slot], preselect: {}, names },
    context: { slots: [{ id: slot, label: "pad.phone.serve.who", personId: pickedServer(view, slot) ?? undefined, pool: "all", required: true, candidates: ["home", "away"] }] },
  };
}

// ---------------------------------------------------------------------------
// At Start
// ---------------------------------------------------------------------------

const SPORTS: readonly string[] = ["tabletennis", "volleyball"];

/** Whether the phone asks before this match starts. `state`: null until the match holds an entry. */
export const startAsksServer = (sportKey: string, state: unknown): boolean => SPORTS.includes(sportKey) && ((state as { phase?: unknown } | null | undefined)?.phase ?? "pre") === "pre";

/** "Who serves first?", with the two sides as they are called. */
export function startServerQuestion(home: string, away: string, t: TFn): DockSpec {
  const chip = (id: Side, labelText: string): DockChip => ({ id, label: id === "home" ? "scorepad.attribution.home" : "scorepad.attribution.away", labelText, mutate: (payload) => payload });
  return { title: t("pad.tennis.start.toss.title"), chips: [chip("home", home), chip("away", away)] };
}

/** What the pad has to know of that answer. */
export const startServerPick = ({ id }: Pick<DockChip, "id">): Readonly<Record<string, string>> => ({ [serveSlot(1, 0, 0)]: id });
