// What the next point or goal would do, for a pad that says "Match point". No rule is typed here: it is played through the sport's own engine module,
// on the folded state, and looked at. It is never stored. `server/overlay/recent.ts` asks the same for the overlay on the stream.
import type { EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { activeTimeCallEventId } from "../ribbon";
import type { PadHostView } from "../types";

/** The state it gives, and whether it wins the match. Null: no such entry is taken now. The sport refuses it, or Time was called: that ends the match
 *  beside the sport's own state, which still says it is on. */
export function playNext<State>(module: AnySportModule, view: PadHostView, type: string, payload: Record<string, unknown>): { after: State; wins: boolean } | null {
  if (activeTimeCallEventId(view.events) !== null) return null;
  const last = view.events.at(-1);
  const next: EventEnvelope = {
    id: "next-point",
    fixtureId: last?.fixtureId ?? "",
    seq: (last?.seq ?? 0) + 1,
    type,
    payload,
    recordedAt: last?.recordedAt ?? "",
    recordedBy: null,
  };
  try {
    const after = module.apply(view.state, next, { strict: false, squads: view.squads });
    return { after, wins: module.outcome(after)?.kind === "win" };
  } catch {
    return null;
  }
}

const finished = (state: unknown): number => ((state as { sets?: readonly { closed?: boolean }[] }).sets ?? []).filter(({ closed }) => closed === true).length;

/** Badminton, table tennis and volleyball: what a rally won by this side would decide. `period`: what the sport calls the thing it is won in. At a
 *  golden point both sides have one. Null before the match and after it too, when the engine takes no rally. */
export function rallyCall<Period extends "game" | "set">(module: AnySportModule, view: PadHostView, type: string, wonBy: string, period: Period): Period | "match" | null {
  const next = playNext(module, view, type, { wonBy });
  if (next === null) return null;
  if (next.wins) return "match";
  return finished(next.after) > finished(view.state) ? period : null;
}
