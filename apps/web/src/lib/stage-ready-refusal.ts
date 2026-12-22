// P2 #314: two refusals a draw or a Start meets reached the organiser as the server's developer English ("division has no stages
// to start", "need at least 2 active entrants to generate"), with no next step. Each now rides a code or a reason the reader maps
// to its own sentence, the house pattern of `generatePreconditionMessage` (lib/classify-act-error.ts): a code this reader knows maps
// to a dictionary sentence; anything else is null and the caller keeps its own handling.
//
// Pure and client-safe: no server imports. The server throws with these constants, so the two ends cannot drift.
import type { MessageKey } from "@/lib/messages";

/** `STAGE_NOT_READY`'s reason when a stage has fewer than 2 active entrants to draw (generate-tx.ts, swiss-gen.ts). */
export const TOO_FEW_ENTRANTS_REASON = "too_few_entrants";
/** Start refused because the division has no stage yet (schedule/publish.ts `startDivision`). */
export const DIVISION_NO_STAGES = "DIVISION_NO_STAGES";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** The sentence for one of these refusals, in the reader's language with what to do next; null for any other error. */
export function stageReadyRefusalText(err: unknown, msg: Msg): string | null {
  if (typeof err !== "object" || err === null) return null;
  const { code, extra } = err as { code?: unknown; extra?: unknown };
  if (code === DIVISION_NO_STAGES) return msg("schedule.error.noStagesToStart");
  const reason = typeof extra === "object" && extra !== null ? (extra as { reason?: unknown }).reason : undefined;
  if (code === "STAGE_NOT_READY" && reason === TOO_FEW_ENTRANTS_REASON) return msg("schedule.error.tooFewEntrants");
  return null;
}
