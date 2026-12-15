// How a stage kind's round sequence is ordered, as one client-safe fact (X-SW-31). It lives here, not in
// `server/usecases/schedule/rounds.ts` (a `server-only` module), so the board can ask the SAME question the scheduler
// asks without a second list of format names. `rounds.ts` re-exports it, so every server reader is unchanged.

/**
 * X-SW-31, THE one helper: how a stage kind's round sequence is ordered. A Swiss
 * stage's rounds are separated by an END barrier (round r+1 starts after round
 * r's last board ends: each round seats every player once, so a later round
 * cannot be paired, let alone played, before the earlier one is over). An
 * americano stage (americano and mexicano) takes the same barrier (W7a app PR B,
 * ruling "round order"): its players play round after round, and a mexicano
 * round is drawn from the previous round's table; a
 * league's or a group's rounds keep the C1 start floor (absent = "start"),
 * because a round-robin's later boards are drawn up front and may overlap.
 * Read by `roundFieldsFor` and nowhere else on the server; a producer never branches on
 * a stage kind itself.
 */
export function roundBarrierFor(stageKind: string): "end" | undefined {
  return stageKind === "swiss" || stageKind === "americano" ? "end" : undefined;
}
