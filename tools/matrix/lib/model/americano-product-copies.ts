// W7a app PR B, Task 12 fix round 1 (ruling C1): the product rules the americano twin (__tests__/model-fake-americano.ts) must COPY, because the modules
// that hold them import the app's `@/` alias, which tools/matrix cannot resolve (`americano-redraw.ts` via `americano-door.ts`, `time-called-policy.ts`).
// Pure and import-free on purpose. `apps/web/src/lib/__tests__/matrix-americano-parity.test.ts` runs both against the product's own functions, so a
// copy that drifts is red THERE. The model never imports this file: its expected values are the rulebook's (americano.ts), so the check cannot be
// satisfied by the twin's copy.

/** americano-redraw.ts `lateJoinRound` / `redrawFromRound` (RB7-O5, O7). */
export function productLateJoinRound(mode: "americano" | "mexicano", rows: readonly { round_no: number; started: boolean }[]): number {
  if (mode === "americano") return rows.reduce((last, r) => (r.started && r.round_no > last ? r.round_no : last), 0) + 1;
  return rows.reduce((hi, r) => (r.round_no > hi ? r.round_no : hi), 0) + 1;
}

/** time-called-policy.ts: `timeCallRefusalReason` (before the fold: game_out, not_in_play) and `timeCalledRefusal` (the engine's `time_called_final` after a Time -> `time_called`). */
export function productTimeGuard(a: { admitted: boolean; status: string; eventType: string; hasTimeCall: boolean }): "game_out" | "not_in_play" | "time_called" | null {
  if (a.eventType === "core.time_called") {
    if (!a.admitted) return "game_out";
    if (a.status === "scheduled") return "not_in_play";
  }
  // The fold refuses any event after an active Time (engine core/events.js) except the ones that do not change the result.
  if (a.hasTimeCall && !["core.note", "core.finalize", "core.void"].includes(a.eventType)) return "time_called";
  return null;
}
