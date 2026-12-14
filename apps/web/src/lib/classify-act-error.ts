// The one classifier of a refused stage action (Generate, Complete, delete, the one-press advance): which tone, which
// sentence, and whether the board must be re-read. Moved verbatim out of components/v2/stages-panel.tsx (P1 group 3 review
// m3), which re-exports it: lib/advance-stage-error.ts reads it too, and a lib module importing the panel that imports it
// back was a cycle. Client-safe.
import { ApiV1Error } from "@/lib/client-v1";
import { completedSeedingFailedText } from "@/lib/completed-seeding-failed";
import { SWISS_PAIRING_NOT_SWISS_CODE, SWISS_PAIRING_ROUND_ONE_ONLY_CODE } from "@/lib/swiss-pairing";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { isKnockoutRefusalCode, knockoutRefusalText } from "@/lib/knockout-refusals";
import { doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { undoRefusalText } from "@/lib/undo-refusals";
import { isRoundRobinRefusalCode } from "@/lib/roundrobin-refusals";
import { americanoErrorText } from "@/lib/americano-error";
import { ruleRefusalText } from "@/lib/rule-errors";
import { onlinePackageRefusalText } from "@/lib/online-package-refusal";
import { seedingErrorMessage } from "@/lib/seeding-error";
import { SWISS_ABANDONED_BOARDS_REASON, abandonedBoardsOf } from "@/lib/swiss-abandoned-refusal";
import { SWISS_UNFINISHED_BOARDS_REASON } from "@/lib/swiss-unfinished-refusal";
import { ABANDONED_MATCHES_REASON, heldMatchesOf } from "@/lib/abandoned-matches-refusal";
import { tooFewGroupEntrantsText, tooFewSeededQualifiersText } from "@/lib/group-precondition";
import type { Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Stage id → its name on this board, or undefined when the board does not
 *  hold that stage. */
export type StageNameLookup = (stageId: string) => string | undefined;

/** Fixture id → who plays it ("Ana – Ben"), or undefined when the board does not hold that match (or its seats are
 *  not both filled). Names a held match in the Complete-stage refusal. */
export type MatchNameLookup = (fixtureId: string) => string | undefined;

/**
 * How a failed generate/complete/delete is shown to the organiser: amber
 * (something specific to fix) vs red (it failed), and whether the board
 * needs re-reading. Exported pure for the same reason its two siblings above
 * are — this panel's tests render it with renderToStaticMarkup, which never
 * fires a handler, so a classifier left inline in the catch block is untested
 * code on the path an organiser only reaches when something has gone wrong.
 */
export function classifyActError(
  err: unknown,
  msg: Msg,
  locale: Locale,
  stageName?: StageNameLookup,
  matchName?: MatchNameLookup,
): { tone: "warning" | "error"; text: string; refresh: boolean } {
  // F3 ultrareview finding 4 — the completion COMMITTED in its own
  // transaction; only the next stage's seed proposal failed afterwards
  // (completeStage, usecases/stages/completion.ts). Amber, because the stage really is
  // complete and the organiser has one concrete thing to fix — and a refresh,
  // because otherwise the board keeps showing a completed stage as active and
  // the next click lands on an already-complete stage.
  // B4 fix wave (12b m1): a cut the field cannot supply rides inside the wrap by name with its numbers - said in the reader's
  // language by the one home of this sentence, which the open-stages warning shares (B5 n1).
  const completedBut = completedSeedingFailedText(err, msg, locale);
  if (completedBut !== null) return { tone: "warning", text: completedBut, refresh: true };
  // Swiss round-1 pairing, review ruling R4 — the server refused the pick
  // (the round moved on under the desk, or the stage is not Swiss). Its
  // `*_MESSAGE` is English wire text and must never reach the desk, so the
  // CODE maps to a dictionary line. Amber and a refresh, the
  // STAGE_COMPLETED_SEEDING_FAILED shape above: nothing failed server-side,
  // but the board that offered the pick is stale.
  if (
    err instanceof ApiV1Error &&
    (err.code === SWISS_PAIRING_ROUND_ONE_ONLY_CODE || err.code === SWISS_PAIRING_NOT_SWISS_CODE)
  ) {
    return { tone: "warning", text: msg("schedule.pairing.error.roundOneOnly"), refresh: true };
  }
  // W2b D11 (spec §5.4 corner 3): Complete refused because a departed entrant still holds a seat in a line that
  // decided nobody. Amber — one match to record — named in the reader's language (`scoringErrorText`), never the
  // server's English sentence with its ids.
  if (err instanceof ApiV1Error && err.code === "STAGE_SEAT_DEPARTED") {
    return { tone: "warning", text: scoringErrorText(err.code, err.message, msg, "schedule.error.failed", err.extra), refresh: false };
  }
  // W4 T6 (AN-2): Complete refused because a line of the bracket is still owed a result (STAGE_HAS_UNDECIDED_FIXTURES:
  // a third-place match unplayed beside a decided final). Amber — matches to finish — in the reader's language, never
  // the server's English sentence.
  // B3 fix round 1 (review #6): a sentence that names something (KO_LATE_ENTRY_FED_STAGE's `{stage}`) takes it from the
  // envelope's fields, which the server sends beside the code (`knockoutRefusal(code, details)` → `err.extra`).
  if (err instanceof ApiV1Error && isKnockoutRefusalCode(err.code)) {
    return { tone: "warning", text: knockoutRefusalText(err.code, err.extra, msg), refresh: false };
  }
  // W6 T11 (RB6-E1, RB6-E2): Generate on a double elimination of 0 or 1 entrants, by name (never the generic "isn't ready yet"). Amber: nothing
  // broke; the field is what to mend.
  const deText = err instanceof ApiV1Error ? doubleElimRefusalText(err.code, err.extra, msg) : null;
  if (deText !== null) return { tone: "warning", text: deText, refresh: false };
  // W5 T12b (X-BD-8, RB5-E6): a cut the field cannot supply, refused at Generate before Start or at an on_complete completion, says so
  // in the reader's language, naming the largest cut that works. Amber: the stage stands, the format or the field is what to mend. A
  // setup-timing completion whose proposal trips it arrives wrapped as STAGE_COMPLETED_SEEDING_FAILED, carrying the code as `cause`
  // (B4 fix wave), and is said by the wrap's branch above.
  if (err instanceof ApiV1Error && err.code === "RR_CUT_EXCEEDS_FIELD") {
    return { tone: "warning", text: undoRefusalText(err.code, err.extra, msg, locale), refresh: true };
  }
  // W5 T23 (B2 batch M2): every other round-robin refusal a stage action meets — Generate after Start (RR_GENERATE_AFTER_START, which
  // points at the waiting strip's "Add to the table"), a redraw that would clear setup or drop an Add match row — in the reader's
  // language, never the server's English. Amber: the stage stands; the sentence says what to do. A refresh: the strip it points at
  // may hold someone the desk's last read did not.
  // W5 B4 (F8): a first draw past its format's max entrants (FORMAT_TOO_MANY_ENTRANTS) or past the line budget (DRAW_TOO_LARGE)
  // says its numbers the reader's way (review I-1).
  if (err instanceof ApiV1Error && isRoundRobinRefusalCode(err.code)) {
    return { tone: "warning", text: undoRefusalText(err.code, err.extra, msg, locale), refresh: true };
  }
  // W7a Task 10 (RB7-R4, E1-E3, E5, E6, M6-M8): an americano/mexicano refusal a stage action meets - Generate or Draw next round with too
  // few players or no court, a court of the round still open, the door on a stage that is not a mexicano, a team entrant, a pair format
  // the division cannot play - in the reader's language off its code (lib/americano-error.ts), never the server's English. Amber: the
  // stage stands; the sentence says what to do. A refresh for the open round: the board that offered the press may be stale.
  const americano = err instanceof ApiV1Error ? americanoErrorText(err, msg) : null;
  if (americano !== null) return { tone: "warning", text: americano, refresh: err instanceof ApiV1Error && err.code === "MEXICANO_ROUND_OPEN" };
  const precondition = generatePreconditionMessage(err, msg, stageName, matchName);
  if (precondition) return { tone: "warning", text: precondition, refresh: false };
  // F3 ultrareview finding 10 — was `err.message` verbatim, i.e. raw English
  // regardless of locale for every SEEDING_* code this panel can raise
  // (generateProgressionSetupFixtures throws SEEDING_MAP_SOURCE_AMBIGUOUS
  // straight out of `generate`). The copy already existed in all four
  // errors.json; nothing on THIS path read it. No codes were added to that
  // allowlist — see seeding-error.ts's own scope note — this is a second
  // reader of copy that was already written and already tested.
  const rule = ruleRefusalOf(err, msg);
  if (rule !== null) return { tone: "error", text: rule, refresh: false };
  // Online Chess credits: a Generate that meets the division's size (ONLINE_ROUNDS_NEED_SIZE / ONLINE_ROUNDS_ABOVE_MAX, swiss-gen.ts)
  // says so in the reader's language, with the size to move to.
  const online = onlinePackageRefusalOf(err, msg);
  if (online !== null) return { tone: "error", text: online, refresh: false };
  if (err instanceof ApiV1Error) {
    // The envelope's fields fill the sentence's numbers ({entrants}, {rank}, {available}, {reason}); without them the organiser reads the braces.
    return { tone: "error", text: seedingErrorMessage(locale, err.code, err.message, err.extra as Record<string, string | number>), refresh: false };
  }
  return {
    tone: "error",
    text: err instanceof Error ? err.message : msg("schedule.error.failed"),
    refresh: false,
  };
}

/** W2c batch-3 M1: a rule-lock refusal (`FIXTURE_HAS_OWN_FORMAT` from a rebuild, an Undo or a Swiss reshape, and the
 *  rest of `lib/rule-errors.ts`) said in the reader's language off its code — never the server's English sentence. */
export function ruleRefusalOf(err: unknown, msg: Msg): string | null {
  return err instanceof ApiV1Error ? ruleRefusalText(err.code, err.extra, msg) : null;
}

/** Online Chess credits (spec 2026-11-23 §7.6, §8.1): the package doors' refusals (a format Online Chess does not run, rounds the size
 *  does not include, a camera not paid for) in the reader's language off their CODE - never the server's English. Null for any other
 *  error: the caller keeps its own copy. */
export function onlinePackageRefusalOf(err: unknown, msg: Msg): string | null {
  return err instanceof ApiV1Error ? onlinePackageRefusalText(err, (key, vars) => msg(key as MessageKey, vars)) : null;
}

/**
 * "Générer les matchs" precondition failure (design/fix-ui/03 §"misleading
 * success message"): generateStageFixtures throws STAGE_NOT_READY with
 * `data.reason: "group_too_few_entrants"` when a group stage passed the
 * total-entrant gate but can't pair fixtures once split across its
 * configured groups. Returns the actionable, localized reason to show as a
 * distinct (amber, non-success) banner — or null for every other error,
 * which the caller falls through to the generic red error banner for.
 * Exported (pure, no state) so this classification is unit-testable without
 * a DOM/jsdom harness, which this repo's component tests don't set up.
 */
export function generatePreconditionMessage(
  err: unknown,
  msg: Msg,
  stageName?: StageNameLookup,
  matchName?: MatchNameLookup,
): string | null {
  if (!(err instanceof ApiV1Error) || err.code !== "STAGE_NOT_READY") return null;
  // An `on_complete` progression stage pressed Generate before its source
  // stage completed (the stage "Add stage" creates — see
  // progressionWaitSource). Was the server's English sentence in a red
  // banner; now an amber notice naming both stages. The ids come from the
  // envelope (api-v1/http.ts) and the names from this board. A board that
  // cannot name one of them is stale (it renders every stage of the
  // division), so that case says the same thing without the names — still
  // amber, still never the wire text.
  if (err.extra.reason === "previous_stage_incomplete") {
    const source = stageName?.(String(err.extra.previousStageId ?? ""));
    const stage = stageName?.(String(err.extra.stageId ?? ""));
    return source && stage
      ? msg("schedule.error.previousStageIncomplete", { source, stage })
      : msg("schedule.error.previousStageIncompleteUnnamed");
  }
  // W2c P-7 / X-AB-5 (fix round 1, I2): the next Swiss round is not drawn while an abandoned board has no result. The
  // boards ride the envelope (api-v1/http.ts, lib/swiss-abandoned-refusal.ts); an organiser reads WHICH to settle, in
  // their own language. A shape that does not parse keeps the code's own copy (null here), never a guess.
  if (err.extra.reason === SWISS_ABANDONED_BOARDS_REASON) {
    const boards = abandonedBoardsOf(err.extra);
    if (boards === null) return null;
    const named = boards.map((b) => msg("schedule.error.swissAbandonedRef", { round: b.round, board: b.board })).join(", ");
    return msg(boards.length === 1 ? "schedule.error.swissAbandonedOne" : "schedule.error.swissAbandonedMany", { boards: named });
  }
  // P1 group 3 (#275): games still to finish. The desk lists the boards as links itself (stages-panel.tsx); this is what
  // is said when they do not parse - a translated sentence, never the server's.
  if (err.extra.reason === SWISS_UNFINISHED_BOARDS_REASON) return msg("schedule.error.swissUnfinishedAny");
  // W2c X-AB-5 (fix round 2, N2): Complete stage is refused while a table stage holds a match for the organiser's settle.
  // Named by its players where this board can (it renders every match of the division), else by round and number - in
  // the reader's language, never the wire sentence. A shape that does not parse keeps the code's own copy (null).
  if (err.extra.reason === ABANDONED_MATCHES_REASON) {
    const held = heldMatchesOf(err.extra);
    if (held === null) return null;
    const named = held
      .map((h) => matchName?.(h.fixtureId) ?? msg("schedule.error.heldMatchRef", { round: h.round, board: h.board }))
      .join(", ");
    return msg(held.length === 1 ? "schedule.error.completeHeldOne" : "schedule.error.completeHeldMany", { matches: named });
  }
  if (err.extra.reason === "group_too_few_entrants") return tooFewGroupEntrantsText(err.extra, msg);
  // F2a (P7 follow-up): the SEEDED-path analogue - a `.progression` (timing: "setup") stage whose placed seeds can't fill its
  // configured pools (generateSeededStageFixtures). Same actionable banner; its own copy (`tooFewSeededQualifiersText`).
  if (err.extra.reason === "seeded_pool_too_few_qualifiers") return tooFewSeededQualifiersText(err.extra, msg);
  return null;
}
