// Quick match streaming (design docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): a guest with no account films their
// match, walked through a real production server on the fake relay drivers. Three journeys, each with a quick match of its own:
//
//   1. the whole trial: Live Stream, the code, a phone pairs, the video link is shared, Go live, somebody with the match's link watches and so
//      does a friend who has only the video link, whose page was open before the stream and is never reloaded; a point is scored and the
//      guest comes back still the one filming, Stop, the replay, folded away and opened again; two more streams of the same match, each with a
//      replay of its own on the way while the first one plays; the last one's replay; then the free ones are used and Create your club opens
//      the wizard;
//   2. a Go live the server answers too late: the browser gives up, the guest cancels, the stream starts all the same and the card shows it;
//   3. a video is reported: staff find the quick match by the video link in the report, delete it while it is live, and both its links are
//      dead, the page somebody was watching on included.
//
// WHERE IT RUNS. Only where the server and this runner both have SEAZN_HOSTED_LIVE=true: e2e.yml's `e2e-seazn` job, whose must-have-RUN
// step reds when this file is skipped or missing there. Everywhere else streaming is off, no quick match has the card, and all three SKIP by
// name.
//
// WHAT IS STOOD IN FOR. The phone is the capture contract's own HTTP client (helpers/fake-capture-phone.ts), reading the code the card drew.
// The fake ingest connects its camera after a delay and finishes a recording when told to. The recording's lock is one row, the one the
// stream tick writes: the tick itself reaches every organisation on the server, and seazn-hosted.spec.ts walks it.
//
// BESIDE OTHER STREAM SPECS. One test at a time, and each has one stream at a time: the whole site has three places for guests. Each holds a
// key of the stream-slot pool while a stream of its own may be running (seazn-hosted.spec.ts takes the whole pool to be alone), and what it
// started is ended before the key goes back, passed or failed.
//
// SECRETS. A quick match's link scores it, its video link plays its video, and the code's text drives its camera: none is put in a message.
//
// ONE SPORT is enough: nothing that starts, counts, shows or plays a guest's stream decides anything by the sport (the start only notes it
// for the usage records). TWO WIDTHS: the guest is on a phone, whoever watches on a laptop; the card's set-up at all seven widths is
// mobile/quick-match-stream.spec.ts.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, withDb } from "../helpers";
import { signInStaff } from "../overlay-kit";
import { type FakeCapturePhone, disposeFakePhones, fakeCapturePhone, newPhoneRequest } from "../helpers/fake-capture-phone";
import { phoneBack, phoneBackToStart, phoneHalf, phoneStart } from "../helpers/phone-pad";
import { type GuestQuickMatch, anonymousBrowser, askForCode, makeQuickMatch, openStreamCard, sharedVideo, streamCard, ui, uiCount } from "../helpers/quick-match-guest";
import { quickMatchStreamClock } from "../helpers/quick-match-stream-clock";
import { NAV_MS } from "../helpers/seazn-hosted-clock";
import { EMPTY_JAR } from "../helpers/sponsor-relay-standin";
import { FAKE_CONNECT_MS, releaseStreamSlot, takeStreamSlot } from "../helpers/stream-slot-pool";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { WATCH_POLL_MS } from "../../src/lib/quick-match-stream-view";

const CLOCK = quickMatchStreamClock(FAKE_CONNECT_MS);
const { CALL_MS, LIVE_WAIT_MS, WATCH_MS, PLAYER_MS, END_MS, UNANSWERED_MS } = CLOCK;
const POOL_HOLD = { file: "quick-match-stream.spec.ts", holdMs: CLOCK.POOL_HOLD_MS } as const;

/** The owner's numbers (design §1, 2026-12-27), as he gave them: three streams a quick match, up to an hour each, for no credits. */
const FREE_STREAMS = 3;
const MINUTES_EACH = 60;

const PHONE = { width: 390, height: 844 } as const;
const LAPTOP = { width: 1280, height: 900 } as const;

// In order, in one worker; a red one does not skip the others.
test.describe.configure({ mode: "default" });
test.skip(process.env.SEAZN_HOSTED_LIVE !== "true", "needs a server and runner with SEAZN_HOSTED_LIVE=true (e2e.yml's e2e-seazn job)");

// ===========================================================================
// What a test made, and its end
// ===========================================================================
interface Match extends GuestQuickMatch { competitionId: string }
const browsers: BrowserContext[] = [];
const matches: Match[] = [];

interface Session {
  id: string; state: string; fixture_id: string | null; started_at: Date | null;
  destination_kind: string; mode: string; max_duration_minutes: number; credit_cost: number;
}
const OVER = ["completed", "failed"];
/** Every stream of one quick match, the oldest first: by its competition, which a deleted match's streams keep. */
const sessionsOf = (m: Match) => withDb(async (sql) => [...(await sql<Session[]>`
  select id, state, fixture_id, started_at, destination_kind, mode, max_duration_minutes, credit_cost
    from fixture_stream_sessions where competition_id = ${m.competitionId} order by created_at`)]);

/** The Go live test 2 held back, once it is on its way to the server. */
let lateStart: Promise<unknown> | null = null;

async function endStreams(baseURL: string): Promise<void> {
  // One still being answered could start a stream after the look below.
  await lateStart?.catch(() => null);
  lateStart = null;
  const http = await newPhoneRequest(baseURL);
  for (const m of matches.splice(0)) {
    for (const s of (await sessionsOf(m)).filter((x) => !OVER.includes(x.state))) {
      await http.post(`${m.path}/stream/${m.fixtureId}/stop`, { data: { sessionId: s.id } }).catch(() => null);
    }
    // One that will not end never keeps one of the site's three places.
    await withDb(async (sql) => {
      await sql`update fixture_stream_sessions set state = 'completed', ended_at = now()
                 where competition_id = ${m.competitionId} and end_reason is not null and state not in ('completed', 'failed')`;
      await sql`update fixture_stream_sessions set state = 'failed', fail_reason = 'unknown', ended_at = now()
                 where competition_id = ${m.competitionId} and end_reason is null and state not in ('completed', 'failed')`;
    });
  }
  await http.dispose();
}

test.afterEach(async ({ baseURL }) => {
  // `disposeFakePhones` throws what a phone's own beats met: that reds the test, and never keeps a stream running or a key held.
  try {
    await disposeFakePhones();
  } finally {
    try {
      await endStreams(baseURL!);
    } finally {
      await releaseStreamSlot();
      for (const ctx of browsers.splice(0)) await ctx.close().catch(() => undefined);
    }
  }
});

// ===========================================================================
// What a person does
// ===========================================================================
async function person(browser: Browser, viewport: { width: number; height: number }): Promise<Page> {
  const ctx = await anonymousBrowser(browser, viewport);
  browsers.push(ctx);
  expect(await ctx.cookies(), "premise: a browser with no cookie").toEqual([]);
  return ctx.newPage();
}

/** A guest's quick match with the card on it, its code on screen, and the phone that read it. The phone has not answered yet. */
async function setUp(browser: Browser, sides: readonly string[]): Promise<{ page: Page; match: Match; phone: FakeCapturePhone }> {
  const page = await person(browser, PHONE);
  const made = await makeQuickMatch(page, "Friday badminton", sides);
  const [row] = await withDb((sql) => sql<{ competition_id: string }[]>`
    select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${made.fixtureId}`);
  const match = { ...made, competitionId: row!.competition_id };
  matches.push(match);
  await expect(streamCard(page), "streaming is on here: the card offers it").toHaveAttribute("data-step", "idle", { timeout: NAV_MS });
  await expect(streamCard(page)).toContainText(uiCount("quickMatch.stream.left", FREE_STREAMS));
  await openStreamCard(page);
  const qrText = await askForCode(page);
  await expect(streamCard(page)).toHaveAttribute("data-step", "setup");
  const phone = await fakeCapturePhone(page, await newPhoneRequest(new URL(page.url()).origin), { qrText });
  return { page, match, phone };
}

/** The phone answers, and goes on answering; the card turns to Go live by itself. */
async function pair(page: Page, phone: FakeCapturePhone): Promise<void> {
  expect((await phone.claim("new")).status, "the phone's first beat is taken").toBe(200);
  phone.keepAlive("publishing");
  await expect(streamCard(page), "the card learns of the phone by itself").toHaveAttribute("data-step", "ready", { timeout: CALL_MS });
}

const title = (page: Page) => page.getByTestId("qm-stream-title");
/** On air: the picture has arrived, and the one filming can stop it. */
async function expectOnAir(page: Page): Promise<void> {
  await expect(streamCard(page)).toHaveAttribute("data-step", "live", { timeout: CALL_MS });
  await expect(title(page)).toHaveText(ui("quickMatch.stream.live.title"), { timeout: LIVE_WAIT_MS });
  await expect(page.getByTestId("qm-stream-stop")).toBeVisible();
}
async function goLive(page: Page): Promise<void> {
  await page.getByTestId("qm-stream-go").click();
  await expectOnAir(page);
}
/** Stop asks first; the answer ends the stream. */
async function stop(page: Page, m: Match): Promise<void> {
  await page.getByTestId("qm-stream-stop").click();
  await expect(page.getByTestId("qm-stream-stop-confirm")).toContainText(ui("stream.phone.stop.title"));
  expect((await sessionsOf(m)).at(-1)!.state, "asking stops nothing").toBe("live");
  await page.getByTestId("qm-stream-stop-yes").click();
  await expect(streamCard(page)).not.toHaveAttribute("data-step", "live", { timeout: 2 * CALL_MS });
  await expect.poll(async () => (await sessionsOf(m)).at(-1)!.state, { message: "the stopped stream is over", timeout: END_MS }).toBe("completed");
}

/** The page asks about the stream as the one filming does: again, and again, within a call's time. A watcher's page waits longer than that
 *  between two looks. */
async function asksAsOwner(page: Page): Promise<boolean> {
  expect(WATCH_POLL_MS, "premise: a watcher's pace is slower than the time given here").toBeGreaterThan(CALL_MS);
  const look = () => page.waitForRequest((r) => r.method() === "GET" && /^\/q\/[^/]+\/stream$/.test(new URL(r.url()).pathname), { timeout: CALL_MS }).then(() => true, () => false);
  return (await look()) && (await look());
}
/** What this tab keeps of the stream it started. */
const keptHere = (page: Page) => page.evaluate(() => sessionStorage.getItem("seazn.quick-match.stream"));

/** The camera of the match's newest stream, as the fake ingest knows it. */
async function newestCamera(m: Match): Promise<{ id: string; uid: string }> {
  const [camera] = await withDb((sql) => sql<{ id: string; uid: string }[]>`
    select i.id, i.ingest_input_id as uid from fixture_stream_inputs i join fixture_stream_sessions s on s.id = i.session_id
     where s.competition_id = ${m.competitionId} and i.role = 'camera' order by s.created_at desc limit 1`);
  expect(camera, "the stream's camera").toBeTruthy();
  return camera!;
}
/** The fake ingest finishes that camera's recording, and it is locked. The recording's id. */
async function finishRecording(page: Page, camera: { id: string; uid: string }): Promise<string> {
  const recorded = await page.request.post(`/api/internal/relay/fake-ingest/${camera.uid}`, { data: { recording: "ready" } });
  expect(recorded.status(), "the fake ingest finished a recording (RELAY_DRIVERS=fake, ENV_NAME local or ci)").toBe(200);
  const { videoId } = ((await recorded.json()) as { data: { videoId: string } }).data;
  await withDb((sql) => sql`insert into seazn_locked_videos (cf_video_id, input_row_id, locked_at, ready_at) values (${videoId}, ${camera.id}, now(), now())`);
  return videoId;
}

/** The card's player is on the server's own signed address for `videoId`. A yes or a no, so a red one never prints the address. */
const plays = (page: Page, videoId: string) => async () => {
  const src = await page.getByTestId("qm-stream-player").locator("iframe").getAttribute("src", { timeout: 1_000 }).catch(() => null);
  return src !== null && src.startsWith(`https://playback.fake.invalid/fake.${videoId}.`);
};

/** The page behind the video link: what it says it is showing, and nothing on it to press or to follow to the match. */
const watchView = (page: Page) => page.getByTestId("qm-watch-view");
async function onlyWatches(page: Page): Promise<void> {
  for (const id of ["qm-score", "qm-hero", "qm-stream-open", "qm-stream-stop", "qm-stream-share"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expect(page.locator('a[href*="/q/"], form'), "no way to the match").toHaveCount(0);
}
/** The quick match's own id. */
const quickMatchId = async (m: Match): Promise<string> =>
  (await withDb((sql) => sql<{ id: string }[]>`select id from quick_matches where competition_id = ${m.competitionId}`))[0]!.id;

const cardAboveMatch = (page: Page) => page.evaluate(() => {
  const top = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top;
  return top("qm-stream") < top("qm-hero");
});

// ===========================================================================
// 1. The whole trial
// ===========================================================================
test("a guest films three streams with no account: the phone pairs, a friend's video link turns live by itself and only watches, Score and back keeps the stream, Stop leaves the replay, and after the third the card offers a club", async ({ browser }) => {
  test.setTimeout(CLOCK.JOURNEY_MS);
  const { page, match, phone } = await setUp(browser, ["Ravi Menon", "Tom Baker"]);
  await expect(title(page), "the set-up's heading has the focus").toBeFocused();

  // The phone turning ready never takes the focus off the match's own button.
  const score = page.getByTestId("qm-hero").getByTestId("qm-score");
  await score.focus();
  await pair(page, phone);
  await expect(score, "the focus stays on Score while the card changes").toBeFocused();
  await expect(streamCard(page), "which phone, and its battery").toContainText(ui("quickMatch.stream.ready.battery", { model: "Pixel 8", battery: 87 }));

  // ── The video link, sent to a friend before anything is on air ──
  await expect(streamCard(page), "who can do what with it").toContainText(ui("quickMatch.stream.share.hint"));
  const videoPath = await sharedVideo(page);
  const friend = await person(browser, PHONE);
  const sent = await friend.goto(videoPath);
  expect((await sent!.allHeaders())["referrer-policy"], "the link is told to nobody").toBe("strict-origin");
  const html = await sent!.text();
  expect(html.includes(videoPath.slice("/watch/".length)), "PREMISE: this is the page as the server sent it").toBe(true);
  expect(html.includes(match.path.slice("/q/qm_".length)), "the match's link is not in it").toBe(false);
  expect(html.includes(await quickMatchId(match)), "nor its id").toBe(false);
  await expect(watchView(friend)).toHaveAttribute("data-step", "waiting", { timeout: NAV_MS });
  await expect(friend.getByRole("heading", { level: 1 })).toHaveText(ui("quickMatch.watch.waiting.title"));
  await onlyWatches(friend);
  await friend.evaluate(() => Object.assign(window, { openedBefore: true }));

  // ── The first stream ──
  await takeStreamSlot(POOL_HOLD);
  await goLive(page);
  await expect(title(page), "their own tap takes the focus to the card").toBeFocused();
  await expect(streamCard(page)).toContainText(uiCount("quickMatch.stream.left", FREE_STREAMS - 1));
  expect(await cardAboveMatch(page), "live: the card is above the match").toBe(true);

  const watcher = await person(browser, LAPTOP);
  await Promise.all([
    watcher.goto(match.path),
    expect(watchView(friend), "the friend's page turns live by itself").toHaveAttribute("data-step", "live", { timeout: WATCH_MS }),
  ]);
  await expect(streamCard(watcher), "the link is all a watcher needs").toHaveAttribute("data-step", "live", { timeout: NAV_MS });
  expect(await cardAboveMatch(watcher)).toBe(true);
  await expect(friend.getByRole("heading", { level: 1 }), "whose match it is").toHaveText("Ravi Menon v Tom Baker");
  const camera = await newestCamera(match);
  for (const [who, p] of [["guest", page], ["watcher", watcher], ["friend", friend]] as const) {
    await expect.poll(plays(p, camera.uid), { message: `the ${who}'s page plays the camera`, timeout: PLAYER_MS }).toBe(true);
    await expectNoHorizontalScroll(p);
  }
  await onlyWatches(friend);

  // Score, and back: a new page, and still the person filming.
  await score.click();
  await phoneStart(page).click({ timeout: NAV_MS });
  await phoneHalf(page, "home").click({ timeout: NAV_MS });
  await expect.poll(async () => {
    const [row] = await withDb((sql) => sql<{ n: number }[]>`
      select count(*)::int as n from score_events where fixture_id = ${match.fixtureId} and type = 'badminton.rally'`);
    return row!.n;
  }, { message: "the point is on the record", timeout: HOLD_MS + CALL_MS }).toBe(1);
  await phoneBackToStart(page);
  await phoneBack(page).click();
  await page.waitForURL((u) => u.pathname === match.path, { timeout: NAV_MS });
  await expect(title(page), "still on air").toHaveText(ui("quickMatch.stream.live.title"), { timeout: CALL_MS });
  await expect(page.getByTestId("qm-stream-stop"), "with Stop, as anyone with the link has it: whose stream it is, the next two say").toBeVisible();
  expect(await keptHere(page), "this tab knows the stream as its own").toBe((await sessionsOf(match))[0]!.id);
  expect(await asksAsOwner(page), "and asks about it as the one filming does, not as a watcher").toBe(true);

  // Stop. The watcher's page learns it by itself, and takes nobody's focus: there it is on nothing.
  const player = (p: Page) => p.getByTestId("qm-stream-player");
  await player(watcher).evaluate((el) => Object.assign(el, { sameNode: true }));
  await watcher.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await stop(page, match);
  await expect(streamCard(page)).toHaveAttribute("data-step", "preparing");
  await expect(title(page)).toHaveText(ui("quickMatch.stream.preparing.title"));
  await expect(streamCard(watcher)).toHaveAttribute("data-step", "preparing", { timeout: WATCH_MS });
  expect(await watcher.evaluate(() => document.activeElement === document.body), "a watcher's focus is left alone").toBe(true);
  await expect(watchView(friend)).toHaveAttribute("data-step", "preparing", { timeout: WATCH_MS });

  // The recording is ready: it plays on both pages, in the player that was there for the live.
  const videoId = await finishRecording(page, camera);
  await releaseStreamSlot();
  for (const [who, p] of [["guest", page], ["watcher", watcher]] as const) {
    await expect(streamCard(p), `the ${who}'s card turns to the replay`).toHaveAttribute("data-step", "replay", { timeout: WATCH_MS });
    await expect.poll(plays(p, videoId), { message: `the ${who}'s page plays the recording`, timeout: PLAYER_MS }).toBe(true);
  }
  expect(await player(watcher).evaluate((el) => "sameNode" in el), "the watcher's player was never rebuilt").toBe(true);
  await expect(watchView(friend), "the friend's page turns to the replay").toHaveAttribute("data-step", "replay", { timeout: WATCH_MS });
  await expect.poll(plays(friend, videoId), { message: "the friend's page plays the recording", timeout: PLAYER_MS }).toBe(true);
  await onlyWatches(friend);
  expect(await friend.evaluate(() => "openedBefore" in window), "all on the page opened before the stream: it was never loaded again").toBe(true);

  // The watcher folds the replay away: one row and no player, also after a reload, until they open it again.
  await watcher.getByTestId("qm-stream-collapse").click();
  const row = watcher.getByTestId("qm-stream-expand");
  await expect(row).toBeFocused();
  await expect(player(watcher), "nothing plays behind the row").toHaveCount(0);
  await watcher.reload();
  await expect(row, "this device remembers it").toBeVisible({ timeout: NAV_MS });
  await expect(player(watcher)).toHaveCount(0);
  await row.click();
  await expect.poll(plays(watcher, videoId), { message: "opened again, the replay plays", timeout: PLAYER_MS }).toBe(true);

  // ── The second and the third, of the same match: the phone is still there. The first replay plays on, and the new one is on its way. ──
  await takeStreamSlot(POOL_HOLD);
  for (let n = 2; n <= FREE_STREAMS; n += 1) {
    await page.getByTestId("qm-stream-open").click();
    await expect(streamCard(page), `stream ${n}: nothing to scan again`).toHaveAttribute("data-step", "ready", { timeout: CALL_MS });
    await goLive(page);
    await stop(page, match);
    await expect(streamCard(page), `stream ${n}: over`).toHaveAttribute("data-step", "preparing");
    await expect(streamCard(page), "the video above is not its replay").toContainText(ui("quickMatch.stream.preparing.again"));
    await expect.poll(plays(page, videoId), { message: "the first replay plays meanwhile", timeout: PLAYER_MS }).toBe(true);
  }

  await releaseStreamSlot();

  // ── Used ──
  await finishRecording(page, await newestCamera(match));
  await expect(streamCard(page), "its own replay ends the wait").toHaveAttribute("data-step", "used", { timeout: WATCH_MS });
  const used = page.getByTestId("qm-stream-used");
  await expect(used).toContainText(uiCount("quickMatch.stream.used.title", FREE_STREAMS));
  await expect(page.getByTestId("qm-stream-open"), "no fourth is offered").toHaveCount(0);
  const [plan] = await withDb((sql) => sql<{ credits: number }[]>`
    select int_value as credits from plan_entitlements where plan_key = 'community' and feature_key = 'streaming.credits.monthly'`);
  expect(plan?.credits, "premise: the Community plan includes Seazn credits").toBeGreaterThan(0);
  await expect(used, "the plan's own number of credits").toContainText(uiCount("quickMatch.stream.used.body", plan!.credits));

  const sessions = await sessionsOf(match);
  expect(sessions.map((s) => [s.state, s.fixture_id, s.started_at !== null]), "three streams, each on air and over").toEqual(
    Array.from({ length: FREE_STREAMS }, () => ["completed", match.fixtureId, true]));
  expect(sessions.map((s) => [s.destination_kind, s.mode, s.max_duration_minutes, s.credit_cost]), "each on Seazn, the phone's own picture, an hour, no credit").toEqual(
    Array.from({ length: FREE_STREAMS }, () => ["seazn", "passthrough", MINUTES_EACH, 0]));
  const [spent] = await withDb((sql) => sql<{ n: number }[]>`
    select count(*)::int as n from org_stream_credits where session_id = any(${sessions.map((s) => s.id)}::uuid[])`);
  expect(spent!.n, "and nothing in the credits ledger").toBe(0);

  await page.getByTestId("qm-stream-create").click();
  await page.waitForURL((u) => u.pathname === "/en/start", { timeout: NAV_MS });
  await expect(page.locator("[data-start-wizard]")).toBeVisible({ timeout: NAV_MS });
});

// ===========================================================================
// 2. The answer that came too late
// ===========================================================================
test("a Go live nobody answers in time: the guest is told it is starting, Cancel works, and the stream that starts after all turns up on their card with Stop", async ({ browser }) => {
  test.setTimeout(CLOCK.SLOW_ANSWER_MS);
  const { page, match, phone } = await setUp(browser, ["Asha Rao", "Ben Carter"]);
  await pair(page, phone);
  await takeStreamSlot(POOL_HOLD);

  // The request leaves the browser and is held on the way: the server hears of it only when it is let go.
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  let answered: number | null = null;
  await page.route((u) => /^\/q\/[^/]+\/stream\/[^/]+\/start$/.test(u.pathname), async (route) => {
    await held;
    const call = route.fetch();
    lateStart = call;
    const answer = await call;
    answered = answer.status();
    await route.fulfill({ response: answer }).catch(() => undefined);   // the browser stopped listening long ago
  });

  await page.getByTestId("qm-stream-go").click();
  await expect(title(page), "no answer in time is not a no").toHaveText(ui("quickMatch.stream.live.starting"), { timeout: CLOCK.DOOR_MS });
  await expect(streamCard(page)).toHaveAttribute("data-step", "ready");
  await expect(page.getByTestId("qm-stream-alert"), "nothing went wrong yet, so nothing says so").toHaveCount(0);
  await page.getByTestId("qm-stream-cancel").click();
  await expect(streamCard(page), "Cancel puts the offer back").toHaveAttribute("data-step", "idle");
  expect(await sessionsOf(match), "premise: the server has not been asked").toEqual([]);

  letGo();
  await expect.poll(() => answered, { message: "the late start is answered", timeout: CALL_MS }).toBe(201);
  await expect(streamCard(page), "the card finds the stream by itself").toHaveAttribute("data-step", "live", { timeout: UNANSWERED_MS });
  await expectOnAir(page);
  const [session, ...others] = await sessionsOf(match);
  expect(others, "one tap, one stream").toEqual([]);
  expect(await keptHere(page), "it is this person's own").toBe(session!.id);
  await stop(page, match);
});

// ===========================================================================
// 3. A reported video
// ===========================================================================
test("a reported video: staff find the quick match by the video link in the report, delete it while it is live, and its stream ends and both its links are dead", async ({ browser }) => {
  test.setTimeout(CLOCK.STAFF_MS);
  const sides = ["Mia Lopez", "Owen Hughes"];
  const { page, match, phone } = await setUp(browser, sides);
  await pair(page, phone);
  await takeStreamSlot(POOL_HOLD);
  await goLive(page);
  const report = decodeURIComponent((await page.getByTestId("qm-stream-report").getAttribute("href"))!);
  const link = /https?:\/\/\S+\/watch\/[A-Za-z0-9_-]{22}$/.exec(report)?.[0];
  expect(link !== undefined, "the report carries the video link").toBe(true);
  expect(report.includes(match.path.slice("/q/qm_".length)), "never the match's own").toBe(false);
  expect(report.includes(await quickMatchId(match)), "nor its id").toBe(false);
  const videoPath = new URL(link!).pathname;
  const viewer = await person(browser, PHONE);
  await viewer.goto(videoPath);
  await expect(watchView(viewer), "somebody is watching").toHaveAttribute("data-step", "live", { timeout: NAV_MS });

  const office = await browser.newContext({ storageState: EMPTY_JAR, baseURL: test.info().project.use.baseURL, viewport: LAPTOP });
  browsers.push(office);
  const staff = await office.newPage();
  await signInStaff(staff);
  await staff.goto("/admin/quick-matches");
  await staff.getByTestId("qm-find-id").fill(link!);
  await staff.getByTestId("qm-find").click();
  await staff.waitForURL((u) => u.searchParams.get("id") === link, { timeout: NAV_MS });
  const row = staff.getByTestId("qm-row");
  await expect(row, "that one, and no other").toHaveCount(1);
  for (const side of sides) await expect(row).toContainText(side);
  await expect(row.getByTestId("qm-streams"), "one stream, on air").toHaveText(/^\s*1\s*live\s*$/);

  await row.getByTestId("qm-delete").click();
  const question = staff.getByRole("alertdialog");
  await expect(question).toContainText("Delete this quick match?");
  await expect(question).toContainText("It is live now.");
  await question.getByRole("button", { name: "Delete quick match", exact: true }).click();
  await expect(row, "the match is gone from the list").toHaveCount(0, { timeout: 2 * CALL_MS });
  await expect.poll(async () => (await sessionsOf(match)).map((s) => s.state), { message: "its stream is over", timeout: CALL_MS }).toEqual(["completed"]);

  const gone = viewer.getByTestId("qm-watch-gone");
  await expect(gone, "the page somebody was watching on says so by itself").toContainText(ui("quickMatch.watch.gone.title"), { timeout: WATCH_MS });
  await expect(viewer.getByTestId("qm-stream-player")).toHaveCount(0);
  await viewer.goto(videoPath);
  await expect(gone, "and the video link opens nothing").toContainText(ui("quickMatch.watch.gone.title"), { timeout: NAV_MS });

  const late = await person(browser, PHONE);
  await late.goto(match.path);
  await expect(late.getByTestId("qm-dead-title"), "the link opens nothing").toBeVisible({ timeout: NAV_MS });
  await expect(streamCard(late)).toHaveCount(0);
});
