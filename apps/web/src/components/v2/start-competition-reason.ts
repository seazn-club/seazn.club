// Start competition (owner-approved 2026-12-22): one blocked division's reason, in the reader's language.
//
// `reason` is the refusal that division's own POST /divisions/{id}/start answers with (status, code, sentence, extra -
// `errorEnvelopeOf` on the server), so it is told apart by the same helpers and in the same order as the division page's
// Start (`launch-actions.tsx`): a named refusal reads its table's sentence, never the server's English. What the division page
// offers beside a refusal (Update draw, Use shared, the gate dialog, the upgrade) is reached by the row's Open division link.
import { ApiV1Error } from "@/lib/client-v1";
import type { MessageKey } from "@/lib/messages";
import { PUBLISH_BLOCKED, PUBLISH_UNACKNOWLEDGED } from "@/lib/schedule-board";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import { isSwissRefusalCode } from "@/lib/swiss-refusals";
import { swissRefusalText } from "@/lib/swiss-refusal-text";
import { isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { isDoubleElimRefusalCode, doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { americanoErrorText } from "@/lib/americano-error";
import { isRoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { undoRefusalText } from "@/lib/undo-refusals";
import { stageReadyRefusalText } from "@/lib/stage-ready-refusal";
import { tooFewOfferFrom } from "@/components/v2/third-place-use-shared";
import { featureReason } from "@/lib/feature-copy";

export interface StartReason {
  status: number;
  code: string;
  message: string;
  extra?: Record<string, unknown>;
}

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;
type MsgPlural = (key: string, count: number, vars?: Record<string, string | number>) => string;

export function startCompetitionReasonText(reason: StartReason, msg: Msg, msgPlural: MsgPlural, locale: string): string {
  // A server fault, not a refusal: nothing to fix on the division, so it says to try again.
  if (reason.status >= 500) return msg("startAll.reason.failed");
  const extra = reason.extra ?? {};
  const err = new ApiV1Error(reason.message, reason.status, reason.code, extra);
  if (reason.code === "PAYMENT_REQUIRED") return msg("startAll.reason.plan");
  if (reason.code === PUBLISH_BLOCKED) return msg("startAll.reason.conflicts");
  if (reason.code === PUBLISH_UNACKNOWLEDGED) return msg("startAll.reason.warnings");
  if (isSwissRefusalCode(reason.code)) return swissRefusalText(reason.code, extra, msg, msgPlural);
  const tooFew = tooFewOfferFrom(err);
  if (tooFew !== null) return msg("thirdPlace.tooFewCount", { count: tooFew.entrants });
  if (isKnockoutRefusalCode(reason.code)) return knockoutRefusalText(reason.code, extra, msg);
  if (isDoubleElimRefusalCode(reason.code)) return doubleElimRefusalText(reason.code, extra, msg);
  if (isRoundRobinRefusalCode(reason.code)) return undoRefusalText(reason.code, extra, msg, locale);
  const americano = americanoErrorText(err, msg);
  if (americano !== null) return americano;
  // P2 #314: no stage yet, or a stage with fewer than 2 entrants to draw - the sentence that says what to do next.
  const stageReady = stageReadyRefusalText(err, msg);
  if (stageReady !== null) return stageReady;
  if (reason.code === SCHEDULE_LOCKED_CODE) return msg("stage.error.scheduleFrozen");
  if (reason.code === "STAGE_NOT_READY") return msg("startAll.reason.notReady");
  return msg("startAll.reason.other");
}

/** Why a draft competition was not published once its divisions started (`result.publish.reason`), shown under the "could not
 *  be published" line. The division sentences above do not fit (they send the reader to a division). A 402 - the
 *  public-dashboard or active-competition limit, the realistic refusal - reads the human sentence the 402 carries
 *  (`extra.reason`, the copy <UpgradeGate> shows, feature-copy.ts), never its raw "Plan upgrade required: <key>" message; any
 *  other refusal is the server's own plain sentence. A server fault adds nothing: the line already says to publish from settings. */
export function publishRefusalText(reason: StartReason | undefined): string | null {
  if (!reason || reason.status >= 500) return null;
  if (reason.code === "PAYMENT_REQUIRED") {
    const extra = reason.extra ?? {};
    if (typeof extra.reason === "string" && extra.reason !== "") return extra.reason;
    return featureReason(typeof extra.feature_key === "string" ? extra.feature_key : "");
  }
  return reason.message === "" ? null : reason.message;
}
