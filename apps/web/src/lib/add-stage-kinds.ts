// The stage kinds the desk's Add stage form offers (components/v2/stages-panel.tsx), and so the only ones a deleted stage can be put
// back as. A refusal names "delete the stage" as its way out only where this holds: deleting a group or a page playoff loses it for
// good. Client and server safe.
export const ADD_STAGE_KINDS = ["knockout", "stepladder", "double_elim"] as const;

/** Can the organiser delete these stages (a stage and every one after it) and add each of them again? Nothing listed: no. */
export function addStageCanRestore(kinds: readonly string[]): boolean {
  return kinds.length > 0 && kinds.every((kind) => (ADD_STAGE_KINDS as readonly string[]).includes(kind));
}
