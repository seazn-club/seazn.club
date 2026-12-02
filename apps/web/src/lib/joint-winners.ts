// W4 app B, Task 12 (X-CH-4, X-CH-6): is "Declare joint winners" offered on this fixture? ONE predicate - the server
// (`server/usecases/joint-winners.ts`) and the desk both read it, so the button and the refusal cannot disagree.
//
// Offered on a deciding final (`is_final`, never a third-place match) with BOTH finalists seated and no decided result:
// scheduled, in play (rain stopped it), abandoned awaiting the settle, or held level (`needs_decision`, which a cricket final
// held under CK-KO-1 reaches). The settle stays offered beside it where a sport's rules provide one (X-CH-5, X-ST-1). A final
// already declared (`joint_winners_at`) is no longer offered (it is undone).
//
// W6 app PR B, Task 8 (X-CH-10 <- RB6-C5; owner rulings 267, 305(b)): a double elimination's deciding match is its grand final
// (GF1) while the reset is not owed, or the reset once it is owed - and this one clause says so with no kind and no reset flag.
// A reset is seated if and only if it is owed (`lib/reset-row.ts`, Task 5: `settleReset` is the one writer), so the seat
// requirement below IS the "owed" test: an "if needed" reset and the stored void are unseated and fail it, an owed one holds both
// finalists and passes it. The rule reads the stored row alone - never GF1, never which seat is home.
//
// Client-safe: no runtime import.

/** The statuses a final can hold with no decided result. */
export const JOINT_WINNERS_OPEN_STATUSES: ReadonlySet<string> = new Set(["scheduled", "in_play", "abandoned", "needs_decision"]);

export interface JointWinnersFixture {
  is_final: boolean;
  third_place: boolean;
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  joint_winners_at: string | null;
}

export function jointWinnersOffered(f: JointWinnersFixture): boolean {
  return (
    f.is_final &&
    !f.third_place &&
    f.joint_winners_at === null &&
    JOINT_WINNERS_OPEN_STATUSES.has(f.status) &&
    f.home_entrant_id !== null &&
    f.away_entrant_id !== null
  );
}
