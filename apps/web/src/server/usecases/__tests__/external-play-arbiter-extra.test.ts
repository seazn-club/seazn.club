// A drawn online knockout on the organiser's pages (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md rule 9
// and "Match Day", plan Task 8): the board that waits for an extra game, plays one, or is the organiser's to decide, as the round panel, the
// board panel, Match Day's list, the flagged list and the held queue read it.
//
// Every state is reached through the product's own writers (`writeResultFrom` draws a game, `settleReadyTime` ends the wait); a game is put on
// the row by SQL, the way create and play leave it (_extra-games-seed.ts). Expected values are the spec's, the plan's, or a seed's.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import type { ArbiterBoard, ArbiterFlag } from "@/lib/arbiter-view";
import type { AuthCtx } from "@/server/api-v1/auth";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { listFlaggedExternalPlay, loadArbiterRound, loadBoardsByIds, loadMatchDayBoard } from "../external-play/arbiter";
import { closeBridgeIfUnplayable } from "../external-play/bridge-close";
import { listNeedsOrganiserExternalPlay } from "../external-play/queue";
import { resolveExternalPlay } from "../external-play/resolve";
import { holdForOrganiser } from "../external-play/result";
import { readRoom } from "../external-play/room";
import { settleReadyTime } from "../external-play/room-ready";
import { getFixtureState } from "../fixtures";
import { getMatchDay } from "../match-day";
import { scoreEvent } from "../scoring";
import { putVideoMeeting } from "./_external-play-seed";
import { drawCurrentGame, putGameOnFile, seedKnockoutGame, winCurrentGame, type SeededGame } from "./_extra-games-seed";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
// No realtime message leaves the test.
vi.mock("@/lib/realtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/realtime")>();
  return { ...real, publishExternalPlayLobby: vi.fn(async () => {}), publishRoomBroadcast: vi.fn(async () => {}) };
});

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});
beforeEach(() => vi.clearAllMocks());

/** The seeded match is of 1 October (_extra-games-seed.ts); the page is read weeks later, so a round is listed only for what is on its boards. */
const NOW = new Date("2026-11-19T12:00:00.000Z");

const ownerOf = (g: SeededGame): Promise<AuthCtx> => mintOrgOwnerAuth(g.orgId);
/** The owner signed in, as a settle asks. */
const organiserOf = async (g: SeededGame): Promise<AuthCtx> => ({ ...(await ownerOf(g)), via: "session", userId: g.ownerUserId });
/** A knockout playing 10+5, home White, its main game drawn: it waits for game 2 (5+3), away White. */
async function waiting(): Promise<SeededGame> {
  const g = await seedKnockoutGame({ extraGames: "two" });
  expect(await drawCurrentGame(g), "premise: the match goes on").toEqual({ wrote: "next_game" });
  return g;
}
/** Both extra games drawn too. */
async function allDrawn(): Promise<SeededGame> {
  const g = await waiting();
  await putGameOnFile(g);
  expect(await drawCurrentGame(g), "premise: one more").toEqual({ wrote: "next_game" });
  await putGameOnFile(g);
  await drawCurrentGame(g);
  return g;
}
const isReady = (g: SeededGame, side: "home" | "away") =>
  sql`update fixture_external_play set ${sql(`${side}_ready_at`)} = clock_timestamp() where fixture_id = ${g.fixtureId}`;
const boardIn = async (g: SeededGame, auth?: AuthCtx): Promise<ArbiterBoard> =>
  (await loadArbiterRound(auth ?? (await ownerOf(g)), g.divisionId, { now: NOW }))!.boards[0]!;
/** What the organiser enters on the scoring pad. */
async function onThePad(g: SeededGame, type: string, payload: Record<string, unknown>): Promise<void> {
  const auth = await ownerOf(g);
  const { last_seq } = await getFixtureState(auth, g.fixtureId);
  await scoreEvent(auth, g.fixtureId, { expected_seq: last_seq, type, payload });
}
const heldBoards = (day: Awaited<ReturnType<typeof getMatchDay>>) => day.needs_you.filter((i) => i.kind === "board_held");

describe.runIf(HAS_DB)("a match that waits for an extra game", () => {
  it("reads tie-break: neither checking in nor live, with who is ready, the time limit and the games so far", async () => {
    const g = await waiting();
    await isReady(g, "home");
    const [row] = await sql<{ readyBy: Date }[]>`select ready_by as "readyBy" from fixture_external_play where fixture_id = ${g.fixtureId}`;

    const board = await boardIn(g);

    expect(board.state).toEqual({ kind: "tie_break" });
    expect(board.extra).toEqual({
      gameNo: 2,
      of: 2,
      readyBy: row!.readyBy.toISOString(),
      homeReady: true,
      awayReady: false,
      owed: null,
      running: false,
      games: [
        { no: 1, clock: "10+5", whiteSide: "home", score: "½–½" },
        { no: 2, clock: "5+3", whiteSide: "away", score: null },
      ],
    });
    // The organiser may stop it and pick: two names, nothing else.
    expect(board).toMatchObject({ canSettle: true, tiebreakOwed: true, seats: null, clock: null });
  });

  it("Match Day lists the round as playing, whatever the day, and asks the organiser for nothing", async () => {
    const g = await waiting();
    const day = await getMatchDay(await ownerOf(g), g.competitionId, NOW);
    expect(day.online_rounds).toHaveLength(1);
    expect(day.online_rounds[0]!.phase).toBe("playing");
    expect(day.online_rounds[0]!.round!.boards.map((b) => b.state.kind)).toEqual(["tie_break"]);
    expect(heldBoards(day)).toEqual([]);
  });
});

describe.runIf(HAS_DB)("a match that plays an extra game", () => {
  it("is live on that game's own clock in every read of the board (5+3, not the division's 10+5)", async () => {
    const g = await waiting();
    await putGameOnFile(g, 0);
    await sql`insert into fixture_play_flags (fixture_id, org_id, kind, opened_at, note) values (${g.fixtureId}, ${g.orgId}, 'out_of_band_play', ${NOW}, null)`;
    const auth = await ownerOf(g);
    const reads: [string, ArbiterBoard][] = [
      ["the round", await boardIn(g)],
      ["the board in focus", await loadMatchDayBoard(auth, g.fixtureId, { now: NOW })],
      ["the boards by id", (await loadBoardsByIds(auth, g.divisionId, [g.fixtureId], { now: NOW, flags: "count" }))[0]!],
      ["the flagged list", (await listFlaggedExternalPlay(auth, g.divisionId)).boards[0]!],
    ];
    expect(reads).toHaveLength(4);
    for (const [who, b] of reads) {
      expect(b.state, who).toEqual({ kind: "starting" });
      expect(b.clock, who).toMatchObject({ whiteMs: 300_000, blackMs: 300_000 });
      expect(b.extra, who).toMatchObject({ gameNo: 2, running: true, games: [{ no: 1 }, { no: 2, clock: "5+3", score: null }] });
      expect(b.tiebreakOwed, `${who}: a winner only`).toBe(true);
    }
  });

  it("decided on the scoring pad while the game's row still reads as being played: the clocks stop; held or not, they ran until then", async () => {
    let checked = 0;
    for (const held of [false, true]) {
      const g = await waiting();
      const gameId = await putGameOnFile(g);
      if (held) await holdForOrganiser({ fixtureId: g.fixtureId, reason: "token_revoked", seat: "white", gameId });
      const auth = await ownerOf(g);
      const running = async () => [(await boardIn(g)).clock?.running, (await loadMatchDayBoard(auth, g.fixtureId, { now: NOW })).clock?.running];
      expect(await running(), `held ${held}: the extra game is being played`).toEqual([true, true]);

      await onThePad(g, "core.settle", { winner: g.home.entrantId, method: "organiser" });

      const [row] = await sql<{ status: string; overAt: Date | null }[]>`
        select status, game_over_at as "overAt" from fixture_external_play where fixture_id = ${g.fixtureId}`;
      expect(row, "premise: nothing has read the game since").toEqual({ status: held ? "needs_organiser" : "live", overAt: null });
      expect((await boardIn(g)).state, `held ${held}`).toMatchObject({ kind: "result", decidedBy: "organiser" });
      expect(await running(), `held ${held}: decided`).toEqual([false, false]);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("the organiser's own draw of a live game, held for its winner: Match Day's clocks and the players' stop", async () => {
    const g = await seedKnockoutGame({ extraGames: "none" });
    const auth = await organiserOf(g);
    const room = () => readRoom({ kind: "session", userId: g.home.userId }, g.fixtureId, { now: NOW, grantDowngraded: async () => false });
    const running = async () => [(await loadMatchDayBoard(auth, g.fixtureId, { now: NOW })).clock?.running, (await room()).game?.clockRunning];
    expect(await running(), "the game is being played").toEqual([true, true]);

    expect(await resolveExternalPlay(auth, g.fixtureId, "draw", { defer: () => {} })).toMatchObject({ status: "tiebreak_owed" });

    const [row] = await sql<{ overAt: Date | null }[]>`select game_over_at as "overAt" from fixture_external_play where fixture_id = ${g.fixtureId}`;
    expect(row, "premise: nothing has read the game's end").toEqual({ overAt: null });
    expect(await running(), "held").toEqual([false, false]);
    // A room that read the game as over would take the players out of the camera, and flag them for it.
    expect(await room(), "still the held screen").toMatchObject({ held: true, game: { over: false } });
  });

  it("won: the match keeps its drawn score, as on the public page, and the board names who won the tie-break", async () => {
    const g = await waiting();
    await putGameOnFile(g);
    await winCurrentGame(g, "white");
    const board = await boardIn(g);
    expect(board.state).toEqual({ kind: "result", score: "½–½", noResult: false, wonBy: "white", decidedBy: "game" });
    expect(board.whiteSide, "premise: the colours swapped after game 1").toBe("away");
    expect(board.extra!.games.map((x) => x.score)).toEqual(["½–½", "1–0"]);
    expect(board.extra!.running, "nothing left to end").toBe(false);
  });

  it("the win is taken back and the match given to the other player: the board names who has it, never the game's winner", async () => {
    const g = await waiting();
    await putGameOnFile(g);
    await winCurrentGame(g, "white");
    expect((await boardIn(g)).whiteSide, "premise: away won game 2, with White").toBe("away");
    expect(await closeBridgeIfUnplayable(g.fixtureId, new Date()), "premise: the board is closed").toBe(true);
    const [won] = await sql<{ id: string }[]>`
      select id from score_events where fixture_id = ${g.fixtureId} and type = 'boardgame.tiebreak' order by seq desc limit 1`;

    await onThePad(g, "core.void", { event_id: won!.id });
    expect((await boardIn(g)).state, "taken back: nobody has won, and the draw stands").toEqual({ kind: "result", score: "½–½", noResult: false });

    await onThePad(g, "core.settle", { winner: g.home.entrantId, method: "organiser" });
    expect((await boardIn(g)).state).toEqual({ kind: "result", score: "½–½", noResult: false, wonBy: "black", decidedBy: "organiser" });
  });

  it("one player ready in time and the other not: the drawn score stands, and the board says the ready one won and why", async () => {
    const g = await waiting();
    await sql`
      update fixture_external_play
         set ready_by = clock_timestamp() - interval '2 minutes', home_ready_at = clock_timestamp() - interval '3 minutes'
       where fixture_id = ${g.fixtureId}`;
    expect(await settleReadyTime(g.fixtureId, 2), "premise: the time limit settles it").toBe("walkover");
    const board = await boardIn(g);
    expect(board.whiteSide, "premise: home would have had Black in game 2").toBe("away");
    expect(board.state).toEqual({ kind: "result", score: "½–½", noResult: false, wonBy: "black", decidedBy: "ready" });
    expect(board.extra!.games.map((x) => x.score)).toEqual(["½–½", null]);
  });
});

describe.runIf(HAS_DB)("a match the organiser must decide", () => {
  it("every game drawn: held, `all_drawn`, one thing to do; the queue says the same and takes a winner only", async () => {
    const g = await allDrawn();
    const auth = await ownerOf(g);
    const board = await boardIn(g);
    expect(board.state).toEqual({ kind: "on_hold" });
    expect(board.extra).toMatchObject({ gameNo: 3, of: 2, owed: "all_drawn", running: false });
    expect(board.extra!.games.map((x) => [x.no, x.clock, x.whiteSide, x.score])).toEqual([
      [1, "10+5", "home", "½–½"],
      [2, "5+3", "away", "½–½"],
      [3, "3+2", "home", "½–½"],
    ]);
    expect(board.tiebreakOwed).toBe(true);
    expect(heldBoards(await getMatchDay(auth, g.competitionId, NOW))).toHaveLength(1);
    expect(await listNeedsOrganiserExternalPlay(auth, g.divisionId)).toMatchObject([{ fixtureId: g.fixtureId, tiebreakOwed: true, owed: "all_drawn", gameRuns: false }]);
  });

  it("held during an extra game: the game may still be on, until a read saw it over; both pages say so", async () => {
    const g = await waiting();
    const gameId = await putGameOnFile(g);
    await holdForOrganiser({ fixtureId: g.fixtureId, reason: "token_revoked", seat: "white", gameId });
    const auth = await ownerOf(g);
    const says = async () => [(await boardIn(g)).extra!.running, (await listNeedsOrganiserExternalPlay(auth, g.divisionId))[0]!.gameRuns];
    expect((await boardIn(g)).state, "premise: held").toEqual({ kind: "on_hold" });
    expect(await says()).toEqual([true, true]);
    await sql`update fixture_external_play set game_over_at = now() where fixture_id = ${g.fixtureId}`;
    expect(await says()).toEqual([false, false]);
  });

  it("picked after the draws: the score stays the last game's, and the board names who won, by colour", async () => {
    let checked = 0;
    for (const [extraGames, kind] of [["two", "away_wins"], ["none", "home_wins"]] as const) {
      const g = extraGames === "two" ? await allDrawn() : await seedKnockoutGame({ extraGames });
      if (extraGames === "none") await drawCurrentGame(g);
      await resolveExternalPlay(await organiserOf(g), g.fixtureId, kind, { defer: () => {} });
      const board = await boardIn(g);
      const winner = kind === "home_wins" ? "home" : "away";
      expect(board.state, extraGames).toEqual({ kind: "result", score: "½–½", noResult: false, wonBy: board.whiteSide === winner ? "white" : "black", decidedBy: "organiser" });
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("nobody ready in time: held, `none_ready`, and the game that never was reads as not played", async () => {
    const g = await waiting();
    await sql`update fixture_external_play set ready_by = clock_timestamp() - interval '2 minutes' where fixture_id = ${g.fixtureId}`;
    expect(await settleReadyTime(g.fixtureId, 2), "premise: the time limit hands it to the organiser").toBe("organiser");
    const board = await boardIn(g);
    expect(board.state).toEqual({ kind: "on_hold" });
    expect(board.extra).toMatchObject({ owed: "none_ready", games: [{ score: "½–½" }, { score: null }] });
    expect(await listNeedsOrganiserExternalPlay(await ownerOf(g), g.divisionId)).toMatchObject([{ tiebreakOwed: true, owed: "none_ready" }]);

    await resolveExternalPlay(await organiserOf(g), g.fixtureId, "home_wins", { defer: () => {} });
    expect(await boardIn(g), "picked: the board still says why that game never was").toMatchObject({ state: { kind: "result", decidedBy: "organiser" }, extra: { owed: "none_ready" } });
  });

  it("stopped while the players still had time: nobody is said to have been late, also once that time has passed", async () => {
    const g = await waiting();
    await resolveExternalPlay(await organiserOf(g), g.fixtureId, "home_wins", { defer: () => {} });
    await sql`update fixture_external_play set ready_by = clock_timestamp() - interval '2 minutes' where fixture_id = ${g.fixtureId}`;
    expect(await boardIn(g)).toMatchObject({ state: { kind: "result", decidedBy: "organiser" }, clock: null, extra: { owed: null } });
  });

  it("a draw taken back and recorded again before the time limit: both pages ask for a winner and say nobody was late, as the players' page does", async () => {
    const g = await waiting();
    const [draw] = await sql<{ id: string }[]>`
      select id from score_events where fixture_id = ${g.fixtureId} and type = 'boardgame.result' order by seq desc limit 1`;
    await onThePad(g, "core.void", { event_id: draw!.id });
    await onThePad(g, "boardgame.result", { winner: null });
    await sql`update fixture_external_play set ready_by = clock_timestamp() - interval '2 minutes' where fixture_id = ${g.fixtureId}`;
    expect(await settleReadyTime(g.fixtureId, 2), "premise: the time limit hands it to the organiser").toBe("organiser");
    expect(await boardIn(g)).toMatchObject({ state: { kind: "on_hold" }, tiebreakOwed: true, extra: { gameNo: 2, owed: null } });
    expect(await listNeedsOrganiserExternalPlay(await ownerOf(g), g.divisionId)).toMatchObject([{ tiebreakOwed: true, owed: null }]);
  });

  it("a player's Lichess link broke while the match waited: held with no game, and the organiser can still pick who wins", async () => {
    const g = await waiting();
    await sql`
      update fixture_external_play set status = 'needs_organiser', needs_reason = 'token_revoked', revoked_seat = 'white' where fixture_id = ${g.fixtureId}`;
    const auth = await ownerOf(g);
    expect(await boardIn(g)).toMatchObject({ state: { kind: "on_hold" }, canSettle: true, tiebreakOwed: true, extra: { owed: null } });
    expect(heldBoards(await getMatchDay(auth, g.competitionId, NOW))).toHaveLength(1);
    expect(await listNeedsOrganiserExternalPlay(auth, g.divisionId)).toMatchObject([{ reason: "token_revoked", canResync: false, tiebreakOwed: true, owed: null }]);
  });

  it("a reader who may not decide is not told why it is held", async () => {
    const g = await allDrawn();
    const viewer: AuthCtx = { ...(await ownerOf(g)), role: "viewer" };
    expect((await boardIn(g, viewer)).extra).toMatchObject({ gameNo: 3, owed: null });
    expect((await loadMatchDayBoard(viewer, g.fixtureId, { now: NOW })).extra).toMatchObject({ gameNo: 3, owed: null });
  });
});

describe.runIf(HAS_DB)("what a Draw by the organiser brings", () => {
  it("an extra game on the main game of a stage that plays them, else none: on the board and in the held queue", async () => {
    const cases: [string, () => Promise<SeededGame>, boolean][] = [
      ["the main game, two extra games", () => seedKnockoutGame({ extraGames: "two" }), true],
      ["the main game, one extra game", () => seedKnockoutGame({ extraGames: "one" }), true],
      ["the main game, the organiser decides", () => seedKnockoutGame({ extraGames: "none" }), false],
      ["a stage from before the setting", () => seedKnockoutGame(), false],
      ["already on an extra game", async () => { const g = await waiting(); await putGameOnFile(g); return g; }, false],
    ];
    let checked = 0;
    for (const [label, seed, goesOn] of cases) {
      const g = await seed();
      expect((await boardIn(g)).drawGoesOn, label).toBe(goesOn);
      await holdForOrganiser({ fixtureId: g.fixtureId, reason: "provider_error" });
      const auth = await ownerOf(g);
      expect((await listNeedsOrganiserExternalPlay(auth, g.divisionId))[0]!.drawGoesOn, `${label}, held`).toBe(goesOn);
      // The settle does what the board says.
      if (goesOn) expect(await resolveExternalPlay(await organiserOf(g), g.fixtureId, "draw", { defer: () => {} }), label).toEqual({ status: "next_game" });
      checked += 1;
    }
    expect(checked).toBe(5);
  });

  it("the match is over: nothing is left to draw", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await winCurrentGame(g, "white");
    expect(await boardIn(g)).toMatchObject({ state: { kind: "result", score: "1–0" }, drawGoesOn: false });
  });

  it("no game was made at Lichess: a Draw holds the board for the pick, so none is promised", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await sql`
      update fixture_external_play set status = 'needs_organiser', needs_reason = 'not_started', challenge_id = null, moves_uci = '[]', move_count = 0, started_at = null
       where fixture_id = ${g.fixtureId}`;
    expect((await boardIn(g)).drawGoesOn).toBe(false);
    expect(await resolveExternalPlay(await organiserOf(g), g.fixtureId, "draw", { defer: () => {} })).toEqual({ status: "tiebreak_owed" });
  });
});

describe.runIf(HAS_DB)("a match of one game has no tie-break to show", () => {
  it("live on its main game: `extra` is null, and a draw is still on offer", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    expect(await boardIn(g)).toMatchObject({ state: { kind: "live" }, extra: null, tiebreakOwed: false });
  });
});

describe.runIf(HAS_DB)("camera flags of a match with two games", () => {
  const t = (hms: string) => `2026-10-01T${hms}.000Z`;
  const lost = (from: string, to: string, windowSeconds: number) =>
    `camera off 60 s of ${windowSeconds} s in the match: ${t(from)} to ${t(to)}; from 1 camera connection over 1 session; camera required`;

  /** Game 1 ran 12:06 to 12:20 and game 2 12:30 to 12:40; both rooms closed at 12:45. */
  async function twoGames(): Promise<SeededGame> {
    const g = await waiting();
    await sql`update fixture_external_games set started_at = ${t("12:06:00")}, ended_at = ${t("12:20:00")} where fixture_id = ${g.fixtureId}`;
    await putGameOnFile(g);
    await sql`update fixture_external_play set started_at = ${t("12:30:00")}, game_over_at = ${t("12:40:00")} where fixture_id = ${g.fixtureId}`;
    for (const side of ["home", "away"] as const) await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side }, { endedAt: new Date(t("12:45:00")) });
    return g;
  }
  async function raise(g: SeededGame, kind: ArbiterFlag["kind"], note: string, openedAt = t("12:50:00")): Promise<string> {
    const [row] = await sql<{ id: string }[]>`
      insert into fixture_play_flags (fixture_id, org_id, kind, person_id, opened_at, note)
      values (${g.fixtureId}, ${g.orgId}, ${kind}, ${kind === "out_of_band_play" ? null : g.away.personId}, ${openedAt}, ${note}) returning id`;
    return row!.id;
  }

  it("each card is on its own game's times and names the game", async () => {
    const g = await twoGames();
    await sql`insert into fixture_video_guard_faults (fixture_id, side, person_id, started_at, ended_at) values
      (${g.fixtureId}, 'away', ${g.away.personId}, ${t("12:08:00")}, ${t("12:09:00")}),
      (${g.fixtureId}, 'away', ${g.away.personId}, ${t("12:31:00")}, ${t("12:33:00")})`;
    const stamped = (from: string, to: string) => `60 s stamped as our side's camera connection problems, 1 stamp in the match: ${t(from)} to ${t(to)}; camera required`;
    const ids = {
      lost1: await raise(g, "camera_lost", lost("12:10:00", "12:11:00", 840)),
      lost2: await raise(g, "camera_lost", lost("12:35:00", "12:36:00", 600)),
      link1: await raise(g, "camera_connection_problems", stamped("12:08:00", "12:09:00")),
      link2: await raise(g, "camera_connection_problems", stamped("12:31:00", "12:33:00")),
      devices2: await raise(g, "multiple_devices", `2 camera connections at once for 30 s in the match: ${t("12:32:00")} to ${t("12:32:30")}; camera required`),
      moves1: await raise(g, "out_of_band_play", "ply 3 (g1f3) played at Lichess, not through Seazn; x", t("12:15:00")),
      moves2: await raise(g, "out_of_band_play", "ply 1 (e2e4) played at Lichess, not through Seazn; x", t("12:41:00")),
    };
    const flags = new Map((await boardIn(g)).flags.map((f) => [f.id, f]));
    expect(flags.size).toBe(7);
    expect(flags.get(ids.lost1)).toMatchObject({ game: 1, windowFrom: t("12:06:00") });
    expect(flags.get(ids.lost2)).toMatchObject({ game: 2, windowFrom: t("12:30:00") });
    // The guard's own stamps inside that game: 60 s of game 1, 120 s of game 2.
    expect(flags.get(ids.link1)).toMatchObject({ game: 1, seconds: 60, stamps: 1 });
    expect(flags.get(ids.link2)).toMatchObject({ game: 2, seconds: 120, stamps: 1 });
    expect(flags.get(ids.devices2)).toMatchObject({ game: 2 });
    expect(flags.get(ids.moves1)).toMatchObject({ game: 1 });
    expect(flags.get(ids.moves2)).toMatchObject({ game: 2 });
  });

  it("the camera report is still to come while the match waits between two games: game 1 was played on camera", async () => {
    const g = await waiting();
    await sql`update stages set camera_policy = 'required' where id = ${g.stageId}`;
    for (const side of ["home", "away"] as const) await putVideoMeeting({ fixtureId: g.fixtureId, orgId: g.orgId, side });
    await sql`insert into fixture_video_participants (fixture_id, side, participant_id, person_id, preset)
              values (${g.fixtureId}, 'home', 'p-home', ${g.home.personId}, 'player'), (${g.fixtureId}, 'away', 'p-away', ${g.away.personId}, 'player')`;
    expect((await boardIn(g)).cameraReport).toBe("pending");
  });

  it("a connection note with no time in it belongs to no game we can name: no number, never another game's", async () => {
    const g = await twoGames();
    await raise(g, "camera_connection_problems", "0 s stamped as our side's camera connection problems, 9 stamps in the match: no time inside it; camera required");
    expect((await boardIn(g)).flags).toMatchObject([{ kind: "camera_connection_problems", game: null, seconds: null, stamps: null }]);
  });

  it("a match of one game: its flag is on that game, with no game to name", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await sql`update fixture_external_play set started_at = ${t("12:06:00")}, game_over_at = ${t("12:20:00")} where fixture_id = ${g.fixtureId}`;
    await raise(g, "camera_lost", lost("12:10:00", "12:11:00", 840));
    expect((await boardIn(g)).flags).toMatchObject([{ kind: "camera_lost", game: null, windowFrom: t("12:06:00") }]);
  });
});
