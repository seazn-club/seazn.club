// P0 (staging match #1): a match was started with NO lineup saved for either side. The editor had shown "11/11 starting"
// from an unsaved draft, the organiser pressed Start match, and the lineup was then locked ("lineup is locked once a
// fixture is in_play") while the pad, which reads saved rows only, said "No roster available yet." Nobody could score.
//
// THE RULE, one authority for the server (`putLineup`) and the console (which side's editor is editable, whether the
// pad offers a way to the editor): a side that has NO saved lineup rows may still save one while the fixture is in
// play, provided nothing has been scored yet.
//
// Why that is safe, from the engine (not a hope). The lineup is not an event: every fold re-reads the saved rows as
// `init(cfg, lineups)`, so a row added later changes the input of every fold of that ledger. For a ledger that holds
// only `core.start` and a toss, nothing recorded depends on the lineup (cricket's `state.orders` is written once, by
// `init`; a ball needs openers in it, and `createInnings` refuses a batting order under two). Once anything else is
// on the ledger the claim is no longer true: cricket's all-out threshold (`allOutWickets`) and DLS scale read
// `orders.length`, so adding a squad would move an innings result already recorded. That is refused, never guessed.
//
// A side that already HAS rows stays locked in play: a replacement of saved rows could change who a recorded event
// names. A finalised, abandoned or cancelled fixture never takes a lineup.

/** The event types that may stand on a fixture's ledger while a lineup can still be saved late: the start and a toss.
 *  An explicit list rather than "ends in .toss": a toss event this list does not know refuses the late save (safe),
 *  and a test sweeps every shipped module's event types against it, so a new toss cannot be missed. */
export const PRE_PLAY_EVENT_TYPES: readonly string[] = ["core.start", "cricket.toss", "carrom.toss", "tennis.toss"];

/** Why a lineup save is refused (the server's 422 and the console's read-only editor share these). */
export type LineupSaveRefusal =
  /** The fixture is not scheduled or in play: it is decided, abandoned or cancelled. */
  | "status"
  /** In play, and this side already has saved rows. */
  | "has_saved_rows"
  /** In play, and something beyond the start and a toss is on the ledger. */
  | "play_recorded";

export interface LineupSaveFacts {
  status: string;
  /** This side already has saved lineup rows for this fixture. */
  sideHasSavedRows: boolean;
  /** Every event type on the fixture's ledger, voided or not. Voided events count: the void is itself an event, and a
   *  ledger that has been played on is not one a squad should be added to. */
  ledgerEventTypes: readonly string[];
}

/** `null` when this side's lineup may be saved now; otherwise the reason it may not. */
export function lineupSaveRefusal(f: LineupSaveFacts): LineupSaveRefusal | null {
  if (f.status === "scheduled") return null;
  if (f.status !== "in_play") return "status";
  if (f.sideHasSavedRows) return "has_saved_rows";
  if (f.ledgerEventTypes.some((type) => !PRE_PLAY_EVENT_TYPES.includes(type))) return "play_recorded";
  return null;
}
