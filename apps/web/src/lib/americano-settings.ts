// W7a app PR A, Task 6 (RB7-B4, RB7-T1; owner rulings 309, 312): an americano or mexicano session's settings — the bye credit and the
// round format (stored key `matchLength`, pre-flight F1: copy calls it "Round format") — read off `stages.config`, and the refusals that
// guard them. One client-safe module: the panel (Task 11) and the standings loader (Task 9) read `americanoSettingsOf`, every write door asks
// `refuseTimedWithoutMinutes`, and the server's PATCH (`usecases/stages/americano-settings.ts`) raises the other two codes from the same table.
//
// Where they are written: a NEW americano or mexicano stage is stored with the defaults by the one create door every path shares
// (`usecases/stage-defaults.ts` `validatedStageConfig`: createStages, replaceStages, a template's stages); `replaceStages` carries a slot's
// own settings across its delete-and-recreate (`stage-graph.ts` `StageCarry`); the organiser changes them with `PATCH /stages/{id}` until a
// fixture of the stage starts. A stage stored before this task has no keys and reads the defaults here (Task 0 census: no backfill).
//
// `timed` (RB7-T1's "Timed rounds", app PR B Task 9): the session plays timed rounds - the stage's fixtures fold under `timed: true`
// (`engine-db/fixture-cfg.ts`) and a scorer may call Time. A timed session needs its round length, a whole number of minutes from
// `ROUND_MINUTES.min` to `ROUND_MINUTES.max` (R24 pick 3: the chips 10, 12, 15, 20 and Other 5-120), so every door that writes the setting
// refuses a timed config without one by name (`AMERICANO_ROUND_MINUTES_REQUIRED`): no stage is stored timed with no length to show.
import { HttpError } from "@/lib/errors";
import { ROUND_MINUTES } from "@/lib/round-minutes";

export { AMERICANO_SETTINGS_DEFAULT, americanoSettingsOf, type AmericanoSettings, type ByeCredit, type MatchLength } from "@/lib/americano-settings-of";
export { ROUND_MINUTES };

export type AmericanoSettingsRefusalCode =
  | "AMERICANO_ROUND_MINUTES_REQUIRED"
  | "AMERICANO_SETTINGS_LOCKED"
  | "STAGE_NOT_AMERICANO"
  | "AMERICANO_ROUNDS_DRAWN"
  | "AMERICANO_COURTS_DRAWN"
  | "MEXICANO_NO_ROUND_COUNT";

/** Each refusal's status and the server's English sentence (Task 10 localises the codes; pre-flight F5). 422 when re-sending can never
 *  succeed; 409 when the stage's state refuses it (play has started). */
export const AMERICANO_SETTINGS_REFUSALS: Readonly<Record<AmericanoSettingsRefusalCode, { status: number; en: string }>> = {
  AMERICANO_ROUND_MINUTES_REQUIRED: {
    status: 422,
    en: `Timed rounds need a round length: choose between ${ROUND_MINUTES.min} and ${ROUND_MINUTES.max} minutes.`,
  },
  AMERICANO_SETTINGS_LOCKED: {
    status: 409,
    en: "The session settings are locked: round 1 has started.",
  },
  STAGE_NOT_AMERICANO: {
    status: 422,
    en: "Only an americano or mexicano stage has session settings.",
  },
  // App PR B Task 10 (RB7-A6; R24 pick 4): the round count is the draw's length, so it changes only before the rounds are drawn.
  AMERICANO_ROUNDS_DRAWN: {
    status: 409,
    en: "The rounds are already drawn, so their number can't change. Undo the draw first to change it.",
  },
  // Fix round 1 (I-3): the courts are the draw's width, so they change only before anything is drawn (a mexicano's round 1 included).
  AMERICANO_COURTS_DRAWN: {
    status: 409,
    en: "The rounds are already drawn on these courts, so the number of courts can't change. Undo the draw first to change it.",
  },
  // RB7-E8: a mexicano draws one round at a time and has no round count.
  MEXICANO_NO_ROUND_COUNT: {
    status: 422,
    en: "A mexicano draws one round at a time, so it has no number of rounds to set.",
  },
};

export function americanoSettingsRefusal(code: AmericanoSettingsRefusalCode, details?: Record<string, unknown>): HttpError {
  const { status, en } = AMERICANO_SETTINGS_REFUSALS[code];
  return new HttpError(status, en, code, details);
}

/** A round length the session can play: a whole number of minutes within `ROUND_MINUTES`. */
export const isRoundMinutes = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= ROUND_MINUTES.min && v <= ROUND_MINUTES.max;

/** RB7-T1 (app PR B Task 9): a config that asks for timed rounds with no playable round length is refused by name, 422
 *  AMERICANO_ROUND_MINUTES_REQUIRED `{ min, max }`. Asked of the config each door WILL store (the body over what the stage or its replaced
 *  slot already holds) by every door that writes the setting: createStages, replaceStages, a template's stages and `PATCH /stages/{id}`.
 *  A game-out config passes whatever minutes it holds (they are read only when timed). */
export function refuseTimedWithoutMinutes(config: Readonly<Record<string, unknown>>): void {
  if (config.matchLength === "timed" && !isRoundMinutes(config.roundMinutes)) {
    throw americanoSettingsRefusal("AMERICANO_ROUND_MINUTES_REQUIRED", { min: ROUND_MINUTES.min, max: ROUND_MINUTES.max });
  }
}
