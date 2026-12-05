// Per-sport overlay T5 — the innings card and the batter card's PRODUCERS, and their R40 positions (BP1–BP8).
//
// Every snapshot is the loader's shape over a REAL folded ledger (`_cricket-ledger.ts` → `replayDerived` →
// `overlayCricketBundleIds` → `nameCricketBundle`, the cached pass and the naming step `loadOverlayLiveData` runs), and every
// expected order, index, seq and target is read off the engine's own scorecard of that ledger — never typed (TEST-STRATEGY
// rule 2). The headlines are the en dictionary's strings.
//
// The batter card (P3, I20, N7): derived from batting ORDER, never a person id. `m` = the highest order at the crease; a
// card iff `m` beats both the per-innings floor and the openers. Its id is synthetic and stable — `(inningsIndex + 1) *
// 1_000 + m`, kind `batterCard` — so the next ball, a re-sent state, or an undo back to that arrival yields the same id.
//
// Single sport: the cards and positions are cricket's alone (the registration sweep, `position-producers.test.ts`, owns
// the registry-wide rows).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({ throwScorecard: false }));
vi.mock("@seazn/engine/sports/cricket", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@seazn/engine/sports/cricket")>();
  return {
    ...orig,
    // BP7: the cricket bundle's scorecard throws when a row says so (`overlayCricketBundleIds`'s catch), else the engine's.
    deriveCricketScorecard: (...args: Parameters<typeof orig.deriveCricketScorecard>) => {
      if (H.throwScorecard) throw new Error("BP7: the scorecard threw");
      return orig.deriveCricketScorecard(...args);
    },
  };
});

import { cricket, type CricketScorecard } from "@seazn/engine/sports/cricket";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { fellBackSnapshot, snapshot } from "@/components/overlay/__tests__/_reads";
import { correctionRootOf, nameCricketBundle, overlayCricketBundleIds, replayDerived } from "@/server/overlay/recent";
import {
  BATTER_CARD_BASELINE_NONE,
  batterCardMoment,
  inningsCardMoment,
  lowerBatterCardBaseline,
} from "../overlay-cricket-cards";
import { BATTER_CARD_HOLD_MS, END_OF_OVER_HOLD_MS, INNINGS_CARD_HOLD_MS, endOfOverMoment, endOfOverSeq } from "../overlay-end-of-over";
import {
  isProvenUndone,
  nextBaselines,
  nextFaces,
  stageIncoming,
  stageRead,
  type StageBaselines,
  type StageIncomingInput,
} from "../overlay-incoming";
import type { OverlayMoment } from "../overlay-moments";
import { INITIAL } from "@/components/overlay/moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "@/components/overlay/moment-timing";
import { QueueDrive, holdCount } from "@/components/overlay/__tests__/_queue-drive";
import type { OverlayClosedOver } from "../overlay-cricket";
import { CricketLedger } from "./_cricket-ledger";
import { overlayTossOf } from "@/lib/overlay-toss";

beforeEach(() => {
  H.throwScorecard = false;
});

// ---------------------------------------------------------------------------------------------------------------------
// The dictionary, the loader's snapshot, and the engine's own answers.
// ---------------------------------------------------------------------------------------------------------------------
const EN = JSON.parse(readFileSync("src/dictionaries/en/public.json", "utf8")) as Record<string, string>;
const msg = (key: string, vars?: Record<string, string | number>) =>
  (EN[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? `{${k}}`));
const named = (id: unknown) => (typeof id === "string" ? { name: `Name of ${id}`, masked: false } : undefined);
const T2 = { ballsPerInnings: 12, minOversForResult: 1 };

/** The loader's snapshot of the ledger through `upTo`: the cached pass and the naming step, then the wire's fields. */
function dataOf(l: CricketLedger, upTo = l.tip): OverlayLiveData {
  const inputs = { sportKey: "cricket", module: cricket as never, cfg: l.cfg, lineups: l.lineups };
  const active = l.active(upTo);
  // The loader's correction roots (`cachedFold`: `correctionRootOf` over the bounded ledger), so a Correct's break is
  // root-keyed with its `openedSeq`, as on the wire.
  const replay = replayDerived({ ...inputs, active, rootOf: correctionRootOf(l.envelopes(upTo)) });
  const ids = overlayCricketBundleIds(inputs, active, replay.breaksComplete ? replay.breaks : null);
  const b = nameCricketBundle(ids, named);
  return snapshot({
    lastSeq: upTo,
    cricketLive: b.live,
    cricketToss: b.toss,
    lastClosedOver: b.lastClosedOver,
    scoringStarted: b.scoringStarted,
    cricketInningsBreak: b.inningsBreak,
    ...(ids.fellBack === true ? { fellBack: ["cricket" as const] } : {}),
  });
}
const read = (d: OverlayLiveData) => stageRead(d, "cricket");

/** The ENGINE's crease: the live innings' index and the batting orders of the two it names at the crease. */
function creaseOf(sc: CricketScorecard): { index: number; orders: number[]; max: number } {
  const live = sc.live;
  if (live === null) throw new Error("premise: the engine states a live innings");
  const index = sc.innings.findIndex((i) => !i.closed);
  const lines = sc.innings[index]!.batting;
  const orders = [live.striker, live.nonStriker]
    .filter((p): p is string => p !== null)
    .map((p) => lines.find((x) => x.person === p)!.order);
  return { index, orders, max: Math.max(0, ...orders) };
}
/** The engine's batting line of order `order` in the live innings. */
const lineOf = (sc: CricketScorecard, order: number) => sc.innings[creaseOf(sc).index]!.batting.find((x) => x.order === order)!;
const card = (d: OverlayLiveData, baseline = BATTER_CARD_BASELINE_NONE as { inningsIndex: number; maxOrder: number }) =>
  batterCardMoment({ live: d.cricketLive ?? null, baseline, msg });
const idOf = (m: { seq: number; kind: string } | null) => (m === null ? null : `${m.seq}:${m.kind}`);
/** The stage's baselines after `ds` in turn (the first is the mount). */
function baselinesAfter(...ds: OverlayLiveData[]) {
  let b = null as ReturnType<typeof nextBaselines> | null;
  for (const d of ds) b = nextBaselines(b, d, read(d));
  return b!;
}

// ---------------------------------------------------------------------------------------------------------------------
describe("batterCardMoment (P3, I20, N7)", () => {
  it("the two openers at the innings start → none (the empty case)", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 1 });
    const d = dataOf(l);
    expect(creaseOf(l.scorecard()).max, "premise: only the openers are in").toBe(2);
    expect(card(d)).toBeNull();
  });

  it("a new batter after wicket 1 → one moment naming the arrival's order, with the dictionary's headline", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    const sc = l.scorecard();
    const { index, max } = creaseOf(sc);
    expect(max, "premise: the arrival is past the openers").toBeGreaterThan(2);
    const m = card(dataOf(l))!;
    expect(m).toMatchObject({
      kind: "batterCard",
      graphic: "batterCard",
      tone: "led",
      headline: EN["overlay.cricket.atTheCrease"],
      holdMs: BATTER_CARD_HOLD_MS,
      batterOrder: max,
      retractBy: "batterCard",
      source: "cricket",
    });
    expect(EN["overlay.cricket.atTheCrease"], "premise: the key is in the dictionary").toEqual(expect.any(String));
    // The order names the ARRIVAL: the line the engine filed for the person who walked in.
    expect(lineOf(sc, m.batterOrder!).balls, "the arrival has not faced").toBe(0);
    expect(m.seq, "the id's number space is the innings + the order").toBe((index + 1) * 1_000 + max);
  });

  it("the same state re-sent, and the same pair over the next five balls → the SAME id each time", () => {
    const l = new CricketLedger({ ballsPerInnings: 24, minOversForResult: 1 });
    l.ball({ out: true });
    const ids = [idOf(card(dataOf(l))), idOf(card(dataOf(l)))];
    for (let i = 0; i < 5; i++) {
      l.ball({ bat: 1 });
      ids.push(idOf(card(dataOf(l))));
    }
    expect(ids).toHaveLength(7);
    expect(ids[0], "premise: a card").not.toBeNull();
    expect(new Set(ids).size, "one card, not seven").toBe(1);
  });

  it("mounted at 5 wickets in innings 1 → none until the next arrival; the 2nd innings' FIRST wicket cards", () => {
    const l = new CricketLedger({ ballsPerInnings: 24, minOversForResult: 1 });
    for (let w = 0; w < 5; w++) l.ball({ out: true });
    const mount = dataOf(l);
    const baseline = baselinesAfter(mount).batter!;
    expect(baseline, "the mount's crease").toEqual({ inningsIndex: 0, maxOrder: creaseOf(l.scorecard()).max });
    expect(card(mount, baseline), "the batter in at the mount aired before it").toBeNull();
    l.dots(3);
    expect(card(dataOf(l), baseline), "the same pair").toBeNull();
    l.ball({ out: true });
    const sixth = card(dataOf(l), baseline);
    expect(sixth?.batterOrder, "the next arrival cards").toBe(creaseOf(l.scorecard()).max);
    l.closeInnings();
    l.ball();
    expect(card(dataOf(l), baseline), "innings 2's openers").toBeNull();
    l.ball({ out: true });
    const sc = l.scorecard();
    const first = card(dataOf(l), baseline);
    expect(creaseOf(sc).index, "premise: innings 2").toBe(1);
    expect(first?.batterOrder, "innings 2's first wicket cards — the baseline is per innings").toBe(creaseOf(sc).max);
    expect(first!.batterOrder!, "premise: an order the innings-1 floor would have refused").toBeLessThanOrEqual(baseline.maxOrder);
  });

  it("two zero-ball batters at the crease (a wicket on the arrival's first ball) → the card names the higher order", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    l.ball({ out: true }); // the arrival is out first ball
    const sc = l.scorecard();
    const { orders, max } = creaseOf(sc);
    expect(orders.map((o) => lineOf(sc, o).balls), "premise: neither has faced").toEqual([0, 0]);
    expect(new Set(orders).size, "premise: two different orders").toBe(2);
    expect(card(dataOf(l))?.batterOrder).toBe(max);
  });

  it("undo of the innings' FIRST wicket before the card airs → null, and the position proves the queued card undone (N7)", () => {
    // A run first: the wicket must leave the innings LIVE when it is undone. Undoing an innings' very first delivery
    // returns the fixture to no live innings, where the plan's `batterCard` position is null (no evidence, R40 rule 2) —
    // recorded as a finding in T5-report.md, not pinned here.
    const l = new CricketLedger(T2);
    l.ball({ bat: 1 });
    const w = l.ball({ out: true });
    const queued = card(dataOf(l))!;
    expect(queued, "premise").not.toBeNull();
    l.undo(w);
    const d = dataOf(l);
    expect(card(d), "no card: only the openers again").toBeNull();
    expect(isProvenUndone(idOf(queued)!, "batterCard", read(d)), "dropped if queued, pulled if on air").toBe(true);
  });

  it("undo of wicket 2 → the order-3 card again, under the SAME id it had (round 9)", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    const third = idOf(card(dataOf(l)));
    const w2 = l.ball({ out: true });
    const fourth = idOf(card(dataOf(l)));
    expect(fourth, "premise: wicket 2 cards the next arrival").not.toBe(third);
    l.undo(w2);
    const d = dataOf(l);
    expect(idOf(card(d)), "the previous arrival's card, its old id").toBe(third);
    expect(isProvenUndone(third!, "batterCard", read(d)), "never forgotten: the guard keeps it seen").toBe(false);
    expect(isProvenUndone(fourth!, "batterCard", read(d)), "the undone arrival's is").toBe(true);
  });

  it("the end-of-over-3 card and batter 3's card in one innings → two distinct ids, both staged", () => {
    const l = new CricketLedger({ ballsPerInnings: 24, minOversForResult: 1 });
    l.ball({ out: true });
    l.dots(3 * l.cfg.ballsPerOver - 1); // over 3 complete
    const d = dataOf(l);
    const sc = l.scorecard();
    expect(d.lastClosedOver?.over, "premise: over 3 is the last closed").toBe(3);
    expect(creaseOf(sc).max, "premise: batter 3 is the highest in").toBe(3);
    const over = endOfOverMoment({ closed: d.lastClosedOver, since: { inningsIndex: -1, over: 0 }, msg, holdMs: END_OF_OVER_HOLD_MS, beats: 1 })![0]!;
    const bat = card(d)!;
    expect(over.seq, "premise: the two share a seq").toBe(bat.seq);
    const input: StageIncomingInput = {
      sportKey: "cricket",
      recent: [],
      lastClosedOver: d.lastClosedOver,
      toss: null,
      scoringStarted: true,
      sponsorPlan: null,
      momentBaseline: d.lastSeq!,
      sponsorsAtMount: new Set(),
      inningsBreaksAtMount: new Set(),
      closedOverBaseline: { inningsIndex: -1, over: 0 },
      cricketLive: d.cricketLive ?? null,
      cricketInningsBreak: d.cricketInningsBreak ?? null,
      batterBaseline: BATTER_CARD_BASELINE_NONE,
      overCard: { holdMs: END_OF_OVER_HOLD_MS, beats: 1 },
      draws: ["moment", "over-card", "batter-card", "innings-card", "toss", "sponsor"],
      read: read(d),
      msg,
      sideShorts: ["H", "A"],
      sideNames: ["Home", "Away"],
      showMatchCard: false,
      awaitingDelay: false,
      // Groups 1-2 (G3): a design with no break card and no outcome moment (the legacy bug, cricket), nothing decided.
      breakCards: [],
      outcomeMoments: [],
      decision: { outcome: null, decidedSeq: null, decidedType: null },
      departed: false,
    };
    const staged = stageIncoming(input).map((m) => idOf(m));
    expect(staged).toEqual(expect.arrayContaining([idOf(over), idOf(bat)]));
    expect(idOf(over)).not.toBe(idOf(bat));
    // Pair: a design that does not draw the batter card never stages it (T3's `draws`; the bug's case).
    expect(stageIncoming({ ...input, draws: ["moment", "over-card"] }).map((m) => idOf(m))).toEqual([idOf(over)]);
  });

  it("mounted pre-match (BATTER_CARD_BASELINE_NONE) → the openers give none and innings 1's first wicket cards", () => {
    const l = new CricketLedger(T2);
    const baseline = baselinesAfter(dataOf(l)).batter!;
    expect(baseline, "no live crease at the mount").toEqual(BATTER_CARD_BASELINE_NONE);
    l.ball();
    expect(card(dataOf(l), baseline), "the openers").toBeNull();
    l.ball({ out: true });
    expect(card(dataOf(l), baseline)?.batterOrder).toBe(creaseOf(l.scorecard()).max);
  });

  it("mounted at the innings break (live === null, the same baseline) → none for innings 2's openers; its FIRST wicket cards (r4-m4)", () => {
    const l = new CricketLedger(T2);
    for (let w = 0; w < 4; w++) l.ball({ out: true });
    l.closeInnings();
    const brk = dataOf(l);
    expect(brk.cricketLive ?? null, "premise: the break has no live crease").toBeNull();
    const baseline = baselinesAfter(brk).batter!;
    expect(baseline).toEqual(BATTER_CARD_BASELINE_NONE);
    l.ball();
    expect(card(dataOf(l), baseline), "innings 2's openers").toBeNull();
    l.ball({ out: true });
    expect(card(dataOf(l), baseline)?.batterOrder).toBe(creaseOf(l.scorecard()).max);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("inningsCardMoment (I6)", () => {
  it("once per break after the baseline, at the break's seq, with the dictionary's headline; re-sent → the same id", () => {
    const l = new CricketLedger(T2);
    l.ball();
    const baselineSeq = l.tip;
    l.closeInnings();
    const d = dataOf(l);
    const brk = d.cricketInningsBreak!;
    expect(brk, "premise: the break is on the wire").toBeDefined();
    const m = inningsCardMoment({ brk, baselineSeq, atMount: new Set(), msg })!;
    expect(m).toMatchObject({
      seq: brk.seq,
      kind: "inningsCard",
      graphic: "inningsCard",
      tone: "led",
      headline: EN["overlay.cricket.inningsBreak"],
      holdMs: INNINGS_CARD_HOLD_MS,
      source: "cricket",
    });
    expect(EN["overlay.cricket.inningsBreak"], "premise: the key is in the dictionary").toEqual(expect.any(String));
    expect(m.retractBy, "LEDGER-keyed: never forgotten").toBeUndefined();
    expect(idOf(inningsCardMoment({ brk: dataOf(l).cricketInningsBreak, baselineSeq, atMount: new Set(), msg })), "re-sent").toBe(idOf(m));
  });

  it("mounted during the break → none; and none with no break on the wire (the empty case)", () => {
    const l = new CricketLedger(T2);
    l.closeInnings();
    const d = dataOf(l);
    expect(d.cricketInningsBreak, "premise").toBeTruthy();
    expect(inningsCardMoment({ brk: d.cricketInningsBreak, baselineSeq: d.lastSeq!, atMount: new Set(), msg })).toBeNull();
    expect(inningsCardMoment({ brk: null, baselineSeq: 0, atMount: new Set(), msg })).toBeNull();
    expect(inningsCardMoment({ brk: undefined, baselineSeq: 0, atMount: new Set(), msg })).toBeNull();
  });

  it("staged by the stage's own composition at the break, after the mount's tip — and only by a design that draws it", () => {
    const l = new CricketLedger(T2);
    l.ball();
    const mountTip = l.tip;
    l.closeInnings();
    const d = dataOf(l);
    const m = inningsCardMoment({ brk: d.cricketInningsBreak, baselineSeq: mountTip, atMount: new Set(), msg })!;
    expect(m, "premise: the producer raises it").not.toBeNull();
    const input: StageIncomingInput = {
      sportKey: "cricket",
      recent: [],
      lastClosedOver: d.lastClosedOver,
      toss: null,
      scoringStarted: true,
      sponsorPlan: null,
      momentBaseline: mountTip,
      sponsorsAtMount: new Set(),
      inningsBreaksAtMount: new Set(),
      closedOverBaseline: null,
      cricketLive: d.cricketLive ?? null,
      cricketInningsBreak: d.cricketInningsBreak ?? null,
      batterBaseline: null,
      overCard: { holdMs: END_OF_OVER_HOLD_MS, beats: 1 },
      draws: ["moment", "over-card", "batter-card", "innings-card", "toss", "sponsor"],
      read: read(d),
      msg,
      sideShorts: ["H", "A"],
      sideNames: ["Home", "Away"],
      showMatchCard: false,
      awaitingDelay: false,
      // Groups 1-2 (G3): a design with no break card and no outcome moment (the legacy bug, cricket), nothing decided.
      breakCards: [],
      outcomeMoments: [],
      decision: { outcome: null, decidedSeq: null, decidedType: null },
      departed: false,
    };
    expect(stageIncoming(input).map((x) => idOf(x))).toEqual([idOf(m)]);
    // Pairs: the mount's tip at the break stages nothing; a design that does not draw it never stages it.
    expect(stageIncoming({ ...input, momentBaseline: d.lastSeq! })).toEqual([]);
    expect(stageIncoming({ ...input, draws: ["moment", "over-card"] })).toEqual([]);
  });

  // T5 review m1 (the T3 I1 shape, for the card): an R60 break is root-keyed at the ORIGINAL ball's seq, so a page that
  // mounted between that ball and its Correct holds a tip at or above the break's seq. The card airs iff the replacement's
  // own seq (`openedSeq`) is past the mount's tip AND the mount did not already show that break (R56: never twice).
  it("m1: a Correct that OPENS the break, on a page mounted between the ball and its Correct → the card airs once", () => {
    const l = new CricketLedger(T2);
    l.dots(l.cfg.ballsPerOver * 2 - 1);
    const wide = l.ball({ wide: true });
    const mount = dataOf(l);
    expect(mount.cricketLive, "premise: the wide left the innings open").toBeTruthy();
    const s = new StagePath(mount);
    const replacement = l.correct(wide);
    const d = dataOf(l);
    const brk = d.cricketInningsBreak;
    expect(brk?.seq, "premise: the break is root-keyed at the wide's seq").toBe(wide);
    expect(brk!.seq, "premise: at or below the mount's tip").toBeLessThanOrEqual(mount.lastSeq!);
    expect(brk?.openedSeq, "the wire carries the replacement's own seq").toBe(replacement);
    s.present(d);
    const id = `${wide}:inningsCard`;
    expect(s.holds(id), "aired once").toBe(1);
    s.present(d);
    expect(s.holds(id), "a re-sent read: still once").toBe(1);
  });

  it("m1 pairs: a mount that SHOWED the break never re-airs it after a same-size Correct (R56); a mount whose cricket fell back proves nothing", () => {
    const l = new CricketLedger(T2);
    l.dots(l.cfg.ballsPerOver * 2 - 1);
    const closing = l.ball();
    const mount = dataOf(l);
    expect(mount.cricketInningsBreak?.seq, "premise: the mount shows the break").toBe(closing);
    const shown = new StagePath(mount);
    const blind = new StagePath(fellBackSnapshot(mount, ["cricket"]));
    const replacement = l.correct(closing, { bat: 1 });
    const d = dataOf(l);
    expect(d.cricketInningsBreak?.seq, "premise: still root-keyed at the closing ball").toBe(closing);
    expect(d.cricketInningsBreak?.openedSeq, "premise: corrected past the mount's tip").toBe(replacement);
    expect(replacement).toBeGreaterThan(mount.lastSeq!);
    shown.present(d);
    blind.present(d);
    const id = `${closing}:inningsCard`;
    expect(shown.holds(id), "the mount showed it: never again").toBe(0);
    expect(blind.holds(id), "the mount's cricket fell back: not proven new, not aired").toBe(0);
    // The producer's own pair: a replacement at or below the tip is not new either.
    expect(inningsCardMoment({ brk: { ...d.cricketInningsBreak!, openedSeq: mount.lastSeq! }, baselineSeq: mount.lastSeq!, atMount: new Set(), msg })).toBeNull();
  });

  it("R40: the closing ball undone → null; re-bowled → a moment at the NEW break seq", () => {
    const l = new CricketLedger(T2);
    const closing = l.closeInnings();
    const first = inningsCardMoment({ brk: dataOf(l).cricketInningsBreak, baselineSeq: 0, atMount: new Set(), msg });
    expect(first?.seq, "premise").toBe(closing);
    l.undo(closing);
    expect(inningsCardMoment({ brk: dataOf(l).cricketInningsBreak, baselineSeq: 0, atMount: new Set(), msg })).toBeNull();
    const again = l.ball();
    const redo = inningsCardMoment({ brk: dataOf(l).cricketInningsBreak, baselineSeq: 0, atMount: new Set(), msg });
    expect(redo?.seq).toBe(again);
    expect(idOf(redo)).not.toBe(idOf(first));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("R40 — the positions and the batter baseline (BP1–BP8)", () => {
  const rows = new Set<string>();

  it("BP1: the batterCard position is the live innings + the pair's highest order; pair: the next innings' floor pre-match and at a named break, null with no evidence", () => {
    const l = new CricketLedger(T2);
    let checked = 0;
    for (const step of [() => l.ball(), () => l.ball({ out: true }), () => l.ball({ bat: 1 }), () => l.ball({ out: true })]) {
      step();
      const { index, max } = creaseOf(l.scorecard());
      const d = dataOf(l);
      expect(read(d).positions.batterCard, `after seq ${l.tip}`).toBe((index + 1) * 1_000 + max);
      const m = card(d);
      if (m !== null) expect(m.seq, "a card's seq IS the position").toBe(read(d).positions.batterCard);
      checked++;
    }
    expect(checked).toBe(4);
    // T5 review I2 (orchestrator decision 2026-12-01; was "null at the innings break"): with no live innings, the position
    // is the NEXT innings' floor — what the over arm answers once that innings opens on a dot, before any complete over.
    const floorOnceOpen = (x: CricketLedger) => {
      const opened = x.fork();
      opened.ball();
      const d = dataOf(opened);
      expect(d.lastClosedOver ?? null, "premise: the opened innings has no complete over").toBeNull();
      expect(d.cricketLive, "premise: it is live").toBeTruthy();
      return read(d).positions.endOfOver;
    };
    const pre = new CricketLedger(T2);
    const preRead = read(dataOf(pre));
    expect(dataOf(pre).scoringStarted, "premise: before the first ball").toBe(false);
    expect(preRead.positions.batterCard, "pre-match: innings 1's floor").toBe(floorOnceOpen(pre));
    expect(preRead.positions.endOfOver, "pre-match, the over arm too").toBe(floorOnceOpen(pre));
    const lastLive = read(dataOf(l)).positions.batterCard;
    expect(lastLive, "premise: innings 1 is live").not.toBeNull();
    l.closeInnings();
    const atBreak = dataOf(l);
    expect(atBreak.cricketInningsBreak, "premise: the break is named").toBeTruthy();
    expect(read(atBreak).positions.batterCard, "the break: innings 2's floor").toBe(floorOnceOpen(l));
    expect(read(atBreak).positions.batterCard!, "above innings 1's last live position: nothing of it is forgotten").toBeGreaterThan(lastLive!);
    // No evidence stays null: a break the wire does not name (an incomplete break list), a decided match, another sport.
    expect(read({ ...atBreak, cricketInningsBreak: null }).positions.batterCard, "an unnamed break").toBeNull();
    const done = new CricketLedger(T2);
    done.closeInnings();
    done.ball({ bat: 1 });
    expect(done.scorecard().result, "premise: decided").not.toBeNull();
    expect(read(dataOf(done)).positions.batterCard, "a result").toBeNull();
    expect(read({ ...dataOf(pre), scoringStarted: undefined }).positions.batterCard, "a row seed (no scoringStarted)").toBeNull();
    expect(stageRead(dataOf(pre), "football").positions.batterCard, "another sport's page").toBeNull();
    expect(stageRead(dataOf(pre), "football").positions.endOfOver, "another sport's page, the over arm").toBeNull();
    rows.add("BP1");
  });

  it("BP2: the ACTIVITY Void of wicket k, only non-ball entries after it, lowers the position below card m; pair: voiding the later entry → unchanged", () => {
    const build = () => {
      const l = new CricketLedger(T2);
      l.ball({ out: true });
      const w = l.ball({ out: true });
      const change = l.push("cricket.bowler.change", { bowler: "A-9", reason: "other" });
      return { l, w, change };
    };
    const a = build();
    const m = card(dataOf(a.l))!;
    expect(m, "premise: wicket k cards its arrival").not.toBeNull();
    const before = read(dataOf(a.l)).positions.batterCard;
    a.l.undo(a.w); // out of order: the bowler change is after it
    const after = read(dataOf(a.l)).positions.batterCard!;
    expect(after, "below card m's seq").toBeLessThan(m.seq);
    expect(isProvenUndone(idOf(m)!, "batterCard", read(dataOf(a.l)))).toBe(true);
    const b = build();
    b.l.undo(b.change);
    expect(read(dataOf(b.l)).positions.batterCard, "the non-ball entry's void moves nothing").toBe(before);
    rows.add("BP2");
  });

  it("BP3: the first-over case — undo of innings 1's over-1 closing ball → the innings' over-0 position, below the over card; pair: over 1 closed → its card's seq", () => {
    const l = new CricketLedger(T2);
    const closing = l.dots(l.cfg.ballsPerOver);
    const d = dataOf(l);
    const overCard = endOfOverMoment({ closed: d.lastClosedOver, since: { inningsIndex: -1, over: 0 }, msg, holdMs: 1, beats: 1 })![0]!;
    expect(read(d).positions.endOfOver, "pair: over 1 closed").toBe(overCard.seq);
    l.undo(closing);
    const u = dataOf(l);
    expect(u.lastClosedOver ?? null, "premise: no complete over").toBeNull();
    const { index } = creaseOf(l.scorecard());
    const overZero = endOfOverSeq({ ...(d.lastClosedOver as OverlayClosedOver), inningsIndex: index, over: 0 });
    expect(read(u).positions.endOfOver).toBe(overZero);
    expect(read(u).positions.endOfOver!, "below the aired card").toBeLessThan(overCard.seq);
    rows.add("BP3");
  });

  it("BP4: a retired batter's return — the position stays at the arrival's, no card holds again; pair: a new batter at the next order → one card", () => {
    const l = new CricketLedger(T2);
    l.ball();
    l.push("cricket.retire", { person: "H-2", reason: "hurt", incoming: "H-3" });
    const arrival = card(dataOf(l))!;
    expect(arrival, "premise: the replacement cards").not.toBeNull();
    const at = read(dataOf(l)).positions.batterCard;
    // The striker is out and the retired opener resumes.
    const striker = l.state().innings.at(-1)!.fine!.striker!;
    l.ball({ out: true, incoming: "H-2" });
    const sc = l.scorecard();
    expect(sc.live?.striker === "H-2" || sc.live?.nonStriker === "H-2", "premise: the retired batter resumed").toBe(true);
    expect(striker, "premise: someone else was out").not.toBe("H-2");
    const d = dataOf(l);
    expect(read(d).positions.batterCard, "the position stays").toBe(at);
    expect(idOf(card(d)), "the same id: nothing new to hold").toBe(idOf(arrival));
    l.ball({ out: true });
    const next = card(dataOf(l));
    expect(next?.batterOrder, "pair: the next arrival cards").toBe(creaseOf(l.scorecard()).max);
    expect(idOf(next)).not.toBe(idOf(arrival));
    rows.add("BP4");
  });

  it("BP5 (pinned as it falls): two retirements — the highest retires for a LOWER-order retiree, the position falls and card m is forgotten; m resumes → card m again", () => {
    const l = new CricketLedger(T2);
    l.ball();
    l.push("cricket.retire", { person: "H-2", reason: "hurt", incoming: "H-3" });
    const m = card(dataOf(l))!;
    l.push("cricket.retire", { person: "H-3", reason: "hurt", incoming: "H-2" });
    const fallen = read(dataOf(l));
    expect(fallen.positions.batterCard!, "the position fell below card m, with no undo").toBeLessThan(m.seq);
    expect(isProvenUndone(idOf(m)!, "batterCard", fallen), "so card m is forgotten (the outcome, recorded)").toBe(true);
    l.ball({ out: true, incoming: "H-3" });
    expect(idOf(card(dataOf(l))), "m resumes as the highest: card m is derived again and re-airs once").toBe(idOf(m));
    // Pair: one retirement is BP4's outcome — the position never falls below card m.
    const one = new CricketLedger(T2);
    one.ball();
    one.push("cricket.retire", { person: "H-2", reason: "hurt", incoming: "H-3" });
    one.ball({ bat: 1 });
    expect(read(dataOf(one)).positions.batterCard).toBe(m.seq);
    rows.add("BP5");
  });

  it("BP6: lowerBatterCardBaseline — mounted after wicket k, wicket k undone → the baseline drops, the re-recorded wicket cards once; pair: no undo → none", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    const w = l.ball({ out: true });
    const mount = dataOf(l);
    const m = creaseOf(l.scorecard()).max;
    let b = baselinesAfter(mount);
    expect(b.batter, "the mount's crease").toEqual({ inningsIndex: 0, maxOrder: m });
    expect(card(mount, b.batter!), "pair: it arrived before the mount").toBeNull();
    l.undo(w);
    const undone = dataOf(l);
    b = nextBaselines(b, undone, read(undone));
    expect(b.batter, "lowered to the position").toEqual({ inningsIndex: 0, maxOrder: creaseOf(l.scorecard()).max });
    expect(b.batter!.maxOrder).toBe(m - 1);
    l.ball({ out: true });
    const redo = card(dataOf(l), b.batter!);
    expect(redo?.batterOrder, "the re-recorded wicket's card airs").toBe(m);
    // The function's own pair: no evidence or a position at or above the baseline's leaves the same object.
    const same = { inningsIndex: 0, maxOrder: m };
    expect(lowerBatterCardBaseline(same, null)).toBe(same);
    expect(lowerBatterCardBaseline(same, 1_000 + m)).toBe(same);
    expect(lowerBatterCardBaseline(same, 1_000 + m + 1)).toBe(same);
    rows.add("BP6");
  });

  it("BP7: the cricket bundle fell back → both positions null and an aired card is not forgotten; pair: the bundle back → the positions return", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    l.dots(l.cfg.ballsPerOver - 1);
    const good = read(dataOf(l));
    const aired = card(dataOf(l))!;
    expect([good.positions.batterCard, good.positions.endOfOver].every((p) => p !== null), "premise: both positions known").toBe(true);
    H.throwScorecard = true;
    const fell = dataOf(l);
    H.throwScorecard = false;
    expect(fell.fellBack, "the read names cricket").toEqual(["cricket"]);
    const r = read(fell);
    expect([r.positions.batterCard, r.positions.endOfOver]).toEqual([null, null]);
    expect(isProvenUndone(idOf(aired)!, "batterCard", r), "no evidence: not forgotten").toBe(false);
    const back = read(dataOf(l));
    expect([back.positions.batterCard, back.positions.endOfOver]).toEqual([good.positions.batterCard, good.positions.endOfOver]);
    rows.add("BP7");
  });

  it("BP8: that fallback with the batter card ON AIR → the kept face holds the engine's line for its order; at the break the kept target is the engine's; pair: a known read is the face", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 4, boundary: 4 });
    l.ball({ out: true });
    l.ball({ bat: 1 });
    const known = dataOf(l);
    const onAir = card(known)!;
    const sc = l.scorecard();
    let faces = nextFaces(null, known, read(known));
    expect(faces.cricket, "pair: a known read is the face").toBe(known);
    H.throwScorecard = true;
    const fell = dataOf(l);
    H.throwScorecard = false;
    faces = nextFaces(faces, fell, read(fell));
    expect(faces.cricket, "the fallback keeps the last good snapshot").toBe(known);
    const drawn = faces.cricket!.cricketLive!.batters.find((x) => x.order === onAir.batterOrder);
    const line = lineOf(sc, onAir.batterOrder!);
    expect(drawn, "the kept face holds the on-air batter's line").toBeDefined();
    expect([drawn!.runs, drawn!.balls, drawn!.fours, drawn!.sixes, drawn!.strikeRate]).toEqual([line.runs, line.balls, line.fours, line.sixes, line.strikeRate]);
    // At the break: the kept face's target is the one the engine states once the chase opens.
    l.closeInnings();
    const brk = dataOf(l);
    faces = nextFaces(faces, brk, read(brk));
    H.throwScorecard = true;
    const fellAtBreak = dataOf(l);
    H.throwScorecard = false;
    faces = nextFaces(faces, fellAtBreak, read(fellAtBreak));
    const opened = l.fork();
    opened.ball();
    const engineTarget = opened.scorecard().live?.target;
    expect(engineTarget, "premise").toEqual(expect.any(Number));
    expect(faces.cricket?.cricketInningsBreak?.target).toBe(engineTarget);
    rows.add("BP8");
  });

  it("every row ran, counted", () => {
    expect([...rows].sort()).toEqual(["BP1", "BP2", "BP3", "BP4", "BP5", "BP6", "BP7", "BP8"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// T5 review I2 (orchestrator decision 2026-12-01): an undo whose first OBSERVED read lands before an innings' first ball.
// ---------------------------------------------------------------------------------------------------------------------
/** The core's per-read path, over the REAL pieces: `stageRead`, `nextBaselines` (mount first), `stageIncoming` with the
 *  core's own argument list, and the hook's `sync` then `enqueue` into the real queue reducer (`QueueDrive`), run out
 *  after every read. A design that draws every cricket card, in cricket's declared break order (spec §6.4). */
class StagePath {
  private baselines: StageBaselines | null = null;
  readonly drive = new QueueDrive(INITIAL, 0);
  constructor(mount: OverlayLiveData) {
    this.present(mount);
  }
  present(d: OverlayLiveData): readonly OverlayMoment[] {
    const r = read(d);
    this.baselines = nextBaselines(this.baselines, d, r);
    const incoming = stageIncoming({
      sportKey: "cricket",
      recent: d.recent,
      lastClosedOver: d.lastClosedOver,
      toss: overlayTossOf(d),
      scoringStarted: d.scoringStarted === true,
      sponsorPlan: d.sponsorPlan ?? null,
      momentBaseline: this.baselines.moment,
      sponsorsAtMount: this.baselines.sponsorsAtMount,
      closedOverBaseline: this.baselines.closedOver,
      cricketLive: d.cricketLive,
      cricketInningsBreak: d.cricketInningsBreak,
      inningsBreaksAtMount: this.baselines.inningsBreaksAtMount,
      batterBaseline: this.baselines.batter,
      overCard: { holdMs: END_OF_OVER_HOLD_MS, beats: 1 },
      draws: ["moment", "over-card", "batter-card", "innings-card", "toss", "sponsor"],
      read: r,
      msg,
      sideShorts: ["H", "A"],
      sideNames: ["Home", "Away"],
      showMatchCard: false,
      awaitingDelay: false,
      // Groups 1-2 (G3): a design with no break card and no outcome moment (the legacy bug, cricket), nothing decided.
      breakCards: [],
      outcomeMoments: [],
      decision: { outcome: null, decidedSeq: null, decidedType: null },
      departed: false,
    });
    const F = OVERLAY_MOMENT_FOLD_MS;
    const H = OVERLAY_MOMENT_HOLD_MS;
    const now = this.drive.now + 1;
    this.drive.step({ type: "sync", live: incoming, read: r, now, foldMs: F, holdMs: H });
    if (incoming.length > 0)
      this.drive.step({ type: "enqueue", moments: incoming, now, foldMs: F, holdMs: H, breakOrder: ["over-card", "innings-card", "sponsor"] });
    this.drive.runOut(F, H);
    return incoming;
  }
  holds(id: string): number {
    return holdCount(this.drive, id);
  }
}

describe("T5 review I2 — undo back past an innings' first ball, then re-record: the card airs exactly once more", () => {
  const shapes = new Set<string>();
  /** The batter card the producer raises on `d`, by id; a premise that there is one. */
  const batterIdOn = (d: OverlayLiveData) => {
    const m = card(d);
    expect(m, "premise: a batter card").not.toBeNull();
    return idOf(m)!;
  };
  /** The re-recorded read: `record` runs on the first call only, so a second call is a re-sent read of the same ledger. */
  const redoOnce = (l: CricketLedger, record: () => void) => {
    let done = false;
    return () => {
      if (!done) record();
      done = true;
      return dataOf(l);
    };
  };
  /** Aired once, then the undone read, then the re-recorded read: once more, and no more. */
  function expectOnceMore(s: StagePath, id: string, undone: OverlayLiveData, redo: () => OverlayLiveData, by: "batterCard" | "endOfOver") {
    expect(s.holds(id), "premise: it aired before the undo").toBe(1);
    s.present(undone);
    expect(isProvenUndone(id, by, read(undone)), "the undone read proves it undone").toBe(true);
    s.present(redo());
    expect(s.holds(id), "re-recorded: aired exactly once more").toBe(2);
    s.present(redo());
    expect(s.holds(id), "a re-sent read never re-airs it").toBe(2);
  }

  it("a single Take back of the innings' first-ball wicket (the author's case)", () => {
    const l = new CricketLedger(T2);
    const s = new StagePath(dataOf(l));
    const w = l.ball({ out: true });
    const id = batterIdOn(dataOf(l));
    s.present(dataOf(l));
    l.undo(w);
    const undone = dataOf(l);
    expect(undone.cricketLive ?? null, "premise: no live innings").toBeNull();
    expectOnceMore(s, id, undone, redoOnce(l, () => l.ball({ out: true })), "batterCard");
    shapes.add("take-back");
  });

  it("Void back to here: a first-ball wicket and two balls after it, voided newest first, one read", () => {
    const l = new CricketLedger(T2);
    const s = new StagePath(dataOf(l));
    const w = l.ball({ out: true });
    const id = batterIdOn(dataOf(l));
    s.present(dataOf(l));
    const d2 = l.ball();
    s.present(dataOf(l));
    const d3 = l.ball();
    s.present(dataOf(l));
    for (const seq of [d3, d2, w]) l.undo(seq);
    const undone = dataOf(l);
    expect(undone.scoringStarted, "premise: back before the first ball").toBe(false);
    expectOnceMore(s, id, undone, redoOnce(l, () => l.ball({ out: true })), "batterCard");
    shapes.add("void-back");
  });

  it("coalesced Take backs: a dot and a wicket, both taken back before the page reads", () => {
    const l = new CricketLedger(T2);
    const s = new StagePath(dataOf(l));
    const dot = l.ball();
    const w = l.ball({ out: true });
    const id = batterIdOn(dataOf(l));
    s.present(dataOf(l));
    l.undo(w);
    l.undo(dot);
    const undone = dataOf(l);
    expect(undone.cricketLive ?? null, "premise: no live innings on the one read").toBeNull();
    expectOnceMore(
      s,
      id,
      undone,
      redoOnce(l, () => {
        l.ball();
        l.ball({ out: true });
      }),
      "batterCard",
    );
    shapes.add("coalesced");
  });

  it("innings 2 back to the break: its first-ball wicket taken back; innings 1's cards and the innings card stay aired once", () => {
    const l = new CricketLedger(T2);
    l.ball({ out: true });
    const s = new StagePath(dataOf(l));
    const closing = l.closeInnings();
    const brk = dataOf(l);
    const inningsId = idOf(inningsCardMoment({ brk: brk.cricketInningsBreak, baselineSeq: 0, atMount: new Set(), msg }));
    expect(inningsId, "premise: the break is named").not.toBeNull();
    s.present(brk);
    expect(s.holds(inningsId!), "premise: the innings card aired").toBe(1);
    const w = l.ball({ out: true });
    const id = batterIdOn(dataOf(l));
    expect(id, "premise: innings 2's card, not innings 1's").not.toBe(batterIdOn(dataOf(l, closing - 1)));
    s.present(dataOf(l));
    l.undo(w);
    const undone = dataOf(l);
    expect(undone.cricketInningsBreak?.seq, "premise: back at the break").toBe(brk.cricketInningsBreak?.seq);
    expectOnceMore(s, id, undone, redoOnce(l, () => l.ball({ out: true })), "batterCard");
    expect(s.holds(inningsId!), "the innings card is ledger-keyed: never again").toBe(1);
    shapes.add("innings-2-to-break");
  });

  // T5b review m1 (probe P1): the next-innings floor (`nextInningsFloor`) is what keeps the CLOSED innings' cards seen across
  // its own break. A break read, then an undo of the closing ball, must not return innings 1's last batter card: the floor
  // at the break is innings 2's block (2000), above every position innings 1 raised (1003). A floor one block low (1000)
  // reads that card's position as undone at the break and airs it a second time — mutant Me.
  it("a break read, then the closing ball undone: the closed innings' last batter card does not air again (T5b review m1)", () => {
    const l = new CricketLedger(T2);
    const s = new StagePath(dataOf(l));
    l.ball({ out: true });
    const id = batterIdOn(dataOf(l));
    s.present(dataOf(l));
    expect(s.holds(id), "premise: the card aired once, in the live innings").toBe(1);
    const closing = l.closeInnings();
    const atBreak = dataOf(l);
    expect(atBreak.cricketInningsBreak, "premise: the page reads the break").toBeTruthy();
    s.present(atBreak);
    expect(s.holds(id), "the break read forgets nothing the innings aired").toBe(1);
    l.undo(closing);
    const reopened = dataOf(l);
    expect(reopened.cricketInningsBreak ?? null, "premise: the innings is open again").toBeNull();
    expect(batterIdOn(reopened), "premise: the same card's id is derivable on this read").toBe(id);
    s.present(reopened);
    expect(s.holds(id), "the undone closing ball does not re-air the closed innings' last batter card").toBe(1);
    // The pair: bowling the closing ball again re-reads the break, and the card still airs once.
    l.closeInnings();
    s.present(dataOf(l));
    expect(s.holds(id), "re-closed: still once").toBe(1);
    shapes.add("break-read-then-undo");
  });

  it("the over-1 card before the match: all six balls of over 1 voided before a read, then re-bowled", () => {
    const l = new CricketLedger(T2);
    const s = new StagePath(dataOf(l));
    const balls: number[] = [];
    for (let i = 0; i < l.cfg.ballsPerOver; i++) balls.push(l.ball());
    const closed = dataOf(l);
    const over = endOfOverMoment({ closed: closed.lastClosedOver, since: { inningsIndex: -1, over: 0 }, msg, holdMs: END_OF_OVER_HOLD_MS, beats: 1 });
    expect(over, "premise: over 1 closed").not.toBeNull();
    const id = idOf(over![0]!)!;
    s.present(closed);
    for (const seq of [...balls].reverse()) l.undo(seq);
    const undone = dataOf(l);
    expect(undone.scoringStarted, "premise: before the match's first ball").toBe(false);
    expectOnceMore(s, id, undone, redoOnce(l, () => l.dots(l.cfg.ballsPerOver)), "endOfOver");
    shapes.add("over-1-pre-match");
  });

  it("every shape ran, counted", () => {
    expect([...shapes].sort()).toEqual(["break-read-then-undo", "coalesced", "innings-2-to-break", "over-1-pre-match", "take-back", "void-back"]);
  });
});
