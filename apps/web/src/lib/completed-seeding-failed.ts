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
import { tooFewSeededQualifiersText } from "@/lib/group-precondition";

export const STAGE_COMPLETED_SEEDING_FAILED = "STAGE_COMPLETED_SEEDING_FAILED";

/** The engine's codes for rules or a format that can never be drawn from these results (a STAGE_NOT_READY with no reason among
 *  them: the source is complete by now, so there is nothing to wait for). "Reload and press again" never cures one. */
export const SETUP_FAULTS: ReadonlySet<string> = new Set(["STAGE_NOT_READY", "CONFIG_INVALID", "QUALIFICATION_INVALID"]);

/** What a setup fault says, after "… couldn't be prepared: ". `restorable`: Add stage can put the stage (and any after it) back, so
 *  deleting is a way out; otherwise nothing on the desk is. */
export function setupFaultText(restorable: boolean, msg: (key: MessageKey) => string): string {
  return msg(restorable ? "schedule.error.completedSeedingSetupFault" : "schedule.error.completedSeedingSetupFaultSupport");
}

/** The "completed, but" sentence for a STAGE_COMPLETED_SEEDING_FAILED refusal, in the reader's language - or null for any other error. */
export function completedSeedingFailedText(
  err: unknown,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  locale: Locale = "en",
): string | null {
  if (!(err instanceof ApiV1Error) || err.code !== STAGE_COMPLETED_SEEDING_FAILED) return null;
  // The wrap names the refusal (`cause`, completion.ts) with its numbers. The reader gets that code's own sentence in her
  // language, never `err.message`, which is the server's English: a round-robin refusal (W5 B4 I-1), a seeding one (errors.json),
  // a frozen timetable, the match writer's own refusals, or one generic sentence for anything else.
  const cause = err.extra?.cause;
  const unknown = msg("schedule.error.completedSeedingUnknown");
  const reason = isRoundRobinRefusalCode(cause)
    ? undoRefusalText(cause, err.extra, msg, locale)
    : cause === SCHEDULE_LOCKED_CODE
      ? msg("stage.error.scheduleFrozen")
      : cause === "STAGE_NOT_READY" && err.extra?.reason === "seeded_pool_too_few_qualifiers"
        ? tooFewSeededQualifiersText(err.extra, msg)
        : typeof cause === "string" && SETUP_FAULTS.has(cause)
          ? setupFaultText(err.extra?.restorable === true, msg)
          : typeof cause === "string"
            ? seedingErrorMessage(locale, cause, unknown, err.extra as Record<string, string | number> | undefined)
            : unknown;
  return msg("schedule.error.completedSeedingFailed", { reason });
}
