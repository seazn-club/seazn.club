// A division can give one of its stages a match length of its own (30 minutes in the groups, 45 in the final). Everything that
// asks "how long is this match" asks here, by the match's stage: the board, the scheduler, Match Day and the reports. A stage
// with no length of its own plays at the division's. Pure, so the server and the browser read the same answer.
import { DEFAULT_MATCH_MINUTES } from "@/lib/division-phase";
import { defaultMatchMinutes } from "@/lib/match-length";

/** The longest a match can be set to: a whole day, the same ceiling as the settings schema (`ScheduleConfig`). */
const MAX_MATCH_MINUTES = 24 * 60;

/** The part of a division's schedule config this reads. `stageMatchMinutes` is absent on a division saved before the setting. */
export interface MatchLengthConfig {
  matchMinutes: number;
  stageMatchMinutes?: Readonly<Record<string, number>> | null;
}

export interface MatchLengths {
  /** The length of a match in this stage, in minutes. */
  of(stageId: string): number;
  /** The longest length among these stages: what one run that holds several stages places every match with. No stage gives the
   *  division's own length. */
  longest(stageIds: readonly string[]): number;
}

export function matchLengths(config: MatchLengthConfig): MatchLengths {
  const own = config.stageMatchMinutes ?? {};
  const of = (stageId: string): number => {
    const v = Object.hasOwn(own, stageId) ? own[stageId] : undefined;
    // The schema's own bounds: a stored value outside them is not a length, so the stage plays at the division's.
    return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_MATCH_MINUTES ? v : config.matchMinutes;
  };
  return {
    of,
    longest: (stageIds) => (stageIds.length === 0 ? config.matchMinutes : Math.max(...stageIds.map(of))),
  };
}

/** A division's stored schedule config, or, when it has never saved one, its sport's usual match length (a 5-a-side match is 40
 *  minutes, not the schema's 30). The ONE rule for a division with no settings row: `loadSettings` and every reader that takes the
 *  stored row itself (a join, a batch) ask it, so the board, the officials and Needs you measure the same match. */
export function storedScheduleConfig<C extends object>(
  stored: C | null | undefined,
  division: { sport_key: string; variant_key: string | null },
): C | { matchMinutes: number } {
  return stored ?? { matchMinutes: defaultMatchMinutes(division.sport_key, division.variant_key) };
}

/** `matchLengths` for a reader that holds the stored row (possibly none) and the division's sport. */
export function divisionMatchLengths(
  stored: Partial<MatchLengthConfig> | null | undefined,
  division: { sport_key: string; variant_key: string | null },
): MatchLengths {
  const config: Partial<MatchLengthConfig> = storedScheduleConfig(stored, division);
  return matchLengths({ matchMinutes: config.matchMinutes ?? DEFAULT_MATCH_MINUTES, stageMatchMinutes: config.stageMatchMinutes });
}
