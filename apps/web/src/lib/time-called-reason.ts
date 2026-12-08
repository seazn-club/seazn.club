// W7a app PR B Task 2 fix round 1 (review I-3a): the reasons a refusal OF a Time (or of anything after one) carries on the wire, with no
// import, so the pad's transport (bundled into tools/bench and tools/matrix, where `@/` does not resolve) reads the same list the server
// answers with. `lib/time-called-policy.ts` re-exports it; the copy for each reason is `lib/americano-error.ts`'s and
// `lib/scoring-vocab.ts`'s.

export const TIME_CALLED_NOT_OFFERED = "TIME_CALLED_NOT_OFFERED";

/** Every reason TIME_CALLED_NOT_OFFERED carries: the app guard's three, then the engine translation's (`not_in_play` is both). */
export const TIME_CALLED_NOT_OFFERED_REASONS = [
  "not_americano",
  "game_out",
  "not_timed",
  "not_in_play",
  "already_decided",
  "time_called",
] as const;
export type TimeCalledReason = (typeof TIME_CALLED_NOT_OFFERED_REASONS)[number];

/** The engine's own reason on an ALREADY_DECIDED after a Time, forwarded verbatim by `server/api-v1/http.ts` on a door that does not
 *  translate it. */
export const TIME_CALLED_FINAL_REASON = "time_called_final";

const NOT_OFFERED: ReadonlySet<string> = new Set(TIME_CALLED_NOT_OFFERED_REASONS);

/** The reason a refusal names when it is a Time's: a TIME_CALLED_NOT_OFFERED reason, or ALREADY_DECIDED `time_called_final`. */
export function timeCalledRefusalReasonOf(code: string | undefined, reason: unknown): string | undefined {
  if (typeof reason !== "string") return undefined;
  if (code === TIME_CALLED_NOT_OFFERED && NOT_OFFERED.has(reason)) return reason;
  if (code === "ALREADY_DECIDED" && reason === TIME_CALLED_FINAL_REASON) return reason;
  return undefined;
}
