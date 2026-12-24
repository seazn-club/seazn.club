// The online knockout tie-break (extra games after a draw) against the REAL lichess.org, from a local server, with two real Lichess
// accounts. online-knockout-tiebreak-outcomes.spec.ts plays the same outcomes against a stand-in; what only Lichess can answer is here:
// does it make a 5+3 and a 3+2 game for our challenge, does it end a game the organiser stops, and does it say what the stand-in says.
//
// Four cases, each its own two-player online knockout (the match is the final), one after the other:
//   1. game 1 drawn, both ready, the 5+3 extra game is resigned: its winner wins the match;
//   2. game 1 drawn, one player ready, the time is up: that player wins;
//   3. game 1, the 5+3 and the 3+2 game all drawn: the match is held and the organiser picks;
//   4. the extra game is being played and the organiser stops it and picks: the game is over at Lichess too.
//
// HAND-RUN ONLY (the `probes` project; no CI job selects it), and LOCAL ONLY, the server and the database. Every case makes one to three
// casual games between the two accounts, eight in all. What it does at lichess.org by itself: it reads the two accounts' ongoing games and
// the games of this run, one request at a time, and after a case it ends a game of that case that is still on, by its id. Everything else at
// Lichess is done by the server under test, for what the two players and the organiser press in the browser. After a 429 it waits, and a second one ends the
// run. A red case stops the ones after it (`serial`), so a broken flow does not go on making games.
//
// The server: as docs/runbooks/e2e-local.md step 4 says, but WITHOUT LICHESS_BASE_URL. The runner, from apps/web, with that server's
// DATABASE_URL, AUTH_SECRET and LICHESS_TOKEN_KEK:
//
//   REAL_LICHESS_WHITE_TOKEN_FILE=<file> REAL_LICHESS_WHITE_USER=<name> \
//   REAL_LICHESS_BLACK_TOKEN_FILE=<file> REAL_LICHESS_BLACK_USER=<name> \
//   PLAYWRIGHT_BASE=http://localhost:<port> npx playwright test e2e/auth.setup.ts e2e/probes/real-lichess-tiebreak.spec.ts \
//     --project=setup --project=probes --workers=1
//
// A token file holds one personal token (board:play, challenge:write, challenge:read). The token is read in this process and nowhere
// printed; the database holds it sealed while a case runs, and the links are deleted at the end. SHOTS_DIR=<folder> writes the pictures
// and one `case-<n>.json` a case: the games, what Lichess says of each, and the measured times.
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apiJson, expectNoHorizontalScroll, TAG, withDb } from "../helpers";
import { boardPainted, bridgeRow, fill, seedOnlineRound, tapMove, uiEn, type RoundBoard, type RoundPlayer, type SeededRound } from "../match-room-kit";
import { focus, openBoardPanel } from "../match-day-online-kit";
import { DESKTOP, firstName, OPENING, openRoom, other, PHONE, screen, visitors } from "../online-knockout-kit";
import type { Colour } from "../lichess-fixture-server";
import { publicFixturePath } from "../spectator-public-helpers";

const ENV = ["REAL_LICHESS_WHITE_TOKEN_FILE", "REAL_LICHESS_WHITE_USER", "REAL_LICHESS_BLACK_TOKEN_FILE", "REAL_LICHESS_BLACK_USER"] as const;
const missing = ENV.filter((k) => !process.env[k]);
test.skip(missing.length > 0, `plays real games on lichess.org, by hand only: set ${missing.join(", ")} (see the top of this file)`);

// The organiser is the one `setup` saves. No trace, picture or video by the runner: they would hold room links.
test.use({ storageState: "e2e/.auth/pro.json", trace: "off", screenshot: "off", video: "off", viewport: { width: DESKTOP, height: 900 } });
test.describe.configure({ mode: "serial" });

/** For anything that may be a trip to lichess.org and back on a busy machine. */
const WAIT = 120_000;
const CASE_MS = 20 * 60_000;
const SHOTS_DIR = process.env.SHOTS_DIR ?? "";
const publicEn = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/public.json", import.meta.url)), "utf8")) as Record<string, string>;
const inPublic = (key: string, vars: Record<string, string>) => {
  const raw = publicEn[key];
  if (raw === undefined) throw new Error(`no public en copy for ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`);
};

// The clocks from the rules: the main game is the division's 10+5 (match-room-kit CLOCK), then 5+3, then 3+2.
const CLOCKS = [{ initial: 600, increment: 5 }, { initial: 300, increment: 3 }, { initial: 180, increment: 2 }] as const;

// ─── lichess.org, read by this process ──────────────────────────────────────────────────────────────────────────────────────

type Account = { user: string; token: string };
/** The two accounts, `home` the first of the two players of every match. */
let accounts: { home: Account; away: Account };

const LICHESS = "https://lichess.org";
const GAP_MS = 1_200;
const AFTER_429_MS = 65_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let turn: Promise<unknown> = Promise.resolve();
let throttled = 0;

/** One request at a time, a second apart. The answer's body is never printed whole, and the token never at all. */
function lichess(path: string, o: { token?: string; method?: "GET" | "POST"; accept?: string } = {}): Promise<{ status: number; text: string; scopes: string }> {
  const ask = async () => {
    if (throttled > 1) throw new Error("lichess.org answered 429 twice: the run is over");
    await sleep(GAP_MS);
    const res = await fetch(`${LICHESS}${path}`, {
      method: o.method ?? "GET",
      headers: { Accept: o.accept ?? "application/json", "User-Agent": "e2e-probe/1.0", ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 429) {
      throttled += 1;
      console.log(`lichess.org answered 429 (${throttled}) to ${o.method ?? "GET"} ${path.split("?")[0]}`);
      if (throttled > 1) throw new Error("lichess.org answered 429 twice: the run is over");
      await sleep(AFTER_429_MS);
    }
    return { status: res.status, text: await res.text(), scopes: res.headers.get("x-oauth-scopes") ?? "" };
  };
  const mine = turn.then(ask, ask);
  turn = mine.catch(() => undefined);
  return mine;
}

/** A game as its public export tells it. */
type Export = {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  source?: string;
  status: string;
  winner?: Colour;
  moves?: string;
  clock?: { initial: number; increment: number };
  players: Record<Colour, { user?: { id: string } }>;
};
async function exported(gameId: string): Promise<Export | null> {
  const res = await lichess(`/game/export/${gameId}?clocks=true&pgnInJson=false`);
  if (res.status !== 200) return null;
  return JSON.parse(res.text) as Export;
}
const running = (g: Export) => g.status === "created" || g.status === "started";

/** The ids of an account's ongoing games. */
async function ongoing(a: Account): Promise<{ ids: string[]; scopes: string }> {
  const res = await lichess("/api/account/playing?nb=50", { token: a.token });
  expect(res.status, `lichess.org takes the token of ${a.user}`).toBe(200);
  return { ids: (JSON.parse(res.text) as { nowPlaying: { gameId: string }[] }).nowPlaying.map((g) => g.gameId), scopes: res.scopes };
}

/** The rules a challenge of ours was made with (`noRematch`), or why they cannot be read. */
async function rulesOf(gameId: string): Promise<string> {
  const res = await lichess(`/api/challenge/${gameId}/show`, { token: accounts.home.token });
  if (res.status !== 200) return `HTTP ${res.status}`;
  const c = JSON.parse(res.text) as { rules?: string[]; challenge?: { rules?: string[] } };
  return JSON.stringify(c.rules ?? c.challenge?.rules ?? null);
}

/** Every game between the two accounts that began since `since`, oldest first: that is this case's games and nothing else. */
async function gamesSince(since: number): Promise<string[]> {
  const q = new URLSearchParams({ vs: accounts.away.user, since: String(since), moves: "false", ongoing: "true", sort: "dateAsc" });
  const res = await lichess(`/api/games/user/${accounts.home.user}?${q}`, { accept: "application/x-ndjson" });
  expect(res.status, "the list of games between the two").toBe(200);
  return res.text.split("\n").filter((l) => l.trim() !== "").map((l) => (JSON.parse(l) as { id: string }).id);
}

// ─── our side ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The games the server has on file for a match, oldest first. */
const onFile = (fixtureId: string) =>
  withDb(
    (sql) => sql<{ no: number; id: string }[]>`
      select game_no as no, game_id as id from fixture_external_games where fixture_id = ${fixtureId}
      union select game_no, challenge_id from fixture_external_play where fixture_id = ${fixtureId} and challenge_id is not null
      order by no`,
  );

/** One Lichess account belongs to one Seazn user (V451), and each case seeds its own two: the last case's give theirs back, with the token. */
async function unlinkAccounts(): Promise<void> {
  await withDb((sql) => sql`delete from user_external_accounts where provider = 'lichess' and external_user_id in ${sql([accounts.home.user, accounts.away.user])}`);
}

type Record_ = { games: ({ no: number } & Partial<Export> & { rules?: string })[]; seconds: Record<string, number>; notes: string[] };
type Match = { no: number; since: number; r: SeededRound; board: RoundBoard; home: Page; away: Page; record: Record_ };
/** The case that runs now, for the clean-up after it. */
let now: Match | null = null;

const players = (m: Match): [RoundPlayer, RoundPlayer] => [m.board.home, m.board.away];
const pageOf = (m: Match, p: RoundPlayer) => (p === m.board.home ? m.home : m.away);
const note = (m: Match, line: string) => {
  if (m.record.notes.includes(line)) return;
  m.record.notes.push(line);
  console.log(`case ${m.no}: ${line}`);
};
const timed = (m: Match, what: string, from: number) => {
  m.record.seconds[what] = Math.round((Date.now() - from) / 100) / 10;
  console.log(`case ${m.no}: ${what}: ${m.record.seconds[what]} s`);
};

const guests = visitors();

test.beforeAll(async () => {
  test.setTimeout(5 * 60_000);
  const local = (raw: string | undefined) => ["localhost", "127.0.0.1"].includes(new URL(raw ?? "http://unset").hostname);
  expect(local(process.env.PLAYWRIGHT_BASE) && local(process.env.DATABASE_URL), "a local server and a local database").toBe(true);
  const account = (who: "WHITE" | "BLACK"): Account => ({
    user: process.env[`REAL_LICHESS_${who}_USER`]!.toLowerCase(),
    token: readFileSync(process.env[`REAL_LICHESS_${who}_TOKEN_FILE`]!, "utf8").trim(),
  });
  accounts = { home: account("WHITE"), away: account("BLACK") };
  for (const a of [accounts.home, accounts.away]) {
    const o = await ongoing(a);
    expect(o.ids, `${a.user} is playing nothing: this run must not touch a game it did not make`).toEqual([]);
    for (const scope of ["board:play", "challenge:write", "challenge:read"]) expect(o.scopes.split(","), `the token of ${a.user}`).toContain(scope);
  }
});

test.afterEach(async () => {
  test.setTimeout(CASE_MS + 5 * 60_000);
  await guests.closeAll();
  const m = now;
  now = null;
  if (!m) return;
  // Nothing of this case is left on at Lichess, whatever happened to it.
  for (const g of await onFile(m.board.fixtureId)) {
    let last = await exported(g.id);
    if (last && running(last)) {
      const plies = (last.moves ?? "").split(" ").filter(Boolean).length;
      const end = plies < 2 ? "abort" : "resign";
      note(m, `game ${g.id} was still on: ${end}`);
      await lichess(`/api/board/game/${g.id}/${end}`, { method: "POST", token: accounts.home.token });
      last = await exported(g.id);
    }
    console.log(`case ${m.no}: game ${g.no} ${LICHESS}/${g.id}: ${last ? `${last.status}, winner ${last.winner ?? "none"}` : "no export"}`);
    if (last) expect(running(last), `game ${g.id} is over at Lichess`).toBe(false);
  }
  for (const a of [accounts.home, accounts.away]) expect((await ongoing(a)).ids, `${a.user} is left with no game`).toEqual([]);
  if (SHOTS_DIR) writeFileSync(join(SHOTS_DIR, `case-${m.no}.json`), JSON.stringify(m.record, null, 1));
});
test.afterAll(async () => {
  if (accounts) await unlinkAccounts();
});

/** A paid two-player online knockout with the round open, and both players in their rooms, checked in, with game 1 on screen. */
async function startCase(no: number, names: [string, string], request: APIRequestContext, browser: Browser): Promise<Match> {
  await unlinkAccounts();
  const since = Date.now() - 1_000;
  const r = await seedOnlineRound(request, names.map((n) => `${n} ${TAG}`), {
    stage: "knockout",
    lichessAccounts: [accounts.home, accounts.away].map((a) => ({ lichessId: a.user, token: a.token })),
  });
  const board = r.boards[0]!;
  // No assertion below can print a token: the players do not carry one any more.
  for (const p of [board.home, board.away]) p.lichessToken = null;
  const record: Record_ = { games: [], seconds: {}, notes: [] };
  const m: Match = {
    no,
    since,
    r,
    board,
    record,
    home: await openRoom(browser, guests, board, board.home, DESKTOP),
    away: await openRoom(browser, guests, board, board.away, PHONE),
  };
  now = m;
  await checkIn(m.home, board.fixtureId);
  const pressed = Date.now();
  await checkIn(m.away, board.fixtureId);
  await gameMade(m, 1, pressed, "both checked in");
  return m;
}

/** Pressed, and the server has the seat. The second one's answer comes when the game is made. */
async function checkIn(page: Page, fixtureId: string): Promise<void> {
  const seat = `/api/v1/fixtures/${fixtureId}/external-play/room`;
  const [claimed] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === seat, { timeout: WAIT }),
    page.getByTestId("room-checkin-cta").click(),
  ]);
  expect(claimed.status(), "the check-in is taken").toBe(200);
}

/** Game `no` of the match is at Lichess and on both screens, painted. Records how long after the last press. */
async function gameMade(m: Match, no: number, pressed: number, after: string): Promise<void> {
  const made = async () => {
    const row = await bridgeRow(m.board.fixtureId);
    if (row?.last_error || row?.needs_reason) note(m, `the board's row while game ${no} is made: ${row.status} ${row.needs_reason ?? ""} ${row.last_error ?? ""}`);
    return row?.game_no === no && row.challenge_id !== null;
  };
  await expect.poll(made, { timeout: WAIT, intervals: [250], message: `game ${no} is made at Lichess` }).toBe(true);
  timed(m, `${after} to game ${no} made`, pressed);
  await Promise.all(
    players(m).map(async (p) => {
      const page = pageOf(m, p);
      await expect(screen(page)).toHaveAttribute("data-screen", "live", { timeout: WAIT });
      await expect(page.getByTestId("room-board")).toHaveAttribute("data-ply", "0", { timeout: WAIT });
      await boardPainted(page);
      timed(m, `${after} to game ${no} on the ${p === m.board.home ? "1280" : "320"} screen`, pressed);
    }),
  );
}

/** The game on the board now, as the server has it. */
async function current(m: Match): Promise<{ no: number; id: string; page: Record<Colour, Page>; player: Record<Colour, RoundPlayer> }> {
  const row = await withDb(async (sql) => {
    const [x] = await sql<{ no: number; id: string; white: string }[]>`
      select game_no as no, challenge_id as id, white_lichess_id as white from fixture_external_play where fixture_id = ${m.board.fixtureId}`;
    return x!;
  });
  const white = players(m).find((p) => p.lichessId === row.white)!;
  const black = players(m).find((p) => p !== white)!;
  return { no: row.no, id: row.id, player: { white, black }, page: { white: pageOf(m, white), black: pageOf(m, black) } };
}

/** One move each, tapped on the two boards. The board shows a move when Lichess has taken it (`move_count` is written after its answer). */
async function playOpening(m: Match): Promise<void> {
  const g = await current(m);
  for (const [i, uci] of OPENING.entries()) {
    const colour: Colour = i % 2 === 0 ? "white" : "black";
    const board = g.page[colour].getByTestId("room-board");
    await expect(board, `${colour} sees ${i} moves`).toHaveAttribute("data-ply", String(i), { timeout: WAIT });
    await board.scrollIntoViewIfNeeded();
    await boardPainted(g.page[colour]);
    const tapped = Date.now();
    await tapMove(g.page[colour], uci, colour);
    await expect.poll(async () => (await bridgeRow(m.board.fixtureId))?.move_count, { timeout: WAIT, intervals: [250] }).toBe(i + 1);
    timed(m, `game ${g.no}: ${colour}'s first move taken`, tapped);
  }
  for (const c of ["white", "black"] as const) await expect(g.page[c].getByTestId("room-board")).toHaveAttribute("data-ply", String(OPENING.length), { timeout: WAIT });
}

/** The opening, then White offers a draw and Black accepts. */
async function drawGame(m: Match): Promise<void> {
  const g = await current(m);
  await playOpening(m);
  await expect(g.page.white.getByTestId("room-draw")).toHaveText(uiEn["externalPlay.room.offerDraw"]!);
  await g.page.white.getByTestId("room-draw").click();
  await g.page.black.getByTestId("room-draw-accept").click({ timeout: WAIT });
  const accepted = Date.now();
  await expect.poll(async () => (await onKept(m)).includes(g.id), { timeout: WAIT, intervals: [250], message: `game ${g.no} is over` }).toBe(true);
  timed(m, `game ${g.no}: draw accepted to the match moving on`, accepted);
}
const onKept = (m: Match) => withDb(async (sql) => (await sql<{ id: string }[]>`select game_id as id from fixture_external_games where fixture_id = ${m.board.fixtureId}`).map((x) => x.id));

async function expectExtraCard(m: Match, copy: "externalPlay.extra.title" | "externalPlay.extra.titleAgain"): Promise<void> {
  for (const p of players(m)) {
    await expect(screen(pageOf(m, p)), `${p.name} stays in the room`).toHaveAttribute("data-screen", "extraGame", { timeout: WAIT });
    await expect(pageOf(m, p).getByTestId("room-extra-card")).toContainText(uiEn[copy]!, { timeout: WAIT });
  }
}

async function pressReady(m: Match, p: RoundPlayer): Promise<void> {
  await pageOf(m, p).getByTestId("room-extra-ready").click();
  await expect(pageOf(m, p).getByTestId("room-extra-card")).toHaveAttribute("data-ready", "true", { timeout: WAIT });
  await expect(pageOf(m, players(m).find((x) => x !== p)!).getByTestId("room-extra-opponent")).toHaveAttribute("data-ready", "true", { timeout: WAIT });
}

/** Both players press "I'm ready", the home one first, and the next game is made. */
async function bothReady(m: Match): Promise<void> {
  const no = (await onKept(m)).length + 1;
  await pressReady(m, m.board.home);
  expect(await onFile(m.board.fixtureId), "one press makes no game").toHaveLength(no - 1);
  const pressed = Date.now();
  await m.away.getByTestId("room-extra-ready").click();
  await gameMade(m, no, pressed, "both ready");
}

/** What Lichess says of the match's games: exactly `ends.length` of them, casual, each at its own clock, the colours swapped every time, over
 *  as `ends` says. The first game's colours are the pairing's: whoever they are, they hold for the rest. */
async function expectAtLichess(m: Match, ends: { status: string; winner: RoundPlayer | null }[]): Promise<void> {
  const file = await onFile(m.board.fixtureId);
  expect(file.map((g) => g.no), "the games on file").toEqual(ends.map((_, i) => i + 1));
  let white: string | null = null;
  for (const [i, { no, id }] of file.entries()) {
    const g = (await exported(id))!;
    expect(g, `game ${no} (${id}) can be read at Lichess`).not.toBeNull();
    const rules = await rulesOf(id);
    m.record.games.push({ no, id, rated: g.rated, variant: g.variant, speed: g.speed, source: g.source, status: g.status, winner: g.winner, moves: g.moves, clock: g.clock, players: g.players, rules });
    console.log(`case ${m.no}: game ${no} ${LICHESS}/${id}: ${g.clock?.initial}+${g.clock?.increment} ${g.speed} rated=${g.rated} source=${g.source} white=${g.players.white.user?.id} ${g.status} winner=${g.winner ?? "none"} moves="${g.moves}" rules=${rules}`);
    expect({ rated: g.rated, variant: g.variant }, `game ${no}`).toEqual({ rated: false, variant: "standard" });
    expect({ initial: g.clock?.initial, increment: g.clock?.increment }, `game ${no}'s clock`).toEqual(CLOCKS[i]);
    const ids = [g.players.white.user?.id, g.players.black.user?.id];
    expect([...ids].sort(), `game ${no} is between the two`).toEqual([accounts.home.user, accounts.away.user].sort());
    if (white !== null) expect(ids[0], `game ${no} has the colours swapped`).toBe(white === accounts.home.user ? accounts.away.user : accounts.home.user);
    white = ids[0]!;
    const winner = ends[i]!.winner;
    expect({ status: g.status, winner: g.winner ?? null }, `how game ${no} ended`).toEqual({
      status: ends[i]!.status,
      winner: winner === null ? null : ids[0] === winner.lichessId ? "white" : "black",
    });
  }
  expect((await gamesSince(m.since)).sort(), "Lichess has these games between the two and no other").toEqual(file.map((g) => g.id).sort());
}

// ─── what each screen says ──────────────────────────────────────────────────────────────────────────────────────────────────

async function expectWonBy(request: APIRequestContext, m: Match, winner: RoundPlayer, ledger: string[]): Promise<void> {
  await expect
    .poll(async () => (await apiJson<{ outcome: { winner?: string } | null }>(request, `/api/v1/fixtures/${m.board.fixtureId}/state`)).data?.outcome?.winner ?? null, {
      timeout: WAIT,
      message: `${winner.name} wins the match`,
    })
    .toBe(winner.entrantId);
  const written = await withDb((sql) => sql<{ type: string }[]>`select type from score_events where fixture_id = ${m.board.fixtureId} order by seq`);
  expect(written.map((e) => e.type), "what the ledger holds").toEqual(["core.start", ...ledger]);
}

async function expectRooms(m: Match, winner: RoundPlayer, says: { won: string; lost: string }): Promise<void> {
  for (const p of players(m)) {
    await expect(screen(pageOf(m, p))).toHaveAttribute("data-screen", "over", { timeout: WAIT });
    await expect(pageOf(m, p).getByTestId("room-result"), `what ${p.name} reads`).toContainText(p === winner ? says.won : says.lost, { timeout: WAIT });
  }
  await expectNoHorizontalScroll(m.away);
}

/** Match Day: the drawn score and who won, over the open board. */
async function expectMatchDay(page: Page, m: Match, line: string): Promise<void> {
  await openBoardPanel(page, m.r, m.board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "result", { timeout: WAIT });
  await expect(page.getByTestId("md-online-state")).toHaveText(`½–½${line}`, { timeout: WAIT });
}

async function watch(browser: Browser, m: Match): Promise<Page> {
  const page = await guests.open(browser, PHONE);
  const { org, comp, div } = m.r.slugs;
  expect((await page.goto(publicFixturePath(org, comp, div, m.board.fixtureId)))?.status(), "the public page renders").toBe(200);
  return page;
}
async function expectPublic(page: Page, line: string, card: string): Promise<void> {
  await expect(page.getByTestId("watch-panel")).toHaveAttribute("data-state", "finished", { timeout: WAIT });
  await expect(page.getByTestId("watch-tiebreak-line")).toHaveText(line, { timeout: WAIT });
  await expect(page.getByTestId("mc-status-line")).toHaveText(card, { timeout: WAIT });
  await expectNoHorizontalScroll(page);
}

/** The organiser is offered the two players and nothing else, and picks one. */
async function pick(page: Page, m: Match, winner: RoundPlayer): Promise<void> {
  const settle = page.getByTestId("arbiter-settle");
  await expect(settle.getByRole("button"), "the two players, and no draw").toHaveCount(2, { timeout: WAIT });
  await settle.getByRole("button", { name: fill("externalPlay.settle.wins", { name: winner.name }), exact: true }).click();
  await expect(page.getByTestId("arbiter-decision")).toContainText(uiEn["arbiter.notice.settled"]!, { timeout: WAIT });
}

/** A page as it stands, whole. Does nothing unless SHOTS_DIR names a folder. */
async function shoot(page: Page, name: string, widths: number[] = [page.viewportSize()!.width]): Promise<void> {
  if (!SHOTS_DIR) return;
  const was = page.viewportSize()!;
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize(was);
}
/** The players' rooms as each has it (1280 and 320), Match Day at 1280, and the public page at both. */
async function shootAll(m: Match, page: Page, spectator: Page, name: string): Promise<void> {
  await shoot(m.home, `${name}-room`);
  await shoot(m.away, `${name}-room`);
  await shoot(page, `${name}-match-day`);
  await shoot(spectator, `${name}-public`, [DESKTOP, PHONE]);
}

/** Nothing but the app is reached from the organiser's browser, as from the players'. */
test.beforeEach(async ({ context, baseURL }) => {
  const app = new URL(baseURL!).host;
  await context.route((u) => u.host !== app, (r) => r.abort("internetdisconnected"));
});

// ─── the cases ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("1. drawn, both ready, and the 5+3 game is won: its winner wins the match", async ({ page, request, browser }) => {
  test.setTimeout(CASE_MS);
  const m = await startCase(1, ["Anna Adams", "Boris Brown"], request, browser);
  const main = await current(m);
  await drawGame(m);
  await expectExtraCard(m, "externalPlay.extra.title");
  await shoot(m.home, "1a-asked-room");
  await shoot(m.away, "1a-asked-room");

  await bothReady(m);
  const extra = await current(m);
  expect(extra.player.white.entrantId, "the colours swap").toBe(main.player.black.entrantId);
  await playOpening(m);
  await shoot(m.home, "1b-playing-room");
  await shoot(m.away, "1b-playing-room");
  await extra.page.white.getByTestId("room-resign").click();
  await extra.page.white.getByTestId("room-resign-confirm-confirm").click();
  const winner = extra.player[other("white")];

  await expectRooms(m, winner, { won: uiEn["externalPlay.extra.won"]!, lost: fill("externalPlay.extra.lost", { name: firstName(winner) }) });
  await expectWonBy(request, m, winner, ["boardgame.result", "boardgame.tiebreak"]);
  const said = fill("externalPlay.watch.extra.won", { name: winner.name });
  await expectMatchDay(page, m, said);
  const spectator = await watch(browser, m);
  await expectPublic(spectator, said, inPublic("matchCentre.result.tiebreak.online", { winner: winner.name }));
  await shootAll(m, page, spectator, "1c-decided");
  await expectAtLichess(m, [{ status: "draw", winner: null }, { status: "resign", winner }]);
});

test("2. drawn, and only one is ready in time: that player wins, and no second game is made", async ({ page, request, browser }) => {
  test.setTimeout(CASE_MS);
  const m = await startCase(2, ["Clara Cole", "David Dunn"], request, browser);
  await drawGame(m);
  await expectExtraCard(m, "externalPlay.extra.title");
  const winner = m.board.away;
  await pressReady(m, winner);
  await shoot(m.away, "2a-waits-room");

  // The five minutes are over: the board's own deadline is moved, and the players' open pages do the rest.
  await withDb(async (sql) => {
    const moved = await sql`
      update fixture_external_play set ready_by = now() - interval '1 second'
       where fixture_id = ${m.board.fixtureId} and status = 'pending' and game_no > 1 and ready_by > now()`;
    expect(moved.count, "the board was waiting, with time left").toBe(1);
  });

  await expectRooms(m, winner, {
    won: fill("externalPlay.extra.wonReady", { name: firstName(m.board.home) }),
    lost: fill("externalPlay.extra.lostReady", { name: firstName(winner) }),
  });
  await expectWonBy(request, m, winner, ["boardgame.result", "core.forfeit"]);
  const said = fill("externalPlay.watch.extra.wentThrough", { name: winner.name, other: m.board.home.name });
  await expectMatchDay(page, m, said);
  const spectator = await watch(browser, m);
  await expectPublic(spectator, said, inPublic("forfeit.sentence.notReady", { winner: winner.name, loser: m.board.home.name }));
  await shootAll(m, page, spectator, "2b-decided");
  await expectAtLichess(m, [{ status: "draw", winner: null }]);
});

test("3. all three games are drawn: the match is held, and the organiser picks who wins", async ({ page, request, browser }) => {
  test.setTimeout(CASE_MS);
  const m = await startCase(3, ["Emma Evans", "Felix Ford"], request, browser);
  await drawGame(m);
  await expectExtraCard(m, "externalPlay.extra.title");
  await bothReady(m);
  await drawGame(m);
  await expectExtraCard(m, "externalPlay.extra.titleAgain");
  await bothReady(m);
  await drawGame(m);

  const why = uiEn["externalPlay.extra.allDrawn"]!;
  for (const p of [m.home, m.away]) await expect(p.getByTestId("room-result")).toContainText(why, { timeout: WAIT });
  await openBoardPanel(page, m.r, m.board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "on_hold", { timeout: WAIT });
  await expect(page.getByTestId("md-board-hold")).toContainText(uiEn["matchDay.extra.allDrawn"]!);
  const spectator = await watch(browser, m);
  await expect(spectator.getByTestId("watch-panel")).toHaveAttribute("data-state", "held", { timeout: WAIT });
  await expect(spectator.getByTestId("watch-hold")).toContainText(why);
  await shootAll(m, page, spectator, "3a-held");

  const winner = m.board.home;
  await pick(page, m, winner);
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! });
  const said = fill("externalPlay.watch.result.won", { name: winner.name });
  await expectMatchDay(page, m, said);
  await expectPublic(spectator, said, inPublic("matchCentre.result.settled_organiser.online", { winner: winner.name }));
  await shootAll(m, page, spectator, "3b-decided");
  await expectAtLichess(m, [0, 1, 2].map(() => ({ status: "draw", winner: null })));
});

test("4. the organiser stops an extra game that is being played and picks: the game is over at Lichess too", async ({ page, request, browser }) => {
  test.setTimeout(CASE_MS);
  const m = await startCase(4, ["Greta Gray", "Hugo Hart"], request, browser);
  await drawGame(m);
  await expectExtraCard(m, "externalPlay.extra.title");
  await bothReady(m);
  await playOpening(m);
  const extra = await current(m);
  expect((await exported(extra.id))?.status, "the extra game is being played at Lichess").toBe("started");

  await openBoardPanel(page, m.r, m.board.fixtureId);
  await expect(focus(page)).toHaveAttribute("data-state", "live", { timeout: WAIT });
  await page.getByTestId("arbiter-decision").getByRole("button", { name: uiEn["matchDay.extra.stop"]!, exact: true }).click();
  await expect(page.getByTestId("arbiter-settle")).toContainText(uiEn["matchDay.extra.stopPlaying"]!, { timeout: WAIT });
  await shoot(m.home, "4a-playing-room");
  await shoot(m.away, "4a-playing-room");
  await shoot(page, "4a-stop-match-day");

  const winner = m.board.away;
  const stopped = Date.now();
  await pick(page, m, winner);
  await expect
    .poll(async () => (await exported(extra.id))?.status, { timeout: WAIT, intervals: [2_000], message: "the game the organiser stopped is over at Lichess" })
    .toBe("resign");
  timed(m, "the organiser's press to the game read as over at Lichess (at most)", stopped);
  await expectWonBy(request, m, winner, ["boardgame.result", "core.settle"]);
  await expectRooms(m, winner, { won: uiEn["externalPlay.room.over.won"]!, lost: uiEn["externalPlay.room.over.lost"]! });
  const said = fill("externalPlay.watch.result.won", { name: winner.name });
  await expectMatchDay(page, m, said);
  const spectator = await watch(browser, m);
  await expectPublic(spectator, said, inPublic("matchCentre.result.settled_organiser.online", { winner: winner.name }));
  await shootAll(m, page, spectator, "4b-decided");
  await expectAtLichess(m, [{ status: "draw", winner: null }, { status: "resign", winner }]);
});
