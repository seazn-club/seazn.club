// lib/stream-cost-line.ts — how a destination's cost reads in the panels (PR 4 D3). Pure and import-light: the Phone tab's picker and
// Go live gate and the Match Day court sheet are client code, and the cost is DECIDED on the server (`server/stream-costs.ts`, from
// `relay/domain/stream-cost.ts`'s one table). What is here only looks a cell up and names the words for it; it decides nothing.
// TYPES only from `@/server/**`: a runtime import from a client island breaks the build.
import type { MessageKey } from "@/lib/messages";
import type { StreamCostReason, StreamCostShown, StreamCostTable } from "@/server/relay/domain/stream-cost";
import type { Mode } from "@/server/relay/domain/session";
import type { StreamTargetKind } from "@/server/api-v1/schemas";

/** The destination's cell in the table the server handed over, for the mode the start will use. Null when no table came (the relay is
 *  off, or a mount that was not given one): "unknown", which every reader treats as a paid stream, never as a free one. */
export function costOf(costs: StreamCostTable | null | undefined, mode: Mode, kind: StreamTargetKind): StreamCostShown | null {
  return costs?.[mode]?.[kind] ?? null;
}

/** The sentence for each reason a stream costs what it does. `per_match` reuses the Phone tab's own "Uses 1 Seazn credit"
 *  (`stream.credits.uses`) rather than a near-duplicate key; `event_pass` is the one free reason. Exhaustive on purpose: a third
 *  reason fails to compile until someone words it. */
export const COST_LINE_KEY: Readonly<Record<StreamCostReason, MessageKey>> = {
  event_pass: "stream.cost.freeEventPass",
  per_match: "stream.credits.uses",
};

/** What a start would spend: a known free destination spends nothing; anything else, including "unknown", spends one. */
export function creditsToSpend(cost: StreamCostShown | null): 0 | 1 {
  return cost === null ? 1 : cost.credits;
}
