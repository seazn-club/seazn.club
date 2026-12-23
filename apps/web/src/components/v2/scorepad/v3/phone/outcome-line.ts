// How a finished match reads on the phone pad: the organiser's own one-line result, with the two sides by name.
import { isExpungeAbandon } from "@/lib/forfeit-copy-kind";
import type { MessageKey } from "@/lib/messages";
import { outcomeText } from "@/lib/outcome-text";
import type { PadHostView } from "../types";

type TFn = (key: string, vars?: Record<string, string | number>) => string;

/** An abandoned match is over and has no outcome. It says what the server would answer to a tap, or that it left the table. */
function abandonedLine({ events }: PadHostView, t: TFn): string {
  const abandon = events.findLast(({ type }) => type === "core.abandon");
  return t(isExpungeAbandon((abandon?.payload ?? {}) as Record<string, unknown>) ? "pad.ribbon.core.abandon.expunge" : "engineError.ABANDONED_SETTLE_OR_VOID");
}

/** Null while the match goes on. */
export function outcomeLine(view: PadHostView, state: { entrants?: { home?: string; away?: string }; outcome?: unknown; phase?: string }, t: TFn): string | null {
  const names: Record<string, string> = {};
  for (const side of ["home", "away"] as const) {
    const [id, name] = [state.entrants?.[side], view.entrantNames[side]];
    if (id !== undefined && name !== undefined) names[id] = name;
  }
  const line = outcomeText(t as (key: MessageKey, vars?: Record<string, string | number>) => string, state.outcome, names, view.stageKind);
  return line ?? (state.phase === "abandoned" ? abandonedLine(view, t) : null);
}
