// W6 double elimination, app PR A, Task 11 (RB6-E1, RB6-E2). Every refusal the double-elimination work raises, in ONE client-safe table: the wire
// code, its HTTP status, the server's English sentence and the `doubleElim.refusal.<CODE>` key a screen renders in the reader's language. The
// server builds its error from this row (`server/usecases/double-elim-refusal.ts`), so the code, the status and the English cannot drift apart
// between the throw site and the screen — the shape of `lib/knockout-refusals.ts`. App PR B adds its reset refusals to this table.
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
  | "DE_SNAPSHOT_HAS_NO_LANE";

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
