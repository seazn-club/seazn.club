/**
 * Every way a drawn online knockout game can end (design 2026-12-22), one test each. online-knockout-extra-games.spec.ts plays the one
 * story where the first extra game is won; here is the rest:
 *
 *   1. one player is ready in time and the other is not: the ready one wins the match;
 *   2. nobody is ready in time: the organiser picks on Match Day;
 *   3. both extra games are drawn too: the organiser picks;
 *   4. the organiser stops an extra game that is being played, and picks;
 *   5. the stage has ONE extra game: won, it decides; drawn, the organiser picks and no second one is offered;
 *   6. the stage has none: a draw goes straight to the organiser;
 *   7. the organiser settles the main game as a draw: the players go on with an extra game.
 *
 * Each test makes its own four-player knockout (two semi-finals and the final they feed) and opens its round just before it plays: a
 * round's check-in shuts ten minutes after it opens. Extra games are asked for by "I'm ready" within five minutes; nobody waits those out
 * here: `passDeadline` moves the board's own deadline (`fixture_external_play.ready_by`) to a second ago, and the PRODUCT does the rest.
 * Outcome 1 is settled by the players' open pages and outcome 2 by the cron, the two things that watch the deadline.
 *
 * Lichess is the LOCAL fixture server this file starts (port 4321), as for the spec named above, and so is what the server under test
 * needs (docs/runbooks/e2e-local.md); the two and chess-external-play.spec.ts take turns on the port. The camera is off.
 *
 * Expected values come from the rules (3+2 is 180 s and 2 s), the dictionary, or the fixture's own record of what it was asked for.
 *
 * SHOTS_DIR=<folder> also writes each outcome's screens there at 1280 and 320. Unset (CI), no picture is taken.
 */
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apiJson, expectNoHorizontalScroll, TAG, waitForDivisionBody, withDb } from "../helpers";
import { bridgeRow, fill, seedOnlineRound, uiEn, type RoundBoard, type RoundPlayer, type SeededRound } from "../match-room-kit";
import { focus, openBoardPanel } from "../match-day-online-kit";
import { LICHESS_FIXTURE_PORT, LICHESS_PORT_WAIT_MS, startLichessFixtureServer, type LichessFixtureServer } from "../lichess-fixture-server";
import {
  bothReady,
  budget,
  DESKTOP,
  drawGame,
  expectExtraCard,
  firstName,
  gamesOf,
  nextEntrants,
  openRoom,
  pageOf,
  PHONE,
  playerOf,
  players,
  playOpening,
  pressReady,
  ROOM_LEARNS_MS,
  screen,
  startMatch,
  visitors,
  whiteResigns,
  type Match,
} from "../online-knockout-kit";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { LIVE_UPDATE_BUDGET_MS, publicFixturePath } from "../spectator-public-helpers";

// In order in one worker (one port), and a red outcome does not hide the ones after it.
test.describe.configure({ mode: "default" });

const publicEn = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/public.json", import.meta.url)), "utf8")) as Record<string, string>;
/** `fill` for the public site's own dictionary: the card at the top of a match page reads it. */
function fillPublic(key: string, vars: Record<string, string> = {}): string {
  const raw = publicEn[key];
  if (raw === undefined) throw new Error(`no public en copy for ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`);
}

/** The extra games' clocks, from the feature's rules. */
const FIVE_THREE = { limitSeconds: 300, incrementSeconds: 3 } as const;
const THREE_TWO = { limitSeconds: 180, incrementSeconds: 2 } as const;

const SHOTS_DIR = process.env.SHOTS_DIR ?? "";
/** What the pictures may add to a test, when they are taken. */
const SHOTS_MS = SHOTS_DIR ? 180_000 : 0;

let lichess: LichessFixtureServer;
const guests = visitors();

test.beforeAll(async () => {
  test.setTimeout(LICHESS_PORT_WAIT_MS + 60_000);
  lichess = await startLichessFixtureServer(LICHESS_FIXTURE_PORT, { waitForPortMs: LICHESS_PORT_WAIT_MS });
});
test.afterEach(() => guests.closeAll());
test.afterAll(async () => {
  await lichess?.close();
});

// ─── the set-up ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A paid four-player online knockout, its first round not open yet: the setting for extra games can still change. */
async function knockout(request: APIRequestContext, names: [string, string, string, string]): Promise<SeededRound> {
  const r = await seedOnlineRound(request, names.map((n) => `${n} ${TAG}`), { stage: "knockout", playable: true, open: false });
  expect(r.boards, "four players, two semi-finals").toHaveLength(2);
  for (const p of r.boards.flatMap((b) => [b.home, b.away])) lichess.registerToken(p.lichessToken!, p.lichessId);
  return r;
}

async function openFirstRound(request: APIRequestContext, r: SeededRound): Promise<void> {
  const res = await apiJson(request, `/api/v1/stages/${r.stageId}/open-round`, "POST", { roundNo: 1 });
  expect(res.status, `open the round: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

/** The board's main game, drawn on the board by its two players, each in their own browser. */
async function drawnMatch(browser: Browser, board: RoundBoard): Promise<Match> {
  const m = await startMatch(browser, guests, lichess, board);
  await drawGame(m, gamesOf(m)[0]!);
  return m;
}

/** Somebody watching the match on a phone. */
async function watch(browser: Browser, r: SeededRound, board: RoundBoard): Promise<Page> {
  const page = await guests.open(browser, PHONE);
  const path = publicFixturePath(r.slugs.org, r.slugs.comp, r.slugs.div, board.fixtureId);
  expect((await page.goto(path))?.status(), "the public page renders").toBe(200);
  return page;
}

/** The time to say "I'm ready" is over: the board's stored deadline is moved to a second ago. Only a board that is waiting has one. */
async function passDeadline(fixtureId: string): Promise<void> {
  await withDb(async (sql) => {
    const moved = await sql`
      update fixture_external_play set ready_by = now() - interval '1 second'
       where fixture_id = ${fixtureId} and status = 'pending' and game_no > 1 and ready_by > now()`;
    expect(moved.count, "the board was waiting for its players, with time left").toBe(1);
  });
}

/** The five-minute cron, as the cron service fires it. A pass that found another one running looked at nothing (`skipped` counts it), so it
 *  is asked again. */
async function sweep(request: APIRequestContext): Promise<void> {
  const secret = process.env.CRON_SECRET ?? "";
  await expect
    .poll(
      async () => {
        const res = await request.post("/api/cron/external-play", { headers: { "x-cron-secret": secret } });
        expect(res.status(), "CRON_SECRET must be the server's (docs/runbooks/e2e-local.md)").toBe(200);
        return ((await res.json()) as { data: { skipped: number } }).data.skipped;
      },
      { timeout: 30_000, message: "a sweep that ran" },
    )
    .toBe(0);
}

// ─── what every outcome ends with ───────────────────────────────────────────────────────────────────────────────────────────

/** The match is won by `winner`, written as `ledger` says and nothing more, and the winner (not the loser) is in the final. */
async function expectWonBy(request: APIRequestContext, m: Match, winner: RoundPlayer, ledger: string[]): Promise<void> {
  const loser = players(m).find((p) => p !== winner)!;
  await expect
    .poll(
      async () => (await apiJson<{ outcome: { winner?: string } | null }>(request, `/api/v1/fixtures/${m.board.fixtureId}/state`)).data?.outcome?.winner ?? null,
      { timeout: ROOM_LEARNS_MS, message: `${winner.name} wins the match` },
    )
    .toBe(winner.entrantId);
  const written = await withDb((sql) => sql<{ type: string }[]>`select type from score_events where fixture_id = ${m.board.fixtureId} order by seq`);
  expect(written.map((e) => e.type), "what the ledger holds").toEqual(["core.start", ...ledger]);
  // The next round is filled just after the write that decides the match.
  await expect.poll(() => nextEntrants(m.board.fixtureId), { timeout: 30_000, message: "the winner is in the final" }).toContain(winner.entrantId);
  expect(await nextEntrants(m.board.fixtureId), "the loser is not").not.toContain(loser.entrantId);
}

/** What each player reads when the match is over. `games`: the winner's own list of games ("won" is the loser's "lost"); null when the match had one. */
async function expectRooms(m: Match, winner: RoundPlayer, says: { won: string; lost: string }, games: ("draw" | "won" | "stopped")[] | null): Promise<void> {
  for (const player of players(m)) {
    const p = pageOf(m, player);
    const won = player === winner;
    await expect(screen(p)).toHaveAttribute("data-screen", "over", { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-result"), `what ${player.name} reads`).toContainText(won ? says.won : says.lost, { timeout: ROOM_LEARNS_MS });
    const list = p.getByTestId("room-extra-games").locator("li");
    if (games === null) await expect(list).toHaveCount(0);
    else await expect.poll(() => list.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-outcome")))).toEqual(games.map((g) => (g === "won" && !won ? "lost" : g)));
  }
  await expectNoHorizontalScroll(m.away);
}

/** Both rooms say the organiser has the match, and why; nobody is asked to play on. */
async function expectRoomsWait(m: Match, why: string): Promise<void> {
  for (const player of players(m)) {
    const p = pageOf(m, player);
    await expect(p.getByTestId("room-result"), `what ${player.name} reads`).toContainText(why, { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-result")).toHaveAttribute("data-outcome", "pending");
    await expect(p.getByTestId("room-extra-card"), "no game is offered").toHaveCount(0);
  }
  await expectNoHorizontalScroll(m.away);
}

/** The board is held for a winner, and Match Day asks the organiser for one in these words. */
async function expectAsked(page: Page, r: SeededRound, fixtureId: string, body: string): Promise<void> {
  await expect.poll(async () => (await bridgeRow(fixtureId))?.needs_reason ?? null, { timeout: ROOM_LEARNS_MS }).toBe("tiebreak_owed");
  await openBoardPanel(page, r, fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "on_hold");
  await expect(page.getByTestId("md-board-hold")).toHaveAttribute("data-reason", "tiebreak_owed");
  await expect(page.getByTestId("md-board-hold")).toContainText(body);
}

const settle = (page: Page) => page.getByTestId("arbiter-settle").getByRole("button");
const winsButton = (page: Page, p: RoundPlayer) => page.getByTestId("arbiter-settle").getByRole("button", { name: fill("externalPlay.settle.wins", { name: p.name }), exact: true });

/** The organiser is offered the two players and nothing else (a knockout needs a winner), and picks one. */
async function pick(page: Page, m: Match, winner: RoundPlayer): Promise<void> {
  await expect(settle(page), "the two players, and no draw").toHaveCount(2);
  for (const p of players(m)) await expect(winsButton(page, p)).toBeVisible();
  await winsButton(page, winner).click();
  await expect(page.getByTestId("arbiter-decision")).toContainText(uiEn["arbiter.notice.settled"]!, { timeout: 30_000 });
  await expectMatchDayResult(page, m.board.fixtureId, fill("externalPlay.watch.result.won", { name: winner.name }));
}

/** Match Day says of a decided match what the public page does, in the list and over the open board: the drawn score, and who won and why.
 *  The whole text is compared: "Hugo Hart won" is also how the other two ways to win begin. */
async function expectMatchDayResult(page: Page, fixtureId: string, line: string): Promise<void> {
  await expect(focus(page)).toHaveAttribute("data-state", "result", { timeout: 30_000 });
  const row = page.locator(`[data-testid="md-board-row"][data-fixture-id="${fixtureId}"]`).locator("[data-md-board-word]").locator("xpath=..");
  for (const [where, el] of [["the list", row], ["the open board", page.getByTestId("md-online-state")]] as const) {
    await expect(el, where).toHaveText(`½–½${line}`, { timeout: 30_000 });
  }
}

/** What Match Day's open board says became of the match's last game, at the end of its line. */
const expectLastGame = (page: Page, says: string) => expect(page.getByTestId("md-tiebreak-game").last().locator("> span").last()).toHaveText(says);

/** The public page, open since before, says the match is over and who won it: in the panel (`line`), and on the card above it (`card`). */
async function expectPublicResult(spectator: Page, line: string, card: string): Promise<void> {
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "finished", { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-tiebreak-line")).toHaveText(line);
  await expect(spectator.getByTestId("mc-status-line")).toHaveText(card, { timeout: LIVE_UPDATE_BUDGET_MS });
  await expectNoHorizontalScroll(spectator);
}
const organiserChose = (winner: RoundPlayer) => fillPublic("matchCentre.result.settled_organiser.online", { winner: winner.name });

/** The public page says the match waits for the organiser, and does not call it live. */
async function expectPublicHold(spectator: Page, body: string): Promise<void> {
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "held", { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-hold", "tiebreak");
  await expect(spectator.getByTestId("watch-hold")).toContainText(body);
  await expect(spectator.getByTestId("mc-status-line")).toHaveText(fillPublic("matchCentre.status.needs_decision"), { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("mc-live-pill")).toHaveCount(0);
  await expectNoHorizontalScroll(spectator);
}

/** Side by side, the first game's score stands as far from the line between the games as the second game's name does. */
async function expectClearOfDivider(spectator: Page): Promise<void> {
  const was = spectator.viewportSize()!;
  for (const width of [768, DESKTOP]) {
    await spectator.setViewportSize({ width, height: 900 });
    const gaps = await spectator.getByTestId("watch-games").locator("li").evaluateAll(([first, second]) => {
      const line = first!.getBoundingClientRect().right;
      return [line - first!.lastElementChild!.getBoundingClientRect().right, second!.firstElementChild!.getBoundingClientRect().left - line].map(Math.round);
    });
    expect(gaps[0], `${width}: px between the score and the line`).toBeGreaterThanOrEqual(16);
    expect(Math.abs(gaps[0]! - gaps[1]!), `${width}: the same on both sides, ${gaps}`).toBeLessThanOrEqual(1);
  }
  await spectator.setViewportSize(was);
}

/** The picture of a page as it stands, at both widths. Does nothing unless SHOTS_DIR names a folder. */
async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  const was = page.viewportSize()!;
  for (const width of [DESKTOP, PHONE]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    // The chess board and the bracket draw themselves again for the new width.
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize(was);
}

// ─── the outcomes ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test("1. only one player is ready in time: that player wins the match", async ({ page, request, browser }) => {
  test.setTimeout(budget(14) + LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Anna Adams", "Boris Brown", "Clara Cole", "David Dunn"]);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await drawnMatch(browser, board);
  const spectator = await watch(browser, r, board);
  await expectExtraCard(m);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "waiting", { timeout: LIVE_UPDATE_BUDGET_MS });

  // The away player presses, on the phone; the home player never does.
  const ready = board.away;
  const absent = board.home;
  await pressReady(m, ready);
  await expect(m.away.getByTestId("room-extra-card")).toContainText(fill("externalPlay.extra.waiting", { name: firstName(absent) }));
  expect(gamesOf(m), "one press makes no game").toHaveLength(1);
  await shoot(m.away, "1a-room-ready-waits");
  await openBoardPanel(page, r, board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "tie_break");
  await expect
    .poll(() => page.getByTestId("md-tiebreak-player").evaluateAll((rows) => rows.map((x) => x.getAttribute("data-ready")).sort()), { message: "Match Day shows who is ready" })
    .toEqual(["false", "true"]);
  await shoot(page, "1b-match-day-one-ready");

  await passDeadline(board.fixtureId);

  // The players' own pages see the time is up; nobody pressed anything more, and no game was made.
  await expectRooms(
    m,
    ready,
    { won: fill("externalPlay.extra.wonReady", { name: firstName(absent) }), lost: fill("externalPlay.extra.lostReady", { name: firstName(ready) }) },
    ["draw"],
  );
  await expectWonBy(request, m, ready, ["boardgame.result", "core.forfeit"]);
  expect(gamesOf(m), "the extra game was never made").toHaveLength(1);
  const said = fill("externalPlay.watch.extra.wentThrough", { name: ready.name, other: absent.name });
  await expectPublicResult(spectator, said, fillPublic("forfeit.sentence.notReady", { winner: ready.name, loser: absent.name }));
  await openBoardPanel(page, r, board.fixtureId);
  await expectMatchDayResult(page, board.fixtureId, said);
  await expect(page.getByTestId("md-tiebreak-game").last(), "the game that never was says why").toContainText(fill("matchDay.extra.wasNotReady", { name: absent.name }));
  await shoot(m.away, "1c-room-winner");
  await shoot(m.home, "1d-room-loser");
  await shoot(page, "1e-match-day-decided");
  await shoot(spectator, "1f-public-decided");
});

test("2. nobody is ready in time: the organiser picks who wins", async ({ page, request, browser }) => {
  test.setTimeout(budget(18) + 2 * LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Emma Evans", "Felix Ford", "Greta Gray", "Hugo Hart"]);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await drawnMatch(browser, board);
  await expectExtraCard(m);

  // Both have closed the page: only the cron is left to see that the time is up.
  await m.home.close();
  await m.away.close();
  await passDeadline(board.fixtureId);
  await sweep(request);

  const why = uiEn["matchDay.extra.noneReady"]!;
  await expectAsked(page, r, board.fixtureId, why);
  expect(gamesOf(m), "nobody pressed, so no game was made").toHaveLength(1);
  // Back in their rooms, they read the same.
  m.home = await openRoom(browser, guests, board, board.home, DESKTOP, "over");
  m.away = await openRoom(browser, guests, board, board.away, PHONE, "over");
  await expectRoomsWait(m, uiEn["externalPlay.extra.noneReady"]!);
  const spectator = await watch(browser, r, board);
  await expectPublicHold(spectator, uiEn["externalPlay.extra.noneReady"]!);
  await shoot(m.home, "2a-room-held");
  await shoot(page, "2b-match-day-asks");
  await shoot(spectator, "2c-public-held");

  const winner = board.away;
  await pick(page, m, winner);
  await expectLastGame(page, uiEn["matchDay.extra.nobodyReady"]!);
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! }, ["draw"]);
  await expectPublicResult(spectator, fill("externalPlay.watch.result.won", { name: winner.name }), organiserChose(winner));
  await shoot(m.away, "2d-room-winner");
  await shoot(m.home, "2e-room-loser");
  await shoot(page, "2f-match-day-decided");
  await shoot(spectator, "2g-public-decided");
});

test("3. both extra games are drawn too: the organiser picks who wins", async ({ page, request, browser }) => {
  test.setTimeout(budget(30) + 2 * LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Ivan Irwin", "Julia Jones", "Karim Khan", "Laura Lane"]);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await drawnMatch(browser, board);
  const spectator = await watch(browser, r, board);

  await expectExtraCard(m);
  const first = await bothReady(m);
  expect(first, "the first extra game is 5+3").toMatchObject(FIVE_THREE);
  await drawGame(m, first);

  await expectExtraCard(m, "externalPlay.extra.titleAgain");
  await shoot(m.home, "3a-room-one-more-game");
  const second = await bothReady(m);
  expect(second, "the second is 3+2, with the first one's colours swapped").toMatchObject({ ...THREE_TWO, white: first.black, black: first.white });
  for (const p of [m.home, m.away]) await expect(p.getByTestId("room-extra-playing")).toContainText(fill("externalPlay.extra.playing", { n: 2, total: 2 }));
  await drawGame(m, second);

  const why = uiEn["externalPlay.extra.allDrawn"]!;
  await expectRoomsWait(m, why);
  await expectAsked(page, r, board.fixtureId, uiEn["matchDay.extra.allDrawn"]!);
  await expect(page.getByTestId("md-tiebreak-game"), "Match Day lists the three games").toHaveCount(3);
  await expectPublicHold(spectator, why);
  expect(gamesOf(m), "three drawn games, and no fourth").toHaveLength(3);
  await shoot(m.home, "3b-room-held");
  await shoot(page, "3c-match-day-asks");
  await shoot(spectator, "3d-public-held");

  const winner = board.home;
  await pick(page, m, winner);
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! }, ["draw", "draw", "draw"]);
  await expectPublicResult(spectator, fill("externalPlay.watch.result.won", { name: winner.name }), organiserChose(winner));
  await expect(spectator.getByTestId("watch-games").locator("li")).toHaveCount(3);
  expect(gamesOf(m), "still three").toHaveLength(3);
  await shoot(m.home, "3e-room-winner");
  await shoot(m.away, "3f-room-loser");
  await shoot(page, "3g-match-day-decided");
  await shoot(spectator, "3h-public-decided");
});

test("4. the organiser stops an extra game that is being played and picks who wins: the game is ended at Lichess", async ({ page, request, browser }) => {
  test.setTimeout(budget(20) + LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Maria Moss", "Nils North", "Olga Olsen", "Peter Price"]);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await drawnMatch(browser, board);
  const spectator = await watch(browser, r, board);
  await expectExtraCard(m);
  const extra = await bothReady(m);
  await playOpening(m, extra);
  expect(lichess.game(extra.id)?.status, "the extra game is being played").toBe("started");

  await openBoardPanel(page, r, board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "live");
  await page.getByTestId("arbiter-decision").getByRole("button", { name: uiEn["matchDay.extra.stop"]!, exact: true }).click();
  await expect(page.getByTestId("arbiter-settle"), "it says the game will be ended").toContainText(uiEn["matchDay.extra.stopPlaying"]!);
  await shoot(m.home, "4a-room-playing");
  await shoot(page, "4b-match-day-stop-open");

  const winner = board.away;
  await pick(page, m, winner);
  await expectLastGame(page, uiEn["externalPlay.watch.result.noResult"]!);
  await expect
    .poll(() => lichess.game(extra.id), { timeout: 30_000, message: "the Lichess game is over, for the player the organiser picked" })
    .toMatchObject({ status: "resign", winner: extra.white === winner.lichessId ? "white" : "black" });
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! }, ["draw", "stopped"]);
  await expectPublicResult(spectator, fill("externalPlay.watch.result.won", { name: winner.name }), organiserChose(winner));
  expect(gamesOf(m), "nothing is made after the stop").toHaveLength(2);
  await shoot(m.away, "4c-room-winner");
  await shoot(m.home, "4d-room-loser");
  await shoot(page, "4e-match-day-decided");
  await shoot(spectator, "4f-public-decided");
});

test("5. one extra game: a win decides the match, and a draw goes to the organiser with no second game", async ({ page, request, browser }) => {
  test.setTimeout(budget(40) + 3 * LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Rita Reed", "Simon Stone", "Tessa Todd", "Umar Upton"]);

  // The organiser picks it on the stage's card, before the round opens.
  await page.goto(r.fixturesTab);
  await waitForDivisionBody(page);
  await dismissCookieBanner(page);
  const card = page.getByTestId(`stage-format-row-${r.stageId}`);
  const summary = card.getByTestId("stage-format-summary");
  await expect(summary, "a new knockout has two").toContainText(uiEn["stages.extraGames.two"]!, { timeout: 30_000 });
  await page.getByTestId("stage-tool-format").first().click();
  const option = page.locator('[data-testid="stage-rule-field-extraGames"] label[data-extra-games-option="one"]');
  await option.click();
  await expect(option.locator("input")).toBeChecked();
  await shoot(page, "5a-stage-setting");
  await page.getByTestId("stage-format-save").click();
  await expect(summary).toContainText(`${uiEn["stages.extraGames.label"]!} (${uiEn["stages.extraGames.one"]!})`, { timeout: 30_000 });
  await openFirstRound(request, r);

  // ── the first semi-final: the extra game is won ────────────────────────────────────────────────────────────────────────
  const [a, b] = [r.boards[0]!, r.boards[1]!];
  const won = await drawnMatch(browser, a);
  await expectExtraCard(won);
  for (const p of [won.home, won.away]) await expect(p.getByTestId("room-extra-card")).toContainText(fill("externalPlay.extra.clock", { clock: "3+2" }));
  await shoot(won.home, "5b-room-one-game-card");
  const decider = await bothReady(won);
  expect(decider, "the only extra game is 3+2").toMatchObject(THREE_TWO);
  for (const p of [won.home, won.away]) await expect(p.getByTestId("room-extra-playing")).toContainText(fill("externalPlay.extra.playing", { n: 1, total: 1 }));
  const { winner, loser } = await whiteResigns(won, decider);
  await expectRooms(won, winner, { won: uiEn["externalPlay.extra.won"]!, lost: fill("externalPlay.extra.lost", { name: firstName(winner) }) }, ["draw", "won"]);
  await expectWonBy(request, won, winner, ["boardgame.result", "boardgame.tiebreak"]);
  const wonPublic = await watch(browser, r, a);
  const said = fill("externalPlay.watch.extra.won", { name: winner.name });
  await expectPublicResult(wonPublic, said, fillPublic("matchCentre.result.tiebreak.online", { winner: winner.name }));
  await expectClearOfDivider(wonPublic);
  await openBoardPanel(page, r, a.fixtureId);
  await expectMatchDayResult(page, a.fixtureId, said);
  await shoot(pageOf(won, winner), "5c-room-winner");
  await shoot(pageOf(won, loser), "5d-room-loser");
  await shoot(page, "5e-match-day-decided");
  await shoot(wonPublic, "5f-public-decided");

  // ── the second: the extra game is drawn ────────────────────────────────────────────────────────────────────────────────
  const drawn = await drawnMatch(browser, b);
  const spectator = await watch(browser, r, b);
  await expectExtraCard(drawn);
  const only = await bothReady(drawn);
  expect(only).toMatchObject(THREE_TWO);
  await drawGame(drawn, only);
  const why = uiEn["externalPlay.extra.allDrawn"]!;
  await expectRoomsWait(drawn, why);
  await expectAsked(page, r, b.fixtureId, uiEn["matchDay.extra.allDrawn"]!);
  await expectPublicHold(spectator, why);
  expect((await bridgeRow(b.fixtureId))?.game_no, "the match is still on its second game: no third is waited for").toBe(2);
  expect(gamesOf(drawn), "and none was made").toHaveLength(2);
  await shoot(drawn.home, "5g-room-held");
  await shoot(page, "5h-match-day-asks");
  await shoot(spectator, "5i-public-held");
  await pick(page, drawn, b.home);
  await expectWonBy(request, drawn, b.home, ["boardgame.result", "core.settle"]);
  await expectRooms(drawn, b.home, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! }, ["draw", "draw"]);
  await expectPublicResult(spectator, fill("externalPlay.watch.result.won", { name: b.home.name }), organiserChose(b.home));
});

test("6. no extra games: a draw goes straight to the organiser, and nobody is asked to play on", async ({ page, request, browser }) => {
  test.setTimeout(budget(16) + 2 * LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Vera Vance", "Willem West", "Yara Young", "Zeno Zane"]);
  const set = await apiJson(request, `/api/v1/stages/${r.stageId}/rules`, "PUT", { extraGames: "none" });
  expect(set.status, `the setting: ${JSON.stringify(set.error)}`).toBeLessThan(300);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await drawnMatch(browser, board);
  const spectator = await watch(browser, r, board);

  await expectAsked(page, r, board.fixtureId, uiEn["externalPlay.reason.tiebreakOwed"]!);
  await expect(page.getByTestId("md-board-tiebreak"), "Match Day shows no extra games").toHaveCount(0);
  for (const p of [m.home, m.away]) await expect(screen(p)).toHaveAttribute("data-screen", "over", { timeout: ROOM_LEARNS_MS });
  await expectRoomsWait(m, uiEn["externalPlay.watch.hold.tiebreakBody"]!);
  await expectPublicHold(spectator, uiEn["externalPlay.watch.hold.tiebreakBody"]!);
  await expect(spectator.getByTestId("watch-hold")).toContainText(uiEn["externalPlay.watch.hold.tiebreakTitle"]!);
  expect((await bridgeRow(board.fixtureId))?.game_no, "the match never left its main game").toBe(1);
  expect(gamesOf(m)).toHaveLength(1);
  await shoot(m.home, "6a-room-held");
  await shoot(page, "6b-match-day-asks");
  await shoot(spectator, "6c-public-held");

  const winner = board.away;
  await page.getByTestId("arbiter-decision").getByRole("button", { name: uiEn["arbiter.decide.settle"]!, exact: true }).click();
  await pick(page, m, winner);
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.throughMe"]!, lost: fill("externalPlay.room.over.throughOpponent", { name: firstName(winner) }) }, null);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "finished", { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-result")).toContainText(winner.name);
  await expect(spectator.getByTestId("mc-status-line")).toHaveText(organiserChose(winner), { timeout: LIVE_UPDATE_BUDGET_MS });
  expect(gamesOf(m), "one game, start to end").toHaveLength(1);
  await shoot(m.away, "6d-room-winner");
  await shoot(m.home, "6e-room-loser");
  await shoot(page, "6f-match-day-decided");
  await shoot(spectator, "6g-public-decided");
});

test("7. the organiser settles the main game as a draw: the players go on with an extra game", async ({ page, request, browser }) => {
  test.setTimeout(budget(18) + LIVE_UPDATE_BUDGET_MS + SHOTS_MS);
  const r = await knockout(request, ["Alma Abbot", "Bruno Beck", "Cleo Crane", "Dario Drew"]);
  await openFirstRound(request, r);
  const board = r.boards[0]!;
  const m = await startMatch(browser, guests, lichess, board);
  const spectator = await watch(browser, r, board);
  const main = gamesOf(m)[0]!;
  await playOpening(m, main);

  await openBoardPanel(page, r, board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "live");
  await page.getByTestId("arbiter-decision").getByRole("button", { name: uiEn["arbiter.decide.settle"]!, exact: true }).click();
  await expect(page.getByTestId("arbiter-settle"), "a draw here means an extra game, and it says so").toContainText(uiEn["matchDay.extra.drawBody"]!);
  await shoot(page, "7a-match-day-settle-open");
  await page.getByTestId("arbiter-settle").getByRole("button", { name: uiEn["externalPlay.resolve.draw"]!, exact: true }).click();
  await expect(page.getByTestId("arbiter-decision")).toContainText(uiEn["arbiter.notice.nextGame"]!, { timeout: 30_000 });
  await expect(focus(page)).toHaveAttribute("data-state", "tie_break", { timeout: 30_000 });

  // The players' rooms move on to the extra game, and the main one is over at Lichess, drawn.
  await expectExtraCard(m);
  await expect.poll(() => lichess.game(main.id)?.status, { timeout: 30_000 }).toBe("draw");
  expect(gamesOf(m), "no game before both are ready").toHaveLength(1);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "waiting", { timeout: LIVE_UPDATE_BUDGET_MS });
  expect(await nextEntrants(board.fixtureId), "the match is not decided: nobody is in the final").toEqual([null, null]);
  await shoot(m.home, "7b-room-extra-card");
  await shoot(page, "7c-match-day-tie-break");
  await shoot(spectator, "7d-public-waiting");

  // And it is a real one: both press, it is made at 5+3 with the colours swapped, and its winner wins the match.
  const extra = await bothReady(m);
  expect(extra).toMatchObject({ ...FIVE_THREE, white: main.black, black: main.white });
  const { winner } = await whiteResigns(m, extra);
  expect(winner, "White of the main game").toBe(playerOf(m, main, "white"));
  await expectWonBy(request, m, winner, ["boardgame.result", "boardgame.tiebreak"]);
  await expectPublicResult(spectator, fill("externalPlay.watch.extra.won", { name: winner.name }), fillPublic("matchCentre.result.tiebreak.online", { winner: winner.name }));
});
