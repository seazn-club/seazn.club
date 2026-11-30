// Per-sport overlay T3 (Calls, R40 rule 7; r7-m1, r8-I2) — the stage's mount baselines, `nextBaselines`. The moment
// baseline is the MOUNT snapshot's row `lastSeq`, which no fallback touches; the closed-over baseline comes from the first
// snapshot whose cricket source is known, and follows a fall. Every snapshot is built the way the loader builds one
// (`fellBackSnapshot`: the source's fields emptied AND named), and every read is `stageRead` over the same snapshot.
//
// Single sport (cricket): the closed-over baseline is cricket's alone; the moment baseline is sport-free.
import { describe, expect, it } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { fellBackSnapshot, snapshot } from "@/components/overlay/__tests__/_reads";
import { LEGACY_BUG_DESIGN } from "@/components/overlay/designs/legacy-bug/legacy-bug-design";
import { nextBaselines, stageIncoming, stageRead, type StageBaselines } from "../overlay-incoming";
import { closedOverBaselineOf } from "../overlay-end-of-over";
import type { OverlayClosedOver } from "../overlay-cricket";
import type { RecentEvent } from "../overlay-recent-types";

const msg = (key: string) => key;
const SIDES: [string, string] = ["HAW", "ROY"];
const closed = (over: number): OverlayClosedOver => ({ inningsIndex: 0, over, runs: 6, wickets: 0, score: "18/0", glyphs: [], batters: [] });
const ball = (seq: number, payload: RecentEvent["payload"] = {}): RecentEvent => ({ seq, type: "cricket.ball", at: "2026-11-30T10:00:00.000Z", payload });

/** A full known window up to seq 20, over 3 closed at 18 by a FOUR — the ledger every mount below shares. */
const WINDOW = [13, 14, 15, 16, 17, 19, 20].map((s) => ball(s)).concat([ball(18, { boundary: 4, runs: 4 })]).sort((a, b) => a.seq - b.seq);
const KNOWN: OverlayLiveData = snapshot({ lastSeq: 20, recent: WINDOW, lastClosedOver: closed(3), scoringStarted: true });

const read = (d: OverlayLiveData) => stageRead(d, "cricket");
/** What the core stages from `d` under `b` (the legacy design's beat and draws). */
const staged = (d: OverlayLiveData, b: StageBaselines) =>
  stageIncoming({
    sportKey: "cricket",
    recent: d.recent,
    lastClosedOver: d.lastClosedOver,
    cricketToss: d.cricketToss,
    scoringStarted: d.scoringStarted === true,
    sponsorPlan: d.sponsorPlan ?? null,
    momentBaseline: b.moment,
    closedOverBaseline: b.closedOver,
    overCard: LEGACY_BUG_DESIGN.overCard,
    draws: LEGACY_BUG_DESIGN.draws,
    read: read(d),
    msg,
    sideShorts: SIDES,
    sideNames: SIDES,
    showMatchCard: false,
    awaitingDelay: false,
  });

describe("nextBaselines (rule 7)", () => {
  let checked = 0;

  it("B1: a mount on a known read → moment = its lastSeq, closedOver from its closed over", () => {
    const b = nextBaselines(null, KNOWN, read(KNOWN));
    expect(b).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(3)) });
    checked++;
  });

  it("B2: a mount whose FOLD fell back → moment is the row's 20 and closedOver null; the first known read takes closedOver, so nothing stages", () => {
    const mount = fellBackSnapshot(KNOWN, ["fold"]);
    expect(mount.recent, "premise: the fallback's window is empty").toEqual([]);
    const b0 = nextBaselines(null, mount, read(mount));
    expect(b0).toEqual({ moment: 20, closedOver: null });
    const b1 = nextBaselines(b0, KNOWN, read(KNOWN));
    expect(b1).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(3)) });
    expect(staged(KNOWN, b1), "nothing at or below 20, and over 3's card does not stage").toEqual([]);
    // Pair: B1's known mount on the same ledger stages the same nothing — the two mounts agree.
    expect(staged(KNOWN, nextBaselines(null, KNOWN, read(KNOWN)))).toEqual([]);
    // And the witness that "nothing" is the baselines' doing: mounted one over earlier, the FOUR and over 3's card stage.
    expect(staged(KNOWN, { moment: 17, closedOver: closedOverBaselineOf(closed(2)) }).map((m) => m.graphic ?? "slab")).toEqual([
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
    expect(b0).toEqual({ moment: 20, closedOver: null });
    const stillFell = fellBackSnapshot({ ...KNOWN, lastSeq: 21 }, ["cricket"]);
    expect(nextBaselines(b0, stillFell, read(stillFell)), "a second cricket-unknown read takes nothing").toBe(b0);
    expect(nextBaselines(b0, KNOWN, read(KNOWN)).closedOver).toEqual(closedOverBaselineOf(closed(3)));
    checked++;
  });

  it("B4: a fall below closedOver on a known read lowers it", () => {
    const b0: StageBaselines = { moment: 20, closedOver: closedOverBaselineOf(closed(3)) };
    const undone = snapshot({ ...KNOWN, lastSeq: 21, lastClosedOver: closed(2) });
    expect(nextBaselines(b0, undone, read(undone))).toEqual({ moment: 20, closedOver: closedOverBaselineOf(closed(2)) });
    checked++;
  });

  it("B5: a read whose cricket source fell back (position null) does not lower it", () => {
    const b0: StageBaselines = { moment: 20, closedOver: closedOverBaselineOf(closed(3)) };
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

  it("checked every row (B1–B6)", () => {
    expect(checked).toBe(6);
  });
});
