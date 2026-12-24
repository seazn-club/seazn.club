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
 * the players' tokens are sealed and their room links minted here. chess-external-play.spec.ts and
 * online-knockout-tiebreak-outcomes.spec.ts start the same fixture on the same port, so they take turns. The camera is off: no video
 * service is reached.
 *
 * Expected values come from the rules (5+3 is 300 s and 3 s), the clock and moves this spec chooses, the dictionary, or the fixture's own
 * record of what it was asked for. Game 1 is played at 10+5, so a second game made on the first one's clock would be seen.
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  apiJson,
  competitionPath,
  expectNoHorizontalScroll,
  forfeitEventCountSql,
  linkLichessBySql,
  linkPersonToUserBySql,
  pickBuilderSport,
  TAG,
  waitForDivisionBody,
  withDb,
} from "../helpers";
import { bridgeRow, fill, payThroughPayDoor, playScopes, seedUser, uiEn, type RoundBoard, type RoundPlayer } from "../match-room-kit";
import {
  LICHESS_FIXTURE_PORT,
  LICHESS_PORT_WAIT_MS,
  startLichessFixtureServer,
  type LichessFixtureGame,
  type LichessFixtureServer,
} from "../lichess-fixture-server";
import {
  bothReady,
  budget,
  DESKTOP,
  drawGame,
  expectExtraCard,
  firstName,
  gamesOf,
  nextEntrants,
  pageOf,
  playerOf,
  players,
  ROOM_LEARNS_MS,
  screen,
  startMatch,
  visitors,
  whiteResigns,
  type Match,
} from "../online-knockout-kit";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { LIVE_UPDATE_BUDGET_MS, publicFixturePath } from "../spectator-public-helpers";

test.describe.configure({ mode: "serial" });

/** The division's clock, picked in the builder. */
const MAIN = { key: "10+5", limitSeconds: 600, incrementSeconds: 5 } as const;
/** The first extra game's, from the feature's rules: five minutes and three seconds a move. */
const EXTRA = { label: "5+3", limitSeconds: 300, incrementSeconds: 3 } as const;
const NAV_MS = 60_000;

let lichess: LichessFixtureServer;
const guests = visitors();

/** What the first test makes and the two after it play on. */
let semi: RoundBoard;
let publicPath: string;
let match: Match;
let spectator: Page;
let drawn: LichessFixtureGame;

test.beforeAll(async () => {
  test.setTimeout(LICHESS_PORT_WAIT_MS + 60_000);
  lichess = await startLichessFixtureServer(LICHESS_FIXTURE_PORT, { waitForPortMs: LICHESS_PORT_WAIT_MS });
});
test.afterAll(async () => {
  await guests.closeAll();
  await lichess?.close();
});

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
  match = await startMatch(browser, guests, lichess, semi);
  const game1 = gamesOf(match)[0]!;
  expect(game1, "game 1 is on the division's clock").toMatchObject({ limitSeconds: MAIN.limitSeconds, incrementSeconds: MAIN.incrementSeconds });

  // ── a draw, agreed on the board ────────────────────────────────────────────────────────────────────────────────────────
  drawn = await drawGame(match, game1);

  // ── between the games: the same room, no new check-in ──────────────────────────────────────────────────────────────────
  await expectExtraCard(match);
  for (const player of players(match)) {
    const p = pageOf(match, player);
    const card = p.getByTestId("room-extra-card");
    await expect(card).toContainText(fill("externalPlay.extra.clock", { clock: EXTRA.label }));
    // Who had White in game 1 has Black now.
    await expect(card).toContainText(uiEn[playerOf(match, drawn, "white") === player ? "externalPlay.extra.black" : "externalPlay.extra.white"]!);
    await expect(p.getByTestId("room-extra-countdown")).toHaveText(/^[0-5]:[0-5]\d$/);
  }
  expect((await bridgeRow(semi.fixtureId))?.game_no, "the board waits for the second game").toBe(2);
  expect(gamesOf(match), "no game is made before both are ready").toHaveLength(1);

  // On the phone the card is the first thing on the page: above the board, its button in view without scrolling.
  const { away } = match;
  await away.evaluate(() => window.scrollTo(0, 0));
  await expect(away.getByTestId("room-extra-ready")).toBeInViewport({ ratio: 1 });
  const card = (await away.getByTestId("room-extra-card").boundingBox())!;
  const board = (await away.getByTestId("room-board").boundingBox())!;
  expect(card.y + card.height, "the card is above the drawn game's board").toBeLessThanOrEqual(board.y);
  await expectNoHorizontalScroll(away);

  // Anybody watching reads that the match goes on.
  spectator = await guests.open(browser, DESKTOP);
  expect((await spectator.goto(publicPath))?.status(), "the public page renders").toBe(200);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "waiting", { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-panel")).toContainText(uiEn["externalPlay.watch.extra.waiting"]!);

  // ── both press ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const game2 = await bothReady(match);
  for (const p of [match.home, match.away]) await expect(p.getByTestId("room-extra-playing")).toContainText(fill("externalPlay.extra.playing", { n: 1, total: 2 }));
  expect(game2, "5+3, the colours swapped").toMatchObject({
    limitSeconds: EXTRA.limitSeconds,
    incrementSeconds: EXTRA.incrementSeconds,
    white: drawn.black,
    black: drawn.white,
  });
});

test("White resigns the extra game: the other player wins the tie-break, on the public page too, and is in the final", async ({ request }) => {
  test.setTimeout(budget(6) + LIVE_UPDATE_BUDGET_MS);
  const { winner, loser } = await whiteResigns(match, gamesOf(match).at(-1)!);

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
    const p = pageOf(match, player);
    await expect(screen(p)).toHaveAttribute("data-screen", "over", { timeout: ROOM_LEARNS_MS });
    await expect(p.getByTestId("room-result"), `what ${player.name} reads`).toContainText(headline, { timeout: ROOM_LEARNS_MS });
    await expect
      .poll(() => p.getByTestId("room-extra-games").locator("li").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-outcome"))))
      .toEqual(games);
  }
  await expectNoHorizontalScroll(match.away);

  // The public page, open since the draw, says who won it.
  await expect(spectator.getByTestId("watch-tiebreak-line")).toHaveText(fill("externalPlay.watch.extra.won", { name: winner.name }), { timeout: LIVE_UPDATE_BUDGET_MS });
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "finished");
  await expect(spectator.getByTestId("watch-games").locator("li")).toHaveCount(2);

  // And the bracket has moved on.
  await expect.poll(() => nextEntrants(semi.fixtureId), { timeout: 30_000, message: "the winner is in the final" }).toContain(winner.entrantId);
});
