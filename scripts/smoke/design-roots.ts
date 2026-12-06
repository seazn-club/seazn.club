// The smoke suite's design-root table, and the two pure reads over it (`suites/streamOverlay.ts` calls both). They live apart from the
// suite so a vitest case can drive them: the suite itself is a script that opens sessions and talks to a server at import.
//
// This file loads under `node --experimental-strip-types`: it imports nothing, and a design's JSX or an `@/` alias cannot reach it.

/** The design root each shipped design draws, as its markup spells it (anchored on `data-testid="`: a bare probe would pass on
 *  React's `$undefined`). A design not named here fails BY NAME in `designRootFromSource`, so a new design owes its row.
 *  Several constants may share ONE markup string: football, hockey and ice hockey draw the same clock-and-goal root, and the four set sports the same set root. */
export const DESIGN_ROOT_MARKUP: Readonly<Record<string, string>> = {
  CRICKET_DESIGN: 'data-testid="cricket-design"',
  LEGACY_BUG_DESIGN: 'data-testid="ovl-template"',
  // Groups 1-2 G4b: football, hockey and ice hockey draw the clock-and-goal design (its root, `ovl-design-clock-goal`).
  CLOCK_GOAL_FOOTBALL: 'data-testid="ovl-design-clock-goal"',
  CLOCK_GOAL_HOCKEY: 'data-testid="ovl-design-clock-goal"',
  CLOCK_GOAL_ICEHOCKEY: 'data-testid="ovl-design-clock-goal"',
  // Groups 1-2 G5b: tennis, badminton, table tennis and volleyball draw the set design (its root, `ovl-design-set`).
  SET_TENNIS: 'data-testid="ovl-design-set"',
  SET_BADMINTON: 'data-testid="ovl-design-set"',
  SET_TABLETENNIS: 'data-testid="ovl-design-set"',
  SET_VOLLEYBALL: 'data-testid="ovl-design-set"',
  // Group 3 H6-H8: carrom, generic and chess draw the "other" design (its root, `ovl-design-other`) through one factory. One root, three constants.
  OTHER_CARROM: 'data-testid="ovl-design-other"',
  OTHER_GENERIC: 'data-testid="ovl-design-other"',
  OTHER_CHESS: 'data-testid="ovl-design-other"',
};

/** The design the sport's page draws, READ THROUGH THE DECLARATION: `designs/index.ts`'s `DESIGN_BY_SPORT` row, parsed as text
 *  (the script cannot import the design's JSX). The expected root follows the table, so a sport's switch moves this check with it. */
export function designRootFromSource(src: string, sportKey: string): { constant: string; markup: string } {
  const row = new RegExp(`^\\s*${sportKey}:\\s*([A-Z_]+),\\s*$`, "m").exec(src);
  if (row === null) throw new Error(`designs/index.ts has no DESIGN_BY_SPORT row for "${sportKey}"`);
  const markup = DESIGN_ROOT_MARKUP[row[1]];
  if (markup === undefined) throw new Error(`smoke: ${row[1]} (the ${sportKey} row) has no root markup in DESIGN_ROOT_MARKUP`);
  return { constant: row[1], markup };
}

/** The root markups a page must NOT carry when it draws `markup`: every OTHER distinct markup string in the table. Compared by
 *  MARKUP, never by constant: three constants share the clock-and-goal root, so a by-constant filter left a football page's own root
 *  in its "other designs" set and the check could never pass. `names` lists the constants behind each, for the check's label. */
export function otherRootMarkups(markup: string): { markup: string; names: string[] }[] {
  const byMarkup = new Map<string, string[]>();
  for (const [constant, m] of Object.entries(DESIGN_ROOT_MARKUP)) {
    if (m !== markup) byMarkup.set(m, [...(byMarkup.get(m) ?? []), constant]);
  }
  return [...byMarkup].map(([m, names]) => ({ markup: m, names }));
}
