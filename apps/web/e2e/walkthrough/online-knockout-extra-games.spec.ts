/**
 * Extra games after a drawn online knockout game, end to end (design 2026-12-22): one story, in order.
 *
 * The organiser makes a four-player online knockout in the division builder and changes nothing about extra games, so what is played is
 * what every new online knockout gets: two games, 5+3 and then 3+2. The first semi-final is drawn by agreement on the board. Both players
 * read that a game follows, one of them on a phone, and press "I'm ready"; the 5+3 game appears in the same room with the colours
 * swapped; White resigns it; the public page says who won the tie-break, and that player is in the final.
 *
 * Lichess is the LOCAL fixture server this file starts (e2e/lichess-fixture-server.ts, port 4321), and the SERVER UNDER TEST must
 * already point at it (LICHESS_BASE_URL; docs/runbooks/e2e-local.md). The runner and the server share LICHESS_TOKEN_KEK and AUTH_SECRET:
 * the players' tokens are sealed and their room links minted here. chess-external-play.spec.ts starts the same fixture on the same port,
 * so the second of the two waits. The camera is off: no video service is reached.
 *
 * Expected values come from the rules (5+3 is 300 s and 3 s), the clock and moves this spec chooses, the dictionary, or the fixture's own
 * record of what it was asked for. Game 1 is played at 10+5, so a second game made on the first one's clock would be seen.
 */
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  apiJson,
  competitionPath,
  expectNoHorizontalScroll,
  forfeitEventCountSql,
  linkLichessBySql,
  linkPersonToUserBySql,
  matchRoomPathBySql,
  pickBuilderSport,
  TAG,
  waitForDivisionBody,
  withDb,
} from "../helpers";
import { boardPainted, bridgeRow, fill, payThroughPayDoor, playScopes, seedUser, tapMove, uiEn, type RoundBoard, type RoundPlayer } from "../match-room-kit";
import {
  LICHESS_FIXTURE_PORT,
  LICHESS_FIXTURE_URL,
  LICHESS_PORT_WAIT_MS,
  startLichessFixtureServer,
  type Colour,
  type LichessFixtureGame,
  type LichessFixtureServer,
} from "../lichess-fixture-server";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { LIVE_UPDATE_BUDGET_MS, publicFixturePath } from "../spectator-public-helpers";
import { LICHESS_TIMEOUT_MS } from "../../src/server/external-play/window";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "../../src/lib/consent";

test.describe.configure({ mode: "serial" });

const DESKTOP = 1280;
const PHONE = 320;

/** The division's clock, picked in the builder. */
const MAIN = { key: "10+5", limitSeconds: 600, incrementSeconds: 5 } as const;
/** The first extra game's, from the feature's rules: five minutes and three seconds a move. */
const EXTRA = { label: "5+3", limitSeconds: 300, incrementSeconds: 3 } as const;
/** One move each: enough for a draw offer and for a resignation to count as one (under two, Lichess aborts the game). */
const OPENING = ["e2e4", "e7e5"] as const;

/** The room's poll cadences, read from its source (a client module the runner cannot import), so the budgets below move with them. */
const USE_ROOM = readFileSync(fileURLToPath(new URL("../../src/components/public-site/match-room/use-room.ts", import.meta.url)), "utf8");
const constant = (name: string): number => {
  const m = new RegExp(`export const ${name} = ([\\d_]+);`).exec(USE_ROOM);
  if (!m) throw new Error(`use-room.ts no longer exports ${name} as a literal`);
  return Number(m[1]!.replace(/_/g, ""));
};
const LIVE_POLL_MS = constant("LIVE_POLL_MS");
const IDLE_POLL_MS = constant("IDLE_POLL_MS");
/** The longest a room takes to learn what happened elsewhere: one idle poll, and the read itself. */
const ROOM_LEARNS_MS = IDLE_POLL_MS + 10_000;
/** A scripted action is a trip through our server that may wait out a Lichess call; the other page learns of it on its next poll. */
const PER_ACTION_MS = LICHESS_TIMEOUT_MS / 2 + LIVE_POLL_MS + 2_000;
const SEED_MS = 60_000;
const NAV_MS = 60_000;
const budget = (actions: number) => Math.max(120_000, SEED_MS + actions * PER_ACTION_MS + 2 * IDLE_POLL_MS);

let lichess: LichessFixtureServer;
const contexts: BrowserContext[] = [];

/** What the first test makes and the two after it play on. */
let semi: RoundBoard;
let publicPath: string;
let home: Page;
let away: Page;
let spectator: Page;
let drawn: LichessFixtureGame;

test.beforeAll(async () => {
  test.setTimeout(LICHESS_PORT_WAIT_MS + 60_000);
  lichess = await startLichessFixtureServer(LICHESS_FIXTURE_PORT, { waitForPortMs: LICHESS_PORT_WAIT_MS });
});
test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  await lichess?.close();
});

/** A browser nobody has signed in to, the cookie notice answered (it would lie over the board's corner and take the tap), and nothing
 *  reachable but the app. */
async function visitor(browser: Browser, width: number): Promise<Page> {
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
}

/** A player's room, on the personal link the invite email carries. */
async function openRoom(browser: Browser, player: RoundPlayer, width: number): Promise<Page> {
  const page = await visitor(browser, width);
  const res = await page.goto(await matchRoomPathBySql(semi.fixtureId, player.personId));
  expect(res?.status(), `${player.name}'s room renders`).toBe(200);
  await expect(screen(page)).toHaveAttribute("data-screen", "checkin", { timeout: 20_000 });
  return page;
}

const screen = (page: Page) => page.getByTestId("match-room");
const firstName = (p: RoundPlayer) => p.name.split(" ")[0]!;
const other = (c: Colour): Colour => (c === "white" ? "black" : "white");
const pageOf = (p: RoundPlayer) => (p === semi.home ? home : away);
/** The games Lichess has between this board's two players, oldest first. */
const gamesOfSemi = () => {
  const ids = [semi.home.lichessId, semi.away.lichessId];
  return lichess.games().filter((g) => ids.includes(g.white) && ids.includes(g.black));
};
const playerOf = (g: LichessFixtureGame, colour: Colour) => (g[colour] === semi.home.lichessId ? semi.home : semi.away);

async function checkIn(page: Page): Promise<void> {
  const seat = `/api/v1/fixtures/${semi.fixtureId}/external-play/room`;
  const [claimed] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === seat, { timeout: 30_000 }),
    page.getByTestId("room-checkin-cta").click(),
  ]);
  expect(claimed.status(), "the check-in is taken").toBe(200);
}

/** `n` games of this board are at Lichess. None at all has causes a bare count would hide, so the failure names them. */
async function expectGames(n: number): Promise<void> {
  try {
    await expect.poll(() => gamesOfSemi().length, { timeout: 30_000 }).toBe(n);
  } catch (e) {
    const row = await bridgeRow(semi.fixtureId);
    throw new Error(
      `Lichess has ${gamesOfSemi().length} games of this board, not ${n}. If it has none, the SERVER is not pointed at the fixture (LICHESS_BASE_URL=${LICHESS_FIXTURE_URL}) ` +
        `or cannot open the players' tokens (its LICHESS_TOKEN_KEK is not this runner's); see docs/runbooks/e2e-local.md. ` +
        `The board's row: ${JSON.stringify({ status: row?.status, game_no: row?.game_no, last_error: row?.last_error, needs_reason: row?.needs_reason })}\n${(e as Error).message}`,
      { cause: e },
    );
  }
}

/** One move each, tapped on the two players' own boards, and at Lichess as played. */
async function playOpening(game: LichessFixtureGame): Promise<void> {
  for (const [i, uci] of OPENING.entries()) {
    const colour: Colour = i % 2 === 0 ? "white" : "black";
    const mover = pageOf(playerOf(game, colour));
    const board = mover.getByTestId("room-board");
    await expect(board, `${colour} sees ${i} moves`).toHaveAttribute("data-ply", String(i), { timeout: ROOM_LEARNS_MS });
    await board.scrollIntoViewIfNeeded();
    await boardPainted(mover);
    await tapMove(mover, uci, colour);
    await expect.poll(() => lichess.game(game.id)?.movesUci ?? [], { timeout: LICHESS_TIMEOUT_MS }).toEqual(OPENING.slice(0, i + 1));
  }
}

/** The knockout, made the way an organiser makes one: four steps of the division builder. */
async function buildKnockout(page: Page, request: APIRequestContext, competitionId: string): Promise<{ divisionId: string; stageId: string }> {
  const name = `Knockout ${TAG}`;
  const builder = page.getByTestId("division-builder");
  const next = () => page.getByTestId("division-builder-next").click();
  await page.goto(await competitionPath(request, competitionId, "/d/new"), { waitUntil: "load" });
  await dismissCookieBanner(page);
  await page.getByTestId("division-builder-name").fill(name);
  await pickBuilderSport(page, "boardgame:online");

  await next();
  await expect(builder).toHaveAttribute("data-step", "format");
  const showAll = page.getByTestId("division-builder-show-all");
  if ((await showAll.getAttribute("aria-expanded")) !== "true") await showAll.click();
  const knockout = page.locator('label[data-template="knockout"]');
  await knockout.click();
  await expect(knockout.locator("input")).toBeChecked();

  await next();
  await expect(builder).toHaveAttribute("data-step", "rules");
  await page.getByTestId("division-time-control").selectOption(MAIN.key);
  await page.getByTestId("division-builder-camera").selectOption("off");

  await next();
  await expect(builder).toHaveAttribute("data-step", "review");
  await page.getByTestId("division-builder-create").click();
  await page.waitForURL(/\/d\/(?!new(?:$|[/?]))[^/?]+\?tab=fixtures$/, { timeout: NAV_MS });
  return withDb(async (sql) => {
    const rows = await sql<{ division_id: string; stage_id: string; kind: string; extra: string | null }[]>`
      select d.id as division_id, s.id as stage_id, s.kind, s.config->>'extraGames' as extra
        from divisions d join stages s on s.division_id = d.id
       where d.competition_id = ${competitionId} and d.name = ${name}`;
    expect(rows.map((r) => ({ kind: r.kind, extra: r.extra })), "one stage, a knockout, with two extra games nobody asked for").toEqual([{ kind: "knockout", extra: "two" }]);
    return { divisionId: rows[0]!.division_id, stageId: rows[0]!.stage_id };
  });
}

/** Four people with a linked Lichess account the server can play for, entered in seed order. */
async function enterPlayers(request: APIRequestContext, divisionId: string, names: string[]): Promise<Map<string, RoundPlayer>> {
  const people: Omit<RoundPlayer, "entrantId">[] = [];
  for (const [i, name] of names.entries()) {
    const { userId, email } = await seedUser(name);
    const person = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: name, consent: { public_name: true } });
    expect(person.status, `person ${name}: ${JSON.stringify(person.error)}`).toBeLessThan(300);
    await linkPersonToUserBySql(person.data!.id, userId);
    // Lichess ids are lower case.
    const lichessId = `e2e-extra-${TAG}-${i}`;
    const lichessToken = `lio_e2e_${lichessId}`;
    await linkLichessBySql(userId, lichessId, lichessToken, playScopes());
    lichess.registerToken(lichessToken, lichessId);
    people.push({ name, personId: person.data!.id, lichessId, userId, email, lichessToken });
  }
  const made = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    people.map((p, i) => ({ kind: "individual", display_name: p.name, seed: i + 1, members: [{ person_id: p.personId }] })),
  );
  expect(made.status, `entrants: ${JSON.stringify(made.error)}`).toBeLessThan(300);
  return new Map(made.data!.map((e, i) => [e.id, { ...people[i]!, entrantId: e.id }]));
}

async function mustPost(request: APIRequestContext, path: string, body: unknown = {}): Promise<void> {
  const res = await apiJson(request, path, "POST", body);
  expect(res.status, `POST ${path}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

test("the organiser makes a four-player online knockout, and it has two extra games without being asked", async ({ page, request }) => {
  // The builder's four steps and the page it lands on, on top of the seed and the API calls.
  test.setTimeout(budget(8) + NAV_MS);
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", {
    name: `Extra games ${TAG}`,
    ends_on: "2030-12-31",
    visibility: "public",
  });
  expect(comp.status, `competition: ${JSON.stringify(comp.error)}`).toBeLessThan(300);
  const { divisionId, stageId } = await buildKnockout(page, request, comp.data!.id);

  // The stage's card says it, on the page the builder lands on.
  await waitForDivisionBody(page);
  await expect(page.getByTestId(`stage-format-row-${stageId}`).getByTestId("stage-format-summary")).toContainText(
    `${uiEn["stages.extraGames.label"]!} (${uiEn["stages.extraGames.two"]!})`,
    { timeout: 30_000 },
  );

  const byEntrant = await enterPlayers(request, divisionId, [`Nora First ${TAG}`, `Pavel Second ${TAG}`, `Quinn Third ${TAG}`, `Rosa Fourth ${TAG}`]);
  await payThroughPayDoor(request, divisionId);
  await mustPost(request, `/api/v1/stages/${stageId}/generate`);
  await mustPost(request, `/api/v1/divisions/${divisionId}/start`);
  await mustPost(request, `/api/v1/stages/${stageId}/open-round`, { roundNo: 1 });

  const { boards, slugs } = await withDb(async (sql) => {
    const boards = await sql<{ id: string; home: string; away: string }[]>`
      select id, home_entrant_id as home, away_entrant_id as away from fixtures
       where stage_id = ${stageId} and round_no = 1 order by seq_in_round`;
    const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
      select o.slug as org, c.slug as comp, d.slug as div
        from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id where d.id = ${divisionId}`;
    return { boards: [...boards], slugs: slugs! };
  });
  expect(boards, "four players, two semi-finals").toHaveLength(2);
  const first = boards[0]!;
  semi = { fixtureId: first.id, home: byEntrant.get(first.home)!, away: byEntrant.get(first.away)! };
  publicPath = publicFixturePath(slugs.org, slugs.comp, slugs.div, first.id);
});

test("the semi-final is drawn: both players are told a game follows, press I'm ready, and play 5+3 with the colours swapped", async ({ browser }) => {
  test.setTimeout(budget(12));
  home = await openRoom(browser, semi.home, DESKTOP);
  away = await openRoom(browser, semi.away, PHONE);
  await checkIn(home);
  await checkIn(away);
  await expectGames(1);
  for (const p of [home, away]) await expect(screen(p)).toHaveAttribute("data-screen", "live", { timeout: ROOM_LEARNS_MS });
  const game1 = gamesOfSemi()[0]!;
  expect(game1, "game 1 is on the division's clock").toMatchObject({ limitSeconds: MAIN.limitSeconds, incrementSeconds: MAIN.incrementSeconds });

  // ── a draw, agreed on the board ────────────────────────────────────────────────────────────────────────────────────────
  await playOpening(game1);
  const offers = pageOf(playerOf(game1, "white"));
  const accepts = pageOf(playerOf(game1, "black"));
  await expect(offers.getByTestId("room-board")).toHaveAttribute("data-ply", String(OPENING.length), { timeout: ROOM_LEARNS_MS });
  await expect(offers.getByTestId("room-draw")).toHaveText(uiEn["externalPlay.room.offerDraw"]!);
  await offers.getByTestId("room-draw").click();
  await accepts.getByTestId("room-draw-accept").click({ timeout: ROOM_LEARNS_MS });
  await expect.poll(() => lichess.game(game1.id)?.status, { timeout: LICHESS_TIMEOUT_MS }).toBe("draw");
  drawn = lichess.game(game1.id)!;

  // ── between the games: the same room, no new check-in ──────────────────────────────────────────────────────────────────
  for (const player of [semi.home, semi.away]) {
    const p = pageOf(player);
    await expect(screen(p), `${player.name} stays in the room for the extra game`).toHaveAttribute("data-screen", "extraGame", { timeout: ROOM_LEARNS_MS });
    const card = p.getByTestId("room-extra-card");
    await expect(card).toContainText(uiEn["externalPlay.extra.title"]!);
    await expect(card).toContainText(fill("externalPlay.extra.clock", { clock: EXTRA.label }));
    // Who had White in game 1 has Black now.
    await expect(card).toContainText(uiEn[playerOf(drawn, "white") === player ? "externalPlay.extra.black" : "externalPlay.extra.white"]!);
    await expect(p.getByRole("button", { name: uiEn["externalPlay.extra.ready"]!, exact: true })).toBeVisible();
    await expect(p.getByTestId("room-extra-countdown")).toHaveText(/^[0-5]:[0-5]\d$/);
  }
  expect((await bridgeRow(semi.fixtureId))?.game_no, "the board waits for the second game").toBe(2);
  expect(gamesOfSemi(), "no game is made before both are ready").toHaveLength(1);

  // On the phone the card is the first thing on the page: above the board, its button in view without scrolling.
  await away.evaluate(() => window.scrollTo(0, 0));
  await expect(away.getByTestId("room-extra-ready")).toBeInViewport({ ratio: 1 });
  const card = (await away.getByTestId("room-extra-card").boundingBox())!;
  const board = (await away.getByTestId("room-board").boundingBox())!;
  expect(card.y + card.height, "the card is above the drawn game's board").toBeLessThanOrEqual(board.y);
  await expectNoHorizontalScroll(away);

  // Anybody watching reads that the match goes on.
  spectator = await visitor(browser, DESKTOP);
  expect((await spectator.goto(publicPath))?.status(), "the public page renders").toBe(200);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "waiting", { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-panel")).toContainText(uiEn["externalPlay.watch.extra.waiting"]!);

  // ── both press ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await home.getByTestId("room-extra-ready").click();
  await expect(home.getByTestId("room-extra-card")).toHaveAttribute("data-ready", "true", { timeout: ROOM_LEARNS_MS });
  await expect(away.getByTestId("room-extra-opponent"), "the other player sees it").toHaveAttribute("data-ready", "true", { timeout: ROOM_LEARNS_MS });
  expect(gamesOfSemi(), "one press makes no game").toHaveLength(1);
  await away.getByTestId("room-extra-ready").click();

  await expectGames(2);
  for (const p of [home, away]) {
    await expect(screen(p)).toHaveAttribute("data-screen", "live", { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-extra-playing")).toContainText(fill("externalPlay.extra.playing", { n: 1, total: 2 }));
  }
  expect(gamesOfSemi().at(-1), "5+3, the colours swapped").toMatchObject({
    limitSeconds: EXTRA.limitSeconds,
    incrementSeconds: EXTRA.incrementSeconds,
    white: drawn.black,
    black: drawn.white,
  });
});

test("White resigns the extra game: the other player wins the tie-break, on the public page too, and is in the final", async ({ request }) => {
  test.setTimeout(budget(6) + LIVE_UPDATE_BUDGET_MS);
  const game2 = gamesOfSemi().at(-1)!;
  await playOpening(game2);
  const loser = playerOf(game2, "white");
  const winner = playerOf(game2, other("white"));
  const resigns = pageOf(loser);
  await expect(resigns.getByTestId("room-board")).toHaveAttribute("data-ply", String(OPENING.length), { timeout: ROOM_LEARNS_MS });
  await resigns.getByTestId("room-resign").click();
  await resigns.getByTestId("room-resign-confirm-confirm").click();
  await expect.poll(() => lichess.game(game2.id), { timeout: LICHESS_TIMEOUT_MS }).toMatchObject({ status: "resign", winner: "black" });

  // The match is decided on the board, for the winner of the extra game, and nobody is written as absent.
  const state = async () => (await apiJson<{ status: string; outcome: unknown }>(request, `/api/v1/fixtures/${semi.fixtureId}/state`)).data;
  await expect.poll(async () => (await state())?.status, { timeout: 30_000 }).toBe("decided");
  expect((await state())?.outcome).toMatchObject({ kind: "win", winner: winner.entrantId });
  expect(await forfeitEventCountSql(semi.fixtureId), "a resignation is not a forfeit").toBe(0);

  // Both players read who won the tie-break, and the two games it took.
  for (const [player, headline, games] of [
    [winner, uiEn["externalPlay.extra.won"]!, ["draw", "won"]],
    [loser, fill("externalPlay.extra.lost", { name: firstName(winner) }), ["draw", "lost"]],
  ] as const) {
    const p = pageOf(player);
    await expect(screen(p)).toHaveAttribute("data-screen", "over", { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-result"), `what ${player.name} reads`).toContainText(headline, { timeout: ROOM_LEARNS_MS });
    await expect
      .poll(() => p.getByTestId("room-extra-games").locator("li").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-outcome"))))
      .toEqual(games);
  }
  await expectNoHorizontalScroll(away);

  // The public page, open since the draw, says who won it.
  await expect(spectator.getByTestId("watch-tiebreak-line")).toHaveText(fill("externalPlay.watch.extra.won", { name: winner.name }), { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "finished");
  await expect(spectator.getByTestId("watch-games").locator("li")).toHaveCount(2);

  // And the bracket has moved on.
  const finalEntrants = await withDb(async (sql) => {
    const [f] = await sql<{ home: string | null; away: string | null }[]>`
      select n.home_entrant_id as home, n.away_entrant_id as away
        from fixtures s join fixtures n on n.id = s.winner_to_fixture where s.id = ${semi.fixtureId}`;
    if (!f) throw new Error("the semi-final feeds no final");
    return [f.home, f.away];
  });
  expect(finalEntrants, "the winner is in the final").toContain(winner.entrantId);
});
