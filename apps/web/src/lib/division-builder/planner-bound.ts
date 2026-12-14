// The most teams or players the new-division planner takes (plan limits PR 4, D8b; walkthrough #290). The Format step's "Plan for" box was
// held to a typed 64, so 200 read as 64 with no word said, and a competition holding an Event Pass (128 per division since D8) was cut
// at 64 as well. The box now follows the viewer's effective limit: the lower of the two figures the picked card states (`capLine`) - the
// plan's limit for this competition (`getLimit`: a pass, a staff limit and the plan are resolved there, the page hands it down as
// `entrantCap`) and the picked format's maximum (`formatMaxEntrants`) - and says why when it cuts a typed number.
//
// Pure and client-safe. The numbers are read, never typed: the plan's from the page, the format's from the engine's generators. The one
// rule of the format's side (an online chess division is held to the online maximum) is `formatSideMax`, shared with the card's line.
import { formatMaxEntrants, type FormatStage } from "@/lib/format-max-entrants";
import { buildTemplateStages, STAGE_TEMPLATES } from "@/lib/format-templates";
import { limitStepKey, type LimitStep } from "@/lib/viewer-plan";
import type { MessageKey } from "@/lib/messages";
import { formatMaxGateText, formatSideMax } from "./format-choice";
import { openingKnobs } from "./model";

/** The most the planner takes, and who sets it: the plan's limit (a bigger plan raises it), the picked format's own maximum (no plan
 *  does), or neither - the picked format has no maximum and the plan states no limit, so the largest field any format starts stands. */
export interface PlannerBound {
  max: number;
  by: "plan" | "format" | "ceiling";
}

/** The planner's bound. `planCap` is the plan's limit for this competition (null: none, or none known), `pickedMax` the picked format's
 *  maximum (`formatMaxEntrants`; null: it has none), `online` an online chess division. A tie goes to the format: where a bigger plan
 *  would add nothing, the line must not offer one (`capLine` reads a tie the same way). */
export function plannerBound(planCap: number | null, pickedMax: number | null, online: boolean): PlannerBound {
  const side = formatSideMax(pickedMax, online);
  if (planCap !== null && (side === null || planCap < side)) return { max: planCap, by: "plan" };
  if (side !== null) return { max: side, by: "format" };
  return { max: plannerCeiling(), by: "ceiling" };
}

let ceiling: number | undefined;

/** The largest field any format the builder knows starts, read from every template's own first stage at its opening knobs: where neither
 *  the plan nor the picked format states a limit (a ladder's draw does not grow with its field), the planner still takes no field past
 *  what any format could start. Memoised: the maxima are a search over the real generators. */
export function plannerCeiling(): number {
  ceiling ??= Math.max(
    ...STAGE_TEMPLATES.flatMap((t) => {
      const first = buildTemplateStages(t.key, openingKnobs(16))[0];
      const max = first === undefined ? null : formatMaxEntrants(first);
      return max === null ? [] : [max];
    }),
  );
  return ceiling;
}

let tableCeiling: number | undefined;
let openers: Set<string> | undefined;

/** The first-stage kinds some template opens with: the only kinds the planner can ask the preview to draw as a first stage. */
function openingKinds(): Set<string> {
  openers ??= new Set(STAGE_TEMPLATES.flatMap((t) => buildTemplateStages(t.key, openingKnobs(16)).slice(0, 1).map((s) => s.kind)));
  return openers;
}

/**
 * The most the format preview draws for a first stage `first` (plan limits PR 4, D8b fix 1). A kind a template opens with is held to its own
 * maximum (`formatMaxEntrants`, and the largest field any format starts where it has none): that is exactly what the planner asks, so the
 * route refuses nothing the planner allows. A kind NO template opens with is one the planner never asks to draw as a first stage (a
 * stepladder, whose own maximum is 5,001 lines but whose draw grows faster than its lines: 6.5 s at 5,001), so it is held to the largest
 * field a table-shaped template does open with (a league or a pool stage: the other draw that grows faster than its field), which draws in
 * milliseconds.
 */
export function previewMaxFor(first: FormatStage): number {
  const own = formatMaxEntrants(first) ?? plannerCeiling();
  if (openingKinds().has(first.kind)) return own;
  tableCeiling ??= Math.max(
    ...STAGE_TEMPLATES.flatMap((t) => {
      const head = buildTemplateStages(t.key, openingKnobs(16))[0];
      const max = head === undefined || (head.kind !== "league" && head.kind !== "group") ? null : formatMaxEntrants(head);
      return max === null ? [] : [max];
    }),
  );
  return Math.min(own, tableCeiling);
}

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** What the planner says when it cuts `typed` to `bound`, in the reader's language, with the figures grouped the way that language groups
 *  them. A plan's limit names the limit and the next step the one rule gives (`step`, from `limitStep`: Community the plan, Pro the Event
 *  Pass while one is on sale, a held pass or nothing on sale a conversation). A format's own maximum is the format's refusal sentence: no
 *  plan raises it, so it names no step. */
export function plannerClampText(i: { bound: PlannerBound; typed: number; step: LimitStep; firstKind: string | undefined }, msg: Msg, locale: string): string {
  const n = (v: number) => new Intl.NumberFormat(locale).format(v);
  switch (i.bound.by) {
    case "plan":
      return `${msg("divBuilder.plan.clamp.plan", { cap: n(i.bound.max) })} ${msg(limitStepKey(i.step, "divBuilder.plan.clamp.stepUpgrade") as MessageKey)}`;
    case "format":
      return formatMaxGateText(i.firstKind, { max: i.bound.max, entrants: i.typed }, msg, locale);
    case "ceiling":
      return msg("divBuilder.plan.clamp.ceiling", { max: n(i.bound.max) });
  }
}
