// Group 2 (the set sports: tennis, badminton, table tennis, volleyball) — which engine break kinds this design airs a card
// for (groups 1-2 G1, spec §11.4's card column). DATA ONLY: the component that draws them is G5b's.
// `break-mapping.test.ts` holds every list here to the engine's own `naturalBreaks` declarations, so a kind the engine
// adds or renames fails there until a design decides. A set sport carries a card for EVERY kind it declares.
export const SET_BREAK_CARDS: Readonly<Record<string, readonly string[]>> = {
  tennis: ["changeover", "set_end"],
  badminton: ["interval", "game_end"],
  tabletennis: ["timeout", "game_end"],
  volleyball: ["timeout", "set_end"],
};
