// Per-sport overlay T3 (Calls, R40 rule 7; r7-m1, r8-I2) — the stage's mount baselines, `nextBaselines`. The moment
// baseline is the MOUNT snapshot's row `lastSeq`, which no fallback touches; the closed-over baseline comes from the first
// snapshot whose cricket source is known, and follows a fall. Every snapshot is built the way the loader builds one
// (`fellBackSnapshot`: the source's fields emptied AND named), and every read is `stageRead` over the same snapshot.
//
// Single sport (cricket): the closed-over baseline is cricket's alone; the moment baseline is sport-free.
import { describe, expect, it } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { fellBackSnapshot, snapshot } from "@/components/overlay/__tests__/_reads";
import { TWO_BEAT_OVER_DESIGN } from "@/components/overlay/__tests__/_two-beat-over-design";
import { BATTER_CARD_BASELINE_NONE } from "../overlay-cricket-cards";
import { nextBaselines, stageIncoming, stageRead, type StageBaselines } from "../overlay-incoming";
import { sponsorMomentId } from "../sponsor-plan";
import { closedOverBaselineOf } from "../overlay-end-of-over";
import type { OverlayClosedOver } from "../overlay-cricket";
import type { RecentEvent } from "../overlay-recent-types";
import { overlayTossOf } from "@/lib/overlay-toss";

const msg = (key: string) => key;
const SIDES: [string, string] = ["HAW", "ROY"];
const closed = (over: number): OverlayClosedOver => ({ inningsIndex: 0, over, runs: 6, wickets: 0, score: "18/0", glyphs: [], batters: [] });
const ball = (seq: number, payload: RecentEvent["payload"] = {}): RecentEvent => ({ seq, type: "cricket.ball", at: "2026-11-30T10:00:00.000Z", payload });

/** A full known window up to seq 20, over 3 closed at 18 by a FOUR — the ledger every mount below shares. */
const WINDOW = [13, 14, 15, 16, 17, 19, 20].map((s) => ball(s)).concat([ball(18, { boundary: 4, runs: 4 })]).sort((a, b) => a.seq - b.seq);
const KNOWN: OverlayLiveData = snapshot({ lastSeq: 20, recent: WINDOW, lastClosedOver: closed(3), scoringStarted: true });

const read = (d: OverlayLiveData) => stageRead(d, "cricket");
/** What the core stages from `d` under `b` (the two-beat double's beat and draws). */
const staged = (d: OverlayLiveData, b: StageBaselines) =>
  stageIncoming({
    sportKey: "cricket",
    recent: d.recent,
    lastClosedOver: d.lastClosedOver,
    toss: overlayTossOf(d),
    scoringStarted: d.scoringStarted === true,
    sponsorPlan: d.sponsorPlan ?? null,
    momentBaseline: b.moment,
    sponsorsAtMount: b.sponsorsAtMount,
    inningsBreaksAtMount: b.inningsBreaksAtMount,
    closedOverBaseline: b.closedOver,
    cricketLive: d.cricketLive,
    cricketInningsBreak: d.cricketInningsBreak,
    batterBaseline: b.batter,
    overCard: TWO_BEAT_OVER_DESIGN.overCard,
    draws: TWO_BEAT_OVER_DESIGN.draws,
    read: read(d),
    msg,
    sideShorts: SIDES,
    sideNames: SIDES,
    showMatchCard: false,
    awaitingDelay: false,
    // Groups 1-2 (G3): a design with no break card and no outcome moment (the two-beat double, cricket), nothing decided.
    breakCards: [],
    outcomeMoments: [],
    decision: { outcome: null, decidedSeq: null, decidedType: null },
    departed: false,
  });

describe("nextBaselines (rule 7)", () => {
  let checked = 0;

  it("B1: a mount on a known read → moment = its lastSeq, closedOver from its closed over", () => {
    const b = nextBaselines(null, KNOWN, read(KNOWN));
    expect(b).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(3)), batter: BATTER_CARD_BASELINE_NONE, sponsorsAtMount: new Set(), inningsBreaksAtMount: new Set() });
    checked++;
  });

  it("B2: a mount whose FOLD fell back → moment is the row's 20 and closedOver null; the first known read takes closedOver, so nothing stages", () => {
    const mount = fellBackSnapshot(KNOWN, ["fold"]);
    expect(mount.recent, "premise: the fallback's window is empty").toEqual([]);
    const b0 = nextBaselines(null, mount, read(mount));
    // A fold fallback makes the plan unknown too (`stageRead`: plan known ⇔ fold known): no sponsor proof (I1).
    expect(b0).toEqual({ moment: 20, closedOver: null, batter: null, sponsorsAtMount: null, inningsBreaksAtMount: null });
    const b1 = nextBaselines(b0, KNOWN, read(KNOWN));
    expect(b1).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(3)), batter: BATTER_CARD_BASELINE_NONE, sponsorsAtMount: null, inningsBreaksAtMount: null });
    expect(staged(KNOWN, b1), "nothing at or below 20, and over 3's card does not stage").toEqual([]);
    // Pair: B1's known mount on the same ledger stages the same nothing — the two mounts agree.
    expect(staged(KNOWN, nextBaselines(null, KNOWN, read(KNOWN)))).toEqual([]);
    // And the witness that "nothing" is the baselines' doing: mounted one over earlier, the FOUR and over 3's card stage.
    expect(staged(KNOWN, { moment: 17, closedOver: closedOverBaselineOf(closed(2)), batter: null, sponsorsAtMount: new Set(), inningsBreaksAtMount: new Set() }).map((m) => m.graphic ?? "slab")).toEqual([
      "slab",
      "slab",
      "endOfOver",
      "endOfOver",
    ]);
    checked++;
  });

  it("B3: a mount where only the CRICKET source fell back → moment set, closedOver null until the first cricket-known read", () => {
    const mount = fellBackSnapshot(KNOWN, ["cricket"]);
    const b0 = nextBaselines(null, mount, read(mount));
    expect(b0).toEqual({ moment: 20, closedOver: null, batter: null, sponsorsAtMount: new Set(), inningsBreaksAtMount: null });
    const stillFell = fellBackSnapshot({ ...KNOWN, lastSeq: 21 }, ["cricket"]);
    expect(nextBaselines(b0, stillFell, read(stillFell)), "a second cricket-unknown read takes nothing").toBe(b0);
    expect(nextBaselines(b0, KNOWN, read(KNOWN)).closedOver).toEqual(closedOverBaselineOf(closed(3)));
    checked++;
  });

  it("B4: a fall below closedOver on a known read lowers it", () => {
    const b0: StageBaselines = { moment: 20, closedOver: closedOverBaselineOf(closed(3)), batter: BATTER_CARD_BASELINE_NONE, sponsorsAtMount: null, inningsBreaksAtMount: null };
    const undone = snapshot({ ...KNOWN, lastSeq: 21, lastClosedOver: closed(2) });
    expect(nextBaselines(b0, undone, read(undone))).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(2)), batter: BATTER_CARD_BASELINE_NONE, sponsorsAtMount: null, inningsBreaksAtMount: null });
    checked++;
  });

  it("B5: a read whose cricket source fell back (position null) does not lower it", () => {
    const b0: StageBaselines = { moment: 20, closedOver: closedOverBaselineOf(closed(3)), batter: BATTER_CARD_BASELINE_NONE, sponsorsAtMount: null, inningsBreaksAtMount: null };
    const fell = fellBackSnapshot({ ...KNOWN, lastSeq: 21 }, ["cricket"]);
    expect(read(fell).positions.endOfOver, "premise: no evidence").toBeNull();
    expect(nextBaselines(b0, fell, read(fell))).toBe(b0);
    checked++;
  });

  it("B6: an unchanged read answers the same object", () => {
    const b0 = nextBaselines(null, KNOWN, read(KNOWN));
    expect(nextBaselines(b0, KNOWN, read(KNOWN))).toBe(b0);
    const later = snapshot({ ...KNOWN, lastSeq: 25, lastClosedOver: closed(4) });
    expect(nextBaselines(b0, later, read(later)), "a newer over never RAISES it, and the moment never moves").toBe(b0);
    checked++;
  });

  it("B7 (T3 review I1): sponsorsAtMount is the MOUNT's known plan's airing ids, never moved — a later airing does not join it; a mount whose PLAN fell back → null, and a later known read does not fill it", () => {
    const at = (seq: number) => ({ momentId: sponsorMomentId(seq, "over_end"), seq, cardId: "c", style: "chip" as const, holdMs: 8_000, breakKind: "over_end" });
    const card = { id: "c", sponsorId: "s", name: "Acme", logoUrl: null, tier: "partner" as const, onStream: true };
    const mounted = snapshot({ ...KNOWN, sponsorPlan: { cards: [card], airings: [at(18)] } });
    const b0 = nextBaselines(null, mounted, read(mounted));
    expect(b0.sponsorsAtMount).toEqual(new Set([sponsorMomentId(18, "over_end")]));
    const later = snapshot({ ...KNOWN, lastSeq: 26, sponsorPlan: { cards: [card], airings: [at(18), at(26)] } });
    expect(nextBaselines(b0, later, read(later)).sponsorsAtMount, "a later read never moves it").toBe(b0.sponsorsAtMount);
    const fell = fellBackSnapshot(mounted, ["plan"]);
    const f0 = nextBaselines(null, fell, read(fell));
    expect(f0.sponsorsAtMount, "the mount's plan fell back: nothing is proven").toBeNull();
    expect(nextBaselines(f0, later, read(later)).sponsorsAtMount, "and a later known read does not fill it").toBeNull();
    checked++;
  });

  it("B8 (T5 review m1): inningsBreaksAtMount is the MOUNT's known innings break seq, never moved — a later break does not join it; a mount whose CRICKET fell back → null, and a later known read does not fill it", () => {
    const brk = (seq: number) => ({ seq, inningsIndex: 0, target: null });
    const mounted = snapshot({ ...KNOWN, cricketInningsBreak: brk(18) });
    const b0 = nextBaselines(null, mounted, read(mounted));
    expect(b0.inningsBreaksAtMount).toEqual(new Set([18]));
    const later = snapshot({ ...KNOWN, lastSeq: 40, cricketInningsBreak: brk(40) });
    expect(nextBaselines(b0, later, read(later)).inningsBreaksAtMount, "a later read never moves it").toBe(b0.inningsBreaksAtMount);
    const none = nextBaselines(null, KNOWN, read(KNOWN));
    expect(KNOWN.cricketInningsBreak ?? null, "premise: no break at this mount").toBeNull();
    expect(none.inningsBreaksAtMount, "a known mount with no break: the empty set, not null").toEqual(new Set());
    const fell = fellBackSnapshot(mounted, ["cricket"]);
    const f0 = nextBaselines(null, fell, read(fell));
    expect(f0.inningsBreaksAtMount, "the mount's cricket fell back: nothing is proven").toBeNull();
    expect(nextBaselines(f0, later, read(later)).inningsBreaksAtMount, "and a later known read does not fill it").toBeNull();
    checked++;
  });

  it("checked every row (B1–B8)", () => {
    expect(checked).toBe(8);
  });
});
