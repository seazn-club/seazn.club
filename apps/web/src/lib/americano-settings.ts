// W7a app PR A, Task 6 (RB7-B4, RB7-T1; owner rulings 309, 312): an americano or mexicano session's settings — the bye credit and the
// round format (stored key `matchLength`, pre-flight F1: copy calls it "Round format") — read off `stages.config`, and the refusals that
// guard them. One client-safe module: the panel (Task 11) and the standings loader (Task 9) read `americanoSettingsOf`, every write door asks
// `refuseTimedUntilPrB`, and the server's PATCH (`usecases/stages/americano-settings.ts`) raises the other two codes from the same table.
//
// Where they are written: a NEW americano or mexicano stage is stored with the defaults by the one create door every path shares
// (`usecases/stage-defaults.ts` `validatedStageConfig`: createStages, replaceStages, a template's stages); `replaceStages` carries a slot's
// own settings across its delete-and-recreate (`stage-graph.ts` `StageCarry`); the organiser changes them with `PATCH /stages/{id}` until a
// fixture of the stage starts. A stage stored before this task has no keys and reads the defaults here (Task 0 census: no backfill).
//
// `timed` (RB7-T1's "Timed rounds") is stored vocabulary that PR A cannot play: the Time call, the timed draw and the fold arrive with app PR B.
// Until then every door refuses it by name (`AMERICANO_TIMED_NOT_YET`), so no stage can be stored in a mode nothing reads.
import { HttpError } from "@/lib/errors";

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

export type AmericanoSettingsRefusalCode = "AMERICANO_TIMED_NOT_YET" | "AMERICANO_SETTINGS_LOCKED" | "STAGE_NOT_AMERICANO";

/** Each refusal's status and the server's English sentence (Task 10 localises the codes; pre-flight F5). 422 when re-sending can never
 *  succeed; 409 when the stage's state refuses it (play has started). */
export const AMERICANO_SETTINGS_REFUSALS: Readonly<Record<AmericanoSettingsRefusalCode, { status: number; en: string }>> = {
  AMERICANO_TIMED_NOT_YET: {
    status: 422,
    en: "Timed rounds are not available yet. Choose “Play the game out” for the round format.",
  },
  AMERICANO_SETTINGS_LOCKED: {
    status: 409,
    en: "The session settings are locked: round 1 has started.",
  },
  STAGE_NOT_AMERICANO: {
    status: 422,
    en: "Only an americano or mexicano stage has session settings.",
  },
};

export function americanoSettingsRefusal(code: AmericanoSettingsRefusalCode, details?: Record<string, unknown>): HttpError {
  const { status, en } = AMERICANO_SETTINGS_REFUSALS[code];
  return new HttpError(status, en, code, details);
}

/** RB7-T1 until app PR B: a config that asks for timed rounds is refused by name, 422 AMERICANO_TIMED_NOT_YET. Asked by every door that
 *  writes the setting: createStages, replaceStages, a template's stages and `PATCH /stages/{id}`. */
export function refuseTimedUntilPrB(config: Readonly<Record<string, unknown>>): void {
  if (config.matchLength === "timed") throw americanoSettingsRefusal("AMERICANO_TIMED_NOT_YET");
}
