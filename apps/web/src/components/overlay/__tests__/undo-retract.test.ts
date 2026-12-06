// Per-sport overlay T3 — R40, undo through the retract guard (Calls, R40 rules 1–9; plan Step 1a, blocks A–I).
//
// Every list is what the REAL producers return for the snapshot (`stageIncoming` → `momentsFor`, `endOfOverMoment`,
// `tossMoment`, `sponsorMoments`), and every read is `stageRead` over the SAME snapshot; a fallback snapshot is the
// loader's shape (`fellBackSnapshot`: the source's fields emptied AND named). Two producers do not exist until T5 — the
// innings card and the batter card — so they are FIXTURE moments shaped as T5's will be (innings: ledger-keyed;
// batter: `retractBy: "batterCard"`), listed only while the cricket source is known, and the batter card's POSITION is
// given (T3's `POSITION_OF.batterCard` answers null until T5 fills it; the plan: "its position given").
//
// Holds come from the exported constants; ids from `momentIdOf` over the producers' own moments. Every row is NAMED,
// carries its pair, and the file pins `checked === 70` (24 + 6 + 6 + 6 + 4 + 1 + 1 + 15 + 7) plus P1–P4.
//
// Single sport (cricket) except E4 (volleyball, whose `derived.setWon` the corner needs): the over, innings and batter
// cards are cricket's alone; the queue is sport-free, and the real-path file sweeps every sport.
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import type { OverlayLiveData, OverlaySource } from "@/components/public-site/live-score-data";
import type { OverlayClosedOver, OverlayCricketToss } from "@/lib/overlay-cricket";
import type { OverlayTennisToss } from "@/lib/overlay-toss";
import {
  BATTER_CARD_HOLD_MS,
  END_OF_OVER_HOLD_MS,
  INNINGS_CARD_HOLD_MS,
  OVER_CARD_HOLD_MS,
  endOfOverSeq,
} from "@/lib/overlay-end-of-over";
import {
  isProvenUndone,
  momentSource,
  nextBaselines,
  nextFaces,
  stageIncoming,
  stageRead,
  type MomentRead,
  type StageBaselines,
  type StageFaces,
} from "@/lib/overlay-incoming";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_RECENT_WINDOW, type RecentEvent } from "@/lib/overlay-recent-types";
import { SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import {
  planSponsors,
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STYLE_BY_TIER,
  sponsorMomentId,
  type BreakDecl,
  type SponsorAssignment,
  type SponsorCard,
  type SponsorPlan,
} from "@/lib/sponsor-plan";
import { INITIAL, faceKey, momentIdOf, type MomentQueueState } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { TWO_BEAT_OVER_DESIGN } from "./_two-beat-over-design";
import type { BreakItemKind, OnAirItem } from "../designs/types";
import { buildFrame } from "../core/build-frame";
import { BASE_MODEL, keyMsg } from "../designs/__tests__/_frame";
import { QueueDrive, holdCount } from "./_queue-drive";
import { fellBackSnapshot, snapshot } from "./_reads";
import { overlayTossOf } from "@/lib/overlay-toss";

const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const AT = "2026-11-30T10:00:00.000Z";
const msg = (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key);
const SIDES: [string, string] = ["HAW", "ROY"];
const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title", logoUrl: null, tier: "title", onStream: true };
const OVER_END: BreakDecl = { kind: "over_end", size: "minor" };
const INNINGS_BREAK: BreakDecl = { kind: "innings_break", size: "major" };

let checked = 0;
const row = () => checked++;
afterAll(() => {
  // Anti-vacuity: every named row ran (a filtered run fails here by design).
  expect(checked).toBe(70);
});

// ── designs ────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Design = { name: string; overCard: { holdMs: number; beats: 1 | 2 }; breakOrder: readonly BreakItemKind[]; draws: readonly OnAirItem["kind"][] };
/** Cricket's declared break (spec §6.4, I3, R7) — T6b's design declares this; it draws T5's cards too. */
const CRICKET: Design = {
  name: "cricket",
  overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
  breakOrder: ["over-card", "innings-card", "sponsor"],
  draws: ["moment", "toss", "over-card", "sponsor", "innings-card", "batter-card"],
};
const TWO_BEAT: Design = { name: "two-beat over card", overCard: TWO_BEAT_OVER_DESIGN.overCard, breakOrder: TWO_BEAT_OVER_DESIGN.breakOrder, draws: TWO_BEAT_OVER_DESIGN.draws };

// ── the world: one cricket snapshot's facts ────────────────────────────────────────────────────────────────────────────
const closed = (over: number, inningsIndex = 0, runs = 6): OverlayClosedOver => ({
  inningsIndex,
  over,
  runs,
  wickets: 0,
  score: `${over * 6}/0`,
  glyphs: [],
  batters: [],
});
type Ball = { boundary?: 4 | 6; wicketKind?: string; person?: string };
const ball = (seq: number, b: Ball = {}, rootSeq?: number): RecentEvent => ({
  seq,
  type: "cricket.ball",
  at: AT,
  payload: {
    ...(b.boundary === undefined ? {} : { boundary: b.boundary, runs: b.boundary }),
    ...(b.wicketKind === undefined ? {} : { wicketKind: b.wicketKind }),
    ...(b.person === undefined ? {} : { person: { name: b.person, masked: false } }),
  },
  ...(rootSeq === undefined ? {} : { rootSeq }),
});

interface W {
  lastSeq: number;
  window: RecentEvent[];
  closed: OverlayClosedOver | null;
  toss: OverlayCricketToss | null;
  scoringStarted: boolean;
  airings: { seq: number; d: BreakDecl }[];
  /** A plan to serve verbatim instead of `airings` (a real `planSponsors` answer, or a known null). */
  plan?: SponsorPlan;
  /** Seqs of the innings cards listed (T5's fixture: ledger-keyed). */
  innings: number[];
  /** T5's batter position (the plan: "its position given"); a card is listed for it from position 3. */
  batterPos: number | null;
  fellBack?: OverlaySource[];
  /** The panel's row seed: no `recent` at all (C5). */
  noRecent?: boolean;
  /** G1 (block J): the page's sport — `cricket` unless a row says otherwise — and tennis's wire toss (`null` = none taken).
   *  Both feed `stageRead` and `stageIncoming`, so a tennis row's read is built over the SAME snapshot as its list. */
  sportKey?: string;
  tennisToss?: OverlayTennisToss | null;
}
const BASE: W = { lastSeq: 20, window: [], closed: closed(2), toss: null, scoringStarted: true, airings: [], innings: [], batterPos: 2 };

const planOf = (w: W): SponsorPlan => {
  if (w.plan !== undefined) return w.plan;
  return {
    cards: [TITLE],
    airings: w.airings.map(({ seq, d }) => ({
      momentId: sponsorMomentId(seq, d.kind),
      seq,
      cardId: TITLE.id,
      style: SPONSOR_STYLE_BY_TIER[TITLE.tier], // T4: the card's tier's look
      holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size],
      breakKind: d.kind,
    })),
  };
};
function snapOf(w: W): OverlayLiveData {
  const base = snapshot({
    lastSeq: w.lastSeq,
    recent: w.window,
    lastClosedOver: w.closed,
    cricketToss: w.toss,
    ...(w.tennisToss === undefined ? {} : { tennisToss: w.tennisToss }),
    scoringStarted: w.scoringStarted,
    sponsorPlan: planOf(w),
  });
  const d = w.fellBack ? fellBackSnapshot(base, w.fellBack) : base;
  if (!w.noRecent) return d;
  const { recent: _absent, ...seed } = d;
  void _absent;
  return seed as OverlayLiveData;
}
const inningsCard = (seq: number): OverlayMoment => ({
  seq,
  kind: "inningsCard",
  graphic: "inningsCard",
  tone: "led",
  headline: "INNINGS",
  holdMs: INNINGS_CARD_HOLD_MS,
  source: "cricket",
});
const batterCard = (seq: number): OverlayMoment => ({
  seq,
  kind: "batterCard",
  graphic: "batterCard",
  tone: "led",
  headline: "NEW BATTER",
  holdMs: BATTER_CARD_HOLD_MS,
  retractBy: "batterCard",
  source: "cricket",
});
/** `stageRead` over the world's snapshot, with T5's batter position given while the cricket source is known. */
function readOfW(w: W): MomentRead {
  const r = stageRead(snapOf(w), w.sportKey ?? "cricket");
  return { ...r, positions: { ...r.positions, batterCard: r.known.cricket ? w.batterPos : null } };
}

// ── the page: the core's staging and the hook's dispatches, on the drive's clock ────────────────────────────────────────
class Page {
  readonly drive = new QueueDrive(INITIAL, 0);
  readonly lines: { at: number; kind: "start" | "end"; body: { momentId: string; cutShort?: boolean } }[] = [];
  private onAir: string | null = null;
  baselines: StageBaselines;
  faces: StageFaces;
  readonly states: MomentQueueState[] = [];
  readonly frameFaces: StageFaces[] = [];

  constructor(
    readonly design: Design,
    mount: W,
    private showMatchCard = false,
  ) {
    const d = snapOf(mount);
    const r = readOfW(mount);
    this.baselines = nextBaselines(null, d, r);
    this.faces = nextFaces(null, d, r);
    this.drive.onCommit = (s, now) => {
      const step = sponsorQueueLines(this.onAir, { current: s.current, phase: s.phase, cutShort: s.cutShort }, new Date(now).toISOString());
      this.onAir = step.onAir;
      for (const line of step.lines) {
        const [sig, ...rest] = line.split(" ");
        this.lines.push({ at: now, kind: sig === SIGNAL_SPONSOR_START ? "start" : "end", body: JSON.parse(rest.join(" ")) });
      }
      this.states.push(s);
      this.frameFaces.push(this.faces);
    };
    this.poll(mount);
  }

  listOf(w: W, r: MomentRead): OverlayMoment[] {
    const d = snapOf(w);
    const staged = stageIncoming({
      sportKey: w.sportKey ?? "cricket",
      recent: d.recent,
      lastClosedOver: d.lastClosedOver,
      toss: overlayTossOf(d),
      scoringStarted: d.scoringStarted === true,
      sponsorPlan: d.sponsorPlan ?? null,
      momentBaseline: this.baselines.moment,
      sponsorsAtMount: this.baselines.sponsorsAtMount,
      inningsBreaksAtMount: this.baselines.inningsBreaksAtMount,
      closedOverBaseline: this.baselines.closedOver,
      cricketLive: d.cricketLive,
      cricketInningsBreak: d.cricketInningsBreak,
      batterBaseline: this.baselines.batter,
      overCard: this.design.overCard,
      draws: this.design.draws,
      read: r,
      msg,
      sideShorts: SIDES,
      sideNames: SIDES,
      showMatchCard: this.showMatchCard,
      awaitingDelay: false,
      // Groups 1-2 (G3): a design with no break card and no outcome moment (the two-beat double, cricket), nothing decided.
      breakCards: [],
      outcomeMoments: [],
      decision: { outcome: null, decidedSeq: null, decidedType: null },
      departed: false,
    });
    // T5's two cards, listed while the cricket source is known and only by a design that DRAWS them (`stageIncoming`'s
    // own draws filter, applied the same way).
    const draws = this.design.draws;
    const fixtures = r.known.cricket
      ? [
          ...(draws.includes("innings-card") ? w.innings.map(inningsCard) : []),
          ...(draws.includes("batter-card") && w.batterPos !== null && w.batterPos >= 3 ? [batterCard(w.batterPos)] : []),
        ]
      : [];
    return [...staged, ...fixtures];
  }

  /** One presented read: the hook's `sync` then `enqueue`. */
  poll(w: W, opts: { showMatchCard?: boolean } = {}): OverlayMoment[] {
    if (opts.showMatchCard !== undefined) this.showMatchCard = opts.showMatchCard;
    const d = snapOf(w);
    const r = readOfW(w);
    this.baselines = nextBaselines(this.baselines, d, r);
    this.faces = nextFaces(this.faces, d, r);
    const list = this.listOf(w, r);
    const now = this.drive.now;
    this.drive.step({ type: "sync", live: list, read: r, now, foldMs: F, holdMs: H });
    if (list.length > 0) this.drive.step({ type: "enqueue", moments: list, now, foldMs: F, holdMs: H, breakOrder: this.design.breakOrder });
    return list;
  }
  wait(ms: number): void {
    this.drive.runUntil(this.drive.now + ms, F, H);
  }
  runOut(): void {
    this.drive.runOut(F, H);
  }
  get s(): MomentQueueState {
    return this.drive.state;
  }
  holds(id: string): number {
    return holdCount(this.drive, id);
  }
  holdsAfter(id: string, mark: number): number {
    return this.drive.holds.slice(mark).filter((h) => h === id).length;
  }
  queued(id: string): boolean {
    return this.s.queue.some((m) => momentIdOf(m) === id);
  }
  currentId(): string | null {
    return this.s.current === null ? null : momentIdOf(this.s.current);
  }
  startsFor(id: string) {
    return this.lines.filter((l) => l.kind === "start" && l.body.momentId === id);
  }
  endsFor(id: string) {
    return this.lines.filter((l) => l.kind === "end" && l.body.momentId === id);
  }
}

// ── the six kinds T3 queues (block A, B) ───────────────────────────────────────────────────────────────────────────────
const S = 30;
interface Kind {
  name: string;
  design: Design;
  /** The item's ids (the bug's over card has two beats). */
  ids: string[];
  redoIds: string[];
  /** Its full hold per beat, from the constants. */
  hold: number;
  add(w: W): W;
  undo(w: W): W;
  redo(w: W): W;
}
const overIds = (design: Design, over = 3, innings = 0): string[] => {
  const seq = endOfOverSeq(closed(over, innings));
  return design.overCard.beats === 2 ? [`${seq}:endOfOver`, `${seq}:endOfOver.bis`] : [`${seq}:endOfOver`];
};
const KINDS: Kind[] = [
  {
    name: "score slab",
    design: CRICKET,
    ids: [`${S}:ball`, `${S}:ball.bis`],
    redoIds: [`${S + 2}:ball`, `${S + 2}:ball.bis`],
    hold: H,
    add: (w) => ({ ...w, lastSeq: S, window: [...w.window, ball(S, { boundary: 4 })] }),
    undo: (w) => ({ ...w, lastSeq: S + 1, window: w.window.filter((e) => e.seq !== S) }),
    redo: (w) => ({ ...w, lastSeq: S + 2, window: [...w.window, ball(S + 2, { boundary: 4 })] }),
  },
  {
    name: "cricket over card (one beat)",
    design: CRICKET,
    ids: overIds(CRICKET),
    redoIds: overIds(CRICKET),
    hold: OVER_CARD_HOLD_MS,
    add: (w) => ({ ...w, lastSeq: S, closed: closed(3) }),
    undo: (w) => ({ ...w, lastSeq: S + 1, closed: closed(2) }),
    redo: (w) => ({ ...w, lastSeq: S + 2, closed: closed(3) }),
  },
  {
    name: "the bug's over card (two beats)",
    design: TWO_BEAT,
    ids: overIds(TWO_BEAT),
    redoIds: overIds(TWO_BEAT),
    hold: END_OF_OVER_HOLD_MS,
    add: (w) => ({ ...w, lastSeq: S, closed: closed(3) }),
    undo: (w) => ({ ...w, lastSeq: S + 1, closed: closed(2) }),
    redo: (w) => ({ ...w, lastSeq: S + 2, closed: closed(3) }),
  },
  {
    name: "break sponsor",
    design: CRICKET,
    ids: [sponsorMomentId(S, OVER_END.kind)],
    redoIds: [sponsorMomentId(S + 2, OVER_END.kind)],
    hold: SPONSOR_HOLD_MS_BY_SIZE.minor,
    add: (w) => ({ ...w, lastSeq: S, airings: [...w.airings, { seq: S, d: OVER_END }] }),
    undo: (w) => ({ ...w, lastSeq: S + 1, airings: w.airings.filter((a) => a.seq !== S) }),
    redo: (w) => ({ ...w, lastSeq: S + 2, airings: [...w.airings, { seq: S + 2, d: OVER_END }] }),
  },
  {
    name: "innings card",
    design: CRICKET,
    ids: [`${S}:inningsCard`],
    redoIds: [`${S + 2}:inningsCard`],
    hold: INNINGS_CARD_HOLD_MS,
    add: (w) => ({ ...w, lastSeq: S, innings: [...w.innings, S] }),
    undo: (w) => ({ ...w, lastSeq: S + 1, innings: w.innings.filter((s) => s !== S) }),
    redo: (w) => ({ ...w, lastSeq: S + 2, innings: [...w.innings, S + 2] }),
  },
  {
    name: "batter card",
    design: CRICKET,
    ids: ["3:batterCard"],
    redoIds: ["3:batterCard"],
    hold: BATTER_CARD_HOLD_MS,
    add: (w) => ({ ...w, lastSeq: S, batterPos: 3 }),
    undo: (w) => ({ ...w, lastSeq: S + 1, batterPos: 2 }),
    redo: (w) => ({ ...w, lastSeq: S + 2, batterPos: 3 }),
  },
];
const isPositional = (k: Kind) => k.ids[0]!.includes("endOfOver") || k.ids[0]!.includes("batterCard");

describe("A — four rows × the six kinds T3 queues (counted 24)", () => {
  for (const k of KINDS) {
    it(`A1 ${k.name}: queued → dropped by an undo while it waits behind a showing break card; pair: no undo → it airs`, () => {
      // The blocker: an earlier ledger-keyed break card, listed throughout, holding while the item waits — an innings
      // card for a design that draws one, else (a design with none) an earlier break's sponsor.
      const innings = k.design.draws.includes("innings-card");
      const mount: W = innings ? { ...BASE, innings: [5] } : { ...BASE, lastSeq: 25, airings: [{ seq: 25, d: OVER_END }] };
      const blocker = innings ? "5:inningsCard" : sponsorMomentId(25, OVER_END.kind);
      for (const undo of [true, false]) {
        const p = new Page(k.design, BASE);
        p.poll(mount);
        p.wait(F);
        expect(p.currentId(), "premise: the blocker shows").toBe(blocker);
        const w1 = k.add(mount);
        p.poll(w1);
        expect(p.queued(k.ids[0]!), "premise: the item waits").toBe(true);
        if (undo) p.poll(k.undo(w1));
        p.runOut();
        for (const id of k.ids) expect(p.holds(id), `${id} (undo ${undo})`).toBe(undo ? 0 : 1);
        if (k.name === "break sponsor") expect(p.startsFor(k.ids[0]!).length, "a dropped card logs no start").toBe(undo ? 0 : 1);
      }
      row();
    });

    it(`A2 ${k.name}: on air → pulled (out at now + F, gone at + F); pair: no undo → the full hold`, () => {
      // Undo while it holds.
      const p = new Page(k.design, BASE);
      const w1 = k.add(BASE);
      p.poll(w1);
      p.wait(F);
      expect([p.currentId(), p.s.phase], "premise: holding").toEqual([k.ids[0], "hold"]);
      const at = p.drive.now + 100;
      p.drive.now = at;
      p.poll(k.undo(w1));
      expect([p.s.phase, p.s.deadline]).toEqual(["out", at + F]);
      p.wait(F);
      expect(p.currentId() === k.ids[0], "gone at + F").toBe(false);
      for (const id of k.ids.slice(1)) expect(p.holds(id), `${id} never airs`).toBe(0);
      if (k.name === "break sponsor") {
        expect(p.s.cutShort).toContain(k.ids[0]);
        expect(p.endsFor(k.ids[0]!).map((l) => l.body.cutShort)).toEqual([true]);
      }
      // Pair: no undo — the full hold, each beat.
      const q = new Page(k.design, BASE);
      q.poll(k.add(BASE));
      q.runOut();
      for (const id of k.ids) {
        const a = q.drive.airings.find((x) => x.id === id)!;
        expect(a.outAt! - a.holdAt!, `${id} full hold`).toBe(k.hold);
      }
      if (k.name === "break sponsor") expect(q.endsFor(k.ids[0]!).map((l) => l.body.cutShort)).toEqual([false]);
      row();
    });

    it(`A3 ${k.name}: finished → never replayed (P17); pair: a new one of the same kind airs once`, () => {
      const p = new Page(k.design, k.name.includes("over card") ? { ...BASE, closed: closed(1), lastSeq: 10 } : BASE);
      let w: W = k.name.includes("over card") ? { ...BASE, closed: closed(1), lastSeq: 10 } : BASE;
      if (k.name === "score slab") {
        // (a) The FOUR airs; eight more events slide it out of the window; the newest is undone and it is back.
        w = k.add(w);
        p.poll(w);
        p.runOut();
        const later = Array.from({ length: 8 }, (_, i) => ball(S + 1 + i));
        w = { ...w, lastSeq: S + 8, window: [...w.window.filter((e) => e.seq > 0), ...later].slice(-8) };
        expect(w.window.some((e) => e.seq === S), "premise: aged out").toBe(false);
        p.poll(w);
        w = { ...w, lastSeq: S + 9, window: [ball(S, { boundary: 4 }), ...later.slice(0, 7)] };
        p.poll(w);
        expect(p.queued(k.ids[0]!) || p.currentId() === k.ids[0], "not queued again").toBe(false);
        p.runOut();
        for (const id of k.ids) expect(p.holds(id)).toBe(1);
        // Pair: a new FOUR at a new seq.
        p.poll({ ...w, lastSeq: S + 10, window: [...w.window, ball(S + 10, { boundary: 4 })] });
        p.runOut();
        expect(p.holds(`${S + 10}:ball`)).toBe(1);
      } else if (isPositional(k) && k.name.includes("over card")) {
        // (b) Over 2's card airs, then over 3's; over 3's closing ball is undone: over 2's card is re-derived.
        w = { ...w, lastSeq: 20, closed: closed(2) };
        p.poll(w);
        p.runOut();
        w = k.add(w);
        p.poll(w);
        p.runOut();
        const mark = p.drive.holds.length;
        w = k.undo(w);
        const list = p.poll(w);
        expect(list.map(momentIdOf), "premise: over 2's card is listed again").toEqual(overIds(k.design, 2));
        p.runOut();
        for (const id of overIds(k.design, 2)) expect(p.holdsAfter(id, mark), `${id} not re-aired`).toBe(0);
        // Pair: over 3 re-closes — its card airs once more.
        p.poll(k.redo(w));
        p.runOut();
        for (const id of k.ids) expect(p.holdsAfter(id, mark), id).toBe(1);
      } else if (k.name === "batter card") {
        // (c) Batter 3's card airs (wicket 1), then batter 4's (wicket 2); wicket 2 is undone: batter 3's is re-derived.
        w = { ...w, lastSeq: S, batterPos: 3 };
        p.poll(w);
        p.runOut();
        w = { ...w, lastSeq: S + 1, batterPos: 4 };
        p.poll(w);
        p.runOut();
        const mark = p.drive.holds.length;
        w = { ...w, lastSeq: S + 2, batterPos: 3 };
        expect(p.poll(w).map(momentIdOf)).toEqual(["3:batterCard"]);
        p.runOut();
        expect(p.holdsAfter("3:batterCard", mark), "not re-aired").toBe(0);
        // Pair: wicket 2 re-recorded — batter 4's card airs once more.
        p.poll({ ...w, lastSeq: S + 3, batterPos: 4 });
        p.runOut();
        expect(p.holdsAfter("4:batterCard", mark)).toBe(1);
      } else if (k.name === "innings card") {
        // The innings card airs; innings 2's first ball takes it off the read; that ball is undone and it is back.
        w = k.add(w);
        p.poll(w);
        p.runOut();
        w = { ...w, lastSeq: S + 1, innings: [] };
        p.poll(w);
        w = { ...w, lastSeq: S + 2, innings: [S] };
        p.poll(w);
        p.runOut();
        expect(p.holds(k.ids[0]!), "the break's seq unchanged: not re-aired").toBe(1);
        p.poll({ ...w, lastSeq: S + 3, innings: [S, S + 3] });
        p.runOut();
        expect(p.holds(`${S + 3}:inningsCard`)).toBe(1);
      } else {
        // The sponsor airs; its break is undone; a read carries it again.
        w = k.add(w);
        p.poll(w);
        p.runOut();
        w = k.undo(w);
        p.poll(w);
        p.poll({ ...w, lastSeq: S + 2, airings: [{ seq: S, d: OVER_END }] });
        p.runOut();
        expect(p.holds(k.ids[0]!), "never re-aired").toBe(1);
        expect(p.startsFor(k.ids[0]!)).toHaveLength(1);
        p.poll({ ...w, lastSeq: S + 3, airings: [{ seq: S + 3, d: OVER_END }] });
        p.runOut();
        expect(p.holds(sponsorMomentId(S + 3, OVER_END.kind))).toBe(1);
      }
      row();
    });

    it(`A4 ${k.name}: undo, then redo → each enters hold exactly once after the redo; pair: undo and redo in ONE read`, () => {
      const p = new Page(k.design, BASE);
      const w1 = k.add(BASE);
      p.poll(w1);
      p.runOut();
      const w2 = k.undo(w1);
      p.poll(w2);
      const mark = p.drive.holds.length;
      p.poll(k.redo(w2));
      p.runOut();
      for (const id of k.redoIds) expect(p.holdsAfter(id, mark), `${id} after the redo`).toBe(1);
      if (!isPositional(k)) for (const id of k.ids) expect(p.holds(id), `${id} (the undone seq) never again`).toBe(1);
      // Pair: undo and redo inside ONE read (the rejoin carve-out, r8-m9).
      const q = new Page(k.design, BASE);
      q.poll(w1);
      q.runOut();
      const qMark = q.drive.holds.length;
      q.poll(k.redo(w2));
      q.runOut();
      for (const id of k.redoIds) expect(q.holdsAfter(id, qMark), `${id} (one read)`).toBe(isPositional(k) ? 0 : 1);
      if (k.name.includes("over card")) {
        // Its sponsor half: the over and its break undone and redone in one read — the redo's sponsor airs ALONE.
        const r = new Page(k.design, BASE);
        const withBreak = { ...k.add(BASE), airings: [{ seq: S, d: OVER_END }] };
        r.poll(withBreak);
        r.runOut();
        const rMark = r.drive.holds.length;
        r.poll({ ...k.redo(withBreak), airings: [{ seq: S + 2, d: OVER_END }] });
        r.runOut();
        expect(r.drive.holds.slice(rMark)).toEqual([sponsorMomentId(S + 2, OVER_END.kind)]);
      }
      row();
    });
  }
});

describe("B — out of order (r7-I3): the activity Void of the raising event while a newer event survives (counted 6)", () => {
  // Over 3 closes at 40 with its break; a wide at 41 (no moment); then the Void of 40 (at 42); a legal ball re-closes at 43.
  const V = 40;
  for (const k of KINDS) {
    it(`B ${k.name}: retracted or pulled, and its redo airs exactly once; pair: the void of the NEWER event → nothing again`, () => {
      const raise = (w: W, seq: number): W => {
        if (k.name === "score slab") return { ...w, lastSeq: seq, window: [...w.window, ball(seq, { boundary: 4 })] };
        if (k.name.includes("over card")) return { ...w, lastSeq: seq, closed: closed(3), airings: [...w.airings, { seq, d: OVER_END }] };
        if (k.name === "break sponsor") return { ...w, lastSeq: seq, airings: [...w.airings, { seq, d: OVER_END }] };
        if (k.name === "innings card") return { ...w, lastSeq: seq, innings: [...w.innings, seq] };
        return { ...w, lastSeq: seq, batterPos: 3 };
      };
      const voidOf = (w: W, seq: number): W => {
        if (k.name === "score slab") return { ...w, lastSeq: 42, window: w.window.filter((e) => e.seq !== seq) };
        if (k.name.includes("over card")) return { ...w, lastSeq: 42, closed: closed(2), airings: w.airings.filter((a) => a.seq !== seq) };
        if (k.name === "break sponsor") return { ...w, lastSeq: 42, airings: w.airings.filter((a) => a.seq !== seq) };
        if (k.name === "innings card") return { ...w, lastSeq: 42, innings: w.innings.filter((s) => s !== seq) };
        return { ...w, lastSeq: 42, batterPos: 2 };
      };
      const firstId = k.name === "score slab" ? `${V}:ball` : k.name.includes("over card") ? k.ids[0]! : k.name === "break sponsor" ? sponsorMomentId(V, OVER_END.kind) : k.name === "innings card" ? `${V}:inningsCard` : "3:batterCard";
      const redoId = k.name === "score slab" ? "43:ball" : k.name.includes("over card") ? k.ids[0]! : k.name === "break sponsor" ? sponsorMomentId(43, OVER_END.kind) : k.name === "innings card" ? "43:inningsCard" : "3:batterCard";

      const p = new Page(k.design, BASE);
      let w = raise(BASE, V);
      p.poll(w);
      p.runOut();
      w = { ...w, lastSeq: 41, window: [...w.window, ball(41)] };
      p.poll(w);
      const mark = p.drive.holds.length;
      w = voidOf(w, V);
      p.poll(w);
      p.runOut();
      w = raise(w, 43);
      p.poll(w);
      p.runOut();
      expect(p.holdsAfter(redoId, mark), `${redoId} after the redo`).toBe(1);
      if (redoId !== firstId) expect(p.holds(firstId), `${firstId} never again`).toBe(1);
      if (k.name.includes("over card")) {
        expect(p.holds(sponsorMomentId(V, OVER_END.kind)), "the voided break's sponsor never again").toBe(1);
        expect(p.holdsAfter(sponsorMomentId(43, OVER_END.kind), mark), "the redo's sponsor, once, after the card").toBe(1);
        const order = p.drive.holds.slice(mark);
        expect(order.indexOf(sponsorMomentId(43, OVER_END.kind))).toBeGreaterThan(order.indexOf(k.ids[0]!));
      }
      // Pair: the void of the WIDE (41) instead — nothing retracted, nothing holds again.
      const q = new Page(k.design, BASE);
      let v = raise(BASE, V);
      q.poll(v);
      q.runOut();
      v = { ...v, lastSeq: 41, window: [...v.window, ball(41)] };
      q.poll(v);
      const qMark = q.drive.holds.length;
      q.poll({ ...v, lastSeq: 42, window: v.window.filter((e) => e.seq !== 41) });
      q.runOut();
      expect(q.drive.holds.slice(qMark), "nothing holds again").toEqual([]);
      row();
    });
  }
});

describe("C — a source that fell back pulls nothing (rules 3–4), counted 6", () => {
  /** An OUT holding at 30, a FOUR queued at 31, over 3's card and its sponsor (29) seen. */
  function setup(design: Design = CRICKET) {
    const p = new Page(design, BASE);
    let w: W = { ...BASE, lastSeq: 29, closed: closed(3), airings: [{ seq: 29, d: OVER_END }] };
    p.poll(w);
    p.runOut();
    w = { ...w, lastSeq: 31, window: [ball(30, { wicketKind: "bowled" }), ball(31, { boundary: 4 })] };
    p.poll(w);
    p.wait(F);
    expect([p.currentId(), p.s.phase], "premise: the OUT holds").toEqual(["30:ball", "hold"]);
    expect(p.queued("31:ball"), "premise: the FOUR waits").toBe(true);
    return { p, w };
  }

  it("C1 fold: the loader's UNFOLDED snapshot → sync returns the SAME state; a plan on it stages no sponsor until a known read", () => {
    const { p, w } = setup();
    const fell: W = { ...w, lastSeq: 32, fellBack: ["fold"], airings: [...w.airings, { seq: 32, d: OVER_END }] };
    const before = p.s;
    const list = p.poll(fell);
    expect(list, "nothing staged: the plan is unknown on a fold fallback").toEqual([]);
    expect(p.s, "the same state object").toBe(before);
    p.poll({ ...fell, fellBack: undefined, window: [...w.window, ball(32)] });
    p.runOut();
    expect(p.holds(sponsorMomentId(32, OVER_END.kind)), "the known read airs it once").toBe(1);
    expect(p.holds("30:ball")).toBe(1);
    // Pair: the same absence on a KNOWN read — the OUT pulled, the FOUR dropped.
    const { p: q, w: v } = setup();
    q.poll({ ...v, lastSeq: 32, window: [] });
    expect(q.s.phase).toBe("out");
    expect(q.queued("31:ball")).toBe(false);
    row();
  });

  it("C2 window: fellBack window, recent [] → the OUT keeps its hold, the FOUR stays queued; recovery airs the hidden SIX once", () => {
    const { p, w } = setup();
    const deadline = p.s.deadline;
    p.poll({ ...w, lastSeq: 32, window: [], fellBack: ["window"] });
    expect([p.s.phase, p.s.deadline]).toEqual(["hold", deadline]);
    expect(p.queued("31:ball")).toBe(true);
    p.poll({ ...w, lastSeq: 32, window: [...w.window, ball(32, { boundary: 6 })] });
    p.runOut();
    for (const id of ["30:ball", "31:ball", "32:ball"]) expect(p.holds(id), id).toBe(1);
    // Pair: the same empty window on a KNOWN read — pulled and dropped.
    const { p: q, w: v } = setup();
    q.poll({ ...v, lastSeq: 32, window: [] });
    expect(q.s.phase).toBe("out");
    expect(q.queued("31:ball")).toBe(false);
    row();
  });

  it("C3 cricket: fellBack cricket, its fields emptied → the over card on air keeps its hold and stays seen", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: 30, closed: closed(3) };
    p.poll(w);
    p.wait(F);
    const id = overIds(CRICKET)[0]!;
    expect([p.currentId(), p.s.phase]).toEqual([id, "hold"]);
    const deadline = p.s.deadline;
    p.poll({ ...w, lastSeq: 31, fellBack: ["cricket"] });
    expect([p.s.phase, p.s.deadline]).toEqual(["hold", deadline]);
    expect(p.s.seen).toContain(id);
    p.poll({ ...w, lastSeq: 32 });
    p.runOut();
    expect(p.holds(id)).toBe(1);
    // Pair: the card absent on a KNOWN cricket read (no closed over: position null) — pulled, still seen.
    const q = new Page(CRICKET, BASE);
    q.poll(w);
    q.wait(F);
    q.poll({ ...w, lastSeq: 31, closed: null });
    expect(q.s.phase).toBe("out");
    expect(q.s.seen).toContain(id);
    row();
  });

  it("C4 plan: kept, VISIBLE and logged across a plan fallback; inverse pairs: a real undo and rotation off still pull", () => {
    const sid = sponsorMomentId(S, OVER_END.kind);
    const onAir = () => {
      const p = new Page(CRICKET, BASE);
      const w: W = { ...BASE, lastSeq: S, airings: [{ seq: S, d: OVER_END }] };
      p.poll(w);
      p.wait(F);
      expect([p.currentId(), p.s.phase], "premise: the card holds").toEqual([sid, "hold"]);
      return { p, w };
    };
    const frameOf = (s: MomentQueueState, faces: StageFaces) =>
      buildFrame({
        sportKey: "cricket",
        live: snapshot(),
        model: BASE_MODEL,
        tick: [false, false],
        decision: { scene: null, card: null },
        showMatchCard: false,
        moment: s.current,
        phase: s.phase,
        faces,
        slateMeta: null,
        sinceMountMs: 60_000,
        matchElapsed: null,
        clock: { label: null, reading: null },
        reducedMotion: false,
        msg: keyMsg,
      });

    const { p, w } = onAir();
    const from = p.states.length;
    p.poll({ ...w, lastSeq: S + 1, fellBack: ["plan"] });
    p.runOut();
    expect(p.s.cutShort, "no cutShort").toEqual([]);
    const a = p.drive.airings.find((x) => x.id === sid)!;
    expect(a.outAt! - a.holdAt!, "its natural hold").toBe(SPONSOR_HOLD_MS_BY_SIZE.minor);
    // Visible on every frame until `out`, drawn from the faces the core holds.
    let frames = 0;
    for (let i = from; i < p.states.length; i++) {
      const s = p.states[i]!;
      if (s.current === null || momentIdOf(s.current) !== sid || s.phase === "out") continue;
      const onAirItem = frameOf(s, p.frameFaces[i]!).onAir;
      expect(onAirItem && onAirItem.kind === "sponsor" ? onAirItem.card.id : null, `frame ${i}`).toBe(TITLE.id);
      frames++;
    }
    expect(frames, "frames checked").toBeGreaterThan(0);
    expect(p.startsFor(sid)).toHaveLength(1);
    expect(p.endsFor(sid).map((l) => l.body.cutShort)).toEqual([false]);

    // Inverse pair: the break undone on a KNOWN plan lacking the card — out at now + F, END cutShort, nothing drawn after.
    for (const plan of [{ cards: [TITLE], airings: [] } as SponsorPlan, null]) {
      const { p: q, w: v } = onAir();
      const at = q.drive.now;
      q.poll({ ...v, lastSeq: S + 1, airings: [], plan });
      expect([q.s.phase, q.s.deadline]).toEqual(["out", at + F]);
      q.runOut();
      expect(q.endsFor(sid).map((l) => l.body.cutShort), plan === null ? "rotation off" : "undone").toEqual([true]);
      expect(frameOf(q.s, q.faces).onAir, "nothing drawn after the fold").toBeNull();
    }
    row();
  });

  it("C5 the panel's row seed (recent absent) → treated as C2", () => {
    const { p, w } = setup();
    const deadline = p.s.deadline;
    p.poll({ ...w, lastSeq: 32, noRecent: true });
    expect([p.s.phase, p.s.deadline]).toEqual(["hold", deadline]);
    expect(p.queued("31:ball")).toBe(true);
    // Pair: an empty window on a KNOWN read.
    const { p: q, w: v } = setup();
    q.poll({ ...v, lastSeq: 32, window: [] });
    expect(q.queued("31:ball")).toBe(false);
    row();
  });

  it("C6 a QUEUED item voided on its own source's fallback is kept, holds once; pair: the void on a known read drops it", () => {
    const { p, w } = setup();
    // The FOUR's event voided on the window-fallback read: the list cannot show it (accepted, rule 3).
    p.poll({ ...w, lastSeq: 32, window: [], fellBack: ["window"] });
    p.runOut();
    expect(p.holds("31:ball"), "promoted and held exactly once").toBe(1);
    const mark = p.drive.holds.length;
    p.poll({ ...w, lastSeq: 33, window: [w.window[0]!] });
    p.runOut();
    expect(p.drive.holds.slice(mark), "the next known read replays nothing").toEqual([]);
    const { p: q, w: v } = setup();
    q.poll({ ...v, lastSeq: 32, window: [v.window[0]!] });
    q.runOut();
    expect(q.holds("31:ball")).toBe(0);
    row();
  });
});

describe("D — known absences that are not undos (counted 6)", () => {
  const TOSS: OverlayCricketToss = { wonBySide: 0, elected: "bat" };
  const PRE: W = { ...BASE, lastSeq: 2, closed: null, scoringStarted: false, toss: TOSS, batterPos: null };

  it("D1 the toss hidden by a match card, then the card gone → not re-aired (rule 8)", () => {
    const p = new Page(CRICKET, { ...PRE, toss: null, lastSeq: 1 });
    p.poll(PRE);
    p.runOut();
    expect(p.holds("0:toss"), "premise: it aired").toBe(1);
    p.poll({ ...PRE, lastSeq: 3 }, { showMatchCard: true });
    p.poll({ ...PRE, lastSeq: 4 }, { showMatchCard: false });
    p.runOut();
    expect(p.holds("0:toss")).toBe(1);
    row();
  });

  it("D2 (D1's pair) the toss event undone → retracted (TOSS_ABSENT), and a re-recorded toss airs once", () => {
    const p = new Page(CRICKET, { ...PRE, toss: null, lastSeq: 1 });
    p.poll(PRE);
    p.runOut();
    p.poll({ ...PRE, lastSeq: 3, toss: null });
    expect(p.s.seen).not.toContain("0:toss");
    p.poll({ ...PRE, lastSeq: 4 });
    p.runOut();
    expect(p.holds("0:toss")).toBe(2);
    row();
  });

  it("D3 rotation off (a known null plan) while a card is on air → pulled, cutShort, kept seen; the plan back → never re-aired", () => {
    const sid = sponsorMomentId(S, OVER_END.kind);
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, airings: [{ seq: S, d: OVER_END }] };
    p.poll(w);
    p.wait(F);
    p.poll({ ...w, lastSeq: S + 1, plan: null });
    expect(p.s.phase).toBe("out");
    expect(p.s.cutShort).toContain(sid);
    p.runOut();
    p.poll({ ...w, lastSeq: S + 2 });
    p.runOut();
    expect(p.holds(sid)).toBe(1);
    row();
  });

  it("D4 the over card at an innings break (position null) stays seen; innings 2's first ball undone → not re-aired; pair: innings 1's last ball undone → re-airs once", () => {
    const id = overIds(CRICKET, 20)[0]!;
    const run = (undoLast: boolean) => {
      const p = new Page(CRICKET, BASE);
      let w: W = { ...BASE, lastSeq: 120, closed: closed(20) };
      p.poll(w);
      p.runOut();
      w = { ...w, lastSeq: 121, closed: null }; // the innings break: no over closed in innings 2
      p.poll(w);
      expect(p.s.seen, "kept seen: position null proves nothing").toContain(id);
      if (undoLast) {
        p.poll({ ...w, lastSeq: 122, closed: closed(19) }); // innings 1's last ball undone
        p.poll({ ...w, lastSeq: 123, closed: closed(20) }); // re-bowled
      } else {
        p.poll({ ...w, lastSeq: 122 }); // innings 2's first ball
        p.poll({ ...w, lastSeq: 123, closed: closed(20) }); // ... undone: innings 1's last over re-derived
      }
      p.runOut();
      return p.holds(id);
    };
    expect(run(false), "not re-aired").toBe(1);
    expect(run(true), "the pair: re-airs once").toBe(2);
    row();
  });

  it("D5 a derived break vanishing (Calls row 28): the over's position falls, its sponsor leaves the plan; the re-close airs each once", () => {
    const card = overIds(CRICKET)[0]!;
    const p = new Page(CRICKET, BASE);
    let w: W = { ...BASE, lastSeq: 40, closed: closed(3), airings: [{ seq: 40, d: OVER_END }] };
    p.poll(w);
    p.wait(F);
    expect(p.queued(sponsorMomentId(40, OVER_END.kind)), "premise: the sponsor waits behind the card").toBe(true);
    w = { ...w, lastSeq: 41, closed: closed(2), airings: [] }; // the activity Void of ball 38
    p.poll(w);
    expect(p.s.phase).toBe("out");
    expect(p.s.seen).not.toContain(card);
    expect(p.s.seen).toContain(sponsorMomentId(40, OVER_END.kind));
    p.runOut();
    const mark = p.drive.holds.length;
    p.poll({ ...w, lastSeq: 42, closed: closed(3), airings: [{ seq: 42, d: OVER_END }] });
    p.runOut();
    expect(p.drive.holds.slice(mark)).toEqual([card, sponsorMomentId(42, OVER_END.kind)]);
    expect(p.holds(sponsorMomentId(40, OVER_END.kind))).toBe(0);
    row();
  });

  it("D6 sponsors switched off mid-card (no card offered), then on → pulled, cutShort, kept seen, never re-aired", () => {
    const sid = sponsorMomentId(S, OVER_END.kind);
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, airings: [{ seq: S, d: OVER_END }] };
    p.poll(w);
    p.wait(F);
    p.poll({ ...w, lastSeq: S + 1, plan: { cards: [], airings: [] } });
    expect(p.s.cutShort).toContain(sid);
    p.runOut();
    p.poll({ ...w, lastSeq: S + 2 });
    p.runOut();
    expect(p.holds(sid)).toBe(1);
    expect(p.s.seen).toContain(sid);
    row();
  });
});

// ── J — the TENNIS toss (groups 1-2, G1; P21/P26), counted 7 ───────────────────────────────────────────────────────────
// The toss is generic now: its position is `tossPositionOf(sportKey, overlayTossOf(d))` and its source the sport's own
// (`tossSourceOf`: tennis's is the FOLD). Every read is `stageRead(d, "tennis")` over the same snapshot as the list (the
// Page's own `readOfW`), never a literal; the design is the two-beat double, which draws a toss (C13: until G5b it airs tennis's).
describe("J — the tennis toss, through the retract guard (counted 7)", () => {
  const TOSS: OverlayTennisToss = { servesFirstSide: 1 };
  /** Before the toss: tennis, the pre-match page. */
  const NONE: W = { ...BASE, sportKey: "tennis", lastSeq: 1, closed: null, scoringStarted: false, tennisToss: null, batterPos: null };
  /** The toss taken, no point played. */
  const PRE: W = { ...NONE, lastSeq: 2, tennisToss: TOSS };
  const CHANGEOVER: BreakDecl = { kind: "changeover", size: "minor" };
  /** A showing break sponsor the toss can queue behind (the two-beat double draws no break card; the sponsor is its blocker, A1). */
  const BLOCKED: W = { ...PRE, lastSeq: 25, airings: [{ seq: 25, d: CHANGEOVER }] };
  const blocker = sponsorMomentId(25, CHANGEOVER.kind);
  /** A page mounted before the toss that has aired it once. */
  function aired(): Page {
    const p = new Page(TWO_BEAT, NONE);
    p.poll(PRE);
    p.runOut();
    expect(p.holds("0:toss"), "premise: the toss aired once").toBe(1);
    return p;
  }
  /** A page with the toss QUEUED behind a showing blocker. */
  function queuedBehind(): Page {
    const p = new Page(TWO_BEAT, NONE);
    p.poll({ ...BLOCKED, tennisToss: null });
    p.wait(F);
    expect(p.currentId(), "premise: the blocker shows").toBe(blocker);
    p.poll(BLOCKED);
    expect(p.queued("0:toss"), "premise: the toss waits behind it").toBe(true);
    return p;
  }

  it("J1 the toss aired, then a match card is up (it leaves the list, position 0), then the card goes → not re-aired; pair: position is 0, not TOSS_ABSENT", () => {
    const p = aired();
    const up = { ...PRE, lastSeq: 3 };
    expect(readOfW(up).positions.toss, "the toss stands: position 0 — never TOSS_ABSENT, so never forgotten").toBe(0);
    p.poll(up, { showMatchCard: true });
    p.poll({ ...PRE, lastSeq: 4 }, { showMatchCard: false });
    p.runOut();
    expect(p.s.seen).toContain("0:toss");
    expect(p.holds("0:toss")).toBe(1);
    row();
  });

  it("J2 the toss aired, then a point (scoringStarted) → never re-aired", () => {
    const p = aired();
    const played = { ...PRE, lastSeq: 3, scoringStarted: true };
    p.poll(played);
    p.poll({ ...played, lastSeq: 4 });
    p.runOut();
    expect(p.holds("0:toss")).toBe(1);
    expect(p.s.seen, "kept seen: play started, the toss did not go away").toContain("0:toss");
    row();
  });

  it("J3 the toss voided while QUEUED → dropped and forgotten; re-recorded → airs once", () => {
    const p = queuedBehind();
    p.poll({ ...BLOCKED, lastSeq: 26, tennisToss: null });
    expect(p.queued("0:toss"), "dropped").toBe(false);
    p.runOut();
    expect(p.holds("0:toss"), "never aired").toBe(0);
    expect(p.s.seen, "forgotten").not.toContain("0:toss");
    p.poll({ ...BLOCKED, lastSeq: 27 });
    p.runOut();
    expect(p.holds("0:toss"), "the re-recorded toss airs once").toBe(1);
    row();
  });

  it("J4 the toss voided while ON AIR → pulled and forgotten; re-recorded → airs once more (twice in all)", () => {
    const p = new Page(TWO_BEAT, NONE);
    p.poll(PRE);
    p.wait(F);
    expect([p.currentId(), p.s.phase], "premise: the toss holds").toEqual(["0:toss", "hold"]);
    const at = p.drive.now + 100;
    p.drive.now = at;
    p.poll({ ...PRE, lastSeq: 3, tennisToss: null });
    expect([p.s.phase, p.s.deadline], "pulled: out at now + F").toEqual(["out", at + F]);
    p.runOut();
    expect(p.s.seen, "forgotten").not.toContain("0:toss");
    p.poll({ ...PRE, lastSeq: 4 });
    p.runOut();
    expect(p.holds("0:toss")).toBe(2);
    row();
  });

  it("J5 mounted mid-match (points played, so scoringStarted) → no toss card; pair: the same page before play airs it", () => {
    const mid: W = { ...PRE, lastSeq: 30, scoringStarted: true };
    const p = new Page(TWO_BEAT, mid);
    p.poll(mid);
    p.runOut();
    expect([p.holds("0:toss"), p.currentId()]).toEqual([0, null]);
    const before = new Page(TWO_BEAT, NONE);
    before.poll(PRE);
    before.runOut();
    expect(before.holds("0:toss")).toBe(1);
    row();
  });

  it("J6 the toss's source is the FOLD: voided on a read whose WINDOW fell back → dropped and forgotten; pair: on a FOLD fallback → the same state, dropped by the next known read", () => {
    const voided = { ...BLOCKED, lastSeq: 26, tennisToss: null, window: [] };
    // The window fell back: the fold is known, so the toss's absence is proof.
    const a = queuedBehind();
    a.poll({ ...voided, fellBack: ["window"] });
    expect(a.queued("0:toss"), "the fold is known: dropped").toBe(false);
    expect(a.s.seen).not.toContain("0:toss");
    // The fold fell back: nothing is proven.
    const b = queuedBehind();
    const before = b.s;
    b.poll({ ...voided, fellBack: ["fold"] });
    expect(b.s, "the same state object").toBe(before);
    expect(b.queued("0:toss"), "kept queued").toBe(true);
    b.poll(voided);
    expect(b.queued("0:toss"), "the next known read drops it").toBe(false);
    row();
  });

  it("J7 the toss aired, then a fold-fallback read with tennisToss absent → position null, still seen; recovery → not re-aired (E3, for tennis)", () => {
    const p = aired();
    const fell: W = { ...PRE, lastSeq: 3, fellBack: ["fold"] };
    expect(readOfW(fell).positions.toss, "no evidence: null").toBeNull();
    p.poll(fell);
    expect(p.s.seen).toContain("0:toss");
    p.poll({ ...PRE, lastSeq: 4 });
    p.runOut();
    expect(p.holds("0:toss")).toBe(1);
    row();
  });
});

describe("E — round 11's three breaks no longer replay; row 30 pinned (counted 4)", () => {
  it("E1 the window build threw after a good fold → nothing pulled or forgotten; recovery re-airs nothing; pair: a KNOWN [] pulls, still nothing re-airs", () => {
    for (const known of [false, true]) {
      const p = new Page(CRICKET, BASE);
      let w: W = { ...BASE, lastSeq: 30, closed: closed(3), window: [ball(30, { wicketKind: "bowled" })] };
      p.poll(w);
      p.wait(F + 1); // the OUT (a score item, rank 0) holds; over 3's card waits behind it — both seen
      expect([p.currentId(), p.s.phase], "premise: the OUT holds").toEqual(["30:ball", "hold"]);
      expect(p.queued(overIds(CRICKET)[0]!), "premise: the card waits").toBe(true);
      w = { ...w, lastSeq: 31 };
      const deadline = p.s.deadline;
      p.poll(known ? { ...w, window: [] } : { ...w, window: [], fellBack: ["window"] });
      if (known) expect(p.s.phase, "the known [] pulls the OUT").toBe("out");
      else expect([p.s.phase, p.s.deadline], "nothing pulled").toEqual(["hold", deadline]);
      expect(p.s.seen, `nothing forgotten (known ${known})`).toContain("30:ball");
      p.poll({ ...w, lastSeq: 32 }); // the recovered read: the window back
      p.runOut();
      expect(p.holds("30:ball"), `nothing re-airs (known ${known})`).toBe(1);
      expect(p.holds(overIds(CRICKET)[0]!)).toBe(1);
    }
    row();
  });

  it("E2 two known reads at an EQUAL lastSeq whose windows differ → the FOUR is pulled but stays seen; the third read does not re-air it", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: 31, window: [ball(31, { boundary: 4 })] };
    p.poll(w);
    p.wait(F);
    p.poll({ ...w, window: [] });
    expect(p.s.phase).toBe("out");
    expect(p.s.seen).toContain("31:ball");
    p.poll(w);
    p.runOut();
    expect(p.holds("31:ball")).toBe(1);
    // Pair: a FOUR at a new seq airs once.
    p.poll({ ...w, lastSeq: 32, window: [...w.window, ball(32, { boundary: 4 })] });
    p.runOut();
    expect(p.holds("32:ball")).toBe(1);
    row();
  });

  it("E3 the toss aired; the cricket bundle falls back (toss absent) → nothing forgotten; recovery → not re-aired (pair: D2)", () => {
    const TOSS: OverlayCricketToss = { wonBySide: 1, elected: "bowl" };
    const pre: W = { ...BASE, lastSeq: 2, closed: null, scoringStarted: false, toss: TOSS, batterPos: null };
    const p = new Page(CRICKET, { ...pre, toss: null, lastSeq: 1 });
    p.poll(pre);
    p.runOut();
    p.poll({ ...pre, lastSeq: 3, fellBack: ["cricket"] });
    expect(p.s.seen).toContain("0:toss");
    p.poll({ ...pre, lastSeq: 4 });
    p.runOut();
    expect(p.holds("0:toss")).toBe(1);
    row();
  });

  it("E4 (Calls row 30, accepted rare) volleyball: setWon leaves and returns at the SAME seq S → it does not hold again; pair: S′ holds once", () => {
    // Single sport: the corner needs a `derived.setWon` sport; the derivation is shared by every set-based sport.
    const rally = (seq: number, home: number, away: number, won: boolean): RecentEvent => ({
      seq,
      type: "volleyball.rally",
      at: AT,
      payload: { side: 0 },
      ...(won ? { derived: { setWon: { set: 1, winner: 0 as const, home, away } } } : {}),
    });
    const d = new QueueDrive(INITIAL, 0);
    const read = (lastSeq: number, recent: RecentEvent[]) => stageRead(snapshot({ lastSeq, recent }), "volleyball");
    const poll = (lastSeq: number, recent: RecentEvent[]) => {
      const list = momentsFor("volleyball", recent, 10, msg, SIDES);
      d.step({ type: "sync", live: list, read: read(lastSeq, recent), now: d.now, foldMs: F, holdMs: H });
      if (list.length > 0) d.step({ type: "enqueue", moments: list, now: d.now, foldMs: F, holdMs: H, breakOrder: TWO_BEAT.breakOrder });
      return list;
    };
    const S1 = 50;
    expect(poll(50, [rally(S1, 26, 24, true)]).length, "premise: the setWon slab").toBeGreaterThan(0);
    d.runOut(F, H);
    const id = `${S1}:setWon`;
    expect(holdCount(d, id)).toBe(1);
    poll(51, [rally(S1, 25, 24, false)]); // an earlier rally voided: S no longer wins the set
    poll(52, [rally(S1, 25, 23, true)]); // another voided: it wins again, 25–23
    d.runOut(F, H);
    expect(holdCount(d, id), "S:setWon does not hold again").toBe(1);
    poll(53, [rally(S1, 25, 23, true), rally(60, 25, 20, true)]);
    d.runOut(F, H);
    expect(holdCount(d, "60:setWon"), "pair: a new set-winning rally").toBe(1);
    row();
  });
});

describe("F — the mount baseline follows a fall (r7-m1), counted 1", () => {
  it("mounted during over n + 1; over n's closing ball undone → the baseline lowers; re-bowled → over n's card, then its sponsor; pair: no undo → never airs", () => {
    const card = overIds(CRICKET)[0]!;
    const mount: W = { ...BASE, lastSeq: S, closed: closed(3), airings: [{ seq: S, d: OVER_END }] };
    const p = new Page(CRICKET, mount);
    p.poll({ ...mount, lastSeq: S + 1, closed: closed(2), airings: [] });
    expect(p.baselines.closedOver).toEqual({ inningsIndex: 0, over: 2 });
    p.poll({ ...mount, lastSeq: S + 2, airings: [{ seq: S + 2, d: OVER_END }] });
    p.runOut();
    expect(p.drive.holds).toEqual([card, sponsorMomentId(S + 2, OVER_END.kind)]);
    const q = new Page(CRICKET, mount);
    q.poll({ ...mount, lastSeq: S + 1, window: [ball(S + 1)] });
    q.runOut();
    expect(q.holds(card), "pair: it closed before the mount").toBe(0);
    row();
  });
});

describe("H — two position ids on ONE seq (r9-m6), counted 1", () => {
  it("H1 the ball that closes over 3 with a wicket raises 1003:endOfOver and 1003:batterCard; undone → both forgotten; redone → each once; pair: an unrelated void → neither", () => {
    const seq = endOfOverSeq(closed(3));
    const ids = [`${seq}:endOfOver`, `${seq}:batterCard`];
    const run = (undoThis: boolean) => {
      const p = new Page(CRICKET, { ...BASE, batterPos: seq - 1 });
      const w: W = { ...BASE, lastSeq: S, closed: closed(3), batterPos: seq }; // one ball: the over's close AND a wicket
      p.poll(w);
      p.runOut();
      const mark = p.drive.holds.length;
      if (undoThis) p.poll({ ...w, lastSeq: S + 1, closed: closed(2), batterPos: seq - 1 });
      else p.poll({ ...w, lastSeq: S + 1, window: [] });
      for (const id of ids) expect(p.s.seen.includes(id), `${id} seen (undo ${undoThis})`).toBe(!undoThis);
      p.poll({ ...w, lastSeq: S + 2 });
      p.runOut();
      return ids.map((id) => p.holdsAfter(id, mark));
    };
    expect(run(true)).toEqual([1, 1]);
    expect(run(false)).toEqual([0, 0]);
    row();
  });
});

describe("I — a corrected event is the SAME moment (R56; Calls, R40 rule 9), counted 15", () => {
  // Window entries carry `rootSeq` as the loader sets it (`load-corrected-root.test.ts` proves the loader half).
  const out = (seq: number, kind: string, root?: number) => ball(seq, { wicketKind: kind, person: "Iyer" }, root);
  const listAt = (p: Page, w: W) => p.listOf(w, readOfW(w));

  it("I1 a wicket corrected while ON AIR: the same id holds on, its hold start unchanged, the face the replacement's", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, window: [out(S, "caught")] };
    p.poll(w);
    p.wait(F);
    const start = p.drive.airings[0]!.holdAt!;
    const fixed: W = { ...w, lastSeq: S + 2, window: [out(S + 2, "bowled", S)] };
    p.poll(fixed);
    expect([p.currentId(), p.s.phase]).toEqual([`${S}:ball`, "hold"]);
    expect(faceKey(p.s.current!), "the replacement's face").toBe(faceKey(listAt(p, fixed)[0]!));
    p.runOut();
    const a = p.drive.airings[0]!;
    expect([a.holdAt, a.outAt], "the hold runs from its original start").toEqual([start, start + H]);
    expect(p.holds(`${S}:ball`)).toBe(1);
    // Pair: an undo and a re-record (no link) — pulled, and the new OUT holds anew.
    const q = new Page(CRICKET, BASE);
    q.poll(w);
    q.wait(F);
    q.poll({ ...w, lastSeq: S + 2, window: [out(S + 2, "bowled")] });
    expect(q.s.phase).toBe("out");
    q.runOut();
    expect(q.holds(`${S + 2}:ball`)).toBe(1);
    row();
  });

  it("I2 a wicket corrected after it FINISHED never holds again; pair: a new wicket at an unrelated seq holds once", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, window: [out(S, "caught")] };
    p.poll(w);
    p.runOut();
    p.poll({ ...w, lastSeq: S + 2, window: [out(S + 2, "bowled", S)] });
    p.runOut();
    expect(p.holds(`${S}:ball`)).toBe(1);
    expect(p.holds(`${S + 2}:ball`)).toBe(0);
    p.poll({ ...w, lastSeq: S + 3, window: [out(S + 2, "bowled", S), out(S + 3, "lbw")] });
    p.runOut();
    expect(p.holds(`${S + 3}:ball`)).toBe(1);
    row();
  });

  it("I3 a wicket corrected while QUEUED (behind a showing over card) keeps its place and holds once with the new face", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, closed: closed(3) };
    p.poll(w);
    p.wait(F);
    const w2: W = { ...w, lastSeq: S + 1, window: [out(S + 1, "caught"), ball(S + 2, { boundary: 4 })] };
    w2.lastSeq = S + 2;
    p.poll(w2);
    const order = p.s.queue.map(momentIdOf);
    const fixed: W = { ...w2, lastSeq: S + 4, window: [ball(S + 2, { boundary: 4 }), out(S + 4, "bowled", S + 1)] };
    p.poll(fixed);
    expect(p.s.queue.map(momentIdOf), "the same order").toEqual(order);
    p.runOut();
    expect(p.holds(`${S + 1}:ball`)).toBe(1);
    const held = p.drive.faces.find((f) => momentIdOf(f) === `${S + 1}:ball`)!;
    expect(held.line, "the replacement's dismissal").toBe(listAt(p, fixed).find((m) => momentIdOf(m) === `${S + 1}:ball`)!.line);
    // Pair: no link — the queued OUT is dropped and the new one queues at the END.
    const q = new Page(CRICKET, BASE);
    q.poll(w);
    q.wait(F);
    q.poll(w2);
    q.poll({ ...fixed, window: [ball(S + 2, { boundary: 4 }), out(S + 4, "bowled")] });
    expect(q.queued(`${S + 1}:ball`)).toBe(false);
    expect(q.s.queue.map(momentIdOf).at(-2)).toBe(`${S + 4}:ball`);
    row();
  });

  it("I4 a boundary corrected (the batter changed): on air → I1's outcome; finished → I2's", () => {
    const four = (seq: number, who: string, root?: number) => ball(seq, { boundary: 4, person: who }, root);
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, window: [four(S, "Iyer")] };
    p.poll(w);
    p.wait(F);
    const fixed: W = { ...w, lastSeq: S + 2, window: [four(S + 2, "Pant", S)] };
    p.poll(fixed);
    expect([p.currentId(), p.s.phase]).toEqual([`${S}:ball`, "hold"]);
    expect(p.s.current!.line).toBe("Pant");
    p.runOut();
    p.poll({ ...fixed, lastSeq: S + 4, window: [four(S + 4, "Gill", S)] });
    p.runOut();
    expect([p.holds(`${S}:ball`), p.holds(`${S}:ball.bis`)]).toEqual([1, 1]);
    row();
  });

  it("I5 the over card and its break: a ball inside the over corrected → the card's id holds on with its new runs; the closing ball corrected → nothing again", () => {
    const card = overIds(CRICKET)[0]!;
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, closed: closed(3, 0, 6), airings: [{ seq: S, d: OVER_END }] };
    p.poll(w);
    p.wait(F);
    expect(p.currentId()).toBe(card);
    p.poll({ ...w, lastSeq: S + 2, closed: closed(3, 0, 8) });
    expect([p.currentId(), p.s.phase]).toEqual([card, "hold"]);
    expect(p.s.current!.endOfOver!.runs, "its runs update silently").toBe(8);
    p.runOut();
    p.poll({ ...w, lastSeq: S + 4, closed: closed(3, 0, 8) }); // the closing ball corrected: the break's root is S
    p.runOut();
    expect([p.holds(card), p.holds(sponsorMomentId(S, OVER_END.kind))]).toEqual([1, 1]);
    row();
  });

  describe("I6 a correction that changes the KIND (R58): a FOUR corrected to a SIX", () => {
    const fourAt = ball(S, { boundary: 4 });
    const sixFor = ball(S + 2, { boundary: 6 }, S);
    it("I6a on air: the item holds on as SIX, one hold entry, its start unchanged; the .bis holds once as six.bis", () => {
      const p = new Page(CRICKET, BASE);
      const w: W = { ...BASE, lastSeq: S, window: [fourAt] };
      p.poll(w);
      p.wait(F);
      const start = p.drive.airings[0]!.holdAt!;
      p.poll({ ...w, lastSeq: S + 2, window: [sixFor] });
      expect([p.currentId(), p.s.phase, p.s.current!.kind]).toEqual([`${S}:ball`, "hold", "six"]);
      p.runOut();
      expect(p.drive.airings[0]!.holdAt).toBe(start);
      expect(p.drive.faces.map((f) => f.kind)).toEqual(["four", "six.bis"]);
      expect([p.holds(`${S}:ball`), p.holds(`${S}:ball.bis`)]).toEqual([1, 1]);
      // Pair: the FOUR undone and a SIX re-recorded with no link → the FOUR pulled, the SIX holds anew.
      const q = new Page(CRICKET, BASE);
      q.poll(w);
      q.wait(F);
      q.poll({ ...w, lastSeq: S + 2, window: [ball(S + 2, { boundary: 6 })] });
      expect(q.s.phase).toBe("out");
      q.runOut();
      expect(q.holds(`${S + 2}:ball`)).toBe(1);
      row();
    });

    it("I6b finished: ZERO new holds; pair: no link → the SIX holds, both beats", () => {
      const p = new Page(CRICKET, BASE);
      const w: W = { ...BASE, lastSeq: S, window: [fourAt] };
      p.poll(w);
      p.runOut();
      const before = p.drive.holds.length;
      expect(before).toBeGreaterThan(0);
      p.poll({ ...w, lastSeq: S + 2, window: [sixFor] });
      p.runOut();
      expect(p.drive.holds.length).toBe(before);
      const q = new Page(CRICKET, BASE);
      q.poll(w);
      q.runOut();
      q.poll({ ...w, lastSeq: S + 2, window: [ball(S + 2, { boundary: 6 })] });
      q.runOut();
      expect([q.holds(`${S + 2}:ball`), q.holds(`${S + 2}:ball.bis`)]).toEqual([1, 1]);
      row();
    });

    it("I6c queued: the item keeps its index with the SIX face, holds once per beat as SIX; no FOUR face holds; pair: no link → SIX at the END", () => {
      const p = new Page(CRICKET, BASE);
      const card: W = { ...BASE, lastSeq: S - 1, closed: closed(3) };
      p.poll(card);
      p.wait(F);
      expect(p.currentId(), "premise: over 3's card holds").toBe(overIds(CRICKET)[0]);
      const w: W = { ...card, lastSeq: S, window: [fourAt] };
      p.poll(w); // the FOUR's beats wait behind the card
      const order = p.s.queue.map(momentIdOf);
      expect(order, "premise: both beats queued").toEqual([`${S}:ball`, `${S}:ball.bis`]);
      p.poll({ ...w, lastSeq: S + 2, window: [sixFor] });
      expect(p.s.queue.map(momentIdOf)).toEqual(order);
      p.runOut();
      const slabFaces = p.drive.faces.filter((f) => f.slot?.startsWith("ball"));
      expect(slabFaces.map((f) => f.kind)).toEqual(["six", "six.bis"]);
      const q = new Page(CRICKET, BASE);
      q.poll(card);
      q.wait(F);
      q.poll(w);
      q.poll({ ...w, lastSeq: S + 2, window: [ball(S + 2, { boundary: 6 })] });
      expect(q.queued(`${S}:ball`)).toBe(false);
      expect(q.s.queue.map(momentIdOf)).toEqual([`${S + 2}:ball`, `${S + 2}:ball.bis`]);
      row();
    });
  });

  it("I7 a correction of a correction: the root is the ORIGINAL → I2's outcome", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, window: [out(S, "caught")] };
    p.poll(w);
    p.runOut();
    p.poll({ ...w, lastSeq: S + 2, window: [out(S + 2, "bowled", S)] });
    p.poll({ ...w, lastSeq: S + 4, window: [out(S + 4, "lbw", S)] });
    p.runOut();
    expect([p.holds(`${S}:ball`), p.holds(`${S + 2}:ball`), p.holds(`${S + 4}:ball`)]).toEqual([1, 0, 0]);
    row();
  });

  it("I8a a correction that opens a break that did not exist (R60): the over card and its sponsor hold ONCE; pair: opens nothing → nothing", () => {
    const p = new Page(CRICKET, BASE);
    const w: W = { ...BASE, lastSeq: S, window: [ball(S)] };
    p.poll(w);
    p.runOut();
    const mark = p.drive.holds.length;
    // The replacement at S + 2 (root S) now closes over 3; its break is planned at the ROOT, a new assignment (CP0).
    p.poll({ ...w, lastSeq: S + 2, window: [ball(S + 2, {}, S)], closed: closed(3), airings: [{ seq: S, d: OVER_END }] });
    p.runOut();
    expect(p.drive.holds.slice(mark)).toEqual([overIds(CRICKET)[0], sponsorMomentId(S, OVER_END.kind)]);
    const q = new Page(CRICKET, BASE);
    q.poll(w);
    q.runOut();
    const qMark = q.drive.holds.length;
    q.poll({ ...w, lastSeq: S + 2, window: [ball(S + 2, {}, S)] });
    q.runOut();
    expect(q.drive.holds.slice(qMark)).toEqual([]);
    row();
  });

  it("I8b minor → MAJOR (R60a): the major's own sponsor holds ONCE, the minor's never again; pairs: minor → minor and major → minor freeze", () => {
    // The plans come from the real planner over the stored rows (CP4's and CP5's answers). T4: with the title card ticked
    // a MAJOR's row is its claim (source "title", no position); the look is the title card's tier's.
    const stored = (d: BreakDecl): SponsorAssignment => ({
      momentId: sponsorMomentId(S, d.kind),
      seq: S,
      sponsorId: TITLE.sponsorId,
      sponsorName: TITLE.name,
      position: d.size === "major" ? null : 0,
      source: d.size === "major" ? "title" : "rotation",
      breakKind: d.kind,
      style: SPONSOR_STYLE_BY_TIER[TITLE.tier],
      holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size],
      operatorChoiceAt: null,
    });
    const planAfter = (row: SponsorAssignment, live: BreakDecl) =>
      planSponsors({
        breaks: [{ seq: S, at: AT, ...live, corrected: true }],
        windowSeqs: [S],
        settings: { enabled: true, frequency: "busy" },
        cards: [TITLE],
        assignedCards: [TITLE],
        assigned: [row],
        operatorLog: [],
        // The stored row's own count: a rotation row holds position 0, a title row is the first claim.
        nextPosition: row.position === null ? 0 : row.position + 1,
        titleCursor: row.source === "title" ? 1 : 0,
        now: Date.parse(AT) + 2_000,
        complete: true,
        breakKinds: [OVER_END, INNINGS_BREAK],
      }).plan;
    const run = (from: BreakDecl, to: BreakDecl) => {
      const p = new Page(CRICKET, BASE);
      const w: W = { ...BASE, lastSeq: S, airings: [{ seq: S, d: from }] };
      p.poll(w);
      p.runOut();
      const mark = p.drive.holds.length;
      p.poll({ ...w, lastSeq: S + 2, plan: planAfter(stored(from), to) });
      p.runOut();
      return p.drive.holds.slice(mark);
    };
    expect(run(OVER_END, INNINGS_BREAK), "minor → MAJOR").toEqual([sponsorMomentId(S, INNINGS_BREAK.kind)]);
    expect(run(OVER_END, OVER_END), "minor → minor").toEqual([]);
    expect(run(INNINGS_BREAK, OVER_END), "major → minor").toEqual([]);
    row();
  });

  // T3 review I1 (class 13): a page that MOUNTED between the original event and its Correct. Its baseline is the
  // original's seq, and the corrected break keeps the ROOT's seq and id, so a card compared by its seq alone never stages
  // — while the planner writes its row and burns a rotation turn. The loader opens such a break with the replacement's
  // own seq (`openedSeq`, beside `corrected`); every plan below is the REAL planner's, over the break exactly as the
  // loader opens it, read after read (the Correct's read, then the read that finds the row the first one wrote).
  const correctedBreak = (live: BreakDecl, openedSeq: number) => ({ seq: S, at: AT, ...live, corrected: true as const, openedSeq });
  const realPlan = (breaks: Parameters<typeof planSponsors>[0]["breaks"], assigned: SponsorAssignment[]) =>
    planSponsors({
      breaks,
      windowSeqs: [S],
      settings: { enabled: true, frequency: "busy" },
      cards: [TITLE],
      assignedCards: [TITLE],
      assigned,
      operatorLog: [],
      nextPosition: assigned.filter((a) => a.position !== null).length,
      titleCursor: assigned.filter((a) => a.source === "title").length,
      now: Date.parse(AT) + 2_000,
      complete: true,
      breakKinds: [OVER_END, INNINGS_BREAK],
    });
  /** The plans a page reads after the Correct: the Correct's own read, then the next read over the rows it wrote. */
  const readsAfterCorrect = (breaks: Parameters<typeof planSponsors>[0]["breaks"], stored: SponsorAssignment[]): SponsorPlan[] => {
    const first = realPlan(breaks, stored);
    const second = realPlan(breaks, [...stored, ...first.newAssignments]);
    expect(second.newAssignments, "premise: the second read writes nothing").toEqual([]);
    return [first.plan, second.plan];
  };
  /** The row an ORIGINAL break left at S before the page mounted (major: the title card's claim). */
  const storedAt = (d: BreakDecl): SponsorAssignment => ({
    momentId: sponsorMomentId(S, d.kind),
    seq: S,
    sponsorId: TITLE.sponsorId,
    sponsorName: TITLE.name,
    position: d.size === "major" ? null : 0,
    source: d.size === "major" ? "title" : "rotation",
    breakKind: d.kind,
    style: SPONSOR_STYLE_BY_TIER[TITLE.tier],
    holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size],
    operatorChoiceAt: null,
  });

  it("I8c MOUNTED between the original and its Correct (I1): R60's new break airs the over card, then its sponsor, ONCE each across reads; pair: a Correct that opens nothing → nothing", () => {
    const mount: W = { ...BASE, lastSeq: S, window: [ball(S)] }; // the wide is recorded, then the page loads
    const p = new Page(CRICKET, mount);
    p.runOut();
    expect(p.drive.holds, "premise: the mount airs nothing").toEqual([]);
    const plans = readsAfterCorrect([correctedBreak(OVER_END, S + 2)], []);
    expect(plans.map((pl) => pl?.airings.map((a) => a.momentId)), "premise: both reads air the new break at the ROOT's id").toEqual([
      [sponsorMomentId(S, OVER_END.kind)],
      [sponsorMomentId(S, OVER_END.kind)],
    ]);
    const after: W = { ...mount, lastSeq: S + 2, window: [ball(S + 2, {}, S)], closed: closed(3) };
    p.poll({ ...after, plan: plans[0]! });
    p.poll({ ...after, lastSeq: S + 3, plan: plans[1]! });
    p.runOut();
    p.poll({ ...after, lastSeq: S + 4, plan: plans[1]! });
    p.runOut();
    expect(p.drive.holds, "the card, then the sponsor, once each").toEqual([overIds(CRICKET)[0], sponsorMomentId(S, OVER_END.kind)]);

    const q = new Page(CRICKET, mount);
    q.poll({ ...mount, lastSeq: S + 2, window: [ball(S + 2, {}, S)] });
    q.runOut();
    expect(q.drive.holds, "pair: a Correct that opens no break").toEqual([]);
    row();
  });

  it("I8d MOUNTED between the original and its Correct (I1): minor → MAJOR airs the major's sponsor ONCE; pairs: minor → minor and major → minor (frozen) never air", () => {
    const run = (from: BreakDecl, to: BreakDecl) => {
      // The original's break aired before the page loaded: its row is stored and its airing is in the mount's plan.
      const mount: W = { ...BASE, lastSeq: S, closed: closed(3), airings: [{ seq: S, d: from }] };
      const p = new Page(CRICKET, mount);
      p.runOut();
      expect(p.drive.holds, `premise (${from.kind} → ${to.kind}): the mount airs nothing`).toEqual([]);
      const plans = readsAfterCorrect([correctedBreak(to, S + 2)], [storedAt(from)]);
      const after: W = { ...mount, lastSeq: S + 2, window: [ball(S + 2, {}, S)] };
      p.poll({ ...after, plan: plans[0]! });
      p.poll({ ...after, lastSeq: S + 3, plan: plans[1]! });
      p.runOut();
      return p.drive.holds;
    };
    expect(run(OVER_END, INNINGS_BREAK), "minor → MAJOR: the major's own card").toEqual([sponsorMomentId(S, INNINGS_BREAK.kind)]);
    expect(run(OVER_END, OVER_END), "minor → minor: the same break, aired before the mount").toEqual([]);
    expect(run(INNINGS_BREAK, OVER_END), "major → minor: frozen onto the major, aired before the mount").toEqual([]);
    row();
  });

  it("I8e the guard: a mount whose PLAN fell back proves nothing about what aired before it — the corrected break stays behind the baseline (no second airing risked); pair: the same reads on a known mount → the sponsor once", () => {
    const run = (mountPlan: "fell back" | "known") => {
      const mount: W = { ...BASE, lastSeq: S, window: [ball(S)], ...(mountPlan === "fell back" ? { fellBack: ["plan"] as OverlaySource[] } : {}) };
      const p = new Page(CRICKET, mount);
      const plans = readsAfterCorrect([correctedBreak(OVER_END, S + 2)], []);
      p.poll({ ...mount, fellBack: undefined, lastSeq: S + 2, window: [ball(S + 2, {}, S)], closed: closed(3), plan: plans[0]! });
      p.poll({ ...mount, fellBack: undefined, lastSeq: S + 3, window: [ball(S + 2, {}, S)], closed: closed(3), plan: plans[1]! });
      p.runOut();
      return p.holds(sponsorMomentId(S, OVER_END.kind));
    };
    expect(run("fell back")).toBe(0);
    expect(run("known")).toBe(1);
    row();
  });

  it("I9 a position-keyed moment carrying a root and a slot: same id across a kind change; an undo still retracts it; pair: no slot → a new id", () => {
    // Group 3's BOARD shape (round 7, item 2): position-keyed, seq the root, slot "board"; its position is T5's arm here.
    const board = (kind: string, slot: string | undefined): OverlayMoment => ({
      seq: 3,
      kind,
      graphic: "batterCard",
      tone: "led",
      headline: kind.toUpperCase(),
      holdMs: BATTER_CARD_HOLD_MS,
      retractBy: "batterCard",
      source: "cricket",
      ...(slot === undefined ? {} : { slot }),
    });
    const drive = (slot: string | undefined) => {
      const d = new QueueDrive(INITIAL, 0);
      const read = (pos: number) => ({ ...readOfW(BASE), positions: { ...readOfW(BASE).positions, batterCard: pos } });
      const deliver = (list: OverlayMoment[], pos: number) => {
        d.step({ type: "sync", live: list, read: read(pos), now: d.now, foldMs: F, holdMs: H });
        if (list.length > 0) d.step({ type: "enqueue", moments: list, now: d.now, foldMs: F, holdMs: H, breakOrder: CRICKET.breakOrder });
      };
      deliver([board("win", slot)], 3);
      d.runUntil(F, F, H);
      deliver([board("draw", slot)], 3); // the correction: the kind changes
      const onAirSwapped = d.state.current?.kind === "draw" && d.state.phase === "hold";
      d.runOut(F, H);
      deliver([board("loss", slot)], 3); // corrected again after it finished
      d.runOut(F, H);
      return { d, onAirSwapped };
    };
    const kept = drive("board");
    expect(kept.onAirSwapped, "on air its face swaps within the hold").toBe(true);
    expect(holdCount(kept.d, "3:board"), "finished, it never holds again").toBe(1);
    // An A2-shaped undo still pulls it: its position falls below it.
    const u = new QueueDrive(INITIAL, 0);
    const r3 = { ...readOfW(BASE), positions: { ...readOfW(BASE).positions, batterCard: 3 } };
    u.step({ type: "enqueue", moments: [board("win", "board")], now: 0, foldMs: F, holdMs: H, breakOrder: CRICKET.breakOrder });
    u.runUntil(F, F, H);
    u.step({ type: "sync", live: [], read: { ...r3, positions: { ...r3.positions, batterCard: 2 } }, now: u.now, foldMs: F, holdMs: H });
    expect(u.state.phase).toBe("out");
    expect(u.state.seen).not.toContain("3:board");
    // Pair: no slot — each kind is its own id and holds again.
    expect(holdCount(drive(undefined).d, "3:loss")).toBe(1);
    row();
  });
});

describe("isProvenUndone (rule 2), every row named, counted 4", () => {
  it("P1 null → false; P2 equal → false; P3 below → true; P4 above → false", () => {
    const at = (p: number | null): MomentRead => ({ ...readOfW(BASE), positions: { endOfOver: p, batterCard: null, toss: null, carromBoard: null } });
    const rows: [string, number | null, boolean][] = [
      ["P1 position null", null, false],
      ["P2 equal to the id's seq", 1003, false],
      ["P3 below it", 1002, true],
      ["P4 above it", 1004, false],
    ];
    let n = 0;
    for (const [name, p, expected] of rows) {
      expect(isProvenUndone("1003:endOfOver", "endOfOver", at(p)), name).toBe(expected);
      n++;
    }
    expect(n).toBe(4);
  });
});


// ── the R11 property, rebuilt for R40 (r7-m10; round 11): a ledger-shaped model ───────────────────────────────────────
//
// The old property drew `live` as any subset of a pool, so no read could be built for it. Here every step's list comes
// from the real producers over the MODEL's ledger and its read from `stageRead` over the same snapshot; a fallback step
// serves the same ledger with the sources emptied the way the loader empties them. The model keeps its OWN log of the
// positions (never the queue's `seen`), so invariant (1) cannot borrow the reducer's answer.
describe("the R40 property — a ledger-shaped model (invariants 1–4 after EVERY step)", () => {
  type Kind = "dot" | "four" | "six" | "wicket";
  type Op =
    | { op: "append"; kind: Kind }
    | { op: "voidNewest" }
    | { op: "voidAny"; pick: number }
    | { op: "fallback"; sources: OverlaySource[] }
    | { op: "tick"; dt: number };
  const SOURCES: OverlaySource[] = ["fold", "window", "cricket", "plan"];

  it("no double hold without a proven fall; a fallen position id re-listed is queued; a fallback forgets and drops nothing (seeded)", () => {
    const counts = { steps: 0, positionFalls: 0, relistedAfterFall: 0, outOfOrderVoids: 0, ledgerChecks: 0, fallback: { fold: 0, window: 0, cricket: 0, plan: 0 } as Record<OverlaySource, number> };
    const op: fc.Arbitrary<Op> = fc.oneof(
      { weight: 5, arbitrary: fc.record({ op: fc.constant("append" as const), kind: fc.constantFrom<Kind>("dot", "dot", "four", "six", "wicket") }) },
      { weight: 2, arbitrary: fc.record({ op: fc.constant("voidNewest" as const) }) },
      { weight: 2, arbitrary: fc.record({ op: fc.constant("voidAny" as const), pick: fc.nat({ max: 40 }) }) },
      { weight: 2, arbitrary: fc.record({ op: fc.constant("fallback" as const), sources: fc.subarray(SOURCES, { minLength: 1 }) }) },
      { weight: 3, arbitrary: fc.record({ op: fc.constant("tick" as const), dt: fc.integer({ min: 0, max: 12_000 }) }) },
    );

    fc.assert(
      fc.property(fc.boolean(), fc.array(op, { minLength: 30, maxLength: 70 }), (oneBeat, ops) => {
        const design = oneBeat ? CRICKET : TWO_BEAT;
        // The model: the ledger (append-only; a void is its own row), and its positions.
        type Ev = { seq: number; kind: Kind; voided: boolean };
        const ledger: Ev[] = [];
        let tip = 0;
        const live = () => ledger.filter((e) => !e.voided);
        const overs = () => Math.floor(live().length / 6);
        /** Each over's closing ball's seq (the break's seq): the 6th, 12th, … live ball. */
        const closers = () => live().filter((_, i) => (i + 1) % 6 === 0).map((e) => e.seq);
        const wickets = () => live().filter((e) => e.kind === "wicket").length;
        const positions = () => ({
          endOfOver: overs() > 0 ? endOfOverSeq(closed(overs())) : null,
          batterCard: 2 + wickets(),
        });
        const world = (): W => ({
          ...BASE,
          lastSeq: tip,
          closed: overs() > 0 ? closed(overs()) : null,
          window: live()
            .slice(-OVERLAY_RECENT_WINDOW)
            .map((e) => ball(e.seq, e.kind === "four" ? { boundary: 4 } : e.kind === "six" ? { boundary: 6 } : e.kind === "wicket" ? { wicketKind: "bowled" } : {})),
          airings: closers().map((seq) => ({ seq, d: OVER_END })),
          batterPos: 2 + wickets(),
        });

        const p = new Page(design, { ...BASE, lastSeq: 0, closed: null, window: [], airings: [], batterPos: 2 });
        const isPositionId = (id: string) => /:(endOfOver|batterCard)(\.bis)?$/.test(id);
        const producerOf = (id: string) => (id.includes("endOfOver") ? "endOfOver" : "batterCard") as "endOfOver" | "batterCard";
        const seqOf = (id: string) => Number(id.slice(0, id.indexOf(":")));
        const everListed = new Set<string>();
        /** Fell below the model's position since its last hold: may hold once more (invariant 1). */
        const fellSince = new Set<string>();
        /** Fell, and not listed since: its next listing must queue it (invariant 2), then the mark is spent. */
        const fellUnlisted = new Set<string>();
        const heldOnce = new Set<string>();
        const everSeenLedger = new Set<string>();
        let pos = positions();
        let holdMark = p.drive.holds.length;

        const afterStep = (fallback: OverlaySource[] | null, before: MomentQueueState, listed: OverlayMoment[]) => {
          counts.steps++;
          // The model's own position log: a fall below a listed position id marks it.
          const next = positions();
          for (const by of ["endOfOver", "batterCard"] as const) {
            const q = next[by];
            if (q !== null && pos[by] !== null && q < pos[by]!) {
              counts.positionFalls++;
              for (const id of everListed) {
                if (producerOf(id) === by && isPositionId(id) && seqOf(id) > q) {
                  fellSince.add(id);
                  fellUnlisted.add(id);
                }
              }
            }
          }
          pos = next;
          // (1) no id enters hold a second time unless it is position-keyed and the model saw its position fall since.
          for (const id of p.drive.holds.slice(holdMark)) {
            if (heldOnce.has(id)) {
              expect(isPositionId(id) && fellSince.has(id), `(1) ${id} held again without a proven fall`).toBe(true);
            }
            heldOnce.add(id);
            fellSince.delete(id);
          }
          holdMark = p.drive.holds.length;
          // (2) class 13: a position id the model saw fall, present again in the list, is in `queue` or `current`.
          const s = p.s;
          const live = new Set([...s.queue.map(momentIdOf), ...(s.current ? [momentIdOf(s.current)] : [])]);
          for (const m of listed) {
            const id = momentIdOf(m);
            if (!fellUnlisted.has(id)) continue;
            expect(live.has(id), `(2) ${id} fell and is listed again, but was skipped`).toBe(true);
            fellUnlisted.delete(id);
            counts.relistedAfterFall++;
          }
          // (3) a fallback step drops nothing of a fallen-back source, and forgets none of its ids.
          if (fallback !== null) {
            const fell = (m: OverlayMoment) => fallback.includes("fold") || fallback.includes(momentSource(m));
            const was = [...before.queue, ...(before.current ? [before.current] : [])].filter(fell).map(momentIdOf);
            for (const id of was) expect(live.has(id), `(3) ${id} left on a fallback of [${fallback}]`).toBe(true);
            for (const id of before.seen) {
              const source = isPositionId(id) ? "cricket" : id.includes(":sponsor.") ? "plan" : "window";
              if (fallback.includes("fold") || fallback.includes(source as OverlaySource)) {
                expect(s.seen.includes(id), `(3) ${id} left seen on a fallback of [${fallback}]`).toBe(true);
              }
            }
          }
          // (4) no ledger id ever leaves `seen`, and no listed ledger item is at a voided seq.
          for (const id of s.seen) if (!isPositionId(id)) everSeenLedger.add(id);
          for (const id of everSeenLedger) {
            expect(s.seen.includes(id), `(4) ledger id ${id} left seen`).toBe(true);
            counts.ledgerChecks++;
          }
          const voided = new Set(ledger.filter((e) => e.voided).map((e) => e.seq));
          for (const m of listed) {
            if (!isPositionId(momentIdOf(m))) expect(voided.has(m.seq), `(4) the list re-lists voided seq ${m.seq}`).toBe(false);
          }
        };
        const present = (fallback: OverlaySource[] | null) => {
          const before = p.s;
          const w = world();
          const listed = p.poll(fallback === null ? w : { ...w, fellBack: fallback });
          if (fallback === null) for (const m of listed) everListed.add(momentIdOf(m));
          afterStep(fallback, before, listed);
        };

        for (const o of ops) {
          if (o.op === "append") {
            ledger.push({ seq: ++tip, kind: o.kind, voided: false });
            present(null);
          } else if (o.op === "voidNewest" || o.op === "voidAny") {
            const alive = live();
            if (alive.length === 0) continue;
            const target = o.op === "voidNewest" ? alive.at(-1)! : alive[o.pick % alive.length]!;
            // Never a cricket wicket with a later ball (the engine refuses it).
            if (target.kind === "wicket" && alive.some((e) => e.seq > target.seq)) continue;
            if (target !== alive.at(-1)) counts.outOfOrderVoids++;
            target.voided = true;
            tip++; // the void is its own row
            present(null);
          } else if (o.op === "fallback") {
            for (const src of o.sources) counts.fallback[src]++;
            present(o.sources);
          } else {
            const before = p.s;
            p.wait(o.dt);
            afterStep(null, before, []);
          }
        }
        p.runOut();
        afterStep(null, p.s, []);
      }),
      { numRuns: 150, seed: 20261130 },
    );

    expect(counts.steps).toBeGreaterThanOrEqual(1_000);
    expect(counts.positionFalls, "position falls").toBeGreaterThan(0);
    expect(counts.relistedAfterFall, "fallen position ids re-listed, checked by (2)").toBeGreaterThan(0);
    expect(counts.outOfOrderVoids, "out-of-order voids").toBeGreaterThan(0);
    expect(counts.ledgerChecks, "ledger ids checked by (4)").toBeGreaterThan(0);
    for (const src of SOURCES) expect(counts.fallback[src], `fallback steps: ${src}`).toBeGreaterThan(0);
  });
});
