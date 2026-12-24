// A drawn online knockout game becomes the next extra game (design docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md,
// plan Task 5): the finished game is copied to `fixture_external_games`, the board's one row is reset for the next game with the colours
// swapped, and an extra game's result reaches the engine as its tie-break. Every expected value is the spec's or the plan's column table's.
//
// Single-sport by construction: online play exists only for `boardgame` (guard.ts `d.sport_key = 'boardgame'`).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { mintOrgOwnerAuth } from "../external-play/auth";
import { advanceAfterDraw } from "../external-play/extra-games";
import { holdForOrganiser, resultIdempotencyKey, writeResultFrom, type ResultWrite } from "../external-play/result";
import { getFixtureState } from "../fixtures";
import { scoreEvent } from "../scoring";
import { seedOnlineChessFixture } from "./_external-play-seed";
import { drawCurrentGame, endedSnapshot, putGameOnFile, seedKnockoutGame, winCurrentGame, type SeededGame } from "./_extra-games-seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  await sql.end({ timeout: 2 }).catch(() => undefined);
});
beforeEach(() => vi.restoreAllMocks());

const NEXT_GAME = { wrote: "next_game" };
const TIEBREAK_OWED = { wrote: "needs_organiser", reason: "tiebreak_owed" };

type Row = Record<string, unknown> & { status: string; needs_reason: string | null; game_no: number; challenge_id: string | null };
/** The whole row as jsonb: timestamps are ISO strings. */
async function bridgeOf(fixtureId: string): Promise<Row> {
  const [row] = await sql<{ r: Row }[]>`select to_jsonb(ep) as r from fixture_external_play ep where fixture_id = ${fixtureId}`;
  return row!.r;
}
async function history(g: { fixtureId: string }): Promise<Record<string, unknown>[]> {
  const rows = await sql<{ r: Record<string, unknown> }[]>`
    select to_jsonb(h) as r from fixture_external_games h where fixture_id = ${g.fixtureId} order by game_no`;
  return rows.map((x) => x.r);
}
async function secondsUntil(column: "ready_by", g: { fixtureId: string }): Promise<number> {
  const [row] = await sql<{ s: number }[]>`
    select extract(epoch from ${sql(column)} - clock_timestamp())::float8 as s from fixture_external_play where fixture_id = ${g.fixtureId}`;
  return row!.s;
}
async function fixtureOf(fixtureId: string) {
  const [row] = await sql<{ status: string; outcome: { kind: string; winner?: string } | null }[]>`
    select status, outcome from fixtures where id = ${fixtureId}`;
  return row!;
}
async function eventsOf(fixtureId: string) {
  return sql<{ id: string; seq: number; type: string; payload: Record<string, unknown> }[]>`
    select id, seq, type, payload from score_events where fixture_id = ${fixtureId} order by seq`;
}
const typesOf = async (fixtureId: string) => (await eventsOf(fixtureId)).map((e) => e.type);

/** The organiser takes the draw back on the scoring pad. */
async function voidDraw(g: SeededGame): Promise<void> {
  const auth = await mintOrgOwnerAuth(g.orgId);
  const events = await eventsOf(g.fixtureId);
  const draw = events.find((e) => e.type === "boardgame.result")!;
  await scoreEvent(auth, g.fixtureId, { expected_seq: events.at(-1)!.seq, type: "core.void", payload: { event_id: draw.id } });
}

/** The organiser records a draw of the main game while Lichess still plays it: on the scoring pad, or with Match Day's "Draw" (resolve.ts
 *  writes the same event under a key of its own). */
async function organiserDraws(g: SeededGame): Promise<void> {
  const auth = await mintOrgOwnerAuth(g.orgId);
  await scoreEvent(auth, g.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  await scoreEvent(auth, g.fixtureId, { expected_seq: 1, type: "boardgame.result", payload: { winner: null, method: "adjudication" } });
}

describe.runIf(HAS_DB)("a drawn knockout game: the next game waits", () => {
  it("the main game is kept, the row waits for game 2 with the colours swapped and five minutes to be ready", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    expect(await drawCurrentGame(g)).toEqual(NEXT_GAME);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({
      status: "pending", game_no: 2, challenge_id: null, move_count: 0, white_side: "away",
      white_lichess_id: g.away.lichessId, black_lichess_id: g.home.lichessId,
    });
    expect(await secondsUntil("ready_by", g)).toBeCloseTo(300, -1);
    expect(await history(g)).toMatchObject([
      { game_no: 1, game_id: g.gameId, winner_side: null, clock_limit_s: 600, clock_increment_s: 5, white_side: "home", ended_by: "draw", move_count: 4 },
    ]);
    // The engine holds the draw and waits in its tie-break: the match is not decided.
    expect(await typesOf(g.fixtureId)).toEqual(["core.start", "boardgame.result"]);
    expect(await fixtureOf(g.fixtureId)).toMatchObject({ status: "in_play" });
  });

  it("once only: the same draw again answers the same and moves nothing on, while game 2 waits and while it is played", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    const drawnSnapshot = endedSnapshot(g.gameId);
    await drawCurrentGame(g);
    const waiting = await bridgeOf(g.fixtureId);
    expect(await writeResultFrom(drawnSnapshot, g.fixtureId)).toEqual(NEXT_GAME);
    expect(await bridgeOf(g.fixtureId), "the row, to the last column").toEqual(waiting);

    const game2 = await putGameOnFile(g);
    expect(await writeResultFrom(drawnSnapshot, g.fixtureId)).toEqual(NEXT_GAME);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "live", game_no: 2, challenge_id: game2, needs_reason: null });
    expect((await history(g)).length).toBe(1);

    // And a drawn EXTRA game, which leaves nothing on the ledger to recognise it by.
    expect(await drawCurrentGame(g)).toEqual(NEXT_GAME);
    expect(await writeResultFrom(endedSnapshot(game2), g.fixtureId)).toEqual(NEXT_GAME);
    expect((await bridgeOf(g.fixtureId)).game_no).toBe(3);
    expect((await history(g)).length).toBe(2);
  });

  it("several readers of one ended game at the same time move the board on once (counted)", async () => {
    let checked = 0;
    for (let run = 0; run < 3; run++) {
      const g = await seedKnockoutGame({ extraGames: "two" });
      const answers = await Promise.all([1, 2, 3].map(() => writeResultFrom(endedSnapshot(g.gameId), g.fixtureId)));
      expect(answers, `run ${run}`).toEqual([NEXT_GAME, NEXT_GAME, NEXT_GAME]);
      expect((await bridgeOf(g.fixtureId)).game_no).toBe(2);
      expect((await history(g)).length).toBe(1);
      expect((await typesOf(g.fixtureId)).filter((t) => t === "boardgame.result").length).toBe(1);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("healed: the draw is on the ledger and the server stopped before the reset, so the next read of the game finishes the job", async () => {
    const g = await seedKnockoutGame({ extraGames: "one" });
    const s = endedSnapshot(g.gameId);
    const auth = await mintOrgOwnerAuth(g.orgId);
    await scoreEvent(auth, g.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    await scoreEvent(auth, g.fixtureId, {
      expected_seq: 1, type: "boardgame.result", payload: { winner: null }, idempotency_key: resultIdempotencyKey(g.fixtureId, s),
    });
    expect((await bridgeOf(g.fixtureId)).game_no, "premise: the board still holds game 1").toBe(1);
    expect(await writeResultFrom(s, g.fixtureId)).toEqual(NEXT_GAME);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "pending", game_no: 2, challenge_id: null });
    expect(await history(g)).toMatchObject([{ game_no: 1, game_id: g.gameId }]);
    expect(await typesOf(g.fixtureId)).toEqual(["core.start", "boardgame.result"]);
  });

  it("a late report about game 1 never holds the board that waits for game 2", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    const waiting = await bridgeOf(g.fixtureId);
    expect(await holdForOrganiser({ fixtureId: g.fixtureId, gameId: g.gameId, reason: "token_revoked", seat: "white", detail: "401 on move 5" })).toEqual({ wrote: "none" });
    expect(await bridgeOf(g.fixtureId)).toEqual(waiting);
    // The pair: the same report about the game that IS on the row holds it.
    const game2 = await putGameOnFile(g);
    expect(await holdForOrganiser({ fixtureId: g.fixtureId, gameId: game2, reason: "token_revoked", seat: "white" })).toEqual({ wrote: "needs_organiser", reason: "token_revoked" });
  });

  it("a row whose game cannot be kept is never reset: the organiser is asked instead", async () => {
    const errors = vi.spyOn(log, "error").mockImplementation(() => undefined as never);
    const g = await seedKnockoutGame({ extraGames: "two" });
    // Stands for a damaged row: no writer records a game without its colours.
    await sql`update fixture_external_play set white_side = null where fixture_id = ${g.fixtureId}`;
    expect(await drawCurrentGame(g)).toEqual(TIEBREAK_OWED);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", game_no: 1, challenge_id: g.gameId, move_count: 4 });
    expect(await history(g)).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });
});

describe.runIf(HAS_DB)("an extra game ends", () => {
  it("won: the engine's tie-break decides the match for the winner of that game", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    const game2 = await putGameOnFile(g);
    // Game 2: away has White.
    expect(await winCurrentGame(g, "white")).toEqual({ wrote: "decided" });
    expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ kind: "win", winner: g.away.entrantId });
    expect(await typesOf(g.fixtureId)).toEqual(expect.arrayContaining(["boardgame.result", "boardgame.tiebreak"]));
    expect((await eventsOf(g.fixtureId)).at(-1)!.payload).toMatchObject({ rung: "blitz", winner: g.away.entrantId });
    expect(await history(g)).toMatchObject([
      { game_no: 1, game_id: g.gameId, winner_side: null },
      { game_no: 2, game_id: game2, winner_side: "away", white_side: "away", clock_limit_s: 300, clock_increment_s: 3, ended_by: "mate" },
    ]);
    // Asked again by a second reader of the same end: the same answer, one tie-break on the ledger, and the game kept if the first has not yet.
    await sql`delete from fixture_external_games where game_id = ${game2}`;
    expect(await writeResultFrom(endedSnapshot(game2, { status: "mate", winner: "white" }), g.fixtureId)).toEqual({ wrote: "decided" });
    expect((await typesOf(g.fixtureId)).filter((t) => t === "boardgame.tiebreak").length).toBe(1);
    expect((await history(g)).map((h) => [h.game_no, h.winner_side])).toEqual([[1, null], [2, "away"]]);
  });

  it("drawn, then won by Black in the second one: three games kept, and home (Black in game 2, White in game 3) loses", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    await putGameOnFile(g);
    expect(await drawCurrentGame(g)).toEqual(NEXT_GAME);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "pending", game_no: 3, challenge_id: null, white_side: "home", white_lichess_id: g.home.lichessId });
    expect(await secondsUntil("ready_by", g)).toBeCloseTo(300, -1);
    await putGameOnFile(g);
    expect(await winCurrentGame(g, "black")).toEqual({ wrote: "decided" });
    expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ kind: "win", winner: g.away.entrantId });
    expect((await history(g)).map((h) => [h.game_no, h.white_side, h.winner_side, h.clock_limit_s, h.clock_increment_s])).toEqual([
      [1, "home", null, 600, 5],
      [2, "away", null, 300, 3],
      [3, "home", "away", 180, 2],
    ]);
  });

  it("every extra game drawn: the organiser is asked, with every game kept, and asking again changes nothing (counted)", async () => {
    let checked = 0;
    for (const c of [
      { extraGames: "one", clocks: [[600, 5], [180, 2]] },
      { extraGames: "two", clocks: [[600, 5], [300, 3], [180, 2]] },
    ] as const) {
      const g = await seedKnockoutGame({ extraGames: c.extraGames });
      for (let game = 1; game < c.clocks.length; game++) {
        expect(await drawCurrentGame(g), `${c.extraGames}: game ${game}`).toEqual(NEXT_GAME);
        await putGameOnFile(g);
      }
      expect(await drawCurrentGame(g), c.extraGames).toEqual(TIEBREAK_OWED);
      const held = await bridgeOf(g.fixtureId);
      expect(held).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", game_no: c.clocks.length });
      expect((await history(g)).map((h) => [h.clock_limit_s, h.clock_increment_s]), c.extraGames).toEqual(c.clocks);
      expect(await drawCurrentGame(g), `${c.extraGames}: again`).toEqual(TIEBREAK_OWED);
      expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "tiebreak_owed", challenge_id: held.challenge_id });
      expect((await history(g)).length).toBe(c.clocks.length);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("aborted at Lichess: held as an aborted game, and the match stays open", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    const game2 = await putGameOnFile(g, 1);
    expect(await writeResultFrom(endedSnapshot(game2, { status: "aborted" }), g.fixtureId)).toEqual({ wrote: "aborted" });
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "aborted", game_no: 2, challenge_id: game2 });
    expect(await typesOf(g.fixtureId)).toEqual(["core.start", "boardgame.result"]);
  });

  it("the draw is no longer owed (the organiser took it back): nothing is written as a tie-break, whatever game 2 says (counted)", async () => {
    let checked = 0;
    for (const end of [winCurrentGame, drawCurrentGame] as ((g: SeededGame, c: "white") => Promise<ResultWrite>)[]) {
      const g = await seedKnockoutGame({ extraGames: "two" });
      await drawCurrentGame(g);
      const game2 = await putGameOnFile(g);
      await voidDraw(g);
      const before = await typesOf(g.fixtureId);
      expect(await end(g, "white")).toEqual({ wrote: "needs_organiser", reason: "mismatch" });
      expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "mismatch", game_no: 2, challenge_id: game2 });
      expect(await typesOf(g.fixtureId), "the ledger is untouched").toEqual(before);
      expect(await fixtureOf(g.fixtureId)).toMatchObject({ status: "in_play", outcome: null });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the organiser picked the winner while game 2 was played: the pick stands, and game 2's end writes nothing", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    await putGameOnFile(g);
    const auth = await mintOrgOwnerAuth(g.orgId);
    await scoreEvent(auth, g.fixtureId, {
      expected_seq: (await getFixtureState(auth, g.fixtureId)).last_seq, type: "core.settle", payload: { winner: g.home.entrantId, method: "organiser" },
    });
    expect(await winCurrentGame(g, "white")).toEqual({ wrote: "none" });
    expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ winner: g.home.entrantId });
    expect(await typesOf(g.fixtureId)).not.toContain("boardgame.tiebreak");
  });
});

describe.runIf(HAS_DB)("the organiser records the draw before the Lichess game ends", () => {
  it("the game then ends drawn, won or aborted: the organiser's draw stands and the extra games start, once (counted)", async () => {
    let checked = 0;
    for (const over of [{ status: "draw", winner: null }, { status: "mate", winner: "white" }, { status: "aborted", winner: null }] as const) {
      const g = await seedKnockoutGame({ extraGames: "two" });
      await organiserDraws(g);
      const end = endedSnapshot(g.gameId, over);
      expect(await writeResultFrom(end, g.fixtureId), over.status).toEqual(NEXT_GAME);
      const waiting = await bridgeOf(g.fixtureId);
      expect(waiting, over.status).toMatchObject({ status: "pending", needs_reason: null, game_no: 2, challenge_id: null, white_side: "away" });
      expect(await secondsUntil("ready_by", g), over.status).toBeCloseTo(300, -1);
      // The game is kept with the organiser's word on it, not Lichess's: a draw.
      expect(await history(g), over.status).toMatchObject([{ game_no: 1, game_id: g.gameId, ended_by: "organiser", winner_side: null, move_count: 4 }]);
      expect((await eventsOf(g.fixtureId)).map((e) => [e.type, e.payload.winner]), over.status).toEqual([["core.start", undefined], ["boardgame.result", null]]);
      expect(await fixtureOf(g.fixtureId), over.status).toMatchObject({ status: "in_play", outcome: null });

      expect(await writeResultFrom(end, g.fixtureId), `${over.status}: again`).toEqual(NEXT_GAME);
      expect(await bridgeOf(g.fixtureId), `${over.status}: again`).toEqual(waiting);

      // And the match is decided by game 2, whoever won game 1 at Lichess (home did, by the mate).
      await putGameOnFile(g);
      expect(await winCurrentGame(g, "white"), over.status).toEqual({ wrote: "decided" });
      expect((await fixtureOf(g.fixtureId)).outcome, over.status).toMatchObject({ kind: "win", winner: g.away.entrantId });
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("Lichess ends that game for cheating: the organiser is asked, once, and no extra game starts", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    await organiserDraws(g);
    const end = endedSnapshot(g.gameId, { status: "cheat", winner: "white" });
    const FAIR_PLAY = { wrote: "needs_organiser", reason: "fair_play" };
    expect(await writeResultFrom(end, g.fixtureId)).toEqual(FAIR_PLAY);
    const held = await bridgeOf(g.fixtureId);
    expect(held).toMatchObject({ status: "needs_organiser", needs_reason: "fair_play", game_no: 1, challenge_id: g.gameId });
    expect(await history(g)).toEqual([]);
    expect(await writeResultFrom(end, g.fixtureId), "read again").toEqual(FAIR_PLAY);
    expect(await bridgeOf(g.fixtureId)).toMatchObject({ status: "needs_organiser", needs_reason: "fair_play", game_no: 1 });
    expect(await typesOf(g.fixtureId), "the draw stands, and nothing was added to it").toEqual(["core.start", "boardgame.result"]);
  });

  it("...and with no extra games to play nothing is added: the organiser is choosing the winner already", async () => {
    const g = await seedKnockoutGame({ extraGames: "none" });
    await organiserDraws(g);
    const before = await bridgeOf(g.fixtureId);
    expect(await writeResultFrom(endedSnapshot(g.gameId, { status: "cheat", winner: "white" }), g.fixtureId)).toEqual({ wrote: "none" });
    expect(await bridgeOf(g.fixtureId)).toEqual(before);
  });

  it("Lichess's end and the organiser's own advance, in either order: the second is told the board has gone on, and changes nothing (counted)", async () => {
    let checked = 0;
    for (const first of ["the game's end", "the organiser's advance"] as const) {
      const g = await seedKnockoutGame({ extraGames: "one" });
      await organiserDraws(g);
      const theEnd = () => writeResultFrom(endedSnapshot(g.gameId), g.fixtureId);
      const theAdvance = () => advanceAfterDraw({ fixtureId: g.fixtureId, gameId: g.gameId, endedBy: "organiser" });
      if (first === "the game's end") expect(await theEnd(), first).toEqual(NEXT_GAME);
      else expect(await theAdvance(), first).toMatchObject({ to: "extra_game", gameNo: 2 });
      const waiting = await bridgeOf(g.fixtureId);
      expect(waiting, first).toMatchObject({ status: "pending", game_no: 2, challenge_id: null });
      if (first === "the game's end") expect(await theAdvance(), first).toEqual({ to: "gone" });
      else expect(await theEnd(), first).toEqual(NEXT_GAME);
      expect(await bridgeOf(g.fixtureId), first).toEqual(waiting);
      expect((await history(g)).length, first).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("no extra games on the stage: the game's end writes nothing and is answered `none`, as before (counted)", async () => {
    let checked = 0;
    for (const extraGames of ["none", undefined] as const) {
      const g = await seedKnockoutGame({ extraGames });
      await organiserDraws(g);
      const before = await bridgeOf(g.fixtureId);
      expect(await drawCurrentGame(g), String(extraGames)).toEqual({ wrote: "none" });
      expect(await bridgeOf(g.fixtureId), String(extraGames)).toEqual(before);
      expect(await history(g), String(extraGames)).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe.runIf(HAS_DB)("a board with no extra games is answered as before", () => {
  it("a main game that is WON, on a stage with extra games: the match is decided, no game is copied and the row stays on it, asked once or twice", async () => {
    const g = await seedKnockoutGame({ extraGames: "two" });
    const before = await bridgeOf(g.fixtureId);
    let asked = 0;
    for (; asked < 2; asked++) {
      expect(await winCurrentGame(g, "black"), `call ${asked + 1}`).toEqual({ wrote: "decided" });
      expect(await bridgeOf(g.fixtureId), "the row is the reader's to close").toEqual(before);
      expect(await history(g)).toEqual([]);
    }
    expect(asked).toBe(2);
    expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ kind: "win", winner: g.away.entrantId });
    expect(await typesOf(g.fixtureId)).toEqual(["core.start", "boardgame.result"]);
  });

  it("a knockout set to none, a knockout from before the setting, a Swiss game and an over-the-board match (counted)", async () => {
    let checked = 0;
    for (const extraGames of ["none", undefined] as const) {
      const g = await seedKnockoutGame({ extraGames });
      const before = await bridgeOf(g.fixtureId);
      expect(await drawCurrentGame(g), String(extraGames)).toEqual(TIEBREAK_OWED);
      const after = await bridgeOf(g.fixtureId);
      expect(after.last_error).toBe(`lichess game ${g.gameId}: status draw, winner none — a drawn game in a bracket: the tie-break is owed`);
      expect({ ...after, status: "live", needs_reason: null, last_error: null, updated_at: before.updated_at }, "only the hold is written").toEqual(before);
      expect(await history(g), "no game is copied").toEqual([]);
      checked++;
    }
    {
      const g = await seedKnockoutGame();
      await sql`update stages set kind = 'swiss' where id = ${g.stageId}`;
      const before = await bridgeOf(g.fixtureId);
      expect(await drawCurrentGame(g), "swiss").toEqual({ wrote: "draw" });
      expect((await fixtureOf(g.fixtureId)).outcome).toMatchObject({ kind: "draw" });
      expect(await bridgeOf(g.fixtureId), "the row is the reader's to close").toEqual(before);
      expect(await history(g)).toEqual([]);
      checked++;
    }
    {
      const s = await seedOnlineChessFixture({
        onlinePlay: "off", divisionStarted: true, scheduledAt: new Date("2026-10-01T12:10:00.000Z"), linked: true, clock: { base: 600, increment: 5 },
      });
      await sql`update stages set kind = 'knockout' where id = ${s.stageId}`;
      const auth = await mintOrgOwnerAuth(s.orgId);
      await scoreEvent(auth, s.fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
      await scoreEvent(auth, s.fixtureId, { expected_seq: 1, type: "boardgame.result", payload: { winner: null } });
      await scoreEvent(auth, s.fixtureId, { expected_seq: 2, type: "boardgame.tiebreak", payload: { rung: "rapid", winner: s.home.entrantId } });
      expect((await fixtureOf(s.fixtureId)).outcome, "over the board: a rapid tie-break, entered on the pad").toMatchObject({ kind: "win", winner: s.home.entrantId });
      expect(await history(s)).toEqual([]);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

/** The plan's column table (shared.md): what becomes of every column of `fixture_external_play` when the row moves on to the next game. */
type Disposition =
  | "kept" | "cleared" | "zero" | "pending" | "empty line" | "plus one" | "five minutes" | "now"
  | { swappedWith: string } | "other side";
const RESET_DISPOSITION: Record<string, Disposition> = {
  fixture_id: "kept", org_id: "kept", provider: "kept", scheduled_at_basis: "kept", round_open_id: "kept", created_at: "kept",
  checkin_extra_ms: "kept", checkin_extensions: "kept", video_override_at: "kept", table_settled_at: "kept",
  status: "pending", challenge_id: "cleared", white_side: "other side",
  white_lichess_id: { swappedWith: "black_lichess_id" }, black_lichess_id: { swappedWith: "white_lichess_id" },
  white_emailed_at: { swappedWith: "black_emailed_at" }, black_emailed_at: { swappedWith: "white_emailed_at" },
  moves_uci: "empty line", move_count: "zero", white_ms: "cleared", black_ms: "cleared", clock_increment_s: "cleared",
  started_at: "cleared", game_over_at: "cleared", finished_at: "cleared", last_move_at: "cleared", expires_at: "cleared", last_polled_at: "cleared",
  draw_offer_by: "cleared", white_draw_offer_ply: "cleared", black_draw_offer_ply: "cleared",
  pending_move_ply: "cleared", pending_move_uci: "cleared", pending_move_at: "cleared",
  mint_claimed_at: "cleared", create_sent_at: "cleared", needs_reason: "cleared", last_error: "cleared", revoked_seat: "cleared",
  strays_closed_at: "cleared", strays_closed_reason: "cleared",
  home_pressed_at: "cleared", away_pressed_at: "cleared", home_ready_at: "cleared", away_ready_at: "cleared",
  sweep_no_truth_reads: "zero", strays_attempts: "zero", updated_at: "now", game_no: "plus one", ready_by: "five minutes",
};

describe.runIf(HAS_DB)("the reset, column by column", () => {
  it("every column of the row is accounted for: each is set before the draw and read after it", async () => {
    const columnsInDb = (
      await sql<{ c: string }[]>`
        select column_name as c from information_schema.columns
         where table_schema = current_schema() and table_name = 'fixture_external_play' order by ordinal_position`
    ).map((r) => r.c);
    expect(columnsInDb.filter((c) => !(c in RESET_DISPOSITION))).toEqual([]);
    expect(columnsInDb.length).toBeGreaterThanOrEqual(49);

    // From game 2 to game 3, so that the two "ready" stamps can hold a value (game 1 has none).
    const g = await seedKnockoutGame({ extraGames: "two" });
    await drawCurrentGame(g);
    const game2 = await putGameOnFile(g);
    const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 13, minute));
    await sql`
      update fixture_external_play ep
         set status = 'needs_organiser', needs_reason = 'token_revoked', revoked_seat = 'white', last_error = 'a diagnosis of game 2',
             round_open_id = (select o.id from stage_round_opens o where o.stage_id = ${g.stageId}),
             checkin_extra_ms = 300000, checkin_extensions = 1, video_override_at = ${at(1)}, table_settled_at = ${at(17)},
             white_emailed_at = ${at(2)}, black_emailed_at = ${at(3)},
             game_over_at = ${at(4)}, finished_at = ${at(5)}, expires_at = ${at(6)}, last_polled_at = ${at(7)},
             draw_offer_by = 'white', white_draw_offer_ply = 4, black_draw_offer_ply = 2,
             pending_move_ply = 4, pending_move_uci = 'f1b5', pending_move_at = ${at(8)},
             mint_claimed_at = ${at(9)}, create_sent_at = ${at(10)},
             strays_closed_at = ${at(11)}, strays_closed_reason = 'cancelled', strays_attempts = 2, sweep_no_truth_reads = 3,
             home_ready_at = ${at(12)}, away_ready_at = ${at(13)}, updated_at = ${at(14)},
             home_pressed_at = ${at(15)}, away_pressed_at = ${at(16)}
       where fixture_id = ${g.fixtureId}`;
    const before = await bridgeOf(g.fixtureId);
    expect(await drawCurrentGame(g)).toEqual(NEXT_GAME);
    const after = await bridgeOf(g.fixtureId);

    let checked = 0;
    for (const column of columnsInDb) {
      const want = RESET_DISPOSITION[column]!;
      expect(before[column], `${column}: premise, it held a value`).not.toBeNull();
      if (want === "kept") expect(after[column], column).toEqual(before[column]);
      else if (want === "cleared") expect(after[column], column).toBeNull();
      else if (want === "zero") {
        expect(before[column], `${column}: premise, not zero`).not.toBe(0);
        expect(after[column], column).toBe(0);
      } else if (want === "pending") expect(after[column], column).toBe("pending");
      else if (want === "empty line") expect(after[column], column).toEqual([]);
      else if (want === "plus one") expect(after[column], column).toBe((before[column] as number) + 1);
      else if (want === "five minutes") expect(await secondsUntil("ready_by", g), column).toBeCloseTo(300, -1);
      else if (want === "now") expect(Date.now() - Date.parse(after[column] as string), column).toBeLessThan(60_000);
      else if (want === "other side") expect([before[column], after[column]], column).toEqual(["away", "home"]);
      else {
        expect(before[column], `${column}: premise, the two differ`).not.toEqual(before[want.swappedWith]);
        expect(after[column], column).toEqual(before[want.swappedWith]);
      }
      checked++;
    }
    expect(checked).toBe(columnsInDb.length);

    // And the game that left the row is whole in the history, its end the one the read recorded.
    expect((await history(g))[1]).toMatchObject({
      org_id: before.org_id, game_no: 2, game_id: game2, clock_limit_s: 300, clock_increment_s: 3, white_side: before.white_side,
      white_lichess_id: before.white_lichess_id, black_lichess_id: before.black_lichess_id, moves_uci: before.moves_uci, move_count: before.move_count,
      white_ms: before.white_ms, black_ms: before.black_ms, started_at: before.started_at, ended_at: before.game_over_at, ended_by: "draw", winner_side: null,
    });
  });
});
