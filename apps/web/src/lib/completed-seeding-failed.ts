// STAGE_COMPLETED_SEEDING_FAILED (completeStage, `server/usecases/stages/completion.ts`): the stage's completion COMMITTED in its own
// transaction and only the next stage's seed proposal failed afterwards. Every door that offers Complete says it the same way: amber,
// "Stage completed — but …" with the carried cause, and a refresh, because the board still shows the stage as open. One home for that
// sentence so the stage rail (`classifyActError`, stages-panel.tsx) and the open-stages warning (`open-stages-warning.tsx`, B5 n1)
// cannot drift apart. Client-safe: no server import.
import { ApiV1Error } from "@/lib/client-v1";
import type { Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { seedingErrorMessage } from "@/lib/seeding-error";
import { isRoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import { undoRefusalText } from "@/lib/undo-refusals";

export const STAGE_COMPLETED_SEEDING_FAILED = "STAGE_COMPLETED_SEEDING_FAILED";

/** The "completed, but" sentence for a STAGE_COMPLETED_SEEDING_FAILED refusal, in the reader's language - or null for any other error. */
export function completedSeedingFailedText(
  err: unknown,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  locale: Locale = "en",
): string | null {
  if (!(err instanceof ApiV1Error) || err.code !== STAGE_COMPLETED_SEEDING_FAILED) return null;
  // The wrap names the refusal (`cause`, completion.ts) with its numbers. The reader gets that code's own sentence in her
  // language, never `err.message`, which is the server's English: a round-robin refusal (W5 B4 I-1), a seeding one (errors.json),
  // a frozen timetable, or one generic sentence for anything else.
  const cause = err.extra?.cause;
  const unknown = msg("schedule.error.completedSeedingUnknown");
  const reason = isRoundRobinRefusalCode(cause)
    ? undoRefusalText(cause, err.extra, msg, locale)
    : cause === SCHEDULE_LOCKED_CODE
      ? msg("stage.error.scheduleFrozen")
      : typeof cause === "string"
        ? seedingErrorMessage(locale, cause, unknown, err.extra as Record<string, string | number> | undefined)
        : unknown;
  return msg("schedule.error.completedSeedingFailed", { reason });
}
