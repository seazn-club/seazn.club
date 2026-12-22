// Shared DB-backed seed for the extra games of an online chess knockout (plan docs/superpowers/plans/2026-12-22-online-knockout-tiebreak-games.md):
// one knockout board with its game on file, and the two verdicts Lichess can give it.
//
// A game is put on the row by SQL, the columns `createGameIfReady` and `act` write (create-game.ts "Ready", play.ts `appendMove`), so a suite
// that uses this needs no Lichess stand-in. The suites that own those two writers prove them; external-play-reconcile.test.ts drives a drawn
// game from the real create to the reset.
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { ExtraGamesSetting } from "@/lib/extra-games";
import type { GameSnapshot } from "@/server/external-play/types";
import { ensureBridgeRow, loadOnlinePlayFixture } from "../external-play/guard";
import { writeResultFrom, type ResultWrite } from "../external-play/result";
import { seedOnlineChessFixture, type SeedOnlineChessFixtureResult } from "./_external-play-seed";

export type SeededGame = SeedOnlineChessFixtureResult & {
  /** Lichess's id of the MAIN game. A later game's is on the row. */
  gameId: string;
};

/** A legal line, as UCI. */
export const LINE = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6"] as const;

const SCHEDULED = new Date("2026-10-01T12:10:00.000Z");
const OPENED = new Date("2026-10-01T12:00:00.000Z");
const STARTED = new Date("2026-10-01T12:06:00.000Z");
const MOVED = new Date("2026-10-01T12:09:00.000Z");

/** The row's current game: made at Lichess, and played `moves` plies far. Answers its id. The colours of the main game are home = White;
 *  a later game keeps the colours the row waits with. */
export async function putGameOnFile(g: { fixtureId: string; home: { lichessId: string }; away: { lichessId: string } }, moves = 4): Promise<string> {
  if (moves < 0 || moves > LINE.length) throw new Error(`putGameOnFile: the line has ${LINE.length} moves, not ${moves}`);
  const gameId = `gm-${randomUUID().slice(0, 12)}`;
  const played = moves > 0;
  const rows = await sql`
    update fixture_external_play
       set status = ${played ? "live" : "ready"}, challenge_id = ${gameId},
           white_side = coalesce(white_side, 'home'),
           white_lichess_id = coalesce(white_lichess_id, ${g.home.lichessId}),
           black_lichess_id = coalesce(black_lichess_id, ${g.away.lichessId}),
           moves_uci = ${sql.json(LINE.slice(0, moves) as unknown as string[])}, move_count = ${moves},
           started_at = ${played ? STARTED : null}, last_move_at = ${played ? MOVED : null},
           white_ms = ${played ? 550_000 : null}, black_ms = ${played ? 540_000 : null}, clock_increment_s = ${played ? 5 : null},
           updated_at = now()
     where fixture_id = ${g.fixtureId} and status = 'pending' and challenge_id is null
     returning fixture_id`;
  if (rows.length !== 1) throw new Error("putGameOnFile: the board is not waiting for a game");
  return gameId;
}

/** A knockout board of a division playing 10+5 online, its main game on file. `extraGames` is what the stage stores (`stages.config`);
 *  omitted, the stage has no such key, as every stage from before the setting. */
export async function seedKnockoutGame(o: { extraGames?: ExtraGamesSetting; moves?: number } = {}): Promise<SeededGame> {
  const s = await seedOnlineChessFixture({
    onlinePlay: "lichess",
    divisionStarted: true,
    scheduledAt: SCHEDULED,
    linked: true,
    roundOpenedAt: OPENED,
    clock: { base: 600, increment: 5 },
  });
  // Before the first event: a fixture's rules freeze at its first one.
  await sql`
    update stages set kind = 'knockout', config = config || ${sql.json(o.extraGames === undefined ? {} : { extraGames: o.extraGames })}
     where id = ${s.stageId}`;
  const f = await loadOnlinePlayFixture(s.fixtureId);
  if (!f) throw new Error("seedKnockoutGame: the seeded board is not an online one");
  await ensureBridgeRow(f);
  return { ...s, gameId: await putGameOnFile(s, o.moves) };
}

/** What Lichess says of a game that ended. `over` changes the verdict; by default an agreed draw. */
export function endedSnapshot(gameId: string, over: { status?: string; winner?: "white" | "black" | null } = {}): GameSnapshot {
  return {
    gameId, status: "draw", winner: null, movesSan: ["e4", "e5", "Nf3", "Nc6"], whiteMs: 550_000, blackMs: 540_000, increment: 5, ...over,
  } as GameSnapshot;
}

async function currentGameId(fixtureId: string): Promise<string> {
  const [row] = await sql<{ id: string | null }[]>`select challenge_id as id from fixture_external_play where fixture_id = ${fixtureId}`;
  if (!row?.id) throw new Error("the board has no game on file");
  return row.id;
}

/** The game on the row ends drawn at Lichess. */
export async function drawCurrentGame(g: SeededGame): Promise<ResultWrite> {
  return writeResultFrom(endedSnapshot(await currentGameId(g.fixtureId)), g.fixtureId);
}

/** The game on the row ends with a mate by `colour`. */
export async function winCurrentGame(g: SeededGame, colour: "white" | "black"): Promise<ResultWrite> {
  return writeResultFrom(endedSnapshot(await currentGameId(g.fixtureId), { status: "mate", winner: colour }), g.fixtureId);
}
