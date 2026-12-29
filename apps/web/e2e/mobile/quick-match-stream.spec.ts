// The quick match page's camera card at every width: the offer, open and folded away, the set-up with its code, Go live with Share video,
// on air, the replay, and every free stream used; then the page behind that video link: waiting, with a video, and gone (design
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md; what the two do is walkthrough/quick-match-stream.spec.ts).
//
// NOTHING GOES LIVE here: the whole site has three places for guests. The card on air, its replay, the used one and the watch page's video are
// answers of their own doors, stood in for; that a real stream gives those answers is the walkthrough's.
//
// NOTHING CLIPPED is the scan of quick-match.spec.ts (`qmNotClipped`). That file runs where the card is not, so the card and the page behind
// the link are held to it here.
//
// WHERE IT RUNS. The card exists only where streaming is on. The e2e-mobile job's server has it off, so there this SKIPS by name; e2e.yml's
// e2e-seazn job, the one with SEAZN_HOSTED_LIVE=true, runs it at all seven widths, and its must-have-RUN step reds when a width is skipped or
// missing. Where streaming is on, a page without the card fails here: nothing in this file looks at whether it is there first.
//
// A file of its own, not a case in quick-match.spec.ts, because that job picks its specs by file, never by title.
import { test, expect, type Locator } from "@playwright/test";
import { expectNoHorizontalScroll } from "../helpers";
import { disposeFakePhones, fakeCapturePhone, newPhoneRequest } from "../helpers/fake-capture-phone";
import { anonymousBrowser, askForCode, makeQuickMatch, openStreamCard, sharedVideo, streamCard, ui, uiCount } from "../helpers/quick-match-guest";
import { CARD_CASE_MS, WATCH_MS } from "../helpers/quick-match-stream-clock";
import { NAV_MS } from "../helpers/seazn-hosted-clock";
import { QUICK_MATCH_STREAM_MAX } from "../../src/lib/quick-match-constants";
import type { WatchedStream } from "../../src/lib/quick-match-watch";
import type { GuestStream } from "../../src/server/usecases/quick-match-stream";
import { hitFloor, paintedInsideViewport, projectTag, projectViewport, qmNotClipped } from "./_shared";

test.skip(process.env.SEAZN_HOSTED_LIVE !== "true", "streaming is off here, so the page has no camera card (e2e.yml's e2e-seazn job runs this)");

/** A long name: the card carries both on its picture. */
const SIDES = ["Priya Raghunathan & Tomasz Wisniewski", "The Extraordinarily Long-Named Doubles Pair"];
/** The house floor for a tap. */
const FINGER = 44;

test("the camera card (the offer, folded away and remembered, the set-up, Go live and Share video, on air, the replay, every stream used) and the page behind the video link hold at this width, every control 44px, nothing clipped or past the edge", async ({ browser }) => {
  test.setTimeout(CARD_CASE_MS);
  const ctx = await anonymousBrowser(browser, projectViewport()!);
  try {
    const page = await ctx.newPage();
    const { path: home, fixtureId } = await makeQuickMatch(page, "Friday badminton at the Harbourside", SIDES);
    const card = streamCard(page);
    let boxes = 0;
    let controls = 0;
    let scans = 0;
    const holds = async (step: string, tappable: Record<string, Locator>): Promise<void> => {
      await expect(card, `the card at ${step}`).toHaveAttribute("data-step", step, { timeout: NAV_MS });
      await expectNoHorizontalScroll(page);
      boxes += await paintedInsideViewport(card, `the card at ${step}, ${projectTag()}`);
      await qmNotClipped(page, '[data-testid="qm-stream"]', `the card at ${step}`);
      scans += 1;
      for (const [name, control] of Object.entries(tappable)) {
        await hitFloor(control, name, FINGER);
        controls += 1;
      }
    };

    const offer = { "Live Stream": page.getByTestId("qm-stream-open"), "the close button": page.getByTestId("qm-stream-collapse") };
    // It starts closed: one row, with Beta and what is left on it.
    const row = page.getByTestId("qm-stream-expand");
    await holds("idle", { "the closed card": row });
    await expect(row).toContainText(ui("quickMatch.stream.beta"));
    await openStreamCard(page);
    await holds("idle", offer);

    // Folded away again: the page remembers it, and the row opens the card, which then stays open.
    await page.getByTestId("qm-stream-collapse").click();
    await expect(row, "the row takes the focus of the button that is gone").toBeFocused();
    await expect(row).toContainText(ui("quickMatch.stream.idle.title"));
    await expect(row).toContainText(uiCount("quickMatch.stream.left", QUICK_MATCH_STREAM_MAX));
    await holds("idle", { "the folded card": row });
    await expect(page.getByTestId("qm-stream-open"), "the rest of the card is folded away").toHaveCount(0);
    await page.reload();
    await expect(row, "still folded on the next visit").toBeVisible({ timeout: NAV_MS });
    await openStreamCard(page);
    await expect(page.getByTestId("qm-stream-collapse")).toBeFocused();
    await page.reload();
    await expect(page.getByTestId("qm-stream-collapse"), "still open on the next visit").toBeVisible({ timeout: NAV_MS });
    await holds("idle", offer);

    const qrText = await askForCode(page);
    await expect(card, "who can watch is said before anything is filmed").toContainText(ui("quickMatch.stream.notice"));
    await holds("setup", { Cancel: page.getByTestId("qm-stream-cancel") });

    const phone = await fakeCapturePhone(page, await newPhoneRequest(new URL(page.url()).origin), { qrText });
    expect((await phone.claim("new")).status, "the phone's first beat is taken").toBe(200);
    phone.keepAlive("publishing");
    await holds("ready", {
      "Go live": page.getByTestId("qm-stream-go"), "Share video": page.getByTestId("qm-stream-share"), "Cancel, when ready": page.getByTestId("qm-stream-cancel"),
    });
    await expect(card, "what the video link can do").toContainText(ui("quickMatch.stream.share.hint"));
    expect(boxes, "anti-vacuity: boxes measured").toBeGreaterThan(20);

    const path = await sharedVideo(page);

    // ── On air, then the replay: what the card's next look answers, stood in for ──
    const over: GuestStream = {
      available: true, left: QUICK_MATCH_STREAM_MAX - 1, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: fixtureId, replays: [fixtureId], replayComingFixtureId: null,
    };
    const expiresAt = new Date(Date.now() + 3_000_000).toISOString();
    let state: GuestStream = { ...over, active: { fixtureId, sessionId: "00000000-0000-4000-9000-000000000001", state: "live", endsAt: expiresAt } };
    let video: object = { live: { src: "https://playback.fake.invalid/live", expiresAt }, replay: [], session: { state: "live", wentLive: true } };
    await page.route((u) => u.pathname === `${home}/stream/${fixtureId}/video`, (route) => route.fulfill({ json: { ok: true, data: video } }));
    await page.route((u) => u.pathname === `${home}/stream`, (route) => route.fulfill({ json: { ok: true, data: state } }));
    await holds("live", { Stop: page.getByTestId("qm-stream-stop"), "Share video, on air": page.getByTestId("qm-stream-share") });
    video = { live: null, replay: [{ src: "https://playback.fake.invalid/part", expiresAt, partNo: 1, player: "embed" }], session: { state: "completed", wentLive: true } };
    // Two matches have a replay: a button for each, above the video.
    state = { ...over, replays: [fixtureId, "00000000-0000-4000-8000-000000000002"] };
    const matchButtons = page.getByTestId("qm-stream-replays").getByRole("button");
    await expect(matchButtons, "one button per match").toHaveCount(2, { timeout: WATCH_MS });
    await holds("replay", { "the other match's replay": matchButtons.last(), "Share video, the replay": page.getByTestId("qm-stream-share"), "the close button, the replay": page.getByTestId("qm-stream-collapse") });

    // Every free stream is used and there is nothing to watch: the card learns it from the tap, as when somebody else with the link took the last.
    state = { ...over, left: 0, videoFixtureId: null, replays: [] };
    await page.getByTestId("qm-stream-open").click();
    await holds("used", { "Create your club": page.getByTestId("qm-stream-create"), "the close button, all used": page.getByTestId("qm-stream-collapse") });
    await expect(page.getByTestId("qm-stream-title"), "the used card itself, not one under a replay").toHaveText(uiCount("quickMatch.stream.used.title", QUICK_MATCH_STREAM_MAX));

    // ── The page behind the video link ──
    const watch = await ctx.newPage();
    const view = watch.getByTestId("qm-watch");
    const watchHolds = async (what: string, tappable: Record<string, Locator>): Promise<void> => {
      await expectNoHorizontalScroll(watch);
      boxes += await paintedInsideViewport(view, `the watch page, ${what}, ${projectTag()}`);
      await qmNotClipped(watch, '[data-testid="qm-watch"]', `the watch page, ${what}`);
      scans += 1;
      for (const [name, control] of Object.entries(tappable)) {
        await hitFloor(control, name, FINGER);
        controls += 1;
      }
    };
    const logo = watch.getByRole("link", { name: "Seazn Sports" });
    boxes = 0;
    await watch.goto(path);
    await expect(watch.getByRole("heading", { level: 1 })).toHaveText(ui("quickMatch.watch.waiting.title"), { timeout: NAV_MS });
    await watchHolds("waiting", { "the logo": logo });

    const replay: WatchedStream = { step: "replay", match: { fixtureId, home: SIDES[0]!, away: SIDES[1]! }, earlier: false,
      replays: [{ fixtureId, home: SIDES[0]!, away: SIDES[1]! }, { fixtureId: "00000000-0000-4000-8000-000000000002", home: SIDES[1]!, away: SIDES[0]! }] };
    await watch.route((u) => u.pathname === `${path}/stream`, (route) => route.fulfill({ json: { ok: true, data: replay } }));
    const part = (partNo: number) => ({ src: "https://playback.fake.invalid/part", expiresAt: new Date(Date.now() + 3_600_000).toISOString(), partNo, player: "embed" });
    await watch.route((u) => u.pathname === `${path}/stream/${fixtureId}/video`, (route) => route.fulfill({ json: { ok: true, data: { live: null, replay: [part(1), part(2)], session: { state: "completed", wentLive: true } } } }));
    await watch.route((u) => u.host === "playback.fake.invalid", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>video</title>" }));
    await expect(watch.getByRole("heading", { level: 1 }), "it turns by itself").toHaveText(`${SIDES[0]} v ${SIDES[1]}`, { timeout: WATCH_MS });
    const parts = watch.getByRole("tab");
    await expect(parts, "a replay in two parts").toHaveCount(2);
    await watchHolds("a video under long names", { "Report this video": watch.getByTestId("qm-watch-report"), "a part of the replay": parts.first(), "another match's replay": watch.getByTestId("qm-stream-replays").getByRole("button").last() });
    expect((await parts.first().boundingBox())!.x, "only the video touches the edge").toBeGreaterThanOrEqual(12);
    const [player, room] = [await watch.getByTestId("qm-stream-player").boundingBox(), projectViewport()!.width];
    expect(player!.width, "the video takes the whole width of a phone").toBeGreaterThanOrEqual(room < 640 ? room - 0.5 : room - 2 * 16 - 0.5);

    await watch.goto(`/watch/${"A".repeat(22)}`);
    await expect(watch.getByTestId("qm-watch-gone")).toContainText(ui("quickMatch.watch.gone.title"), { timeout: NAV_MS });
    await watchHolds("gone", { "the logo again": logo });

    expect(boxes, "anti-vacuity: the watch page's boxes").toBeGreaterThan(12);
    expect(controls, "anti-vacuity: controls measured").toBe(22);
    expect(scans, "anti-vacuity: the card nine times, the watch page three").toBe(12);
  } finally {
    try {
      await disposeFakePhones();
    } finally {
      await ctx.close();
    }
  }
});
