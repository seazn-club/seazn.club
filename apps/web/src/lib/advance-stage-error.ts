// What a refused "Start the knockout" press says (P1 group 3, #2). It is `classifyActError`'s named sentences, the ones every
// other stage action on the panel uses, with its two raw-text fallbacks replaced: the server's English never reaches the desk.
import { classifyActError } from "@/lib/classify-act-error";
import { ApiV1Error } from "@/lib/client-v1";
import { SETUP_FAULTS, setupFaultText } from "@/lib/completed-seeding-failed";
import type { Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import { swissRefusalText } from "@/lib/swiss-refusal-text";
import { isSwissRefusalCode } from "@/lib/swiss-refusals";

/** Stands in for the server's message while the panel's classifier words the refusal: seeing it in the answer means the
 *  classifier had no sentence of its own and fell back to the raw text. */
const RAW_TEXT = "\u0000raw-server-text\u0000";

export function advanceErrorText(
  err: unknown,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  msgPlural: (base: string, count: number, vars?: Record<string, string | number>) => string,
  locale: Locale,
  /** Can the next stage be deleted and added again (`AdvanceOffer.restorable`)? */
  restorable: boolean,
): string {
  if (!(err instanceof ApiV1Error)) return msg("schedule.error.advanceFailed");
  if (err.code === SCHEDULE_LOCKED_CODE) return msg("stage.error.scheduleFrozen");
  if (isSwissRefusalCode(err.code)) return swissRefusalText(err.code, err.extra, msg, msgPlural);
  const { text } = classifyActError(new ApiV1Error(RAW_TEXT, err.status, err.code, err.extra), msg, locale);
  if (!text.includes(RAW_TEXT)) return text;
  // A format or rules that cannot be drawn from these results stays so: "reload and press again" never cures it (review round 3). One
  // with a reason of its own was already said above.
  return SETUP_FAULTS.has(err.code ?? "")
    ? msg("schedule.error.seedingFailed", { reason: setupFaultText(restorable, msg) })
    : msg("schedule.error.advanceFailed");
}
