// Group 3 H9 (the "other" design) - which engine break kinds this design airs a card for: carrom's two, the board end (minor, K13) and the game end (major, K14).
// DATA ONLY: the component that draws them is `carrom/break-card.tsx`. `break-mapping.test.ts` holds this list to the engine's own `naturalBreaks` declaration, so a kind
// the engine adds or renames fails there until the design decides. Chess (`boardgame`) and generic declare no natural break, so they have no row.
export const OTHER_BREAK_CARDS: Readonly<Record<string, readonly string[]>> = {
  carrom: ["board_end", "game_end"],
};
