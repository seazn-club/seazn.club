// Per-sport overlay GROUPS 1-2, G8 - THE SEAM PROOF PER HOST for the clock-and-goal design (football, ice hockey) and the set design
// (badminton, volleyball, tennis), PHONE FIRST then the browser host (R53: since Stage A every stream's overlay is drawn by the phone; the
// compositor is dormant and appears only in `cricket-overlay-seam-compositor.spec.ts`'s ice hockey case, G8 (c)'s second host).
// Run by CI only (e2e.yml, the `walkthrough` project; listed in `e2e-ci-wiring.test.ts`'s WALKTHROUGH_SPECS). Needs no stream slot (a paired
// passthrough session is SEEDED, never started: `pairedPhoneSession`).
//
// WHAT "THE SEAM" MEANS HERE (AGENTS.md class 1). An event the scorer's API appends reaches a SERVED page opened BEFORE the first event, and
// the page draws it through the REAL producers (consumer -> wire -> core -> design), and what the page airs reaches
// `sponsor_assignments` / `sponsor_airings`. Every figure the page shows is held to the ENGINE's own fold, node-side (`foldSummary`: the
// module's `foldMatch` + `summaryOf` over `score_events`, voids and Corrects resolved by the engine) - never typed, never read off the page
// under test. Every producer is the real one: the sponsors through the organiser's API, the dial, the match code, the scoring through
// `POST /events`, the undo through `core.void`, the Correct through ONE request naming `replaces_event_id` (R55), the pairing through the
// beat route. What is SEEDED by SQL, and why: the paired passthrough SESSION (a session going live needs a phone publishing to the fake
// ingest's pool; its rules are proved in vitest - `cricket-overlay-seam.spec.ts` does the same).
//
//   F1  FOOTBALL (a)+(e)+(g), each host: a goal (the GOAL slab with its minute, the bug equal to the fold, the minor break's sponsor look,
//       ONE assignment); R40 - the next goal taken back ON AIR (slab pulled, the first goal's score stays, the undone goal's sponsor never
//       holds, its assignment DELETED, the re-recorded goal airs once and writes one new assignment); the pad's Correct while the slab is on
//       air (ONE hold whose headline swaps GOAL -> OWN GOAL, the bug equal to the fold of the corrected rows, no second assignment); the
//       Correct of a FINISHED goal re-airs nothing (counted over > 0 frames). Step 2: the page's health word `seazn-overlay:ready`.
//   F2  FOOTBALL half time (a): the clock cell reads HT, the break card holds BREAK_CARD_HOLD_MS, THEN the title sponsor's look; no frame holds
//       the card and a sponsor together (0 of > 0); ONE `<seq>:sponsor.half_time` assignment, the airing rows the host's contract.
//   H1  ICE HOCKEY (c) + the shoot-out tracker: a minor penalty's power-play timer counts down against the clock; a period end - card, then
//       the title; the airing contract per host; an undo of the period end while its CARD is on air -> card pulled, no sponsor, the
//       assignment DELETED; a shoot-out to sudden death: the tracker's tally equals the ledger's.
//   B1  BADMINTON (b): rallies to the interval (card, then ONE rotation look), the server marker follows the last rally's winner, a game's end
//       (card, then the title), one assignment per break.
//   V1  VOLLEYBALL (f) R40: the set-winning point taken back ON AIR (card pulled, the finished column removed, the live cell back to the
//       pre-point fold, the set-end sponsor never holds and its assignment is DELETED); win it again -> the card then the sponsor once each.
//   T1  TENNIS (d): the toss card before the first point (the side the toss named); NO changeover after the set's first game (ITF Rule 29(a)),
//       a changeover card where the engine opens each one (the wire's `breaksOpened`, never a game number typed here); the points cell through
//       deuce and advantage equal to the engine's game; the set's end card.
//   S1  STALE (G10 F2): the channel cut gives the stale MARKER (`ovl-stale`, role=status) beside the still-drawn score and NO centred card; the
//       restore takes it away. (Bridge builds only: it cuts the e2e realtime bridge's channel.)
//
// AIRING CONTRACT PER HOST, as the code runs (a deviation from the plan's "ZERO airings on the phone", recorded in the handback): a PAIRED
// phone session's page POSTs its cards' start and end and the route writes `sponsor_airings` with `writer = 'phone'` (cricket P1 proves it); the
// BROWSER host writes none (cricket P2). Both write ONE `sponsor_assignments` row per break. The compositor writes `writer = 'compositor'` rows.
//
// ONE BUDGET RULE (AGENTS.md class 20): every wait is a sum of declared constants (the kit's `seamClock`), so moving a hold moves its budget.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { OVERLAY_BRIDGE_BUILD } from "../realtime-propagation-kit";
import { PUSH_STEP_MS } from "../overlay-kit";
import {
  COOLDOWN_PAST_MS,
  DETECT_SLACK_MS,
  MINOR_CARD_LIFE_MS,
  PUSH_CEILING_MS,
  SEED_MS,
  SLAB_LIFE_MS,
  WRITE_MS,
  airingsFor,
  assignmentsFor,
  endPairedSession,
  hostLag,
  pairedPhoneSession,
  seqOfEvent,
  sponsorLeaveMs,
  undoPullMs,
} from "../helpers/overlay-seam-kit";
import {
  G12_BADMINTON,
  G12_FOOTBALL,
  G12_ICEHOCKEY,
  G12_TENNIS,
  G12_VOLLEYBALL,
  bigOf,
  boxCells,
  breakCardLife,
  breakSizeOf,
  breaksOpenedByNewest,
  correctEvent,
  enWord,
  foldSummary,
  installG12Recorder,
  obsUrlOf,
  phoneOverlayPath,
  playUntilBreak,
  pullG12,
  seedG12Rig,
  sendEvent,
  shootoutAttempts,
  slabLife,
  voidEvent,
  waitG12,
  type G12Rig,
} from "../helpers/group12-seam-kit";
import { E2E_BRIDGE_PATH } from "../../src/components/overlay/live/e2e-bridge-transport";
import { STALE_AFTER_MS } from "../../src/components/overlay/live/overlay-health";
import { OVERLAY_MOMENT_FOLD_MS } from "../../src/components/overlay/moment-timing";
import { E2E_BRIDGE_RETRY_MS, KEEPALIVE_MS } from "../../src/lib/realtime-events";
import { BREAK_CARD_HOLD_MS } from "../../src/lib/overlay-break-card";
import { OVERLAY_TITLE_PREFIX } from "../../src/lib/overlay-title";
import { SPONSOR_STYLE_BY_TIER, type BreakSize } from "../../src/lib/sponsor-plan";
import { SPONSOR_TIERS, type SponsorTier } from "../../src/lib/sponsor-tiers";
import { withDb } from "../helpers";

const EMPTY_JAR = { cookies: [], origins: [] };
/** The page loads, joins and mounts (the cricket seam's own allowance). */
const LOAD_MS = 45_000;
/** The phone first (R53), then the browser host: the SAME proof twice. */
const HOSTS = ["phone", "browser"] as const;
type Host = (typeof HOSTS)[number];
/** A break card's whole life on air: fold in, its hold, fold out. */
const BREAK_CARD_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + BREAK_CARD_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
/** From the write that opens a break to its card's hold: the push, whatever slabs stand ahead in the queue (a set-won slab and a point slab),
 *  the card's fold in. */
const TO_CARD_MS = PUSH_CEILING_MS + 2 * SLAB_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
/** From the card's hold to the sponsor's: the card's rest of life and the sponsor's fold in. */
const CARD_TO_SPONSOR_MS = BREAK_CARD_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
/** One API write with its push (a point, a goal). */
const STEP_MS = WRITE_MS;
/** The slack on a test's whole budget. */
const SLACK_MS = 60_000;
/** The most advances H1's walk to the shoot-out may send (the loop's own cap): each opens at most one carded break, so the budget of the wait
 *  that follows is sized by how many it sent, and the test's whole budget by this cap. */
const SHOOTOUT_ADVANCE_CAP = 12;

interface HostPage {
  ctx: BrowserContext;
  page: Page;
  /** The paired session to end (the phone's), else null. */
  sid: string | null;
}

/** An anonymous 1920x1080 browser on the host's overlay URL, the recorder installed BEFORE any app code, the page joined to its channel (on
 *  CI's bridge build it MUST: there is no poll to fall back on). The page is opened BEFORE the first event is scored. */
async function openHost(browser: Browser, ownerPage: Page, seed: G12Rig, host: Host, designTestId: string, label: string): Promise<HostPage> {
  let url: string;
  let sid: string | null = null;
  if (host === "phone") {
    const session = await pairedPhoneSession(ownerPage, seed);
    sid = session.sid;
    url = phoneOverlayPath(seed.rig.fixtureId, session.key);
  } else {
    url = await obsUrlOf(ownerPage, seed.rig);
  }
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: EMPTY_JAR });
  const page = await ctx.newPage();
  await page.addInitScript(installG12Recorder);
  const opened = await page.goto(url, { waitUntil: "domcontentloaded", timeout: LOAD_MS });
  expect(opened?.status(), `${label}: the door opens the page`).toBe(200);
  await expect(page.getByTestId("ovl-root"), `${label}: the page drew`).toHaveCount(1, { timeout: LOAD_MS });
  await expect(page.getByTestId(designTestId), `${label}: the page draws the sport's own design (${designTestId})`).toHaveCount(1, { timeout: LOAD_MS });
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
    test.skip(true, `${label}: no realtime channel on the page (declared above): an event could never reach it`);
  }
  expect((await pullG12(page)).frames, `${label}: anti-vacuity - the recorder is running before the first event`).toBeGreaterThan(0);
  return { ctx, page, sid };
}

async function closeHost(h: HostPage | null): Promise<void> {
  if (h === null) return;
  await h.ctx.close().catch(() => {});
  await endPairedSession(h.sid);
}

const pageNow = (page: Page): Promise<number> => page.evaluate(() => performance.now());

/** The tier of a sponsor id (the rotation picks it: the test reads it back, never predicts it). */
async function tierOf(sponsorId: string): Promise<SponsorTier> {
  const [row] = await withDb((sql) => sql<{ tier: SponsorTier }[]>`select tier from sponsors where id = ${sponsorId}`);
  expect(row, `premise: sponsor ${sponsorId} exists`).toBeTruthy();
  return row!.tier;
}

/** The bug's two numerals equal the ENGINE's fold of the ledger as it stands now (clock-and-goal designs). Answers what the fold says. */
async function expectBugEqualsFold(page: Page, fixtureId: string, what: string, timeout: number): Promise<string[]> {
  let want: string[] = [];
  await expect
    .poll(
      async () => {
        want = (await foldSummary(fixtureId)).perSide.map((p) => bigOf(p.line));
        const last = (await pullG12(page)).scores.at(-1);
        const got = [last?.home ?? null, last?.away ?? null];
        return JSON.stringify(got) === JSON.stringify(want) ? "equal" : `page ${JSON.stringify(got)} vs fold ${JSON.stringify(want)}`;
      },
      { message: `${what}: the bug's score equals the module's fold of score_events`, timeout, intervals: [250] },
    )
    .toBe("equal");
  return want;
}

/** The airing rows a HOST's contract allows: the browser writes none; a paired phone writes only `writer = 'phone'` rows. */
async function expectAiringContract(host: Host, fixtureId: string, label: string): Promise<number> {
  const rows = await airingsFor(fixtureId);
  if (host === "browser") expect(rows, `${label}: the BROWSER host writes ZERO sponsor_airings rows`).toHaveLength(0);
  else for (const r of rows) expect(r.writer, `${label}: the phone writes its own rows only, never the compositor's`).toBe("phone");
  return rows.length;
}

/** The sponsor's whole airing, off the recorder: the card of the assignment's OWN moment reaches hold in its tier's look, then leaves. `size` is
 *  the break's declared size (`breakSizeOf`): the card holds `SPONSOR_HOLD_MS_BY_SIZE[size]`, a major break's longer than a minor's, so the wait for
 *  it to leave is sized the same way (a wait sized for a minor card timed out on every major break's). */
async function expectSponsorAired(page: Page, assigned: { moment_id: string; style: string; sponsor_id: string | null }, label: string, timeout: number, size: BreakSize): Promise<void> {
  const air = await waitG12(page, (r) => r.onair.find((e) => e.id === assigned.moment_id && e.phase === "hold"), `${label}: the assignment's moment (${assigned.moment_id}) reaches hold on air`, timeout);
  const hold = (await pullG12(page)).sponsor.find((e) => e.present && e.phase === "hold" && e.t >= air.t - 250);
  expect(hold, `${label}: the sponsor card is drawn at that moment`).toBeTruthy();
  const tier = await tierOf(assigned.sponsor_id!);
  expect(SPONSOR_TIERS, `${label}: the assigned sponsor's tier is a ticked tier`).toContain(tier);
  expect(assigned.style, `${label}: the assignment carries its tier's style`).toBe(SPONSOR_STYLE_BY_TIER[tier]);
  expect(hold!.style, `${label}: the card draws that style`).toBe(SPONSOR_STYLE_BY_TIER[tier]);
  await waitG12(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), `${label}: the sponsor card leaves`, sponsorLeaveMs(size));
}

/** After a break's sponsor: no frame held a break card and a sponsor card together; both were observed (the positive pair). */
async function expectNeverTogether(page: Page, label: string): Promise<void> {
  const rec = await pullG12(page);
  expect(rec.breakCardFrames, `${label}: anti-vacuity - frames held a break card`).toBeGreaterThan(0);
  expect(rec.sponsorCardFrames, `${label}: anti-vacuity - frames held a sponsor card`).toBeGreaterThan(0);
  expect(rec.coPresentFrames, `${label}: no rAF frame (of ${rec.frames}) held a break card and a sponsor card together (R11)`).toBe(0);
  expect(rec.coPresentMutations, `${label}: and no DOM mutation did either`).toBe(0);
}

// ===========================================================================================================================
// F1 + F2 - FOOTBALL
// ===========================================================================================================================
test.describe("group 1 seam: football (clock-and-goal design)", () => {
  for (const host of HOSTS) {
    test(`F1 ${host} host: a goal's slab with its minute, the bug equals the fold, one assignment; R40 a goal taken back ON AIR; the pad's Correct on air (headline swap, no second assignment); a finished goal's Correct re-airs nothing`, async ({ browser }) => {
      const goalSize = breakSizeOf("football", "after_goal");
      expect(goalSize, "premise: a goal's break is the football module's MINOR break (a rotation look, the cooldown that thins the next)").toBe("minor");
      const lag = hostLag(host);
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 8) * WRITE_MS + 2 * LOAD_MS +
          3 * (PUSH_CEILING_MS + SLAB_LIFE_MS + MINOR_CARD_LIFE_MS + sponsorLeaveMs(goalSize)) + COOLDOWN_PAST_MS + 12 * SLAB_LIFE_MS + 8 * STEP_MS +
          lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_FOOTBALL, SPONSOR_TIERS, `f1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-clock-goal", `F1 ${host}`);
        const page = h.page;
        await sendEvent(req, rig.fixtureId, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });

        // ---- (a) a goal at 38:05: the GOAL slab with its minute, then the break's rotation look.
        const at1 = { period: "H1", elapsed: 38 * 60 + 5 };
        const goal1 = await sendEvent(req, rig.fixtureId, "football.goal", { by: rig.homeEntrantId, at: at1 });
        const seq1 = await seqOfEvent(rig.fixtureId, goal1);
        await waitG12(page, (r) => r.slab.find((e) => e.present && e.seq === String(seq1) && e.phase === "hold"), "the goal's slab reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(await expectBugEqualsFold(page, rig.fixtureId, "after goal 1", PUSH_CEILING_MS + WRITE_MS), "premise: the engine counts the goal").toEqual(["1", "0"]);
        const goal1Life = slabLife(await pullG12(page), seq1);
        expect(goal1Life.kinds, "the slab is the goal's kind").toContain("goal");
        // The minute being played, as the pad says it (owner, 2026-12-27; it was the clock's own minute, R33): 38:05 -> 39'.
        expect(goal1Life.times, "the slab carries the goal's minute").toContain(`${Math.floor(at1.elapsed / 60) + 1}'`);
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, `${seq1}:sponsor.after_goal`)).length, { message: "ONE assignment for the goal's break", timeout: PUSH_CEILING_MS + MINOR_CARD_LIFE_MS, intervals: [250] })
          .toBe(1);
        const assigned1 = (await assignmentsFor(rig.fixtureId, `${seq1}:sponsor.after_goal`))[0]!;
        await expectSponsorAired(page, assigned1, "F1 goal 1", PUSH_CEILING_MS + SLAB_LIFE_MS + MINOR_CARD_LIFE_MS, goalSize);
        // Step 2: the page's health word.
        expect((await pullG12(page)).titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);

        // ---- (e) R40: goal 2, past the cooldown (so its break is eligible and an assignment IS written), taken back WHILE ITS SLAB IS ON AIR.
        await page.waitForTimeout(COOLDOWN_PAST_MS);
        const goal2 = await sendEvent(req, rig.fixtureId, "football.goal", { by: rig.homeEntrantId, at: { period: "H1", elapsed: 40 * 60 + 10 } });
        const seq2 = await seqOfEvent(rig.fixtureId, goal2);
        const moment2 = `${seq2}:sponsor.after_goal`;
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, moment2)).length, { message: "premise: goal 2's break was assigned BEFORE it is taken back (so its deletion below is not vacuous)", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [100] })
          .toBe(1);
        await waitG12(page, (r) => r.slab.find((e) => e.present && e.seq === String(seq2)), "goal 2's slab is on air", PUSH_CEILING_MS + SLAB_LIFE_MS);
        const voidAtPage = await pageNow(page);
        const voidAtNode = Date.now();
        await voidEvent(req, rig.fixtureId, goal2);
        const afterVoid = await expectBugEqualsFold(page, rig.fixtureId, "after goal 2 was taken back", PUSH_CEILING_MS + WRITE_MS);
        expect(afterVoid, "premise: the fold has taken the second goal back, the first stays (negative pair: goal 1's score is not lost)").toEqual(["1", "0"]);
        const lagMs = Date.now() - voidAtNode;
        await waitG12(page, (r) => (r.slab.at(-1)?.seq !== String(seq2) || r.slab.at(-1)?.present === false ? true : null), "goal 2's slab leaves", undoPullMs(host, lagMs) + SLAB_LIFE_MS);
        const life2 = slabLife(await pullG12(page), seq2);
        expect(life2.ms, "premise: the slab did air before it was pulled").toBeGreaterThan(0);
        expect(life2.ms, "the slab was PULLED (its life is under a whole slab's), not ridden out").toBeLessThan(SLAB_LIFE_MS);
        expect(life2.leftAt, "the recorder saw the slab leave").not.toBeNull();
        expect(life2.leftAt! - voidAtPage, `the slab left within the undo's pull (${undoPullMs(host, lagMs)} ms) of the send`).toBeLessThanOrEqual(undoPullMs(host, lagMs) + DETECT_SLACK_MS);
        // The sponsor look for the undone goal never holds, and its unaired assignment is DELETED (neither host has a row to keep it).
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, moment2)).length, { message: "the undone goal's assignment row is DELETED", timeout: PUSH_CEILING_MS + 2 * WRITE_MS, intervals: [250] })
          .toBe(0);
        await page.waitForTimeout(MINOR_CARD_LIFE_MS);
        expect((await pullG12(page)).onair.filter((e) => e.id === moment2), "NEGATIVE: the undone goal's sponsor look was never on air").toHaveLength(0);
        expect((await assignmentsFor(rig.fixtureId, `${seq1}:sponsor.after_goal`)).length, "positive pair: goal 1's assignment is untouched").toBe(1);
        // Re-record: a NEW event, its slab holds exactly once and its new break writes one new assignment.
        const at3 = { period: "H1", elapsed: 41 * 60 };
        const goal3 = await sendEvent(req, rig.fixtureId, "football.goal", { by: rig.homeEntrantId, at: at3 });
        const seq3 = await seqOfEvent(rig.fixtureId, goal3);
        expect(seq3, "premise: the re-recorded goal is a NEW ledger event").toBeGreaterThan(seq2);
        await waitG12(page, (r) => r.slab.find((e) => e.present && e.seq === String(seq3) && e.phase === "hold"), "the re-recorded goal's slab holds", PUSH_CEILING_MS + SLAB_LIFE_MS);
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, `${seq3}:sponsor.after_goal`)).length, { message: "the re-recorded goal's break wrote ONE new assignment", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [250] })
          .toBe(1);

        // ---- (g) the pad's Correct while goal 3's slab is on air: the scorer-side change is a kind change (R58) - goal -> OWN GOAL.
        const correctedId = await correctEvent(req, rig.fixtureId, goal3, "football.goal", { by: rig.homeEntrantId, ownGoal: true, at: at3 });
        expect(correctedId, "premise: the Correct wrote a replacement").not.toBe(goal3);
        const fold3 = await expectBugEqualsFold(page, rig.fixtureId, "after the on-air Correct to an own goal", PUSH_CEILING_MS + WRITE_MS);
        expect(fold3, "premise: an own goal by the home side credits the AWAY side (goal 1 still stands for home)").toEqual(["1", "1"]);
        await page.waitForTimeout(SLAB_LIFE_MS + OVERLAY_MOMENT_FOLD_MS);
        const life3 = slabLife(await pullG12(page), seq3);
        expect(life3.holds, "ONE hold: the Correct never re-airs the pop-up (R56/R58)").toBe(1);
        expect(life3.words.length, `the headline SWAPPED within the one hold (words seen: ${life3.words.join(" / ")})`).toBeGreaterThanOrEqual(2);
        expect((await assignmentsFor(rig.fixtureId, "%:sponsor.after_goal")).map((a) => a.moment_id).sort(), "a corrected break takes NO second assignment (goal 1, the re-recorded goal)").toEqual([`${seq1}:sponsor.after_goal`, `${seq3}:sponsor.after_goal`].sort());

        // A FINISHED goal corrected: nothing airs, while the score box shows the corrected total. The pad offers a Correct on the NEWEST live event
        // only (`canAmendRow`), and the engine refuses a replacement stamped before the newest accepted stamp (NON_MONOTONIC_TIME - the older goal's
        // Correct, goal 1's, was refused on CI), so the finished goal is the own goal corrected above, whose slab left a whole slab ago: it is put right
        // again - a goal for home - with its own stamp, as the pad re-sends it.
        await page.waitForTimeout(MINOR_CARD_LIFE_MS);
        const before = await pullG12(page);
        await correctEvent(req, rig.fixtureId, correctedId, "football.goal", { by: rig.homeEntrantId, at: at3 });
        const fold4 = await expectBugEqualsFold(page, rig.fixtureId, "after a finished goal's Correct", PUSH_CEILING_MS + WRITE_MS);
        expect(fold4, "premise: both goals are the home side's again (goal 1, and the corrected one back to a goal)").toEqual(["2", "0"]);
        await page.waitForTimeout(SLAB_LIFE_MS + PUSH_CEILING_MS);
        const after = await pullG12(page);
        const framesAfter = after.frames - before.frames;
        expect(framesAfter, "anti-vacuity: frames were observed after the Correct").toBeGreaterThan(0);
        expect(after.slab.slice(before.slab.length).filter((e) => e.present), `a finished goal's Correct re-airs NOTHING (0 slab frames of ${framesAfter})`).toHaveLength(0);
        await expectAiringContract(host, rig.fixtureId, "F1");
        test.info().annotations.push({ type: "checked", description: `${host}: frames ${after.frames}, slab entries ${after.slab.length}, scores compared via the fold, assignments ${(await assignmentsFor(rig.fixtureId, "%:sponsor.%")).length}` });
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });

    test(`F2 ${host} host: half time - the clock cell reads HT, the break card holds BREAK_CARD_HOLD_MS, THEN the title sponsor; never together; one half_time assignment`, async ({ browser }) => {
      const halfSize = breakSizeOf("football", "half_time");
      expect(halfSize, "premise: half time is the football module's MAJOR break (the title sponsor's first claim)").toBe("major");
      const lag = hostLag(host);
      test.setTimeout(SEED_MS + (2 * SPONSOR_TIERS.length + 6) * WRITE_MS + 2 * LOAD_MS + TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(halfSize) + lag.delayMs + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_FOOTBALL, SPONSOR_TIERS, `f2${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-clock-goal", `F2 ${host}`);
        const page = h.page;
        await sendEvent(req, rig.fixtureId, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
        const whistle = await sendEvent(req, rig.fixtureId, "football.period", { phase: "HT" });
        const seq = await seqOfEvent(rig.fixtureId, whistle);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "half_time" && e.phase === "hold"), "the half-time card reaches hold", TO_CARD_MS);
        await waitG12(page, (r) => r.clock.find((e) => e.word === enWord("overlay.clock.ht")), `the clock cell reads ${enWord("overlay.clock.ht")}`, TO_CARD_MS);
        await waitG12(page, (r) => (r.breakCard.at(-1)?.present === false ? true : null), "the card leaves", BREAK_CARD_LIFE_MS + WRITE_MS);
        const card = breakCardLife(await pullG12(page), "half_time");
        expect(card.spells, "exactly one half-time card aired").toBe(1);
        expect(card.holdMs, "the card's hold phase was measured").not.toBeNull();
        expect(card.holdMs!, `the card held BREAK_CARD_HOLD_MS (${BREAK_CARD_HOLD_MS}) before leaving`).toBeGreaterThanOrEqual(BREAK_CARD_HOLD_MS - 100);
        const assignments = await assignmentsFor(rig.fixtureId, `${seq}:sponsor.half_time`);
        expect(assignments, "ONE assignment for the half-time break").toHaveLength(1);
        expect(await tierOf(assignments[0]!.sponsor_id!), "a MAJOR break's first claim is the title tier's (spec 6.5, R21)").toBe("title");
        await expectSponsorAired(page, assignments[0]!, "F2 half time", CARD_TO_SPONSOR_MS, halfSize);
        await expectNeverTogether(page, "F2");
        if (host === "phone") {
          await expect
            .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the phone's report closed the airing", timeout: sponsorLeaveMs(halfSize) + PUSH_CEILING_MS, intervals: [500] })
            .toBe(1);
        }
        await expectAiringContract(host, rig.fixtureId, "F2");
        expect((await pullG12(page)).titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// H1 - ICE HOCKEY
// ===========================================================================================================================
test.describe("group 1 seam: ice hockey (clock-and-goal design)", () => {
  for (const host of HOSTS) {
    test(`H1 ${host} host: a minor penalty's power-play timer counts down; a period end - card, then the title; an undo of the period end on its card pulls it and deletes the assignment; a shoot-out to sudden death`, async ({ browser }) => {
      const periodEnd = breakSizeOf("icehockey", "period_end");
      expect(periodEnd, "premise: a period's end is the ice hockey module's MAJOR break").toBe("major");
      const lag = hostLag(host);
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 24) * WRITE_MS + 2 * LOAD_MS + 3 * TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(periodEnd) + 4 * BREAK_CARD_LIFE_MS +
          SHOOTOUT_ADVANCE_CAP * (CARD_TO_SPONSOR_MS + sponsorLeaveMs(periodEnd)) + lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_ICEHOCKEY, SPONSOR_TIERS, `h1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-clock-goal", `H1 ${host}`);
        const page = h.page;
        // The engine's own next advance (a declaration of the fold, never typed here).
        const advance = async (): Promise<string> => {
          const detail = (await foldSummary(rig.fixtureId)).detail as { nextAdvance?: string };
          expect(detail.nextAdvance, "premise: the engine names its next advance").toBeTruthy();
          return sendEvent(req, rig.fixtureId, "icehockey.period.advance", { to: detail.nextAdvance });
        };
        await sendEvent(req, rig.fixtureId, "icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });

        // ---- (c) a minor penalty: the power-play timer counts down against the clock. The pad stamps a penalty with the clock's reading (`at`): the
        // stamp is what makes it a TIMED suspension (the engine derives `expiresAt` from it; an unstamped one never expires, so it has no countdown
        // to draw - the pill read the strength alone on CI). The clock was started at 0, so the stamp is the period's start.
        await sendEvent(req, rig.fixtureId, "icehockey.suspension.start", { by: rig.awayEntrantId, class: "minor", at: { period: "P1", elapsed: 0 } });
        const timer = page.getByTestId("ovl-timer");
        await expect(timer, "the minor penalty draws ONE timer pill").toHaveCount(1, { timeout: PUSH_CEILING_MS + WRITE_MS });
        const secondsOf = async (): Promise<number> => {
          const m = /(\d+):(\d{2})/.exec((await timer.first().textContent()) ?? "");
          expect(m, "the pill reads a m:ss countdown").not.toBeNull();
          return Number(m![1]) * 60 + Number(m![2]);
        };
        const first = await secondsOf();
        await page.waitForTimeout(3_000);
        const second = await secondsOf();
        expect(second, `the power-play timer counts DOWN against the clock (${first}s -> ${second}s)`).toBeLessThan(first);

        // ---- a period end: its card, then the title; the host's airing contract.
        const { openerId: end1, sent } = await playUntilBreak(req, rig.fixtureId, "period_end", advance);
        expect(sent, "anti-vacuity: the period end took at least one advance").toBeGreaterThan(0);
        const seq1 = await seqOfEvent(rig.fixtureId, end1);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "period_end" && e.phase === "hold"), "the period-end card reaches hold", TO_CARD_MS);
        const assignments = await assignmentsFor(rig.fixtureId, `${seq1}:sponsor.period_end`);
        expect(assignments, "ONE assignment for the period-end break").toHaveLength(1);
        await expectSponsorAired(page, assignments[0]!, "H1 period end", CARD_TO_SPONSOR_MS, periodEnd);
        await expectNeverTogether(page, "H1");
        await expectAiringContract(host, rig.fixtureId, "H1");

        // ---- R40: the NEXT period end taken back while its CARD is on air - the card is pulled, the sponsor never airs, the assignment DELETED.
        await page.waitForTimeout(sponsorLeaveMs(periodEnd));
        const { openerId: end2 } = await playUntilBreak(req, rig.fixtureId, "period_end", advance);
        const seq2 = await seqOfEvent(rig.fixtureId, end2);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(seq2)), "the second period-end card is on air", TO_CARD_MS);
        const voidAt = Date.now();
        await voidEvent(req, rig.fixtureId, end2);
        await waitG12(page, (r) => (r.breakCard.at(-1)?.present === false ? true : null), "the card is pulled", undoPullMs(host, Date.now() - voidAt) + BREAK_CARD_LIFE_MS);
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, `${seq2}:sponsor.period_end`)).length, { message: "the undone break's unaired assignment is DELETED", timeout: PUSH_CEILING_MS + 2 * WRITE_MS, intervals: [250] })
          .toBe(0);
        await page.waitForTimeout(CARD_TO_SPONSOR_MS);
        expect((await pullG12(page)).onair.filter((e) => e.id === `${seq2}:sponsor.period_end`), "NEGATIVE: the undone break's sponsor never aired").toHaveLength(0);
        expect((await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === `${seq2}:sponsor.period_end`), "and no airing row exists for it on any host").toHaveLength(0);

        // ---- the shoot-out to sudden death: the tracker's dots and tallies equal the ledger's, and the sudden-death flag is the engine's rule.
        let queuedBreaks = 0;
        for (let i = 0; i < SHOOTOUT_ADVANCE_CAP; i++) {
          if (((await foldSummary(rig.fixtureId)).detail as { phase?: string }).phase === "SHOOTOUT") break;
          await advance();
          queuedBreaks++;
        }
        expect(queuedBreaks, "anti-vacuity: the walk to the shoot-out sent at least one advance, each a carded break ahead of the tracker").toBeGreaterThan(0);
        expect(((await foldSummary(rig.fixtureId)).detail as { phase?: string }).phase, "premise: the engine reached its shoot-out").toBe("SHOOTOUT");
        const attempts = await shootoutAttempts(rig.fixtureId);
        // Every attempt scores, each taken by the side the ENGINE says kicks next (the order flips in sudden death): `attempts` each,
        // level, then ONE more - the first sudden-death kick, so exactly one side has taken more than `attempts`.
        const kicks = 2 * attempts + 1;
        for (let i = 0; i < kicks; i++) {
          const next = ((await foldSummary(rig.fixtureId)).detail as { shootoutNext?: "home" | "away" | null }).shootoutNext ?? "home";
          await sendEvent(req, rig.fixtureId, "icehockey.shootout.attempt", { by: next === "away" ? rig.awayEntrantId : rig.homeEntrantId, scored: true });
        }
        const tracker = page.getByTestId("ovl-tracker");
        await expect(tracker, "the shoot-out tracker is drawn (once the queued break cards and sponsors have left)").toHaveCount(1, { timeout: PUSH_CEILING_MS + TO_CARD_MS + queuedBreaks * (CARD_TO_SPONSOR_MS + sponsorLeaveMs(periodEnd)) });
        await expect(tracker, `level after ${attempts} each and one more kick: SUDDEN DEATH`).toHaveAttribute("data-sudden", "true", { timeout: PUSH_CEILING_MS + WRITE_MS });
        const scoredBy = async (entrantId: string): Promise<number> => {
          const [row] = await withDb((sql) => sql<{ n: string }[]>`
            select count(*)::text as n from score_events e
             where e.fixture_id = ${rig.fixtureId} and e.type = 'icehockey.shootout.attempt' and e.payload->>'by' = ${entrantId}
               and (e.payload->>'scored')::boolean and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)`);
          return Number(row!.n);
        };
        const homeScored = await scoredBy(rig.homeEntrantId);
        const awayScored = await scoredBy(rig.awayEntrantId);
        expect(homeScored + awayScored, "anti-vacuity: every attempt was written and scored").toBe(kicks);
        expect(Math.abs(homeScored - awayScored), "the first sudden-death kick put exactly one side ahead on kicks").toBe(1);
        await expect(page.getByTestId("ovl-tracker-tally-home"), "the tracker's home tally is the ledger's").toHaveText(String(homeScored), { timeout: PUSH_CEILING_MS + WRITE_MS });
        await expect(page.getByTestId("ovl-tracker-tally-away"), "and the away tally").toHaveText(String(awayScored), { timeout: PUSH_CEILING_MS + WRITE_MS });
        await expect(page.locator('[data-testid="ovl-tracker-dot"][data-dot="scored"]'), "one scored dot per scored attempt").toHaveCount(kicks, { timeout: PUSH_CEILING_MS + WRITE_MS });
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// B1 / V1 / T1 - THE SET DESIGN
// ===========================================================================================================================
test.describe("group 2 seam: the set design", () => {
  for (const host of HOSTS) {
    test(`B1 ${host} host: badminton - the interval card then one rotation look, the server marker follows the winner, a game's end card then the title, one assignment per break`, async ({ browser }) => {
      const intervalSize = breakSizeOf("badminton", "interval");
      const gameEndSize = breakSizeOf("badminton", "game_end");
      expect(intervalSize, "premise: badminton's interval is a MINOR break").toBe("minor");
      expect(gameEndSize, "premise: a game's end is a MAJOR break").toBe("major");
      const lag = hostLag(host);
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 60) * WRITE_MS + 2 * LOAD_MS + (TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(intervalSize)) + (TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(gameEndSize)) +
          COOLDOWN_PAST_MS + lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_BADMINTON, SPONSOR_TIERS, `b1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-set", `B1 ${host}`);
        const page = h.page;
        const rally = (wonBy: string) => sendEvent(req, rig.fixtureId, "badminton.rally", { wonBy });
        // The server marker: rally scoring, the winner of a rally serves next (the rulebook; never read off the page). `data-serving` is
        // "true" on the serving row and absent on the other.
        const expectServer = async (side: "home" | "away", what: string) => {
          const serving = async (): Promise<string> => {
            const [home, away] = await Promise.all([page.getByTestId("ovl-side-home").getAttribute("data-serving"), page.getByTestId("ovl-side-away").getAttribute("data-serving")]);
            return `${home === "true" ? "home" : ""}${away === "true" ? "away" : ""}`;
          };
          await expect.poll(serving, { message: `${what}: exactly the ${side} row is marked serving`, timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [250] }).toBe(side);
        };

        // ---- the interval (MINOR): the card, then ONE rotation look.
        const { openerId: interval } = await playUntilBreak(req, rig.fixtureId, "interval", () => rally(rig.homeEntrantId));
        const seqI = await seqOfEvent(rig.fixtureId, interval);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "interval" && e.phase === "hold"), "the interval card reaches hold", TO_CARD_MS);
        await expectServer("home", "after home's rally");
        const aI = await assignmentsFor(rig.fixtureId, `${seqI}:sponsor.interval`);
        expect(aI, "ONE assignment for the interval").toHaveLength(1);
        await expectSponsorAired(page, aI[0]!, "B1 interval", CARD_TO_SPONSOR_MS, intervalSize);
        // The marker moves with the winner: an away rally, then a home rally.
        await rally(rig.awayEntrantId);
        await expectServer("away", "after away's rally");
        await rally(rig.homeEntrantId);
        await expectServer("home", "after home's next rally");

        // ---- the game's end (MAJOR): the card, then the title; past the cooldown the minor kind would have been thinned, a major never is.
        const { openerId: gameEnd } = await playUntilBreak(req, rig.fixtureId, "game_end", () => rally(rig.homeEntrantId));
        const seqG = await seqOfEvent(rig.fixtureId, gameEnd);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "game_end" && e.phase === "hold"), "the game-end card reaches hold", TO_CARD_MS);
        const aG = await assignmentsFor(rig.fixtureId, `${seqG}:sponsor.game_end`);
        expect(aG, "ONE assignment for the game's end").toHaveLength(1);
        expect(await tierOf(aG[0]!.sponsor_id!), "a major break's first claim is the title tier's").toBe("title");
        await expectSponsorAired(page, aG[0]!, "B1 game end", CARD_TO_SPONSOR_MS, gameEndSize);
        await expectNeverTogether(page, "B1");
        expect((await assignmentsFor(rig.fixtureId, "%:sponsor.%")).map((a) => a.moment_id).sort(), "ONE assignment per break, two breaks").toEqual([`${seqI}:sponsor.interval`, `${seqG}:sponsor.game_end`].sort());
        await expectAiringContract(host, rig.fixtureId, "B1");
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });

    test(`V1 ${host} host: volleyball - the set-winning point taken back ON AIR (card pulled, column removed, live cell back to the fold, sponsor never airs, assignment deleted); won again -> card then sponsor, once each`, async ({ browser }) => {
      const setEndSize = breakSizeOf("volleyball", "set_end");
      expect(setEndSize, "premise: a set's end is volleyball's MAJOR break").toBe("major");
      const lag = hostLag(host);
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 70) * WRITE_MS + 2 * LOAD_MS + 2 * (TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(setEndSize)) + lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_VOLLEYBALL, SPONSOR_TIERS, `v1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-set", `V1 ${host}`);
        const page = h.page;
        const rally = () => sendEvent(req, rig.fixtureId, "volleyball.rally", { wonBy: rig.homeEntrantId });
        const { openerId: winner } = await playUntilBreak(req, rig.fixtureId, "set_end", rally);
        const seqW = await seqOfEvent(rig.fixtureId, winner);
        const momentW = `${seqW}:sponsor.set_end`;
        // The finished set, as the engine counts it: home has won one set.
        const wonAfter = (await foldSummary(rig.fixtureId)).perSide.map((p) => bigOf(p.line));
        expect(wonAfter, "premise: the engine credits home with the set").toEqual(["1", "0"]);
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, momentW)).length, { message: "premise: the set end was assigned BEFORE it is taken back", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [100] })
          .toBe(1);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(seqW)), "the set-end card is on air", TO_CARD_MS);
        expect(boxCells(await pullG12(page))["st-cell-0-won"], "the box shows the finished set: home's sets-won cell is the fold's").toBe(wonAfter[0]);
        const voidAt = Date.now();
        await voidEvent(req, rig.fixtureId, winner);
        await waitG12(page, (r) => (r.breakCard.at(-1)?.present === false ? true : null), "the card is pulled", undoPullMs(host, Date.now() - voidAt) + BREAK_CARD_LIFE_MS);
        // The sets-won cell returns to the engine's tally and the live cells to the pre-point score, each equal to the fold's.
        const after = await foldSummary(rig.fixtureId);
        const wonNow = after.perSide.map((p) => bigOf(p.line));
        const points = (after.detail as { points: { home: number; away: number } }).points;
        expect(wonNow, "premise: the take-back removed the set from the engine's tally").toEqual(["0", "0"]);
        await expect
          .poll(async () => {
            const c = boxCells(await pullG12(page));
            return [c["st-cell-0-won"], c["st-cell-1-won"], c["st-cell-0-points"], c["st-cell-1-points"]].join("|");
          }, { message: "the box's cells equal the fold after the take-back (the finished set's column is gone, the live cells are the pre-point score)", timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [250] })
          .toBe([...wonNow, String(points.home), String(points.away)].join("|"));
        await expect
          .poll(async () => (await assignmentsFor(rig.fixtureId, momentW)).length, { message: "the undone break's unaired assignment is DELETED", timeout: PUSH_CEILING_MS + 2 * WRITE_MS, intervals: [250] })
          .toBe(0);
        await page.waitForTimeout(CARD_TO_SPONSOR_MS);
        expect((await pullG12(page)).onair.filter((e) => e.id === momentW), "NEGATIVE: the undone set end's sponsor never held").toHaveLength(0);

        // Win the point again: the card, then the sponsor, once each; one new assignment.
        const again = await rally();
        const seqA = await seqOfEvent(rig.fixtureId, again);
        expect(seqA, "premise: the re-won point is a NEW ledger event").toBeGreaterThan(seqW);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(seqA) && e.phase === "hold"), "the re-won set's card holds", TO_CARD_MS);
        const aA = await assignmentsFor(rig.fixtureId, `${seqA}:sponsor.set_end`);
        expect(aA, "ONE new assignment").toHaveLength(1);
        await expectSponsorAired(page, aA[0]!, "V1 re-won", CARD_TO_SPONSOR_MS, setEndSize);
        expect(breakCardLife(await pullG12(page), "set_end").spells, "the card aired once for the re-won set (the pulled one left before its hold)").toBeGreaterThanOrEqual(1);
        expect((await pullG12(page)).onair.filter((e) => e.id === `${seqA}:sponsor.set_end` && e.phase === "hold"), "the sponsor held ONCE").toHaveLength(1);
        await expectNeverTogether(page, "V1");
        await expectAiringContract(host, rig.fixtureId, "V1");
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });

    test(`T1 ${host} host: tennis - the toss card before the first point, a changeover card, the points cell through deuce and advantage equal to the engine's game, the set's end card`, async ({ browser }) => {
      expect(breakSizeOf("tennis", "changeover"), "premise: a changeover is tennis's MINOR break").toBe("minor");
      expect(breakSizeOf("tennis", "set_end"), "premise: a set's end is tennis's MAJOR break").toBe("major");
      const lag = hostLag(host);
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 80) * WRITE_MS + 2 * LOAD_MS + 3 * TO_CARD_MS + 3 * BREAK_CARD_LIFE_MS + 2 * sponsorLeaveMs(breakSizeOf("tennis", "changeover")) + 4 * SLAB_LIFE_MS + lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      try {
        const seed = await seedG12Rig(ownerPage, G12_TENNIS, SPONSOR_TIERS, `t1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-set", `T1 ${host}`);
        const page = h.page;
        // The pad's Start: the toss answer, THEN core.start. Written with the page already open.
        await sendEvent(req, rig.fixtureId, "tennis.toss", { serving: rig.homeEntrantId });
        await sendEvent(req, rig.fixtureId, "core.start", {});
        const toss = await waitG12(page, (r) => r.toss.find((e) => e.present && e.phase === "hold"), "the toss card reaches hold before the first point", PUSH_CEILING_MS + 2 * SLAB_LIFE_MS);
        // `data-side` is the model's side INDEX (`tossOf`: `tossSide` 0 | 1, sides[0] the home seat), never the word "home": the toss seated home.
        expect(toss.side, "the toss card names the side the toss seated (home = side 0)").toBe("0");
        expect((await foldSummary(rig.fixtureId)).perSide.map((p) => bigOf(p.line)), "premise: no point has been played").toEqual(["0", "0"]);

        const point = (by: string) => sendEvent(req, rig.fixtureId, "tennis.point", { by });
        const adWord = enWord("matchCentre.level.advantage");
        /** One side's figure of the engine's game string ("40", "15", "Ad", "0"): advantage is the dictionary's word. */
        const figure = (t: string): string => (t === "Ad" ? adWord : t);
        /** The points cells equal the engine's game ("40-15", "40-Ad", "Ad-40"), home first. Answers the engine's game string. */
        const expectGameCells = async (what: string): Promise<string> => {
          const game = ((await foldSummary(rig.fixtureId)).detail as { game: string }).game;
          const [homeWant, awayWant] = game.split("\u2013").map((x) => figure(x.trim()));
          expect(awayWant, `premise: the engine's game string "${game}" has two figures`).toBeDefined();
          await expect
            .poll(async () => {
              const c = boxCells(await pullG12(page));
              return `${c["st-cell-0-points"]}|${c["st-cell-1-points"]}`;
            }, { message: `${what}: the points cells equal the engine's game "${game}"`, timeout: PUSH_CEILING_MS + WRITE_MS, intervals: [250] })
            .toBe(`${homeWant}|${awayWant}`);
          return game;
        };
        // Game 1: four home points. NO break follows it: ITF Rule 29(a) gives no rest after the first game of a set, and the engine's
        // `naturalBreaks` opens the first changeover later. That is read off the engine's own wire (`breaksOpened` of the newest event, the
        // declaration every card is raised from), so a rule change moves this test with the engine and no game number is typed here.
        for (let i = 0; i < 4; i++) await point(rig.homeEntrantId);
        expect(await breaksOpenedByNewest(req, rig.fixtureId), "premise: the set's first game opens no break (no changeover after game 1)").toEqual([]);
        // Game 2 through deuce and advantage: A H A H A H (40-40), H (Ad-40), A (deuce again), H, H (the game).
        const seen = new Set<string>();
        for (const by of [rig.awayEntrantId, rig.homeEntrantId, rig.awayEntrantId, rig.homeEntrantId, rig.awayEntrantId, rig.homeEntrantId, rig.homeEntrantId, rig.awayEntrantId]) {
          await point(by);
          seen.add(await expectGameCells("game 2"));
        }
        expect([...seen].some((g) => g.includes("Ad")), `anti-vacuity: the game reached advantage (${[...seen].join(", ")})`).toBe(true);
        expect([...seen].filter((g) => g === "40\u201340").length, "and deuce at least once").toBeGreaterThan(0);
        await point(rig.homeEntrantId);
        await point(rig.homeEntrantId);
        // The changeovers, one at a time (a card is on air for its whole life before the next break opens, so none queues behind another):
        // home wins every game from here, and the engine says where each change of ends opens. The first is NOT after game 1 and NOT after
        // game 2 (the game just played through deuce): the games played when it opens are the engine's own count, read from the fold.
        const gamesPlayed = async (): Promise<number> => {
          const g = ((await foldSummary(rig.fixtureId)).detail as { games: { home: number; away: number } }).games;
          return g.home + g.away;
        };
        const seenSeqs: string[] = [];
        for (const nth of [1, 2]) {
          const { openerId: changeover } = await playUntilBreak(req, rig.fixtureId, "changeover", () => point(rig.homeEntrantId), 12);
          const seqC = String(await seqOfEvent(rig.fixtureId, changeover));
          const played = await gamesPlayed();
          expect(played, `changeover ${nth}: opened after a game other than the set's first (${played} played)`).toBeGreaterThan(1);
          expect(played % 2, `changeover ${nth}: the players change ends after an ODD game (${played} played)`).toBe(1);
          await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "changeover" && e.seq === seqC && e.phase === "hold"), `changeover ${nth}: its card reaches hold`, TO_CARD_MS);
          // The card's whole life, then its sponsor look's: the next break opens on an empty stage, so no card queues behind a sponsor.
          await page.waitForTimeout(BREAK_CARD_LIFE_MS + sponsorLeaveMs(breakSizeOf("tennis", "changeover")));
          seenSeqs.push(seqC);
          // NEGATIVE + positive pair: exactly the changeovers the engine opened have aired, each its own card - a card after game 1 would be one more.
          expect(breakCardLife(await pullG12(page), "changeover").spells, `changeover ${nth}: ${nth} card(s) so far, one per opened change of ends`).toBe(nth);
        }
        expect(new Set(seenSeqs).size, "anti-vacuity: the two changeovers are two different events").toBe(2);
        // The set: home wins every game from here, so the set closes and opens the set-end break.
        const { openerId } = await playUntilBreak(req, rig.fixtureId, "set_end", () => point(rig.homeEntrantId), 40);
        const seqE = await seqOfEvent(rig.fixtureId, openerId);
        await waitG12(page, (r) => r.breakCard.find((e) => e.present && e.kind === "set_end" && e.phase === "hold"), "the set-end card reaches hold", TO_CARD_MS);
        const aE = await assignmentsFor(rig.fixtureId, `${seqE}:sponsor.set_end`);
        expect(aE, "ONE assignment for the set's end").toHaveLength(1);
        await expectAiringContract(host, rig.fixtureId, "T1");
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// S1 - THE STALE MARKER (G10 F2): phone and browser hosts. The compositor's Reconnecting CARD is `overlay-compositor.spec.ts`'s.
// ===========================================================================================================================
test.describe("the stale marker on reconnect", () => {
  for (const host of HOSTS) {
    test(`S1 ${host} host: the channel cut draws the stale MARKER (role=status) beside the still-drawn score and no centred card; the restore takes it away`, async ({ browser }) => {
      test.skip(!OVERLAY_BRIDGE_BUILD, "the cut is the e2e realtime bridge's: it needs a bridge build (CI's e2e jobs)");
      test.setTimeout(SEED_MS + 8 * WRITE_MS + 2 * LOAD_MS + STALE_AFTER_MS + KEEPALIVE_MS + 3_000 + 2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: HostPage | null = null;
      let cut = false;
      let fixtureId = "";
      const bridge = (method: "DELETE" | "POST") =>
        ownerPage.request.fetch(`${E2E_BRIDGE_PATH}?channel=${encodeURIComponent(`fixture:${fixtureId}`)}${method === "POST" ? "&restore=1" : ""}`, { method });
      try {
        const seed = await seedG12Rig(ownerPage, G12_FOOTBALL, [], `s1${host}`);
        fixtureId = seed.rig.fixtureId;
        await sendEvent(ownerPage.request, fixtureId, "football.goal", { by: seed.rig.homeEntrantId, at: { period: "H1", elapsed: 60 } });
        h = await openHost(browser, ownerPage, seed, host, "ovl-design-clock-goal", `S1 ${host}`);
        const page = h.page;
        await waitG12(page, (r) => r.titles.find((t) => t.title === `${OVERLAY_TITLE_PREFIX}ready`), "the page wrote its ready word", LOAD_MS);
        expect((await pullG12(page)).stale.filter((e) => e.present), "nothing stale while the channel is up").toHaveLength(0);
        const res = await bridge("DELETE");
        expect(res.status(), "the bridge's cut").toBe(200);
        cut = true;
        expect(((await res.json()) as { ended: number }).ended, "the cut ended the page's open stream").toBeGreaterThan(0);
        const marker = page.getByTestId("ovl-stale");
        await expect(marker, "the stale marker is drawn within the health rule").toHaveCount(1, { timeout: STALE_AFTER_MS + KEEPALIVE_MS + 3_000 });
        await expect(marker, "it is a status region").toHaveAttribute("role", "status");
        await expect(marker, "about the SCORE, not the picture").toHaveAttribute("data-stale", "score");
        expect((await pullG12(page)).scores.at(-1)?.home, "the design keeps drawing the last known score beside it").toBe("1");
        await expect(page.getByTestId("gs-scene-card"), "and NO centred scene card covers the picture").toHaveCount(0);
        expect((await pullG12(page)).stale.filter((e) => e.present).length, "anti-vacuity: the marker was observed").toBeGreaterThan(0);
        expect((await bridge("POST")).status(), "the bridge's restore").toBe(200);
        cut = false;
        await expect(marker, "the restore takes the marker away on the rejoin").toHaveCount(0, { timeout: 2 * E2E_BRIDGE_RETRY_MS + PUSH_STEP_MS });
      } finally {
        if (cut && fixtureId !== "") await bridge("POST").catch(() => null);
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

