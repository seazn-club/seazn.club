// Per-sport overlay PR 2, T9 Step 1 (c) and (d) + Step 2 - THE CRICKET SEAM ON THE COMPOSITOR'S PAGE (the DORMANT path, R53: the
// phone is the primary host and `cricket-overlay-seam.spec.ts` proves it first; this file keeps the second host honest, the code
// being compiled and tested). Run by CI only (e2e.yml, the `walkthrough` project). It holds the stream-slot pool: a composed
// session reserves two matches of recording (R2004), so the file takes the whole pool, as sponsor-stream-matrix.spec.ts does.
//
// WHAT IS REAL: the organiser's API (rig, partner sponsor, Busy, the composed session), the compositor's own overlay page served
// through the relay door with its session's copied delay (`overlayDelayDefaultMs(false)`: the page presents the world that long
// after it was read, drained on a fixed tick), the scoring through `POST /events`, the undo through `core.void`. THE ONLY STAND-IN
// is the compositor at its HTTP boundary (helpers/sponsor-relay-standin.ts): its page's `seazn:sponsor:*` console lines become the
// heartbeat `airings`, each body validated against the vendored relay-job contract BEFORE it is sent.
//
//   C1  PARTNER only, Busy, compositor host. (c) over 0 ball by ball: the page's chip card is the partner tier's look, the assignment's
//       style is `chip`, the page's start/end lines ride the heartbeat as `airings` and ONE `sponsor_airings` row (writer
//       `compositor`, style `chip`, not cut short) is written. (d) R40 on THIS host: a wicket taken back while its slab is on air
//       (the slab leaves inside the undo's pull - with the host's delay and drain in the clock - never returns, and the re-recorded
//       wicket airs once); then, past the cooldown, the over's last ball is taken back WHILE ITS CARD IS ON AIR: the page pulls it,
//       its `end` line says `cutShort`, the heartbeat carries it, the row is `cut_short` and the assignment is KEPT (an aired
//       break's assignment stays: spec 11.8). Health: the page's title says `seazn-overlay:ready`.
//   C2  PARTNER only, Busy, compositor host, ICE HOCKEY (per-sport overlay groups 1-2, G8 (c): the clock-and-goal design's second host).
//       A period's end (a MAJOR break: the title tier's first claim falls through to the one ticked partner) airs its card, then the
//       partner's chip; the page's START line rides the heartbeat WHILE the chip holds (ONE open `compositor` row); the period end is then
//       taken back ON AIR: the chip is pulled, its END line says `cutShort`, the row closes cut short, the assignment is KEPT (an aired
//       break's assignment stays: spec 11.8) and the same lines again are still ONE row. The aired-then-undone proof is here and not in
//       group12-overlay-seam.spec.ts because only a compositor host writes the heartbeat's airings of a break that AIRED and was pulled.
//
// THE CLOCK (AGENTS.md class 20): `D = overlayDelayDefaultMs(false)`, `DRAIN_MS` (the delayed host presents on a FIXED tick), the
// slab's and the cards' lives from `OVERLAY_MOMENT_*` and the holds, the MEASURED push lag ℓ - all through the kit's `hostLag`,
// `undoPullMs` and `overToSponsorHoldMs`, so moving a constant moves the budget.
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { withDb } from "../helpers";
import { FAKE_CONNECT_MS, POOL_SLOT_WAIT_MS, cycleMs, holdsStreamSlot, releaseStreamSlot, takeWholePool } from "../helpers/stream-slot-pool";
import {
  beatOk,
  composedSession,
  compositorPage,
  disposeStandInPhones,
  endStandInSessions,
  type StandInFixture,
  type StandInOrg,
  type StandInSessionRef,
} from "../helpers/sponsor-relay-standin";
import {
  COOLDOWN_PAST_MS,
  DETECT_SLACK_MS,
  DOT_OVER,
  MINOR_CARD_LIFE_MS,
  PUSH_CEILING_MS,
  SEED_MS,
  SLAB_LIFE_MS,
  SPONSOR_LEAVE_MS,
  WRITE_MS,
  airLife,
  airingsFor,
  assignmentsFor,
  bowlBall,
  bowlOver,
  expectStripEqualsFold,
  hostLag,
  installSeamRecorder,
  isOverCardId,
  isSlabIdOf,
  isSponsorCardId,
  overToSponsorHoldMs,
  pullSeam,
  seedSeamRig,
  seqOfEvent,
  slabIdOf,
  slabSecondBeatIdOf,
  undoPullMs,
  voidEvent,
  type BallSpec,
  type SeamRecord,
} from "../helpers/overlay-seam-kit";
import {
  G12_ICEHOCKEY,
  breakSizeOf,
  foldSummary,
  installG12Recorder,
  playUntilBreak,
  pullG12,
  seedG12Rig,
  sendEvent,
  voidEvent as voidG12Event,
  type G12Record,
} from "../helpers/group12-seam-kit";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../../src/components/overlay/moment-timing";
import { BREAK_CARD_HOLD_MS } from "../../src/lib/overlay-break-card";
import { OVERLAY_TITLE_PREFIX } from "../../src/lib/overlay-title";
import { SPONSOR_STYLE_BY_TIER } from "../../src/lib/sponsor-plan";

const EMPTY_JAR = { cookies: [], origins: [] };
const { delayMs: D, drainMs: DRAIN } = hostLag("compositor");
/** One scoring call: the state read and the append. */
const BALL_MS = 2_000;
/** A heartbeat and the row it writes. */
const BEAT_MS = 2 * WRITE_MS;
/** The two events of a pull are sent this far apart: past one drain tick, so the delayed page presents the first on an EARLIER tick
 *  than the second and the slab is on air between them, and inside the slab's hold, so it is still there when the void arrives. */
const GAP_MS = DRAIN + DETECT_SLACK_MS / 2;
/** The streaming time of the one journey, from what it does: the first beat and the page; over 0 to its chip's leave and the beat
 *  carrying it; the wicket leg and over 1's first five balls, which run INSIDE the cooldown (so the larger of the two counts, not
 *  their sum); then over 1's closing ball, its card on air, the undo, the pull and the beat. */
const STREAM_MS =
  BEAT_MS + 6 * BALL_MS + overToSponsorHoldMs("compositor") + SPONSOR_LEAVE_MS + BEAT_MS +
  Math.max(COOLDOWN_PAST_MS, GAP_MS + 4 * (D + DRAIN) + 6 * SLAB_LIFE_MS + 6 * WRITE_MS + 4 * BALL_MS) +
  BALL_MS + overToSponsorHoldMs("compositor") + undoPullMs("compositor", PUSH_CEILING_MS) + SPONSOR_LEAVE_MS + BEAT_MS;
/** C2's streaming time, from what it does: the first beat; the clock and the advance to the period end; the period-end card's life then the
 *  chip's fold in on the delayed host; the START beat; the undo's pull; the chip's leave; the END beat and its repeat. */
const PERIOD_CARD_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + BREAK_CARD_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
const PERIOD_TO_SPONSOR_MS = PUSH_CEILING_MS + D + DRAIN + SLAB_LIFE_MS + PERIOD_CARD_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
const C2_STREAM_MS =
  BEAT_MS + 4 * WRITE_MS + PERIOD_TO_SPONSOR_MS + BEAT_MS + undoPullMs("compositor", PUSH_CEILING_MS) + SPONSOR_LEAVE_MS + 2 * BEAT_MS;
/** The pool is held for the LONGER of the file's two journeys (each takes the whole pool for its own length). */
const POOL_HOLD = { file: "cricket-overlay-seam-compositor.spec.ts", holdMs: cycleMs(FAKE_CONNECT_MS) + Math.max(STREAM_MS, C2_STREAM_MS) } as const;
/** What the journey does after the pool is let go: the rows read back. */
const AFTER_MS = 5 * WRITE_MS;
const JOURNEY_TIMEOUT_MS = SEED_MS + POOL_SLOT_WAIT_MS + POOL_HOLD.holdMs + AFTER_MS + 60_000;

/** The whole pool, taken before the phone pairs (a composed session reserves two matches of recording, R2004). */
const reserve = async () => {
  if (!holdsStreamSlot()) await takeWholePool(POOL_HOLD, { creditsKeyWaitMs: 1 });
};

const sessions: StandInSessionRef[] = [];
/** The organiser's context OUTLIVES the test body: ending a composed session posts its final beat and stop through that context's
 *  request (`endStandInSession`), so it is closed in `afterEach`, AFTER the sessions end (found on CI: "the final beat:
 *  apiRequestContext.post: Target page, context or browser has been closed"). */
const owners: BrowserContext[] = [];

test.afterEach(async () => {
  try {
    await disposeStandInPhones();
  } finally {
    try {
      await endStandInSessions(sessions);
    } finally {
      try {
        for (const o of owners.splice(0)) await o.close().catch(() => {});
      } finally {
        await releaseStreamSlot();
      }
    }
  }
});

/** Poll the page's recorder until `pick` answers a value; answers it. */
async function waitRec<T>(page: Page, pick: (r: SeamRecord) => T | null | undefined | false, message: string, timeout: number): Promise<T> {
  await expect.poll(async () => (pick(await pullSeam(page)) ? "found" : "pending"), { message, timeout, intervals: [100] }).toBe("found");
  return pick(await pullSeam(page)) as T;
}

test("C1 the dormant compositor page: the partner's chip airs and rides the heartbeat as ONE chip row; R40 - a wicket pulled on air, and an aired card cut short by taking back the over's end (the assignment kept)", async ({ browser }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  // The streaming clock must be one this host can hold: a pool member declares its longest hold and takeWholePool refuses past it.
  expect(POOL_HOLD.holdMs, "the journey's hold is declared from its own clocks").toBeGreaterThan(cycleMs(FAKE_CONNECT_MS));
  const owner = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 900 } });
  owners.push(owner);
  const ownerPage = await owner.newPage();
  try {
    // The rig: a rostered T20 at toss + start, ONE partner sponsor ticked, Busy, the code minted (the kit's seed).
    const seed = await seedSeamRig(ownerPage, ["partner"], "c1");
    const { rig, people } = seed;
    const [no] = await withDb((sql) => sql<{ no: number }[]>`select fixture_no as no from fixtures where id = ${rig.fixtureId}`);
    expect(no, "premise: the rig's fixture has a run-sheet number").toBeTruthy();
    const org: StandInOrg = { ctx: owner, page: ownerPage, orgId: rig.orgId, orgSlug: rig.orgSlug, orgName: rig.orgSlug, userId: seed.ownerUserId, email: rig.ownerEmail };
    const fx: StandInFixture = {
      competitionId: rig.competitionId,
      compSlug: rig.compSlug,
      divisionId: rig.divisionId,
      divSlug: rig.divSlug,
      fixtureId: rig.fixtureId,
      fixturePath: `/o/${rig.orgSlug}/c/${rig.compSlug}/d/${rig.divSlug}/f/${no!.no}`,
    };

    const s = await composedSession(org, fx, reserve, sessions);
    expect(s.overlayUrl.searchParams.get("host"), "premise: the page is the compositor's").toBe("compositor");
    const cef = await compositorPage(browser, s, "live");
    try {
      // The recorder, on the page's NEXT document (a context init script runs on a reload).
      await cef.context.addInitScript(installSeamRecorder);
      await cef.page.reload();
      await expect(cef.page.getByTestId("cricket-design"), "the compositor page draws cricket's own design").toHaveCount(1, { timeout: 45_000 });
      await beatOk(s, { state: "playing", programmePhase: "live" }, "the first beat, reporting live");
      const page = cef.page;
      const lagTimeout = PUSH_CEILING_MS + D + DRAIN + WRITE_MS;

      // ---- (c) over 0, ball by ball, the chip.
      const over0 = await bowlOver(ownerPage.request, rig.fixtureId, 0, { striker: people.striker, nonStriker: people.nonStriker, bowler: people.bowlerA }, DOT_OVER);
      const over0EndedAt = Date.now();
      expect(over0, "anti-vacuity: six balls bowled").toHaveLength(6);
      await expectStripEqualsFold(page, rig.fixtureId, "compositor over 0", lagTimeout);
      await waitRec(page, (r) => airLife(r, isOverCardId).find((l) => l.phases.includes("hold")), "the over card reaches hold", overToSponsorHoldMs("compositor"));
      const chip = await waitRec(page, (r) => r.sponsor.find((e) => e.present && e.phase === "hold"), "the chip reaches hold", overToSponsorHoldMs("compositor"));
      expect(chip.style, "the page draws the partner's CHIP").toBe(SPONSOR_STYLE_BY_TIER.partner);
      expect(chip.style).toBe("chip");
      expect(chip.tier).toBe("partner");
      const assignments = await assignmentsFor(rig.fixtureId);
      expect(assignments, "ONE assignment").toHaveLength(1);
      expect(assignments[0]!.style, "the assignment's style is chip").toBe("chip");
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the chip leaves", SPONSOR_LEAVE_MS);
      const rec0 = await pullSeam(page);
      expect(rec0.overCardFrames, "anti-vacuity: frames held the over card").toBeGreaterThan(0);
      expect(rec0.sponsorCardFrames, "anti-vacuity: frames held a sponsor card").toBeGreaterThan(0);
      expect(rec0.coPresentFrames + rec0.coPresentMutations, "no frame held the over card and the chip together").toBe(0);
      expect(rec0.titles.map((t) => t.title), "Step 2: the compositor page's health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);

      // The page's own console lines ARE the heartbeat's airings (what CEF hands the real compositor).
      const lines0 = cef.sponsorLines();
      expect(lines0.filter((l) => l.kind === "start"), "ONE start line for the one chip").toHaveLength(1);
      expect(lines0.filter((l) => l.kind === "end"), "and ONE end line").toHaveLength(1);
      expect(lines0.find((l) => l.kind === "start")!.json.momentId, "the line names the assignment's moment").toBe(assignments[0]!.moment_id);
      expect(lines0.find((l) => l.kind === "start")!.json.style, "in the chip's look").toBe("chip");
      let cursor = cef.mark();
      await beatOk(s, { state: "playing", programmePhase: "live", airings: lines0.map((l) => l.airing) }, "the heartbeat carrying the chip's showing");
      await expect
        .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the heartbeat wrote the chip's airing", timeout: BEAT_MS, intervals: [250] })
        .toBe(1);
      const rows0 = await airingsFor(rig.fixtureId);
      expect(rows0, "ONE sponsor_airings row").toHaveLength(1);
      expect(rows0[0], "written by the COMPOSITOR, style chip, on the assignment's moment, not cut short").toMatchObject({
        writer: "compositor",
        style: "chip",
        moment_id: assignments[0]!.moment_id,
        sponsor_id: seed.sponsors[0]!.id,
        cut_short: false,
      });

      // ---- (d1) a WICKET pulled while its slab is on air, on a host that presents D late on a fixed tick.
      const sendBall = (spec: BallSpec, n: number, striker: string): Promise<string> =>
        bowlBall(ownerPage.request, rig.fixtureId, { over: 1, ballInOver: n, striker, nonStriker: people.nonStriker, bowler: people.bowlerB }, spec);
      const wicketBall: BallSpec = { bat: 0, wicket: { out: people.striker, incoming: people.incoming } };
      await sendBall({ bat: 0 }, 1, people.striker);
      const wicketId = await sendBall(wicketBall, 2, people.striker);
      // The slab is named by the LEDGER SEQ of the event that raised it: the page's ids are `${seq}:ball` (R58: a four, a six and a
      // wicket share the slot `ball`), `:ball.bis` for the second beat. NEVER `:wicket` (that is the moment's kind, not its id).
      const wicketSeq = await seqOfEvent(rig.fixtureId, wicketId);
      const wicketSlab = isSlabIdOf(wicketSeq);
      await new Promise((r) => setTimeout(r, GAP_MS));
      await voidEvent(ownerPage.request, rig.fixtureId, wicketId);
      await expectStripEqualsFold(page, rig.fixtureId, "compositor after the wicket was taken back", lagTimeout);
      // The slab aired (the first event's tick came before the void's) and was PULLED: its life is the gap plus a drain tick and a
      // fold, never a whole slab's. Both bounds come from the declared constants. (A page that never aired it reads the same
      // "gone" here, so the slab's own entry is asserted straight after.)
      await waitRec(page, (r) => (r.onair.at(-1) !== undefined && !wicketSlab(r.onair.at(-1)!.id) ? true : null), "the slab is gone", D + DRAIN + SLAB_LIFE_MS + WRITE_MS);
      const slabs = airLife(await pullSeam(page), wicketSlab);
      // ONE entry across BOTH beats: the voided event's second beat was queued behind its first and was pulled with it (never aired).
      expect(slabs, `the taken-back wicket's slab aired once (ticks ${DRAIN} ms apart, events ${GAP_MS} ms apart)`).toHaveLength(1);
      expect(slabs[0]!.id, "and it was the wicket's FIRST beat, on the event's own seq").toBe(slabIdOf(wicketSeq));
      expect(slabs[0]!.ms, `pulled: the slab's life (${slabs[0]!.ms.toFixed(0)} ms) is under a whole slab's (${SLAB_LIFE_MS} ms)`).toBeLessThan(SLAB_LIFE_MS);
      expect(slabs[0]!.ms, "and no longer than the gap, one drain tick, the fold out and the recorder's resolution").toBeLessThanOrEqual(GAP_MS + DRAIN + OVERLAY_MOMENT_FOLD_MS + DETECT_SLACK_MS);
      await page.waitForTimeout(D + DRAIN + SLAB_LIFE_MS);
      expect(airLife(await pullSeam(page), wicketSlab), "NEGATIVE: the voided wicket's slab is never replayed, and its second beat never aired").toHaveLength(1);
      // POSITIVE pair: the same ball re-recorded is a NEW event and airs on its own ids - BOTH beats, once each (nothing pulled it).
      // Without it "the voided one's second beat never aired" would hold of a page that never airs a second beat at all.
      const redoneSeq = await seqOfEvent(rig.fixtureId, await sendBall(wicketBall, 2, people.striker));
      expect(redoneSeq, "premise: the re-recorded wicket is a NEW ledger event (a void never returns a seq, a redo never reuses it)").toBeGreaterThan(wicketSeq);
      expect(slabIdOf(redoneSeq), "a NEW moment, not the voided one's id").not.toBe(slabIdOf(wicketSeq));
      await waitRec(page, (r) => airLife(r, isSlabIdOf(redoneSeq)).at(0)?.firstAt, "the re-recorded wicket airs", PUSH_CEILING_MS + D + DRAIN + SLAB_LIFE_MS);
      await waitRec(
        page,
        (r) => airLife(r, (id) => id === slabSecondBeatIdOf(redoneSeq)).at(0)?.firstAt,
        "the re-recorded wicket's second beat airs behind its first",
        DRAIN + SLAB_LIFE_MS + 2 * OVERLAY_MOMENT_FOLD_MS + WRITE_MS,
      );
      await page.waitForTimeout(SLAB_LIFE_MS + OVERLAY_MOMENT_FOLD_MS);
      const redone = airLife(await pullSeam(page), isSlabIdOf(redoneSeq));
      expect(redone.map((l) => l.id), "and airs once: its first beat, then its second, each once").toEqual([slabIdOf(redoneSeq), slabSecondBeatIdOf(redoneSeq)]);
      expect(redone[0]!.ms, "the first beat had a whole slab's life (nothing pulled it)").toBeGreaterThanOrEqual(OVERLAY_MOMENT_FOLD_MS + OVERLAY_MOMENT_HOLD_MS);
      await expectStripEqualsFold(page, rig.fixtureId, "compositor after the re-recorded wicket", lagTimeout);

      // ---- (d2) over 1's last ball, taken back while its card is ON AIR. Balls 3-5 now; ball 6 once the cooldown has passed.
      const striker = people.incoming;
      const rest: BallSpec[] = [{ bat: 0 }, { bat: 0 }, { bat: 2 }];
      for (const [i, b] of rest.entries()) await sendBall(b, i + 3, striker);
      const wait = over0EndedAt + COOLDOWN_PAST_MS - Date.now();
      if (wait > 0) await page.waitForTimeout(wait);
      const lastId = await sendBall({ bat: 0 }, 6, striker);
      const card = await waitRec(page, (r) => r.sponsor.filter((e) => e.present && e.phase === "hold")[1], "over 1's chip is on air", overToSponsorHoldMs("compositor"));
      expect(card.style, "the second card is the chip too").toBe("chip");
      const second = (await assignmentsFor(rig.fixtureId)).find((a) => a.moment_id !== assignments[0]!.moment_id);
      expect(second, "over 1's break was assigned").toBeTruthy();
      // AIRED, THEN UNDONE (the aired path, not the void race): the START line is captured and POSTed to the real heartbeat route
      // WHILE the card holds, and the open row is asserted; only then is the closing ball taken back. POSTing both lines after the
      // undo would let the undo's read find no airing, delete the assignment, and take the start through the `rotation` fallback
      // (the void race, T4's row), which is a different path.
      await expect
        .poll(() => cef.sponsorLines(cursor).filter((l) => l.kind === "start" && l.json.momentId === second!.moment_id).length, { message: "the page printed the START line for over 1's chip", timeout: PUSH_CEILING_MS, intervals: [100] })
        .toBe(1);
      const startLines = cef.sponsorLines(cursor).filter((l) => l.kind === "start");
      await beatOk(s, { state: "playing", programmePhase: "live", airings: startLines.map((l) => l.airing) }, "the heartbeat carrying the chip's START, while it holds");
      const open = (await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === second!.moment_id);
      expect(open, "the START wrote ONE open row before the undo").toHaveLength(1);
      expect(open[0]!.ended_at, "open: the card is still on air").toBeNull();
      const voidAtPage = await page.evaluate(() => performance.now());
      const voidAtNode = Date.now();
      await voidEvent(ownerPage.request, rig.fixtureId, lastId);
      await expectStripEqualsFold(page, rig.fixtureId, "compositor after the over's end was taken back", lagTimeout);
      const lagMs = Date.now() - voidAtNode;
      await waitRec(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), "the chip is pulled", SPONSOR_LEAVE_MS);
      const recEnd = await pullSeam(page);
      const pulledAt = recEnd.sponsor.at(-1)!.t;
      expect(pulledAt - voidAtPage, `the chip left within the undo's pull of the send (ℓ ${lagMs} ms, D ${D} ms, drain ${DRAIN} ms)`).toBeLessThanOrEqual(undoPullMs("compositor", lagMs));
      // PULLED, not ridden out: the card's life from its first frame to its leave is under a whole minor card's.
      const holdsAt = recEnd.sponsor.flatMap((e, i) => (e.present && e.phase === "hold" ? [i] : []));
      let first = holdsAt[1]!;
      while (first > 0 && recEnd.sponsor[first - 1]!.present) first--;
      const lifeMs = pulledAt - recEnd.sponsor[first]!.t;
      expect(lifeMs, `the chip was PULLED (life ${lifeMs.toFixed(0)} ms), not ridden out (${MINOR_CARD_LIFE_MS} ms)`).toBeLessThan(MINOR_CARD_LIFE_MS);
      const lines = cef.sponsorLines(cursor);
      const ends = lines.filter((l) => l.kind === "end");
      expect(ends, "the pulled card wrote ONE end line").toHaveLength(1);
      expect(ends[0]!.json.cutShort, "and it says cutShort: an undo ends the card early").toBe(true);
      console.log(`C1 undo: ℓ ${lagMs} ms, D ${D} ms, drain ${DRAIN} ms, pull bound ${undoPullMs("compositor", lagMs).toFixed(0)} ms, card life ${lifeMs.toFixed(0)} ms of ${MINOR_CARD_LIFE_MS}`);
      cursor = cef.mark();
      // The END (and, a second time, the same lines): the row closes cut short, and a repeat adds nothing.
      await beatOk(s, { state: "playing", programmePhase: "live", airings: ends.map((l) => l.airing) }, "the heartbeat carrying the cut-short END");
      await expect
        .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the heartbeat closed the second airing", timeout: BEAT_MS, intervals: [250] })
        .toBe(2);
      const rows = await airingsFor(rig.fixtureId);
      const cut = rows.find((a) => a.moment_id === second!.moment_id);
      expect(cut, "a row exists for the aired-then-undone break").toBeTruthy();
      expect(cut, "marked cut short, the chip's look, the compositor's").toMatchObject({ cut_short: true, style: "chip", writer: "compositor" });
      expect(rows.filter((a) => a.moment_id === second!.moment_id), "counted ONCE").toHaveLength(1);
      await beatOk(s, { state: "playing", programmePhase: "live", airings: lines.map((l) => l.airing) }, "the same lines POSTed again");
      expect((await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === second!.moment_id), "NEGATIVE: the same lines again are still ONE row").toHaveLength(1);
      expect(cut!.ended_at, "positive pair: the closed row has an end").not.toBeNull();
      expect((await assignmentsFor(rig.fixtureId)).map((a) => a.moment_id).sort(), "an aired break's assignment is KEPT after the undo").toEqual([assignments[0]!.moment_id, second!.moment_id].sort());
      expect(isSponsorCardId(second!.moment_id), "the id is a break card's").toBe(true);
      const checked = `frames ${recEnd.frames}, over-card frames ${recEnd.overCardFrames}, sponsor-card frames ${recEnd.sponsorCardFrames}, assignments 2, airing rows ${rows.length}, console lines ${cef.sponsorLines().length}, wicket beats on air ${airLife(recEnd, isSlabIdOf(wicketSeq)).length} (pulled) + ${airLife(recEnd, isSlabIdOf(redoneSeq)).length} (re-recorded)`;
      console.log(`C1 checked: ${checked}`);
      test.info().annotations.push({ type: "checked", description: checked });
    } finally {
      await cef.context.close().catch(() => {});
    }
  } finally {
    // `owner` is closed by afterEach, after the composed session has ended through it.
  }
});

test("C2 the dormant compositor page, ice hockey: a period end's sponsor airs and rides the heartbeat as ONE row; R40 - the period end taken back ON AIR cuts the chip short (the assignment kept)", async ({ browser }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  expect(POOL_HOLD.holdMs, "the journey's hold is declared from its own clocks").toBeGreaterThan(cycleMs(FAKE_CONNECT_MS));
  expect(POOL_HOLD.holdMs - cycleMs(FAKE_CONNECT_MS), "the pool is held at least as long as THIS journey streams").toBeGreaterThanOrEqual(C2_STREAM_MS);
  expect(breakSizeOf("icehockey", "period_end"), "premise: a period's end is the ice hockey module's MAJOR break (the card, then the sponsor)").toBe("major");
  const owner = await browser.newContext({ storageState: EMPTY_JAR, viewport: { width: 1280, height: 900 } });
  owners.push(owner);
  const ownerPage = await owner.newPage();
  const req = ownerPage.request;
  // The rig: an ice hockey fixture started, ONE partner sponsor ticked, Busy, the code minted (the G8 kit's seed).
  const seed = await seedG12Rig(ownerPage, G12_ICEHOCKEY, ["partner"], "c2");
  const { rig } = seed;
  const [no] = await withDb((sql) => sql<{ no: number }[]>`select fixture_no as no from fixtures where id = ${rig.fixtureId}`);
  expect(no, "premise: the rig's fixture has a run-sheet number").toBeTruthy();
  const org: StandInOrg = { ctx: owner, page: ownerPage, orgId: rig.orgId, orgSlug: rig.orgSlug, orgName: rig.orgSlug, userId: seed.ownerUserId, email: rig.ownerEmail };
  const fx: StandInFixture = {
    competitionId: rig.competitionId,
    compSlug: rig.compSlug,
    divisionId: rig.divisionId,
    divSlug: rig.divSlug,
    fixtureId: rig.fixtureId,
    fixturePath: `/o/${rig.orgSlug}/c/${rig.compSlug}/d/${rig.divSlug}/f/${no!.no}`,
  };
  const s = await composedSession(org, fx, reserve, sessions);
  expect(s.overlayUrl.searchParams.get("host"), "premise: the page is the compositor's").toBe("compositor");
  const cef = await compositorPage(browser, s, "live");
  try {
    await cef.context.addInitScript(installG12Recorder);
    await cef.page.reload();
    const page = cef.page;
    await expect(page.getByTestId("ovl-design-clock-goal"), "the compositor page draws the clock-and-goal design").toHaveCount(1, { timeout: 45_000 });
    await beatOk(s, { state: "playing", programmePhase: "live" }, "the first beat, reporting live");
    const pick = async <T,>(pickFn: (r: G12Record) => T | null | undefined | false, message: string, timeout: number): Promise<T> => {
      await expect.poll(async () => (pickFn(await pullG12(page)) ? "found" : "pending"), { message, timeout, intervals: [100] }).toBe("found");
      return pickFn(await pullG12(page)) as T;
    };
    expect((await pullG12(page)).frames, "anti-vacuity: the recorder is running before the first event").toBeGreaterThan(0);

    // ---- a period end, taken from the engine's own next advance (never typed): its card, then the partner's chip.
    await sendEvent(req, rig.fixtureId, "icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });
    const advance = async (): Promise<string> => {
      const detail = (await foldSummary(rig.fixtureId)).detail as { nextAdvance?: string };
      expect(detail.nextAdvance, "premise: the engine names its next advance").toBeTruthy();
      return sendEvent(req, rig.fixtureId, "icehockey.period.advance", { to: detail.nextAdvance });
    };
    const { openerId: endId, sent } = await playUntilBreak(req, rig.fixtureId, "period_end", advance);
    expect(sent, "anti-vacuity: the period end took at least one advance").toBeGreaterThan(0);
    const seq = await seqOfEvent(rig.fixtureId, endId);
    const momentId = `${seq}:sponsor.period_end`;
    await pick((r) => r.breakCard.find((e) => e.present && e.kind === "period_end" && e.phase === "hold"), "the period-end card reaches hold", PERIOD_TO_SPONSOR_MS);
    const chip = await pick((r) => r.sponsor.find((e) => e.present && e.phase === "hold"), "the partner's chip reaches hold", PERIOD_TO_SPONSOR_MS);
    expect(chip.style, "the page draws the partner's CHIP").toBe(SPONSOR_STYLE_BY_TIER.partner);
    expect(chip.tier).toBe("partner");
    const assigned = await assignmentsFor(rig.fixtureId, "%:sponsor.%");
    expect(assigned, "ONE assignment for the one break").toHaveLength(1);
    expect(assigned[0], "on the period end's own moment, the chip's look").toMatchObject({ moment_id: momentId, style: "chip", sponsor_id: seed.sponsors[0]!.id });
    const rec = await pullG12(page);
    expect(rec.breakCardFrames, "anti-vacuity: frames held the break card").toBeGreaterThan(0);
    expect(rec.sponsorCardFrames, "anti-vacuity: frames held the chip").toBeGreaterThan(0);
    expect(rec.coPresentFrames + rec.coPresentMutations, "no frame held the break card and the chip together (R11)").toBe(0);
    expect(rec.titles.map((t) => t.title), "the compositor page's health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);

    // ---- AIRED, THEN UNDONE: the START line goes up the REAL heartbeat route WHILE the chip holds, the open row is asserted, only then is the
    // period end taken back (POSTing both lines after the undo would take the void race's `rotation` fallback instead: a different path).
    await expect
      .poll(() => cef.sponsorLines().filter((l) => l.kind === "start" && l.json.momentId === momentId).length, { message: "the page printed the START line for the period end's chip", timeout: PUSH_CEILING_MS, intervals: [100] })
      .toBe(1);
    const startLines = cef.sponsorLines().filter((l) => l.kind === "start");
    expect(startLines[0]!.json.style, "the line names the chip's look").toBe("chip");
    await beatOk(s, { state: "playing", programmePhase: "live", airings: startLines.map((l) => l.airing) }, "the heartbeat carrying the chip's START, while it holds");
    const open = (await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === momentId);
    expect(open, "the START wrote ONE open row before the undo").toHaveLength(1);
    expect(open[0]!.ended_at, "open: the chip is still on air").toBeNull();
    const cursor = cef.mark();
    const voidAtPage = await page.evaluate(() => performance.now());
    const voidAtNode = Date.now();
    await voidG12Event(req, rig.fixtureId, endId);
    const lagMs = Date.now() - voidAtNode;
    await pick((r) => (r.sponsor.at(-1)?.present === false ? true : null), "the chip is pulled", SPONSOR_LEAVE_MS + undoPullMs("compositor", lagMs));
    const after = await pullG12(page);
    const pulledAt = after.sponsor.at(-1)!.t;
    expect(pulledAt - voidAtPage, `the chip left within the undo's pull of the send (ℓ ${lagMs} ms, D ${D} ms, drain ${DRAIN} ms)`).toBeLessThanOrEqual(undoPullMs("compositor", lagMs));
    // PULLED, not ridden out: from its first frame to its leave the chip's life is under a whole minor/major sponsor card's.
    const holdIdx = after.sponsor.flatMap((e, i) => (e.present && e.phase === "hold" ? [i] : []));
    let first = holdIdx[0]!;
    while (first > 0 && after.sponsor[first - 1]!.present) first--;
    const lifeMs = pulledAt - after.sponsor[first]!.t;
    expect(lifeMs, `the chip was PULLED (life ${lifeMs.toFixed(0)} ms), not ridden out (${MINOR_CARD_LIFE_MS} ms)`).toBeLessThan(MINOR_CARD_LIFE_MS);
    const ends = cef.sponsorLines(cursor).filter((l) => l.kind === "end");
    expect(ends, "the pulled chip wrote ONE end line").toHaveLength(1);
    expect(ends[0]!.json.cutShort, "and it says cutShort: an undo ends the card early").toBe(true);
    await beatOk(s, { state: "playing", programmePhase: "live", airings: ends.map((l) => l.airing) }, "the heartbeat carrying the cut-short END");
    await expect
      .poll(async () => (await airingsFor(rig.fixtureId)).filter((a) => a.ended_at !== null).length, { message: "the heartbeat closed the airing", timeout: BEAT_MS, intervals: [250] })
      .toBe(1);
    const rows = await airingsFor(rig.fixtureId);
    expect(rows, "ONE sponsor_airings row").toHaveLength(1);
    expect(rows[0], "marked cut short, the chip's look, the compositor's, on the assignment's moment").toMatchObject({ moment_id: momentId, writer: "compositor", style: "chip", cut_short: true, sponsor_id: seed.sponsors[0]!.id });
    expect(rows[0]!.ended_at, "positive pair: the closed row has an end").not.toBeNull();
    await beatOk(s, { state: "playing", programmePhase: "live", airings: [...startLines, ...ends].map((l) => l.airing) }, "the same lines POSTed again");
    expect((await airingsFor(rig.fixtureId)).filter((a) => a.moment_id === momentId), "NEGATIVE: the same lines again are still ONE row").toHaveLength(1);
    expect((await assignmentsFor(rig.fixtureId, "%:sponsor.%")).map((a) => a.moment_id), "an AIRED break's assignment is KEPT after the undo").toEqual([momentId]);
    const checked = `frames ${after.frames}, break-card frames ${after.breakCardFrames}, sponsor-card frames ${after.sponsorCardFrames}, assignments 1, airing rows ${rows.length}, console lines ${cef.sponsorLines().length}`;
    console.log(`C2 checked: ${checked}`);
    test.info().annotations.push({ type: "checked", description: checked });
  } finally {
    await cef.context.close().catch(() => {});
  }
});
