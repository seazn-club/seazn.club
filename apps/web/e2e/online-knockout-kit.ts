// An online chess knockout board played by two people in two browsers: what online-knockout-extra-games.spec.ts and
// online-knockout-tiebreak-outcomes.spec.ts share. Playwright refuses a spec file that imports another spec file, so it lives here.
// Nothing in this file is a test.
//
// Both specs start the LOCAL Lichess fixture (e2e/lichess-fixture-server.ts, port 4321) and hand it in; the camera is off.
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchRoomPathBySql, withDb } from "./helpers";
import { LICHESS_FIXTURE_URL, type Colour, type LichessFixtureGame, type LichessFixtureServer } from "./lichess-fixture-server";
import { boardPainted, bridgeRow, tapMove, uiEn, type RoundBoard, type RoundPlayer } from "./match-room-kit";
import { LICHESS_TIMEOUT_MS } from "../src/server/external-play/window";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "../src/lib/consent";

export const DESKTOP = 1280;
export const PHONE = 320;

/** One move each: enough for a draw offer and for a resignation to count as one (under two, Lichess aborts the game). */
export const OPENING = ["e2e4", "e7e5"] as const;

/** The room's poll cadences, read from its source (a client module the runner cannot import), so the budgets below move with them. */
const USE_ROOM = readFileSync(fileURLToPath(new URL("../src/components/public-site/match-room/use-room.ts", import.meta.url)), "utf8");
const constant = (name: string): number => {
  const m = new RegExp(`export const ${name} = ([\\d_]+);`).exec(USE_ROOM);
  if (!m) throw new Error(`use-room.ts no longer exports ${name} as a literal`);
  return Number(m[1]!.replace(/_/g, ""));
};
const LIVE_POLL_MS = constant("LIVE_POLL_MS");
const IDLE_POLL_MS = constant("IDLE_POLL_MS");
/** The longest a room takes to learn what happened elsewhere: one idle poll, and the read itself. */
export const ROOM_LEARNS_MS = IDLE_POLL_MS + 10_000;
/** A scripted action is a trip through our server that may wait out a Lichess call; the other page learns of it on its next poll. */
const PER_ACTION_MS = LICHESS_TIMEOUT_MS / 2 + LIVE_POLL_MS + 2_000;
const SEED_MS = 60_000;
export const budget = (actions: number) => Math.max(120_000, SEED_MS + actions * PER_ACTION_MS + 2 * IDLE_POLL_MS);

/** Browsers nobody has signed in to, the cookie notice answered (it would lie over the board's corner and take the tap), and nothing
 *  reachable but the app. */
export function visitors() {
  const contexts: BrowserContext[] = [];
  return {
    async open(browser: Browser, width: number): Promise<Page> {
      const base = test.info().project.use.baseURL!;
      const app = new URL(base).host;
      const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: base });
      contexts.push(ctx);
      await ctx.addInitScript(
        (a: { k: string; vk: string; v: string }) => {
          try {
            window.localStorage.setItem(a.k, "rejected");
            window.localStorage.setItem(a.vk, a.v);
          } catch {
            // storage refused: the notice shows, and tapMove's hit test says so
          }
        },
        { k: CONSENT_KEY, vk: CONSENT_VERSION_KEY, v: COOKIE_POLICY_VERSION },
      );
      await ctx.route((u) => u.host !== app, (r) => r.abort("internetdisconnected"));
      await ctx.routeWebSocket((u) => u.host !== app, (ws) => ws.close());
      const page = await ctx.newPage();
      await page.setViewportSize({ width, height: 900 });
      return page;
    },
    async closeAll(): Promise<void> {
      for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
    },
  };
}
export type Visitors = ReturnType<typeof visitors>;

export const screen = (page: Page) => page.getByTestId("match-room");
/** The room calls a player by the first name. */
export const firstName = (p: RoundPlayer) => p.name.split(" ")[0]!;
export const other = (c: Colour): Colour => (c === "white" ? "black" : "white");

/** A player's room, on the personal link the invite email carries. */
export async function openRoom(browser: Browser, v: Visitors, board: RoundBoard, player: RoundPlayer, width: number, shows = "checkin"): Promise<Page> {
  const page = await v.open(browser, width);
  const res = await page.goto(await matchRoomPathBySql(board.fixtureId, player.personId));
  expect(res?.status(), `${player.name}'s room renders`).toBe(200);
  await expect(screen(page)).toHaveAttribute("data-screen", shows, { timeout: 20_000 });
  return page;
}

/** A board and its two players' rooms. */
export type Match = { board: RoundBoard; lichess: LichessFixtureServer; home: Page; away: Page };

export const players = (m: Match): [RoundPlayer, RoundPlayer] => [m.board.home, m.board.away];
export const pageOf = (m: Match, p: RoundPlayer): Page => (p === m.board.home ? m.home : m.away);
/** The games Lichess has between this board's two players, oldest first. */
export const gamesOf = (m: Match): LichessFixtureGame[] => {
  const ids = players(m).map((p) => p.lichessId);
  return m.lichess.games().filter((g) => ids.includes(g.white) && ids.includes(g.black));
};
export const playerOf = (m: Match, g: LichessFixtureGame, colour: Colour): RoundPlayer => (g[colour] === m.board.home.lichessId ? m.board.home : m.board.away);

async function checkIn(page: Page, fixtureId: string): Promise<void> {
  const seat = `/api/v1/fixtures/${fixtureId}/external-play/room`;
  const [claimed] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === seat, { timeout: 30_000 }),
    page.getByTestId("room-checkin-cta").click(),
  ]);
  expect(claimed.status(), "the check-in is taken").toBe(200);
}

/** `n` games of this board are at Lichess. None at all has causes a bare count would hide, so the failure names them. */
export async function expectGames(m: Match, n: number): Promise<void> {
  try {
    await expect.poll(() => gamesOf(m).length, { timeout: 30_000 }).toBe(n);
  } catch (e) {
    const row = await bridgeRow(m.board.fixtureId);
    throw new Error(
      `Lichess has ${gamesOf(m).length} games of this board, not ${n}. If it has none, the SERVER is not pointed at the fixture (LICHESS_BASE_URL=${LICHESS_FIXTURE_URL}) ` +
        `or cannot open the players' tokens (its LICHESS_TOKEN_KEK is not this runner's); see docs/runbooks/e2e-local.md. ` +
        `The board's row: ${JSON.stringify({ status: row?.status, game_no: row?.game_no, last_error: row?.last_error, needs_reason: row?.needs_reason })}\n${(e as Error).message}`,
      { cause: e },
    );
  }
}

/** Both players open their rooms (the home side on a desktop, the away side on a phone) and check in; the main game is made and on screen. */
export async function startMatch(browser: Browser, v: Visitors, lichess: LichessFixtureServer, board: RoundBoard): Promise<Match> {
  const m: Match = {
    board,
    lichess,
    home: await openRoom(browser, v, board, board.home, DESKTOP),
    away: await openRoom(browser, v, board, board.away, PHONE),
  };
  for (const p of [m.home, m.away]) await checkIn(p, board.fixtureId);
  await expectGames(m, 1);
  for (const p of [m.home, m.away]) await expect(screen(p)).toHaveAttribute("data-screen", "live", { timeout: ROOM_LEARNS_MS });
  return m;
}

/** One move each, tapped on the two players' own boards, and at Lichess as played. */
export async function playOpening(m: Match, game: LichessFixtureGame): Promise<void> {
  for (const [i, uci] of OPENING.entries()) {
    const colour: Colour = i % 2 === 0 ? "white" : "black";
    const mover = pageOf(m, playerOf(m, game, colour));
    const board = mover.getByTestId("room-board");
    await expect(board, `${colour} sees ${i} moves`).toHaveAttribute("data-ply", String(i), { timeout: ROOM_LEARNS_MS });
    await board.scrollIntoViewIfNeeded();
    await boardPainted(mover);
    await tapMove(mover, uci, colour);
    await expect.poll(() => m.lichess.game(game.id)?.movesUci ?? [], { timeout: LICHESS_TIMEOUT_MS }).toEqual(OPENING.slice(0, i + 1));
  }
}

/** The opening, then a draw agreed on the board: White offers and Black accepts. Answers the drawn game. */
export async function drawGame(m: Match, game: LichessFixtureGame): Promise<LichessFixtureGame> {
  await playOpening(m, game);
  const offers = pageOf(m, playerOf(m, game, "white"));
  const accepts = pageOf(m, playerOf(m, game, "black"));
  await expect(offers.getByTestId("room-board")).toHaveAttribute("data-ply", String(OPENING.length), { timeout: ROOM_LEARNS_MS });
  await expect(offers.getByTestId("room-draw")).toHaveText(uiEn["externalPlay.room.offerDraw"]!);
  await offers.getByTestId("room-draw").click();
  await accepts.getByTestId("room-draw-accept").click({ timeout: ROOM_LEARNS_MS });
  await expect.poll(() => m.lichess.game(game.id)?.status, { timeout: LICHESS_TIMEOUT_MS }).toBe("draw");
  return m.lichess.game(game.id)!;
}

/** The opening, then White resigns. */
export async function whiteResigns(m: Match, game: LichessFixtureGame): Promise<{ winner: RoundPlayer; loser: RoundPlayer }> {
  await playOpening(m, game);
  const loser = playerOf(m, game, "white");
  const resigns = pageOf(m, loser);
  await expect(resigns.getByTestId("room-board")).toHaveAttribute("data-ply", String(OPENING.length), { timeout: ROOM_LEARNS_MS });
  await resigns.getByTestId("room-resign").click();
  await resigns.getByTestId("room-resign-confirm-confirm").click();
  await expect.poll(() => m.lichess.game(game.id), { timeout: LICHESS_TIMEOUT_MS }).toMatchObject({ status: "resign", winner: "black" });
  return { winner: playerOf(m, game, other("white")), loser };
}

/** Both players are asked to play an extra game: the same room, no new check-in. */
export async function expectExtraCard(m: Match, copy: "externalPlay.extra.title" | "externalPlay.extra.titleAgain" = "externalPlay.extra.title"): Promise<void> {
  for (const player of players(m)) {
    const p = pageOf(m, player);
    await expect(screen(p), `${player.name} stays in the room for the extra game`).toHaveAttribute("data-screen", "extraGame", { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-extra-card")).toContainText(uiEn[copy]!, { timeout: ROOM_LEARNS_MS });
    await expect(p.getByRole("button", { name: uiEn["externalPlay.extra.ready"]!, exact: true })).toBeVisible();
  }
}

/** `player` presses "I'm ready", and the opponent's room says so. */
export async function pressReady(m: Match, player: RoundPlayer): Promise<void> {
  const mine = pageOf(m, player);
  const theirs = pageOf(m, player === m.board.home ? m.board.away : m.board.home);
  await mine.getByTestId("room-extra-ready").click();
  await expect(mine.getByTestId("room-extra-card")).toHaveAttribute("data-ready", "true", { timeout: ROOM_LEARNS_MS });
  await expect(theirs.getByTestId("room-extra-opponent"), "the other player sees it").toHaveAttribute("data-ready", "true", { timeout: ROOM_LEARNS_MS });
}

/** Home presses and no game is made; away presses and one is, on both screens. Answers the new game. */
export async function bothReady(m: Match): Promise<LichessFixtureGame> {
  const before = gamesOf(m).length;
  await pressReady(m, m.board.home);
  expect(gamesOf(m), "one press makes no game").toHaveLength(before);
  await m.away.getByTestId("room-extra-ready").click();
  await expectGames(m, before + 1);
  for (const p of [m.home, m.away]) await expect(screen(p)).toHaveAttribute("data-screen", "live", { timeout: ROOM_LEARNS_MS });
  return gamesOf(m).at(-1)!;
}

/** The two seats of the fixture this one's winner goes to. */
export async function nextEntrants(fixtureId: string): Promise<(string | null)[]> {
  return withDb(async (sql) => {
    const [f] = await sql<{ home: string | null; away: string | null }[]>`
      select n.home_entrant_id as home, n.away_entrant_id as away
        from fixtures s join fixtures n on n.id = s.winner_to_fixture where s.id = ${fixtureId}`;
    if (!f) throw new Error("the fixture feeds no next round");
    return [f.home, f.away];
  });
}
