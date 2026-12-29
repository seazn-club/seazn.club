// What the phone pad says about the next point: the side of the court it is served from, and what it can decide. The side of the court is the one
// rule of tennis written here, since the engine keeps no court. What a point decides is the engine's answer: it is played one more, and looked at.
import { tennisPadRules } from "@seazn/engine/pad";
import type { NestedState } from "@seazn/engine/sports/nested";
import { tennis as tennisModule } from "@seazn/engine/sports/tennis";
import type { PadHostView } from "../types";
import { playNext } from "./next-point";
import { asState, entrantOf, POINT_TYPE, resolvePhase, servingInfo, SIDES, type Side } from "./tennis";

export type PointCall = "match" | "set" | "break";

/** Both at 40 with no advantage: play goes on to one, or without them the next point is the game. */
export function deuceKind(state: unknown, cfg: unknown): "deuce" | "decidingPoint" | null {
  const { points } = asState(state);
  const forty = tennisPadRules.pointCalls.length - 1;
  if (points?.kind !== "standard" || points.home !== forty || points.away !== forty || (points.advantage ?? null) !== null) return null;
  return tennisModule.configSchema.parse(cfg).game.noAd ? "decidingPoint" : "deuce";
}

/** Right after an even number of points in this game or tie-break, left after an odd one; an advantage is one point more (ITF Rule 17).
 *  Null at a deciding point, where the receiver chooses (Appendix VI). */
export function serveCourt(state: unknown, cfg: unknown): "left" | "right" | null {
  if (deuceKind(state, cfg) === "decidingPoint") return null;
  const { points } = asState(state);
  const advantage = points?.kind === "standard" && (points.advantage ?? null) !== null ? 1 : 0;
  return ((points?.home ?? 0) + (points?.away ?? 0) + advantage) % 2 === 0 ? "right" : "left";
}

/** What one more point would do for each side, by playing it through the engine. The server's own game point is nothing. */
export function pointCalls(view: PadHostView): Record<Side, PointCall | null> {
  const calls: Record<Side, PointCall | null> = { home: null, away: null };
  if (resolvePhase(view) !== "live") return calls;
  const before = view.state as NestedState;
  const server = servingInfo(view)?.side;
  for (const side of SIDES) {
    const next = playNext<NestedState>(tennisModule, view, POINT_TYPE, { by: entrantOf(asState(before), side) });
    if (next === null) continue; // The engine takes no point here, so there is nothing to call.
    const { after, wins } = next;
    if (wins) calls[side] = "match";
    else if (after.sets.length > before.sets.length) calls[side] = "set";
    else if (server !== undefined && server !== side && after.games[side] > before.games[side]) calls[side] = "break";
  }
  return calls;
}
