// Per-sport overlay PR 2, T9 Step 1 + Step 2 - THE CRICKET SEAM, on the hosts a stream really has, PHONE FIRST (R53: since Stage A
// every stream's overlay is drawn by the phone; the compositor is dormant and its half is `cricket-overlay-seam-compositor.spec.ts`).
// Run by CI only (e2e.yml, the `walkthrough` project; a new walkthrough file lands in the catch-all slice and is listed in
// `e2e-ci-wiring.test.ts`'s WALKTHROUGH_SPECS).
//
// WHAT "THE SEAM" MEANS HERE. A ball is appended through the scorer's API; a served page, opened BEFORE the first ball, draws the
// strip, the over card and the sponsor card from the realtime push; and what the page airs reaches `sponsor_assignments` and
// `sponsor_airings`. Every number the page shows is compared to `deriveCricketScorecard` folded node-side from `score_events`
// (helpers/overlay-seam-kit.ts `foldCricketTotals`) - never typed here, never read off the page under test. Every producer is the
// REAL one: the sponsors through the organiser's API, the dial, the match code, the claim through the beat route, the scoring
// through `POST /events`, the undo through `core.void` - and, for ONE leg, the cricket pad's own Take back button. What is seeded
// by SQL, and why: the paired passthrough SESSION (a session going live needs a phone publishing to the fake ingest's pool; its
// rules are proved in vitest - sponsor-airtime-emitter.spec.ts does the same).
//
//   P1  PHONE, paired live session, a sponsor at every tier, Busy. (a) over 0 ball by ball: the strip equals the fold after every
//       ball; the over card reaches `hold` and leaves after OVER_CARD_HOLD_MS; the break's card airs in its tier's look; no frame
//       holds the over card and a sponsor card together (frames observed > 0); ONE `sponsor_assignments` row for the card's moment
//       with the tier's style; ONE `writer='phone'` `sponsor_airings` row for it, carrying the id the TITLE carried. (d) R40 on
//       over 1, past the cooldown: a wicket taken back while its slab is on air (pulled, never replayed; the re-recorded wicket
//       airs once); the over's last ball taken back on the REAL pad while its over card is on air (card pulled, the unaired
//       assignment deleted, no sponsor card, no airing row; the re-bowled ball airs its card once).
//   P2  BROWSER host (its own fixture, `?key=` as the Stream panel's OBS tab copies it): the same checks, ONE assignment row and
//       ZERO `sponsor_airings` rows. A second page on the same fixture is the phone's with NO pairing: it DOES POST its card's
//       start and end (the page cannot know it is unpaired), each answered 404 and dropped; a replay of its own batch is
//       `no_session`; still no row.
//   P3  HEALTH words on the phone: `seazn-overlay:ready`, then (E0, the phone row) the channel cut gives `seazn-overlay:stale` inside
//       the health rule and not before it, and the restore gives `seazn-overlay:fresh` on the rejoin.
//   P4  PARTNER only (fixture C), phone: the page draws a CHIP and the assignment and the phone's airing row carry `chip`.
//
// ONE BUDGET RULE (AGENTS.md class 20): every wait below is a sum of declared constants (the kit's `seamClock`), so moving a hold
// moves its budget. The MEASURED push lag of a run (`ℓ`, the time from a ball's append to the strip equalling the fold) is the
// sharp number; `PUSH_CEILING_MS` (one keepalive) is only the ceiling that names a push as broken, by name.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { builtinModules } from "@seazn/engine/sports";
import { fixturePath, withDb } from "../helpers";
import { OVERLAY_BRIDGE_BUILD } from "../realtime-propagation-kit";
import { PUSH_STEP_MS, type OverlayRig } from "../overlay-kit";
import {
  BOUNDARY_OVER,
  COOLDOWN_PAST_MS,
  DETECT_SLACK_MS,
  DOT_OVER,
  MINOR_CARD_LIFE_MS,
  OVER_CARD_LIFE_MS,
  PUSH_CEILING_MS,
  QUEUE_AHEAD_MS,
  SEED_MS,
  SLAB_LIFE_MS,
  SPONSOR_LEAVE_MS,
  WRITE_MS,
  airLife,
  airingsFor,
  assignmentsFor,
  bowlBall,
  bowlOver,
  endPairedSession,
  expectStripEqualsFold,
  foldCricketTotals,
  installSeamRecorder,
  isOverCardId,
  isSlabIdOf,
  isSponsorCardId,
  overToSponsorHoldMs,
  pairedPhoneSession,
  phoneKeyOf,
  phoneOverlayPath,
  pullSeam,
  seedSeamRig,
  seqOfEvent,
  slabIdOf,
  slabSecondBeatIdOf,
  stripFor,
  stripOf,
  undoPullMs,
  voidEvent,
  type BallSpec,
  type SeamRecord,
  type SeamRig,
} from "../helpers/overlay-seam-kit";
import { E2E_BRIDGE_PATH } from "../../src/components/overlay/live/e2e-bridge-transport";
import { STALE_AFTER_MS } from "../../src/components/overlay/live/overlay-health";
import { OVERLAY_MOMENT_FOLD_MS } from "../../src/components/overlay/moment-timing";
import { E2E_BRIDGE_RETRY_MS, KEEPALIVE_MS } from "../../src/lib/realtime-events";
import { OVER_CARD_HOLD_MS } from "../../src/lib/overlay-end-of-over";
import { OVERLAY_KEY_PARAM } from "../../src/lib/realtime-purpose";
import { SPONSOR_STYLE_BY_TIER } from "../../src/lib/sponsor-plan";
import { SPONSOR_TIERS, type SponsorTier } from "../../src/lib/sponsor-tiers";
import { OVERLAY_TITLE_PREFIX } from "../../src/lib/overlay-title";

const EMPTY_JAR = { cookies: [], origins: [] };
/** The page loads, joins and mounts (the emitter spec's own allowance). */
const LOAD_MS = 45_000;

/** The size the cricket module DECLARES for an over's end (the engine's own declaration, never typed here). */
function breakSize(kind: string): "minor" | "major" {
  const declared = builtinModules.find((m) => m.key === "cricket")?.naturalBreaks?.kinds.find((k) => k.kind === kind);
  if (declared === undefined) throw new Error(`cricket declares no "${kind}" break`);
  return declared.size;
}

/** `request` is what the page SENT (its batch); `body` is what it was answered, null when the browser aborted the body (a 4xx the page
 *  drops without reading). */
type AiringPost = { status: number; request: unknown; body: unknown };

interface OverlayPage {
  ctx: BrowserContext;
  page: Page;
  /** Every `POST …/overlay/airings` the page made and what the route answered. */
  posts: AiringPost[];
}

/** An anonymous 1920x1080 browser on an overlay URL, the recorder installed BEFORE any app code, the page's airing POSTs watched at
 *  the network, and the page joined to its channel (on CI's bridge build it MUST: there is no poll to fall back on, T2). */
async function openOverlay(browser: Browser, fixtureId: string, url: string, label: string): Promise<OverlayPage> {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: EMPTY_JAR });
  const page = await ctx.newPage();
  await page.addInitScript(installSeamRecorder);
  const posts: AiringPost[] = [];
  page.on("response", async (res) => {
    if (res.request().method() !== "POST" || !res.url().includes(`/api/v1/public/fixtures/${fixtureId}/overlay/airings`)) return;
    let request: unknown = null;
    try {
      request = res.request().postDataJSON();
    } catch {
      request = null;
    }
    posts.push({ status: res.status(), request, body: await res.json().catch(() => null) });
  });
  const opened = await page.goto(url, { waitUntil: "domcontentloaded", timeout: LOAD_MS });
  expect(opened?.status(), `${label}: the door opens the page`).toBe(200);
  await expect(page.getByTestId("ovl-root"), `${label}: the page drew`).toHaveCount(1, { timeout: LOAD_MS });
  await expect(page.getByTestId("cricket-design"), `${label}: the page under test draws cricket's own design`).toHaveCount(1, { timeout: LOAD_MS });
  // The channel, read off the page itself. Required on a bridge build; otherwise declared.
  const until = Date.now() + LOAD_MS;
  let transport: string | null = null;
  while (Date.now() < until) {
    transport = await page.getByTestId("ovl-root").getAttribute("data-transport");
    if (transport === "realtime" || transport === "bridge") break;
    await page.waitForTimeout(250);
  }
  if (transport !== "realtime" && transport !== "bridge") {
    expect(OVERLAY_BRIDGE_BUILD, `${label}: the page never joined a channel (data-transport ${transport}); a bridge build must`).toBe(false);
    test.info().annotations.push({ type: "realtime-unavailable", description: `${label}: data-transport ${transport}` });
    test.skip(true, `${label}: no realtime channel on the page (declared above): a ball could never reach it`);
  }
  return { ctx, page, posts };
}

/** Poll the page's recorder until `pick` answers a value; answers it. */
async function waitRec<T>(page: Page, pick: (r: SeamRecord) => T | null | undefined | false, message: string, timeout: number): Promise<T> {
  await expect.poll(async () => (pick(await pullSeam(page)) ? "found" : "pending"), { message, timeout, intervals: [100] }).toBe("found");
  return pick(await pullSeam(page)) as T;
}

/** The phase's on-air time, off the recorder: from its first entry to the next entry (any change after it). */
function phaseMs(rec: SeamRecord, match: (id: string) => boolean, phase: string): number | null {
  const i = rec.onair.findIndex((e) => match(e.id) && e.phase === phase);
  if (i < 0) return null;
  const next = rec.onair[i + 1];
  return next === undefined ? null : next.t - rec.onair[i]!.t;
}

const pageNow = (page: Page): Promise<number> => page.evaluate(() => performance.now());

/** Past a deadline, in real time (the cooldown is judged on the server's clock over the events' own times). */
async function waitPast(page: Page, deadline: number): Promise<void> {
  const ms = deadline - Date.now();
  if (ms > 0) await page.waitForTimeout(ms);
}

/** The tier of a sponsor id (the rotation picks it: the test reads it back, never predicts it). */
async function tierOf(sponsorId: string): Promise<SponsorTier> {
  const [row] = await withDb((sql) => sql<{ tier: SponsorTier }[]>`select tier from sponsors where id = ${sponsorId}`);
  expect(row, `premise: sponsor ${sponsorId} exists`).toBeTruthy();
  return row!.tier;
}

/** Bowl `balls` as over `over`, and after each ball prove the strip equals the engine's fold. Answers the event ids, the largest
 *  measured push lag (the time from the append returning to the strip equalling the fold) and how many strips it compared. */
async function bowlChecked(
  seed: SeamRig,
  page: Page,
  over: number,
  bowler: string,
  balls: readonly BallSpec[],
  label: string,
): Promise<{ ids: string[]; lagMs: number; compared: number }> {
  let lagMs = 0;
  let compared = 0;
  const ids = await bowlOver(
    seed.ownerRequest,
    seed.rig.fixtureId,
    over,
    { striker: seed.people.striker, nonStriker: seed.people.nonStriker, bowler },
    balls,
    async (ballInOver) => {
      const sentAt = Date.now();
      await expectStripEqualsFold(page, seed.rig.fixtureId, `${label} ball ${ballInOver}`, PUSH_CEILING_MS + WRITE_MS);
      lagMs = Math.max(lagMs, Date.now() - sentAt);
      compared++;
    },
  );
  expect(lagMs, `${label}: the measured push lag ℓ stays under one keepalive (${PUSH_CEILING_MS} ms) - a slower push is no push`).toBeLessThan(PUSH_CEILING_MS);
  return { ids, lagMs, compared };
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe("the cricket overlay seam, phone first", () => {
  test("P1 phone host, paired live session, a sponsor at every tier, Busy: strip = fold, the over card holds and leaves, the break's card airs in its tier's look, one assignment, one phone airing; then R40 - a wicket and the over's end taken back", async ({ browser }) => {
    expect(breakSize("over_end"), "premise: an over's end is the cricket module's MINOR break (its card's hold, and the cooldown that thins the next one)").toBe("minor");
    // The seed; the writes; the page; over 0 to its card's leave; the cooldown; the wicket leg; the pad leg (its own page and the
    // card's whole life); the re-bowled ball's card; and a minute's slack.
    test.setTimeout(
      SEED_MS + (2 * SPONSOR_TIERS.length + 4) * WRITE_MS + LOAD_MS +
        overToSponsorHoldMs("phone") + SPONSOR_LEAVE_MS + 6 * WRITE_MS +
        (COOLDOWN_PAST_MS + WRITE_MS) +
        (2 * PUSH_CEILING_MS + 6 * SLAB_LIFE_MS + 8 * WRITE_MS) +
        (2 * LOAD_MS + 4 * WRITE_MS + 2 * SLAB_LIFE_MS + OVER_CARD_LIFE_MS + MINOR_CARD_LIFE_MS) +
        (overToSponsorHoldMs("phone") + SPONSOR_LEAVE_MS) + 60_000,
    );
    const owner = await browser.newContext({ storageState: EMPTY_JAR });
    const ownerPage = await owner.newPage();
    let phone: OverlayPage | null = null;
    let pad: Page | null = null;
    let sid: string | null = null;
    try {
      const seed = await seedSeamRig(ownerPage, SPONSOR_TIERS, "p1");
      const { rig, people } = seed;
      expect(new Set(seed.sponsors.map((s) => s.tier)), "premise: a sponsor is ticked at every tier").toEqual(new Set(SPONSOR_TIERS));
      const session = await pairedPhoneSession(ownerPage, seed);
      sid = session.sid;
      // THE PAGE, opened BEFORE the first ball.
      phone = await openOverlay(browser, rig.fixtureId, phoneOverlayPath(rig.fixtureId, session.key), "P1 phone");
      const page = phone.page;
      const startedFrames = (await pullSeam(page)).frames;
      expect(startedFrames, "anti-vacuity: the recorder is running before the first ball").toBeGreaterThan(0);

      // ---- (a) over 0, ball by ball.
      const over0 = await bowlChecked(seed, page, 0, people.bowlerA, BOUNDARY_OVER, "over 0");
      expect(over0.compared, "anti-vacuity: a strip was compared after every ball").toBe(BOUNDARY_OVER.length);
      const over0EndedAt = Date.now();
      // The over card: on air, reaches `hold`, holds its hold, leaves.
      await waitRec(page, (r) => airLife(r, isOverCardId).find((l) => l.phases.includes("hold")), "over 0's card reaches hold", overToSponsorHoldMs("phone"));
      await waitRec(page, (r) => (r.onair.at(-1) !== undefined && !isOverCardId(r.onair.at(-1)!.id) ? true : null), "over 0's card leaves", OVER_CARD_LIFE_MS + 2 * WRITE_MS);
      const afterCard = await pullSeam(page);
      const heldMs = phaseMs(afterCard, isOverCardId, "hold");
      expect(heldMs, "the over card's hold phase ended and was measured").not.toBeNull();
      expect(heldMs!, `the over card held for OVER_CARD_HOLD_MS (${OVER_CARD_HOLD_MS}) before leaving`).toBeGreaterThanOrEqual(OVER_CARD_HOLD_MS - 100);
      expect(airLife(afterCard, isOverCardId), "exactly one over card aired for one over").toHaveLength(1);

      // The break's card, in its tier's look. The assignment row is the card's own moment id.
      const card = await waitRec(page, (r) => r.sponsor.find((e) => e.present && e.phase === "hold"), "the break's sponsor card reaches hold", overToSponsorHoldMs("phone"));
      const assignments = await assignmentsFor(rig.fixtureId);
      expect(assignments, "ONE sponsor_assignments row for the over's break").toHaveLength(1);
      const assigned = assignments[0]!;
      const tier = await tierOf(assigned.sponsor_id!);
      expect(SPONSOR_TIERS, "the assigned sponsor's tier is one of the tiers ticked").toContain(tier);
      expect(assigned.style, "the assignment carries the tier's style (SPONSOR_STYLE_BY_TIER)").toBe(SPONSOR_STYLE_BY_TIER[tier]);
      expect(card.style, "the card draws that style").toBe(SPONSOR_STYLE_BY_TIER[tier]);
      expect(card.tier, "and names that tier").toBe(tier);
      const sponsorOnAir = (await pullSeam(page)).onair.filter((e) => isSponsorCardId(e.id)).at(-1);
      expect(sponsorOnAir?.id, "the card on air is the assignment's moment: the page and the table agree on one id").toBe(assigned.moment_id);
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the sponsor card leaves", SPONSOR_LEAVE_MS);

      // No frame holds the over card and a sponsor card together; frames and BOTH cards were observed (the positive pair).
      const rec0 = await pullSeam(page);
      expect(rec0.overCardFrames, "anti-vacuity: frames held the over card").toBeGreaterThan(0);
      expect(rec0.sponsorCardFrames, "anti-vacuity: frames held a sponsor card").toBeGreaterThan(0);
      expect(rec0.frames, "anti-vacuity: enough frames were observed to see a card pair").toBeGreaterThan((OVER_CARD_LIFE_MS + MINOR_CARD_LIFE_MS) / 1_000);
      expect(rec0.coPresentFrames, `no rAF frame (of ${rec0.frames}) held the over card and a sponsor card together`).toBe(0);
      expect(rec0.coPresentMutations, "and no DOM mutation did either").toBe(0);

      // The title carries the same id (the phone reads it), and the writer's row is the phone's, closed, on that id.
      const titles = rec0.titles.map((t) => t.title);
      expect(titles, "the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
      expect(titles, "and the card-on word on the assignment's own moment id").toContain(`${OVERLAY_TITLE_PREFIX}card-on:${assigned.moment_id}`);
      await expect
        .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the phone's report closed one airing", timeout: SPONSOR_LEAVE_MS + PUSH_CEILING_MS, intervals: [500] })
        .toBe(1);
      const rows0 = await airingsFor(rig.fixtureId);
      expect(rows0, "ONE sponsor_airings row for the one card that aired").toHaveLength(1);
      expect(rows0[0], "written by the PHONE, in the tier's look, on the assignment's moment and sponsor").toMatchObject({
        writer: "phone",
        style: SPONSOR_STYLE_BY_TIER[tier],
        moment_id: assigned.moment_id,
        sponsor_id: assigned.sponsor_id,
        cut_short: false,
      });
      expect(phone.posts.length, "anti-vacuity: the page POSTed its showing (start and end)").toBeGreaterThanOrEqual(2);
      for (const p of phone.posts) {
        expect(p.status, JSON.stringify(p.body)).toBe(200);
        expect(p.body, "every item written or a repeat, none refused").toMatchObject({ refused: 0, why: [] });
      }

      // ---- (d) R40 on over 1, past the cooldown (so its break is eligible and an assignment is written).
      await waitPast(page, over0EndedAt + COOLDOWN_PAST_MS);
      // The pad, opened BEFORE the over is bowled: its Take back is the real one, and its ledger must be current.
      pad = await ownerPage.context().newPage();
      await pad.setViewportSize({ width: 1280, height: 900 });
      await pad.goto(await fixturePath(ownerPage.request, rig.fixtureId));
      await expect(pad.locator('[data-testid="score-pad"]'), "the cricket pad drew").toBeVisible({ timeout: LOAD_MS });

      // (d1) a WICKET, taken back by `core.void` through the API while its slab is on air.
      const lags: number[] = [over0.lagMs];
      const wicketBall: BallSpec = { bat: 0, wicket: { out: people.striker, incoming: people.incoming } };
      const over1: BallSpec[] = [{ bat: 0 }, wicketBall, { bat: 0 }, { bat: 0 }, { bat: 2 }, { bat: 4, boundary: 4 }];
      // Ball 1, then the wicket ball by itself, so the slab can be watched.
      const sendBall = (spec: BallSpec, n: number, striker: string): Promise<string> =>
        bowlBall(ownerPage.request, rig.fixtureId, { over: 1, ballInOver: n, striker, nonStriker: people.nonStriker, bowler: people.bowlerB }, spec);
      await sendBall(over1[0]!, 1, people.striker);
      await expectStripEqualsFold(page, rig.fixtureId, "over 1 ball 1", PUSH_CEILING_MS + WRITE_MS);
      const wicketId = await sendBall(over1[1]!, 2, people.striker);
      // The slab is named by the LEDGER SEQ of the event that raised it (over 0's four raised a `:ball` slab of its own, and the page's
      // ids are `${seq}:ball`, `:ball.bis` for the second beat: R58 gave a four, a six and a wicket ONE slot).
      const wicketSeq = await seqOfEvent(rig.fixtureId, wicketId);
      const wicketSlab = isSlabIdOf(wicketSeq);
      await waitRec(page, (r) => airLife(r, wicketSlab).at(0)?.firstAt, "the wicket slab is on air", PUSH_CEILING_MS + SLAB_LIFE_MS);
      expect(airLife(await pullSeam(page), wicketSlab)[0]!.id, "premise: the slab on air is the wicket's FIRST beat, on the event's own seq").toBe(slabIdOf(wicketSeq));
      const voidSentAtPage = await pageNow(page);
      const voidSentAtNode = Date.now();
      await voidEvent(ownerPage.request, rig.fixtureId, wicketId);
      const afterVoid = await foldCricketTotals(rig.fixtureId);
      expect(afterVoid.wickets, "premise: the engine's fold has taken the wicket back").toBe(0);
      await expect
        .poll(async () => stripOf(page), { message: "the strip takes the wicket back (the fold's score, 0 wickets)", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [100] })
        .toEqual(stripFor(afterVoid));
      lags.push(Date.now() - voidSentAtNode);
      const lagMs = Math.max(...lags);
      // ONE entry across BOTH beats: the voided event's second beat was queued behind its first and was pulled with it (never aired).
      const slabs = airLife(await pullSeam(page), wicketSlab);
      expect(slabs, "the taken-back wicket's slab aired once (its first beat; the pending second beat was pulled with it)").toHaveLength(1);
      await waitRec(page, (r) => (r.onair.at(-1) !== undefined && !wicketSlab(r.onair.at(-1)!.id) ? true : null), "the slab is gone", SLAB_LIFE_MS + WRITE_MS);
      const pulled = airLife(await pullSeam(page), wicketSlab)[0]!;
      expect(pulled.firstAt, "premise: the slab was on air when the void was sent").toBeLessThan(voidSentAtPage);
      expect(
        pulled.lastAt - voidSentAtPage,
        `the slab left within the undo's pull of the send (push lag ℓ ${lagMs} ms + one fold ${OVERLAY_MOMENT_FOLD_MS} ms): it was PULLED, not left to ride out its ${SLAB_LIFE_MS} ms`,
      ).toBeLessThanOrEqual(undoPullMs("phone", lagMs));
      expect(pulled.ms, `a pulled slab's life is under a whole slab's (${SLAB_LIFE_MS} ms): ℓ ${lagMs} ms was too slow to witness a pull if this fails`).toBeLessThan(SLAB_LIFE_MS);
      console.log(`P1 wicket undo: ℓ ${lagMs} ms, pull bound ${undoPullMs("phone", lagMs)} ms, slab life ${pulled.ms.toFixed(0)} of ${SLAB_LIFE_MS} ms`);
      // Never replayed: a whole slab life later, still the one entry.
      await page.waitForTimeout(SLAB_LIFE_MS + PUSH_STEP_MS / 5);
      expect(airLife(await pullSeam(page), wicketSlab), "NEGATIVE: the voided wicket's slab is never replayed, and its second beat never aired").toHaveLength(1);
      // POSITIVE pair: the same ball re-recorded is a NEW event and airs on its own ids - BOTH beats, once each (nothing pulled it).
      // Without this pair "the voided one's second beat never aired" would hold of a page that never airs a second beat at all.
      const redoneSeq = await seqOfEvent(rig.fixtureId, await sendBall(wicketBall, 2, people.striker));
      expect(redoneSeq, "premise: the re-recorded wicket is a NEW ledger event (a void never returns a seq, a redo never reuses it)").toBeGreaterThan(wicketSeq);
      expect(slabIdOf(redoneSeq), "the re-recorded wicket is a NEW moment, not the voided one's id").not.toBe(slabIdOf(wicketSeq));
      await waitRec(page, (r) => airLife(r, isSlabIdOf(redoneSeq)).at(0)?.firstAt, "the re-recorded wicket airs", PUSH_CEILING_MS + SLAB_LIFE_MS);
      await waitRec(
        page,
        (r) => airLife(r, (id) => id === slabSecondBeatIdOf(redoneSeq)).at(0)?.firstAt,
        "the re-recorded wicket's second beat airs behind its first",
        SLAB_LIFE_MS + 2 * OVERLAY_MOMENT_FOLD_MS + WRITE_MS,
      );
      await page.waitForTimeout(SLAB_LIFE_MS + OVERLAY_MOMENT_FOLD_MS);
      expect(
        airLife(await pullSeam(page), isSlabIdOf(redoneSeq)).map((l) => l.id),
        "and airs once: its first beat, then its second, each once",
      ).toEqual([slabIdOf(redoneSeq), slabSecondBeatIdOf(redoneSeq)]);
      expect(airLife(await pullSeam(page), wicketSlab), "the voided wicket's slab is still the one entry").toHaveLength(1);
      await expectStripEqualsFold(page, rig.fixtureId, "over 1 after the re-recorded wicket", PUSH_CEILING_MS + WRITE_MS);

      // (d2) the over's LAST ball, taken back on the REAL pad while its over card is on air. Balls 3-5 first.
      // The wicket is in; the new batter faces the rest of the over.
      const striker = people.incoming;
      for (const [i, b] of over1.slice(2, 5).entries()) await sendBall(b, i + 3, striker);
      await expectStripEqualsFold(page, rig.fixtureId, "over 1 ball 5", PUSH_CEILING_MS + WRITE_MS);
      const padRibbon = pad.locator('[data-role="v3-ribbon"]');
      // A Take back voids the LATEST event the pad knows, so the click is made only on a pad whose ledger holds the over's last ball.
      // On CI the pad hears no other client's write: its realtime channel is the e2e stub host's (the trace shows the websocket
      // refused, and `events?since_seq=` once per `padPollMs()`), so a pad that follows the API-written ball by its POLL learns of it
      // up to 15 s late - after the over card (5.5 s) is gone. So the over's last ball is a FOUR, whose slab (two beats, 5 s) the queue
      // airs AHEAD of the over card, and the pad is re-read the way a scorer's reload reads it (a fresh load takes the ledger as it
      // stands) while the slab is on air. The ribbon names the ball by its OWN text - "4 runs", from the BallSpec - which no earlier ball
      // wrote (a dot against a dot cannot tell a current pad from a stale one: the first CI run's red).
      const lastBall = over1[5]!;
      expect(lastBall.boundary, "premise: the over's last ball is a boundary (its slab queues ahead of the card; its ribbon text is its own)").toBe(lastBall.bat);
      // No trailing `\b`: the ribbon is the headline span and the Take back button in one element, and their text runs together
      // ("Ball recorded — 4 runsTake back" - the second CI run's red). The leading `\b` keeps "14 runs" from standing in for "4 runs".
      const lastRibbon = new RegExp(`\\b${lastBall.bat} runs`);
      const lastId = await sendBall(lastBall, 6, striker);
      await pad.reload();
      await expect(pad.locator('[data-testid="score-pad"]'), "the cricket pad drew again").toBeVisible({ timeout: LOAD_MS });
      await expect(padRibbon, "the pad's ribbon names the over's last ball (its ledger is current)").toContainText(lastRibbon, { timeout: WRITE_MS });
      const closingMoment = await waitRec(
        page,
        (r) => (airLife(r, isOverCardId).length === 2 ? airLife(r, isOverCardId).at(-1) : null),
        "over 1's card is on air",
        PUSH_CEILING_MS + QUEUE_AHEAD_MS + OVER_CARD_LIFE_MS,
      );
      // The break is ASSIGNED (its card has not aired): the assignment the take back must delete.
      await expect.poll(async () => (await assignmentsFor(rig.fixtureId)).length, { message: "over 1's break was assigned before its card could air", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [100] }).toBe(2);
      const undone = (await assignmentsFor(rig.fixtureId)).find((a) => a.moment_id !== assigned.moment_id)!;
      const takeBack = pad.locator('[data-role="v3-ribbon"]').getByRole("button", { name: "Take back", exact: true });
      const padAtPage = await pageNow(page);
      const padAtNode = Date.now();
      expect((await pullSeam(page)).onair.at(-1)?.id, "premise: over 1's card is ON AIR when the pad's Take back is clicked (a take back after it left proves no pull)").toBe(closingMoment.id);
      await takeBack.click();
      await expect
        .poll(
          async () => (await withDb((sql) => sql<{ event_id: string }[]>`select payload->>'event_id' as event_id from score_events where fixture_id = ${rig.fixtureId} and type = 'core.void' order by seq desc limit 1`))[0]?.event_id,
          { message: "the pad's Take back voided the over's LAST ball", timeout: WRITE_MS * 2, intervals: [100] },
        )
        .toBe(lastId);
      await expectStripEqualsFold(page, rig.fixtureId, "over 1 after the pad's Take back", PUSH_CEILING_MS + WRITE_MS);
      const padLagMs = Date.now() - padAtNode;
      const cardLife = airLife(await pullSeam(page), isOverCardId).at(-1)!;
      expect(cardLife.id, "the card pulled is over 1's").toBe(closingMoment.id);
      await waitRec(page, (r) => (r.onair.at(-1) !== undefined && !isOverCardId(r.onair.at(-1)!.id) ? true : null), "the over card is gone", OVER_CARD_LIFE_MS);
      const gone = airLife(await pullSeam(page), isOverCardId).at(-1)!;
      expect(gone.lastAt - padAtPage, `the card left within the undo's pull of the click (ℓ ${padLagMs} ms)`).toBeLessThanOrEqual(undoPullMs("phone", padLagMs));
      expect(gone.ms, `a pulled card's life is under a whole card's (${OVER_CARD_LIFE_MS} ms)`).toBeLessThan(OVER_CARD_LIFE_MS - DETECT_SLACK_MS / 2);
      console.log(`P1 pad undo: click-to-fold ℓ ${padLagMs} ms, pull bound ${undoPullMs("phone", padLagMs)} ms, card life ${gone.ms.toFixed(0)} of ${OVER_CARD_LIFE_MS} ms`);
      // The unaired assignment is DELETED; no sponsor card follows; no airing row for the undone break's moment.
      await expect
        .poll(async () => (await assignmentsFor(rig.fixtureId)).map((a) => a.moment_id), { message: "the undone break's unaired assignment is deleted", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [250] })
        .toEqual([assigned.moment_id]);
      const sponsorsBefore = (await pullSeam(page)).sponsor.length;
      await page.waitForTimeout(OVER_CARD_LIFE_MS + MINOR_CARD_LIFE_MS);
      const quiet = await pullSeam(page);
      expect(quiet.sponsor.length, "NEGATIVE: no sponsor card appeared after the over's end was taken back").toBe(sponsorsBefore);
      expect((await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === undone.moment_id), "no airing row for the undone break").toHaveLength(0);
      // POSITIVE pair: the ball re-bowled ends the over again and its card airs ONCE.
      await sendBall(over1[5]!, 6, striker);
      const reCard = await waitRec(page, (r) => r.sponsor.slice(sponsorsBefore).find((e) => e.present && e.phase === "hold"), "the re-bowled over's break card airs", overToSponsorHoldMs("phone"));
      expect(reCard.present, "the re-bowled ball's card airs").toBe(true);
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the re-bowled card leaves", SPONSOR_LEAVE_MS);
      await expect
        .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "two closed phone airings in all: over 0's and the re-bowled over's", timeout: SPONSOR_LEAVE_MS + PUSH_CEILING_MS, intervals: [500] })
        .toBe(2);
      const finalRows = await airingsFor(rig.fixtureId);
      expect(finalRows.every((a) => a.writer === "phone"), "every row is the phone's").toBe(true);
      expect(new Set(finalRows.map((a) => a.moment_id)).size, "two DISTINCT moments").toBe(2);
      expect(finalRows.map((a) => a.moment_id), "none is the undone break's").not.toContain(undone.moment_id);
      const fin = await pullSeam(page);
      expect(fin.coPresentFrames + fin.coPresentMutations, "still no frame held both cards, across both overs").toBe(0);
      const checked = `strips compared ${over0.compared + 6}, frames ${fin.frames}, over-card frames ${fin.overCardFrames}, sponsor-card frames ${fin.sponsorCardFrames}, assignments ${(await assignmentsFor(rig.fixtureId)).length}, airing rows ${finalRows.length}, airing POSTs ${phone.posts.length}`;
      console.log(`P1 checked: ${checked}`);
      test.info().annotations.push({ type: "checked", description: checked });
    } finally {
      await pad?.close().catch(() => {});
      await phone?.ctx.close().catch(() => {});
      await endPairedSession(sid);
      await owner.close();
    }
  });

  test("P2 browser host (its own fixture, the OBS tab's signed key): the same checks, one assignment, ZERO airing rows; the unpaired phone page's airing POSTs are refused no_session and still write nothing", async ({ browser }) => {
    expect(breakSize("over_end")).toBe("minor");
    test.setTimeout(
      SEED_MS + (2 * SPONSOR_TIERS.length + 4) * WRITE_MS + 2 * LOAD_MS + overToSponsorHoldMs("browser") + SPONSOR_LEAVE_MS + 6 * WRITE_MS + 60_000,
    );
    const owner = await browser.newContext({ storageState: EMPTY_JAR });
    const ownerPage = await owner.newPage();
    let obs: OverlayPage | null = null;
    let phone: OverlayPage | null = null;
    try {
      const seed = await seedSeamRig(ownerPage, SPONSOR_TIERS, "p2");
      const { rig, people } = seed;
      const obsUrl = await obsUrlOf(ownerPage, rig);
      const parsed = new URL(obsUrl);
      expect(parsed.searchParams.get(OVERLAY_KEY_PARAM), "the OBS URL carries the fixture's signed key").toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(parsed.searchParams.get("host"), "premise: the OBS URL is the BROWSER host's, not the phone's").not.toBe("phone");
      // Two hosts of one fixture: the OBS browser, and a phone page that has no pairing at all.
      obs = await openOverlay(browser, rig.fixtureId, obsUrl, "P2 browser");
      const unpairedKey = await phoneKeyOf(rig.fixtureId);
      phone = await openOverlay(browser, rig.fixtureId, phoneOverlayPath(rig.fixtureId, unpairedKey), "P2 unpaired phone");
      const page = obs.page;

      const over0 = await bowlChecked(seed, page, 0, people.bowlerA, BOUNDARY_OVER, "browser over 0");
      expect(over0.compared, "anti-vacuity: a strip was compared after every ball").toBe(BOUNDARY_OVER.length);
      await waitRec(page, (r) => airLife(r, isOverCardId).find((l) => l.phases.includes("hold")), "the over card reaches hold", overToSponsorHoldMs("browser"));
      await waitRec(page, (r) => (r.onair.at(-1) !== undefined && !isOverCardId(r.onair.at(-1)!.id) ? true : null), "the over card leaves", OVER_CARD_LIFE_MS + 2 * WRITE_MS);
      const afterCard = await pullSeam(page);
      expect(phaseMs(afterCard, isOverCardId, "hold")!, `held OVER_CARD_HOLD_MS (${OVER_CARD_HOLD_MS})`).toBeGreaterThanOrEqual(OVER_CARD_HOLD_MS - 100);
      const card = await waitRec(page, (r) => r.sponsor.find((e) => e.present && e.phase === "hold"), "the break's sponsor card reaches hold", overToSponsorHoldMs("browser"));
      const assignments = await assignmentsFor(rig.fixtureId);
      expect(assignments, "ONE sponsor_assignments row for the over's break (two hosts of the fixture planned it once)").toHaveLength(1);
      const tier = await tierOf(assignments[0]!.sponsor_id!);
      expect(assignments[0]!.style, "the tier's style").toBe(SPONSOR_STYLE_BY_TIER[tier]);
      expect(card.style, "the browser page draws that style").toBe(SPONSOR_STYLE_BY_TIER[tier]);
      expect(card.tier).toBe(tier);
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the sponsor card leaves", SPONSOR_LEAVE_MS);
      const rec = await pullSeam(page);
      expect(rec.overCardFrames, "anti-vacuity: frames held the over card").toBeGreaterThan(0);
      expect(rec.sponsorCardFrames, "anti-vacuity: frames held a sponsor card").toBeGreaterThan(0);
      expect(rec.frames, "anti-vacuity: frames observed").toBeGreaterThan((OVER_CARD_LIFE_MS + MINOR_CARD_LIFE_MS) / 1_000);
      expect(rec.coPresentFrames + rec.coPresentMutations, "no frame held the over card and a sponsor card together").toBe(0);
      expect(rec.titles.map((t) => t.title), "the browser page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);

      // The phone page without a pairing: its card words are written and its airing POSTs are REFUSED, counted - and no row exists.
      const phoneRec = await pullSeam(phone.page);
      expect(phoneRec.titles.map((t) => t.title), "the unpaired phone page wrote its health word too").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
      // The page DOES report (its key is a real door key; nothing on the page knows it is unpaired): a start when its card holds and
      // an end when it leaves, each answered 404 by the route and each DROPPED (a 4xx but 429 is never retried). The refusal's BODY
      // is not read off the page's own request: the page drops a 404 without reading it, so the browser aborts that body
      // (`net::ERR_ABORTED` in the trace) and `response.json()` is empty. The word is read off a replay of the page's own batch.
      await expect
        .poll(() => phone!.posts.length, { message: "the unpaired phone page POSTed its showing's start and its end", timeout: SPONSOR_LEAVE_MS + PUSH_CEILING_MS, intervals: [250] })
        .toBeGreaterThanOrEqual(2);
      const reported = phone.posts.flatMap((p) => (p.request as { items?: { kind: string }[] } | null)?.items ?? []);
      expect(reported.map((i) => i.kind), "the page reported the ONE card's start, then its end").toEqual(["start", "end"]);
      expect(phone.posts.map((p) => p.status), "every POST of the unpaired page was refused 404: no phone session of its key's code is streaming").toEqual(phone.posts.map(() => 404));
      expect(phone.posts.filter((p) => p.status === 200), "NEGATIVE: none of the unpaired page's POSTs was accepted").toHaveLength(0);
      const replay = await phone.page.request.post(`/api/v1/public/fixtures/${rig.fixtureId}/overlay/airings`, {
        headers: { authorization: `Bearer ${unpairedKey}` },
        data: { items: reported },
      });
      expect(replay.status(), "the page's own batch, sent again with its key, is refused the same way").toBe(404);
      expect(await replay.json(), "and the word is no_session (the key reads the fixture; no phone session of its code runs)").toMatchObject({ code: "no_session" });
      expect(await airingsFor(rig.fixtureId), "ZERO sponsor_airings rows on a browser host and an unpaired phone").toHaveLength(0);
      expect(await assignmentsFor(rig.fixtureId), "and still ONE assignment").toHaveLength(1);
      const checked = `strips compared ${over0.compared}, frames ${rec.frames}, unpaired POSTs ${phone.posts.length} (all 404) + 1 replay (no_session), assignments 1, airing rows 0`;
      console.log(`P2 checked: ${checked}`);
      test.info().annotations.push({ type: "checked", description: checked });
    } finally {
      await obs?.ctx.close().catch(() => {});
      await phone?.ctx.close().catch(() => {});
      await owner.close();
    }
  });

  test("P3 health words on the phone: ready, then the channel cut gives stale inside the health rule and not before it, and the restore gives fresh on the rejoin (E0, the phone row)", async ({ browser }) => {
    test.skip(!OVERLAY_BRIDGE_BUILD, "E0 cuts the e2e realtime bridge's channel: it needs a bridge build (CI's e2e jobs)");
    test.setTimeout(SEED_MS + 8 * WRITE_MS + LOAD_MS + STALE_AFTER_MS + KEEPALIVE_MS + 3_000 + 2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS + 60_000);
    const owner = await browser.newContext({ storageState: EMPTY_JAR });
    const ownerPage = await owner.newPage();
    let phone: OverlayPage | null = null;
    let cut = false;
    const bridge = (fixtureId: string, method: "DELETE" | "POST") =>
      ownerPage.request.fetch(`${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(`fixture:${fixtureId}`)}${method === "POST" ? "&restore=1" : ""}`, { method });
    let fixtureId = "";
    try {
      const seed = await seedSeamRig(ownerPage, [], "p3");
      fixtureId = seed.rig.fixtureId;
      phone = await openOverlay(browser, fixtureId, phoneOverlayPath(fixtureId, await phoneKeyOf(fixtureId)), "P3 phone");
      const page = phone.page;
      const ready = `${OVERLAY_TITLE_PREFIX}ready`;
      const stale = `${OVERLAY_TITLE_PREFIX}stale`;
      const fresh = `${OVERLAY_TITLE_PREFIX}fresh`;
      await waitRec(page, (r) => r.titles.find((t) => t.title === ready), "the phone page wrote its ready word", LOAD_MS);
      expect((await pullSeam(page)).titles.filter((t) => t.title === stale), "nothing stale while the channel is up").toHaveLength(0);

      // THE CUT: the bridge ends this fixture's open stream and refuses its reconnects.
      const cutAtPage = await pageNow(page);
      const res = await bridge(fixtureId, "DELETE");
      expect(res.status(), "the bridge's cut").toBe(200);
      cut = true;
      const { ended } = (await res.json()) as { ended: number };
      expect(ended, "the cut ended the page's open stream").toBeGreaterThan(0);
      const staleEntry = await waitRec(page, (r) => r.titles.find((t) => t.title === stale), "stale within the health rule", STALE_AFTER_MS + KEEPALIVE_MS + 3_000);
      const staleAfter = staleEntry.t - cutAtPage;
      console.log(`P3 stale after ${staleAfter.toFixed(0)} ms of a cut channel (${ended} stream(s) ended)`);
      expect(staleAfter, "never sooner than the rule allows: the last heard came at most one keepalive before the cut").toBeGreaterThanOrEqual(STALE_AFTER_MS - KEEPALIVE_MS);
      expect((await pullSeam(page)).titles.filter((t) => t.title === stale), "one stale edge, written once").toHaveLength(1);

      // THE RESTORE: the bridge client recreates its refused source every E2E_BRIDGE_RETRY_MS; the first let through joins.
      const restoredAtPage = await pageNow(page);
      expect((await bridge(fixtureId, "POST")).status(), "the bridge's restore").toBe(200);
      cut = false;
      const freshEntry = await waitRec(
        page,
        (r) => r.titles.find((t) => t.title === fresh && t.t > staleEntry.t),
        "fresh again on the rejoin",
        2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS,
      );
      console.log(`P3 fresh ${(freshEntry.t - restoredAtPage).toFixed(0)} ms after the restore`);
      expect((await pullSeam(page)).titles.filter((t) => t.title === stale), "the restore wrote no second stale").toHaveLength(1);
      const words = (await pullSeam(page)).titles.map((t) => t.title);
      expect(words.indexOf(ready), "ready came first").toBeLessThan(words.indexOf(stale));
      expect(words.indexOf(stale), "then stale").toBeLessThan(words.lastIndexOf(fresh));
    } finally {
      if (cut && fixtureId !== "") await bridge(fixtureId, "POST").catch(() => null);
      await phone?.ctx.close().catch(() => {});
      await owner.close();
    }
  });

  test("P4 a partner-only roster, Busy, phone host: the break's card is a CHIP, and so are the assignment's and the phone's airing row's style", async ({ browser }) => {
    expect(SPONSOR_STYLE_BY_TIER.partner, "premise: the partner tier's look is the chip (R10)").toBe("chip");
    test.setTimeout(
      SEED_MS + (SPONSOR_TIERS.length + 6) * WRITE_MS + LOAD_MS + overToSponsorHoldMs("phone") + SPONSOR_LEAVE_MS + 60_000,
    );
    const owner = await browser.newContext({ storageState: EMPTY_JAR });
    const ownerPage = await owner.newPage();
    let phone: OverlayPage | null = null;
    let sid: string | null = null;
    try {
      const seed = await seedSeamRig(ownerPage, ["partner"], "p4");
      const { rig, people } = seed;
      const session = await pairedPhoneSession(ownerPage, seed);
      sid = session.sid;
      phone = await openOverlay(browser, rig.fixtureId, phoneOverlayPath(rig.fixtureId, session.key), "P4 phone");
      const page = phone.page;
      const over0 = await bowlChecked(seed, page, 0, people.bowlerA, DOT_OVER, "chip over 0");
      expect(over0.compared, "anti-vacuity: a strip was compared after every ball").toBe(DOT_OVER.length);
      const card = await waitRec(page, (r) => r.sponsor.find((e) => e.present && e.phase === "hold"), "the break's card reaches hold", overToSponsorHoldMs("phone"));
      expect(card.style, "the phone DRAWS a chip").toBe("chip");
      expect(card.tier, "for the partner tier").toBe("partner");
      const assignments = await assignmentsFor(rig.fixtureId);
      expect(assignments, "ONE assignment").toHaveLength(1);
      expect(assignments[0]!.style, "the assignment's style is chip").toBe("chip");
      expect(assignments[0]!.sponsor_id, "and it is the one sponsor ticked").toBe(seed.sponsors[0]!.id);
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the chip leaves", SPONSOR_LEAVE_MS);
      await expect
        .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the phone's report closed the chip's airing", timeout: SPONSOR_LEAVE_MS + PUSH_CEILING_MS, intervals: [500] })
        .toBe(1);
      const rows = await airingsFor(rig.fixtureId);
      expect(rows, "ONE phone airing row").toHaveLength(1);
      expect(rows[0], "style chip, on the assignment's moment").toMatchObject({ writer: "phone", style: "chip", moment_id: assignments[0]!.moment_id, cut_short: false });
      const rec = await pullSeam(page);
      expect(rec.sponsorCardFrames, "anti-vacuity: frames held the chip").toBeGreaterThan(0);
      expect(rec.coPresentFrames + rec.coPresentMutations, "no frame held the over card and the chip together").toBe(0);
    } finally {
      await phone?.ctx.close().catch(() => {});
      await endPairedSession(sid);
      await owner.close();
    }
  });
});

/** The OBS URL as the organiser copies it: the Stream panel's OBS tab link field, once the panel has filled in its origin. */
async function obsUrlOf(page: Page, rig: OverlayRig): Promise<string> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(await fixturePath(page.request, rig.fixtureId));
  await expect(page.locator('[data-role="console-scoring"], [data-role="console-panel-bar"]').first(), "the fixture console rendered").toBeAttached({ timeout: 30_000 });
  const control = page.locator('[data-role="fixture-stream"]:visible, [data-role="fixture-stream-phone"]:visible');
  await expect(control, "the fixture page offers Stream").toHaveCount(1, { timeout: 30_000 });
  await control.click();
  await page.locator('[data-testid="stream-tab-obs"]').click();
  await expect(page.locator('[data-testid="stream-tab-obs"]')).toHaveAttribute("aria-selected", "true");
  const origin = new URL(page.url()).origin;
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const field = page.locator('[data-testid="stream-link"]');
  await expect(field, "the panel's link names this deployment's overlay route").toHaveValue(new RegExp(`^${escaped}/overlay/fixtures/${rig.fixtureId}\\?`), { timeout: 30_000 });
  return field.inputValue();
}
