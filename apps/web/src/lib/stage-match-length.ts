// A division can give one of its stages a match length of its own (30 minutes in the groups, 45 in the final). Everything that
// asks "how long is this match" asks here, by the match's stage: the board, the scheduler, Match Day and the reports. A stage
// with no length of its own plays at the division's. Pure, so the server and the browser read the same answer.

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
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : config.matchMinutes;
  };
  return {
    of,
    longest: (stageIds) => (stageIds.length === 0 ? config.matchMinutes : Math.max(...stageIds.map(of))),
  };
}
