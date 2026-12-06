// Per-sport overlay T3 (r8-m5, r9-m1) — the hook re-runs `sync` on `readKey`, not only on the list's key. Two pairs,
// each driven through the REAL hook (`renderIsland`): its `incoming` from the real producers (`stageIncoming`) and its
// `read` from `stageRead` over the same snapshot. Holds and the sponsor's END line are read off the hook's own output
// and its proof-of-play log; the expected holds are the exported constants.
//
// Single sport (cricket): the toss and the over-break sponsor are the two producers whose list can stay unchanged
// while the read moves; the hook itself is sport-free.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayCricketToss } from "@/lib/overlay-cricket";
import { CLOSED_OVER_BASELINE_NONE } from "@/lib/overlay-end-of-over";
import { TOSS_ABSENT, readKey, stageIncoming, stageRead } from "@/lib/overlay-incoming";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START } from "@/lib/overlay-compositor";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";
import { momentIdOf, type Phase } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS } from "../moment-timing";
import { TWO_BEAT_OVER_DESIGN } from "./_two-beat-over-design";
import { useMomentQueue } from "../use-moment-queue";
import { consoleSink } from "../sponsor-airing-sink";
import { fellBackSnapshot, snapshot } from "./_reads";
import { overlayTossOf } from "@/lib/overlay-toss";

/** The compositor's sink, built once: the hook reads it through its effect, so a fresh one per render would only re-run it. */
const CONSOLE = consoleSink();

const F = OVERLAY_MOMENT_FOLD_MS;
const msg = (key: string) => key;
const SIDES: [string, string] = ["HAW", "ROY"];
const TOSS: OverlayCricketToss = { wonBySide: 0, elected: "bat" };
const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title", logoUrl: null, tier: "title", onStream: true };
/** T4: the title card's tier look, an over_end's (minor) hold. */
const LOOK = { style: SPONSOR_STYLE_BY_TIER[TITLE.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor };
const SID = sponsorMomentId(40, "over_end");
const PLAN: SponsorPlan = {
  cards: [TITLE],
  airings: [{ momentId: SID, seq: 40, cardId: TITLE.id, style: LOOK.style, holdMs: LOOK.holdMs, breakKind: "over_end" }],
};

type P = { data: OverlayLiveData; showMatchCard: boolean };
type Frame = { at: number; id: string | null; phase: Phase };
let frames: Frame[] = [];
/** The fake clock, read by the frame RECORDER (test-only bookkeeping, not part of what the page renders). */
const clockNow = (): number => Date.now();
const incomingKeys: string[] = [];

function Page(p: P) {
  const read = stageRead(p.data, "cricket");
  const incoming = stageIncoming({
    sportKey: "cricket",
    recent: p.data.recent,
    lastClosedOver: p.data.lastClosedOver,
    toss: overlayTossOf(p.data),
    scoringStarted: p.data.scoringStarted === true,
    sponsorPlan: p.data.sponsorPlan ?? null,
    momentBaseline: 0,
    sponsorsAtMount: new Set<string>(),
    inningsBreaksAtMount: new Set<number>(),
    closedOverBaseline: CLOSED_OVER_BASELINE_NONE,
    cricketLive: p.data.cricketLive,
    cricketInningsBreak: p.data.cricketInningsBreak,
    batterBaseline: null,
    overCard: TWO_BEAT_OVER_DESIGN.overCard,
    draws: TWO_BEAT_OVER_DESIGN.draws,
    read,
    msg,
    sideShorts: SIDES,
    sideNames: SIDES,
    showMatchCard: p.showMatchCard,
    awaitingDelay: false,
    // Groups 1-2 (G3): a design with no break card and no outcome moment (the two-beat double, cricket), nothing decided.
    breakCards: [],
    outcomeMoments: [],
    decision: { outcome: null, decidedSeq: null, decidedType: null },
    departed: false,
  });
  incomingKeys.push(incoming.map(momentIdOf).join(","));
  const { current, phase } = useMomentQueue(incoming, read, { reducedMotion: false, sink: CONSOLE, breakOrder: TWO_BEAT_OVER_DESIGN.breakOrder });
  frames.push({ at: clockNow(), id: current === null ? null : momentIdOf(current), phase });
  return null;
}

/** Entries into `hold` for `id`, read off the rendered frames (a change of id or phase into hold counts once). */
function holdsOf(id: string, from = 0): number {
  let n = 0;
  for (let i = Math.max(1, from); i < frames.length; i++) {
    const a = frames[i - 1]!;
    const b = frames[i]!;
    if (b.id === id && b.phase === "hold" && (a.id !== id || a.phase !== "hold")) n++;
  }
  return n;
}

describe("useMomentQueue re-runs sync on readKey (r8-m5, r9-m1)", () => {
  let info: { mock: { calls: unknown[][] }; mockClear(): void; mockRestore(): void };
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-11-30T10:00:00.000Z") });
    frames = [];
    incomingKeys.length = 0;
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  });
  afterEach(() => {
    info.mockRestore();
    vi.useRealTimers();
  });
  const settle = (ms = 60_000) => vi.advanceTimersByTime(ms);
  const lines = (signal: string) =>
    info.mock.calls
      .map((c: unknown[]) => String(c[0]))
      .filter((l: string) => l.startsWith(`${signal} `))
      .map((l: string) => JSON.parse(l.slice(signal.length + 1)) as { momentId: string; cutShort?: boolean });

  let checked = 0;
  afterAll(() => expect(checked).toBe(2));

  it("K1: the toss undone while a match card hides it, then re-recorded → it holds exactly once more; pair: no undo read → it does not", () => {
    const run = (withUndoRead: boolean): number => {
      frames = [];
      const pre = { scoringStarted: false, recent: [] };
      const island = renderIsland<P>(Page, { data: snapshot({ ...pre, lastSeq: 2, cricketToss: TOSS }), showMatchCard: false });
      settle(); // 1. the toss recorded → its card holds and finishes
      expect(holdsOf("0:toss"), "premise: the toss aired").toBe(1);
      // 2. a match card up, lastSeq 3 → the list lacks the toss; its position is 0.
      const two = snapshot({ ...pre, lastSeq: 3, cricketToss: TOSS });
      expect(stageRead(two, "cricket").positions.toss).toBe(0);
      island.rerender({ data: two, showMatchCard: true });
      settle();
      const keyAtTwo = incomingKeys.at(-1);
      expect(keyAtTwo, "the list lacks the toss").toBe("");
      const mark = frames.length;
      if (withUndoRead) {
        // 3. the toss undone, the card still up, lastSeq 4 → the list is UNCHANGED; only readKey moves.
        const three = snapshot({ ...pre, lastSeq: 4, cricketToss: null });
        expect(stageRead(three, "cricket").positions.toss).toBe(TOSS_ABSENT);
        expect(readKey(stageRead(three, "cricket"))).not.toBe(readKey(stageRead(two, "cricket")));
        island.rerender({ data: three, showMatchCard: true });
        settle();
        expect(incomingKeys.at(-1), "premise: the list is unchanged").toBe(keyAtTwo);
      }
      // 4. the toss re-recorded, the card gone, lastSeq 5.
      island.rerender({ data: snapshot({ ...pre, lastSeq: 5, cricketToss: TOSS }), showMatchCard: false });
      settle();
      island.unmount();
      return holdsOf("0:toss", mark);
    };
    expect(run(true), "with the undo read: it holds exactly once more").toBe(1);
    expect(run(false), "pair: without step 3, step 4 does not re-air it").toBe(0);
    checked++;
  });

  it("K2: a plan fallback keeps the card; the nudge's known read at the SAME lastSeq pulls it, END cutShort; pair: no undo → its natural end", () => {
    const run = (undo: boolean) => {
      frames = [];
      info.mockClear();
      const base = { scoringStarted: true, recent: [] };
      const island = renderIsland<P>(Page, { data: snapshot({ ...base, lastSeq: 39, sponsorPlan: { cards: [TITLE], airings: [] } }), showMatchCard: false });
      island.rerender({ data: snapshot({ ...base, lastSeq: 40, sponsorPlan: PLAN }), showMatchCard: false });
      vi.advanceTimersByTime(F + 100);
      expect(frames.at(-1), "premise: the card holds").toMatchObject({ id: SID, phase: "hold" });
      const holdAt = frames.find((f) => f.id === SID && f.phase === "hold")!.at;
      // A read at N whose plan fell back (the loader's shape: the plan emptied and named) → kept.
      const N = 41;
      const fell = fellBackSnapshot(snapshot({ ...base, lastSeq: N, sponsorPlan: PLAN }), ["plan"]);
      island.rerender({ data: fell, showMatchCard: false });
      vi.advanceTimersByTime(100);
      expect(frames.at(-1), "kept across the fallback").toMatchObject({ id: SID, phase: "hold" });
      const keyAtFell = incomingKeys.at(-1);
      // The nudge's read at the SAME N, the plan known: lacking the card (undo) or still carrying it (pair).
      const nudge = snapshot({ ...base, lastSeq: N, sponsorPlan: undo ? { cards: [TITLE], airings: [] } : PLAN });
      expect(readKey(stageRead(nudge, "cricket")), "the same lastSeq, a different known set").not.toBe(readKey(stageRead(fell, "cricket")));
      island.rerender({ data: nudge, showMatchCard: false });
      if (undo) expect(incomingKeys.at(-1), "premise: the list is unchanged (both lack the card)").toBe(keyAtFell);
      settle();
      island.unmount();
      const out = frames.find((f) => f.id === SID && f.phase === "out")!;
      return { held: out.at - holdAt, ends: lines(SIGNAL_SPONSOR_END).filter((l) => l.momentId === SID).map((l) => l.cutShort), starts: lines(SIGNAL_SPONSOR_START).length };
    };
    const pulled = run(true);
    expect(pulled.starts).toBe(1);
    expect(pulled.ends, "END cutShort").toEqual([true]);
    expect(pulled.held).toBeLessThan(LOOK.holdMs);
    const kept = run(false);
    expect(kept.ends, "pair: no undo → its natural end").toEqual([false]);
    expect(kept.held).toBe(LOOK.holdMs);
    checked++;
  });
});
