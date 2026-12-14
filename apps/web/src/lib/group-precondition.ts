// C38 review I1: the one reading of a `group_too_few_entrants` refusal (STAGE_NOT_READY, api-v1/http.ts forwards
// groups / entrants / required) shared by every screen that generates a group stage - the stages panel's Generate and
// the board's Start / Publish all - so none paints the server's English sentence. Client-safe: type import only.
import { FORMAT_BOUNDS } from "@/lib/format-bounds";
import type { MessageKey } from "@/lib/messages";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function tooFewGroupEntrantsText(extra: Record<string, unknown>, msg: Msg): string {
  const groups = Number(extra.groups ?? 1);
  if (groups <= 1) return msg("schedule.error.tooFewEntrants");
  const vars = { required: Number(extra.required ?? groups * 2), have: Number(extra.entrants ?? 0), groups };
  // W5 T12 (X-BD-1, PO-1): the refusal names the group count that works (`suggested`, the one rule the builder's Next also reads), or
  // says to add entrants when none does. A refusal without the key (an older server) keeps the unnamed sentence.
  // A count under the pools knob's minimum is no count (one pool is a League, T12 review m-1): the builder says "add entrants" for it, so this does too.
  if (typeof extra.suggested === "number" && extra.suggested >= FORMAT_BOUNDS.pools.min) return msg("schedule.error.tooFewGroupEntrantsSuggest", { ...vars, suggested: extra.suggested });
  if (extra.suggested === null || typeof extra.suggested === "number") return msg("schedule.error.tooFewGroupEntrantsAdd", vars);
  return msg("schedule.error.tooFewGroupEntrants", vars);
}

/** The seeded path's twin (`seeded_pool_too_few_qualifiers`): the shortfall is in the QUALIFIERS the seeding rules produce, not in
 *  registered entrants. Read by the stage rail (lib/classify-act-error.ts) and by a completion that could not draw its next stage
 *  (lib/completed-seeding-failed.ts). */
export function tooFewSeededQualifiersText(extra: Record<string, unknown>, msg: Msg): string {
  const groups = Number(extra.groups ?? 1);
  // P7 fix round: groups<=1 (an ungrouped seeded kind, or a group stage left at pools.count's default of 1) must never fall back to
  // tooFewEntrants ("add entrants"): a `.progression` (timing: "setup") stage's entrants are synthetic slot:N seeds minted from its
  // take rules, not rows a user can add. The lever is the seeding rules or the source stage's qualifier count.
  return groups > 1
    ? msg("schedule.error.tooFewSeededQualifiers", {
        required: Number(extra.required ?? groups * 2),
        have: Number(extra.qualifiers ?? 0),
        groups,
        stranded: Number(extra.stranded ?? 0),
      })
    : msg("schedule.error.tooFewQualifiers", {
        qualifiers: Number(extra.qualifiers ?? 0),
        stranded: Number(extra.stranded ?? 0),
      });
}
