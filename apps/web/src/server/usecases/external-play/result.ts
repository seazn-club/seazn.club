import "server-only";
// Write the result (chess in-page board design §3.6, Task 12). A finished
// Lichess game becomes our fixture's result — a `boardgame.result` on the
// ledger, or a hold for the organiser — written under ORGANISER authority
// (`mintOrgOwnerAuth`): W2a's gate makes settle/forfeit/abandon
// organiser-only, and an owner passes it before and after it lands.
//
// T12 writes the ledger and, for a hold, the bridge row's
// `needs_organiser` + `needs_reason`. It NEVER writes the bridge's
// `finished` / `finished_at`: T11's reconcile calls this, then marks the
// bridge itself.
//
// A drawn game in a bracket (W2a, main V432; controller ruling R2, fix round
// 1) is written THROUGH the engine like any result, and the engine holds it:
// chess's bracket decider opens the tie-break (fixture in_play, awaiting its
// decider). A stage with extra games (`stages.config.extraGames`) plays it:
// the board moves on to the next game (extra-games.ts), whose winner is
// written here as the engine's tie-break. Any other stage's is held for the
// organiser (tiebreak_owed); a fixture frozen without the decider folds to
// needs_decision, W2a's own hold. T12 never decides it either way.
//
// Mapping sources, in precedence order: spec §3.6's table; the controller's
// addendum 1 (cheat / variantEnd / unrecognised → organiser,
// insufficientMaterialClaim → draw); Lichess's own source where both are
// silent — lila 3747530a1 (modules/round/src/main/Finisher.scala,
// RoundAsyncActor.scala, Drawer.scala) and scalachess 2ab0a40 (Status.scala),
// read 2026-10-10, NOT measured.
import { createHash } from "node:crypto";
import { EngineError } from "@seazn/engine/core";
import { boardgame, type BoardgameMethod } from "@seazn/engine/sports/boardgame";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { extraGameClocks } from "@/lib/extra-games";
import { SEAT_HOLD_REASONS, isSeatHold, type GameSnapshot, type NeedsReason } from "@/server/external-play/types";
import { log } from "@/server/logger";
import { getFixtureState } from "../fixtures";
import { scoreEvent } from "../scoring";
import { mintOrgOwnerAuth } from "./auth";
import { advanceAfterDraw, gameIsKept, keepWonExtraGame, type Advance } from "./extra-games";
import { effectiveBridge, loadOnlinePlayFixture, type BridgeRow, type OnlinePlayFixture } from "./guard";
import { isPlayableFixtureStatus } from "./preflight";
import { readNeedsReason } from "./queue";

/** The reasons a CALLER may hold a fixture for. Each is a V451/V453
 *  `needs_reason` (the `satisfies` keeps them inside NEEDS_REASONS); no
 *  no-show is among them — spec §3.6: a revoked token is not a no-show.
 *  `tiebreak_owed` is not a caller's to assert (R2): only a written draw
 *  whose fold then awaits its decider produces it. */
export const HOLD_REASONS = [
  "token_revoked",
  "provider_error",
  "double_walkover_blocked",
  // T13 (controller ruling C2): both players came, no game was made by the
  // deadline — the sweep's, spec §9's deadlineReason.
  "not_started",
  // T13 fix round 1 (ruling I3): a create T9 SENT and never recorded (a crash
  // between its marker and its record) whose claim went stale past the
  // deadline — T9 refuses before it could recover it, so the sweep holds it
  // with T9's own reason for exactly that state (types.ts).
  "create_outcome_unknown",
  // Final review P11: the player re-linked a different Lichess account while
  // the game was live or mid-create (external-play/account-changed.ts).
  // Final re-review P11 (1): a mid-game diagnosis like token_revoked — the
  // game plays on at Lichess, so reconcile keeps reading it and the snapshot
  // that ends it replaces this hold; only the re-linked seat is frozen.
  "account_changed",
  // T17B fix 2, D11: Lichess has not settled a flag a minute after it fell
  // (reconcile.ts). Mid-game too: reconcile keeps reading, and Lichess's own
  // end (it may still flag, or a player resigns) replaces this hold.
  "clock_flag_unsettled",
] as const satisfies readonly NeedsReason[];

export type HoldReason = (typeof HOLD_REASONS)[number];

/** Holds only a snapshot produces: Lichess ruled a fair-play violation; a
 *  written bracket draw whose tie-break the engine opened; an extra game that
 *  ended for a match whose tie-break is no longer owed. */
type SnapshotOnlyReason = "fair_play" | "tiebreak_owed" | "mismatch";

/** The no-show holds (review M3): only the sweep's, and only for a forfeit
 *  the engine kept refusing — never a caller's to assert (HOLD_REASONS). */
const NO_SHOW_REASONS = {
  white: "no_show_white",
  black: "no_show_black",
  both: "no_show_both",
} as const satisfies Record<string, NeedsReason>;
type NoShowReason = (typeof NO_SHOW_REASONS)[keyof typeof NO_SHOW_REASONS];

/** The mid-game diagnoses — the best the room knew while the game ran
 *  (holdForOrganiser's T10/T11 callers). The snapshot that ENDS the game is
 *  newer and strictly more informative, so its hold replaces these; nothing
 *  else is ever replaced (review I1; controller ruling, fix round 1). */
const MID_GAME_REASONS = ["token_revoked", "provider_error", "account_changed", "clock_flag_unsettled"] as const satisfies readonly HoldReason[];

/** A hold's answer is the reason the row now STORES — which is the caller's
 *  only when it landed — so the organiser's queue and this answer agree.
 *  `aborted` keeps its own answer (spec §3.6). `next_game`: this game is over
 *  and kept, and the board has gone on to the match's next one, so the caller
 *  must leave the board alone (it is never "draw", which closes it). */
export type ResultWrite =
  | { wrote: "decided" | "draw" | "next_game" | "aborted" | "forfeit" | "none" }
  | { wrote: "needs_organiser"; reason: Exclude<NeedsReason, "aborted"> };

type Colour = "white" | "black";
type Disposition =
  | { kind: "none" }
  | { kind: "result"; winner: Colour | null; method: BoardgameMethod | undefined }
  | { kind: "hold"; reason: "aborted" | HoldReason | SnapshotOnlyReason; detail: string };

const NONE: ResultWrite = { wrote: "none" };
const NEXT_GAME: ResultWrite = { wrote: "next_game" };

/** `AppendEventRequest.idempotency_key` is `max(200)` (api-v1/schemas/). */
const KEY_MAX = 200;

/** Deterministic, so a replay costs one ledger read and writes nothing: the
 *  `(fixture_id, idempotency_key)` unique index (V413) is the durable latch.
 *  The format is T11's brief's, `extplay:<fixtureId>:<gameId>:<status>`; an
 *  unrecognised status keys on Lichess's own word. A key over the cap (only a
 *  pathological game id) hashes its tail, staying deterministic. */
export function resultIdempotencyKey(fixtureId: string, snapshot: GameSnapshot): string {
  const status = snapshot.status === "unrecognised" ? `unrecognised=${snapshot.rawStatus}` : snapshot.status;
  const key = `extplay:${fixtureId}:${snapshot.gameId}:${status}`;
  if (key.length <= KEY_MAX) return key;
  const digest = createHash("sha256").update(JSON.stringify([snapshot.gameId, status])).digest("hex");
  return `extplay:${fixtureId}:sha256:${digest}`;
}

/** Did a game's own result write this event? (`resultIdempotencyKey`, in either of its forms.) */
export function isResultKey(fixtureId: string, key: string | null): boolean {
  return key?.startsWith(`extplay:${fixtureId}:`) === true;
}

/** What the organiser reads in `last_error`. Built from the snapshot's
 *  status/winner/id only — never a token, never a body. */
function describeSnapshot(s: GameSnapshot): string {
  const status = s.status === "unrecognised" ? `unrecognised status "${s.rawStatus.slice(0, 64)}"` : `status ${s.status}`;
  return `lichess game ${s.gameId.slice(0, 32)}: ${status}, winner ${s.winner ?? "none"}`;
}

function organiser(s: GameSnapshot, why: string): Disposition {
  return { kind: "hold", reason: "provider_error", detail: `${describeSnapshot(s)} — ${why}` };
}

const result = (winner: Colour | null, method: BoardgameMethod | undefined): Disposition => ({ kind: "result", winner, method });

/** Pure: what a snapshot asks us to do — THE status rulebook (the legacy
 *  map-result.ts table and its unused mapper were deleted in T12 fix round 1,
 *  M6: one source of truth). Exhaustive over the status union, so a status
 *  added to LICHESS_STATUSES does not compile until it is placed. Methods
 *  are the engine's `BoardgameMethod` names for what Lichess's status says
 *  happened; spec §3.6 names none. */
function dispositionOf(s: GameSnapshot): Disposition {
  switch (s.status) {
    // Spec §3.5: only a status other than created/started is terminal.
    case "created":
    case "started":
      return { kind: "none" };
    // §3.6 + M9: no result — an early resign lands here with no winner.
    // Finisher.noStart: a game that is not mandatory is ABORTED when nobody
    // makes the first move; NoStart is a mandatory game's form of the same
    // fact. Either way nobody played: the same hold, never a winner.
    case "aborted":
    case "noStart":
      return { kind: "hold", reason: "aborted", detail: `${describeSnapshot(s)} — no game was played` };
    // §3.6 "decided result, winner as reported". Mate and resign always
    // carry one (scalachess finishedWithWinner; Finisher) — a winnerless one
    // is not guessed.
    case "mate":
    case "resign":
      return s.winner
        ? result(s.winner, s.status === "mate" ? "checkmate" : "resign")
        : organiser(s, "a decisive status with no winner");
    // Finisher.outOfTime withholds the winner exactly when the side left on
    // the board has insufficient mating material: a DRAW, FIDE 6.9, which
    // the engine calls `insufficient`. A timeout is a WIN otherwise, never a
    // forfeit (§3.6: only a no-show is a forfeit).
    case "outoftime":
      return s.winner ? result(s.winner, "time") : result(null, "insufficient");
    // RoundAsyncActor ResignForce / DrawForce → Finisher.rageQuit(None): the
    // opponent left and the remaining player was given (or chose) a draw.
    // Lichess records no reason, so we record no method.
    case "timeout":
      return s.winner ? result(s.winner, "time") : result(null, undefined);
    // §3.6 draws; addendum 1: insufficientMaterialClaim ("the side that
    // cannot lose claims a draw", Status.scala) is a draw. None of the three
    // carries a winner at Lichess, so one that does is held.
    // `draw` records NO method (controller ruling, fix round 1): spec §3.6
    // names none, and Lichess's `draw` covers agreement, a threefold claim,
    // scalachess autoDraw (insufficient material, fifty moves, fivefold) and
    // a flag with a draw offer pending — no one method is true of them all.
    case "draw":
    case "stalemate":
    case "insufficientMaterialClaim": {
      if (s.winner) return organiser(s, "a drawn status with a winner");
      const method: Record<typeof s.status, BoardgameMethod | undefined> = {
        draw: undefined,
        stalemate: "stalemate",
        insufficientMaterialClaim: "insufficient",
      };
      return result(null, method[s.status]);
    }
    // Addendum 1: cheat → the organiser's FAIR-PLAY queue, under its own
    // reason (fix round 1, I2): Lichess has already ruled, and the winner it
    // reports is the innocent side. variantEnd → the organiser (ship 1 plays
    // standard only). The brief: unknownFinish → the organiser.
    case "cheat":
      return { kind: "hold", reason: "fair_play", detail: `${describeSnapshot(s)} — Lichess ended this game for a fair-play violation` };
    case "variantEnd":
      return organiser(s, "a variant ending in a standard game");
    case "unknownFinish":
      return organiser(s, "Lichess does not know why this game ended");
    // T3: a status Lichess added after 2026-10-09 — never a silent pass.
    case "unrecognised":
      return organiser(s, "a status we do not recognise");
    default: {
      const unplaced: never = s;
      throw new Error(`unplaced Lichess status ${JSON.stringify(unplaced)}`);
    }
  }
}

type Held = { held: false } | { held: true; reason: NeedsReason };

/** The seat a seat hold (SEAT_HOLD_REASONS) froze — V454 `revoked_seat`;
 *  controller ruling M7: the other player keeps playing. */
export type RevokedSeat = "white" | "black" | "both";

/** Two records of revoked seats as one. An unknown seat on file (null —
 *  both frozen already) stays unknown; a hold that names no seat adds
 *  nothing; two different seats are both. */
function widenSeat(stored: RevokedSeat | null, seat: RevokedSeat | null): RevokedSeat | null {
  if (stored === null) return null;
  if (seat === null || seat === stored) return stored;
  return "both";
}

/** Hold the fixture for the organiser — or say why not. Under the fixture's
 *  append lock (append-event.ts), so no result or settle lands between the
 *  read of the fixture's status and the hold:
 *  - a game whose result is recorded (bridge `finished`, T11) or a fixture
 *    no longer playable (decided, needs_decision, abandoned…) is never held:
 *    `{ held: false }`;
 *  - `final` = the snapshot that ENDED the game. A final hold replaces a
 *    mid-game reason (MID_GAME_REASONS) or refreshes its own; any other
 *    reason on the row stands. A mid-game hold never touches a held row —
 *    not its reason, and not its `last_error` even under the same reason
 *    (re-review N1: a mid-game provider_error erased the word Lichess gave
 *    for an unrecognised status). When the row is not rewritten, the answer
 *    is the STORED reason;
 *  - `last_error` takes `detail` when one is given, and keeps what the row
 *    had otherwise (review M5: a bare hold erased T9's last create error). */
async function hold(
  fixtureId: string,
  reason: "aborted" | HoldReason | SnapshotOnlyReason | NoShowReason,
  detail: string | null,
  final: boolean,
  opts: {
    seat?: RevokedSeat | null;
    /** D20-fix-3b: place this hold on an OPEN row only. On a row that is held it changes nothing — no seat widened, no
     *  last_error written, no reason replaced — and the answer is the stored reason. The check is the write's own
     *  predicate (`needs_reason is null`), so it holds under the row lock whatever the caller read earlier. */
    ifNotHeld?: boolean;
    /** The Lichess game the hold is about. A row that has gone on to the match's next game is not held for the last one:
     *  `{ held: false }`. Null: the hold is about a board that waits with no game on it. */
    gameId?: string | null;
  } = {},
): Promise<Held> {
  const { seat = null, ifNotHeld = false, gameId } = opts;
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    const [row] = await tx<{ status: string; challenge_id: string | null; needs_reason: unknown; revoked_seat: RevokedSeat | null; fixture_status: string }[]>`
      select ep.status, ep.challenge_id, ep.needs_reason, ep.revoked_seat, f.status as fixture_status
        from fixture_external_play ep join fixtures f on f.id = ep.fixture_id
       where ep.fixture_id = ${fixtureId}
         for update of ep`;
    // Every caller acts on a game it found on this row, so a missing row is a
    // caller bug — refused by name rather than reported as held.
    if (!row) throw new HttpError(404, "no online game on file for this fixture", "NO_ONLINE_GAME");
    if (row.status === "finished" || !isPlayableFixtureStatus(row.fixture_status)) return { held: false };
    if (gameId !== undefined && row.challenge_id !== gameId) return { held: false };
    if (row.needs_reason !== null) {
      const stored = readNeedsReason(row.needs_reason);
      const replaces = final && (stored === reason || (MID_GAME_REASONS as readonly NeedsReason[]).includes(stored));
      if (!replaces && !ifNotHeld) {
        if (isSeatHold(stored) && isSeatHold(reason)) {
          // A second frozen seat is new information, not a new diagnosis:
          // the record widens (ruling M7), nothing else on the row moves —
          // the stored reason included (P11 ruling 3: the first one wins).
          const widened = widenSeat(row.revoked_seat, seat);
          if (widened !== row.revoked_seat) {
            await tx`update fixture_external_play set revoked_seat = ${widened}, updated_at = now() where fixture_id = ${fixtureId}`;
          }
        } else if (isSeatHold(stored) && reason === "provider_error") {
          // Review N2: a seat still playing on must not keep appending onto a
          // ledger reconcile has just called untrustworthy. The first
          // diagnosis stands; the freeze widens to both (an unknown seat —
          // null — is both already) and the organiser reads the new detail.
          const widened = row.revoked_seat === null ? null : "both";
          await tx`
            update fixture_external_play
               set revoked_seat = ${widened}, last_error = coalesce(${detail}, last_error), updated_at = now()
             where fixture_id = ${fixtureId}`;
        } else if (stored === "provider_error" && reason === "clock_flag_unsettled" && detail !== null) {
          // D20 re-review 2, n3: a read that WAS made and found the game still `started` past the bound is better evidence
          // than the sentence a provider_error was held on (typically "could not ask Lichess"). The reason, the first
          // diagnosis, stands; only its words are brought up to date — the one place a held row's last_error is refreshed
          // by a different reason (a seat hold's evidence, and a provider_error's over a provider_error, are not: N1/N2).
          await tx`update fixture_external_play set last_error = ${detail}, updated_at = now() where fixture_id = ${fixtureId}`;
        }
        return { held: true, reason: stored };
      }
    }
    // The seat belongs to a seat hold only (V454's CHECK): any other reason
    // that lands here clears it.
    await tx`
      update fixture_external_play
         set status = 'needs_organiser', needs_reason = ${reason},
             revoked_seat = ${isSeatHold(reason) ? seat : null},
             last_error = coalesce(${detail}, last_error), updated_at = now()
       where fixture_id = ${fixtureId}
         ${ifNotHeld ? tx`and needs_reason is null` : tx``}`;
    // `ifNotHeld` on a held row reaches here with the write a no-op by its predicate: the stored reason answers.
    return { held: true, reason: ifNotHeld && row.needs_reason !== null ? readNeedsReason(row.needs_reason) : reason };
  });
}

function heldAnswer(reason: NeedsReason): ResultWrite {
  return reason === "aborted" ? { wrote: "aborted" } : { wrote: "needs_organiser", reason };
}

/** The non-snapshot half: a fixture that cannot produce a result at all goes
 *  to the organiser queue with its own reason. Called by T10's `unauthorized`
 *  caller and by T13's double-walkover refusal. A mid-game diagnosis never
 *  replaces a reason already on the row (the first diagnosis, or the
 *  snapshot that ended the game), and a game that is over — its result
 *  recorded, or the fixture settled — is not held at all: `none`. `detail`
 *  (e.g. "401 on move 7") becomes `last_error`; without one the row's
 *  earlier `last_error` stands. Answers the STORED reason. */
export async function holdForOrganiser(a: {
  fixtureId: string;
  reason: HoldReason;
  detail?: string;
  /** A seat hold only (SEAT_HOLD_REASONS): the seat whose token Lichess
   *  refused, or whose player re-linked another account (ruling M7). Absent
   *  on a FRESH hold ⇒ unknown, and both seats are frozen; absent on a row
   *  that already records a seat ⇒ that seat stands (review N4). */
  seat?: RevokedSeat;
  /** Only on a row that is not held (see `hold`): the hold of a read that could not be made (D20 re-review n1) must
   *  never widen a seat freeze or overwrite the evidence of a hold that landed while it was being made. */
  ifNotHeld?: boolean;
  /** The Lichess game the caller's evidence is about. Give it whenever there is one: a report about a finished game must
   *  not hold the board that has gone on to the next (see `hold`). Null when it is about a board that waits with no game. */
  gameId?: string | null;
}): Promise<ResultWrite> {
  // The union is the contract, and a cast must not smuggle a no-show past it.
  if (!(HOLD_REASONS as readonly string[]).includes(a.reason)) {
    throw new HttpError(500, `not a hold reason: ${JSON.stringify(a.reason)}`, "HOLD_REASON_UNKNOWN");
  }
  // A seat on another reason is a caller's mistake, never silently dropped.
  if (a.seat !== undefined && !isSeatHold(a.reason)) {
    throw new HttpError(500, `a seat is recorded only for a seat hold (${SEAT_HOLD_REASONS.join(", ")}), not ${a.reason}`, "HOLD_SEAT_WITHOUT_REVOKE");
  }
  const h = await hold(a.fixtureId, a.reason, a.detail ?? null, false, { seat: a.seat, ifNotHeld: a.ifNotHeld, gameId: a.gameId });
  return h.held ? heldAnswer(h.reason) : NONE;
}

/** A board that waits for an extra game cannot get it, so the organiser is asked (room-ready.ts): neither player was ready (`tiebreak_owed`),
 *  or the draw that brought the game was taken back (`mismatch`). False when the board does not wait any more: its game is made, or the match
 *  is decided. */
export async function holdWaitingBoard(a: { fixtureId: string; reason: "tiebreak_owed" | "mismatch"; detail: string }): Promise<boolean> {
  return (await hold(a.fixtureId, a.reason, a.detail, false, { gameId: null })).held;
}

/** Review M3: the sweep's no-show whose forfeit the engine refused the same
 *  way, pass after pass — the organiser's, as the no-show it is (whose
 *  colour stayed away), with the refusal as `detail`. The board stays open;
 *  nothing is decided. Also the no-show the sweep will not ask for because
 *  play is recorded (RB3; rebase review M-1). */
export async function holdRefusedNoShow(a: {
  fixtureId: string;
  absent: keyof typeof NO_SHOW_REASONS;
  detail: string;
}): Promise<ResultWrite> {
  const reason = Object.hasOwn(NO_SHOW_REASONS, a.absent) ? NO_SHOW_REASONS[a.absent] : undefined;
  if (reason === undefined) {
    throw new HttpError(500, `not a no-show colour: ${JSON.stringify(a.absent)}`, "HOLD_REASON_UNKNOWN");
  }
  const h = await hold(a.fixtureId, reason, a.detail, false);
  return h.held ? heldAnswer(h.reason) : NONE;
}

function answerFor(d: Disposition & { kind: "result" }): ResultWrite {
  return { wrote: d.winner === null ? "draw" : "decided" };
}

async function ledgerHolds(fixtureId: string, key: string): Promise<boolean> {
  const rows = await sql<{ one: number }[]>`
    select 1 as one from score_events where fixture_id = ${fixtureId} and idempotency_key = ${key} limit 1`;
  return rows.length > 0;
}

/** The engine's own "a tie-break is owed": the fold awaits its decider
 *  (boardgame.awaitingDecider — phase "tiebreak"). Every caller asks it of a
 *  PLAYABLE fixture only, which is the kernel `deciderPending`'s other half
 *  ("nothing has decided it"): a settle or a tie-break result moves the
 *  fixture to decided first (append-event's status derivation). */
function tiebreakPending(fs: { state: unknown }): boolean {
  return fs.state != null && boardgame.awaitingDecider?.(fs.state as never) === true;
}

/** After a written draw: where did the engine put it? A tie-break the
 *  engine opened is played or held (`tiebreakOwed`); anything else (a decided
 *  draw, W2a's needs_decision, a fixture since settled) is the draw it is.
 *  Also run on a replay, so what a crash lost between the two writes, the
 *  move to the next game or the hold, is done then — and a tie-break recorded
 *  since answers plain `draw`. */
async function afterDraw(s: GameSnapshot, fixtureId: string, auth: Awaited<ReturnType<typeof mintOrgOwnerAuth>>): Promise<ResultWrite> {
  if (!tiebreakPending(await getFixtureState(auth, fixtureId))) return { wrote: "draw" };
  return tiebreakOwed(s, fixtureId);
}

/** A drawn game of a match whose tie-break is owed: on to the stage's next
 *  extra game, or to the organiser. */
async function tiebreakOwed(s: GameSnapshot, fixtureId: string): Promise<ResultWrite> {
  const went = advanced(await advanceAfterDraw({ fixtureId, gameId: s.gameId, endedBy: s.status }));
  if (went !== null) return went;
  // No extra games on this stage: held, as every such draw is.
  // hold() re-reads the fixture under its lock: one settled since (a settle
  // leaves the fold in "tiebreak", core/events.ts settleApplies) is not held.
  const h = await hold(
    fixtureId,
    "tiebreak_owed",
    `${describeSnapshot(s)} — a drawn game in a bracket: the tie-break is owed`,
    true,
  );
  return h.held ? heldAnswer(h.reason) : { wrote: "draw" };
}

/** The writer's answer to where a draw took the match; null when it took it
 *  nowhere (`not_set`), which each caller answers as it did before there were
 *  extra games. `gone`: somebody moved the match on from this game already. */
function advanced(went: Advance): ResultWrite | null {
  if (went.to === "extra_game" || went.to === "gone") return NEXT_GAME;
  return went.to === "organiser" ? heldAnswer("tiebreak_owed") : null;
}

/** The main game ended, and the draw on the ledger is the ORGANISER's, written
 *  first: on the scoring pad, or by Match Day's "Draw" whose own advance has
 *  not run yet. That draw stands, whatever Lichess says of the game, and it
 *  starts the extra games as the game's own draw does (for the pad: controller
 *  ruling 2026-12-22, the design does not name it); `none` here would close
 *  the board with its tie-break owed and nobody asked. The game is kept as a
 *  draw ended by the organiser. A stage with no extra games: nothing is
 *  written, `none`. */
async function afterOrganisersDraw(s: GameSnapshot, fixtureId: string): Promise<ResultWrite> {
  const went = advanced(await advanceAfterDraw({ fixtureId, gameId: s.gameId, endedBy: "organiser" }));
  log.info(
    { fixtureId, gameId: s.gameId, lichessStatus: s.status, lichessWinner: s.winner, wrote: (went ?? NONE).wrote },
    "lichess result: a level result is already recorded, its tie-break pending — the game's own result is not written",
  );
  return went ?? NONE;
}

/** T16: a draw the ORGANISER wrote (resolveExternalPlay's "Draw") is the
 *  same producer R2 names — a written draw whose fold then awaits its
 *  decider — so it is held `tiebreak_owed`, under the same fixture lock as
 *  hold(). Unlike a snapshot's hold it REPLACES any reason on the row: the
 *  organiser's own decision is the newest word on the board, and the queue
 *  must now ask for the winner, not repeat the diagnosis just decided.
 *  With `gameId`, only while the row is still on that game (see `hold`).
 *  `true` when the board is now held. */
export async function holdOwedTiebreak(
  fixtureId: string,
  auth: Awaited<ReturnType<typeof mintOrgOwnerAuth>>,
  detail: string,
  gameId?: string,
): Promise<boolean> {
  if (!tiebreakPending(await getFixtureState(auth, fixtureId))) return false;
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    const [row] = await tx<{ status: string; challenge_id: string | null; fixture_status: string }[]>`
      select ep.status, ep.challenge_id, f.status as fixture_status
        from fixture_external_play ep join fixtures f on f.id = ep.fixture_id
       where ep.fixture_id = ${fixtureId}
         for update of ep`;
    // hold()'s two refusals: a closed bridge, a fixture settled meanwhile.
    if (!row || row.status === "finished" || !isPlayableFixtureStatus(row.fixture_status)) return false;
    if (gameId !== undefined && row.challenge_id !== gameId) return false;
    await tx`
      update fixture_external_play
         set status = 'needs_organiser', needs_reason = 'tiebreak_owed', revoked_seat = null,
             draw_offer_by = null, last_error = ${detail}, updated_at = now()
       where fixture_id = ${fixtureId}`;
    return true;
  });
}

/** The engine's own "a tie-break is owed" (boardgame.awaitingDecider), for
 *  T16's resolve: such a board takes a winner only, as the organiser's
 *  settle (W2a). */
export function tiebreakIsPending(fs: { state: unknown }): boolean {
  return tiebreakPending(fs);
}

/** The fold's phase (`pre` before any event), for T16's resolve: a result
 *  is written to a `live` fold only (boardgame decideResult). */
export function foldPhaseOf(state: unknown): string {
  return phaseOf(state);
}

function phaseOf(state: unknown): string {
  if (state === null || state === undefined) return "pre"; // no event yet
  const phase = (state as { phase?: unknown }).phase;
  return typeof phase === "string" ? phase : "unknown";
}

/** A replay: this snapshot's result is already on the ledger — even if an
 *  organiser has since voided it, which then stands. A replayed draw re-reads
 *  where the engine put it (afterDraw). Null when the key is not on file. */
async function replayed(
  s: GameSnapshot,
  fixtureId: string,
  d: Exclude<Disposition, { kind: "none" }>,
  key: string,
): Promise<ResultWrite | null> {
  if (d.kind !== "result" || !(await ledgerHolds(fixtureId, key))) return null;
  if (d.winner !== null) {
    // A second reader of the same end, ahead of the first one's copy: the
    // game is kept once, by either. A server that stops between the tie-break
    // and the copy is NOT healed here: the fixture is decided, and reconcile
    // closes its board without a read. The game is then on the row only, whole
    // (extra-games.ts `keepWonExtraGame`).
    await keepWonExtraGame({ fixtureId, gameId: s.gameId, endedBy: s.status, winner: d.winner });
    return answerFor(d);
  }
  const f = await loadOnlinePlayFixture(fixtureId);
  return f ? afterDraw(s, fixtureId, await mintOrgOwnerAuth(f.orgId)) : answerFor(d);
}

/** The winning ENTRANT, from the colours recorded with the game on the row —
 *  never a fresh read of the pairing, never a guess. Null when the row has
 *  no recorded colour. */
function winningEntrant(f: OnlinePlayFixture, b: BridgeRow, winner: Colour): string | null {
  if (b.white_side === null) return null;
  return (winner === "white") === (b.white_side === "home") ? f.homeEntrantId : f.awayEntrantId;
}

/** The snapshot ENDED its game and the organiser must look at it: the hold
 *  replaces a mid-game diagnosis, and lands only while the row is on this
 *  game. */
async function holdEnded(s: GameSnapshot, fixtureId: string, reason: "aborted" | HoldReason | SnapshotOnlyReason, detail: string): Promise<ResultWrite> {
  const h = await hold(fixtureId, reason, detail, true, { gameId: s.gameId });
  return h.held ? heldAnswer(h.reason) : NONE;
}

/** An EXTRA game ended. The engine holds the match's drawn main game and
 *  waits in its tie-break, so a win is that tie-break (every extra game is a
 *  `blitz` one, lib/stage-decider-off.ts) and decides the match; a draw
 *  leaves nothing on the ledger, and the match goes on or to the organiser.
 *  A match that no longer waits — the organiser took the draw back — owes no
 *  tie-break: nothing is written, and the organiser decides what the game
 *  counts for. */
async function extraGameEnded(
  s: GameSnapshot,
  f: OnlinePlayFixture,
  b: BridgeRow,
  d: Exclude<Disposition, { kind: "none" }>,
  engine: { auth: Awaited<ReturnType<typeof mintOrgOwnerAuth>>; state: Awaited<ReturnType<typeof getFixtureState>>; key: string },
): Promise<ResultWrite> {
  const { fixtureId } = f;
  if (!tiebreakPending(engine.state)) {
    return holdEnded(s, fixtureId, "mismatch", `${describeSnapshot(s)} — extra game ${b.game_no - 1} ended, but the match's draw is no longer on record`);
  }
  if (d.kind === "hold") return holdEnded(s, fixtureId, d.reason, d.detail);
  if (d.winner === null) return tiebreakOwed(s, fixtureId);
  const winner = winningEntrant(f, b, d.winner);
  if (winner === null) return holdEnded(s, fixtureId, "provider_error", `${describeSnapshot(s)} — the game on file has no recorded colour`);
  // A winner the organiser picked leaves the fold in its tie-break, so the
  // fold alone cannot tell a match that waits from one just decided. Read
  // AFTER the fold, the fixture can; and anything written since the fold was
  // read (a pick, a draw taken back) moves the tip, so the write below is a
  // SEQ_CONFLICT and the retry (writeResultFrom) reads the match again.
  const now = await loadOnlinePlayFixture(fixtureId);
  if (now === null || !isPlayableFixtureStatus(now.fixtureStatus)) {
    // Decided by whom? A second reader of this same end answers what the
    // first one wrote.
    const late = await replayed(s, fixtureId, d, engine.key);
    if (late) return late;
    log.info({ fixtureId, gameId: s.gameId }, "lichess result: the match was decided while its extra game ended — nothing written");
    return NONE;
  }
  await scoreEvent(engine.auth, fixtureId, {
    expected_seq: engine.state.last_seq,
    type: "boardgame.tiebreak",
    payload: { rung: "blitz", winner },
    idempotency_key: engine.key,
  });
  await keepWonExtraGame({ fixtureId, gameId: s.gameId, endedBy: s.status, winner: d.winner });
  return answerFor(d);
}

async function attempt(
  s: GameSnapshot,
  fixtureId: string,
  d: Exclude<Disposition, { kind: "none" }>,
): Promise<ResultWrite> {
  const key = resultIdempotencyKey(fixtureId, s);
  // 1. A replay.
  const replay = await replayed(s, fixtureId, d, key);
  if (replay) return replay;
  // The three reads below take no lock (the fixture advisory lock would
  // deadlock with scoreEvent, which takes it on its own connection), so a
  // concurrent writer can commit between any two of them. It commits its
  // keyed result, the fold and the fixture's derived status in ONE
  // transaction (append-event), so a read that saw the post-result fixture or
  // fold is followed by a read that sees the key. Hence the replay check is
  // repeated as the LAST read before every exit that writes nothing (T11
  // review I1/I2): a loser answers what the winner wrote — never `none` for a
  // decided game, never a 500, and never `none` for a bracket draw, which
  // reconcile would read as "close the bridge" over the owed tie-break.
  const settledMeanwhile = async () => replayed(s, fixtureId, d, key);

  // 2. The fixture we serve, and THIS game on it.
  const f = await loadOnlinePlayFixture(fixtureId);
  if (!f) {
    const late = await settledMeanwhile();
    if (late) return late;
    log.warn({ fixtureId, gameId: s.gameId }, "lichess result: not an online fixture we serve — nothing written");
    return NONE;
  }
  const b = effectiveBridge(f);
  if (!b || b.challenge_id !== s.gameId) {
    // A game of this match that is over, and drawn: the board has gone on
    // from it (a drawn EXTRA game has no key on the ledger to be known by).
    if (await gameIsKept(fixtureId, s.gameId)) return NEXT_GAME;
    log.warn(
      { fixtureId, gameId: s.gameId, onFile: b?.challenge_id ?? null },
      "lichess result: the snapshot is not the game on file — nothing written",
    );
    return NONE;
  }
  // 3. Settled through another path — a withdrawal, a void, a result by
  //    hand. A game nothing ended at Lichess (T10 review carry: a mid-game
  //    withdrawal makes no Lichess call) runs on and arrives here later; the
  //    organiser's decision stands, so nothing is written or held.
  if (!isPlayableFixtureStatus(f.fixtureStatus)) {
    const late = await settledMeanwhile();
    if (late) return late;
    log.info({ fixtureId, gameId: s.gameId, fixtureStatus: f.fixtureStatus }, "lichess result: fixture already settled — nothing written");
    return NONE;
  }
  const auth = await mintOrgOwnerAuth(f.orgId);
  const state = await getFixtureState(auth, fixtureId);
  // An extra game: the tie-break it plays is what the fold is waiting in.
  if (b.game_no > 1) {
    return (await settledMeanwhile()) ?? extraGameEnded(s, f, b, d, { auth, state, key });
  }
  // …or a level result the organiser entered, its tie-break now pending: the
  // fixture still reads in_play, but its decision is the organiser's (review
  // §4.1 — this used to reach the phase check and raise FOLD_STATUS_MISMATCH
  // on every reconcile).
  if (tiebreakPending(state)) {
    const late = await settledMeanwhile();
    if (late) return late;
    // The match would go on to an extra game, against a player whom Lichess has just ended a game for cheating: the organiser decides, as when an
    // extra game ends like that. With no extra games the organiser is choosing the winner already, and nothing is added.
    if (d.kind === "hold" && d.reason === "fair_play" && extraGameClocks(f.extraGames).length > 0) return holdEnded(s, fixtureId, d.reason, d.detail);
    return afterOrganisersDraw(s, fixtureId);
  }

  if (d.kind === "hold") return holdEnded(s, fixtureId, d.reason, d.detail);

  // 4. Who won.
  const winner = d.winner === null ? null : winningEntrant(f, b, d.winner);
  if (d.winner !== null && winner === null) {
    return holdEnded(s, fixtureId, "provider_error", `${describeSnapshot(s)} — the game on file has no recorded colour`);
  }

  // 5. Start the fold if nothing has (boardgame refuses a result in `pre`,
  //    boardgame.ts decideResult), then the result, keyed.
  const phase = phaseOf(state.state);
  let seq = state.last_seq;
  if (phase === "pre") {
    await scoreEvent(auth, fixtureId, { expected_seq: seq, type: "core.start", payload: {} });
    seq += 1;
  } else if (phase !== "live") {
    // append-event.ts derives the status FROM the fold, so a playable status
    // means `pre`, `live` or a pending tie-break (answered above). A fold
    // past those beside a status read before it is a writer that committed
    // in between: ours (the key), or another — an organiser's hand result —
    // after which the fixture, read again, is no longer playable. Only a
    // fixture STILL playable with such a fold is a damaged row: refuse by name.
    const late = await settledMeanwhile();
    if (late) return late;
    const now = await loadOnlinePlayFixture(fixtureId);
    if (now === null || !isPlayableFixtureStatus(now.fixtureStatus)) {
      log.info({ fixtureId, gameId: s.gameId, fixtureStatus: now?.fixtureStatus ?? null }, "lichess result: fixture settled elsewhere meanwhile — nothing written");
      return NONE;
    }
    throw new HttpError(
      500,
      `fixture ${fixtureId} reads ${f.fixtureStatus} but its fold is in phase "${phase}"`,
      "FOLD_STATUS_MISMATCH",
    );
  }
  await scoreEvent(auth, fixtureId, {
    expected_seq: seq,
    type: "boardgame.result",
    payload: d.method === undefined ? { winner } : { winner, method: d.method },
    idempotency_key: key,
  });
  return d.winner === null ? afterDraw(s, fixtureId, auth) : answerFor(d);
}

/** Map a terminal snapshot onto the fixture. Non-terminal ⇒ `none`, nothing
 *  read. A repeat call writes nothing and answers what the first one did. */
export async function writeResultFrom(snapshot: GameSnapshot, fixtureId: string): Promise<ResultWrite> {
  const d = dispositionOf(snapshot);
  if (d.kind === "none") return NONE;
  try {
    return await attempt(snapshot, fixtureId, d);
  } catch (err) {
    // Two reconciles of one game (game_end and the sweep) can both read
    // phase `pre`: the loser's un-keyed core.start meets a moved tip. Re-read
    // ONCE — the replay check or the started fold then answers it. A second
    // conflict is a real contention and is raised.
    if (!(err instanceof EngineError && err.code === "SEQ_CONFLICT")) throw err;
    return attempt(snapshot, fixtureId, d);
  }
}
