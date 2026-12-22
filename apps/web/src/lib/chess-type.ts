// Chess's type: Classical, Rapid or Blitz (owner-approved design, 2026-12-22). A chess division stores it twice: `variant_key`, the word
// players see on the division page, and `config.variant`, the clock family the rules line and the stages read. One control writes both:
// "Type of chess" over the board, the Lichess time control online. This module is what keeps the two stores the same word.
//
// Client-safe. Nothing here ever touches a clock time.
import { CHESS_SPORT_KEY } from "@/lib/chess-individual-only-rule";
import { hydrateRuleValues } from "@/lib/match-rules";
import { LICHESS_CLOCK_FIELD_KEYS, selectedTimeControlKey, timeControlRuleValues } from "@/lib/online-time-control";
import { variantWordKey } from "@/lib/variant-label-keys";

/** The rule field that writes the clock family, and the ones that write the clock itself. */
export const CHESS_TYPE_FIELD_KEYS: readonly string[] = ["variant"];
const CLOCK_FIELD_KEYS = LICHESS_CLOCK_FIELD_KEYS.filter((k) => !CHESS_TYPE_FIELD_KEYS.includes(k));

/** Whether a variant key is one of the three types itself, not a preset an organisation named. */
export function isChessType(variantKey: string): boolean {
  return variantWordKey(CHESS_SPORT_KEY, variantKey) !== undefined;
}

/** The type a division on this variant plays: the family its preset declares, else the type the key is. Undefined for an
 *  organisation's preset that declares no family: nothing names its type, so nothing is changed for it. */
export function chessTypeOf(variantKey: string, preset: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const declared = preset?.variant;
  if (typeof declared === "string" && isChessType(declared)) return declared;
  return isChessType(variantKey) ? variantKey : undefined;
}

/** `values` with the clock family of a picked type written in, and every other value as it was. */
export function valuesWithChessType(values: Record<string, string>, type: string | undefined): Record<string, string> {
  const rest = Object.fromEntries(Object.entries(values).filter(([k]) => !CHESS_TYPE_FIELD_KEYS.includes(k)));
  return type === undefined ? rest : { ...rest, variant: type };
}

/**
 * The variant and rule values a chess save writes, type and family the same word. Asked at SAVE, never on open: a division stored with
 * the two apart shows what is stored until then.
 *  - Online the time control names the type. The variant moves only when it is another type, so an organisation's preset stays while
 *    its family agrees or when it declares none. A clock Lichess does not play names none: everything stays as it is.
 *  - Over the board the variant names it: that is the word players see today.
 */
export function chessTypeInStep(input: {
  online: boolean;
  variantKey: string;
  ruleValues: Record<string, string>;
  savedConfig: unknown;
  presetOf: (key: string) => Readonly<Record<string, unknown>> | undefined;
}): { variantKey: string; ruleValues: Record<string, string> } {
  const { online, variantKey, ruleValues, savedConfig, presetOf } = input;
  const own = chessTypeOf(variantKey, presetOf(variantKey));
  const type = online ? timeControlRuleValues(selectedTimeControlKey(ruleValues, savedConfig))?.variant : own;
  if (type === undefined) return { variantKey, ruleValues };
  return { variantKey: own === undefined || own === type ? variantKey : type, ruleValues: valuesWithChessType(ruleValues, type) };
}

/** `after` (the values once a type or preset was picked) with the clock the organiser typed put back. A clock that is only what the
 *  preset they are leaving declares was never typed, and a blank one is nothing to keep: those follow the pick. */
export function withTypedClock(
  before: Record<string, string>,
  after: Record<string, string>,
  leaving: Readonly<Record<string, unknown>> | undefined,
): Record<string, string> {
  const presets = hydrateRuleValues(CHESS_SPORT_KEY, leaving ?? {});
  const typed = CLOCK_FIELD_KEYS.some((k) => (before[k] ?? "") !== "") && CLOCK_FIELD_KEYS.some((k) => (before[k] ?? "") !== (presets[k] ?? ""));
  if (!typed) return after;
  const rest = Object.fromEntries(Object.entries(after).filter(([k]) => !CLOCK_FIELD_KEYS.includes(k)));
  return { ...rest, ...Object.fromEntries(Object.entries(before).filter(([k]) => CLOCK_FIELD_KEYS.includes(k))) };
}
