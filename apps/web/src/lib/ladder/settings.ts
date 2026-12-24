// A ladder's challenge rules (W7b; rulebook-W7 RB7-D14 to D18, D21): the limits an organiser may set until the first challenge, their
// defaults and their bounds. The ONE declaration of all three. The API schema, `issueChallenge`, the lock (usecases/stages/
// ladder-settings.ts) and the console read it from here.
//
// They live on `stages.config` under these names, each optional: a ladder that never set one reads the default here, and nothing
// writes the defaults into a new stage.
//
// No imports: api-v1/schemas loads this file bare (node --experimental-strip-types), and client code reads it.

/** `default` is the rulebook's number; the bounds are ours. */
export const LADDER_SETTINGS = {
  /** D14: how many places up a challenge reaches, counting only players still in the field. */
  challengeRange: { default: 3, min: 1, max: 100 },
  /** D15: how many open challenges a player may have sent. */
  maxOpenSent: { default: 1, min: 1, max: 10 },
  /** D15: how many open challenges a player may have received. */
  maxOpenReceived: { default: 1, min: 1, max: 10 },
  /** D16: how many days the player challenged has to reply. */
  replyDays: { default: 3, min: 1, max: 30 },
  /** D17: how many days the two have to play once it is accepted. */
  playDays: { default: 14, min: 1, max: 90 },
  /** D18: how many days the same two players wait before they meet again; 0 is no wait. */
  rematchCooldownDays: { default: 7, min: 0, max: 90 },
} as const;

export type LadderSettingKey = keyof typeof LADDER_SETTINGS;
export type LadderSettings = Record<LadderSettingKey, number>;

export const LADDER_SETTING_KEYS = Object.keys(LADDER_SETTINGS) as LadderSettingKey[];

/** What a value of the limit has to be, for the API's documentation and its refusal: "a whole number from 1 to 10". */
export const ladderSettingBounds = (key: LadderSettingKey): string => `a whole number from ${LADDER_SETTINGS[key].min} to ${LADDER_SETTINGS[key].max}`;

/** The limits a ladder plays by: what its config stores, and the default for each it does not. */
export function ladderSettingsOf(config: Readonly<Record<string, unknown>> | null | undefined): LadderSettings {
  return Object.fromEntries(
    LADDER_SETTING_KEYS.map((key) => {
      const stored = config?.[key];
      return [key, typeof stored === "number" ? stored : LADDER_SETTINGS[key].default];
    }),
  ) as LadderSettings;
}
