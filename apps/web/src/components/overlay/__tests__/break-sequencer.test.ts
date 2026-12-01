// Per-sport overlay T3 — the break sequencer (spec §6.4; Calls C3, I3, M11, M17, N6). The queue airs a break's items in
// the DESIGN's order (`SportDesign.breakOrder`), nothing preempts a showing over or innings card, and a sponsor's stale
// cut counts from the moment its slot opens.
//
// Expected values come from the constants and the spec, never from the reducer: the holds are `OVER_CARD_HOLD_MS`,
// `END_OF_OVER_HOLD_MS`, `INNINGS_CARD_HOLD_MS`, `SPONSOR_HOLD_MS_BY_SIZE`, `OVERLAY_MOMENT_HOLD_MS`; the order is §6.4's
// "over card, innings card, sponsor" for cricket (I3), and score first (spec 2026-10-27 §3.4). Every moment is the REAL
// producer's output (`momentsFor`, `endOfOverMoment`, `sponsorMoments`); the innings card has no producer until T5, so
// it is a fixture moment shaped as T5's will be (`graphic: "inningsCard"`, `source: "cricket"`, no `retractBy`).
//
// Single sport (cricket) except M11's volleyball row: the over and innings cards are cricket's alone; the queue's rank is
// sport-free, and M11 proves the legacy order on a set-based sport.
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { momentsFor, sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import type { OverlayClosedOver } from "@/lib/overlay-cricket";
import {
  CLOSED_OVER_BASELINE_NONE,
  END_OF_OVER_HOLD_MS,
  INNINGS_CARD_HOLD_MS,
  OVER_CARD_HOLD_MS,
  closedOverBaselineOf,
  endOfOverMoment,
} from "@/lib/overlay-end-of-over";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STALE_MS, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type BreakDecl, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";
import { SIGNAL_SPONSOR_START } from "@/lib/overlay-compositor";
import { stageIncoming, stageRead, type StageIncomingInput } from "@/lib/overlay-incoming";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { INITIAL, momentIdOf, momentQueueReducer, queueRank, type MomentQueueState, type QueueAction } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import type { BreakItemKind } from "../designs/types";
import { LEGACY_BUG_DESIGN } from "../designs/legacy-bug/legacy-bug-design";
import { useMomentQueue } from "../use-moment-queue";
import { consoleSink } from "../sponsor-airing-sink";
import { usePresentationDelay } from "../core/use-presentation-delay";
import { QueueDrive, holdCount } from "./_queue-drive";
import { readOf, snapshot } from "./_reads";

/** The compositor's sink, built once: the hook reads it through its effect, so a fresh one per render would only re-run it. */
const CONSOLE = consoleSink();

const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const msg = (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key);
const SIDES: [string, string] = ["HAW", "ROY"];

/** Cricket's declared break (spec §6.4, I3; T6b's design declares exactly this): over card, innings card, sponsor —
 *  and ONE beat of `OVER_CARD_HOLD_MS` (R7). */
const CRICKET = { breakOrder: ["over-card", "innings-card", "sponsor"] as const, overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 as const } };
const LEGACY = { breakOrder: LEGACY_BUG_DESIGN.breakOrder, overCard: LEGACY_BUG_DESIGN.overCard };

const OVER_END: BreakDecl = { kind: "over_end", size: "minor" };
const INNINGS_BREAK: BreakDecl = { kind: "innings_break", size: "major" };
const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title", logoUrl: null, tier: "title", onStream: true };

const planFor = (seq: number, d: BreakDecl = OVER_END): SponsorPlan => {
  // T4: the card's tier's look, the break's size's hold.
  const look = { style: SPONSOR_STYLE_BY_TIER[TITLE.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size] };
  return {
    cards: [TITLE],
    airings: [{ momentId: sponsorMomentId(seq, d.kind), seq, cardId: TITLE.id, style: look.style, holdMs: look.holdMs, breakKind: d.kind }],
  };
};
/** The break's sponsor moment, through the real `sponsorMoments`. */
const sp = (seq: number, d: BreakDecl = OVER_END): OverlayMoment => sponsorMoments(planFor(seq, d))[0]!;

const closed = (over: number, inningsIndex = 0): OverlayClosedOver => ({
  inningsIndex,
  over,
  runs: 7,
  wickets: 0,
  score: "50/1",
  glyphs: [],
  batters: [],
});
/** The real over card under a design's declared beat. */
const overCard = (design: { overCard: { holdMs: number; beats: 1 | 2 } }, over: number, inningsIndex = 0): OverlayMoment[] =>
  endOfOverMoment({ closed: closed(over, inningsIndex), since: CLOSED_OVER_BASELINE_NONE, msg, ...design.overCard })!;
/** T5's innings card, as a fixture: ledger-keyed at the break's seq, read from the cricket source. */
const inningsCard = (seq: number): OverlayMoment => ({
  seq,
  kind: "inningsCard",
  graphic: "inningsCard",
  tone: "led",
  headline: "INNINGS",
  holdMs: INNINGS_CARD_HOLD_MS,
  source: "cricket",
});
const ballEvent = (seq: number, payload: RecentEvent["payload"]): RecentEvent => ({ seq, type: "cricket.ball", at: "2026-11-30T10:00:00.000Z", payload });
/** The real `ball` rule's moments for one delivery. */
const slab = (seq: number, what: "four" | "six" | "out"): OverlayMoment[] =>
  momentsFor(
    "cricket",
    [ballEvent(seq, what === "out" ? { wicketKind: "bowled" } : { boundary: what === "six" ? 6 : 4, runs: what === "six" ? 6 : 4 })],
    seq - 1,
    msg,
    SIDES,
  ) as OverlayMoment[];

const drive = (state: MomentQueueState = INITIAL) => new QueueDrive(state, 0);
const enqueue = (d: QueueDrive, moments: readonly OverlayMoment[], now: number, breakOrder: readonly BreakItemKind[], foldMs = F) =>
  d.step({ type: "enqueue", moments, now, foldMs, holdMs: H, breakOrder });
const durations = (d: QueueDrive) => d.airings.map((a) => ({ id: a.id, held: a.outAt! - a.holdAt! }));

describe("the break order (spec §6.4)", () => {
  it("over end, ONE beat (cricket): the card holds OVER_CARD_HOLD_MS once, then the break's sponsor", () => {
    const d = drive();
    const card = overCard(CRICKET, 3);
    expect(card, "premise: one beat").toHaveLength(1);
    enqueue(d, [sp(40), ...card], 0, CRICKET.breakOrder);
    d.runOut(F, H);
    expect(durations(d)).toEqual([
      { id: momentIdOf(card[0]!), held: OVER_CARD_HOLD_MS },
      { id: momentIdOf(sp(40)), held: SPONSOR_HOLD_MS_BY_SIZE.minor },
    ]);
  });

  it("the legacy bug keeps two beats of END_OF_OVER_HOLD_MS (pin)", () => {
    const d = drive();
    const card = overCard(LEGACY, 3);
    enqueue(d, [sp(40), ...card], 0, LEGACY.breakOrder);
    d.runOut(F, H);
    expect(durations(d)).toEqual([
      { id: momentIdOf(card[0]!), held: END_OF_OVER_HOLD_MS },
      { id: momentIdOf(card[1]!), held: END_OF_OVER_HOLD_MS },
      { id: momentIdOf(sp(40)), held: SPONSOR_HOLD_MS_BY_SIZE.minor },
    ]);
  });

  it("the over that closes the innings: over card, innings card, title banner — whatever order they arrive in (I3)", () => {
    const card = overCard(CRICKET, 20);
    const items = [...card, inningsCard(120), sp(120, INNINGS_BREAK)];
    const expected = [momentIdOf(card[0]!), momentIdOf(inningsCard(120)), momentIdOf(sp(120, INNINGS_BREAK))];
    let checked = 0;
    for (const order of [items, [...items].reverse(), [items[1]!, items[2]!, items[0]!]]) {
      const d = drive();
      enqueue(d, order, 0, CRICKET.breakOrder);
      d.runOut(F, H);
      expect(d.airings.map((a) => a.id)).toEqual(expected);
      expect(durations(d)[1]!.held, "the innings card's own hold").toBe(INNINGS_CARD_HOLD_MS);
      expect(durations(d)[2]!.held, "the major's hold").toBe(SPONSOR_HOLD_MS_BY_SIZE.major);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a wicket mid-over queued behind a SHOWING over card does not preempt it (C3)", () => {
    const d = drive();
    const card = overCard(CRICKET, 3);
    enqueue(d, card, 0, CRICKET.breakOrder);
    d.fire(F, H); // in → hold
    const holding = { current: d.state.current, phase: d.state.phase, deadline: d.state.deadline };
    const out = slab(41, "out");
    enqueue(d, out, 1_000, CRICKET.breakOrder);
    expect({ current: d.state.current, phase: d.state.phase, deadline: d.state.deadline }, "the card keeps its hold").toEqual(holding);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual([momentIdOf(card[0]!), ...out.map(momentIdOf)]);
    expect(durations(d)[0]!.held).toBe(OVER_CARD_HOLD_MS);
  });

  it("breakOrder is LIVE: a design that orders sponsor, innings card, over card airs one event's items in that order", () => {
    const fake: readonly BreakItemKind[] = ["sponsor", "innings-card", "over-card"];
    const card = overCard(CRICKET, 20);
    const d = drive();
    enqueue(d, [...card, inningsCard(120), sp(120, INNINGS_BREAK)], 0, fake);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual([momentIdOf(sp(120, INNINGS_BREAK)), momentIdOf(inningsCard(120)), momentIdOf(card[0]!)]);
  });

  it("queueRank: score 0, each break item its index + 1, and a break kind the design does not order THROWS by name", () => {
    const [four] = slab(5, "four");
    expect(queueRank(four!, CRICKET.breakOrder)).toBe(0);
    expect(queueRank(overCard(CRICKET, 1)[0]!, CRICKET.breakOrder)).toBe(1);
    expect(queueRank(inningsCard(9), CRICKET.breakOrder)).toBe(2);
    expect(queueRank(sp(9), CRICKET.breakOrder)).toBe(3);
    expect(() => queueRank(inningsCard(9), ["over-card", "sponsor"])).toThrow(/innings-card/);
  });

  it("a volleyball set_end under the LEGACY break order: the set-won slab, then the set_end sponsor (M11)", () => {
    const decl = builtinModules.find((x) => x.key === "volleyball")?.naturalBreaks?.kinds.find((k) => k.kind === "set_end");
    expect(decl, "premise: volleyball declares set_end").toBeDefined();
    const won: RecentEvent = {
      seq: 52,
      type: "volleyball.rally",
      at: "2026-11-30T10:00:00.000Z",
      payload: { side: 0 },
      derived: { setWon: { set: 1, winner: 0, home: 25, away: 21 } },
    };
    const slabs = momentsFor("volleyball", [won], 51, msg, SIDES);
    expect(slabs.length, "premise: the set-won slab").toBeGreaterThan(0);
    const card = sp(52, { kind: decl!.kind, size: decl!.size });
    const d = drive();
    enqueue(d, [card, ...slabs], 0, LEGACY.breakOrder);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual([...slabs.map(momentIdOf), momentIdOf(card)]);
  });
});

describe("the stale cut counts from the SLOT opening (C3)", () => {
  /** A score slab whose run (fold in, hold, fold out) takes exactly `runMs`. */
  const blocker = (seq: number, runMs: number): OverlayMoment => ({ ...slab(seq, "four")[0]!, holdMs: runMs - 2 * F });

  it(`behind an over card: aired at SPONSOR_STALE_MS after the card left, dropped at +1 ms — though queued long before`, () => {
    // The card holds SPONSOR_STALE_MS, so counted from ENQUEUE the sponsor would be stale before the card even left.
    const longCard = { overCard: { holdMs: SPONSOR_STALE_MS, beats: 1 as const } };
    const results: Record<string, string | null> = {};
    for (const extra of [0, 1]) {
      const d = drive();
      const card = overCard(longCard, 3);
      enqueue(d, [...card, sp(40)], 0, CRICKET.breakOrder);
      d.fire(F, H); // the card holds
      // A slab arrives while the card shows: it waits behind nothing but the card (rank 0), ahead of the sponsor.
      enqueue(d, [blocker(41, SPONSOR_STALE_MS + extra)], 1_000, CRICKET.breakOrder);
      d.runOut(F, H);
      const cardLeft = d.airings[0]!.endAt!;
      expect(cardLeft, "premise: the card left after the stale cut had passed since enqueue").toBeGreaterThan(SPONSOR_STALE_MS);
      const sponsor = d.airings.find((a) => a.id === momentIdOf(sp(40)));
      results[`+${extra}`] = sponsor === undefined ? null : String(sponsor.inAt - cardLeft);
    }
    expect(results).toEqual({ "+0": String(SPONSOR_STALE_MS), "+1": null });
  });

  it("with no break card ahead it still counts from enqueue (the pair)", () => {
    const results: Record<string, boolean> = {};
    for (const extra of [0, 1]) {
      const d = drive();
      enqueue(d, [blocker(41, SPONSOR_STALE_MS + extra), sp(40)], 0, CRICKET.breakOrder);
      d.runOut(F, H);
      results[`+${extra}`] = d.airings.some((a) => a.id === momentIdOf(sp(40)));
    }
    expect(results).toEqual({ "+0": true, "+1": false });
  });
});

describe("characterisation pins (must stay green)", () => {
  it("a wicket ending the over: OUT, over card, sponsor — in the stage's order and the card first", () => {
    const out = slab(40, "out");
    const card = overCard(LEGACY, 3);
    const expected = [...out, ...card, sp(40)].map(momentIdOf);
    let checked = 0;
    for (const batch of [[...out, ...card, sp(40)], [sp(40), ...card, ...out]]) {
      const d = drive();
      enqueue(d, batch, 0, LEGACY.breakOrder);
      d.runOut(F, H);
      expect(d.airings.map((a) => a.id)).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a FOUR, then the over end: the FOUR's two beats, the over card, the sponsor", () => {
    const four = slab(39, "four");
    const card = overCard(CRICKET, 3);
    const d = drive();
    enqueue(d, four, 0, CRICKET.breakOrder);
    enqueue(d, [...card, sp(40)], 100, CRICKET.breakOrder);
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual([...four, ...card, sp(40)].map(momentIdOf));
  });

  it("Review Focus 1 — a page opened mid-break replays nothing (the mount's baselines are the break's)", () => {
    const data = snapshot({ lastSeq: 40, lastClosedOver: closed(3), sponsorPlan: planFor(40), recent: [ballEvent(40, { boundary: 6, runs: 6 })] });
    const read = stageRead(data, "cricket");
    const input: StageIncomingInput = {
      sportKey: "cricket",
      recent: data.recent,
      lastClosedOver: data.lastClosedOver,
      cricketToss: null,
      scoringStarted: true,
      sponsorPlan: data.sponsorPlan ?? null,
      momentBaseline: 40,
      sponsorsAtMount: new Set<string>(),
      inningsBreaksAtMount: new Set<number>(),
      closedOverBaseline: closedOverBaselineOf(data.lastClosedOver),
      cricketLive: data.cricketLive,
      cricketInningsBreak: data.cricketInningsBreak,
      batterBaseline: null,
      overCard: CRICKET.overCard,
      draws: LEGACY_BUG_DESIGN.draws,
      read,
      msg,
      sideShorts: SIDES,
      sideNames: SIDES,
      showMatchCard: false,
      awaitingDelay: false,
    };
    expect(stageIncoming(input)).toEqual([]);
    // Pair: mounted one ball earlier, the same read stages the six, the over card and the sponsor.
    const earlier = stageIncoming({ ...input, momentBaseline: 39, closedOverBaseline: closedOverBaselineOf(closed(2)) });
    expect(earlier.map((m) => m.graphic ?? "slab")).toEqual(["slab", "slab", "endOfOver", "sponsor"]);
  });

  it("Review Focus 3 — undo of the closing ball: the over card folds off and its sponsor never airs", () => {
    const card = overCard(CRICKET, 3);
    const d = drive();
    enqueue(d, [...card, sp(40)], 0, CRICKET.breakOrder);
    d.fire(F, H); // the card holds
    // The read after the undo: over 2 is the last closed over and the plan no longer airs the break.
    d.step({ type: "sync", live: [], read: readOf({ lastClosedOver: closed(2), sponsorPlan: { cards: [TITLE], airings: [] } }), now: 1_000, foldMs: F, holdMs: H });
    expect(d.state.phase).toBe("out");
    d.runOut(F, H);
    expect(d.airings.map((a) => a.id)).toEqual([momentIdOf(card[0]!)]);
  });

  it("Review Focus 5 — reduced motion (fold 0) keeps every hold", () => {
    const d = drive();
    const out = slab(40, "out");
    enqueue(d, [...out, ...overCard(CRICKET, 3), sp(40)], 0, CRICKET.breakOrder, 0);
    d.runOut(0, H);
    expect(durations(d).map((x) => x.held)).toEqual([H, H, OVER_CARD_HOLD_MS, SPONSOR_HOLD_MS_BY_SIZE.minor]);
  });
});

describe("N6 — a kind outside the design's draws is never staged", () => {
  // The innings card has no producer until T5, so the row stages the over card — a real producer's kind — under a design
  // whose `draws` omits it. Before the filter, the undrawn card held the queue and the sponsor waited behind nothing.
  const read = readOf({ lastSeq: 40, lastClosedOver: closed(3) });
  const staged = (draws: StageIncomingInput["draws"]) =>
    stageIncoming({
      sportKey: "cricket",
      recent: [],
      lastClosedOver: closed(3),
      cricketToss: null,
      scoringStarted: true,
      sponsorPlan: planFor(40),
      momentBaseline: 39,
      sponsorsAtMount: new Set<string>(),
      inningsBreaksAtMount: new Set<number>(),
      closedOverBaseline: closedOverBaselineOf(closed(2)),
      cricketLive: null,
      cricketInningsBreak: null,
      batterBaseline: null,
      overCard: CRICKET.overCard,
      draws,
      read,
      msg,
      sideShorts: SIDES,
      sideNames: SIDES,
      showMatchCard: false,
      awaitingDelay: false,
    });

  it("a design that does not draw over cards: no over card queued, and the sponsor airs at once", () => {
    const list = staged(LEGACY_BUG_DESIGN.draws.filter((k) => k !== "over-card"));
    expect(list.map((m) => m.graphic)).toEqual(["sponsor"]);
    const d = drive();
    enqueue(d, list, 0, CRICKET.breakOrder);
    expect(d.state.current && momentIdOf(d.state.current), "on time: nothing ahead of it").toBe(momentIdOf(sp(40)));
  });

  it("pair: the legacy draws stage the over card ahead of the sponsor", () => {
    expect(staged(LEGACY_BUG_DESIGN.draws).map((m) => m.graphic)).toEqual(["endOfOver", "sponsor"]);
  });
});

describe("M17 — under ?delay=, the sponsor's START line fires no earlier than delayMs after the break arrives", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-11-30T10:00:00.000Z") }));
  afterEach(() => vi.useRealTimers());

  type P = { latest: { data: OverlayLiveData; receivedAt: number }; delayMs: number };
  function Page(p: P) {
    // The core's own chain, minus the design: the presented snapshot → stageRead → stageIncoming → the queue hook.
    const presented = usePresentationDelay(p.latest, p.delayMs);
    const data = presented.data ?? p.latest.data;
    const read = stageRead(data, "cricket");
    const incoming = stageIncoming({
      sportKey: "cricket",
      recent: data.recent,
      lastClosedOver: data.lastClosedOver,
      cricketToss: null,
      scoringStarted: true,
      sponsorPlan: data.sponsorPlan ?? null,
      momentBaseline: 1,
      sponsorsAtMount: new Set<string>(),
      inningsBreaksAtMount: new Set<number>(),
      closedOverBaseline: CLOSED_OVER_BASELINE_NONE,
      cricketLive: data.cricketLive,
      cricketInningsBreak: data.cricketInningsBreak,
      batterBaseline: null,
      overCard: LEGACY.overCard,
      draws: ["sponsor"],
      read,
      msg,
      sideShorts: SIDES,
      sideNames: SIDES,
      showMatchCard: false,
      awaitingDelay: presented.awaitingDelay,
    });
    useMomentQueue(incoming, read, { reducedMotion: false, sink: CONSOLE, breakOrder: LEGACY.breakOrder });
    return null;
  }

  function startAfterArrival(delayMs: number): number {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const first = snapshot({ lastSeq: 1, sponsorPlan: { cards: [TITLE], airings: [] } });
      let props: P = { latest: { data: first, receivedAt: Date.now() }, delayMs };
      const island = renderIsland<P>(Page, props);
      vi.advanceTimersByTime(delayMs + 1_000);
      const arrivedAt = Date.now();
      props = { ...props, latest: { data: snapshot({ lastSeq: 40, sponsorPlan: planFor(40) }), receivedAt: arrivedAt } };
      island.rerender(props);
      let startAt: number | null = null;
      for (let i = 0; i < 4_000 && startAt === null; i++) {
        vi.advanceTimersByTime(25);
        if (info.mock.calls.some((c) => String(c[0]).startsWith(SIGNAL_SPONSOR_START))) startAt = Date.now();
      }
      island.unmount();
      if (startAt === null) throw new Error(`no start line within the budget (delay ${delayMs})`);
      return startAt - arrivedAt;
    } finally {
      info.mockRestore();
    }
  }

  it("delay 10 s: the start comes at least delayMs after arrival; delay 0: one fold after it", () => {
    const delayed = startAfterArrival(10_000);
    expect(delayed).toBeGreaterThanOrEqual(10_000);
    const live = startAfterArrival(0);
    expect(live).toBeLessThan(10_000);
    expect(live).toBeGreaterThanOrEqual(F);
  });
});

// ── the R11 property, model-based: no sponsor airs while a break card of its own or an earlier break is waiting ────────
describe("the R11 property — the break's cards always precede its sponsor", () => {
  type Op =
    | { op: "score"; what: "four" | "six" | "out" }
    | { op: "break"; innings: boolean; order: number }
    | { op: "undo" }
    | { op: "resend" }
    | { op: "tick"; dt: number }
    | { op: "due" };

  it("holds after EVERY step, both designs' over cards, both motion settings (seeded)", () => {
    const counts = { steps: 0, breaks: 0, undos: 0, sponsorsAired: 0, checksWithCardWaiting: 0 };
    const op: fc.Arbitrary<Op> = fc.oneof(
      { weight: 3, arbitrary: fc.record({ op: fc.constant("score" as const), what: fc.constantFrom("four" as const, "six" as const, "out" as const) }) },
      { weight: 3, arbitrary: fc.record({ op: fc.constant("break" as const), innings: fc.boolean(), order: fc.nat({ max: 5 }) }) },
      { weight: 1, arbitrary: fc.constant({ op: "undo" as const }) },
      { weight: 1, arbitrary: fc.constant({ op: "resend" as const }) },
      { weight: 3, arbitrary: fc.record({ op: fc.constant("tick" as const), dt: fc.integer({ min: 0, max: 6_000 }) }) },
      { weight: 4, arbitrary: fc.constant({ op: "due" as const }) },
    );
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.array(op, { minLength: 20, maxLength: 50 }), (reduced, oneBeat, ops) => {
        const foldMs = reduced ? 0 : F;
        const design = oneBeat ? CRICKET : LEGACY;
        // The model's ledger: each event's moments, and the break index of every break item it raised.
        type Ev = { seq: number; moments: OverlayMoment[]; over: number | null };
        const ledger: Ev[] = [];
        const breakOf = new Map<string, number>();
        let seq = 0;
        let overs = 0;
        let breakIndex = 0;
        let s: MomentQueueState = INITIAL;
        let now = 0;
        const live = () => ledger.flatMap((e) => e.moments);
        const lastOver = () => [...ledger].reverse().find((e) => e.over !== null)?.over ?? null;
        const read = () => readOf({ lastSeq: seq, lastClosedOver: lastOver() === null ? null : closed(lastOver()!) });
        const apply = (a: QueueAction) => {
          s = momentQueueReducer(s, a);
        };
        const deliver = (batch: OverlayMoment[]) => {
          apply({ type: "sync", live: live(), read: read(), now, foldMs, holdMs: H });
          if (batch.length > 0) apply({ type: "enqueue", moments: batch, now, foldMs, holdMs: H, breakOrder: design.breakOrder });
        };
        for (const o of ops) {
          if (o.op === "score") {
            seq++;
            const moments = slab(seq, o.what);
            ledger.push({ seq, moments, over: null });
            deliver(live());
          } else if (o.op === "break") {
            seq++;
            overs++;
            breakIndex++;
            const items = [...overCard(design, overs), ...(o.innings ? [inningsCard(seq)] : []), sp(seq, o.innings ? INNINGS_BREAK : OVER_END)];
            for (const m of items) breakOf.set(momentIdOf(m), breakIndex);
            // The batch in one of its orders (rotations and the reverse): the queue, not the arrival, decides.
            const r = o.order % items.length;
            const batch = o.order >= items.length ? [...items].reverse() : [...items.slice(r), ...items.slice(0, r)];
            ledger.push({ seq, moments: batch, over: overs });
            counts.breaks++;
            deliver([...ledger.slice(0, -1).flatMap((e) => e.moments), ...batch]);
          } else if (o.op === "undo") {
            const gone = ledger.pop();
            if (gone?.over !== null && gone?.over !== undefined) overs--;
            seq++; // the void is a new ledger seq
            counts.undos++;
            deliver(live());
          } else if (o.op === "resend") {
            deliver(live());
          } else if (o.op === "tick") {
            now += o.dt;
            apply({ type: "tick", now, foldMs, holdMs: H });
          } else if (s.deadline !== null) {
            now = Math.max(now, s.deadline);
            apply({ type: "tick", now, foldMs, holdMs: H });
          }
          counts.steps++;
          // THE INVARIANT: a sponsor on air, and no over or innings card of its own or an earlier break still waiting.
          if (s.current !== null && s.current.graphic === "sponsor" && s.phase !== "out") {
            const b = breakOf.get(momentIdOf(s.current))!;
            const waiting = s.queue.filter((m) => (m.graphic === "endOfOver" || m.graphic === "inningsCard") && (breakOf.get(momentIdOf(m)) ?? Infinity) <= b);
            expect(waiting.map(momentIdOf), `sponsor ${momentIdOf(s.current)} (break ${b}) aired ahead of its break's card`).toEqual([]);
            counts.sponsorsAired++;
          }
          if (s.queue.some((m) => m.graphic === "endOfOver" || m.graphic === "inningsCard")) counts.checksWithCardWaiting++;
        }
      }),
      { numRuns: 120, seed: 20261130 },
    );
    expect(counts.steps, "≥ 1 000 steps checked").toBeGreaterThanOrEqual(1_000);
    for (const [k, v] of Object.entries(counts)) expect(v, `the property reached no ${k}`).toBeGreaterThan(0);
  });

  it("no hold is counted twice by the drive (the recorder itself)", () => {
    const d = drive();
    enqueue(d, overCard(CRICKET, 1), 0, CRICKET.breakOrder);
    d.runOut(F, H);
    expect(holdCount(d, momentIdOf(overCard(CRICKET, 1)[0]!))).toBe(1);
  });
});
