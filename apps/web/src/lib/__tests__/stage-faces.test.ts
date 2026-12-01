// Per-sport overlay T3 (round 12, r9-I1; Calls, R40 rule 3, "what a kept item SHOWS") — `nextFaces`: the last good data
// per source. A kept item is drawn from it, never from the read that fell back. Snapshots are the loader's shapes
// (`fellBackSnapshot`), reads are `stageRead` over them.
import { describe, expect, it } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { fellBackSnapshot, snapshot } from "@/components/overlay/__tests__/_reads";
import { nextFaces, stageRead } from "../overlay-incoming";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type SponsorPlan } from "../sponsor-plan";
import type { OverlayClosedOver } from "../overlay-cricket";

const read = (d: OverlayLiveData) => stageRead(d, "cricket");
const closed = (over: number): OverlayClosedOver => ({ inningsIndex: 0, over, runs: 3, wickets: 0, score: "9/0", glyphs: [], batters: [] });
const planAt = (seq: number): SponsorPlan => ({
  cards: [{ id: "c", sponsorId: "s", name: "S", logoUrl: null, tier: "gold", onStream: true }],
  airings: [
    {
      momentId: sponsorMomentId(seq, "over_end"),
      seq,
      cardId: "c",
      // T4: the gold card's tier look, an over_end's (minor) hold.
      style: SPONSOR_STYLE_BY_TIER.gold,
      holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor,
      breakKind: "over_end",
    },
  ],
});
const A = snapshot({ lastSeq: 10, sponsorPlan: planAt(10), lastClosedOver: closed(1) });
const B = snapshot({ lastSeq: 16, sponsorPlan: planAt(16), lastClosedOver: closed(2) });

describe("nextFaces (r9-I1)", () => {
  let checked = 0;

  it("SF1: a known read → plan and cricket are this read's", () => {
    const f = nextFaces(null, A, read(A));
    expect(f.plan).toBe(A.sponsorPlan);
    expect(f.cricket).toBe(A);
    checked++;
  });

  it("SF2: a read whose PLAN fell back keeps the previous plan; pair: a KNOWN null plan (rotation off) replaces it", () => {
    const f0 = nextFaces(null, A, read(A));
    const fell = fellBackSnapshot(B, ["plan"]);
    expect(fell.sponsorPlan, "premise: the loader's fallback serves a null plan").toBeNull();
    expect(nextFaces(f0, fell, read(fell)).plan).toBe(A.sponsorPlan);
    const off = snapshot({ ...B, sponsorPlan: null });
    expect(nextFaces(f0, off, read(off)).plan).toBeNull();
    checked++;
  });

  it("SF3: a read whose CRICKET source fell back keeps the previous cricket face; a known one replaces it", () => {
    const f0 = nextFaces(null, A, read(A));
    const fell = fellBackSnapshot(B, ["cricket"]);
    const f1 = nextFaces(f0, fell, read(fell));
    expect(f1.cricket).toBe(A);
    expect(f1.plan, "the plan was known on that read").toBe(B.sponsorPlan);
    expect(nextFaces(f1, B, read(B)).cricket).toBe(B);
    checked++;
  });

  it("SF4: a FOLD fallback keeps both", () => {
    const f0 = nextFaces(null, A, read(A));
    const fell = fellBackSnapshot(B, ["fold"]);
    expect(nextFaces(f0, fell, read(fell))).toBe(f0);
    checked++;
  });

  it("SF5: a mount on a fallback (prev null) → that source's face is null until its first known read", () => {
    const fell = fellBackSnapshot(A, ["plan", "cricket"]);
    const f0 = nextFaces(null, fell, read(fell));
    expect(f0).toEqual({ plan: null, cricket: null });
    const f1 = nextFaces(f0, B, read(B));
    expect(f1.plan).toBe(B.sponsorPlan);
    expect(f1.cricket).toBe(B);
    checked++;
  });

  it("checked every row (SF1–SF5)", () => {
    expect(checked).toBe(5);
  });
});
