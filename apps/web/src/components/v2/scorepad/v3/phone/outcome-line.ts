// How a finished match reads on the phone pad: the organiser's own one-line result, with the two sides by name.
import type { MessageKey } from "@/lib/messages";
import { outcomeText } from "@/lib/outcome-text";
import type { PadHostView } from "../types";

type TFn = (key: string, vars?: Record<string, string | number>) => string;

/** Null while the match has no outcome. */
export function outcomeLine(view: PadHostView, state: { entrants?: { home?: string; away?: string }; outcome?: unknown }, t: TFn): string | null {
  const names: Record<string, string> = {};
  for (const side of ["home", "away"] as const) {
    const [id, name] = [state.entrants?.[side], view.entrantNames[side]];
    if (id !== undefined && name !== undefined) names[id] = name;
  }
  return outcomeText(t as (key: MessageKey, vars?: Record<string, string | number>) => string, state.outcome, names, view.stageKind);
}
