// The quick match page's camera card at every width: the offer, open and folded away, the set-up with its code, and Go live with Share
// video; then the page behind that video link: waiting, with a video, and gone (design
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md; what the two do is walkthrough/quick-match-stream.spec.ts).
//
// NOTHING GOES LIVE here: the whole site has three places for guests. The watch page's video is an answer of its own door, stood in for; that
// a real stream gives that answer is the walkthrough's.
//
// WHERE IT RUNS. The card exists only where streaming is on. The e2e-mobile job's server has it off, so there this SKIPS by name; e2e.yml's
// e2e-seazn job, the one with SEAZN_HOSTED_LIVE=true, runs it at all seven widths, and its must-have-RUN step reds when a width is skipped or
// missing. Where streaming is on, a page without the card fails here: nothing in this file looks at whether it is there first.
//
// A file of its own, not a case in quick-match.spec.ts, because that job picks its specs by file, never by title.
import { test, expect, type Locator } from "@playwright/test";
import { expectNoHorizontalScroll } from "../helpers";
import { disposeFakePhones, fakeCapturePhone, newPhoneRequest } from "../helpers/fake-capture-phone";
import { anonymousBrowser, askForCode, makeQuickMatch, sharedVideo, streamCard, ui, uiCount } from "../helpers/quick-match-guest";
import { CARD_CASE_MS, WATCH_MS } from "../helpers/quick-match-stream-clock";
import { NAV_MS } from "../helpers/seazn-hosted-clock";
import { QUICK_MATCH_STREAM_MAX } from "../../src/lib/quick-match-constants";
import type { WatchedStream } from "../../src/lib/quick-match-watch";
import { hitFloor, paintedInsideViewport, projectTag, projectViewport } from "./_shared";

test.skip(process.env.SEAZN_HOSTED_LIVE !== "true", "streaming is off here, so the page has no camera card (e2e.yml's e2e-seazn job runs this)");

/** A long name: the card carries both on its picture. */
const SIDES = ["Priya Raghunathan & Tomasz Wisniewski", "The Extraordinarily Long-Named Doubles Pair"];
/** The house floor for a tap. */
const FINGER = 44;

test("the camera card (the offer, folded away and remembered, the set-up, Go live and Share video) and the page behind the video link hold at this width, every control 44px, nothing past the edge", async ({ browser }) => {
  test.setTimeout(CARD_CASE_MS);
  const ctx = await anonymousBrowser(browser, projectViewport()!);
  try {
    const page = await ctx.newPage();
    const { fixtureId } = await makeQuickMatch(page, "Friday badminton at the Harbourside", SIDES);
    const card = streamCard(page);
    let boxes = 0;
    let controls = 0;
    const holds = async (step: string, tappable: Record<string, Locator>): Promise<void> => {
      await expect(card, `the card at ${step}`).toHaveAttribute("data-step", step, { timeout: NAV_MS });
      await expectNoHorizontalScroll(page);
      boxes += await paintedInsideViewport(card, `the card at ${step}, ${projectTag()}`);
      for (const [name, control] of Object.entries(tappable)) {
        await hitFloor(control, name, FINGER);
        controls += 1;
      }
    };

    const offer = { "Live Stream": page.getByTestId("qm-stream-open"), "the close button": page.getByTestId("qm-stream-collapse") };
    await holds("idle", offer);

    // Folded away: one row, with what is left on it; the page remembers it, and the row opens the card again.
    await page.getByTestId("qm-stream-collapse").click();
    const row = page.getByTestId("qm-stream-expand");
    await expect(row, "the row takes the focus of the button that is gone").toBeFocused();
    await expect(row).toContainText(ui("quickMatch.stream.idle.title"));
    await expect(row).toContainText(uiCount("quickMatch.stream.left", QUICK_MATCH_STREAM_MAX));
    await holds("idle", { "the folded card": row });
    await expect(page.getByTestId("qm-stream-open"), "the rest of the card is folded away").toHaveCount(0);
    await page.reload();
    await expect(row, "still folded on the next visit").toBeVisible({ timeout: NAV_MS });
    await row.click();
    await expect(page.getByTestId("qm-stream-collapse")).toBeFocused();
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

    // ── The page behind the video link ──
    const path = await sharedVideo(page);
    const watch = await ctx.newPage();
    const view = watch.getByTestId("qm-watch");
    const watchHolds = async (what: string, tappable: Record<string, Locator>): Promise<void> => {
      await expectNoHorizontalScroll(watch);
      boxes += await paintedInsideViewport(view, `the watch page, ${what}, ${projectTag()}`);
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

    const replay: WatchedStream = { step: "replay", match: { fixtureId, home: SIDES[0]!, away: SIDES[1]! }, earlier: false };
    await watch.route((u) => u.pathname === `${path}/stream`, (route) => route.fulfill({ json: { ok: true, data: replay } }));
    const part = (partNo: number) => ({ src: "https://playback.fake.invalid/part", expiresAt: new Date(Date.now() + 3_600_000).toISOString(), partNo, player: "embed" });
    await watch.route((u) => u.pathname === `${path}/stream/${fixtureId}/video`, (route) => route.fulfill({ json: { ok: true, data: { live: null, replay: [part(1), part(2)], session: { state: "completed", wentLive: true } } } }));
    await watch.route((u) => u.host === "playback.fake.invalid", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>video</title>" }));
    await expect(watch.getByRole("heading", { level: 1 }), "it turns by itself").toHaveText(`${SIDES[0]} v ${SIDES[1]}`, { timeout: WATCH_MS });
    const parts = watch.getByRole("tab");
    await expect(parts, "a replay in two parts").toHaveCount(2);
    await watchHolds("a video under long names", { "Report this video": watch.getByTestId("qm-watch-report"), "a part of the replay": parts.first() });
    expect((await parts.first().boundingBox())!.x, "only the video touches the edge").toBeGreaterThanOrEqual(12);
    const [player, room] = [await watch.getByTestId("qm-stream-player").boundingBox(), projectViewport()!.width];
    expect(player!.width, "the video takes the whole width of a phone").toBeGreaterThanOrEqual(room < 640 ? room - 0.5 : room - 2 * 16 - 0.5);

    await watch.goto(`/watch/${"A".repeat(22)}`);
    await expect(watch.getByTestId("qm-watch-gone")).toContainText(ui("quickMatch.watch.gone.title"), { timeout: NAV_MS });
    await watchHolds("gone", { "the logo again": logo });

    expect(boxes, "anti-vacuity: the watch page's boxes").toBeGreaterThan(12);
    expect(controls, "anti-vacuity: controls measured").toBe(13);
  } finally {
    try {
      await disposeFakePhones();
    } finally {
      await ctx.close();
    }
  }
});
