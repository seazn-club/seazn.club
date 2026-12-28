// LADDER_* error-code -> organiser copy for the ladder console's challenge
// form (`components/v2/ladder-panel.tsx`).
//
// Why this file exists: the panel rendered `err.message` verbatim — the
// server's own English prose — for every refusal, so a Spanish or Dutch
// organiser got an English sentence for the four things they are most likely
// to get wrong while issuing a challenge. `LADDER_ENTRANT_WITHDRAWN` (added
// with the withdrawn-entrant guard) shipped as the fourth instance of that,
// which is what prompted wiring all four rather than one.
//
// There is no server-side i18n in this repo — nothing under `src/server`
// reads Accept-Language and the /api/v1 envelope carries no locale — so the
// server keeps emitting English for non-browser clients and the CODE is what
// the panel translates. Mirrors `seeding-error.ts` and `schedule-error.ts`
// exactly (same `errors` namespace, same bundle-all-four-locales approach,
// same "fallback verbatim, never a raw wire code" contract) rather than
// inventing a third mechanism. A file and namespace of its own on purpose:
// seeding-error.ts's scope note forbids adding codes to ITS list without a
// fresh ruling, and these are not seeding errors.
//
// Not `server-only`: this runs in the panel's catch block, on the client.
import en from "@/dictionaries/en/errors.json";
import es from "@/dictionaries/es/errors.json";
import fr from "@/dictionaries/fr/errors.json";
import nl from "@/dictionaries/nl/errors.json";
import { DEFAULT_LOCALE, type Dict, type Locale } from "@/lib/i18n-constants";
import { t, type TKey } from "@/lib/i18n-runtime";
import type { FinalScoreRefusal } from "@/lib/ladder/final-score";
import { REPORT_CHANGES_MAX, SELF_SERVE_REFUSALS, type SelfServeRefusalCode } from "@/lib/ladder/self-serve";
import { intlLocaleFor } from "@/lib/public-date-locale";

const BY_LOCALE: Record<Locale, Dict> = { en, es, fr, nl };

/** What the server refuses an organiser on a ladder: a challenge, and putting
 *  a player on a rung (the rules: server/usecases/ladder/book.ts), Away and
 *  a cancel (server/usecases/ladder/players.ts, challenges.ts), and a change
 *  of the challenge rules (server/usecases/stages/ladder-settings.ts).
 *  ALL_CAPS_SNAKE wire codes by repo convention (api-v1/schemas/), never i18n
 *  keys themselves. `SCHEDULE_LOCKED` is absent: it already carries its own
 *  code and copy. */
export const LADDER_ERROR_CODES = [
  "LADDER_ENTRANT_FOREIGN",
  "LADDER_ENTRANT_WITHDRAWN",
  "LADDER_CHALLENGE_NOT_UPWARD",
  "LADDER_CHALLENGE_OUT_OF_RANGE",
  "LADDER_CHALLENGE_ALREADY_OPEN",
  "LADDER_CHALLENGE_SENT_LIMIT",
  "LADDER_CHALLENGE_RECEIVED_LIMIT",
  "LADDER_REMATCH_COOLDOWN",
  "LADDER_CHALLENGER_AWAY",
  "LADDER_OPPONENT_AWAY",
  "LADDER_CHALLENGE_DECIDED",
  "LADDER_PLAYER_NOT_ON_LADDER",
  "LADDER_PLACE_PLAYED",
  "LADDER_PLACE_OPEN_CHALLENGE",
  "LADDER_RUNG_OUT_OF_RANGE",
  "LADDER_FINISHED",
  "LADDER_SETTINGS_LOCKED",
  "STAGE_NOT_LADDER",
] as const;
export type LadderErrorCode = (typeof LADDER_ERROR_CODES)[number];

function isLadderErrorCode(code: string): code is LadderErrorCode {
  return (LADDER_ERROR_CODES as readonly string[]).includes(code);
}

/** What the server refuses on a challenge after it is sent: the player's own
 *  steps, and the organiser's accept and confirm for them. That list is
 *  lib/ladder/self-serve.ts's; its words are here with the others. */
const isSelfServeCode = (code: string): code is SelfServeRefusalCode => Object.hasOwn(SELF_SERVE_REFUSALS, code);

/** Why a typed score was refused. Null: the general sentence says it. */
const SCORE_WORDS = {
  not_offered: "ladder.score.not_offered",
  wrong_shape: null,
  unfinished: "ladder.score.unfinished",
  too_many: "ladder.score.too_many",
  impossible_score: "ladder.score.impossible_score",
  level_not_allowed: "ladder.score.level_not_allowed",
  tiebreak_needed: "ladder.score.tiebreak_needed",
  shootout_needed: "ladder.score.shootout_needed",
  toss_differs: "ladder.LADDER_TOSS_DIFFERS",
} as const satisfies Record<FinalScoreRefusal, TKey | null>;

/** The reason a refused score rides along with, in words. The scoring door
 *  has reasons of its own, which are no player's to mend: null for those. */
const scoreWords = (reason: unknown): TKey | null =>
  typeof reason === "string" && Object.hasOwn(SCORE_WORDS, reason) ? SCORE_WORDS[reason as FinalScoreRefusal] : null;

/** What a refusal that names something rides along with: the reach, a limit,
 *  the instant a cooldown ends, or why a score was refused. Optional and
 *  `unknown` because it arrives off the wire: a payload that cannot fill its
 *  sentence must fall back to the server's English one rather than render "at
 *  most undefined places". */
export interface LadderErrorExtra {
  range?: unknown;
  max?: unknown;
  until?: unknown;
  reason?: unknown;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What each code's sentence names; null when the payload cannot say it. */
function varsOf(code: LadderErrorCode, extra: LadderErrorExtra | undefined, locale: Locale): Record<string, string | number> | null {
  switch (code) {
    case "LADDER_CHALLENGE_OUT_OF_RANGE":
      return isNumber(extra?.range) ? { range: extra.range } : null;
    case "LADDER_CHALLENGE_SENT_LIMIT":
    case "LADDER_CHALLENGE_RECEIVED_LIMIT":
    case "LADDER_RUNG_OUT_OF_RANGE":
      return isNumber(extra?.max) ? { max: extra.max } : null;
    case "LADDER_REMATCH_COOLDOWN": {
      const until = typeof extra?.until === "string" ? Date.parse(extra.until) : Number.NaN;
      if (Number.isNaN(until)) return null;
      // With its time, in the reader's own zone: the day alone would promise the whole of it.
      return { until: new Intl.DateTimeFormat(intlLocaleFor(locale), { dateStyle: "long", timeStyle: "short" }).format(until) };
    }
    default:
      return {};
  }
}

/**
 * `ApiV1Error` (code, extra) -> localized organiser copy, or `fallback`
 * verbatim for any code outside the two lists above — never a raw wire code shown
 * to an organiser, and never a guess at copy this pass did not author.
 *
 * One that names a number or a date degrades to `fallback` when the payload
 * cannot supply it: an accurate English sentence reads better than a localized
 * one with a hole in it (the rule `scheduleWindowErrorMessage` already applies
 * to its own dates).
 */
export function ladderErrorMessage(
  locale: Locale,
  code: string,
  extra: LadderErrorExtra | undefined,
  fallback: string,
): string {
  const dict = BY_LOCALE[locale] ?? BY_LOCALE[DEFAULT_LOCALE];
  if (isSelfServeCode(code)) return t(dict, (code === "LADDER_SCORE_INVALID" && scoreWords(extra?.reason)) || `ladder.${code}`, { max: REPORT_CHANGES_MAX });
  if (!isLadderErrorCode(code)) return fallback;
  const vars = varsOf(code, extra, locale);
  return vars === null ? fallback : t(dict, `ladder.${code}`, vars);
}
