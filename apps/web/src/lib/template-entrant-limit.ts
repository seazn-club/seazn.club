// What a format template says about the plan's limit on places per division, BEFORE the organiser picks it (plan limits PR 4, D8):
// a template is drawn for a fixed field (the Grand Slam's 128), and a plan holds fewer places than that on Community (16) and on Pro
// (64). A template creates no entrant, so the create is never past the limit - but a draw the plan cannot fill is no thing to pick
// without saying so, and the organiser reads it on the card and again in the sheet, with the figure from the plan table.
//
// Pure and client-safe: the limit is read by the page (`readBuilderEntrantLimit`, `getLimit`: a staff limit or a pass counts) and
// handed down; nothing here is typed.
import type { CompetitionTemplate } from "@/server/templates/schema";
import type { LimitStep } from "@/lib/viewer-plan";

/** The field a division is drawn for, and the plan's limit it exceeds. */
export interface TemplateOverLimit {
  /** The largest field any division asks for. */
  draw: number;
  /** The limit: places per division. */
  cap: number;
}

/** The largest fixed field among `divisions`, judged against `cap` (null: no limit, so nothing is over). null when no division asks for
 *  more than the limit holds. A draw EQUAL to the limit fits. `divisions` are the ones whose field the template fixes: an any-sport
 *  division's field is chosen in the sheet (the sheet passes the template resolved against that choice). */
export function templateOverLimit(divisions: readonly Pick<CompetitionTemplate["divisions"][number], "entrantCount">[], cap: number | null): TemplateOverLimit | null {
  if (cap === null) return null;
  const draw = divisions.reduce((most, d) => Math.max(most, d.entrantCount), 0);
  return draw > cap ? { draw, cap } : null;
}

/** The sentence key that follows `templates.gallery.overLimit` and names the next step (the one rule every refusal at this limit reads,
 *  `limitStep`): Community is told what holds more, Pro the Event Pass, and a held pass or nothing on sale the shared "contact us" line.
 *  The pass sentence here is not `limitStep.pass`: a card on /c/new belongs to no competition yet, so it cannot say "this competition". */
export function overLimitStepKey(step: LimitStep): "templates.gallery.overLimit.stepUpgrade" | "templates.gallery.overLimit.stepPass" | "limitStep.contact" {
  return step === "pass" ? "templates.gallery.overLimit.stepPass" : step === "contact" ? "limitStep.contact" : "templates.gallery.overLimit.stepUpgrade";
}
