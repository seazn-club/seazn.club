// W6 double elimination, app PR A, Task 11 (RB6-E1, RB6-E2). Every refusal the double-elimination work raises, in ONE client-safe table: the wire
// code, its HTTP status, the server's English sentence and the `doubleElim.refusal.<CODE>` key a screen renders in the reader's language. The
// server builds its error from this row (`server/usecases/double-elim-refusal.ts`), so the code, the status and the English cannot drift apart
// between the throw site and the screen — the shape of `lib/knockout-refusals.ts`. App PR B adds its reset refusals to this table (Task 7: the
// two a reset can raise; Task 9: the two the reset setting can raise).
//
// Status: 422 when the request can never succeed as sent (re-sending it changes nothing); the organiser's way out is to add entrants.
//
// Client-safe AND strip-types-safe: no runtime import at all, and only `import type` for `MessageKey`.
// `lib/__tests__/double-elim-refusals.test.ts` pins the table against the rulebook's code list and the four dictionaries.
import type { MessageKey } from "@/lib/messages";

export type DoubleElimRefusalCode =
  // RB6-E1, RB6-E2: Generate, Start or Rebuild of a double elimination on 0 or 1 entrants. Thrown by the app before any engine call.
  | "DE_TOO_FEW_ENTRANTS"
  // App PR B Task 0 Step 6c: an Undo, Redo or save-point restore that would put back a double-elimination line with no `ext_key` (a snapshot
  // written before 2026-09-23 carried none, or a live row of the stage holds the key since). The lane of a bracket row is read from its key, so
  // a laneless row would make completion refuse `lane_missing`: the step is refused whole, by name, and nothing is written.
  | "DE_SNAPSHOT_HAS_NO_LANE"
  // App PR B Task 7 (X-DE-12, RB6-G7, owner ruling 298): an abandon (or a No result, or a void) of a grand-final reset the losers-lane finalist EARNED
  // is refused, whoever sends it. The organiser's ways out are a result, a walkover, joint winners or the vacant title.
  | "RESET_OWED_NEEDS_A_RESULT"
  // App PR B Task 7 (X-DE-12, RB6-G9): once the reset has started, a correction (or a take-back) that would change the winner of GF1 is refused. A
  // same-winner score fix is not. The refusal `hasStarted` already gave as NEXT_MATCH_STARTED, said in the reset's own words.
  | "GRAND_FINAL_WINNER_LOCKED"
  // App PR B Task 8, minor round (X-CH-10): the same lock when the reset was settled by a JOINT ruling. The reset holds no event, so "Void the reset first" is a shut door
  // (a void of it is refused); the way back is the ruling's own Undo. A row of its own, so every screen and the pad say the right remedy from the code alone.
  | "GRAND_FINAL_WINNER_LOCKED_JOINT"
  // App PR B Task 9 (X-DE-9, RB6-G3, owner ruling 305(a)): the reset setting (`PATCH /stages/{id}` `{ bracketReset }`) cannot change once the FIRST grand final has a
  // result - any settled state of it (played, a walkover, joint winners, the vacant title, the stage complete). 422: re-sending changes nothing.
  | "RESET_SETTING_LOCKED"
  // App PR B Task 9: the same PATCH on a stage that is not a double elimination (a knockout, a league, a Swiss...) has no reset to switch.
  | "STAGE_NOT_DOUBLE_ELIM"
  // W6 draw follow-up, review m1 (RB4-D6, RB6-D2): `config.slotOrder` and `config.byes` are the knockout's API-only draw override. A double elimination
  // never reads either (its winners' bracket is drawn by the seeds on the fold and the stage's own draw seed), so a stage write that carries one is
  // refused by name at create and replace, rather than silently laying the field out in sign-up order. Details: `seq`, `kind`, `keys` (the keys it named).
  | "DE_DRAW_OVERRIDE_NOT_OFFERED"
  // W6 follow-up (RB6-M4, RB6-R2): `config.thirdPlace` is the knockout's third-place setting. A double elimination plays no third-place match (3rd is always
  // the losers-bracket final's loser, unique), so a stage write that carries the key - any value - is refused by name at create and replace, rather than
  // stored and ignored. Details: `seq`, `kind`.
  | "DE_THIRD_PLACE_NOT_OFFERED";

export interface DoubleElimRefusalRow {
  status: 422;
  /** The server's English sentence — the same text as `en/ui.json`'s `key`. */
  en: string;
  key: MessageKey;
}

export const DOUBLE_ELIM_REFUSALS: Record<DoubleElimRefusalCode, DoubleElimRefusalRow> = {
  DE_TOO_FEW_ENTRANTS: {
    status: 422,
    en: "A double elimination needs at least 2 entrants.",
    key: "doubleElim.refusal.DE_TOO_FEW_ENTRANTS",
  },
  DE_SNAPSHOT_HAS_NO_LANE: {
    status: 422,
    en: "This step can't be undone: the saved copy of this bracket has lines with no place in it. Use Rebuild fixtures to draw the bracket again.",
    key: "doubleElim.refusal.DE_SNAPSHOT_HAS_NO_LANE",
  },
  RESET_OWED_NEEDS_A_RESULT: {
    status: 422,
    en: "The grand final reset was earned, so it has to be decided. Record its result or a walkover instead of abandoning or voiding it.",
    key: "doubleElim.refusal.RESET_OWED_NEEDS_A_RESULT",
  },
  GRAND_FINAL_WINNER_LOCKED: {
    status: 422,
    en: "The grand final reset has started, so the winner of the first grand final can't change. Void the reset first.",
    key: "doubleElim.refusal.GRAND_FINAL_WINNER_LOCKED",
  },
  GRAND_FINAL_WINNER_LOCKED_JOINT: {
    status: 422,
    en: "Joint winners were declared on the grand final reset, so the winner of the first grand final can't change. Use Undo joint winners first.",
    key: "doubleElim.refusal.GRAND_FINAL_WINNER_LOCKED_JOINT",
  },
  RESET_SETTING_LOCKED: {
    status: 422,
    en: "The first grand final already has a result, so the grand final reset setting can't change any more.",
    key: "doubleElim.refusal.RESET_SETTING_LOCKED",
  },
  STAGE_NOT_DOUBLE_ELIM: {
    status: 422,
    en: "Only a double elimination has a grand final reset to turn on or off.",
    key: "doubleElim.refusal.STAGE_NOT_DOUBLE_ELIM",
  },
  DE_DRAW_OVERRIDE_NOT_OFFERED: {
    status: 422,
    en: "A double elimination's draw can't be set by hand: custom byes and slot order are not offered. Seeded players take their places first and the rest are drawn.",
    key: "doubleElim.refusal.DE_DRAW_OVERRIDE_NOT_OFFERED",
  },
  DE_THIRD_PLACE_NOT_OFFERED: {
    status: 422,
    en: "A double elimination has no third-place match: the bracket itself decides 3rd place, so a third-place setting isn't offered.",
    key: "doubleElim.refusal.DE_THIRD_PLACE_NOT_OFFERED",
  },
};

/** Whether a wire code is one of this table's — a client's branch to say a double-elimination refusal in the reader's language.
 *  Own keys only: a prototype name is no code. */
export function isDoubleElimRefusalCode(code: unknown): code is DoubleElimRefusalCode {
  return typeof code === "string" && Object.hasOwn(DOUBLE_ELIM_REFUSALS, code);
}

/** The `ui.json` key a screen renders for `code`. */
export function doubleElimRefusalKey(code: DoubleElimRefusalCode): MessageKey {
  return DOUBLE_ELIM_REFUSALS[code].key;
}

/**
 * The sentence a screen shows for a double-elimination refusal, in the reader's language; null for a wire code that is not this table's, so a
 * caller that holds any code falls through to its own mapping (the two-shape contract of `knockoutRefusalText`). The sentence names nothing today,
 * so the envelope's fields fill nothing; a row that adds a placeholder passes them through here.
 */
export function doubleElimRefusalText(
  code: DoubleElimRefusalCode,
  extra: Readonly<Record<string, unknown>>,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string;
export function doubleElimRefusalText(
  code: unknown,
  extra: Readonly<Record<string, unknown>>,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string | null;
export function doubleElimRefusalText(
  code: unknown,
  extra: Readonly<Record<string, unknown>>,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string | null {
  if (!isDoubleElimRefusalCode(code)) return null;
  const vars = Object.fromEntries(
    Object.entries(extra).filter((e): e is [string, string | number] => typeof e[1] === "string" || typeof e[1] === "number"),
  );
  return msg(doubleElimRefusalKey(code), vars);
}
