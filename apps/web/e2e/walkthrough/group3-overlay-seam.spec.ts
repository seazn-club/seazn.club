// Per-sport overlay GROUP 3, H13 - THE SEAM PROOF PER HOST for the "other" design (carrom, generic, chess = the engine's `boardgame`), PHONE FIRST
// then the browser host (R53: since Stage A every stream's overlay is drawn by the phone; the compositor is dormant and is not a host of this file -
// a paired passthrough session is SEEDED, never started: `pairedPhoneSession`, the cricket and groups 1-2 seams do the same).
// Run by CI only (e2e.yml, the `walkthrough` project; listed in `e2e-ci-wiring.test.ts`'s WALKTHROUGH_SPECS).
//
// WHAT "THE SEAM" MEANS HERE (AGENTS.md class 1). An event the scorer's API appends (or the REAL pad sends) reaches a SERVED page opened BEFORE the
// first event, and the page draws it through the REAL producers (consumer -> wire -> core -> design), and what the page airs reaches
// `sponsor_assignments` / `sponsor_airings`. Every figure the page shows is held to the ENGINE's own fold, node-side (`foldSummary`: the module's
// `foldMatch` + `summaryOf` over `score_events`, voids and Corrects resolved by the engine) - never typed, never read off the page under test.
//
//   C1  CARROM (a), each host: a board (BOARD n slab, the board-end card for BREAK_CARD_HOLD_MS, THEN one rotation look); a foul (FOUL slab, the
//       offender named); the game-closing board (GAME n WON slab, the game-end card, THEN the title banner); no frame holds a break card and a sponsor
//       together (0 of > 0); ONE assignment per aired break; the box (header, both rows, the breaker coin) equal to the fold.
//   G1  GENERIC (b), each host: a +3 press (SCORE slab), a -1 (nothing), the final (MATCH WON, then the Result screen, then the decided Stream ended
//       after RESULT_TO_FINAL_MS); ZERO assignment rows because generic declares no breaks.
//   K1  CHESS (c), each host: a pairing (board 3, home Black: the tile on the home row reads Black), a checkmate (CHECKMATE slab, then the Result
//       screen with METHOD / WHITE / CONTROL); R41 - no clock-shaped text on any observed frame outside Starting soon, the header shows the control.
//   D1  CARROM R40 (d), each host, on the REAL pad: a board recorded and taken back ON AIR (slab pulled, the box back to the fold, the board-end card and
//       its sponsor never reach the DOM, its assignment never exists); re-recorded (the slab airs once again: R52); the pad's atomic Correct after it
//       (never re-enters hold); a board not taken back holds its whole OVERLAY_MOMENT_HOLD_MS.
//   O3  GENERIC OWED3, each host: a decided match Corrected to a DRAW and back to the other side's win - the outcome slab of the NEW kind airs once.
//
// AIRING CONTRACT PER HOST, as the code runs (a deviation from the plan's "no sponsor_airings row on the phone", recorded in the handback): a PAIRED
// phone session's page POSTs its cards' start and end and the route writes `sponsor_airings` with `writer = 'phone'`; the BROWSER host writes none.
// Both write ONE `sponsor_assignments` row per break.
//
// ONE BUDGET RULE (AGENTS.md class 20): every wait is a sum of declared constants, so moving a hold moves its budget.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { apiJson, withDb } from "../helpers";
import { consentedAnonymousState } from "../scorepad-a11y-kit";
import {
  DETECT_SLACK_MS,
  PUSH_CEILING_MS,
  SEED_MS,
  SLAB_LIFE_MS,
  WRITE_MS,
  airingsFor,
  assignmentsFor,
  endPairedSession,
  hostLag,
  seqOfEvent,
  sponsorLeaveMs,
  undoPullMs,
} from "../helpers/overlay-seam-kit";
import { breakCardLife, breakSizeOf, correctEvent, enWord, sendEvent, slabLife } from "../helpers/group12-seam-kit";
import {
  EMPTY_JAR,
  HOSTS,
  LOAD_MS,
  G3_CARROM,
  G3_CHESS,
  G3_GENERIC,
  carromBoardKey,
  carromBoxOf,
  declaredBreaks,
  displayNameOf,
  filled,
  foldSummary,
  holdSpellMs,
  lastBox,
  openG3Host,
  pullG3,
  scoredCfg,
  seatLineups,
  seedG3Rig,
  slabEntries,
  waitG3,
  type G3HostPage,
  type G3Record,
  type Host,
} from "../helpers/group3-seam-kit";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../../src/components/overlay/moment-timing";
import { RESULT_TO_FINAL_MS } from "../../src/components/overlay/core/phase";
import { BREAK_CARD_HOLD_MS } from "../../src/lib/overlay-break-card";
import { MATCH_WON_HOLD_MS } from "../../src/lib/overlay-match-won";
import { OVERLAY_TITLE_PREFIX } from "../../src/lib/overlay-title";
import { HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { SPONSOR_STYLE_BY_TIER, type BreakSize } from "../../src/lib/sponsor-plan";
import { SPONSOR_TIERS, type SponsorTier } from "../../src/lib/sponsor-tiers";

/** A break card's whole life on air: fold in, its hold, fold out. */
const BREAK_CARD_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + BREAK_CARD_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
/** From the write that opens a break to its card's hold: the push, whatever slabs stand ahead in the queue (a game's win and a board's), the fold in. */
const TO_CARD_MS = PUSH_CEILING_MS + 2 * SLAB_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
/** From the card's hold to the sponsor's: the card's rest of life and the sponsor's fold in. */
const CARD_TO_SPONSOR_MS = BREAK_CARD_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
/** The slack on a test's whole budget. */
const SLACK_MS = 60_000;
/** The opponent's coins on the table when a board ends (a board's points for the winner: `opponentCoinsLeft` x pointsPerCoin). */
const COINS_LEFT = 9;
/** A MATCH WON slab's whole life on air (its own, longer hold). */
const MATCH_WON_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + MATCH_WON_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
/** The most boards C1 plays to close game 1 (the loop's own cap; the engine's first-to-`gameTo` closes it in fewer). */
const CARROM_BOARDS_CAP = 6;

async function closeHost(h: G3HostPage | null): Promise<void> {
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

/** The airing rows a HOST's contract allows: the browser writes none; a paired phone writes only `writer = 'phone'` rows. */
async function expectAiringContract(host: Host, fixtureId: string, label: string): Promise<number> {
  const rows = await airingsFor(fixtureId);
  if (host === "browser") expect(rows, `${label}: the BROWSER host writes ZERO sponsor_airings rows`).toHaveLength(0);
  else for (const r of rows) expect(r.writer, `${label}: the phone writes its own rows only, never the compositor's`).toBe("phone");
  return rows.length;
}

/** The sponsor's whole airing, off the recorder: the card of the assignment's OWN moment reaches hold in its tier's look, then leaves. */
async function expectSponsorAired(page: Page, assigned: { moment_id: string; style: string; sponsor_id: string | null }, label: string, timeout: number, size: BreakSize): Promise<SponsorTier> {
  const air = await waitG3(page, (r) => r.onair.find((e) => e.id === assigned.moment_id && e.phase === "hold"), `${label}: the assignment's moment (${assigned.moment_id}) reaches hold on air`, timeout);
  const hold = (await pullG3(page)).sponsor.find((e) => e.present && e.phase === "hold" && e.t >= air.t - 250);
  expect(hold, `${label}: the sponsor card is drawn at that moment`).toBeTruthy();
  const tier = await tierOf(assigned.sponsor_id!);
  expect(SPONSOR_TIERS, `${label}: the assigned sponsor's tier is a ticked tier`).toContain(tier);
  expect(assigned.style, `${label}: the assignment carries its tier's style`).toBe(SPONSOR_STYLE_BY_TIER[tier]);
  expect(hold!.style, `${label}: the card draws that style`).toBe(SPONSOR_STYLE_BY_TIER[tier]);
  await waitG3(page, (r) => (r.sponsor.at(-1)?.present === false ? true : null), `${label}: the sponsor card leaves`, sponsorLeaveMs(size));
  return tier;
}

/** After a break's sponsor: no frame held a break card and a sponsor card together; both were observed (the positive pair). */
async function expectNeverTogether(page: Page, label: string): Promise<void> {
  const rec = await pullG3(page);
  expect(rec.breakCardFrames, `${label}: anti-vacuity - frames held a break card`).toBeGreaterThan(0);
  expect(rec.sponsorCardFrames, `${label}: anti-vacuity - frames held a sponsor card`).toBeGreaterThan(0);
  expect(rec.coPresentFrames, `${label}: no rAF frame (of ${rec.frames}) held a break card and a sponsor card together (R11)`).toBe(0);
  expect(rec.coPresentMutations, `${label}: and no DOM mutation did either`).toBe(0);
}

/** Nothing on air for a beat: the last on-air entry is "" and has stood for two folds. Call only AFTER the moment under test was seen on air. */
async function waitQuiet(page: Page, label: string, timeout: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const last = (await pullG3(page)).onair.at(-1);
        return last !== undefined && last.id === "" && (await pageNow(page)) - last.t >= 2 * OVERLAY_MOMENT_FOLD_MS ? "quiet" : `on air: ${last?.id ?? "?"} ${last?.phase ?? ""}`;
      },
      { message: `${label}: the queue drains (nothing on air)`, timeout, intervals: [100] },
    )
    .toBe("quiet");
}

/** The ids of the moments that reached `hold`, in the order they did (the on-air order a viewer saw). */
const heldOrder = (rec: Pick<G3Record, "onair">): string[] => rec.onair.filter((e) => e.phase === "hold").map((e) => e.id);

const seqIndex = (order: string[], id: string): number => {
  const at = order.indexOf(id);
  expect(at, `${id} reached hold (on-air order: ${order.join(" > ")})`).toBeGreaterThanOrEqual(0);
  return at;
};

// ===========================================================================================================================
// CARROM
// ===========================================================================================================================
/** What carrom's box reads for the fold, as the page's cells: each side's FINISHED games' points, then the open game's. */
function carromRowValues(expected: ReturnType<typeof carromBoxOf>, side: "home" | "away"): string[] {
  return [...expected.finished.map((g) => String(g[side])), ...(expected.open === null ? [] : [String(expected.open[side])])];
}

/** The box the page draws equals the ENGINE's fold of the ledger as it stands now: header, both rows' cells and the breaker coin. */
async function expectCarromBoxEqualsFold(page: Page, fixtureId: string, home: string, away: string, maxBoards: number, label: string, timeout: number): Promise<ReturnType<typeof carromBoxOf>> {
  let want!: ReturnType<typeof carromBoxOf>;
  await expect
    .poll(
      async () => {
        want = carromBoxOf(await foldSummary(fixtureId), home, away, false);
        const box = (await pullG3(page)).box.at(-1);
        if (box === undefined || box.head === null) return "the page drew no box yet";
        const header = `${filled(enWord("overlay.header.game"), { n: want.game })} · ${filled(enWord("overlay.header.board"), { n: want.open?.board ?? 1, of: maxBoards })}`;
        const got = { header: box.head.label, home: box.rows[0]!.cells.map((c) => c.value), away: box.rows[1]!.cells.map((c) => c.value), coins: [box.rows[0]!.mark, box.rows[1]!.mark] };
        const exp = { header, home: carromRowValues(want, "home"), away: carromRowValues(want, "away"), coins: want.coins };
        return JSON.stringify(got) === JSON.stringify(exp) ? "equal" : `page ${JSON.stringify(got)} vs fold ${JSON.stringify(exp)}`;
      },
      { message: `${label}: the box (header, both rows, the breaker's coin) equals the module's fold of score_events`, timeout, intervals: [250] },
    )
    .toBe("equal");
  return want;
}

test.describe("group 3 seam: carrom (other design)", () => {
  for (const host of HOSTS) {
    test(`C1 ${host} host: a board's slab, its end card, then one look; a foul names the offender; the game-closing board - GAME WON, the game-end card, then the title banner; never together; box = fold`, async ({ browser }) => {
      const boardSize = breakSizeOf("carrom", "board_end");
      const gameSize = breakSizeOf("carrom", "game_end");
      expect(boardSize, "premise: a board's end is the carrom module's MINOR break (a rotation look)").toBe("minor");
      expect(gameSize, "premise: a game's end is the carrom module's MAJOR break (the title sponsor's first claim)").toBe("major");
      const lag = hostLag(host);
      const perBoard = TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(boardSize);
      test.setTimeout(SEED_MS + (2 * SPONSOR_TIERS.length + 10 + 2 * CARROM_BOARDS_CAP) * WRITE_MS + 2 * LOAD_MS + CARROM_BOARDS_CAP * perBoard + sponsorLeaveMs(gameSize) + lag.delayMs + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: G3HostPage | null = null;
      try {
        const seed = await seedG3Rig(ownerPage, G3_CARROM, SPONSOR_TIERS, `c1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        const home = rig.homeEntrantId;
        const away = rig.awayEntrantId;
        h = await openG3Host(browser, ownerPage, seed, host, `C1 ${host}`);
        const page = h.page;
        const cfg = await scoredCfg<{ maxBoards: number }>(rig.fixtureId);

        // ---- a board: the BOARD slab, the board-end card for BREAK_CARD_HOLD_MS, THEN one rotation look.
        const board1 = await sendEvent(req, rig.fixtureId, "carrom.board.summary", { winner: home, opponentCoinsLeft: COINS_LEFT });
        const seq1 = await seqOfEvent(rig.fixtureId, board1);
        const key1 = carromBoardKey(1, 1);
        expect(key1, "premise: game 1's board 1 has a key (R52)").not.toBeNull();
        const points1 = ((await foldSummary(rig.fixtureId)).detail as { games: { boards: { points: number }[] }[] }).games[0]!.boards[0]!.points;
        const slab1 = await waitG3(page, (r) => slabEntries(r, String(key1)).find((e) => e.phase === "hold"), "BOARD 1's slab reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(slab1.kind, "the slab is the board's").toBe("board");
        expect(slab1.word, "the slab's word is BOARD 1").toBe(filled(enWord("overlay.moment.board"), { n: 1 }));
        expect(slab1.score, "the slab's figure is the engine's points for the board").toBe(`+${points1}`);
        const card1 = await waitG3(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(seq1) && e.phase === "hold"), "the board-end card reaches hold", TO_CARD_MS);
        expect(card1.kind, "the card is the board's end").toBe("board_end");
        expect(card1.title, "the card names the board").toBe(filled(enWord("overlay.break.endOfBoardN"), { n: 1 }));
        await waitG3(page, (r) => (r.breakCard.at(-1)?.present === false ? true : null), "the card leaves", BREAK_CARD_LIFE_MS + WRITE_MS);
        const life1 = breakCardLife(await pullG3(page), "board_end");
        expect(life1.spells, "exactly one board-end card aired").toBe(1);
        expect(life1.holdMs!, `the card held BREAK_CARD_HOLD_MS (${BREAK_CARD_HOLD_MS}) before leaving`).toBeGreaterThanOrEqual(BREAK_CARD_HOLD_MS - 100);
        const assigned1 = await assignmentsFor(rig.fixtureId, `${seq1}:sponsor.board_end`);
        expect(assigned1, "ONE assignment for the board's break").toHaveLength(1);
        await expectSponsorAired(page, assigned1[0]!, "C1 board 1", CARD_TO_SPONSOR_MS, boardSize);
        const order1 = heldOrder(await pullG3(page));
        expect(seqIndex(order1, `${key1}:board`) < seqIndex(order1, `${seq1}:breakCard`) && seqIndex(order1, `${seq1}:breakCard`) < seqIndex(order1, `${seq1}:sponsor.board_end`), "on air: the BOARD slab, THEN the card, THEN the look").toBe(true);
        await waitQuiet(page, "after board 1", sponsorLeaveMs(boardSize));
        const afterBoard1 = await expectCarromBoxEqualsFold(page, rig.fixtureId, home, away, cfg.maxBoards, "after board 1", PUSH_CEILING_MS + WRITE_MS);
        expect(afterBoard1.open!.home, "premise: the open game holds the board's points for home").toBe(points1);

        // ---- a foul: the FOUL slab names the OFFENDER (the side that gave the points away), `+delta`.
        const foul = await sendEvent(req, rig.fixtureId, "carrom.game.adjust", { entrantId: home, delta: 2, reason: "foul", offendingEntrantId: away });
        const foulSeq = await seqOfEvent(rig.fixtureId, foul);
        const foulSlab = await waitG3(page, (r) => slabEntries(r, String(foulSeq)).find((e) => e.phase === "hold"), "the foul's slab reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(foulSlab.kind, "the slab is an umpire adjustment").toBe("adjust");
        expect(foulSlab.word, "its word is FOUL").toBe(enWord("overlay.carrom.reason.foul"));
        expect(foulSlab.score, "its figure is the delta").toBe("+2");
        const awayName = await displayNameOf(away);
        const homeName = await displayNameOf(home);
        expect(awayName.charAt(0) !== homeName.charAt(0), "premise: the two sides' initials differ, so the offender is told apart").toBe(true);
        expect(foulSlab.side?.startsWith(`${awayName.charAt(0)}.`), `the OFFENDER (away: "${awayName}") is named, not the side credited (slab side "${foulSlab.side}")`).toBe(true);
        await waitQuiet(page, "after the foul", SLAB_LIFE_MS + PUSH_CEILING_MS);

        // ---- boards until the engine's fold closes game 1: GAME 1 WON, the game-end card, THEN the title banner.
        let closingSeq = 0;
        let played = 1;
        for (let n = 2; n <= CARROM_BOARDS_CAP && closingSeq === 0; n++) {
          const ev = await sendEvent(req, rig.fixtureId, "carrom.board.summary", { winner: home, opponentCoinsLeft: COINS_LEFT });
          const seq = await seqOfEvent(rig.fixtureId, ev);
          played = n;
          const games = ((await foldSummary(rig.fixtureId)).detail as { games: { winner: string | null }[] }).games;
          if (games[0]!.winner !== null) closingSeq = seq;
          else {
            await waitG3(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(seq) && e.phase === "hold"), `board ${n}'s card reaches hold`, TO_CARD_MS + perBoard);
            await waitQuiet(page, `after board ${n}`, CARD_TO_SPONSOR_MS + sponsorLeaveMs(boardSize));
          }
        }
        expect(closingSeq, `premise: the engine's fold closed game 1 within ${CARROM_BOARDS_CAP} boards (it closed on board ${played})`).toBeGreaterThan(0);
        const won = await waitG3(page, (r) => slabEntries(r, String(closingSeq)).find((e) => e.phase === "hold"), "the GAME WON slab reaches hold", PUSH_CEILING_MS + 2 * SLAB_LIFE_MS);
        expect(won.kind, "the closing board's slab is the game's win").toBe("gameWon");
        expect(won.word, "its word is GAME 1 WON").toBe(filled(enWord("overlay.carrom.gameWon"), { n: 1 }));
        const endCard = await waitG3(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(closingSeq) && e.phase === "hold"), "the game-end card reaches hold", TO_CARD_MS);
        expect(endCard.kind, "the card is the game's end").toBe("game_end");
        expect(endCard.title, "the card names the game").toBe(filled(enWord("overlay.break.endOfGameN"), { n: 1 }));
        await waitG3(page, (r) => (r.breakCard.at(-1)?.present === false ? true : null), "the game-end card leaves", BREAK_CARD_LIFE_MS + WRITE_MS);
        const gameAssigned = await assignmentsFor(rig.fixtureId, `${closingSeq}:sponsor.game_end`);
        expect(gameAssigned, "ONE assignment for the game's end").toHaveLength(1);
        const tier = await expectSponsorAired(page, gameAssigned[0]!, "C1 game end", CARD_TO_SPONSOR_MS, gameSize);
        expect(tier, "a MAJOR break's first claim is the title tier's (spec 6.5, R21): the title banner").toBe("title");
        const order = heldOrder(await pullG3(page));
        expect(
          seqIndex(order, `${closingSeq}:gameWon`) < seqIndex(order, `${closingSeq}:breakCard`) && seqIndex(order, `${closingSeq}:breakCard`) < seqIndex(order, `${closingSeq}:sponsor.game_end`),
          "on air: GAME WON, THEN the game-end card, THEN the title banner",
        ).toBe(true);

        await waitQuiet(page, "after game 1", sponsorLeaveMs(gameSize));
        const final = await expectCarromBoxEqualsFold(page, rig.fixtureId, home, away, cfg.maxBoards, "after game 1 closed", PUSH_CEILING_MS + WRITE_MS);
        expect(final.finished.length, "premise: the fold holds ONE finished game").toBe(1);
        await expectNeverTogether(page, "C1");
        const rec = await pullG3(page);
        expect(rec.clockFrames, "positive pair for R41's scan: carrom's box DOES show a match timer, and the recorder saw it").toBeGreaterThan(0);
        await expectAiringContract(host, rig.fixtureId, "C1");
        expect(rec.titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
        test.info().annotations.push({ type: "checked", description: `${host}: frames ${rec.frames}, boards ${played}, slab entries ${rec.slab.length}, break-card frames ${rec.breakCardFrames}, sponsor frames ${rec.sponsorCardFrames}, assignments ${(await assignmentsFor(rig.fixtureId, "%")).length}` });
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// GENERIC
// ===========================================================================================================================
/** Generic's box equals the fold: each side's line and, once decided, the verdict (`decided`, the winner's tick). `winner` is what the test SENT. */
async function expectGenericBoxEqualsFold(page: Page, fixtureId: string, decided: boolean, winner: "home" | "away" | null, label: string, timeout: number): Promise<string[]> {
  let want: string[] = [];
  await expect
    .poll(
      async () => {
        want = (await foldSummary(fixtureId)).perSide.map((p) => p.line.split(" ")[0] ?? p.line);
        const box = (await pullG3(page)).box.at(-1);
        if (box === undefined) return "the page drew no box yet";
        const got = { cells: box.rows.map((r) => r.cells.map((c) => c.value).join("/")), decided: box.decided, winners: box.rows.map((r) => r.winner) };
        const exp = { cells: want, decided, winners: [winner === "home", winner === "away"] };
        return JSON.stringify(got) === JSON.stringify(exp) ? "equal" : `page ${JSON.stringify(got)} vs fold ${JSON.stringify(exp)}`;
      },
      { message: `${label}: the box equals the module's fold of score_events`, timeout, intervals: [250] },
    )
    .toBe("equal");
  return want;
}

test.describe("group 3 seam: generic (other design)", () => {
  for (const host of HOSTS) {
    test(`G1 ${host} host: a +3 press (SCORE slab), a -1 (nothing), the final (MATCH WON, the Result screen, then Stream ended after RESULT_TO_FINAL_MS); zero assignments - generic declares no breaks`, async ({ browser }) => {
      expect(declaredBreaks("generic"), "premise: generic declares NO natural breaks, so zero assignments is the module's doing, not the host's").toBeUndefined();
      const lag = hostLag(host);
      test.setTimeout(SEED_MS + (2 * SPONSOR_TIERS.length + 10) * WRITE_MS + 2 * LOAD_MS + 3 * (PUSH_CEILING_MS + SLAB_LIFE_MS) + MATCH_WON_LIFE_MS + RESULT_TO_FINAL_MS + PUSH_CEILING_MS + lag.delayMs + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: G3HostPage | null = null;
      try {
        const seed = await seedG3Rig(ownerPage, G3_GENERIC, SPONSOR_TIERS, `g1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        const home = rig.homeEntrantId;
        h = await openG3Host(browser, ownerPage, seed, host, `G1 ${host}`);
        const page = h.page;

        // ---- +3: the SCORE slab, the box 3 - 0.
        const press = await sendEvent(req, rig.fixtureId, "generic.score", { by: home, points: 3 });
        const pressSeq = await seqOfEvent(rig.fixtureId, press);
        const slab = await waitG3(page, (r) => slabEntries(r, String(pressSeq)).find((e) => e.phase === "hold"), "the +3's slab reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(slab.kind, "the slab is a score").toBe("score");
        expect(slab.word, "its word is SCORE").toBe(enWord("overlay.moment.score"));
        expect(slab.score, "its figure is +3").toBe("+3");
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, false, null, "after +3", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 3 - 0").toEqual(["3", "0"]);
        await waitQuiet(page, "after +3", SLAB_LIFE_MS + PUSH_CEILING_MS);

        // ---- -1: nothing airs (a take-away is no moment), the box falls to 2 - 0 (the positive pair).
        const framesBefore = (await pullG3(page)).frames;
        const slabsBefore = (await pullG3(page)).slab.length;
        const minus = await sendEvent(req, rig.fixtureId, "generic.score", { by: home, points: -1 });
        const minusSeq = await seqOfEvent(rig.fixtureId, minus);
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, false, null, "after -1", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 2 - 0").toEqual(["2", "0"]);
        await page.waitForTimeout(SLAB_LIFE_MS);
        const afterMinus = await pullG3(page);
        expect(afterMinus.frames - framesBefore, "anti-vacuity: frames were observed after the -1").toBeGreaterThan(0);
        expect(slabEntries(afterMinus, String(minusSeq)), `the -1 aired NOTHING (0 slab entries of seq ${minusSeq}, ${afterMinus.slab.length - slabsBefore} new entries in all)`).toHaveLength(0);
        expect(afterMinus.slab.slice(slabsBefore).filter((e) => e.present), "no slab of any kind aired after the -1").toHaveLength(0);

        // ---- the final: MATCH WON, then the Result screen, then Stream ended (decided) after RESULT_TO_FINAL_MS.
        const final = await sendEvent(req, rig.fixtureId, "generic.result", { p1Score: 3, p2Score: 1 });
        const finalSeq = await seqOfEvent(rig.fixtureId, final);
        const wonAt = await pageNow(page);
        const won = await waitG3(page, (r) => slabEntries(r, String(finalSeq)).find((e) => e.phase === "hold"), "MATCH WON reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(won.kind, "the final's slab is the match's win").toBe("matchWon");
        expect(won.word, "its word is MATCH WON").toBe(enWord("overlay.moment.matchWon"));
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, true, "home", "after the final", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 3 - 1").toEqual(["3", "1"]);
        const result = await waitG3(page, (r) => r.scene.find((e) => e.card === "result" && e.scene === null), "the Result screen is drawn", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(result.headline, "the Result screen carries the score").toContain("3 – 1");
        const ended = await waitG3(page, (r) => r.scene.find((e) => e.card === "result" && e.scene === "final"), "Stream ended (decided) is drawn", RESULT_TO_FINAL_MS + PUSH_CEILING_MS + WRITE_MS);
        expect(ended.t - wonAt, `Stream ended came RESULT_TO_FINAL_MS (${RESULT_TO_FINAL_MS}) after the match was decided, not before`).toBeGreaterThanOrEqual(RESULT_TO_FINAL_MS - DETECT_SLACK_MS - PUSH_CEILING_MS);
        expect(result.t, "the Result screen was up BEFORE Stream ended").toBeLessThan(ended.t);

        // ---- zero assignments, zero airings: no break was declared.
        expect(await assignmentsFor(rig.fixtureId, "%"), "ZERO sponsor_assignments rows - generic declares no breaks").toHaveLength(0);
        expect(await expectAiringContract(host, rig.fixtureId, "G1"), "and ZERO airings: no sponsor card aired").toBe(0);
        const rec = await pullG3(page);
        expect(rec.sponsorCardFrames, "anti-vacuity: no sponsor frame (of " + rec.frames + ") was observed - and frames were").toBe(0);
        expect(rec.frames, "frames were observed").toBeGreaterThan(0);
        expect(rec.clockFrames, "positive pair for R41's scan: generic's box DOES show a match timer, and the recorder saw it").toBeGreaterThan(0);
        expect(rec.titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// CHESS
// ===========================================================================================================================
/** The chess clock a division is configured with, and the control label the header must read for it ("RAPID 15+10"). */
const CHESS_CLOCK = { base: 900, increment: 10 } as const;
const chessControlLabel = (variantKey: string): string => `${variantKey.toUpperCase()} ${CHESS_CLOCK.base / 60}+${CHESS_CLOCK.increment}`;

/** R41: every clock-shaped text the recorder saw, as `{t, texts}`, on a frame whose match screen is not `card`. */
function clocksOutsideScene(rec: Pick<G3Record, "clock" | "scene">, card: string): { t: number; texts: string[] }[] {
  return rec.clock.filter((c) => {
    if (c.texts.length === 0) return false;
    const scene = [...rec.scene].reverse().find((s) => s.t <= c.t);
    return scene?.card !== card;
  });
}

test.describe("group 3 seam: chess (other design)", () => {
  for (const host of HOSTS) {
    test(`K1 ${host} host: a pairing (board 3, home Black), a checkmate (CHECKMATE slab, the Result screen with METHOD / WHITE / CONTROL); R41 - no clock-shaped text on any observed frame outside Starting soon`, async ({ browser }) => {
      const lag = hostLag(host);
      test.setTimeout(SEED_MS + (2 * SPONSOR_TIERS.length + 12) * WRITE_MS + 2 * LOAD_MS + 2 * (PUSH_CEILING_MS + SLAB_LIFE_MS) + lag.delayMs + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: G3HostPage | null = null;
      try {
        const seed = await seedG3Rig(ownerPage, G3_CHESS, SPONSOR_TIERS, `k1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        const home = rig.homeEntrantId;
        const away = rig.awayEntrantId;
        // The division's control is set BEFORE the first event freezes the cfg (the fixture is unstarted: `start: false`).
        const patched = await apiJson(req, `/api/v1/divisions/${rig.divisionId}`, "PATCH", { config: { variant: G3_CHESS.variantKey, clock: CHESS_CLOCK } });
        expect(patched.status, `premise: the division's control is set: ${JSON.stringify(patched.error)}`).toBeLessThan(300);
        const control = chessControlLabel(G3_CHESS.variantKey);
        h = await openG3Host(browser, ownerPage, seed, host, `K1 ${host}`);
        const page = h.page;
        await sendEvent(req, rig.fixtureId, "core.start", {});
        await waitG3(page, (r) => r.box.at(-1)?.head?.label === control, `the header shows the division's control (${control})`, PUSH_CEILING_MS + WRITE_MS);

        // ---- a pairing: board 3, AWAY has White, so the HOME row's tile reads Black.
        await sendEvent(req, rig.fixtureId, "boardgame.pairing", { white: away, board: 3 });
        await waitG3(page, (r) => r.box.at(-1)?.rows[0]?.mark === "black", "the home row's tile reads Black", PUSH_CEILING_MS + WRITE_MS);
        const paired = lastBox(await pullG3(page));
        expect(paired.rows.map((r) => r.mark), "home Black, away White").toEqual(["black", "white"]);
        expect(paired.head!.label, "the header names the board and the control").toBe(`${filled(enWord("overlay.moment.board"), { n: 3 })} · ${control}`);

        // ---- a checkmate by home: the CHECKMATE slab, then the Result screen.
        const mate = await sendEvent(req, rig.fixtureId, "boardgame.result", { winner: home, method: "checkmate" });
        const mateSeq = await seqOfEvent(rig.fixtureId, mate);
        const slab = await waitG3(page, (r) => slabEntries(r, String(mateSeq)).find((e) => e.phase === "hold"), "the CHECKMATE slab reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(slab.kind, "the slab is the game's result").toBe("result");
        expect(slab.word, "its word is the method's").toBe(enWord("overlay.chess.method.checkmate"));
        const lines = (await foldSummary(rig.fixtureId)).perSide.map((p) => p.line);
        expect(slab.score, "its figure is the fold's result").toBe(`${lines[0]} – ${lines[1]}`);
        const scene = await waitG3(page, (r) => r.scene.find((e) => e.card === "result"), "the Result screen is drawn", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(scene.cells.map((c) => c.id), "the Result screen's facts are METHOD, WHITE, CONTROL").toEqual(["method", "white", "control"]);
        const cell = (id: string): string => scene.cells.find((c) => c.id === id)!.text;
        expect(cell("method").endsWith(enWord("overlay.chess.method.checkmate")), `METHOD reads the method (${cell("method")})`).toBe(true);
        expect(cell("control").endsWith(control), `CONTROL reads the division's control (${cell("control")})`).toBe(true);
        const awayName = await displayNameOf(away);
        expect(cell("white").includes(`${awayName.charAt(0)}.`), `WHITE names the side that had White - away (${cell("white")})`).toBe(true);
        const box = lastBox(await pullG3(page));
        expect(box.decided, "the box reads decided").toBe(true);
        expect(box.rows.map((r) => r.winner), "home is the winner").toEqual([true, false]);
        expect(box.rows.map((r) => r.cells.at(-1)?.value), "the box's figures equal the fold's").toEqual(lines.map((l) => l.split(" ")[0]));
        await page.waitForTimeout(SLAB_LIFE_MS);

        // ---- R41, counted: frames with a root observed > 0, and not one clock-shaped text outside Starting soon.
        // The scan itself is proved first, on a record that DOES hold clocks: one inside Starting soon (allowed) and one in the box (not).
        const sceneAt = (t: number, card: string | null): G3Record["scene"][number] => ({ t, card, scene: null, headline: null, cells: [] });
        expect(
          clocksOutsideScene({ clock: [{ t: 1, texts: ["12:00"] }, { t: 5, texts: ["0:03"] }], scene: [sceneAt(0, "upcoming"), sceneAt(4, null)] }, "upcoming"),
          "the scan's own proof: a clock inside Starting soon passes, one outside it is found",
        ).toEqual([{ t: 5, texts: ["0:03"] }]);
        const rec = await pullG3(page);
        expect(rec.rootFrames, "anti-vacuity: frames with an on-air root were scanned").toBeGreaterThan(0);
        expect(rec.slab.filter((e) => e.present).length, "anti-vacuity: the scan covered a slab, and").toBeGreaterThan(0);
        expect(rec.scene.filter((e) => e.card !== null).length, "a match screen").toBeGreaterThan(0);
        expect(clocksOutsideScene(rec, "upcoming"), `R41: no clock-shaped text on any of ${rec.rootFrames} observed frames, outside Starting soon (chess has no match timer)`).toEqual([]);
        expect(rec.clockFrames, `R41: and none on any frame at all (the unstarted page drew none either)`).toBe(0);
        expect(rec.titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
        expect(declaredBreaks("boardgame"), "premise: chess declares NO natural breaks").toBeUndefined();
        expect(await assignmentsFor(rig.fixtureId, "%"), "chess declares no breaks: zero assignments").toHaveLength(0);
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// D1 - CARROM R40 ON THE REAL PAD
// ===========================================================================================================================
/** The ledger rows of a fixture, in order, as the engine stores them. */
async function ledgerOf(fixtureId: string): Promise<{ id: string; seq: number; type: string; payload: Record<string, unknown>; voids_event_id: string | null; replaces_event_id: string | null }[]> {
  const rows = await withDb((sql) => sql<{ id: string; seq: number | string; type: string; payload: Record<string, unknown>; voids_event_id: string | null; replaces_event_id: string | null }[]>`
    select id, seq, type, payload, voids_event_id, replaces_event_id from score_events where fixture_id = ${fixtureId} order by seq`);
  return rows.map((r) => ({ ...r, seq: Number(r.seq) }));
}

/** A real-pad browser on the fixture's device link, the pad mounted (the match is started: the seed sent `core.start`). */
async function openPad(browser: Browser, ownerPage: Page, fixtureId: string, label: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const minted = await apiJson<{ secret: string }>(ownerPage.request, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: `G3 ${label}` });
  expect(minted.status, `mint device link: ${JSON.stringify(minted.error)}`).toBe(201);
  const ctx = await browser.newContext({ storageState: await consentedAnonymousState(), viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`/score/${minted.data!.secret}`);
  await expect(page.locator('[data-role="pad-v3"]'), `${label}: the v3 pad mounts on the device-link route`).toBeVisible({ timeout: LOAD_MS });
  return { ctx, page };
}

/** One board on the REAL pad: the Board tile, the winner, the coins, Confirm - then Send now when the pad holds it. Answers once the ledger holds one more
 *  board. (The breaker chip is offered only on a lineup with people: the Correct step below asserts its row is amendable.) */
async function recordBoardOnPad(pad: Page, fixtureId: string, winnerSide: "home" | "away", coins: number): Promise<void> {
  const root = pad.locator('[data-role="pad-v3"]');
  const before = (await ledgerOf(fixtureId)).filter((e) => e.type === "carrom.board.summary").length;
  await root.locator('[data-tile-id="board"]').click();
  const sheet = root.locator('[data-role="v3-sheet"]');
  await expect(sheet, "the Board tile opens the guided sheet").toBeVisible({ timeout: 10_000 });
  await sheet.locator(`[data-choice-option-id="${winnerSide}"]`).click();
  const coinsField = sheet.locator('[data-testid="pad-sheet-number"]');
  await expect(coinsField, "the coins step renders a numeric field").toBeVisible({ timeout: 10_000 });
  await coinsField.fill(String(coins));
  await sheet.locator('[data-testid="pad-sheet-confirm"]').click();
  // A build that holds a board for its breaker chip offers Send now; one that does not has already sent it. Either way the row is left Partial (the chip
  // unanswered) and the ledger holds the board within the hold's budget. Send now is clicked the moment it shows, and the return is the instant the board is in
  // the ledger: D1 times a Take back against the slab's short life, so this helper must not sit out a wait after the write.
  const sendNow = root.locator('[data-testid="pad-send-now"]');
  const countNow = async (): Promise<number> => (await ledgerOf(fixtureId)).filter((e) => e.type === "carrom.board.summary").length;
  const until = Date.now() + HOLD_MS_BUDGET;
  for (;;) {
    if ((await countNow()) === before + 1) return;
    if (await sendNow.isVisible()) await sendNow.click({ timeout: 2_000 }).catch(() => undefined);
    expect(Date.now(), `the board reached the ledger within the hold's budget (${HOLD_MS_BUDGET} ms)`).toBeLessThan(until);
    await pad.waitForTimeout(50);
  }
}

/** The pad's own Take back (the ribbon's button): voids the newest event the pad knows. */
const takeBackButton = (pad: Page) => pad.locator('[data-role="pad-v3"]').getByRole("button", { name: "Take back", exact: true });

/** How many times D1 tries to land the pad's Take back inside the slab's short hold before it names the proof out of reach. */
const PULL_ATTEMPTS = 4;

/** The pad's budget for one tap's write: the hold the pad soft-commits for, then the write. */
const HOLD_MS_BUDGET = HOLD_MS + WRITE_MS;

test.describe("group 3 seam: carrom R40 on the real pad (other design)", () => {
  for (const host of HOSTS) {
    test(`D1 ${host} host: a board taken back ON AIR on the real pad (slab pulled, box = fold, no end card, no assignment), re-recorded (airs once), the pad's Correct (never re-enters hold), an untouched board holds its whole hold`, async ({ browser }) => {
      const lag = hostLag(host);
      const boardSize = breakSizeOf("carrom", "board_end");
      test.setTimeout(
        SEED_MS + (2 * SPONSOR_TIERS.length + 24) * WRITE_MS + 3 * LOAD_MS + (PULL_ATTEMPTS + 5) * HOLD_MS_BUDGET + PULL_ATTEMPTS * (TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(boardSize)) + 4 * (PUSH_CEILING_MS + SLAB_LIFE_MS) + lag.delayMs + SLACK_MS,
      );
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: G3HostPage | null = null;
      let padCtx: BrowserContext | null = null;
      try {
        // UNSTARTED: a lineup is locked once the fixture is in play, and the pad's breaker chip needs people on it.
        const seed = await seedG3Rig(ownerPage, { ...G3_CARROM, start: false }, SPONSOR_TIERS, `d1${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        const home = rig.homeEntrantId;
        const away = rig.awayEntrantId;
        const people = await seatLineups(req, rig.fixtureId);
        await sendEvent(req, rig.fixtureId, "core.start", {});
        const cfg = await scoredCfg<{ maxBoards: number }>(rig.fixtureId).catch(() => null);
        h = await openG3Host(browser, ownerPage, seed, host, `D1 ${host}`);
        const page = h.page;
        const opened = await openPad(browser, ownerPage, rig.fixtureId, `D1 ${host}`);
        padCtx = opened.ctx;
        const pad = opened.page;
        const key = carromBoardKey(1, 1);
        expect(key, "premise: game 1's board 1 has a key (R52)").not.toBeNull();
        const keyId = String(key);

        // ---- 1+2. a board on the REAL pad, its BOARD slab on air, and the pad's own Take back clicked. A slab holds only OVERLAY_MOMENT_HOLD_MS, so on a
        // loaded runner the undo can land after it left: that attempt proves nothing and is not counted - the board is taken back all the same (the position
        // falls, R52) and the next attempt records it again. Valid = the slab reached hold and its hold was cut short, AND the board's break WAS assigned (so the
        // zero rows below are a deletion, not an ineligible break).
        const takeBack = takeBackButton(pad);
        const HOLD_CUT_MARGIN_MS = 250; // a slab cut within this of its whole hold rode it out
        let pulled: { board: Awaited<ReturnType<typeof ledgerOf>>[number]; voidAtPage: number; lagMs: number } | null = null;
        const attemptsLog: string[] = [];
        for (let attempt = 1; attempt <= PULL_ATTEMPTS && pulled === null; attempt++) {
          const spellsBefore = holdSpellMs(await pullG3(page), keyId).length;
          await recordBoardOnPad(pad, rig.fixtureId, "home", COINS_LEFT);
          const rows = await ledgerOf(rig.fixtureId);
          const taken = new Set(rows.filter((e) => e.type === "core.void").map((e) => e.voids_event_id));
          const board = rows.filter((e) => e.type === "carrom.board.summary" && !taken.has(e.id)).at(-1)!;
          expect(board, "premise: the pad wrote a board that is not yet taken back").toBeTruthy();
          let assignedAt: number | null = null;
          const watcher = (async () => {
            const until = Date.now() + PUSH_CEILING_MS + WRITE_MS;
            while (Date.now() < until && assignedAt === null) {
              if ((await assignmentsFor(rig.fixtureId, `${board.seq}:sponsor.board_end`)).length > 0) assignedAt = Date.now();
              else await new Promise((r) => setTimeout(r, 50));
            }
          })();
          // The click is made once the slab HOLDS: the pull lands ~1 s after the click and the hold is 2 s, so a click at the hold's start is pulled mid-hold, and a
          // click at the fold in is pulled before it held (an attempt that proves nothing about a HOLDING slab, not counted below).
          await waitG3(page, (r) => (r.slab.at(-1)?.present === true && r.slab.at(-1)?.seq === keyId && r.slab.at(-1)?.phase === "hold" ? true : null), `BOARD 1's slab holds (attempt ${attempt})`, PUSH_CEILING_MS + SLAB_LIFE_MS + TO_CARD_MS);
          const voidAtPage = await pageNow(page);
          const voidAtNode = Date.now();
          await takeBack.click();
          await expect
            .poll(async () => (await ledgerOf(rig.fixtureId)).filter((e) => e.type === "core.void" && e.voids_event_id === board.id).length, { message: "the pad's Take back voided the board", timeout: WRITE_MS * 2, intervals: [100] })
            .toBe(1);
          const lagMs = Date.now() - voidAtNode;
          await waitG3(page, (r) => (r.slab.at(-1)?.seq !== keyId || r.slab.at(-1)?.present === false ? true : null), "the slab leaves", undoPullMs(host, lagMs) + SLAB_LIFE_MS);
          await watcher;
          const spellsNow = holdSpellMs(await pullG3(page), keyId);
          const reachedHold = spellsNow.length === spellsBefore + 1;
          const cutMs = reachedHold ? spellsNow.at(-1)! : 0;
          attemptsLog.push(`attempt ${attempt}: ${reachedHold ? `hold ${Math.round(cutMs)} ms` : "pulled before it held"}, assignment ${assignedAt === null ? "never written" : `written ${assignedAt - voidAtNode} ms vs the click`}; void in the ledger ${lagMs} ms after the click`);
          if (reachedHold && cutMs < OVERLAY_MOMENT_HOLD_MS - HOLD_CUT_MARGIN_MS && assignedAt !== null) pulled = { board, voidAtPage, lagMs };
          else await waitQuiet(page, `after the attempt ${attempt} that did not count`, TO_CARD_MS + CARD_TO_SPONSOR_MS + sponsorLeaveMs(boardSize));
        }
        test.info().annotations.push({ type: "pull-attempts", description: `${host}: ${attemptsLog.join("; ")}` });
        expect(pulled, `the pad's Take back landed while the slab held (valid in 1 of at most ${PULL_ATTEMPTS} attempts): ${attemptsLog.join("; ")}`).not.toBeNull();
        const { board: board1, voidAtPage, lagMs } = pulled!;
        const life = slabLife(await pullG3(page), Number(key));
        expect(life.leftAt, "the recorder saw the slab leave").not.toBeNull();
        expect(life.leftAt! - voidAtPage, `the slab left within the undo's pull (${undoPullMs(host, lagMs)} ms) of the click`).toBeLessThanOrEqual(undoPullMs(host, lagMs) + DETECT_SLACK_MS);
        const priorSpells = holdSpellMs(await pullG3(page), keyId).length;
        expect(priorSpells, "the slab reached hold at least once, in the attempt that was pulled in it").toBeGreaterThanOrEqual(1);

        // the box, the header's board count and the breaker coin equal the fold of the REMAINING rows.
        const maxBoards = cfg?.maxBoards ?? 8;
        const back = await expectCarromBoxEqualsFold(page, rig.fixtureId, home, away, maxBoards, "after the pad's Take back", PUSH_CEILING_MS + WRITE_MS);
        expect(back.finished, "premise: no game finished").toEqual([]);
        expect(back.open, "premise: the fold is back to board 1 of game 1, 0 - 0").toEqual({ home: 0, away: 0, board: 1 });
        // the board-end card and its sponsor NEVER reached the DOM; its assignment is DELETED (neither host has a row to keep it).
        await page.waitForTimeout(TO_CARD_MS);
        const rec0 = await pullG3(page);
        expect(rec0.breakCard.filter((e) => e.present && e.seq === String(board1.seq)), "NEGATIVE: the undone board's end card never reached the DOM").toHaveLength(0);
        expect(rec0.onair.filter((e) => e.id.startsWith(`${board1.seq}:`)), "NEGATIVE: nothing of the undone board's seq was ever on air (card, look)").toHaveLength(0);
        expect(await assignmentsFor(rig.fixtureId, `${board1.seq}:%`), "ZERO assignment rows for the undone board's seq").toHaveLength(0);
        expect(rec0.frames, "anti-vacuity: frames were observed through the take back").toBeGreaterThan(0);

        // ---- 3. re-recorded: the slab airs ONCE more (the read saw the position fall, so its id was forgotten: R52), a whole hold.
        await recordBoardOnPad(pad, rig.fixtureId, "home", COINS_LEFT);
        const board2 = (await ledgerOf(rig.fixtureId)).filter((e) => e.type === "carrom.board.summary").at(-1)!;
        expect(board2.seq, "premise: the re-recorded board is a NEW ledger event").toBeGreaterThan(board1.seq);
        await waitG3(page, (r) => holdSpellMs(r, keyId).length >= priorSpells + 1 || null, "the re-recorded board's slab reaches hold again", PUSH_CEILING_MS + SLAB_LIFE_MS);
        await waitG3(page, (r) => (r.slab.at(-1)?.present === false ? true : null), "the re-recorded slab leaves", SLAB_LIFE_MS + WRITE_MS);
        const spells = holdSpellMs(await pullG3(page), keyId);
        expect(spells, "the BOARD slab's id reached hold once more: once per airing").toHaveLength(priorSpells + 1);
        expect(spells[priorSpells - 1]!, "the pulled airing was cut short by the take back").toBeLessThan(OVERLAY_MOMENT_HOLD_MS);
        expect(spells[priorSpells]!, `positive pair: a board NOT taken back holds its whole OVERLAY_MOMENT_HOLD_MS (${OVERLAY_MOMENT_HOLD_MS})`).toBeGreaterThanOrEqual(OVERLAY_MOMENT_HOLD_MS - 100);
        await waitG3(page, (r) => r.breakCard.find((e) => e.present && e.seq === String(board2.seq) && e.phase === "hold"), "the re-recorded board's end card airs", TO_CARD_MS);
        await waitQuiet(page, "after the re-recorded board", CARD_TO_SPONSOR_MS + sponsorLeaveMs(boardSize));

        // ---- 4. the pad's atomic Correct (R55) after the slab finished: adds the breaker; the slab NEVER re-enters hold (R52); the board closes no game.
        const fold = (await foldSummary(rig.fixtureId)).detail as { games: { winner: string | null; boards: { breaker: string }[] }[] };
        expect(fold.games[0]!.winner, "premise: the board closes no game (the Correct is not a decider)").toBeNull();
        const breakerEntrant = fold.games[0]!.boards[0]!.breaker;
        const breakerPerson = (breakerEntrant === home ? people.home : people.away)[0]!;
        const badge = pad.locator('[data-role="pad-v3"] [data-role="v3-activity-partial"][data-amendable="true"]').first();
        await expect(badge, "the carrom row left with its breaker unanswered reads Partial and is amendable (the rig's band offers the breaker chip)").toBeVisible({ timeout: 20_000 });
        const framesBefore = (await pullG3(page)).frames;
        const slabsBefore = (await pullG3(page)).slab.length;
        await badge.click();
        const dock = pad.locator('[data-role="pad-v3"] [data-role="v3-dock"]');
        await expect(dock, "tapping Partial reopens the board's own breaker dock").toBeVisible({ timeout: 20_000 });
        await dock.getByRole("button", { name: breakerPerson.fullName, exact: true }).click();
        await dock.getByRole("button", { name: "Send now", exact: true }).click();
        await expect
          .poll(async () => (await ledgerOf(rig.fixtureId)).filter((e) => e.type === "carrom.board.summary" && e.replaces_event_id !== null).length, { message: "the Correct reached the ledger as ONE replacing write", timeout: HOLD_MS_BUDGET + WRITE_MS, intervals: [100] })
          .toBe(1);
        const all = await ledgerOf(rig.fixtureId);
        const replacement = all.find((e) => e.type === "carrom.board.summary" && e.replaces_event_id !== null)!;
        const voidOfBoard2 = all.find((e) => e.type === "core.void" && e.voids_event_id === board2.id)!;
        expect(replacement.replaces_event_id, "the replacement names the board it replaces (R56)").toBe(board2.id);
        expect(replacement.seq, "R55: the replacement sits immediately after its void - ONE write").toBe(voidOfBoard2.seq + 1);
        expect(replacement.payload.breaker, "the corrected board carries the breaker the scorer chose").toBe(breakerPerson.personId);
        await page.waitForTimeout(SLAB_LIFE_MS + PUSH_CEILING_MS);
        const after = await pullG3(page);
        expect(after.frames - framesBefore, "anti-vacuity: frames were observed after the Correct").toBeGreaterThan(0);
        expect(holdSpellMs(after, keyId), "the Correct NEVER re-enters hold on the board's slab (R52): no airing beyond the ones counted above").toHaveLength(priorSpells + 1);
        expect(after.slab.slice(slabsBefore).filter((e) => e.present && e.phase === "hold" && e.seq === keyId), "no BOARD slab frame in hold after the Correct").toHaveLength(0);
        await expectCarromBoxEqualsFold(page, rig.fixtureId, home, away, maxBoards, "after the pad's Correct", PUSH_CEILING_MS + WRITE_MS);
        expect(after.titles.map((t) => t.title), "Step 2: the page wrote its health word").toContain(`${OVERLAY_TITLE_PREFIX}ready`);
        await expectAiringContract(host, rig.fixtureId, "D1");
      } finally {
        await padCtx?.close().catch(() => {});
        await closeHost(h);
        await owner.close();
      }
    });
  }
});

// ===========================================================================================================================
// O3 - OWED3: a Correct that changes the KIND of a decided match re-airs the outcome slab of the NEW kind
// ===========================================================================================================================
test.describe("group 3 seam: a decided match Corrected to another outcome (other design)", () => {
  for (const host of HOSTS) {
    test(`O3 ${host} host: generic final 3-1 (MATCH WON, home), Corrected to 2-2 (DRAW airs once), Corrected to 1-3 (MATCH WON, away, airs once); the box follows the fold each time`, async ({ browser }) => {
      const lag = hostLag(host);
      test.setTimeout(SEED_MS + (2 * SPONSOR_TIERS.length + 12) * WRITE_MS + 2 * LOAD_MS + 3 * (PUSH_CEILING_MS + MATCH_WON_LIFE_MS) + 3 * WRITE_MS + lag.delayMs + SLACK_MS);
      const owner = await browser.newContext({ storageState: EMPTY_JAR });
      const ownerPage = await owner.newPage();
      let h: G3HostPage | null = null;
      try {
        const seed = await seedG3Rig(ownerPage, G3_GENERIC, SPONSOR_TIERS, `o3${host}`);
        const { rig } = seed;
        const req = ownerPage.request;
        const home = rig.homeEntrantId;
        const away = rig.awayEntrantId;
        h = await openG3Host(browser, ownerPage, seed, host, `O3 ${host}`);
        const page = h.page;

        // A Correct keeps its original's SEQ in the slab's id (R58: `data-seq` is the replaced chain's first seq); what tells the three decisions
        // apart is the id's KIND and WINNER: `<seq>:matchWon:<winner>`, `<seq>:matchDrawn`.
        const heldCount = (rec: G3Record, id: string): number => rec.onair.filter((e) => e.id === id && e.phase === "hold").length;

        // ---- the final: MATCH WON for home.
        const final = await sendEvent(req, rig.fixtureId, "generic.result", { p1Score: 3, p2Score: 1 });
        const seq1 = await seqOfEvent(rig.fixtureId, final);
        const wonId = `${seq1}:matchWon:${home}`;
        const won = await waitG3(page, (r) => r.slab.find((e) => e.present && e.phase === "hold" && e.kind === "matchWon" && e.seq === String(seq1)), "MATCH WON (home) reaches hold", PUSH_CEILING_MS + SLAB_LIFE_MS);
        expect(won.word, "its word is MATCH WON").toBe(enWord("overlay.moment.matchWon"));
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, true, "home", "after the final", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 3 - 1").toEqual(["3", "1"]);
        await waitG3(page, (r) => (r.slab.at(-1)?.present === false ? true : null), "MATCH WON (home) leaves", MATCH_WON_LIFE_MS + WRITE_MS);
        const framesAtWon = (await pullG3(page)).frames;
        expect(heldCount(await pullG3(page), wonId), "premise: the home win held once").toBe(1);

        // ---- Corrected to a DRAW (a kind change): the DRAW slab of the new decision airs once; the old win does not return.
        const toDraw = await correctEvent(req, rig.fixtureId, final, "generic.result", { p1Score: 2, p2Score: 2 });
        const seq2 = await seqOfEvent(rig.fixtureId, toDraw);
        expect(seq2, "premise: the Correct is a NEW ledger event").toBeGreaterThan(seq1);
        const drawId = `${seq1}:matchDrawn`;
        const drawn = await waitG3(page, (r) => r.slab.find((e) => e.present && e.phase === "hold" && e.kind === "matchDrawn"), "DRAW reaches hold after the Correct", PUSH_CEILING_MS + MATCH_WON_LIFE_MS);
        expect(drawn.word, "its word is DRAW").toBe(enWord("overlay.moment.draw"));
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, true, null, "after the Correct to a draw", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 2 - 2").toEqual(["2", "2"]);
        await waitG3(page, (r) => (r.slab.at(-1)?.present === false ? true : null), "DRAW leaves", MATCH_WON_LIFE_MS + WRITE_MS);

        // ---- Corrected again, to the AWAY side's win (a kind change back): MATCH WON for away airs once.
        const toAway = await correctEvent(req, rig.fixtureId, toDraw, "generic.result", { p1Score: 1, p2Score: 3 });
        const seq3 = await seqOfEvent(rig.fixtureId, toAway);
        expect(seq3, "premise: the second Correct is a NEW ledger event").toBeGreaterThan(seq2);
        const awayId = `${seq1}:matchWon:${away}`;
        const wonAway = await waitG3(page, (r) => r.onair.find((e) => e.id === awayId && e.phase === "hold"), "MATCH WON (away) reaches hold after the second Correct", PUSH_CEILING_MS + MATCH_WON_LIFE_MS);
        expect(wonAway, "the away win is on air").toBeTruthy();
        expect(await expectGenericBoxEqualsFold(page, rig.fixtureId, true, "away", "after the Correct to an away win", PUSH_CEILING_MS + WRITE_MS), "premise: the fold reads 1 - 3").toEqual(["1", "3"]);
        await waitG3(page, (r) => (r.slab.at(-1)?.present === false ? true : null), "MATCH WON (away) leaves", MATCH_WON_LIFE_MS + WRITE_MS);

        // ---- the shipped sequence: each decision's slab held exactly once, in order, and the superseded ones never returned.
        const rec = await pullG3(page);
        expect(rec.frames - framesAtWon, "anti-vacuity: frames were observed through both Corrects").toBeGreaterThan(0);
        expect([wonId, drawId, awayId].map((id) => heldCount(rec, id)), "each decision's slab held exactly ONCE (the home win, the draw, the away win)").toEqual([1, 1, 1]);
        const order = heldOrder(rec).filter((id) => /^\d+:match(Won|Drawn)/.test(id));
        test.info().annotations.push({ type: "shipped-sequence", description: `${host}: outcome slabs in on-air order: ${order.join(" > ")}` });
        expect(order, `on air: the home win, the draw, the away win - none twice (${order.join(" > ")})`).toEqual([wonId, drawId, awayId]);
        expect(await assignmentsFor(rig.fixtureId, "%"), "generic declares no breaks: zero assignments").toHaveLength(0);
      } finally {
        await closeHost(h);
        await owner.close();
      }
    });
  }
});
