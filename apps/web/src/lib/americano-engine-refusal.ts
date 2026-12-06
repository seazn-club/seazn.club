// W7a app PR B Task 2 (engine 12.0.0; RB7-E1, E14, R4): the americano and mexicano draws' own refusals, in the app's words.
//
// Engine 12.0.0's `generateAmericano`, `redrawAmericano` and `drawMexicanoRound` refuse a field they cannot draw with CONFIG_INVALID
// and a machine `reason` (CHANGELOG 12.0.0). Left as they are, every one would reach the organiser as "CONFIG_INVALID" and the engine's
// English, whatever was wrong. This module maps each reason to the app's answer: the ones an organiser can act on become a 422 under
// their own code (said in four locales by `lib/americano-error.ts`), and the ones only the app's own input can cause become a 500 - a
// defect in the app, never something to show as guidance. Anything else is not this module's: `null`, and the caller's error stands.
//
// No `server-only`: pure, and the tests read the table without a database.
import { EngineError } from "@seazn/engine/core";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { HttpError } from "@/lib/errors";
import { AMERICANO_TOO_FEW_PLAYERS } from "@/lib/americano-door";

/** The organiser-facing codes this module answers (they join `AMERICANO_ERROR_CODES`). */
export const AMERICANO_FIELD_CAP = "AMERICANO_FIELD_CAP";
export const AMERICANO_NEEDS_COURT = "AMERICANO_NEEDS_COURT";
export const AMERICANO_ROUNDS_INVALID = "AMERICANO_ROUNDS_INVALID";

/** The server's English for each (the envelope carries no locale; the client says it from the code). */
export const AMERICANO_ENGINE_REFUSAL_EN = {
  [AMERICANO_FIELD_CAP]: `Americano and Mexicano take at most ${AMERICANO_MAX_PLAYERS} players; split the field into two sessions.`,
  [AMERICANO_NEEDS_COURT]: "Choose at least one court.",
  [AMERICANO_ROUNDS_INVALID]: "Choose at least one round.",
} as const;

/** The engine reasons that only the app's own input can cause: the sit-out map and the player list are built by the app (from the
 *  presence rows and the roster), never typed by anyone, so either refusal is a defect here, answered 500. */
const INTERNAL_REASONS: ReadonlySet<string> = new Set(["sit_outs_invalid", "duplicate_player"]);

const countOf = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * The app's answer to an americano/mexicano draw's refusal, or null when `err` is not one of the reasons below (the caller rethrows it).
 *
 * | engine reason                                  | answer                                                                  |
 * |------------------------------------------------|-------------------------------------------------------------------------|
 * | `americano_needs_four` / `mexicano_needs_four` | 422 STAGE_NOT_READY `{ reason: "americano_too_few_players", players }` (PR A's) |
 * | `americano_field_cap`                          | 422 AMERICANO_FIELD_CAP `{ players, max }`                              |
 * | `americano_needs_court`                        | 422 AMERICANO_NEEDS_COURT                                               |
 * | `round_range_invalid`                          | 422 AMERICANO_ROUNDS_INVALID                                            |
 * | `sit_outs_invalid`, `duplicate_player`         | 500 (internal)                                                          |
 */
export function americanoEngineRefusal(err: unknown): HttpError | null {
  if (!(err instanceof EngineError) || err.code !== "CONFIG_INVALID") return null;
  const data = (err.data ?? {}) as Record<string, unknown>;
  const reason = data.reason;
  if (typeof reason !== "string") return null;
  switch (reason) {
    case "americano_needs_four":
    case "mexicano_needs_four": {
      const players = countOf(data.players) ?? 0;
      return new HttpError(422, `an americano or mexicano needs at least 4 players; ${players} can play`, "STAGE_NOT_READY", {
        reason: AMERICANO_TOO_FEW_PLAYERS,
        players,
      });
    }
    case "americano_field_cap":
      return new HttpError(422, AMERICANO_ENGINE_REFUSAL_EN[AMERICANO_FIELD_CAP], AMERICANO_FIELD_CAP, {
        players: countOf(data.players),
        max: countOf(data.max) ?? AMERICANO_MAX_PLAYERS,
      });
    case "americano_needs_court":
      return new HttpError(422, AMERICANO_ENGINE_REFUSAL_EN[AMERICANO_NEEDS_COURT], AMERICANO_NEEDS_COURT);
    case "round_range_invalid":
      return new HttpError(422, AMERICANO_ENGINE_REFUSAL_EN[AMERICANO_ROUNDS_INVALID], AMERICANO_ROUNDS_INVALID);
    default:
      if (INTERNAL_REASONS.has(reason)) {
        return new HttpError(500, `americano draw refused its own input (${reason}): the app built an invalid draw input`, "INTERNAL", { reason });
      }
      return null;
  }
}
