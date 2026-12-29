// G9 #201: a game or set score no game can end on (badminton 15–14 under a "to 15, win by 2, up to 21" rule) is refused by the
// setbased kernel (badminton, table tennis, volleyball) as INVALID_EVENT with the rule it judged by on the error's data:
// `{home, away, target, winBy, cap}`. `server/api-v1/http.ts` forwards the rule under its own reason, the pad's transport
// carries it, and the refusal says it in the reader's language instead of "That entry isn't valid for this match".
// Tennis's kernel names no such rule: its reason goes out alone, and is said by one sentence (`ENGINE_ERROR_REASON_KEY`).
// No `server-only`: the pad and the console read it too.
import type { MessageKey } from "@/lib/messages";

export const SET_SCORE_UNREACHABLE = "set_score_unreachable";

/** The rule an unreachable game score broke: the target, the lead it must be won by, and the cap (`null`: none). */
export interface SetScoreRule {
  target: number;
  winBy: number;
  cap: number | null;
}

const positiveInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x > 0;

/** The rule off the engine's INVALID_EVENT data, or off the wire's `extra`. `null` unless the target and the lead are positive
 *  whole numbers; a cap that is not one reads as no cap. */
export function setScoreRuleOf(data: unknown): SetScoreRule | null {
  if (data === null || typeof data !== "object") return null;
  const d = data as { target?: unknown; winBy?: unknown; cap?: unknown };
  if (!positiveInt(d.target) || !positiveInt(d.winBy)) return null;
  return { target: d.target, winBy: d.winBy, cap: positiveInt(d.cap) ? d.cap : null };
}

const isNumber = (x: unknown): x is number => typeof x === "number";
const isObject = (x: unknown): x is object => typeof x === "object" && x !== null;

/** Whether an INVALID_EVENT's data is tennis's for a set score that cannot happen: the games of a set that is not over (with the set's `rules`), or a
 *  tie-break nobody has won (with the points it is played `to`) or the other side has (`tb` beside the games). The engine has a code of its own only
 *  for a score past the end of a set, SET_SCORE_UNREACHABLE. */
export function isTennisSetScore(data: unknown): boolean {
  if (!isObject(data)) return false;
  const { home, away, rules, to, tb } = data as Record<string, unknown>;
  const games = isNumber(home) && isNumber(away);
  return (games && (isObject(rules) || isNumber(to) || isObject(tb))) || (isObject(tb) && isNumber(to));
}

/** "Not recorded — that isn't a possible final score. Play to 15, win by 2, up to 21." (no cap: the last clause goes). */
export function setScoreRefusalText(rule: SetScoreRule, m: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  return rule.cap === null
    ? m("scorepad.refusal.setScoreUnreachableNoCap", { target: rule.target, winBy: rule.winBy })
    : m("scorepad.refusal.setScoreUnreachable", { target: rule.target, winBy: rule.winBy, cap: rule.cap });
}
