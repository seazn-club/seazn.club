// The session settings READER (W7a app PR A Task 6; RB7-B4, RB7-T1), moved verbatim out of `lib/americano-settings.ts` by app PR B Task 9
// and re-exported there: import-free on purpose, so a module loaded under plain node's type stripping can read a stage's round format.
// `engine-db/fixture-cfg.ts` (the stage layer's `timed` flag) reads it, and fixture-cfg is loaded by `scripts/w2d/post-deploy-pin.ts`
// through `engine-db/table-rules.ts`: the refusals beside this reader build an `HttpError`, whose constructor parameter properties
// strip-only node cannot load. Callers import `@/lib/americano-settings`, which re-exports all of this.
export type ByeCredit = "average" | "none";
export type MatchLength = "game_out" | "timed";

export interface AmericanoSettings {
  byeCredit: ByeCredit;
  matchLength: MatchLength;
  roundMinutes: number | null;
}

/** RB7-B4: the bye credit opens at "Own average (default)"; RB7-T1: the round format at "Play the game out" (PR A plays no other). */
export const AMERICANO_SETTINGS_DEFAULT: AmericanoSettings = { byeCredit: "average", matchLength: "game_out", roundMinutes: null };

const BYE_CREDITS: ReadonlySet<string> = new Set<ByeCredit>(["average", "none"]);
const MATCH_LENGTHS: ReadonlySet<string> = new Set<MatchLength>(["game_out", "timed"]);

/** The session settings a stage's config holds; a missing (or unreadable) key reads as its default, so a stage stored before Task 6 plays
 *  the defaults without a migration. */
export function americanoSettingsOf(config: Readonly<Record<string, unknown>> | null): AmericanoSettings {
  const byeCredit = config?.byeCredit;
  const matchLength = config?.matchLength;
  const roundMinutes = config?.roundMinutes;
  return {
    byeCredit: typeof byeCredit === "string" && BYE_CREDITS.has(byeCredit) ? (byeCredit as ByeCredit) : AMERICANO_SETTINGS_DEFAULT.byeCredit,
    matchLength: typeof matchLength === "string" && MATCH_LENGTHS.has(matchLength) ? (matchLength as MatchLength) : AMERICANO_SETTINGS_DEFAULT.matchLength,
    roundMinutes: typeof roundMinutes === "number" && Number.isInteger(roundMinutes) ? roundMinutes : AMERICANO_SETTINGS_DEFAULT.roundMinutes,
  };
}
