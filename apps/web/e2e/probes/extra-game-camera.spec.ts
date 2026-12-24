// Knockout extra games, Task 1: a MEASUREMENT of two things the feature rests on. First run before the feature was built (its answers are
// the plan's table); since then a drawn game takes the match to its first extra game by itself, and the probe follows it there.
//
//   A. The camera between two games of one match. A drawn knockout game leaves both rooms on the "extraGame" screen, waiting for the
//      players. The probe writes the row by SQL in its two moments: A, waiting (the row `pending`, no game) and B, playing (the row
//      `ready` with a second game), with no reload. For each player at each moment it records the room's screen and how many cameras the
//      room STARTED (A counts from the draw, since the room starts the camera again by itself). A room starts one camera session per spell and each session
//      opens with a camera-report whose `heartbeat` is false. The same report sent again because the server did not take it is not a
//      second start: a start is the first such report since the last one that was taken.
//   B. A rematch. The two players press Rematch on lichess.org, a game our server never asked for: does either room show it, and does
//      a create whose answer was lost adopt it as its own? Reconcile is NOT asked: it follows the game id on the board's own row, and
//      never reads a row that is `pending` or held `tiebreak_owed`, so it would answer "no change" whatever a rematch did.
//
// It asserts how many readings it took (a probe that measured nothing must not read as a green), never what they say: the answers go
// into the plan's table by hand. The premises, that the draw landed and each camera started once before it, are asserted.
//
// WHAT IT DOES NOT PROVE. The real RealtimeKit SDK runs in the page and is handed the video fixture's token, which it refuses at
// `init`: an attempt is counted, and no camera is ever live here. That the real vendor lets one token join twice is the real-account
// run's. The rematch is modelled (lichess-fixture-server.ts, R in its header), not measured on lichess.org.
//
// LOCAL ONLY, both the server and the database (checked before this file's first write; `setup` runs first and writes to the same
// DATABASE_URL): it writes SQL and starts both fixture servers (4321, 4322), and the server under test must already point at them with
// the chess walkthrough's environment (docs/runbooks/e2e-local.md, step 4; the runner's half is step 5). From apps/web:
//
//   PLAYWRIGHT_BASE=http://localhost:<port> npx playwright test e2e/auth.setup.ts e2e/probes/extra-game-camera.spec.ts \
//     --project=setup --project=probes --workers=1
//
// Both files are named on purpose: `setup` is not a dependency of `probes`, so a file argument filters it too, and with the probe
// alone nobody signs in. The board's row is closed at the end, pass or fail, so no later sweep on that database plays it on.
import { test, expect, type Browser, type BrowserContext, type Page, type Request } from "@playwright/test";
import { matchRoomPathBySql, TAG, withDb } from "../helpers";
import { bridgeRow, readRoomAs, seedOnlineRound, type RoundBoard, type RoundPlayer } from "../match-room-kit";
import { refreshNow, stampCheckIn } from "../match-day-online-kit";
import { startLichessFixtureServer, type LichessFixtureServer } from "../lichess-fixture-server";
import { startRealtimeKitFixtureServer, type RealtimeKitFixtureServer } from "../realtimekit-fixture-server";
import { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } from "../../src/lib/consent";

// The project has no sign-in of its own: the organiser is the one `setup` saves. No trace or picture: both would hold room links.
test.use({
  storageState: "e2e/.auth/pro.json",
  trace: "off",
  screenshot: "off",
  video: "off",
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
});

/** Blitz, 5+3: over the Board API's floor (M12), and one of the clocks an online division offers. */
const CLOCK = { base: 300, increment: 3 } as const;
/** How long a moment is left alone before its cameras are counted: at least this, and twice the slowest first start seen in this run,
 *  so a zero means "did not start", not "had not started yet". */
const SETTLE_MIN_MS = 8_000;
const SETTLE_MAX_MS = 20_000;

const CAMERA_READINGS = 4; // two players, two moments
const REMATCH_READINGS = 4; // two rooms, two lost creates

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

type Seat = {
  who: string;
  player: RoundPlayer;
  ctx: BrowserContext;
  page: Page;
  token: string;
  /** When each camera session's first report was sent. */
  cameraStarts: number[];
  /** The server has taken the last camera report: until it has, another `heartbeat: false` is that report sent again. */
  reportTaken: boolean;
  /** When each ANSWERED read of the room was asked. */
  reads: number[];
};

const roomRoute = (fixtureId: string, rest = "") => `/api/v1/fixtures/${fixtureId}/external-play/room${rest}`;
const say = (line: string) => console.log(`[extra-game] ${line}`);

let lichess: LichessFixtureServer;
let video: RealtimeKitFixtureServer;
const contexts: BrowserContext[] = [];
/** The board this run wrote to by hand, for `closeBoard`; `foldColour` is what the fold said before the probe changed it. */
let written: { fixtureId: string; foldColour?: string | null } | null = null;

const hostOf = (url: string | undefined): string => {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "(not a URL)";
  }
};

test.beforeAll(async () => {
  expect(LOCAL_HOSTS, "this probe plays on local fixture servers: PLAYWRIGHT_BASE must be a local server").toContain(hostOf(test.info().project.use.baseURL));
  expect(LOCAL_HOSTS, "this probe writes SQL: DATABASE_URL must be a local database").toContain(hostOf(process.env.DATABASE_URL));
  lichess = await startLichessFixtureServer();
  video = await startRealtimeKitFixtureServer();
});
test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  try {
    await closeBoard();
  } finally {
    await lichess?.close();
    await video?.close();
  }
});

/** The board left as a closed one: `finished` is the one status no sweep job plays, creates or settles, and with no create marker the
 *  stray job passes it by. The fold's colour goes back to what it was. Runs whether the test passed or not. */
async function closeBoard(): Promise<void> {
  if (written === null) return;
  const { fixtureId, foldColour } = written;
  await withDb(async (sql) => {
    const closed = await sql`
      update fixture_external_play
         set status = 'finished', needs_reason = null, revoked_seat = null, draw_offer_by = null,
             pending_move_ply = null, pending_move_uci = null, pending_move_at = null,
             mint_claimed_at = null, create_sent_at = null, finished_at = coalesce(finished_at, now()), updated_at = now()
       where fixture_id = ${fixtureId}`;
    expect(closed.count, "the probe's board was closed").toBe(1);
    if (foldColour === undefined) return;
    // `sql.json(null)` would send SQL NULL, and the column is not null.
    const restored = await sql`
      update match_states
         set state = jsonb_set(state, '{colorOfHome}', coalesce(to_jsonb(${foldColour}::text), 'null'::jsonb))
       where fixture_id = ${fixtureId}`;
    expect(restored.count, "the fold's colour was put back").toBe(1);
  });
}

/** A player's own browser on their personal link: no session, a camera grant, and nothing reachable but the app. */
async function openRoom(browser: Browser, board: RoundBoard, who: string, player: RoundPlayer): Promise<Seat> {
  const base = test.info().project.use.baseURL!;
  const app = new URL(base).host;
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: base, permissions: ["camera"] });
  contexts.push(ctx);
  await ctx.addInitScript(
    (a: { k: string; vk: string; v: string }) => {
      window.localStorage.setItem(a.k, "rejected");
      window.localStorage.setItem(a.vk, a.v);
    },
    { k: CONSENT_KEY, vk: CONSENT_VERSION_KEY, v: COOKIE_POLICY_VERSION },
  );
  await ctx.route((u) => u.host !== app, (r) => r.abort("internetdisconnected"));
  await ctx.routeWebSocket((u) => u.host !== app, (ws) => ws.close());
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });

  const seat: Seat = { who, player, ctx, page, token: "", cameraStarts: [], reportTaken: true, reads: [] };
  const isCameraReport = (r: Request) => r.method() === "POST" && new URL(r.url()).pathname === roomRoute(board.fixtureId, "/camera-report");
  const askedAt = new Map<Request, number>();
  page.on("request", (r) => {
    askedAt.set(r, Date.now());
    if (!isCameraReport(r) || (r.postDataJSON() as { heartbeat?: boolean } | null)?.heartbeat !== false) return;
    if (seat.reportTaken) seat.cameraStarts.push(Date.now());
    seat.reportTaken = false;
  });
  page.on("response", (res) => {
    const r = res.request();
    if (isCameraReport(r) && res.ok()) seat.reportTaken = true;
    if (r.method() === "GET" && res.ok() && new URL(r.url()).pathname === roomRoute(board.fixtureId)) seat.reads.push(askedAt.get(r) ?? 0);
  });

  const path = await matchRoomPathBySql(board.fixtureId, player.personId);
  seat.token = new URL(path, base).searchParams.get("t")!;
  const res = await page.goto(path);
  expect(res?.status(), `${who}'s room renders`).toBe(200);
  await expect(page.getByTestId("match-room")).toBeVisible();
  return seat;
}

const screenOf = async (s: Seat) => (await s.page.getByTestId("match-room").getAttribute("data-screen")) ?? "none";

/** The open room reads itself again (its own on-visible read, no reload), and the answer is to a question asked AFTER this call: a read
 *  already in flight may describe the row before the write it is meant to see. */
async function readAgain(s: Seat): Promise<void> {
  const mark = Date.now();
  await expect
    .poll(
      async () => {
        if (s.reads.some((at) => at >= mark)) return true;
        await refreshNow(s.page);
        return false;
      },
      { message: `${s.who}'s room read itself again`, timeout: 20_000, intervals: [500] },
    )
    .toBe(true);
}

async function act(s: Seat, fixtureId: string, body: { kind: "move"; uci: string } | { kind: "draw"; accept: boolean }): Promise<void> {
  const res = await s.ctx.request.post(`${roomRoute(fixtureId, "/act")}?t=${encodeURIComponent(s.token)}`, { data: body });
  expect(res.status(), `${s.who}: ${body.kind}`).toBe(200);
  expect(((await res.json()) as { data?: { ok?: boolean } }).data?.ok, `${s.who}: ${body.kind} was taken`).toBe(true);
}

/** Game 1, made at the Lichess fixture as our create makes it: White's challenge, Black's accept. */
async function makeGame(white: RoundPlayer, black: RoundPlayer): Promise<string> {
  const post = async (path: string, token: string, form: Record<string, string> = {}) => {
    const res = await fetch(`${lichess.url}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: new URLSearchParams(form) });
    expect(res.status, `the Lichess fixture answered ${path.split("/").at(-1)}`).toBe(200);
    return (await res.json()) as { id?: string };
  };
  const made = await post(`/api/challenge/${black.lichessId}`, white.lichessToken!, {
    rated: "false", variant: "standard", color: "white", "clock.limit": String(CLOCK.base), "clock.increment": String(CLOCK.increment),
  });
  await post(`/api/challenge/${made.id!}/accept`, black.lichessToken!);
  return made.id!;
}

/** The bridge row as the feature will leave it: a clean ledger, the colours of the game it stands for, and either a game in play
 *  (`ready`, what create-game.ts commits) or none yet (`pending`). The number of the game is left as the server has it. `sentAt` is a
 *  create that went out and whose answer was lost, for which both players had pressed ready; `cameraExcused` lets a claim seat without a
 *  camera. */
async function writeRow(
  fixtureId: string,
  to: { gameId: string | null; whiteSide: "home" | "away"; white: RoundPlayer; black: RoundPlayer; sentAt?: Date; cameraExcused?: boolean },
): Promise<void> {
  await withDb(async (sql) => {
    const res = await sql`
      update fixture_external_play
         set status = ${to.gameId === null ? "pending" : "ready"}, challenge_id = ${to.gameId},
             white_side = ${to.whiteSide}, white_lichess_id = ${to.white.lichessId}, black_lichess_id = ${to.black.lichessId},
             moves_uci = '[]'::jsonb, move_count = 0, last_move_at = null, white_ms = null, black_ms = null, clock_increment_s = null,
             draw_offer_by = null, white_draw_offer_ply = null, black_draw_offer_ply = null,
             pending_move_ply = null, pending_move_uci = null, pending_move_at = null,
             started_at = null, game_over_at = null, finished_at = null, last_polled_at = null,
             expires_at = ${to.gameId === null ? null : sql`now() + interval '1 hour'`},
             needs_reason = null, revoked_seat = null, last_error = null, sweep_no_truth_reads = 0,
             strays_closed_at = null, strays_closed_reason = null, strays_attempts = 0,
             mint_claimed_at = null, create_sent_at = ${to.sentAt ?? null},
             video_override_at = ${to.cameraExcused ? sql`now()` : null},
             home_ready_at = ${to.sentAt ? sql`now()` : null}, away_ready_at = ${to.sentAt ? sql`now()` : null},
             updated_at = now()
       where fixture_id = ${fixtureId}`;
    expect(res.count, "the board's bridge row (was the round opened?)").toBe(1);
  });
}

/** Who the pairing says is White, where the create reads it (`whiteSideOfFold`). */
async function setFoldColour(fixtureId: string, colorOfHome: "W" | "B"): Promise<void> {
  await withDb(async (sql) => {
    if (written !== null && written.foldColour === undefined) {
      const [row] = await sql<{ was: string | null }[]>`select state->>'colorOfHome' as was from match_states where fixture_id = ${fixtureId}`;
      written.foldColour = row?.was ?? null;
    }
    const res = await sql`
      update match_states set state = jsonb_set(state, '{colorOfHome}', ${sql.json(colorOfHome)}) where fixture_id = ${fixtureId}`;
    expect(res.count, "the drawn game left a fold on file").toBe(1);
  });
}

test("between two games in one room: the camera, and a rematch we did not ask for", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const cameraReadings: { moment: string; who: string; screen: string; started: number }[] = [];
  const rematchReadings: { what: string; answer: string }[] = [];
  const readCamera = (r: (typeof cameraReadings)[number]) => {
    cameraReadings.push(r);
    say(`moment ${r.moment}: ${r.who}: screen=${r.screen} camerasStarted=${r.started}`);
  };
  const readRematch = (what: string, answer: string) => {
    rematchReadings.push({ what, answer });
    say(`rematch: ${what}: ${answer}`);
  };

  // ── game 1: both players in the room, their cameras started, a draw ──────────────────────────────────────────────────────
  const round = await seedOnlineRound(request, [`EG Home ${TAG}`, `EG Away ${TAG}`], { stage: "knockout", camera: "required", playable: true, clock: CLOCK });
  const board = round.boards[0]!;
  const { fixtureId, home, away } = board;
  written = { fixtureId };
  for (const p of [home, away]) {
    lichess.registerToken(p.lichessToken!, p.lichessId);
    await stampCheckIn(fixtureId, round.orgId, p.personId);
  }
  const game1 = await makeGame(home, away);
  await writeRow(fixtureId, { gameId: game1, whiteSide: "home", white: home, black: away });

  const seats: Seat[] = [];
  let slowestStart = 0;
  for (const [who, player] of [["home", home], ["away", away]] as const) {
    const opened = Date.now();
    const s = await openRoom(browser, board, who, player);
    await expect
      .poll(() => s.cameraStarts.length, { message: `premise: ${who}'s camera started once in game 1`, timeout: 40_000 })
      .toBeGreaterThan(0);
    slowestStart = Math.max(slowestStart, s.cameraStarts[0]! - opened);
    seats.push(s);
  }
  const [homeSeat, awaySeat] = seats as [Seat, Seat];
  expect(video.calls.length, "the server under test talks to the video fixture (REALTIMEKIT_BASE_URL and its five credentials)").toBeGreaterThan(0);
  const settleMs = Math.min(SETTLE_MAX_MS, Math.max(SETTLE_MIN_MS, 2 * slowestStart));

  await act(homeSeat, fixtureId, { kind: "move", uci: "e2e4" });
  expect(lichess.game(game1)?.movesUci, "the server under test plays at the Lichess fixture (LICHESS_BASE_URL)").toEqual(["e2e4"]);
  await act(awaySeat, fixtureId, { kind: "move", uci: "e7e5" });
  await act(homeSeat, fixtureId, { kind: "draw", accept: true });
  // Counted before the draw is agreed: the room starts the camera again as soon as it waits for the extra game.
  const startedInGame1 = seats.map((s) => s.cameraStarts.length);
  expect(startedInGame1, "premise: each camera started exactly once in the whole of game 1").toEqual([1, 1]);
  await act(awaySeat, fixtureId, { kind: "draw", accept: true });
  expect(lichess.game(game1)?.status, "premise: drawn at Lichess").toBe("draw");
  for (const s of seats) {
    await expect(s.page.getByTestId("match-room"), `premise: ${s.who}'s room waits for the extra game`).toHaveAttribute("data-screen", "extraGame", { timeout: 30_000 });
  }
  const drawn = await bridgeRow(fixtureId);
  say(`game 1 drawn: row=${drawn?.status}/${drawn?.needs_reason ?? "-"}, slowest camera start ${slowestStart} ms, settle ${settleMs} ms`);

  // ── a rematch pressed on lichess.org, while our row waits for the extra game ─────────────────────────────────────────────
  const rematch = lichess.rematch(game1);
  const rematchAt = new Date(lichess.game(rematch)!.lastMoveAt);
  for (const s of seats) {
    await readAgain(s);
    const held = (await readRoomAs(s.ctx.request, fixtureId, s.token)).game?.gameId;
    const screen = await screenOf(s);
    readRematch(`${s.who}'s room shows it`, `${held === rematch || screen !== "extraGame" ? "YES" : "no"} (screen=${screen})`);
  }

  // ── the two moments ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const measure = async (moment: string, write: () => Promise<void>, since?: number[]) => {
    // A report still untaken here would hide the next start behind it: the count could not be trusted, so say that instead.
    for (const s of seats) await expect.poll(() => s.reportTaken, { message: `${s.who}'s last camera report was taken`, timeout: 10_000 }).toBe(true);
    const before = since ?? seats.map((s) => s.cameraStarts.length);
    await write();
    for (const s of seats) await readAgain(s);
    await homeSeat.page.waitForTimeout(settleMs);
    for (const [i, s] of seats.entries()) {
      readCamera({ moment, who: s.who, screen: await screenOf(s), started: s.cameraStarts.length - before[i]! });
    }
  };
  await measure("A waiting", () => writeRow(fixtureId, { gameId: null, whiteSide: "away", white: away, black: home }), startedInGame1);
  // The second game is the fixture's one other game of these two, colours swapped: what the feature's own create would have made.
  await measure("B playing", () => writeRow(fixtureId, { gameId: rematch, whiteSide: "away", white: away, black: home }));

  // ── a create that went out when the rematch began, its answer lost ───────────────────────────────────────────────────────
  // The rooms are closed first, so the one seat claim below is the only thing that can ask for a game.
  await homeSeat.page.close();
  await awaySeat.page.close();
  const challengesSent = () => lichess.calls.filter((c) => c.method === "POST" && /^\/api\/challenge\/[^/]+$/.test(c.path)).length;
  const lookups = () => lichess.calls.filter((c) => c.method === "GET" && c.path === "/api/account/playing").length;
  const lostCreate = async (colours: string, colorOfHome: "W" | "B") => {
    const swapped = colorOfHome === "B";
    await setFoldColour(fixtureId, colorOfHome);
    await writeRow(fixtureId, {
      gameId: null, whiteSide: swapped ? "away" : "home", white: swapped ? away : home, black: swapped ? home : away, sentAt: rematchAt, cameraExcused: true,
    });
    const before = { sent: challengesSent(), lookups: lookups() };
    const res = await homeSeat.ctx.request.post(`${roomRoute(fixtureId)}?t=${encodeURIComponent(homeSeat.token)}`, { data: {} });
    expect(res.status(), "the seat claim that asks for the game").toBe(200);
    // The claim's own answer, by its named reasons only: the body also carries the player's camera token.
    type Claim = { seat: { seated: boolean; reason?: string } | null; create: { created: boolean; reason?: string } | null };
    const { seat, create } = ((await res.json()) as { data: Claim }).data;
    const claim =
      `seat=${seat === null ? "not asked" : seat.seated ? "taken" : seat.reason}, ` +
      `create=${create === null ? "not asked" : create.created ? "created" : create.reason}`;
    expect(seat?.seated, `the seat claim with ${colours} was refused: ${claim}`).toBe(true);
    expect(lookups() - before.lookups, `the create with ${colours} looked at Lichess for the game it may have sent: ${claim}`).toBeGreaterThan(0);
    const row = await bridgeRow(fixtureId);
    const sent = challengesSent() - before.sent;
    const got = row?.challenge_id === rematch ? "ADOPTED the rematch" : row?.challenge_id ? "a new game of our own" : `no game (${row?.needs_reason ?? "no reason"})`;
    readRematch(`a lost create with ${colours}`, `${got} (${claim}, challenges sent=${sent}, row=${row?.status})`);
  };
  await lostCreate("game 1's colours", "W");
  await lostCreate("the colours swapped", "B");

  expect(cameraReadings, "a reading for each player at each moment").toHaveLength(CAMERA_READINGS);
  expect(rematchReadings, "every rematch question was asked").toHaveLength(REMATCH_READINGS);
  say(`readings: ${cameraReadings.length} camera, ${rematchReadings.length} rematch`);
});
