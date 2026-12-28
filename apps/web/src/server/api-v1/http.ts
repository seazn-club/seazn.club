import "server-only";
// /api/v1 HTTP kernel (doc 08 §1) — the handler() pattern of src/lib/http.ts,
// extended for the versioned API: every response carries the
// { ok, data | error, requestId } envelope, EngineError codes map to HTTP in
// exactly one place, and list endpoints share opaque base64 cursor pagination.
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import * as Sentry from "@sentry/nextjs";
import postgres from "postgres";
import { EngineError, type EngineErrorCode } from "@seazn/engine/core";
import { isLevelResultReason } from "@/lib/level-result-reason";
import { isSettleRefusalReason } from "@/lib/settle-refusal-reason";
import { TOO_FEW_ENTRANTS_REASON } from "@/lib/stage-ready-refusal";
import { isTennisSetScore, SET_SCORE_UNREACHABLE, setScoreRuleOf } from "@/lib/set-score-refusal";
import { isDivisionGateReason } from "@/lib/division-phase";
import { forfeitPhaseRefusalOf } from "@/lib/forfeit-phase-refusal";
import { SWISS_ABANDONED_BOARDS_REASON, abandonedBoardsOf } from "@/lib/swiss-abandoned-refusal";
import { SWISS_UNFINISHED_BOARDS_REASON, unfinishedBoardsOf } from "@/lib/swiss-unfinished-refusal";
import { ABANDONED_MATCHES_REASON, heldMatchesOf } from "@/lib/abandoned-matches-refusal";
import { AMERICANO_NO_COURTS, AMERICANO_TOO_FEW_PLAYERS } from "@/lib/americano-door";
import { configIssuesOf } from "@/lib/config-issue-copy";
import { refusedFieldsOf } from "@/lib/rule-errors";
import { AuthError, HttpError, PaymentRequiredError } from "@/lib/errors";
import { featureReason } from "@/lib/feature-copy";
import { SWISS_REFUSALS, SWISS_REQUESTED_BYES_DEFERRED_MESSAGE } from "@/lib/swiss-refusals";
import { COUNTRY_SEPARATION_NOT_OFFERED_MESSAGE, KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import {
  AMERICANO_COURTS_INVALID,
  AMERICANO_COURTS_INVALID_EN,
  AMERICANO_NEEDS_COURT,
  AMERICANO_NEEDS_COURT_EN,
  AMERICANO_ROUNDS,
  AMERICANO_ROUNDS_INVALID,
  AMERICANO_ROUNDS_INVALID_EN,
} from "@/lib/americano-setup-refusals";
import { AMERICANO_ROUND_MINUTES_REQUIRED, AMERICANO_ROUND_MINUTES_REQUIRED_EN, ROUND_MINUTES } from "@/lib/round-minutes";
import { STAGE_DECIDER_MOVED, ladderSettingRefusal } from "@/server/api-v1/schemas";
import { LADDER_SETTING_KEYS } from "@/lib/ladder/settings";
import { log } from "@/server/logger";
import { runRequestContext } from "@/server/request-context";
import { rateLimitHeaders, runV1Context } from "./context";

// EngineError.code → HTTP status (doc 08 §1, spec 03 §7). Central map — the
// only place engine codes meet HTTP. SEQ_CONFLICT is the optimistic-concurrency
// signal (409); everything the engine rejects as semantically invalid is 422.
export const ENGINE_HTTP: Record<EngineErrorCode, number> = {
  SEQ_CONFLICT: 409,
  SCHEDULE_CONFLICT: 409,
  INVALID_EVENT: 422,
  WRONG_PHASE: 422,
  ALREADY_DECIDED: 422,
  LINEUP_INVALID: 422,
  // A sport that declares no lineupPolicy takes no lineup event (core/events.ts). A client that offered one is out of step
  // with the sport, not with the ledger, so it is a 422 and not a 409: re-sending the same event will never succeed.
  LINEUP_NOT_SUPPORTED: 422,
  CONFIG_INVALID: 422,
  STAGE_NOT_READY: 422,
  DRAW_NOT_ALLOWED: 422,
  QUALIFICATION_INVALID: 422,
  ELIGIBILITY: 422,
  MODULE_NOT_FOUND: 422,
  MODULE_DUPLICATE: 500,
  // W4a (#425) §7 — the core time model. All four are things the scorer typed
  // and can retype: a stamp that went backwards, a 13-return expedite rally
  // credited to the wrong side, a substitution past the window allowance, and a
  // period this sport does not have. UNKNOWN_PHASE was briefly a captured 500
  // on the reasoning that a phase order is a module-side invariant no client
  // can reach — it is not. `at.period` is a free `z.string().min(1)` on the
  // payload, so any pad posting an unrecognised period reached it, and a 500
  // answered a typo by paging the on-call with nothing the scorer could act on.
  // The write gate now rejects a client's unknown period as INVALID_EVENT
  // before this code can be raised (engine core/events.ts); what remains is a
  // module whose declared phase order and whose `apply()` order disagree —
  // still one rejected event, still not worth a page.
  NON_MONOTONIC_TIME: 422,
  EXPEDITE_WRONG_WINNER: 422,
  SUB_WINDOW_EXCEEDED: 422,
  UNKNOWN_PHASE: 422,
  // S5 (#431) — a `tennis.game.award` posted mid-tie-break: the scorer typed
  // something that isn't valid right now and can retype it once the breaker
  // ends.
  GAME_AWARD_DURING_TIEBREAK: 422,
  // F2 (unified progression field) — placeDescriptors/
  // validateProgressionAgainstShapes moved from this usecase layer's
  // stage-seeding.ts into the engine; same four codes, same 422, same
  // wire-visible strings (see apps/web/src/lib/seeding-error.ts and the
  // errors.json dictionaries, unchanged by this move).
  SEEDING_RULES_MISSING: 422,
  SEEDING_MAP_SLOT_INVALID: 422,
  SEEDING_MAP_SOURCE_INVALID: 422,
  // DEPRECATED (ruling 286, engine 10; W5 app PR B T4, preflight C2): never thrown since unequal pools always compare on the
  // dropped basis. Kept so a stored or cached error still maps to its status and copy.
  SEEDING_BESTNTH_UNEQUAL_POOLS: 422,
  // F3 Task 3 (P6) — a seeded_map source ambiguous across >1 progression
  // source (placeDescriptors, progression.ts). It IS in seeding-error.ts's
  // SEEDING_ERROR_CODES allowlist now (F3 round-3 review, 2026-08-18; same
  // file, ~:48) with real copy in all four errors.json locales — an
  // organiser sees translated seeding copy here, not a raw engine message
  // the way STAGE_NOT_READY's own unwired fallback still does. The status is
  // what matters independent of that: 422, never the 500 an unmapped code
  // would otherwise risk.
  SEEDING_MAP_SOURCE_AMBIGUOUS: 422,
  // W2a (spec §7) — brackets always finish.
  SETTLE_NOT_APPLICABLE: 409,
  TIEBREAK_NOT_APPLICABLE: 409,
  LEVEL_RESULT_IN_BRACKET: 409,
  // An assertion (X-BR-1): reaching it is a server bug, so it surfaces as one.
  LEVEL_RESULT_SEATED: 500,
  // W2b (spec §7) — each a state of THIS fixture the organiser resolves another way (the copy says which).
  FORFEIT_REASON_WRONG_PHASE: 409,
  ABANDONED_SETTLE_OR_VOID: 409,
  DOUBLE_WALKOVER_NO_NEXT_MATCH: 409,
  STAGE_SEAT_DEPARTED: 409,
  // W2c (D7) — a malformed Armageddon (it names no Black), like INVALID_EVENT: the scorer re-sends it complete.
  TIEBREAK_COLOUR_REQUIRED: 422,
  // W2d T18 (HK-TB-2, PS-7d) — a hockey goal without its type, beside INVALID_EVENT: the scorer re-sends it typed.
  GOAL_KIND_REQUIRED: 422,
  // W2e X-SE-1 — scoring after a match-ending sanction (a badminton black card, a tennis default) before its ending is
  // recorded: the client sends the ending (core.forfeit, disqualified) or voids the sanction; re-sending the same event
  // never succeeds, so 422 and not 409.
  ENDING_SANCTION_PENDING: 422,
  // W2e SC-S1 (TN-SS-1) — a tennis set summary no set can reach under its tie-break (8–6 with the tie-break at 6-all,
  // 5–3 in Fast4): the client sends the score that was played; re-sending the same one never succeeds, so 422.
  SET_SCORE_UNREACHABLE: 422,
  // W2e T6 (CK-CH-1, RB2A-22) — a coarse chase total past the winning run, beside INVALID_EVENT: the scorer re-sends the total.
  CHASE_OVERSHOOT: 422,
  // W2e T10 (BG-RS-1, RB2B-20) — a board-game result whose method contradicts its winner, beside INVALID_EVENT: the scorer re-sends the result.
  RESULT_METHOD_CONTRADICTS_WINNER: 422,
  // W2e T11 (CA-AD-1, SC-O9) — a carrom adjustment past the game target, beside INVALID_EVENT: the scorer re-sends the points.
  ADJUST_OUT_OF_RANGE: 422,
};

// HTTP status → stable machine code for non-engine errors.
function statusCode(status: number): string {
  switch (status) {
    case 400: return "VALIDATION";
    case 401: return "UNAUTHENTICATED";
    case 402: return "PAYMENT_REQUIRED";
    case 403: return "FORBIDDEN";
    case 404: return "NOT_FOUND";
    case 409: return "CONFLICT";
    case 429: return "RATE_LIMITED";
    default: return status >= 500 ? "INTERNAL" : "ERROR";
  }
}

/** Non-200 success or extra headers: return `reply(201, data)` from a handler. */
export class Reply<T> {
  constructor(
    readonly status: number,
    readonly data: T,
    readonly headers?: Record<string, string>,
  ) {}
}
export function reply<T>(status: number, data: T, headers?: Record<string, string>): Reply<T> {
  return new Reply(status, data, headers);
}

interface ErrorBody {
  ok: false;
  error: { code: string; message: string; [k: string]: unknown };
  requestId: string;
}

function errorResponse(
  requestId: string,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
  headers?: Record<string, string>,
): NextResponse {
  const body: ErrorBody = { ok: false, error: { code, message, ...extra }, requestId };
  // A15 (capture QR v2 §17.4): the error's own headers (the limiter's Retry-After) are MERGED with this request's
  // X-RateLimit-* — neither replaces the other.
  return NextResponse.json(body, { status, headers: { ...rateLimitHeaders(), ...headers } });
}

/**
 * Wrap a /api/v1 route handler. Success → { ok: true, data, requestId } (200,
 * or Reply's status/headers). Errors → the envelope with a typed code:
 * EngineError via ENGINE_HTTP (SEQ_CONFLICT carries current_seq per doc 08 §4),
 * PaymentRequiredError → 402, AuthError → 401, HttpError → its status,
 * ZodError → 400 with issues.
 */
export async function v1<T>(fn: () => Promise<T | Reply<T>>): Promise<NextResponse> {
  const requestId = randomUUID();
  // ALS context so deep layers (API-key auth) can surface X-RateLimit-*
  // counters onto whatever response this request ends up with (v3/08 §2),
  // and so every log line for this request carries the same requestId
  // (server/request-context.ts, read by server/logger.ts's mixin).
  return runRequestContext(requestId, () => runV1Context(() => v1Inner(requestId, fn)));
}

async function v1Inner<T>(
  requestId: string,
  fn: () => Promise<T | Reply<T>>,
): Promise<NextResponse> {
  try {
    const result = await fn();
    const rate = rateLimitHeaders();
    if (result instanceof Reply) {
      // 204 carries no body by definition (v3/09 §4 — DELETE division); nor does 304 (W5 follow-ups B4: the hub poll that
      // already holds the document's build).
      if (result.status === 204 || result.status === 304) {
        return new NextResponse(null, { status: result.status, headers: { ...rate, ...result.headers } });
      }
      return NextResponse.json(
        { ok: true, data: result.data, requestId },
        { status: result.status, headers: { ...rate, ...result.headers } },
      );
    }
    return NextResponse.json({ ok: true, data: result, requestId }, { headers: rate });
  } catch (err: unknown) {
    reportServerFault(err);
    const e = errorEnvelopeOf(err);
    return errorResponse(requestId, e.status, e.code, e.message, e.extra, e.headers);
  }
}

/** The error half of the v1 envelope: the status, the machine code, the sentence and the extra fields a refusal answers with. */
export interface ErrorEnvelope {
  status: number;
  code: string;
  message: string;
  extra?: Record<string, unknown>;
  headers?: Record<string, string>;
}

function envelope(
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
  headers?: Record<string, string>,
): ErrorEnvelope {
  return { status, code, message, extra, headers };
}

/**
 * What an error answers with on /api/v1, exactly as `v1` sends it: pure, no logging (`v1` pages and logs a server fault
 * itself, `reportServerFault`). Exported for a caller that reports refusals per item inside one success: the
 * competition-wide Start (usecases/competition-start.ts) lists each division's refusal with the code and fields that
 * division's own /start answers with, so a client reads both with the same helpers.
 */
export function errorEnvelopeOf(err: unknown): ErrorEnvelope {
  // W7a app PR B Task 7 (RB7-E3, E8): an americano's court count or rounds under one is refused by NAME at create - the 422 the
  // draw answers for the same input (lib/americano-engine-refusal.ts), so the organiser reads one sentence in their language.
  // Task 8 fix (I6): decided HERE, before the ZodError branch, so that branch keeps the house invariant "every answer is 400".
  const americano = americanoSetupRefusalOf(err);
  if (americano !== null) {
    return envelope(422, americano.code, americano.message, { ...americano.range, field: americano.field, issues: americano.issues });
  }
  if (err instanceof ZodError) {
    // W2c Task 13 (Task 12 re-review M-6): a top-level stage decider is refused by name, saying where it goes — zod's
    // own "Invalid input" left the useful sentence in `issues[].message` (behind a union, for POST /stages).
    const moved = stageDeciderMovedOf(err.issues);
    if (moved !== null) {
      return envelope(400, "VALIDATION", moved.message, { field: moved.field, issues: err.issues });
    }
    // W3 T18 (RB3-7(c), X-SW-18): a requested half/zero bye is deferred — the key is refused by NAME, with the guidance,
    // in place of the generic "Invalid input". The status and the sentence are the table row's.
    const deferred = swissRequestedByesOf(err.issues);
    if (deferred !== null) {
      const row = SWISS_REFUSALS.SWISS_REQUESTED_BYES_DEFERRED;
      return envelope(row.status, "SWISS_REQUESTED_BYES_DEFERRED", row.message, { field: deferred.field, issues: err.issues });
    }
    // W4 T7 (RB4-D9, X-SD-10): a country-separation request is refused by NAME, the same way. The table row's status
    // and sentence.
    const country = countrySeparationOf(err.issues);
    if (country !== null) {
      const row = KNOCKOUT_REFUSALS.COUNTRY_SEPARATION_NOT_OFFERED;
      return envelope(row.status, "COUNTRY_SEPARATION_NOT_OFFERED", row.en, { field: country.field, issues: err.issues });
    }
    // W7b T5: a ladder's limit out of its bounds, or not a whole number, is refused by name with the bounds.
    const limit = ladderSettingOf(err.issues);
    if (limit !== null) {
      return envelope(400, "VALIDATION", limit.message, { field: limit.field, issues: err.issues });
    }
    return envelope(400, "VALIDATION", "Invalid input", {
      issues: err.issues,
    });
  }
  if (EngineError.is(err)) {
    const status = ENGINE_HTTP[err.code] ?? 422;
    // 409 contract (doc 08 §4): the client resyncs from current_seq.
    let extra: Record<string, unknown> | undefined;
    if (
      err.code === "SEQ_CONFLICT" &&
      typeof (err.data as { actualSeq?: unknown } | undefined)?.actualSeq === "number"
    ) {
      extra = { current_seq: (err.data as { actualSeq: number }).actualSeq };
    }
    // Blocking schedule conflicts (doc 12 §2): the client renders them as
    // badges on the offending cards, so the 409 carries the list.
    if (
      err.code === "SCHEDULE_CONFLICT" &&
      Array.isArray((err.data as { conflicts?: unknown } | undefined)?.conflicts)
    ) {
      extra = { conflicts: (err.data as { conflicts: unknown[] }).conflicts };
    }
    // "Générer les matchs" precondition failure (design/fix-ui/03 §"misleading
    // success message"): a group stage that can't pair its entrants into the
    // configured groups throws STAGE_NOT_READY with reason
    // "group_too_few_entrants" — forward it so the client can render an
    // actionable reason instead of the generic "up to date" success copy.
    if (
      err.code === "STAGE_NOT_READY" &&
      (err.data as { reason?: unknown } | undefined)?.reason === "group_too_few_entrants"
    ) {
      const d = err.data as { groups: number; entrants: number; required: number; suggested?: number | null };
      // W5 T12 (X-BD-1, PO-1): the pool count that works rides with the numbers (null: none does; absent only from a pre-T12 thrower).
      extra = { reason: "group_too_few_entrants", groups: d.groups, entrants: d.entrants, required: d.required, suggested: d.suggested ?? null };
    }
    // F2a (P7 follow-up): the SEEDED-path analogue of the block above — a
    // `.seeding` group stage whose placed seeds can't fill its configured
    // pools throws STAGE_NOT_READY with reason
    // "seeded_pool_too_few_qualifiers" (usecases/stages/
    // generateSeededStageFixtures). Forward it the same way so the client
    // can render an actionable message instead of the dead-end
    // SEEDING_RULES_MISSING loop this guard exists to prevent from ever
    // being committed.
    if (
      err.code === "STAGE_NOT_READY" &&
      (err.data as { reason?: unknown } | undefined)?.reason === "seeded_pool_too_few_qualifiers"
    ) {
      const d = err.data as { groups: number; qualifiers: number; required: number; stranded: number };
      extra = {
        reason: "seeded_pool_too_few_qualifiers",
        groups: d.groups,
        qualifiers: d.qualifiers,
        required: d.required,
        stranded: d.stranded,
      };
    }
    // An `on_complete` progression stage whose source stage has not
    // finished (usecases/stages/generate.ts generateStageFixtures' pre-flight). The desk names
    // both stages in an amber notice instead of showing this English
    // `message` in a red banner, so it needs both ids on the wire.
    if (
      err.code === "STAGE_NOT_READY" &&
      (err.data as { reason?: unknown } | undefined)?.reason === "previous_stage_incomplete"
    ) {
      const d = err.data as { stageId: string; previousStageId: string };
      extra = { reason: "previous_stage_incomplete", stageId: d.stageId, previousStageId: d.previousStageId };
    }
    // W7a Task 10 (RB7-E1, E2, E3, E5, E6, R4): an americano or mexicano Generate (or Draw next round) refused for too few players or no
    // court names its reason and the count, so the organiser reads it in their language (lib/americano-error.ts) - never the English.
    if (err.code === "STAGE_NOT_READY") {
      const d = err.data as { reason?: unknown; players?: unknown } | undefined;
      if (d?.reason === AMERICANO_TOO_FEW_PLAYERS && typeof d.players === "number") extra = { reason: AMERICANO_TOO_FEW_PLAYERS, players: d.players };
      if (d?.reason === AMERICANO_NO_COURTS) extra = { reason: AMERICANO_NO_COURTS };
    }
    // P2 #314: a stage with fewer than 2 active entrants to draw (generate-tx.ts, swiss-gen.ts) - the reason and the count go out,
    // so the organiser reads it in their language with the next step (lib/stage-ready-refusal.ts), never the English.
    if (err.code === "STAGE_NOT_READY") {
      const d = err.data as { reason?: unknown; entrants?: unknown } | undefined;
      if (d?.reason === TOO_FEW_ENTRANTS_REASON) extra = { reason: TOO_FEW_ENTRANTS_REASON, ...(typeof d.entrants === "number" ? { entrants: d.entrants } : {}) };
    }
    // W2c P-7 / X-AB-5 (fix round 1, I2): the next Swiss round is refused while an abandoned board has no result; the
    // refusal names the boards (round and board number) so the desk can say which to settle. Forwarded only when the
    // shape parses (lib/swiss-abandoned-refusal.ts); otherwise the code's own copy stands.
    if (err.code === "STAGE_NOT_READY" && (err.data as { reason?: unknown } | undefined)?.reason === SWISS_ABANDONED_BOARDS_REASON) {
      const abandoned = abandonedBoardsOf(err.data);
      if (abandoned) extra = { reason: SWISS_ABANDONED_BOARDS_REASON, abandoned };
    }
    // P1 group 3 (#275): the round still being played holds the next one. The reason always goes out, so the desk never
    // shows the English sentence; the boards go out when they parse (lib/swiss-unfinished-refusal.ts).
    if (err.code === "STAGE_NOT_READY" && (err.data as { reason?: unknown } | undefined)?.reason === SWISS_UNFINISHED_BOARDS_REASON) {
      const boards = unfinishedBoardsOf(err.data);
      extra = { reason: SWISS_UNFINISHED_BOARDS_REASON, ...(boards ? { boards } : {}) };
    }
    // W2c X-AB-5 (fix round 2, N2): Complete stage is refused while a TABLE stage holds a match for the organiser's
    // settle; the refusal names the matches the same way (lib/abandoned-matches-refusal.ts), under its own reason.
    if (err.code === "STAGE_NOT_READY" && (err.data as { reason?: unknown } | undefined)?.reason === ABANDONED_MATCHES_REASON) {
      const abandoned = heldMatchesOf(err.data);
      if (abandoned) extra = { reason: ABANDONED_MATCHES_REASON, abandoned };
    }
    // W2c owner P-5 (fix round 1): a refused match-rules save names its PROBLEM in `data.issues` (the rule's own
    // sentence on the field's path - the share-on-abandon refusals); the generic message alone told the organiser
    // nothing to change. Only `path` and `message` go out - the issue's `input` and `code` are not wire contract.
    // W2c Task 12: a division save refused AFTER its per-field lock also names the fields it kept as stored
    // (`refused`, the 409's own list) — without them the organiser reads a config error about a value they never sent.
    if (err.code === "CONFIG_INVALID") {
      const issues = configIssuesOf(err.data);
      const refused = refusedFieldsOf(err.data);
      if (issues || refused) extra = { ...(issues ? { issues } : {}), ...(refused ? { refused } : {}) };
    }
    // W2a fix round 1 (review M-1): LEVEL_RESULT_IN_BRACKET has two emitters asking for different things (enter
    // the winner; settle before finalizing), so the copy branches on the reason — forwarded only when named.
    if (err.code === "LEVEL_RESULT_IN_BRACKET") {
      const reason = (err.data as { reason?: unknown } | undefined)?.reason;
      if (isLevelResultReason(reason)) extra = { reason };
    }
    // S2-4 Task 2: the scoring door's division gate (usecases/scoring.ts) names why scoring is closed; every other
    // WRONG_PHASE (the engine's own phase guards) keeps the code's copy — so only that reason is forwarded.
    if (err.code === "WRONG_PHASE") {
      const reason = (err.data as { reason?: unknown } | undefined)?.reason;
      if (isDivisionGateReason(reason)) extra = { reason };
    }
    // W2a ruling D-R8: SETTLE_NOT_APPLICABLE for a withdrawn winner (C17, D-R7) has its own copy; every other
    // SETTLE_NOT_APPLICABLE keeps the code's — so only a reason this codebase names is forwarded.
    if (err.code === "SETTLE_NOT_APPLICABLE") {
      const reason = (err.data as { reason?: unknown } | undefined)?.reason;
      if (isSettleRefusalReason(reason)) extra = { reason };
    }
    // App PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T3, R4): anything after a Time is ALREADY_DECIDED `time_called_final` - its own
    // sentence (lib/scoring-vocab.ts ENGINE_ERROR_REASON_KEY). The scoring funnel translates it (TIME_CALLED_NOT_OFFERED); any other
    // door that folds a ledger still names the reason, so no surface reads "already decided, void the last entry" for a Time.
    if (err.code === "ALREADY_DECIDED" && (err.data as { reason?: unknown } | undefined)?.reason === "time_called_final") {
      extra = { reason: "time_called_final" };
    }
    // G9 #201: a game score no game can end on names the rule it broke (lib/set-score-refusal.ts) - the setbased kernel's
    // INVALID_EVENT carries {target, winBy, cap}; tennis's set score goes out with the reason alone. Every other keeps the code's own copy.
    if (err.code === "INVALID_EVENT") {
      const rule = setScoreRuleOf(err.data);
      if (rule || isTennisSetScore(err.data)) extra = { reason: SET_SCORE_UNREACHABLE, ...rule };
    }
    // W2b D11 (PF-9): STAGE_SEAT_DEPARTED names the departed entrant and the match to record — her display name
    // and the board's own ref, never an id in the copy (lib/scoring-vocab.ts renders it in the reader's language).
    if (err.code === "STAGE_SEAT_DEPARTED") {
      const d = err.data as { reason?: unknown; entrant?: unknown; match?: unknown } | undefined;
      if (d?.reason === "seat_departed" && typeof d.entrant === "string") {
        extra = { reason: "seat_departed", entrant: d.entrant, match: d.match ?? null };
      }
    }
    // W2b loop-F M-4 (plan D3): FORFEIT_REASON_WRONG_PHASE names the phase it judged and the reasons it admits —
    // only a shape this codebase reads (lib/forfeit-phase-refusal.ts); anything else keeps the code's own copy.
    if (err.code === "FORFEIT_REASON_WRONG_PHASE") {
      const named = forfeitPhaseRefusalOf(err.data);
      if (named) extra = { phase: named.phase, allowed: named.allowed, both: named.both, ...(named.played === undefined ? {} : { played: named.played }) };
    }
    return envelope(status, err.code, err.message, extra);
  }
  if (err instanceof PaymentRequiredError) {
    // Upgrade-moment contract (doc 10 §3): feature_key drives the contextual
    // paywall (<UpgradeGate>), reason is the human sentence. `feature` kept
    // for pre-PROMPT-13 clients. `extra` carries any machine-readable hints
    // on top, matching what lib/http.ts's 402 branch forwards, so a refusal
    // does not lose its way out purely by which envelope happened to
    // serialise it. (The `{ offer: "extra_org" }` hint of v17 gap #293 is
    // gone: extra organisation places are staff-only.)
    return envelope(402, "PAYMENT_REQUIRED", err.message, {
      feature: err.featureKey,
      feature_key: err.featureKey,
      reason: featureReason(err.featureKey),
      ...err.extra,
    });
  }
  if (err instanceof AuthError) {
    return envelope(401, "UNAUTHENTICATED", err.message);
  }
  if (err instanceof HttpError) {
    return envelope(
      err.status,
      err.code ?? statusCode(err.status),
      err.message,
      err.extra,
      err.headers,
    );
  }
  // W5 stress fix F1: a database driver's or the socket's own failure (Postgres' message names relations and constraints;
  // the driver's names its limits; a connection error names the host and port) - and any other error carrying a string code
  // (`isDriverError`) - is logged and paged, and never read to the caller: the body says only that the server failed, and the
  // request id ties it to the log line. A plain app error keeps its message.
  const message = err instanceof Error && !isDriverError(err) ? err.message : "Server error";
  // G4 T3 (#266): a database blip is not a bug - say so, and say when to come back (the client retries a keyed write).
  if (err instanceof Error && isTransientDriverError(err)) {
    return envelope(503, "TEMPORARILY_UNAVAILABLE", "Server busy", undefined, { "Retry-After": String(TRANSIENT_RETRY_AFTER_SECONDS) });
  }
  return envelope(500, "INTERNAL", message);
}

/** A server fault is paged and logged, worded by where it came from, as `v1` always has; a refusal (4xx) is neither. */
function reportServerFault(err: unknown): void {
  if (americanoSetupRefusalOf(err) !== null || err instanceof ZodError) return;
  if (EngineError.is(err)) {
    const status = ENGINE_HTTP[err.code] ?? 422;
    if (status >= 500) {
      Sentry.captureException(err);
      log.error({ err, code: err.code, status }, "v1: unmapped EngineError reached 500");
    }
    return;
  }
  if (err instanceof PaymentRequiredError || err instanceof AuthError) return;
  if (err instanceof HttpError) {
    if (err.status >= 500) {
      Sentry.captureException(err);
      log.error({ err, status: err.status, code: err.code }, "v1: HttpError reached 500");
    }
    return;
  }
  Sentry.captureException(err);
  log.error({ err }, "v1: unhandled error");
}

/** G4 T3 (#266): the `Retry-After` a transient database failure answers with, in seconds. It is the LONGEST step of the client's own
 *  schedule (`TRANSIENT_RETRY_WAITS_MS`, lib/client-v1.ts: 1 / 2 / 4 s), because the client takes the smaller of a step and this hint:
 *  any smaller value turns the last waits into the hint (a 2 here made the owner's 1 / 2 / 4 s a 1 / 2 / 2 s). A test ties the two. */
export const TRANSIENT_RETRY_AFTER_SECONDS = 4;

/** G4 T3 (#266): the driver or socket codes of a failure that clears by itself, each pinned against postgres.js 3.4
 *  (`src/connection.js`, `src/index.js`): the connection timed out / closed / was destroyed / ended, or the socket was reset or
 *  timed out. The SQLSTATEs are the server telling the caller to come back: 57P01 admin_shutdown, 57P03 cannot_connect_now (a
 *  restart or recovery), 53300 too_many_connections, 08006 connection_failure, 40001 serialization_failure, 40P01
 *  deadlock_detected. Deliberately NOT here: ECONNREFUSED and every other code - those stay a 500, so an outage nobody retries
 *  its way out of is not dressed as a blip. */
const TRANSIENT_DRIVER_CODES: ReadonlySet<string> = new Set([
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "ETIMEDOUT",
  "57P01",
  "57P03",
  "53300",
  "08006",
  "40001",
  "40P01",
]);

/** G4 T3 (#266): is this driver error a blip a client may retry? Read from `code` alone, so an app error that happens to carry
 *  some other string `code` (see `isDriverError`) is never mistaken for one. */
export function isTransientDriverError(err: Error): boolean {
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" && TRANSIENT_DRIVER_CODES.has(code);
}

/** W5 stress fix F1: an error the database driver or the socket raised. A Postgres refusal is a `PostgresError`; the driver's own
 *  failures (`MAX_PARAMETERS_EXCEEDED`, `CONNECTION_CLOSED`, ...) and a socket's (`ECONNREFUSED`) are `Error`s carrying a string
 *  `code`. Read broadly on purpose (B2 review m-4): an error THIS app wrote can carry a string `code` too (email-outbox/enqueue.ts,
 *  youtube/end-step.ts, youtube/port.ts) and is scrubbed alike - its sentence stays in the log under the request id, never in the
 *  body; an enumerated driver/socket code list would leak whatever code it missed. A plain app `Error` (no code) keeps its message
 *  (fixture-insert-batches.test.ts pins both). HttpError and EngineError are answered above and never reach this. */
export function isDriverError(err: Error): boolean {
  return err instanceof postgres.PostgresError || typeof (err as { code?: unknown }).code === "string";
}

type IssueLike = { readonly path: readonly PropertyKey[]; readonly message: string; readonly errors?: readonly (readonly IssueLike[])[] };

/** A body path as a reader writes it: `config.shootout`, `[0].config.shootout`, `shootout`. */
const pathText = (path: readonly PropertyKey[]): string =>
  path.map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`)).join("");

/**
 * The first top-level stage decider (any whole decider a sport declares, `TOP_LEVEL_STAGE_DECIDERS`, refused
 * `STAGE_DECIDER_MOVED` by api-v1/schemas/) in a refusal,
 * walked through union arms (POST /stages takes one stage or a list): the field as sent and a sentence naming it and the
 * place it goes — `config.rules.<key>` on a stage, `rules.<key>` in the stage PUT's body. Null for any other refusal.
 */
export function stageDeciderMovedOf(issues: readonly IssueLike[], prefix: readonly PropertyKey[] = []): { field: string; message: string } | null {
  const path = pathOfIssueMessage(issues, STAGE_DECIDER_MOVED, prefix);
  if (path === null) return null;
  const key = String(path[path.length - 1]);
  const field = pathText(path);
  const target = pathText([...path.slice(0, -1), "rules", key]);
  return { field, message: `${field}: a stage's deciders are its match rules — set it under the stage's rules, as ${target}` };
}

/** W3 T18 (RB3-7(c), X-SW-18): the first `requestedByes` refusal (the never-schema's own sentence, `StageConfig` and
 *  `PatchSwissStage`) in a refusal, walked through union arms as `stageDeciderMovedOf` is: the field as the client sent it
 *  (`config.requestedByes`, `[0].config.requestedByes`, `requestedByes`). Null for any other refusal. */
export function swissRequestedByesOf(issues: readonly IssueLike[]): { field: string } | null {
  const path = pathOfIssueMessage(issues, SWISS_REQUESTED_BYES_DEFERRED_MESSAGE, []);
  return path === null ? null : { field: pathText(path) };
}

/** W4 T7 (X-SD-10): the `countrySeparation` never-key in a refusal (`StageConfig`), walked through union arms as
 *  `swissRequestedByesOf` is: the field as the client sent it (`config.countrySeparation`, `[0].config.countrySeparation`).
 *  Null for any other refusal. */
export function countrySeparationOf(issues: readonly IssueLike[]): { field: string } | null {
  const path = pathOfIssueMessage(issues, COUNTRY_SEPARATION_NOT_OFFERED_MESSAGE, []);
  return path === null ? null : { field: pathText(path) };
}

/** W7b T5: the first ladder limit refused for its value (`StageConfig` and `PatchLadderStage`), walked through union arms as the readers
 *  above are: the field as the client sent it, and what it has to be. Null for any other refusal. */
export function ladderSettingOf(issues: readonly IssueLike[]): { field: string; message: string } | null {
  for (const key of LADDER_SETTING_KEYS) {
    const path = pathOfIssueMessage(issues, ladderSettingRefusal(key), []);
    if (path !== null) return { field: pathText(path), message: `${pathText(path)} ${ladderSettingRefusal(key)}` };
  }
  return null;
}

/** W7a app PR B Task 7 (RB7-E3, E8): the first americano setup refusal in a refusal - no court (`config.courtCount` under one) before no
 *  round (`config.rounds` out of `AMERICANO_ROUNDS` on an americano stage), too many courts, and a round length out of `ROUND_MINUTES`
 *  (T15 F9; the last and the rounds carry their `{ min, max }`) - by the schema's own sentences (lib/americano-setup-refusals.ts), walked
 *  through union arms as the readers above are. Null for any other refusal. */
type AmericanoSetup = { code: string; message: string; field: string; range?: { min: number; max: number } };
export function americanoSetupOf(issues: readonly IssueLike[]): AmericanoSetup | null {
  const named: readonly (readonly [code: string, message: string, range?: { min: number; max: number }])[] = [
    [AMERICANO_NEEDS_COURT, AMERICANO_NEEDS_COURT_EN],
    [AMERICANO_ROUNDS_INVALID, AMERICANO_ROUNDS_INVALID_EN, AMERICANO_ROUNDS],
    // Fix round 2 (N2): more courts than AMERICANO_MAX_COURTS, by name as under one is.
    [AMERICANO_COURTS_INVALID, AMERICANO_COURTS_INVALID_EN],
    [AMERICANO_ROUND_MINUTES_REQUIRED, AMERICANO_ROUND_MINUTES_REQUIRED_EN, ROUND_MINUTES],
  ];
  for (const [code, message, range] of named) {
    const path = pathOfIssueMessage(issues, message, []);
    if (path !== null) return { code, message, field: pathText(path), ...(range === undefined ? {} : { range }) };
  }
  return null;
}

/** I6: the americano setup refusal carried by a thrown value - a ZodError whose issues name one (`americanoSetupOf`) - with
 *  those issues; null for anything else. Read ahead of the ZodError branch, which answers only 400. */
function americanoSetupRefusalOf(err: unknown): (AmericanoSetup & { issues: ZodError["issues"] }) | null {
  if (!(err instanceof ZodError)) return null;
  const found = americanoSetupOf(err.issues);
  return found === null ? null : { ...found, issues: err.issues };
}

/** The full body path of the first issue (union arms walked) whose message is exactly `message`; null when none is. A
 *  message is a key's own never-schema sentence, so equality names the key without matching on its spelling. */
function pathOfIssueMessage(issues: readonly IssueLike[], message: string, prefix: readonly PropertyKey[]): readonly PropertyKey[] | null {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.message === message && path.length > 0) return path;
    for (const arm of issue.errors ?? []) {
      const found = pathOfIssueMessage(arm, message, path);
      if (found !== null) return found;
    }
  }
  return null;
}

/** Parse + Zod-validate a JSON request body (malformed JSON → 400). */
export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

/**
 * `parseBody` for a body that is OPTIONAL: an empty (or whitespace-only) body is `{}` rather than the 400 `req.json()` would make of
 * it, so a body-less `curl -X POST` reaches the documented default. Malformed JSON is still the same 400, never a raw SyntaxError.
 * Normalised here, not in `parseBody`: that helper is shared by every route and most genuinely require a body.
 */
export async function parseOptionalBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const rawBody = await req.text();
  let parsed: unknown = {};
  if (rawBody.trim() !== "") {
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      throw new HttpError(400, "Request body must be valid JSON");
    }
  }
  return schema.parse(parsed);
}

/**
 * Assert a query param is a member of its declared enum, 400ing when it is not.
 *
 * The alternative — the shape this replaced on two routes — is
 *
 *     const status = raw && STATUSES.has(raw) ? (raw as Status) : undefined;
 *
 * which answers `?status=publish` (a typo for "published") with an UNFILTERED
 * list. That is the worst of the three possible behaviours: the caller asked
 * for published posts, believes the filter was applied, and is handed drafts.
 * A 400 naming the accepted values is the only answer that cannot be
 * misread. `listQuery` above already 400s an unparseable `?limit=`, and
 * `/public/discovery` and `/divisions/{id}/registrations` already 400 their
 * own status enums — this is that rule with one home instead of four copies.
 *
 * `null` (absent) means no filter and is always allowed. An EMPTY value
 * (`?status=`) is a member check like any other and therefore 400s, matching
 * what the registration list has always done.
 *
 * Pass the zod schema's own `.options` rather than a hand-written list, so a
 * new member flows here without an edit. The assertion signature is what lets
 * the caller drop the `as Status` cast — that cast is how an unvalidated
 * string reached a typed parameter in the first place.
 */
export function assertOneOf<T extends string>(
  value: string | null,
  options: readonly T[],
  field: string,
): asserts value is T | null {
  if (value !== null && !(options as readonly string[]).includes(value)) {
    throw new HttpError(400, `${field} must be one of ${options.join(", ")}`);
  }
}

// ---------------------------------------------------------------------------
// Cursor pagination (doc 08 §1): ?cursor=&limit=, opaque base64url cursor over
// the keyset (created_at, id). No X-Total-Count by design (expensive).
// ---------------------------------------------------------------------------

export interface ListQuery {
  cursor: { createdAt: string; id: string } | null;
  limit: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ v: createdAt, id }), "utf8").toString("base64url");
}

export function decodeCursor(raw: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      v?: unknown;
      id?: unknown;
    };
    if (typeof parsed.v !== "string" || typeof parsed.id !== "string") throw new Error("shape");
    return { createdAt: parsed.v, id: parsed.id };
  } catch {
    throw new HttpError(400, "Invalid cursor");
  }
}

/** Read ?cursor=&limit= off a request URL. */
export function listQuery(req: Request): ListQuery {
  const url = new URL(req.url);
  const rawLimit = url.searchParams.get("limit");
  const parsed = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(parsed) || parsed < 1) throw new HttpError(400, "Invalid limit");
  const limit = Math.min(parsed, MAX_LIMIT);
  const rawCursor = url.searchParams.get("cursor");
  return { cursor: rawCursor ? decodeCursor(rawCursor) : null, limit };
}

/**
 * Build a Page from limit+1 keyset rows: callers over-fetch by one row to
 * detect a next page, then this trims and mints the cursor from the last kept
 * row's (created_at, id).
 */
export function page<T extends { id: string; created_at: string | Date }>(
  rows: T[],
  limit: number,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > limit && last
      ? encodeCursor(new Date(last.created_at).toISOString(), last.id)
      : null;
  return { items, nextCursor };
}
