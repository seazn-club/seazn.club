import "server-only";
// "I'm ready" for the next extra game of an online knockout (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md,
// rules 4 to 6). A drawn game leaves the board's row waiting for the next one (extra-games.ts): no game, both players' colours and accounts on
// it, and `ready_by` five minutes away. From there:
//   - `pressReady`: a player presses. When both have, the game is made (create-game.ts);
//   - `settleReadyTime`: the time is up. One player ready wins the match by the other's walkover; nobody ready goes to the organiser; both
//     ready is left alone, because the server has its own five minutes to make their game (EXTRA_GAME_CREATE_GIVE_UP_MS, the sweep's).
//     Either player's page asks for it (`reportReadyTimeUp`) and so does the sweep, in any order and at the same time.
//
// A press counts from the moment it ARRIVES. The seat's check behind it (the camera above all) takes seconds, and the limit can run out
// meanwhile, so the arrival is on the row before the check starts (`*_pressed_at`). A side with an arrival and no ready stamp is still being
// checked: the settlement leaves the match alone until SEAT_CLAIM_MAX_MS after the arrival, the longest a check takes, and then the side was not
// ready. Whatever becomes of the check, a refusal or a stopped server, the match waits no longer than that.
//
// ONE CLOCK AND ONE LOCK decide who was in time: everybody takes the fixture's append lock first and only then reads the DATABASE's clock. A
// press that got the lock before the limit is seen by the settlement; one that got it after finds the limit gone. And a check that ends after
// SEAT_CLAIM_MAX_MS cannot stamp any more. So a player is never both ready and walked over, whatever waited for what.
//
// An extra game is owed only while the engine waits in its tie-break. The organiser can take the draw back meanwhile, so a press and the
// settlement both ask the fold first, and a match that is not waiting any more goes to the organiser.
import { EngineError } from "@seazn/engine/core";
import { sql, type Tx } from "@/lib/db";
import { publishExternalPlayLobby } from "@/lib/realtime";
import { readyForfeitKey } from "@/server/external-play/match-decision";
import { SEAT_CLAIM_MAX_MS } from "@/server/external-play/seat-ask-limit";
import { log } from "@/server/logger";
import { getFixtureState } from "../fixtures";
import { scoreEvent } from "../scoring";
import { mintOrgOwnerAuth } from "./auth";
import { closeBridgeIfUnplayable } from "./bridge-close";
import { createGameIfReady, type CreateOutcome } from "./create-game";
import { extraGameDueUntil } from "./extra-games";
import { effectiveBridge, loadOnlinePlayFixture, waitsForExtraGame, type OnlinePlayFixture, type Side } from "./guard";
import { isPlayableFixtureStatus } from "./preflight";
import { holdWaitingBoard, tiebreakIsPending } from "./result";
import { claimRoomSeat, readRoom, resolveRoom, type RoomClaim, type RoomDeps, type RoomIdentity } from "./room";
import { endRoomAtResult } from "./room-end";

/** What the time limit did for a board:
 *  - `too_early`: the players still have time, or a press that came in time is still being checked. Ask again;
 *  - `both_ready`: they are both ready, and their game is the server's to make;
 *  - `walkover`: one was ready, and has won the match;
 *  - `organiser`: nobody was ready, or the match cannot be settled here: the organiser is asked;
 *  - `gone`: the board does not wait for that game (any more). Somebody else settled it, or its game is made. */
export type ReadySettle = "too_early" | "both_ready" | "walkover" | "organiser" | "gone";

/** A write that lands on the match between our read of it and our own is read again this many times before the caller is told. */
const SETTLE_ATTEMPTS = 4;

const PRESSED = { home: "home_pressed_at", away: "away_pressed_at" } as const;
const READY = { home: "home_ready_at", away: "away_ready_at" } as const;

/** Is `side`'s press still inside its check's time, on the database's clock? Null (not true) for a side that has not pressed. */
const checkRuns = (tx: Tx, side: Side) => tx`clock_timestamp() < ${tx(PRESSED[side])} + ${SEAT_CLAIM_MAX_MS}::int * interval '1 millisecond'`;

/** Does the board wait for exactly this game? */
function waitsFor(f: OnlinePlayFixture, gameNo: number): boolean {
  const b = effectiveBridge(f);
  return b !== null && b.game_no === gameNo && waitsForExtraGame(b);
}

/** Run `read` as the only one that may move this board's match (append-event.ts takes the same lock). */
function underFixtureLock<T>(fixtureId: string, read: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + fixtureId}))`;
    return read(tx);
  }) as Promise<T>;
}

/** The match's draw is not on record any more, so its next game is not owed: the organiser says how the match goes on. */
const holdDrawTakenBack = (fixtureId: string, gameNo: number) =>
  holdWaitingBoard({
    fixtureId,
    reason: "mismatch",
    detail: `extra game ${gameNo - 1} was waiting for its players, but the match's draw is no longer on record`,
  });

/** POST ready, `kind: "ready"`: the caller's seat, exactly as a seat claim takes it (who they are, their Lichess account, their camera), and
 *  then the press. A refused seat is the answer, and the player is not ready: they can press again while the limit lasts, and a page that asks
 *  again after it is still answered for the press that came in time. The FIRST press that passes counts: a second one, after an answer the
 *  player never got, changes nothing and answers the same. A press for a game the match does not wait for answers the state as it is. */
export async function pressReady(
  id: RoomIdentity,
  fixtureId: string,
  a: { gameNo: number; heldParticipantId?: string },
  deps: RoomDeps = {},
): Promise<RoomClaim> {
  const r = await resolveRoom(id, fixtureId, { tellRepairing: true, tellNoAccount: true });
  if (!waitsFor(r.f, a.gameNo)) return { snapshot: await readRoom(id, fixtureId, deps), seat: null, create: null };

  await recordPress(fixtureId, a.gameNo, r.player.side);
  const claim = await claimRoomSeat(id, fixtureId, deps, { heldParticipantId: a.heldParticipantId ?? null });
  if (claim.seat === null) return claim;
  // Both were ready already and only their game is missing: this press asks for it again, whatever their camera does by now.
  if (!claim.seat.seated && (await extraGameDueUntil(fixtureId, a.gameNo)) === null) return claim;

  const publish = deps.publish ?? publishExternalPlayLobby;
  let create: CreateOutcome | null = null;
  if (!tiebreakIsPending(await getFixtureState(await mintOrgOwnerAuth(r.f.orgId), fixtureId))) {
    await holdDrawTakenBack(fixtureId, a.gameNo);
    await publish(fixtureId);
  } else {
    const bothReady = await stampReady(fixtureId, a.gameNo, r.player.side);
    // Before the game is asked of Lichess, which takes seconds: the other player sees "ready" at once. The create sends its own when it is made.
    await publish(fixtureId);
    if (bothReady) {
      create = await askForGame(fixtureId, deps);
      if (!create.created) await publish(fixtureId);
    }
  }
  return { snapshot: await readRoom(id, fixtureId, deps), seat: claim.seat, create };
}

/** The player's press has arrived, if they are in time. Of two in time the LATER is kept: the first may have been refused long ago, and the one
 *  being checked now needs the whole of the check's time. A player who is ready stays as they are. */
async function recordPress(fixtureId: string, gameNo: number, side: Side): Promise<void> {
  await underFixtureLock(
    fixtureId,
    (tx) => tx`
      update fixture_external_play
         set ${tx(PRESSED[side])} = clock_timestamp(), updated_at = now()
       where fixture_id = ${fixtureId} and game_no = ${gameNo} and status = 'pending' and challenge_id is null
         and ${tx(READY[side])} is null and clock_timestamp() < ready_by`,
  );
}

/** The check of the player's press has passed: they are ready since it arrived. Nothing when no press came in time, or when the check's own
 *  time is over. True when both players are ready. */
async function stampReady(fixtureId: string, gameNo: number, side: Side): Promise<boolean> {
  return underFixtureLock(fixtureId, async (tx) => {
    const mine = tx(READY[side]);
    const [row] = await tx<{ bothReady: boolean }[]>`
      update fixture_external_play
         set ${mine} = coalesce(${mine}, case when ${checkRuns(tx, side)} then ${tx(PRESSED[side])} end), updated_at = now()
       where fixture_id = ${fixtureId} and game_no = ${gameNo} and status = 'pending' and challenge_id is null
      returning (home_ready_at is not null and away_ready_at is not null) as "bothReady"`;
    return row?.bothReady === true;
  });
}

/** The press stands whatever happens to the game: a create that throws (a stored token that cannot be opened) is the sweep's to try again,
 *  never an error on the page of the player who pressed. */
async function askForGame(fixtureId: string, deps: RoomDeps): Promise<CreateOutcome> {
  try {
    return await (deps.create ?? ((id: string) => createGameIfReady(id, { now: deps.now, publish: deps.publish })))(fixtureId);
  } catch (err) {
    log.error({ fixtureId, err }, "extra games: both players are ready, and making their game failed");
    return { created: false, reason: "provider_error" };
  }
}

/** POST ready, `kind: "time_up"`: a player's countdown reached zero. The server's own clock decides (`settleReadyTime`), and a settlement that
 *  fails is the sweep's to finish: the player gets the state of the match either way. */
export async function reportReadyTimeUp(id: RoomIdentity, fixtureId: string, a: { gameNo: number }, deps: RoomDeps = {}): Promise<RoomClaim> {
  await resolveRoom(id, fixtureId, { tellRepairing: true, tellNoAccount: true });
  try {
    await settleReadyTime(fixtureId, a.gameNo, deps);
  } catch (err) {
    log.error({ fixtureId, gameNo: a.gameNo, err }, "extra games: settling the time limit failed");
  }
  return { snapshot: await readRoom(id, fixtureId, deps), seat: null, create: null };
}

/** The players' time for game `gameNo` is over: settle the match if it is, once, whoever asks and however often. Safe to call at any time and
 *  for any board. Throws only on a failure of our own (the database, a match written to without a pause). */
export async function settleReadyTime(fixtureId: string, gameNo: number, deps: RoomDeps = {}): Promise<ReadySettle> {
  for (let attempt = 1; attempt <= SETTLE_ATTEMPTS; attempt++) {
    const settled = await settleOnce(fixtureId, gameNo, deps);
    if (settled !== "moved") return settled;
  }
  throw new Error(`extra games: fixture ${fixtureId} was written to on every one of ${SETTLE_ATTEMPTS} attempts to settle game ${gameNo}`);
}

/** `moved`: the match changed between our read of it and our write. Read it again. */
async function settleOnce(fixtureId: string, gameNo: number, deps: RoomDeps): Promise<ReadySettle | "moved"> {
  const f = await loadOnlinePlayFixture(fixtureId);
  if (f === null || !waitsFor(f, gameNo)) return "gone";
  if (!isPlayableFixtureStatus(f.fixtureStatus)) {
    // Decided by somebody else, or by a walkover whose server stopped before the lines below ran.
    await closeDecided(fixtureId, deps);
    return "gone";
  }
  // Read before the lock below, never under it: scoreEvent takes that lock on a connection of its own. What lands after this read moves the
  // ledger's tip, and the walkover is refused.
  const auth = await mintOrgOwnerAuth(f.orgId);
  const engine = await getFixtureState(auth, fixtureId);
  if (!tiebreakIsPending(engine)) return (await askOrganiser(fixtureId, () => holdDrawTakenBack(fixtureId, gameNo), deps)) ?? "moved";

  const who = await readyNow(fixtureId, gameNo);
  if (who === null || !isPlayableFixtureStatus(who.fixtureStatus)) return "moved";
  if (!who.timeUp || who.checking) return "too_early";
  if (who.home && who.away) return "both_ready";
  if (!who.home && !who.away) {
    const detail = `extra game ${gameNo - 1}: neither player was ready in time. The tie-break is owed`;
    return (await askOrganiser(fixtureId, () => holdWaitingBoard({ fixtureId, reason: "tiebreak_owed", detail }), deps)) ?? "moved";
  }

  try {
    await scoreEvent(auth, fixtureId, {
      expected_seq: engine.last_seq,
      type: "core.forfeit",
      payload: { by: who.home ? f.awayEntrantId : f.homeEntrantId, reason: "walkover" },
      idempotency_key: readyForfeitKey(fixtureId, gameNo),
    });
  } catch (err) {
    if (!(err instanceof EngineError)) throw err;
    if (err.code === "SEQ_CONFLICT") return "moved";
    log.error({ fixtureId, gameNo, err }, "extra games: the walkover of a player who was not ready was refused");
    const detail = `extra game ${gameNo - 1}: the ${who.home ? "away" : "home"} player was not ready in time, but the walkover was refused (${err.code})`;
    return (await askOrganiser(fixtureId, () => holdWaitingBoard({ fixtureId, reason: "tiebreak_owed", detail }), deps)) ?? "moved";
  }
  if (await closeDecided(fixtureId, deps)) return "walkover";
  // The walkover is on file and the match is open: an earlier pass wrote it and stopped, and the organiser took it back since. The same key writes
  // no second one, so the match is theirs. (A board somebody else closed meanwhile does not wait any more, and is not held.)
  const detail = `extra game ${gameNo - 1}: the walkover of the ${who.home ? "away" : "home"} player was taken back. The tie-break is owed`;
  return (await askOrganiser(fixtureId, () => holdWaitingBoard({ fixtureId, reason: "tiebreak_owed", detail }), deps)) ?? "walkover";
}

/** The board as it stands when nothing else can move it: whether the time is up, on the database's clock, who is ready, and whether a player who
 *  is not is still being checked. Null when the board does not wait for this game. */
function readyNow(fixtureId: string, gameNo: number) {
  return underFixtureLock(fixtureId, async (tx) => {
    const [row] = await tx<{ timeUp: boolean; home: boolean; away: boolean; checking: boolean; fixtureStatus: string }[]>`
      select clock_timestamp() >= ep.ready_by as "timeUp", ep.home_ready_at is not null as home, ep.away_ready_at is not null as away,
             coalesce((ep.home_ready_at is null and ${checkRuns(tx, "home")}) or (ep.away_ready_at is null and ${checkRuns(tx, "away")}), false)
               as checking,
             f.status as "fixtureStatus"
        from fixture_external_play ep join fixtures f on f.id = ep.fixture_id
       where ep.fixture_id = ${fixtureId} and ep.game_no = ${gameNo} and ep.status = 'pending' and ep.challenge_id is null`;
    return row ?? null;
  });
}

/** Null when the board could not be held: it does not wait any more. */
async function askOrganiser(fixtureId: string, hold: () => Promise<boolean>, deps: RoomDeps): Promise<"organiser" | null> {
  if (!(await hold())) return null;
  await (deps.publish ?? publishExternalPlayLobby)(fixtureId);
  return "organiser";
}

/** The match is decided: its board is over, its camera rooms end, and the players' pages hear of it. False when this call closed no board: another
 *  one did, or the match is open. */
async function closeDecided(fixtureId: string, deps: RoomDeps): Promise<boolean> {
  if (!(await closeBridgeIfUnplayable(fixtureId, deps.now ?? new Date()))) return false;
  endRoomAtResult(fixtureId, deps.room);
  await (deps.publish ?? publishExternalPlayLobby)(fixtureId);
  return true;
}
