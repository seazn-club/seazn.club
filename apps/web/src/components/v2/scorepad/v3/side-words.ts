// What the pad calls each side where it says the side word ("Goal / Home", the HOME over a half you tap, "Serving Home",
// "Rally recorded — Home"). Every v3 skin says it through ONE key per side, `scorepad.attribution.home`/`.away`
// (each skin's `SIDE_LABEL`), resolved by the `t` the skin factory and the chassis are handed.
//
// G9 #110 (owner, 2026-12-21): every side whose entrant has a non-blank name is called by that name, in every sport and
// mode. A side whose name is blank keeps its side word (Home/Away), the only thing left to call it. This replaces the
// controller rulings of 2026-11-12 (only a side with no members) and 2026-11-13 (both sides, when either had none).
//
// One seam for every skin rather than ~90 call sites: `ScorePad` (registry.tsx) builds the words from the two entrant
// names and wraps BOTH translators with them — the one the skin factory is built with and the chassis's own
// (`PadHostV3`, which receives the words as a prop). A sheet step that asks about one side says `{side}` in its title and
// guided-sheet.tsx fills it through the same `t`. Driven end to end by __tests__/side-names.test.tsx.
import type { TFn } from "./context-strip";
import type { PadHostView } from "./types";

type Side = "home" | "away";

/** The side-word keys every skin's `SIDE_LABEL` resolves. */
export const SIDE_WORD_KEY: Readonly<Record<Side, string>> = {
  home: "scorepad.attribution.home",
  away: "scorepad.attribution.away",
};

/** The name each side is called by in place of its side word: every side with a non-blank name has one. */
export type SideWords = Readonly<Partial<Record<Side, string>>>;

export function sideWordsFrom(entrantNames: PadHostView["entrantNames"]): SideWords {
  const names: Partial<Record<Side, string>> = {};
  for (const side of ["home", "away"] as const) {
    const name = entrantNames[side]?.trim();
    if (name) names[side] = name;
  }
  return names;
}

/** `t`, except that a side's word key resolves to that side's name where `words` has one. Any other key, and a side
 *  without a word, goes to `t` untouched; no words at all hands back `t` itself. */
export function withSideWords(t: TFn, words: SideWords): TFn {
  const { home, away } = words;
  if (home === undefined && away === undefined) return t;
  return (key, vars) => {
    if (key === SIDE_WORD_KEY.home && home !== undefined) return home;
    if (key === SIDE_WORD_KEY.away && away !== undefined) return away;
    return t(key, vars);
  };
}
