// Group 1 (the clock-and-goal sports: football, hockey, ice hockey) — which engine break kinds this design airs a card for
// (groups 1-2 G1, spec §11.4's card column). DATA ONLY: the component that draws them is G4b's. `break-mapping.test.ts`
// holds every list here to the engine's own `naturalBreaks` declarations, so a kind the engine adds or renames fails
// there until a design decides.
//
// The kinds are the engine module's, verbatim (`module.naturalBreaks.kinds`): football and hockey/ice hockey's shootout
// break, the period and half-time breaks. `after_goal` is the one declared break a clock-goal design never carries a card
// for (a goal is a score moment, not a break — it airs as the slab), so it is the named exception below.
export const CLOCK_GOAL_BREAK_CARDS: Readonly<Record<string, readonly string[]>> = {
  football: ["half_time", "period_end", "shootout_break"],
  hockey: ["quarter_end", "half_time", "shootout_break"],
  icehockey: ["period_end", "shootout_break"],
};

/** The declared break kinds a clock-goal design deliberately draws NO card for — the design's named exception. */
export const NO_CARD_BREAKS: readonly string[] = ["after_goal"];
