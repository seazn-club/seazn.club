// W7a app PR A Task 10 (RB7-R4; pre-flight F5): the americano and mexicano refusals in the organiser's language, off their CODE.
//
// Why this file exists: the server's sentences are English (there is no server-side i18n here; the /api/v1 envelope carries no locale),
// so every refusal the americano/mexicano doors can put in front of an organiser is said from its code - never the wire's English
// (RB7-R4: "every refusal names its reason and what to do instead; never a raw error code"). Modelled on `lib/ladder-error.ts` (one
// allowlist, "fallback, never a raw wire code"), reading the `ui` dictionary as the screens that raise these codes already do.
//
// ONE map (F5): the pair-format refusals (PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE, CHESS_INDIVIDUAL_ONLY) reuse Task 3's
// `divset.err.*` keys through `pairFormatRefusalKey` - no second set. Two americano refusals ride other codes and are said by THEIR
// screen's own module, not here: an abandon's settle (`SETTLE_NOT_APPLICABLE` reason `pair_round_abandon`, the pad's
// `lib/scoring-vocab.ts` ENGINE_ERROR_REASON_KEY) and a stage's own `abandonPolicy: share` (CONFIG_INVALID on the field,
// `lib/config-issue-copy.ts` LOCALIZED_CONFIG_ISSUES, sentence `PAIR_ROUND_SHARE_REFUSED` below). A withdrawal running under a Format
// change (FORMAT_WITHDRAWAL_RUNNING) is the Format dialog's (`lib/format-change.ts`).
//
// No `server-only`: the stage card, the settings forms and the merge dialog read it in their catch blocks.
import type { MessageKey } from "@/lib/messages";
import { pairFormatRefusalKey } from "@/lib/pair-format-rule";
import { AMERICANO_COURT_UNREADABLE_REASON, AMERICANO_NO_COURTS, AMERICANO_TOO_FEW_PLAYERS, MEXICANO_NOT_DRAWN } from "@/lib/americano-door";
import { ROUND_MINUTES } from "@/lib/americano-settings";
import { AMERICANO_ROUNDS } from "@/lib/americano-setup-refusals";
import { TIME_CALLED_NOT_OFFERED_REASONS } from "@/lib/time-called-policy";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Every coded americano/mexicano refusal this module says, by its wire code (ALL_CAPS_SNAKE, repo convention). The STAGE_NOT_READY
 *  reasons (`americano_too_few_players`, `americano_no_courts`, `mexicano_not_drawn`, `americano_court_unreadable`) are said too, off `extra.reason` - STAGE_NOT_READY itself has many other
 *  reasons, so it is not in this list. */
export const AMERICANO_ERROR_CODES = [
  // Task 10: the door and Add match.
  "MEXICANO_ROUND_OPEN",
  "MEXICANO_WITHDRAWAL_RUNNING",
  "STAGE_NOT_MEXICANO",
  "AMERICANO_ADHOC_REFUSED",
  // Task 6: the session settings.
  "AMERICANO_SETTINGS_LOCKED",
  "STAGE_NOT_AMERICANO",
  // App PR B Task 9 (RB7-T1): timed rounds with no round length (PR A's AMERICANO_TIMED_NOT_YET is retired: timed rounds are played).
  "AMERICANO_ROUND_MINUTES_REQUIRED",
  // App PR B Task 10 (RB7-A6, E8; R24 pick 4): the round count, set before the rounds are drawn and never on a mexicano.
  "AMERICANO_ROUNDS_DRAWN",
  "AMERICANO_COURTS_DRAWN",
  "MEXICANO_NO_ROUND_COUNT",
  // Task 7: the no-show.
  "NO_SHOW_NOT_AMERICANO",
  "NO_SHOW_ALREADY_SETTLED",
  "NO_SHOW_PERSON_NOT_SEATED",
  "NO_SHOW_WITHDRAWAL_RUNNING",
  // Task 3 (F5): the pair-format refusals, through Task 3's own keys.
  "PAIR_FORMAT_NEEDS_INDIVIDUALS",
  "PAIR_FORMAT_NEEDS_SCORE",
  "CHESS_INDIVIDUAL_ONLY",
  // Task 9: a team entrant at Generate, and a merge of two persons seated in one round.
  "AMERICANO_TEAM_ENTRANT",
  "MERGE_SEATED_TOGETHER",
  // App PR B Task 2 (engine 12.0.0; RB7-E14, R4): the draw's own refusals (`lib/americano-engine-refusal.ts`), and the Time a fixture
  // does not offer (`lib/time-called-policy.ts`).
  "AMERICANO_FIELD_CAP",
  "AMERICANO_NEEDS_COURT",
  "AMERICANO_ROUNDS_INVALID",
  // App PR B Task 10 fix round 2: more courts than a session fills (N2), and a late add the started session cannot seat (m5).
  "AMERICANO_COURTS_INVALID",
  "AMERICANO_LATE_ENTRY_NEEDS_PERSON",
  // T15 fix round 2: a started session's entry made another player.
  "AMERICANO_ROSTER_LOCKED",
  "AMERICANO_SESSION_PAIR",
  "TIME_CALLED_NOT_OFFERED",
  // App PR B Task 4 (RB7-S3): a sport with no entry in the engine's per-sport points table, through Task 3's key family (F5).
  "PAIR_FORMAT_NO_POINTS_UNIT",
] as const;
export type AmericanoErrorCode = (typeof AMERICANO_ERROR_CODES)[number];

const CODES: ReadonlySet<string> = new Set(AMERICANO_ERROR_CODES);
export const isAmericanoErrorCode = (code: unknown): code is AmericanoErrorCode => typeof code === "string" && CODES.has(code);

/** The STAGE_NOT_READY reasons this module says. */
export const AMERICANO_NOT_READY_REASONS = [AMERICANO_TOO_FEW_PLAYERS, AMERICANO_NO_COURTS, MEXICANO_NOT_DRAWN, AMERICANO_COURT_UNREADABLE_REASON] as const;

/** RB7-G2 (Task 9 fix round 1, m2): the sentence a refused own-stage `abandonPolicy: share` carries on its CONFIG_INVALID issue. One
 *  constant: the server writes it (`refusePairRoundShare`) and `LOCALIZED_CONFIG_ISSUES` matches it to `rules.err.pairRoundShare`. */
export const PAIR_ROUND_SHARE_REFUSED = "An americano or mexicano abandon cannot be shared: the court credits its four players, or in a timed session after Start keeps its score.";

/** Codes whose sentence is one key, no fact to fill. */
const PLAIN_KEY: Readonly<Partial<Record<AmericanoErrorCode, MessageKey>>> = {
  MEXICANO_WITHDRAWAL_RUNNING: "americano.err.MEXICANO_WITHDRAWAL_RUNNING",
  STAGE_NOT_MEXICANO: "americano.err.STAGE_NOT_MEXICANO",
  AMERICANO_SETTINGS_LOCKED: "americano.err.AMERICANO_SETTINGS_LOCKED",
  STAGE_NOT_AMERICANO: "americano.err.STAGE_NOT_AMERICANO",
  AMERICANO_ROUNDS_DRAWN: "americano.err.AMERICANO_ROUNDS_DRAWN",
  AMERICANO_COURTS_DRAWN: "americano.err.AMERICANO_COURTS_DRAWN",
  MEXICANO_NO_ROUND_COUNT: "americano.err.MEXICANO_NO_ROUND_COUNT",
  NO_SHOW_NOT_AMERICANO: "americano.err.NO_SHOW_NOT_AMERICANO",
  NO_SHOW_ALREADY_SETTLED: "americano.err.NO_SHOW_ALREADY_SETTLED",
  NO_SHOW_PERSON_NOT_SEATED: "americano.err.NO_SHOW_PERSON_NOT_SEATED",
  NO_SHOW_WITHDRAWAL_RUNNING: "americano.err.NO_SHOW_WITHDRAWAL_RUNNING",
  AMERICANO_TEAM_ENTRANT: "americano.err.AMERICANO_TEAM_ENTRANT",
  AMERICANO_NEEDS_COURT: "americano.err.AMERICANO_NEEDS_COURT",
  AMERICANO_COURTS_INVALID: "americano.err.AMERICANO_COURTS_INVALID",
  AMERICANO_LATE_ENTRY_NEEDS_PERSON: "americano.err.AMERICANO_LATE_ENTRY_NEEDS_PERSON",
  AMERICANO_ROSTER_LOCKED: "americano.err.AMERICANO_ROSTER_LOCKED",
  AMERICANO_SESSION_PAIR: "americano.err.AMERICANO_SESSION_PAIR",
};

/** TIME_CALLED_NOT_OFFERED's sentence per reason (`TIME_CALLED_NOT_OFFERED_REASONS`, exhaustive: a reason added there is a tsc red here). */
const TIME_CALLED_KEY: Readonly<Record<(typeof TIME_CALLED_NOT_OFFERED_REASONS)[number], MessageKey>> = {
  not_americano: "americano.err.TIME_CALLED_NOT_OFFERED.not_americano",
  game_out: "americano.err.TIME_CALLED_NOT_OFFERED.game_out",
  not_timed: "americano.err.TIME_CALLED_NOT_OFFERED.not_timed",
  not_in_play: "americano.err.TIME_CALLED_NOT_OFFERED.not_in_play",
  already_decided: "americano.err.TIME_CALLED_NOT_OFFERED.already_decided",
  time_called: "americano.err.TIME_CALLED_NOT_OFFERED.time_called",
};

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** An error's wire code and its `extra` (an `ApiV1Error`, an `HttpError`, or any object carrying them). */
function codeAndExtra(err: unknown): { code: unknown; extra: Record<string, unknown> } {
  if (!isObj(err) && !(err instanceof Error)) return { code: undefined, extra: {} };
  const { code, extra } = err as { code?: unknown; extra?: unknown };
  return { code, extra: isObj(extra) ? extra : {} };
}

/**
 * The organiser's sentence for an americano/mexicano refusal, or null when `err` is not one (the caller's own copy then stands). A fact
 * the sentence names (the open courts, the round, the player count) is read off `extra`; when the payload cannot supply it, the sentence
 * that names nothing is used - still in the reader's language, never the server's English, never a hole like "court undefined".
 */
export function americanoErrorText(err: unknown, msg: Msg): string | null {
  const { code, extra } = codeAndExtra(err);
  if (code === "STAGE_NOT_READY") {
    if (extra.reason === AMERICANO_NO_COURTS) return msg("americano.err.noCourts");
    if (extra.reason === MEXICANO_NOT_DRAWN) return msg("americano.err.notDrawn");
    // T15 F1 (review I1): an unreadable court refuses the stored table, Finish and the mexicano draw - named by its round when sent.
    if (extra.reason === AMERICANO_COURT_UNREADABLE_REASON) {
      return isCount(extra.round) && extra.round > 0 ? msg("americano.err.courtUnreadable", { round: extra.round }) : msg("americano.err.courtUnreadableUnnamed");
    }
    if (extra.reason !== AMERICANO_TOO_FEW_PLAYERS) return null;
    if (!isCount(extra.players)) return msg("americano.err.tooFewPlayersUnnamed");
    return extra.players === 0 ? msg("americano.err.noPlayers") : msg("americano.err.tooFewPlayers", { players: extra.players });
  }
  if (!isAmericanoErrorCode(code)) return null;
  const plain = PLAIN_KEY[code];
  if (plain !== undefined) return msg(plain);
  switch (code) {
    case "MEXICANO_ROUND_OPEN": {
      const courts = Array.isArray(extra.courts) ? extra.courts : null;
      if (!isCount(extra.round) || courts === null || courts.length === 0 || !courts.every(isCount)) return msg("americano.err.MEXICANO_ROUND_OPEN.unnamed");
      const vars = { round: extra.round, courts: (courts as number[]).join(", ") };
      return msg(courts.length === 1 ? "americano.err.MEXICANO_ROUND_OPEN.one" : "americano.err.MEXICANO_ROUND_OPEN.many", vars);
    }
    case "AMERICANO_ADHOC_REFUSED":
      return msg(extra.mode === "mexicano" ? "americano.err.AMERICANO_ADHOC_REFUSED.mexicano" : "americano.err.AMERICANO_ADHOC_REFUSED.americano");
    case "AMERICANO_ROUND_MINUTES_REQUIRED":
      // The range is the settings module's (`ROUND_MINUTES`); the wire's `min`/`max` are read first, so the sentence and the refusal agree.
      return msg("americano.err.AMERICANO_ROUND_MINUTES_REQUIRED", {
        min: isCount(extra.min) && extra.min > 0 ? extra.min : ROUND_MINUTES.min,
        max: isCount(extra.max) && extra.max > 0 ? extra.max : ROUND_MINUTES.max,
      });
    case "AMERICANO_ROUNDS_INVALID":
      return msg("americano.err.AMERICANO_ROUNDS_INVALID", {
        min: isCount(extra.min) && extra.min > 0 ? extra.min : AMERICANO_ROUNDS.min,
        max: isCount(extra.max) && extra.max > 0 ? extra.max : AMERICANO_ROUNDS.max,
      });
    case "AMERICANO_FIELD_CAP":
      // Fix round 3 (N-7): a mexicano's next round (`round` on the wire) cannot be split into two sessions: players are withdrawn.
      if (isCount(extra.round) && extra.round > 0 && isCount(extra.players)) {
        return msg("americano.err.AMERICANO_FIELD_CAP.nextRound", { players: extra.players, max: isCount(extra.max) && extra.max > 0 ? extra.max : AMERICANO_MAX_PLAYERS });
      }
      // The cap is the engine's (`AMERICANO_MAX_PLAYERS`); the wire's `max` is read first, so the sentence and the refusal agree.
      return msg("americano.err.AMERICANO_FIELD_CAP", { max: isCount(extra.max) && extra.max > 0 ? extra.max : AMERICANO_MAX_PLAYERS });
    case "TIME_CALLED_NOT_OFFERED": {
      const reason = extra.reason;
      return typeof reason === "string" && Object.hasOwn(TIME_CALLED_KEY, reason)
        ? msg(TIME_CALLED_KEY[reason as keyof typeof TIME_CALLED_KEY])
        : msg("americano.err.TIME_CALLED_NOT_OFFERED.unnamed");
    }
    case "MERGE_SEATED_TOGETHER":
      return isCount(extra.round)
        ? msg("americano.err.MERGE_SEATED_TOGETHER.named", { round: extra.round })
        : msg("americano.err.MERGE_SEATED_TOGETHER.unnamed");
    default: {
      // The pair-format refusals: Task 3's keys (F5), never a second set.
      const key = pairFormatRefusalKey(code, extra);
      if (key === null) throw new Error(`americanoErrorText: code ${code} is listed but has no sentence`);
      return msg(key as MessageKey);
    }
  }
}

/** `americanoErrorText`, or `msg(fallback)` for any other error: never the server's English for a coded refusal (R4). */
export function americanoErrorMessage(err: unknown, msg: Msg, fallback: MessageKey): string {
  return americanoErrorText(err, msg) ?? msg(fallback);
}
