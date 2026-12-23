// "I'm ready" for the next extra game of an online knockout (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md
// rules 4 to 6, plan Task 6): each player presses, the game is made when both have, and the time limit settles a match whose player did not.
// Every expected value is the spec's or the plan's.
//
// Driven through the REAL path: the room usecase, the real `createGameIfReady`, the real Board API adapter and HTTP to the Lichess fixture
// server. Only RealtimeKit is a fake, and only where the camera is the subject.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";

// Before ANY import can load board-api: its default client binds the base URL at import (as production does). This suite's own port.
const FX = vi.hoisted(() => {
  const port = 4336;
  process.env.LICHESS_BASE_URL = `http://127.0.0.1:${port}`;
  return { port };
});

import { EngineError } from "@seazn/engine/core";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { __resetCreationQueue, enqueueCreation } from "@/server/external-play/creation-queue";
import { createBoardApi } from "@/server/external-play/lichess/board-api";
import { LINE_CLAIM_COST } from "@/server/external-play/seat-line";
import { REALTIMEKIT_TIMEOUT_MS } from "@/server/external-play/video/realtimekit";
import { MINT_CLAIM_STALE_MS } from "@/server/external-play/window";
import { startLichessFixtureServer, type LichessFixtureServer } from "../../../../e2e/lichess-fixture-server";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { createGameIfReady } from "../external-play/create-game";
import { archiveGame } from "../external-play/extra-games";
import { onlineChessOffered } from "../external-play/online-chess-flag";
import { playGrantRefusal, seatPlayer, type SeatResult } from "../external-play/preflight";
import { holdForOrganiser } from "../external-play/result";
import { claimRoomSeat, readRoom, type RoomDeps } from "../external-play/room";
import { pressReady, reportReadyTimeUp, settleReadyTime, type ReadySettle } from "../external-play/room-ready";
import { stampFixtureCheckIn } from "../me";
import { scoreEvent } from "../scoring";
import { configureRealtimeKit, fakeRealtimeKit } from "./_external-play-rtk-fake";
import { putVideoMeeting } from "./_external-play-seed";
import { drawCurrentGame, putGameOnFile, seedKnockoutGame, winCurrentGame, type SeededGame } from "./_extra-games-seed";

// The real door, wrapped so that two cases can have it refuse once.
vi.mock("../scoring", async (importOriginal) => {
  const real = await importOriginal<typeof import("../scoring")>();
  return { ...real, scoreEvent: vi.fn(real.scoreEvent) };
});
// The club's switch, wrapped so that one case can have it off.
vi.mock("../external-play/online-chess-flag", async (importOriginal) => {
  const real = await importOriginal<typeof import("../external-play/online-chess-flag")>();
  return { ...real, onlineChessOffered: vi.fn(real.onlineChessOffered) };
});
// The queue, wrapped so that a case can see a create join it.
vi.mock("@/server/external-play/creation-queue", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/external-play/creation-queue")>();
  return { ...real, enqueueCreation: vi.fn(real.enqueueCreation) };
});
// The grant check, wrapped so that two cases can have another server write to the board during it.
vi.mock("../external-play/preflight", async (importOriginal) => {
  const real = await importOriginal<typeof import("../external-play/preflight")>();
  return { ...real, playGrantRefusal: vi.fn(real.playGrantRefusal) };
});

const HAS_DB = !!process.env.DATABASE_URL;

let fx: LichessFixtureServer;
beforeAll(async () => {
  if (HAS_DB) fx = await startLichessFixtureServer(FX.port);
});
afterAll(async () => {
  await fx?.close();
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});
beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(onlineChessOffered).mockReset();
  vi.mocked(playGrantRefusal).mockReset();
  __resetCreationQueue();
  fx?.reset();
});
afterEach(() => vi.unstubAllEnvs());

type Side = "home" | "away";
type Row = Record<string, unknown> & { status: string; needs_reason: string | null; game_no: number; challenge_id: string | null; ready_by: string; home_pressed_at: string | null; away_pressed_at: string | null; home_ready_at: string | null; away_ready_at: string | null; last_error: string | null };
/** The whole row as jsonb: timestamps are ISO strings. */
async function bridgeOf(fixtureId: string): Promise<Row> {
  const [row] = await sql<{ r: Row }[]>`select to_jsonb(ep) as r from fixture_external_play ep where fixture_id = ${fixtureId}`;
  return row!.r;
}
async function fixtureOf(fixtureId: string) {
  const [row] = await sql<{ status: string; outcome: { kind: string; winner?: string } | null }[]>`select status, outcome from fixtures where id = ${fixtureId}`;
  return row!;
}
async function eventsOf(fixtureId: string) {
  return sql<{ id: string; seq: number; type: string; payload: Record<string, unknown>; key: string | null }[]>`
    select id, seq, type, payload, idempotency_key as key from score_events where fixture_id = ${fixtureId} order by seq`;
}
const forfeitsOf = async (fixtureId: string) => (await eventsOf(fixtureId)).filter((e) => e.type === "core.forfeit");

const token = (lichessId: string) => `lio_seed_${lichessId}`;
/** A board of a knockout playing 10+5, home White, its main game drawn: it waits for game 2, away White. */
async function waiting(o: { extraGames?: "two" | "one" } = {}): Promise<SeededGame> {
  const g = await seedKnockoutGame({ extraGames: o.extraGames ?? "two" });
  for (const side of [g.home, g.away]) fx.registerToken(token(side.lichessId), side.lichessId);
  expect(await drawCurrentGame(g), "premise: the match goes on").toEqual({ wrote: "next_game" });
  return g;
}
/** No realtime message leaves the test, and the caller's own clock is the real one. */
const deps = (over: Partial<RoomDeps> = {}): RoomDeps => ({ now: new Date(), publish: async () => {}, mintRealtime: async () => "rt", ...over });
const as = (g: SeededGame, side: Side) => ({ kind: "session" as const, userId: g[side].userId });
const press = (g: SeededGame, side: Side, gameNo = 2, over: Partial<RoomDeps> = {}) => pressReady(as(g, side), g.fixtureId, { gameNo }, deps(over));
const settle = (g: SeededGame, gameNo = 2) => settleReadyTime(g.fixtureId, gameNo, deps());
/** The players' five minutes are over. */
async function timeIsUp(g: SeededGame): Promise<void> {
  await sql`update fixture_external_play set ready_by = clock_timestamp() - interval '1 second' where fixture_id = ${g.fixtureId}`;
}
/** The players have `ms` left. */
async function timeLeft(g: SeededGame, ms: number): Promise<void> {
  await sql`update fixture_external_play set ready_by = clock_timestamp() + ${ms}::int * interval '1 millisecond' where fixture_id = ${g.fixtureId}`;
}
/** `ms` go by on the database's clock: every instant of the players' limit is that much longer ago. */
async function timePasses(g: SeededGame, ms: number): Promise<void> {
  const ago = sql`${ms}::int * interval '1 millisecond'`;
  await sql`
    update fixture_external_play
       set ready_by = ready_by - ${ago}, home_pressed_at = home_pressed_at - ${ago}, away_pressed_at = away_pressed_at - ${ago},
           home_ready_at = home_ready_at - ${ago}, away_ready_at = away_ready_at - ${ago}
     where fixture_id = ${g.fixtureId}`;
}
/** A seat check that takes as long as `meanwhile` does, and then gives the real answer, or `answer`. */
const slowly = (meanwhile: () => Promise<unknown>, answer?: SeatResult): RoomDeps["seat"] => async (ask, d) => {
  await meanwhile();
  return answer ?? seatPlayer(ask, d);
};
const CAMERA_OFF: SeatResult = { seated: false, reason: "camera_required", participant: null };
async function takeTheDrawBack(g: SeededGame): Promise<void> {
  const events = await eventsOf(g.fixtureId);
  const draw = events.find((e) => e.type === "boardgame.result")!;
  await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, { expected_seq: events.at(-1)!.seq, type: "core.void", payload: { event_id: draw.id } });
}
const creates = () => fx.calls.filter((c) => c.method === "POST" && /^\/api\/challenge\/[^/]+$/.test(c.path));

describe.runIf(HAS_DB)("pressing ready", () => {
  it("both at the same time: one game, on the extra clock, with White from the row, and never a rematch (counted)", async () => {
    let checked = 0;
    for (let run = 0; run < 3; run++) {
      fx.reset();
      const g = await waiting();
      await Promise.all([press(g, "home"), press(g, "away")]);
      expect(creates(), `run ${run}: one create`).toHaveLength(1);
      const [sent] = creates();
      expect(sent!.path).toBe(`/api/challenge/${g.home.lichessId}`);
      expect(sent!.token, "White's account sends it").toBe(token(g.away.lichessId));
      expect(sent!.body).toMatchObject({ "clock.limit": "300", "clock.increment": "3", rated: "false", color: "white", rules: "noRematch" });
      const row = await bridgeOf(g.fixtureId);
      expect(row).toMatchObject({ status: "ready", game_no: 2, white_side: "away", white_lichess_id: g.away.lichessId, black_lichess_id: g.home.lichessId });
      expect(fx.game(row.challenge_id!)).toMatchObject({ status: "started", white: g.away.lichessId, black: g.home.lichessId });
      expect(Date.parse(row.expires_at as string) - Date.parse(row.ready_by), "the server had five more minutes to make it").toBe(5 * 60_000);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("one at a time: the first waits, the second starts the game and is told so", async () => {
    const g = await waiting();
    const published: string[] = [];
    const publish = async (id: string) => void published.push(id);
    const first = await press(g, "home", 2, { publish });
    expect(first.seat).toMatchObject({ seated: true });
    expect(first.create).toBeNull();
    expect(first.snapshot.extra).toMatchObject({ gameNo: 2, state: "waiting", youReady: true, opponentReady: false });
    expect(published, "the other player's page hears of it").toEqual([g.fixtureId]);
    expect((await readRoom(as(g, "away"), g.fixtureId, deps())).extra).toMatchObject({ youReady: false, opponentReady: true });

    const second = await press(g, "away");
    expect(second.create).toEqual({ created: true, gameId: (await bridgeOf(g.fixtureId)).challenge_id });
    expect(second.snapshot.extra).toMatchObject({ state: "playing", youReady: true, opponentReady: true });
    expect(second.snapshot.game).toMatchObject({ gameId: (await bridgeOf(g.fixtureId)).challenge_id, moves: [], over: false, whiteMs: 300_000 });
  });

  it("the answer was lost and the player presses again: the same answer, the first press stands", async () => {
    const g = await waiting();
    await press(g, "home");
    const { home_pressed_at, home_ready_at } = await bridgeOf(g.fixtureId);
    expect(home_ready_at).not.toBeNull();
    expect((await press(g, "home")).snapshot.extra).toMatchObject({ youReady: true, opponentReady: false });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ home_pressed_at, home_ready_at });
  });

  it("after the time limit a press is not taken, and it holds nothing up", async () => {
    const g = await waiting();
    await press(g, "home");
    await timeIsUp(g);
    expect((await press(g, "away")).snapshot.extra!.youReady).toBe(false);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ away_pressed_at: null, away_ready_at: null });
    expect(await settle(g)).toBe("walkover");
  });

  it("a press for a game the match has gone past answers the state as it is", async () => {
    const g = await waiting();
    await putGameOnFile(g);
    await drawCurrentGame(g);
    const before = await bridgeOf(g.fixtureId);
    expect(before.game_no, "premise: game 3 waits").toBe(3);
    const late = await press(g, "home", 2);
    expect(late).toMatchObject({ seat: null, create: null, snapshot: { gameNo: 3, extra: { gameNo: 3, state: "waiting", youReady: false } } });
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
  });

  it("the organiser took the draw back while the game waited: the organiser is asked, and nobody is ready", async () => {
    const g = await waiting();
    await takeTheDrawBack(g);
    expect((await press(g, "home")).snapshot.extra).toMatchObject({ state: "organiser", youReady: false });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "mismatch", home_ready_at: null });
  });

  it("the club's online chess is switched off, minutes into the check-in: a match that has started goes on", async () => {
    const g = await waiting();
    const now = new Date("2026-10-01T12:05:00.000Z");
    for (const side of ["home", "away"] as const) await stampFixtureCheckIn(g[side].personId, g.fixtureId, g.orgId, { at: now });
    vi.mocked(onlineChessOffered).mockResolvedValue(false);
    const s = await readRoom(as(g, "home"), g.fixtureId, deps({ now }));
    expect(s, "premise: both are in, and the check-in is open").toMatchObject({ phase: "open", you: { checkedIn: true }, opponent: { checkedIn: true } });
    expect(s, "nothing is being made yet: the players press first").toMatchObject({ onlineChessOff: false, creation: null, extra: { state: "waiting" } });
    await press(g, "home");
    expect((await press(g, "away")).create).toMatchObject({ created: true });
  });

  it("a player with no Lichess account linked is told to link it", async () => {
    const g = await waiting();
    await sql`delete from user_external_accounts where user_id = ${g.home.userId}`;
    const answer = await press(g, "home");
    expect(answer.seat).toMatchObject({ seated: false, reason: "lichess_link_required" });
    expect(answer.snapshot.extra).toMatchObject({ youReady: false });
  });
});

describe.runIf(HAS_DB)("the camera and the seat between two games", () => {
  it("a required camera that is off refuses the press; on, the press is taken", async () => {
    configureRealtimeKit();
    const g = await waiting();
    await sql`update stages set camera_policy = 'required' where id = ${g.stageId}`;
    const rtk = fakeRealtimeKit();
    const seat: RoomDeps["seat"] = (ask, d) => seatPlayer(ask, { ...d, video: rtk.video });
    // The fake's peers are dated for this instant (its FAKE_NOW is a second after they join).
    const now = new Date("2026-10-01T12:05:00.000Z");
    const off = await press(g, "home", 2, { seat, now });
    expect(off.seat).toMatchObject({ seated: false, reason: "camera_required" });
    expect((await bridgeOf(g.fixtureId)).home_ready_at).toBeNull();
    if (off.seat?.seated !== false || off.seat.participant === null) throw new Error("a camera refusal carries the player's own token");
    rtk.joinWith(off.seat.participant.authToken);
    const on = await press(g, "home", 2, { seat, now });
    expect(on.seat).toMatchObject({ seated: true });
    expect((await bridgeOf(g.fixtureId)).home_ready_at).not.toBeNull();
  });

  it("the check-in closed long ago: a reload still seats both players, and the time limit does not move", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set ready_by = clock_timestamp() + interval '1 minute' where fixture_id = ${g.fixtureId}`;
    const before = await bridgeOf(g.fixtureId);
    let checked = 0;
    for (const side of ["home", "away"] as const) {
      const claim = await claimRoomSeat(as(g, side), g.fixtureId, deps());
      expect(claim.seat, side).toMatchObject({ seated: true });
      expect(claim.create, side).toBeNull();
      expect(Date.parse(claim.snapshot.extra!.readyBy), side).toBe(Date.parse(before.ready_by));
      checked++;
    }
    expect(checked).toBe(2);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ ready_by: before.ready_by, home_ready_at: null, away_ready_at: null });
  });
});

describe.runIf(HAS_DB)("the time limit", () => {
  it("one player ready: too early before the limit, after it the other one is walked over, and later callers find it done", async () => {
    const g = await waiting();
    await press(g, "home");
    expect(await settle(g)).toBe("too_early");
    await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side: "home" });
    await timeIsUp(g);
    const ended: string[] = [];
    let roomsEnded: Promise<unknown> = Promise.resolve();
    expect(
      await settleReadyTime(g.fixtureId, 2, deps({ room: { defer: (task) => void (roomsEnded = task()), endMeeting: async (id) => void ended.push(id) } })),
    ).toBe("walkover");
    expect(await fixtureOf(g.fixtureId)).toMatchObject({ outcome: { winner: g.home.entrantId } });
    expect(await forfeitsOf(g.fixtureId)).toMatchObject([
      { payload: { by: g.away.entrantId, reason: "walkover" }, key: `extplay:ready:${g.fixtureId}:2` },
    ]);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "finished", needs_reason: null });
    await roomsEnded;
    expect(ended, "the camera room ends with the match").toHaveLength(1);
    expect(await settle(g), "the sweep, after the page").toBe("gone");
    // What each player's room says.
    expect(await readRoom(as(g, "home"), g.fixtureId, deps())).toMatchObject({ result: { outcome: "won" }, extra: { state: "decided", decidedBy: "ready" } });
    expect(await readRoom(as(g, "away"), g.fixtureId, deps())).toMatchObject({ result: { outcome: "lost" }, extra: { state: "decided", decidedBy: "ready" } });
  });

  it("nobody ready: the organiser picks", async () => {
    const g = await waiting();
    await timeIsUp(g);
    expect(await settle(g)).toBe("organiser");
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", game_no: 2, challenge_id: null });
    expect((await readRoom(as(g, "home"), g.fixtureId, deps())).extra).toMatchObject({ state: "organiser", decidedBy: null, undecided: "none_ready" });
  });

  it("both ready and the game not made yet: nobody is walked over, and pressing again makes it while the server's time lasts", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    expect(await settle(g)).toBe("too_early");
    await timeIsUp(g);
    expect(await settle(g)).toBe("both_ready");
    expect((await readRoom(as(g, "home"), g.fixtureId, deps())).extra).toMatchObject({ state: "creating" });
    expect((await press(g, "home")).create).toMatchObject({ created: true });

    const late = await waiting();
    await sql`
      update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp(),
             ready_by = clock_timestamp() - interval '5 minutes 1 second' where fixture_id = ${late.fixtureId}`;
    expect((await press(late, "home")).create, "five more minutes, then no game is made").toEqual({ created: false, reason: "not_ready" });
  });

  it("both pages and the sweep ask at the same moment: one walkover on the ledger (counted)", async () => {
    let checked = 0;
    for (let run = 0; run < 3; run++) {
      const g = await waiting();
      await press(g, "away");
      await timeIsUp(g);
      const [home, away, sweep] = await Promise.all([
        reportReadyTimeUp(as(g, "home"), g.fixtureId, { gameNo: 2 }, deps()),
        reportReadyTimeUp(as(g, "away"), g.fixtureId, { gameNo: 2 }, deps()),
        settle(g),
      ]);
      expect(await forfeitsOf(g.fixtureId), `run ${run}`).toMatchObject([{ payload: { by: g.home.entrantId } }]);
      expect(await fixtureOf(g.fixtureId)).toMatchObject({ outcome: { winner: g.away.entrantId } });
      expect(home.snapshot.result, `run ${run}`).toMatchObject({ outcome: "lost" });
      expect(away.snapshot.result, `run ${run}`).toMatchObject({ outcome: "won" });
      expect(["walkover", "gone"]).toContain(sweep);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the draw was taken back: the organiser is asked, and nobody is walked over", async () => {
    const g = await waiting();
    await press(g, "home");
    await takeTheDrawBack(g);
    await timeIsUp(g);
    expect(await settle(g)).toBe("organiser");
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "mismatch" });
    expect(await forfeitsOf(g.fixtureId)).toEqual([]);
  });

  it("the players are told why the match waits only when their own games are the reason: never for a draw taken back, or any other hold", async () => {
    const says = async (g: SeededGame) => (await readRoom(as(g, "home"), g.fixtureId, deps())).extra!;
    const back = await waiting();
    await takeTheDrawBack(back);
    await timeIsUp(back);
    expect(await settle(back)).toBe("organiser");
    expect(await says(back), "taken back: nobody was ready, and that is not why").toMatchObject({ state: "organiser", youReady: false, opponentReady: false, undecided: null });

    const again = await waiting();
    await takeTheDrawBack(again);
    const tip = (await eventsOf(again.fixtureId)).at(-1)!.seq;
    await scoreEvent(await mintOrgOwnerAuth(again.orgId), again.fixtureId, { expected_seq: tip, type: "boardgame.result", payload: { winner: null } });
    await timeIsUp(again);
    expect(await settle(again)).toBe("organiser");
    expect(await bridgeOf(again.fixtureId), "premise: the draw stands again, and the pick is owed").toMatchObject({ needs_reason: "tiebreak_owed" });
    expect(await says(again), "taken back and entered again: the players may have been told to stop waiting").toMatchObject({ state: "organiser", undecided: null });

    const unlinked = await waiting();
    await timeIsUp(unlinked);
    await holdForOrganiser({ fixtureId: unlinked.fixtureId, reason: "token_revoked", seat: "white" });
    expect(await says(unlinked)).toMatchObject({ state: "organiser", undecided: null });

    const drawn = await waiting({ extraGames: "one" });
    await putGameOnFile(drawn);
    await drawCurrentGame(drawn);
    expect(await says(drawn)).toMatchObject({ state: "organiser", undecided: "all_drawn", games: [{ outcome: "draw" }, { outcome: "draw" }] });
  });

  it("the organiser decided the match first: that stands, and the board is closed", async () => {
    const g = await waiting();
    await press(g, "home");
    await timeIsUp(g);
    const events = await eventsOf(g.fixtureId);
    await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, {
      expected_seq: events.at(-1)!.seq, type: "boardgame.tiebreak", payload: { rung: "blitz", winner: g.away.entrantId },
    });
    expect(await settle(g)).toBe("gone");
    expect(await fixtureOf(g.fixtureId)).toMatchObject({ outcome: { winner: g.away.entrantId } });
    expect((await bridgeOf(g.fixtureId)).status).toBe("finished");
  });
});

// The seat's check asks the camera's vendor, so it takes seconds. The players' limit runs out during it here: they press with 30 s left and
// 32 s go by. A check may take a claim's calls, each to the vendor's own timeout (seat-line.ts, realtimekit.ts).
describe.runIf(HAS_DB)("the limit runs out while a press is being checked", () => {
  const CHECK_MS = LINE_CLAIM_COST * REALTIMEKIT_TIMEOUT_MS;
  const LEFT_MS = 30_000;
  const GONE_BY_MS = 32_000;
  it("premise: the limit is over by then, and the check may still go on", () => {
    expect(GONE_BY_MS).toBeGreaterThan(LEFT_MS);
    expect(GONE_BY_MS + 20_000).toBeLessThan(CHECK_MS);
    expect(2 * GONE_BY_MS).toBeGreaterThan(CHECK_MS);
  });
  /** One player is ready, the other has `LEFT_MS` to press. */
  async function oneToGo(ready: Side = "home"): Promise<SeededGame> {
    const g = await waiting();
    await press(g, ready);
    await timeLeft(g, LEFT_MS);
    return g;
  }
  /** What the settlement does during a check in which the limit runs out. */
  function limitDuring(g: SeededGame) {
    const settled: ReadySettle[] = [];
    return { settled, meanwhile: async () => { await timePasses(g, GONE_BY_MS); settled.push(await settle(g)); } };
  }

  it("the check passes: the player was in time, and the game is made", async () => {
    const g = await oneToGo();
    const limit = limitDuring(g);
    const answer = await press(g, "away", 2, { seat: slowly(limit.meanwhile) });
    expect(limit.settled, "nobody is put out during the check").toEqual(["too_early"]);
    expect(answer).toMatchObject({ seat: { seated: true }, create: { created: true }, snapshot: { extra: { state: "playing", youReady: true } } });
    const row = await bridgeOf(g.fixtureId);
    expect(row.away_ready_at, "ready since the press arrived").toEqual(row.away_pressed_at);
    expect(Date.parse(row.away_ready_at!)).toBeLessThan(Date.parse(row.ready_by));
    expect(await forfeitsOf(g.fixtureId)).toEqual([]);
  });

  it("the check refuses, or breaks: the other player wins when a check's time is over, not before (counted)", async () => {
    let checked = 0;
    for (const [how, ready, late] of [["refuses", "home", "away"], ["breaks", "away", "home"]] as const) {
      const g = await oneToGo(ready);
      const limit = limitDuring(g);
      const seat = slowly(async () => {
        await limit.meanwhile();
        if (how === "breaks") throw new Error("the camera's vendor is down");
      }, CAMERA_OFF);
      if (how === "breaks") await expect(press(g, late, 2, { seat }), how).rejects.toThrow("vendor is down");
      else {
        const answer = await press(g, late, 2, { seat });
        expect(answer, how).toMatchObject({ seat: { seated: false, reason: "camera_required" }, snapshot: { extra: { state: "waiting", youReady: false } } });
      }
      expect([...limit.settled, await settle(g)], how).toEqual(["too_early", "too_early"]);
      await timePasses(g, GONE_BY_MS);
      expect(await settle(g), how).toBe("walkover");
      expect(await fixtureOf(g.fixtureId), how).toMatchObject({ outcome: { winner: g[ready].entrantId } });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("both are being checked: nobody is put out, and one game is made", async () => {
    const g = await waiting();
    await timeLeft(g, LEFT_MS);
    const limit = limitDuring(g);
    let inside = 0;
    let open!: () => void;
    const over = new Promise<void>((resolve) => { open = resolve; });
    const seat = slowly(async () => {
      if (++inside === 2) await limit.meanwhile().finally(open);
      await over;
    });
    await Promise.all([press(g, "home", 2, { seat }), press(g, "away", 2, { seat })]);
    expect(limit.settled).toEqual(["too_early"]);
    expect(creates()).toHaveLength(1);
    expect((await bridgeOf(g.fixtureId)).status).toBe("ready");
    expect(await forfeitsOf(g.fixtureId)).toEqual([]);
  });

  it("refused, the camera put right, and pressed again before the limit: the second press has a whole check of its own", async () => {
    const g = await oneToGo();
    await timeLeft(g, LEFT_MS + GONE_BY_MS);
    expect((await press(g, "away", 2, { seat: slowly(async () => {}, CAMERA_OFF) })).seat).toMatchObject({ seated: false });
    await timePasses(g, GONE_BY_MS);
    // 64 s after the first press, 32 s after the second.
    const limit = limitDuring(g);
    const answer = await press(g, "away", 2, { seat: slowly(limit.meanwhile) });
    expect(limit.settled).toEqual(["too_early"]);
    expect(answer).toMatchObject({ create: { created: true }, snapshot: { extra: { youReady: true } } });
  });

  it("the camera was still starting at the limit, and the page asks again: the press in time is the one that counts", async () => {
    const g = await oneToGo();
    const starting: SeatResult = { seated: false, reason: "camera_starting", participant: null };
    await press(g, "away", 2, { seat: slowly(async () => {}, starting) });
    await timePasses(g, GONE_BY_MS);
    expect((await press(g, "away")).create).toMatchObject({ created: true });
  });

  it("a check that ends after its time is over does not count", async () => {
    const g = await oneToGo();
    const answer = await press(g, "away", 2, { seat: slowly(() => timePasses(g, 2 * GONE_BY_MS)) });
    expect(answer).toMatchObject({ seat: { seated: true }, create: null, snapshot: { extra: { youReady: false } } });
    expect(await settle(g)).toBe("walkover");
  });
});

describe.runIf(HAS_DB)("what the room says of the match", () => {
  it("through to the last game: the colours swap, the clock changes, and each finished game is told from the player's side", async () => {
    const g = await waiting();
    const home = async () => readRoom(as(g, "home"), g.fixtureId, deps());
    expect(await home()).toMatchObject({
      gameNo: 2, you: { colour: "black" }, meta: { limitSeconds: 300, incrementSeconds: 3 },
      extra: { gameNo: 2, of: 2, clock: { limitSeconds: 300, incrementSeconds: 3 }, yourColour: "black", state: "waiting", decidedBy: null, games: [{ no: 1, clock: "10+5", outcome: "draw" }] },
    });
    await putGameOnFile(g);
    expect((await home()).extra).toMatchObject({ state: "playing", games: [{ no: 1 }] });
    await drawCurrentGame(g);
    expect((await home()).extra).toMatchObject({
      gameNo: 3, clock: { limitSeconds: 180, incrementSeconds: 2 }, yourColour: "white", state: "waiting",
      games: [{ no: 1, clock: "10+5", outcome: "draw" }, { no: 2, clock: "5+3", outcome: "draw" }],
    });
    await putGameOnFile(g);
    await winCurrentGame(g, "white");
    const won = await home();
    expect(won.result).toMatchObject({ outcome: "won", score: "1–0" });
    expect(won.extra).toMatchObject({ state: "decided", decidedBy: "game" });
    expect(won.extra!.games.at(-1)).toEqual({ no: 3, clock: "3+2", outcome: "won" });
    const lost = await readRoom(as(g, "away"), g.fixtureId, deps());
    expect(lost.result).toMatchObject({ outcome: "lost" });
    expect(lost.extra!.games.map((x) => x.outcome)).toEqual(["draw", "draw", "lost"]);
  });

  it("the winning game is listed from the row when the server stopped before it was kept", async () => {
    const g = await waiting({ extraGames: "one" });
    await putGameOnFile(g);
    await winCurrentGame(g, "white");
    await sql`delete from fixture_external_games where fixture_id = ${g.fixtureId} and game_no = 2`;
    const s = await readRoom(as(g, "away"), g.fixtureId, deps());
    expect(s.extra).toMatchObject({ of: 1, state: "decided", decidedBy: "game", games: [{ no: 1, outcome: "draw" }, { no: 2, clock: "3+2", outcome: "won" }] });
  });

  it("a game the organiser stopped is told as stopped, and the match as the organiser's", async () => {
    const g = await waiting();
    const gameId = await putGameOnFile(g);
    await sql.begin((tx) => archiveGame(tx, { fixtureId: g.fixtureId, gameId, endedBy: "organiser", winnerSide: null }));
    const events = await eventsOf(g.fixtureId);
    await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, { expected_seq: events.at(-1)!.seq, type: "core.settle", payload: { winner: g.home.entrantId, method: "organiser" } });
    const s = await readRoom(as(g, "home"), g.fixtureId, deps());
    expect(s.extra).toMatchObject({ state: "decided", decidedBy: "organiser", games: [{ no: 1, outcome: "draw" }, { no: 2, outcome: "stopped" }] });
  });
});

describe.runIf(HAS_DB)("making the game goes wrong", () => {
  it("a player's Lichess grant is gone by the time the other presses: the organiser is asked, with the seat", async () => {
    const g = await waiting();
    await press(g, "home");
    await sql`update user_external_accounts set scopes = ${sql.array(["board:play"])} where user_id = ${g.home.userId}`;
    expect((await press(g, "away")).create).toMatchObject({ created: false });
    // Game 2: home has Black.
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "token_revoked", revoked_seat: "black", white_side: "away", challenge_id: null });
  });

  it("Lichess refuses White's token at the create: the same hold, White's seat, and the row keeps the colours of the game", async () => {
    const g = await waiting();
    await press(g, "home");
    fx.revokeToken(token(g.away.lichessId));
    expect((await press(g, "away")).create).toEqual({ created: false, reason: "provider_error" });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({
      status: "needs_organiser", needs_reason: "token_revoked", revoked_seat: "white", white_side: "away", white_lichess_id: g.away.lichessId, black_lichess_id: g.home.lichessId,
    });
  });

  it("Lichess refuses Black's token at the accept: the game never started, so neither player is offered a move, as on a main game", async () => {
    const g = await waiting();
    await press(g, "away");
    // Game 2: home has Black.
    fx.revokeToken(token(g.home.lichessId));
    expect((await press(g, "home")).create).toEqual({ created: false, reason: "provider_error" });
    const row = await bridgeOf(g.fixtureId);
    expect(row).toMatchObject({ status: "needs_organiser", needs_reason: "token_revoked", revoked_seat: null });
    expect(row.last_error, "whose token it was").toContain("accept:unauthorized");
    expect(fx.game(row.challenge_id!), "premise: only a challenge").toMatchObject({ status: "created" });
    let checked = 0;
    for (const side of ["home", "away"] as const) {
      expect(await readRoom(as(g, side), g.fixtureId, deps()), side).toMatchObject({ canAct: false, frozen: "both" });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("another server recorded the game a moment before: neither the missing grant nor the other account holds that game (counted)", async () => {
    let checked = 0;
    for (const why of ["grant", "account"] as const) {
      const g = await waiting();
      await sql`update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
      if (why === "account") await sql`update user_external_accounts set external_user_id = ${"other-" + g.home.lichessId} where user_id = ${g.home.userId}`;
      let gameId = "";
      vi.mocked(playGrantRefusal).mockImplementationOnce(async () => {
        gameId = await putGameOnFile(g);
        return why === "grant" ? "lichess_reconsent_required" : null;
      });
      expect(await createGameIfReady(g.fixtureId, { publish: async () => {} }), why).toMatchObject({ created: false });
      expect(await bridgeOf(g.fixtureId), why).toMatchObject({ status: "live", challenge_id: gameId, needs_reason: null });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("both were ready and the create failed: a press makes the game, also when that player's camera is off by now", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    const answer = await press(g, "home", 2, { seat: slowly(async () => {}, CAMERA_OFF) });
    expect(answer).toMatchObject({ seat: { seated: false, reason: "camera_required" }, create: { created: true } });
  });

  /** Both ready, and an earlier send whose answer was never recorded: a create may exist at Lichess. */
  async function lostCreate(g: SeededGame): Promise<void> {
    const at = new Date(Date.now() - MINT_CLAIM_STALE_MS - 1);
    await sql`
      update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp(), mint_claimed_at = ${at}, create_sent_at = ${at}
       where fixture_id = ${g.fixtureId}`;
  }
  /** Away challenges home at lichess.org on game 2's clock, by hand, and home accepts. */
  const byHand = (g: SeededGame, accept: boolean) => atLichess(g, accept, false);
  async function atLichess(g: SeededGame, accept: boolean, noRematch: boolean): Promise<string> {
    const lichess = createBoardApi({ baseUrl: fx.url });
    const made = await lichess.createChallengeToUser({ whiteToken: token(g.away.lichessId), blackUsername: g.home.lichessId, limitSeconds: 300, incrementSeconds: 3, noRematch });
    if (!made.ok) throw new Error("the fixture refused the challenge");
    if (accept) await lichess.acceptChallenge({ blackToken: token(g.home.lichessId), challengeId: made.challengeId });
    return made.challengeId;
  }

  it("our create is lost and only a game the players started themselves exists: the organiser is asked, never that game", async () => {
    let checked = 0;
    for (const accept of [true, false]) {
      fx.reset();
      const g = await waiting();
      await lostCreate(g);
      const theirs = await byHand(g, accept);
      expect((await createGameIfReady(g.fixtureId, { publish: async () => {} })), `accepted ${accept}`).toEqual({ created: false, reason: "provider_error" });
      const row = await bridgeOf(g.fixtureId);
      expect(row).toMatchObject({ status: "needs_organiser", needs_reason: "create_outcome_unknown", challenge_id: null, game_no: 2 });
      expect(row.last_error).toContain(theirs);
      expect(creates().length, "only the one made by hand").toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("our create is lost and its challenge is still listed with our own rule: that challenge becomes the game", async () => {
    const g = await waiting();
    await lostCreate(g);
    const ours = await atLichess(g, false, true);
    expect(await createGameIfReady(g.fixtureId, { publish: async () => {} })).toEqual({ created: true, gameId: ours });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "ready", challenge_id: ours, game_no: 2 });
    expect(fx.game(ours)).toMatchObject({ status: "started" });
    expect(creates(), "nothing is sent again").toHaveLength(1);
  });

  it("a player links another Lichess account: the room names the match's own, and no game is made on the new one", async () => {
    const g = await waiting();
    await press(g, "home");
    await sql`update user_external_accounts set external_user_id = ${"other-" + g.home.lichessId} where user_id = ${g.home.userId}`;
    expect((await readRoom(as(g, "home"), g.fixtureId, deps())).otherAccount).toBe(g.home.lichessId);
    expect((await press(g, "away")).create).toMatchObject({ created: false });
    // Game 2: home has Black.
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "account_changed", revoked_seat: "black", challenge_id: null });
    expect(creates()).toEqual([]);
  });

  it("the draw is taken back after both pressed: no game is made, and a player's missing grant is no matter any more", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    await sql`update user_external_accounts set scopes = ${sql.array(["board:play"])} where user_id = ${g.home.userId}`;
    await takeTheDrawBack(g);
    expect(await createGameIfReady(g.fixtureId, { publish: async () => {} })).toEqual({ created: false, reason: "not_ready" });
    expect(creates()).toEqual([]);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "pending", needs_reason: null });
  });

  it("the draw is taken back while the create waits in the queue: no game is made", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set home_ready_at = clock_timestamp(), away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    let release!: () => void;
    const ahead = new Promise<void>((resolve) => { release = resolve; });
    const blocker = enqueueCreation({ key: `blocker-${g.fixtureId}`, challenger: `blocker-${g.fixtureId}` }, () => ahead);
    const create = createGameIfReady(g.fixtureId, { publish: async () => {} });
    await vi.waitFor(() => expect(enqueueCreation).toHaveBeenCalledWith(expect.objectContaining({ key: g.fixtureId }), expect.anything()), { timeout: 600_000, interval: 50 });
    await takeTheDrawBack(g);
    release();
    await blocker;
    expect(await create).toEqual({ created: false, reason: "not_ready" });
    expect(creates()).toEqual([]);
    expect((await bridgeOf(g.fixtureId)).challenge_id).toBeNull();
  });

  it("our create is lost and Lichess lists only a finished game of this match: a new game is made", async () => {
    const g = await waiting();
    const old = await byHand(g, true);
    await sql`update fixture_external_games set game_id = ${old} where fixture_id = ${g.fixtureId} and game_no = 1`;
    await lostCreate(g);
    const made = await createGameIfReady(g.fixtureId, { publish: async () => {} });
    expect(made).toMatchObject({ created: true });
    const row = await bridgeOf(g.fixtureId);
    expect(row.challenge_id).not.toBe(old);
    expect(row).toMatchObject({ status: "ready", game_no: 2 });
  });

  it("the engine refuses the walkover: the organiser is asked, and the player's page still gets its answer", async () => {
    const errors = vi.spyOn(log, "error").mockImplementation(() => undefined as never);
    const g = await waiting();
    await press(g, "home");
    await timeIsUp(g);
    vi.mocked(scoreEvent).mockRejectedValueOnce(new EngineError("INVALID_EVENT", "refused by the test"));
    const answer = await reportReadyTimeUp(as(g, "home"), g.fixtureId, { gameNo: 2 }, deps());
    expect(answer.snapshot.extra).toMatchObject({ state: "organiser" });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed" });
    expect((await bridgeOf(g.fixtureId)).last_error).toContain("INVALID_EVENT");
    expect(errors).toHaveBeenCalled();
  });

  it("another write lands on the match first: the settlement reads it again and still settles", async () => {
    const g = await waiting();
    await press(g, "home");
    await timeIsUp(g);
    vi.mocked(scoreEvent).mockRejectedValueOnce(new EngineError("SEQ_CONFLICT", "somebody wrote first"));
    expect(await settle(g)).toBe("walkover");
    expect(await forfeitsOf(g.fixtureId)).toHaveLength(1);
  });
});
