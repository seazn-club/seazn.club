// The scheduled jobs over an online knockout's EXTRA games (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md
// rules 5 to 8, plan Task 7): a match that waits for its next game has no page open, a server that restarted, or two servers looking at once.
// Every expected value is the spec's, the plan's, or a declared constant.
//
// Driven through the REAL jobs (`sweepExternalPlay`, `closeNoShows`), the real create and the real Board API adapter, over HTTP to the Lichess
// fixture server. The clock that decides a player's time is the DATABASE's, so a case moves the row's instants, never the pass's `now`.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Before ANY import can load board-api: its default client binds the base URL at import (as production does). This suite's own port.
const FX = vi.hoisted(() => {
  const port = 4337;
  process.env.LICHESS_BASE_URL = `http://127.0.0.1:${port}`;
  return { port };
});

import { sql } from "@/lib/db";
import { publishExternalPlayLobby } from "@/lib/realtime";
import { EXTRA_GAME_CREATE_GIVE_UP_MS, extraGameClocks } from "@/lib/extra-games";
import { __resetCreationQueue } from "@/server/external-play/creation-queue";
import { SEAT_CLAIM_MAX_MS } from "@/server/external-play/seat-ask-limit";
import { DEADLINE_AFTER_MS, MINT_CLAIM_STALE_MS, NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS } from "@/server/external-play/window";
import { startLichessFixtureServer, type LichessFixtureServer } from "../../../../e2e/lichess-fixture-server";
import { log } from "@/server/logger";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { createGameIfReady } from "../external-play/create-game";
import { giveUpOnExtraGame } from "../external-play/extra-games";
import { readRoom, type RoomDeps } from "../external-play/room";
import { pressReady, settleReadyTime } from "../external-play/room-ready";
import {
  NO_SHOW_CLOSE_BUDGET_MS,
  STRANDED_CREATE_AFTER_MS,
  SWEEP_CADENCE_MS,
  SWEEP_JOBS,
  SWEEP_MOVE_BUDGET,
  SWEEP_NO_SHOW_BUDGET_MS,
  closeNoShows,
  sweepExternalPlay,
  type SweepDeps,
} from "../external-play/sweep";
import { dueExtraGames, settleExtraGames } from "../external-play/sweep/extra-game-time";
import { startPass } from "../external-play/sweep/pass";
import { stampFixtureCheckIn } from "../me";
import { scoreEvent } from "../scoring";
import { NO_PRUNE, NO_WINDOW, putVideoMeeting } from "./_external-play-seed";
import { drawCurrentGame, seedKnockoutGame, type SeededGame } from "./_extra-games-seed";

// No realtime message leaves the test.
vi.mock("@/lib/realtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/realtime")>();
  return { ...real, publishExternalPlayLobby: vi.fn(async () => {}), publishRoomBroadcast: vi.fn(async () => {}) };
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
const roomsEnded: string[] = [];
beforeEach(() => {
  vi.mocked(publishExternalPlayLobby).mockReset().mockResolvedValue(undefined);
  __resetCreationQueue();
  roomsEnded.length = 0;
  fx?.reset();
});

type Side = "home" | "away";
type Row = Record<string, unknown> & { status: string; needs_reason: string | null; game_no: number; challenge_id: string | null; last_error: string | null };
/** The whole row as jsonb: timestamps are ISO strings. */
async function bridgeOf(fixtureId: string): Promise<Row> {
  const [row] = await sql<{ r: Row }[]>`select to_jsonb(ep) as r from fixture_external_play ep where fixture_id = ${fixtureId}`;
  return row!.r;
}
const meetingsOf = (fixtureId: string) =>
  sql<{ r: Record<string, unknown> }[]>`select to_jsonb(m) as r from fixture_video_meetings m where fixture_id = ${fixtureId} order by side`;
async function outcomeOf(fixtureId: string) {
  const [row] = await sql<{ outcome: { winner?: string } | null }[]>`select outcome from fixtures where id = ${fixtureId}`;
  return row!.outcome;
}
const eventsOf = (fixtureId: string) =>
  sql<{ id: string; seq: number; type: string; payload: Record<string, unknown> }[]>`
    select id, seq, type, payload from score_events where fixture_id = ${fixtureId} order by seq`;
const forfeitsOf = async (fixtureId: string) => (await eventsOf(fixtureId)).filter((e) => e.type === "core.forfeit");

const token = (lichessId: string) => `lio_seed_${lichessId}`;
const linkAtLichess = (g: SeededGame) => {
  for (const side of [g.home, g.away]) fx.registerToken(token(side.lichessId), side.lichessId);
};
/** A board of a knockout playing 10+5, home White, its main game drawn: it waits for game 2, away White. */
async function waiting(): Promise<SeededGame> {
  const g = await seedKnockoutGame({ extraGames: "two" });
  linkAtLichess(g);
  expect(await drawCurrentGame(g), "premise: the match goes on").toEqual({ wrote: "next_game" });
  return g;
}
const deps = (over: Partial<RoomDeps> = {}): RoomDeps => ({ now: new Date(), publish: async () => {}, mintRealtime: async () => "rt", ...over });
const as = (g: SeededGame, side: Side) => ({ kind: "session" as const, userId: g[side].userId });
const press = (g: SeededGame, side: Side, over: Partial<RoomDeps> = {}) => pressReady(as(g, side), g.fixtureId, { gameNo: 2 }, deps(over));
/** Both players press, and the server that should make their game does not. */
async function bothReady(g: SeededGame): Promise<void> {
  const create = async (): Promise<never> => {
    throw new Error("the server stopped");
  };
  await press(g, "home", { create });
  expect((await press(g, "away", { create })).create, "premise: no game").toEqual({ created: false, reason: "provider_error" });
}
/** `ms` go by on the database's clock: every instant of the players' limit, and of a create on its way, is that much longer ago. */
async function timePasses(g: SeededGame, ms: number): Promise<void> {
  const ago = sql`${ms}::int * interval '1 millisecond'`;
  await sql`
    update fixture_external_play
       set ready_by = ready_by - ${ago}, home_pressed_at = home_pressed_at - ${ago}, away_pressed_at = away_pressed_at - ${ago},
           home_ready_at = home_ready_at - ${ago}, away_ready_at = away_ready_at - ${ago},
           mint_claimed_at = mint_claimed_at - ${ago}, create_sent_at = create_sent_at - ${ago}
     where fixture_id = ${g.fixtureId}`;
}
/** Until `ms` after the players' limit. */
async function untilAfterLimit(g: SeededGame, ms: number): Promise<void> {
  const [row] = await sql<{ left: number }[]>`
    select extract(epoch from ready_by - clock_timestamp())::float8 * 1000 as left from fixture_external_play where fixture_id = ${g.fixtureId}`;
  await timePasses(g, Math.round(row!.left + ms));
}
const GIVE_UP = EXTRA_GAME_CREATE_GIVE_UP_MS;

const passDeps = (gs: readonly SeededGame[], over: SweepDeps = {}): SweepDeps => ({
  ...NO_PRUNE, ...NO_WINDOW, serialise: false, orgIds: gs.map((g) => g.orgId), endMeeting: async (id) => void roomsEnded.push(id), ...over,
});
const sweep = (gs: readonly SeededGame[], over: SweepDeps = {}) => sweepExternalPlay(passDeps(gs, over));
const close = (gs: readonly SeededGame[], over: SweepDeps = {}) => closeNoShows(passDeps(gs, over));
const creates = () => fx.calls.filter((c) => c.method === "POST" && /^\/api\/challenge\/[^/]+$/.test(c.path));

/** The two passes that settle the time limit: about every 30 s, and every 5 minutes with everything else. */
const PASSES = [["the close pass", close], ["the sweep", sweep]] as const;

describe.runIf(HAS_DB)("a board that waits for its players", () => {
  it("is left alone by a whole sweep: the check-in closed long ago, both players came, the camera rooms are open", async () => {
    const g = await waiting();
    const [open] = await sql<{ at: Date }[]>`select opened_at as at from stage_round_opens where stage_id = ${g.stageId}`;
    for (const side of ["home", "away"] as const) {
      await stampFixtureCheckIn(g[side].personId, g.fixtureId, g.orgId, { at: new Date(open!.at.getTime() + 60_000) });
      await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side });
    }
    const before = [await bridgeOf(g.fixtureId), await meetingsOf(g.fixtureId)];
    const report = await sweep([g]);
    expect([await bridgeOf(g.fixtureId), await meetingsOf(g.fixtureId)]).toEqual(before);
    expect(report).toMatchObject({ noShows: 0, extraGameSettled: 0, heldForOrganiser: 0, meetingsEnded: 0, bridgesClosed: 0, failures: [] });
    expect(roomsEnded).toEqual([]);
    expect(SWEEP_JOBS.length, "every job ran over it").toBe(10);
  });

  it("is left alone by the close pass, the check-in having ended a minute ago", async () => {
    const g = await waiting();
    const opened = new Date(Date.now() - DEADLINE_AFTER_MS - NO_SHOW_CLOSE_AFTER_MS - 60_000);
    await sql`update stage_round_opens set opened_at = ${opened} where stage_id = ${g.stageId}`;
    for (const side of ["home", "away"] as const) {
      await stampFixtureCheckIn(g[side].personId, g.fixtureId, g.orgId, { at: new Date(opened.getTime() + 60_000) });
    }
    const before = await bridgeOf(g.fixtureId);
    expect(await close([g])).toMatchObject({ scanned: 0, noShows: 0, extraGameSettled: 0, heldForOrganiser: 0, failed: 0 });
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
  });

  it("its main game was drawn within minutes, so the match's check-in is still open: the main game's retry asks for no game", async () => {
    const g = await waiting();
    const opened = new Date(Date.now() - DEADLINE_AFTER_MS / 2);
    await sql`update stage_round_opens set opened_at = ${opened} where stage_id = ${g.stageId}`;
    for (const side of ["home", "away"] as const) {
      await stampFixtureCheckIn(g[side].personId, g.fixtureId, g.orgId, { at: new Date(opened.getTime() + 60_000) });
    }
    expect(await sweep([g])).toMatchObject({ mintRetries: 0, noShows: 0, extraGameSettled: 0, failures: [] });
  });
});

describe.runIf(HAS_DB)("the players' time is over, and no page is open", () => {
  it.each(PASSES)("%s: the player who was ready wins, and the camera rooms end", async (_name, pass) => {
    const g = await waiting();
    const rooms = [await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side: "home" }), await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side: "away" })];
    await press(g, "home");
    expect(await pass([g]), "a second before the limit").toMatchObject({ extraGameSettled: 0 });
    await untilAfterLimit(g, 1_000);
    expect(await pass([g])).toMatchObject({ extraGameSettled: 1, noShows: 0, heldForOrganiser: 0, failures: [] });
    expect(await outcomeOf(g.fixtureId)).toMatchObject({ winner: g.home.entrantId });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "finished", needs_reason: null });
    await vi.waitFor(() => expect([...new Set(roomsEnded)].sort()).toEqual([...rooms].sort()));
    expect(await pass([g]), "nothing is left to settle").toMatchObject({ extraGameSettled: 0, failures: [] });
    expect(await forfeitsOf(g.fixtureId)).toMatchObject([{ payload: { by: g.away.entrantId, reason: "walkover" } }]);
  });

  it.each(PASSES)("%s: nobody was ready, so the organiser is asked, once", async (_name, pass) => {
    const g = await waiting();
    await untilAfterLimit(g, 1_000);
    expect(await pass([g])).toMatchObject({ extraGameSettled: 1, heldForOrganiser: 1, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed" });
    expect(await pass([g])).toMatchObject({ extraGameSettled: 0, heldForOrganiser: 0 });
  });

  it("a press that came in time is still being checked: the board is left alone, and settled when the check's time is over", async () => {
    const g = await waiting();
    await press(g, "home");
    await untilAfterLimit(g, 1_000);
    await sql`update fixture_external_play set away_pressed_at = ready_by - interval '1 second' where fixture_id = ${g.fixtureId}`;
    const before = await bridgeOf(g.fixtureId);
    expect(await close([g]), "looked at, and left").toMatchObject({ scanned: 1, extraGameSettled: 0, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
    await timePasses(g, SEAT_CLAIM_MAX_MS);
    expect(await close([g])).toMatchObject({ extraGameSettled: 1 });
    expect(await outcomeOf(g.fixtureId)).toMatchObject({ winner: g.home.entrantId });
  });

  it("the sweep, the close pass and a page at the same moment: one walkover (counted)", async () => {
    let checked = 0;
    for (let run = 0; run < 3; run++) {
      const g = await waiting();
      await press(g, "away");
      await untilAfterLimit(g, 1_000);
      const [a, b] = await Promise.all([sweep([g]), close([g]), settleReadyTime(g.fixtureId, 2, deps())]);
      expect([a.failures, b.failures], `run ${run}`).toEqual([[], []]);
      expect(await forfeitsOf(g.fixtureId), `run ${run}`).toMatchObject([{ payload: { by: g.home.entrantId } }]);
      expect(await outcomeOf(g.fixtureId)).toMatchObject({ winner: g.away.entrantId });
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the walkover was written and the server stopped there: the next pass closes the board", async () => {
    const g = await waiting();
    await press(g, "home");
    await untilAfterLimit(g, 1_000);
    const [last] = (await eventsOf(g.fixtureId)).slice(-1);
    await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, {
      expected_seq: last!.seq, type: "core.forfeit", payload: { by: g.away.entrantId, reason: "walkover" }, idempotency_key: `extplay:ready:${g.fixtureId}:2`,
    });
    expect((await bridgeOf(g.fixtureId)).status, "premise: the board still waits").toBe("pending");
    expect(await close([g])).toMatchObject({ scanned: 1, failures: [] });
    expect((await bridgeOf(g.fixtureId)).status).toBe("finished");
    expect(await forfeitsOf(g.fixtureId)).toHaveLength(1);
  });

  it("the walkover was written, the server stopped, and the organiser took it back before the next pass: they are asked who wins", async () => {
    const g = await waiting();
    await press(g, "home");
    await untilAfterLimit(g, 1_000);
    const auth = await mintOrgOwnerAuth(g.orgId);
    const tip = async () => (await eventsOf(g.fixtureId)).at(-1)!;
    await scoreEvent(auth, g.fixtureId, {
      expected_seq: (await tip()).seq, type: "core.forfeit", payload: { by: g.away.entrantId, reason: "walkover" }, idempotency_key: `extplay:ready:${g.fixtureId}:2`,
    });
    const walkover = await tip();
    await scoreEvent(auth, g.fixtureId, { expected_seq: walkover.seq, type: "core.void", payload: { event_id: walkover.id } });
    expect(await outcomeOf(g.fixtureId), "premise: the match is open again").toBeNull();
    expect((await bridgeOf(g.fixtureId)).status, "premise: the board still waits").toBe("pending");

    expect(await close([g])).toMatchObject({ extraGameSettled: 1, heldForOrganiser: 1, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed" });
    expect(await forfeitsOf(g.fixtureId), "no second walkover").toHaveLength(1);
    expect(await close([g]), "nothing is left to settle").toMatchObject({ scanned: 0, extraGameSettled: 0 });
  });

  it("a board that cannot be settled is reported, and the others are settled", async () => {
    const bad = await waiting();
    const good = await waiting();
    for (const g of [bad, good]) await press(g, "home");
    await untilAfterLimit(good, 1_000);
    await untilAfterLimit(bad, 30_000); // longer due, so it is looked at first
    await sql`delete from org_members where org_id = ${bad.orgId}`; // nobody to sign the walkover
    const report = await close([bad, good]);
    expect(report.failures).toMatchObject([{ job: "extra_game_time", fixtureId: bad.fixtureId }]);
    expect(report).toMatchObject({ failed: 1, extraGameSettled: 1 });
    expect(await outcomeOf(good.fixtureId)).toMatchObject({ winner: good.home.entrantId });
    expect((await bridgeOf(bad.fixtureId)).status).toBe("pending");
  });

  it.each([
    ["the close pass", close, NO_SHOW_CLOSE_BUDGET_MS],
    ["the sweep", sweep, SWEEP_NO_SHOW_BUDGET_MS],
  ] as const)("%s: a pass with no time left starts no other board, and the next one goes on", async (_name, pass, budget) => {
    const first = await waiting();
    const second = await waiting();
    for (const g of [first, second]) await press(g, "home");
    await untilAfterLimit(second, 1_000);
    await untilAfterLimit(first, 30_000);
    let clock = 0;
    // The first board takes the whole of the pass's time.
    vi.mocked(publishExternalPlayLobby).mockImplementation(async () => void (clock += budget + 700));
    const said = vi.spyOn(log, "info");
    expect(await pass([first, second], { wallClock: () => clock })).toMatchObject({ extraGameSettled: 1, deferred: 1, failures: [] });
    expect(said.mock.calls.map(([fields]) => fields), "how long it took, once").toContainEqual({ budgetMs: budget, tookMs: budget + 700, extraGames: 1, noShows: 0 });
    said.mockRestore();
    expect([await outcomeOf(first.fixtureId), await outcomeOf(second.fixtureId)]).toMatchObject([{ winner: first.home.entrantId }, null]);
    expect(await pass([first, second])).toMatchObject({ extraGameSettled: 1, deferred: 0 });
    expect(await outcomeOf(second.fixtureId)).toMatchObject({ winner: second.home.entrantId });
  });

  it("the close pass looks at a board for half an hour, as its gate does; the sweep has no such bound", async () => {
    const g = await waiting();
    await press(g, "home");
    await untilAfterLimit(g, NO_SHOW_CLOSE_WITHIN_MS + 1_000);
    expect(await close([g])).toMatchObject({ scanned: 0, extraGameSettled: 0 });
    expect(await sweep([g])).toMatchObject({ extraGameSettled: 1 });
  });

  it("the sweep settles the boards the close pass gave up on last: one that always fails cannot use the time of a new one", async () => {
    const old = await waiting();
    const fresh = await waiting();
    for (const g of [old, fresh]) await press(g, "home");
    await untilAfterLimit(old, NO_SHOW_CLOSE_WITHIN_MS + 1_000);
    await untilAfterLimit(fresh, 1_000);
    let clock = 0;
    vi.mocked(publishExternalPlayLobby).mockImplementation(async () => void (clock += SWEEP_NO_SHOW_BUDGET_MS));
    expect(await sweep([old, fresh], { wallClock: () => clock })).toMatchObject({ extraGameSettled: 1, deferred: 1, failures: [] });
    expect([await outcomeOf(old.fixtureId), await outcomeOf(fresh.fixtureId)]).toMatchObject([null, { winner: fresh.home.entrantId }]);
  });
});

describe.runIf(HAS_DB)("both players were ready, and the server did not make their game", () => {
  it("the sweep makes it, once", async () => {
    const g = await waiting();
    await bothReady(g);
    expect(await sweep([g]), "the presses are seconds old: their own create may still run").toMatchObject({ mintRetries: 0 });
    await timePasses(g, STRANDED_CREATE_AFTER_MS);
    expect(await sweep([g])).toMatchObject({ mintRetries: 1, failures: [] });
    expect(creates()).toHaveLength(1);
    const row = await bridgeOf(g.fixtureId);
    expect(row).toMatchObject({ status: "ready", game_no: 2, white_side: "away" });
    expect(fx.game(row.challenge_id!)).toMatchObject({ status: "started", white: g.away.lichessId, limitSeconds: 300, incrementSeconds: 3 });
    expect(await sweep([g])).toMatchObject({ mintRetries: 0, extraGameSettled: 0 });
    expect(creates()).toHaveLength(1);
  });

  it("whatever stopped the first try, the sweep tries again: only Lichess's own wait is kept", async () => {
    const g = await waiting();
    await bothReady(g);
    await timePasses(g, STRANDED_CREATE_AFTER_MS);
    const lastError = (text: string) => sql`update fixture_external_play set last_error = ${text} where fixture_id = ${g.fixtureId}`;
    await lastError(`create:rate_limited (429) retry_at=${new Date(Date.now() + 60_000).toISOString()}`);
    expect(await sweep([g])).toMatchObject({ mintRetries: 0 });
    await lastError("token_unavailable");
    expect(await sweep([g])).toMatchObject({ mintRetries: 1 });
    expect((await bridgeOf(g.fixtureId)).status).toBe("ready");
  });

  it("the stage has no such extra game (a broken row): it has no clock, so nothing is made", async () => {
    const g = await waiting();
    await bothReady(g);
    await sql`update stages set config = config || '{"extraGames":"none"}'::jsonb where id = ${g.stageId}`;
    expect(await createGameIfReady(g.fixtureId, { publish: async () => {} })).toEqual({ created: false, reason: "unplayable" });
    expect(creates()).toHaveLength(0);
  });

  it("a create was sent and its answer lost: the sweep looks for its game first, and makes one only when there is none", async () => {
    const g = await waiting();
    await bothReady(g);
    await sql`update fixture_external_play set create_sent_at = clock_timestamp(), mint_claimed_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    await timePasses(g, STRANDED_CREATE_AFTER_MS);
    expect(await sweep([g]), "the create may still be running").toMatchObject({ mintRetries: 0 });
    await timePasses(g, MINT_CLAIM_STALE_MS);
    expect(await sweep([g])).toMatchObject({ mintRetries: 1, failures: [] });
    const asked = fx.calls.map((c) => `${c.method} ${c.path}`);
    expect(asked.indexOf("GET /api/challenge"), "White's open challenges are read before anything is sent").toBeGreaterThanOrEqual(0);
    expect(asked.indexOf("GET /api/challenge")).toBeLessThan(asked.indexOf(`POST /api/challenge/${g.home.lichessId}`));
    expect(creates()).toHaveLength(1);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "ready", game_no: 2 });
  });

  it.each(PASSES)("%s: its time to make the game is over, so the organiser is asked", async (_name, pass) => {
    const g = await waiting();
    await bothReady(g);
    await untilAfterLimit(g, GIVE_UP - 60_000);
    await sql`update fixture_external_play set last_error = 'token_unavailable' where fixture_id = ${g.fixtureId}`;
    if (pass === close) expect(await close([g]), "the server has time left").toMatchObject({ scanned: 0, extraGameSettled: 0 });
    await untilAfterLimit(g, GIVE_UP + 1_000);
    expect(await pass([g])).toMatchObject({ extraGameSettled: 1, heldForOrganiser: 1, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "not_started", game_no: 2 });
    expect((await bridgeOf(g.fixtureId)).last_error, "why there was no game").toContain("token_unavailable");
    expect(creates()).toHaveLength(0);
    expect(await forfeitsOf(g.fixtureId), "nobody lost for it").toEqual([]);
    expect(publishExternalPlayLobby, "the players' pages hear of it").toHaveBeenCalledWith(g.fixtureId);
    expect((await readRoom(as(g, "home"), g.fixtureId, deps())).extra).toMatchObject({ state: "organiser" });
    expect(await pass([g])).toMatchObject({ extraGameSettled: 0, heldForOrganiser: 0 });
  });

  it("a create was sent and nobody knows what came of it: the organiser is told that, not that the game never started", async () => {
    const g = await waiting();
    await bothReady(g);
    await untilAfterLimit(g, GIVE_UP + 1_000);
    await sql`update fixture_external_play set create_sent_at = clock_timestamp() - interval '40 seconds' where fixture_id = ${g.fixtureId}`;
    expect(await close([g])).toMatchObject({ extraGameSettled: 1 });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "create_outcome_unknown" });
  });

  it("the second player's check ends while a pass is on its way: both are ready, and the server has its own time to make the game", async () => {
    const g = await waiting();
    await press(g, "home");
    await untilAfterLimit(g, 1_000);
    await sql`update fixture_external_play set away_pressed_at = ready_by - interval '1 second' where fixture_id = ${g.fixtureId}`;
    const pass = startPass(passDeps([g]));
    const due = await dueExtraGames(pass);
    expect(due, "premise: one player was ready, so the board is due").toHaveLength(1);
    await sql`update fixture_external_play set away_ready_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    await settleExtraGames(pass, due, () => false);
    expect(pass.report).toMatchObject({ extraGameSettled: 0, heldForOrganiser: 0, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "pending", needs_reason: null, game_no: 2 });
  });

  it("the match is decided just before the board would be given up: it is not given to the organiser", async () => {
    const g = await waiting();
    await bothReady(g);
    await untilAfterLimit(g, GIVE_UP + 1_000);
    const last = (await eventsOf(g.fixtureId)).at(-1)!;
    await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, { expected_seq: last.seq, type: "boardgame.tiebreak", payload: { rung: "blitz", winner: g.away.entrantId } });
    const before = await bridgeOf(g.fixtureId);
    expect(before.status, "premise: the board still waits").toBe("pending");
    expect(await giveUpOnExtraGame(g.fixtureId, 2, new Date())).toBe(false);
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
  });

  it("a create on its way at the end of the time is left to finish", async () => {
    const g = await waiting();
    await bothReady(g);
    await untilAfterLimit(g, GIVE_UP + 1_000);
    await sql`update fixture_external_play set create_sent_at = clock_timestamp(), mint_claimed_at = clock_timestamp() where fixture_id = ${g.fixtureId}`;
    const before = await bridgeOf(g.fixtureId);
    expect(await close([g])).toMatchObject({ scanned: 1, extraGameSettled: 0, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
    await timePasses(g, MINT_CLAIM_STALE_MS + 1_000);
    expect(await close([g]), "and it never did").toMatchObject({ extraGameSettled: 1 });
    expect((await bridgeOf(g.fixtureId)).needs_reason).toBe("create_outcome_unknown");
  });
});

/** A game between the two of them, made and accepted at Lichess: the row's current game from now on. */
async function gameAtLichess(g: SeededGame, white: Side, clock: { limit: number; increment: number }): Promise<string> {
  const black = white === "home" ? "away" : "home";
  const call = (path: string, who: Side, body: Record<string, string> = {}) =>
    fetch(`${fx.url}${path}`, { method: "POST", headers: { authorization: `Bearer ${token(g[who].lichessId)}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  const made = (await (await call(`/api/challenge/${g[black].lichessId}`, white, { "clock.limit": `${clock.limit}`, "clock.increment": `${clock.increment}`, rated: "false", color: "white" })).json()) as { id: string };
  expect((await call(`/api/challenge/${made.id}/accept`, black)).ok, "premise: the game is on").toBe(true);
  await sql`update fixture_external_play set challenge_id = ${made.id}, updated_at = now() where fixture_id = ${g.fixtureId}`;
  return made.id;
}
/** The latest a game that began now can still run: both clocks, each with the sweep's moves of increment. */
const longestMs = (clock: { limit: number; increment: number }) => 2 * (clock.limit + SWEEP_MOVE_BUDGET * clock.increment) * 1000;
const MAIN = { limit: 600, increment: 5 };
const FIRST_EXTRA = extraGameClocks("two")[0]!;
const later = (ms: number) => new Date(Date.now() + ms);

describe.runIf(HAS_DB)("a game on Lichess that never ends", () => {
  it("the match's draw is recorded and its main game still stands at no move: the organiser is asked, once", async () => {
    const g = await seedKnockoutGame({ extraGames: "two", moves: 0 });
    linkAtLichess(g);
    await gameAtLichess(g, "home", MAIN);
    const auth = await mintOrgOwnerAuth(g.orgId);
    await scoreEvent(auth, g.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    expect(await sweep([g], { now: later(longestMs(MAIN) + SWEEP_CADENCE_MS) }), "no draw yet: Lichess ends such a game itself").toMatchObject({ reconciled: 1, heldForOrganiser: 0 });
    await scoreEvent(auth, g.fixtureId, { expected_seq: 1, type: "boardgame.result", payload: { winner: null } });

    expect(await sweep([g], { now: later(longestMs(MAIN) + 2 * SWEEP_CADENCE_MS) })).toMatchObject({ reconciled: 1, heldForOrganiser: 1, failures: [] });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", game_no: 1 });
    expect(await sweep([g], { now: later(longestMs(MAIN) + 3 * SWEEP_CADENCE_MS) })).toMatchObject({ reconciled: 0, heldForOrganiser: 0 });
  });

  it("an extra game nobody moves in: the organiser is asked, but only when its own clock could have run out", async () => {
    const g = await waiting();
    await press(g, "home");
    expect((await press(g, "away")).create, "premise: game 2 is on").toMatchObject({ created: true });
    expect(await sweep([g], { now: later(longestMs(FIRST_EXTRA) - 60_000) })).toMatchObject({ reconciled: 1, heldForOrganiser: 0 });
    expect(await sweep([g], { now: later(longestMs(FIRST_EXTRA) - 60_000 + SWEEP_CADENCE_MS) })).toMatchObject({ reconciled: 1, heldForOrganiser: 1 });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", game_no: 2 });
  });

  it("an extra game being played is never stopped, however long it takes", async () => {
    const g = await waiting();
    await press(g, "home");
    await press(g, "away");
    const { challenge_id: gameId } = await bridgeOf(g.fixtureId);
    for (const [who, move] of [["away", "e2e4"], ["home", "e7e5"]] as const) {
      const r = await fetch(`${fx.url}/api/board/game/${gameId}/move/${move}`, { method: "POST", headers: { authorization: `Bearer ${token(g[who].lichessId)}` } });
      expect(r.ok, `premise: ${move}`).toBe(true);
    }
    expect(await sweep([g], { now: later(longestMs(FIRST_EXTRA) + SWEEP_CADENCE_MS) })).toMatchObject({ reconciled: 1, heldForOrganiser: 0 });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "live", needs_reason: null, move_count: 2 });
  });

  it("Lichess does not answer about an extra game: the empty reads are counted from the end of ITS clock", async () => {
    const g = await waiting();
    await press(g, "home");
    await press(g, "away");
    const silent = { reconcile: async () => null };
    await sweep([g], { ...silent, now: later(longestMs(FIRST_EXTRA) - 60_000) });
    expect((await bridgeOf(g.fixtureId)).sweep_no_truth_reads).toBe(0);
    await sweep([g], { ...silent, now: later(longestMs(FIRST_EXTRA) - 60_000 + SWEEP_CADENCE_MS) });
    expect((await bridgeOf(g.fixtureId)).sweep_no_truth_reads).toBe(1);
  });
});

describe.runIf(HAS_DB)("the match was decided while its extra game was being made", () => {
  /** Challenges White of game 2 (the away player) has open, on the extra clock. */
  async function challenge(g: SeededGame, rules?: string): Promise<string> {
    const r = await fetch(`${fx.url}/api/challenge/${g.home.lichessId}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token(g.away.lichessId)}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ "clock.limit": `${FIRST_EXTRA.limit}`, "clock.increment": `${FIRST_EXTRA.increment}`, rated: "false", color: "white", ...(rules ? { rules } : {}) }),
    });
    return ((await r.json()) as { id: string }).id;
  }

  it("the challenge it left open is cancelled, and one the player sent themselves is not", async () => {
    const g = await waiting();
    await bothReady(g);
    const ours = await challenge(g, "noRematch");
    const theirs = await challenge(g);
    const sent = Date.now();
    await sql`update fixture_external_play set create_sent_at = ${new Date(sent)}, mint_claimed_at = ${new Date(sent)} where fixture_id = ${g.fixtureId}`;
    const last = (await eventsOf(g.fixtureId)).at(-1)!;
    await scoreEvent(await mintOrgOwnerAuth(g.orgId), g.fixtureId, { expected_seq: last.seq, type: "boardgame.tiebreak", payload: { rung: "blitz", winner: g.away.entrantId } });

    const after = sent + MINT_CLAIM_STALE_MS + 1_000;
    expect(await sweep([g], { now: new Date(after), wallClock: () => after })).toMatchObject({ bridgesClosed: 1, straysCancelled: 1, failures: [] });
    expect([fx.game(ours)?.status, fx.game(theirs)?.status]).toEqual(["canceled", "created"]);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "finished", strays_closed_reason: "cancelled" });
  });
});
