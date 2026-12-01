// Per-sport overlay T3 — `onAirOf`, the ONE item on air (moved to `core/on-air.ts`; T1's rows stay in build-frame.test.ts).
// The rows here are T3's: the innings and batter cards, and round 12's faces (r9-I1) — a sponsor is drawn from the plan
// the CORE hands it (`faces.plan`, the last good one), so a card kept across a plan fallback is still drawn, and a card
// that plan lacks draws nothing rather than a blank box.
import { describe, expect, it } from "vitest";
import { sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type SponsorPlan } from "@/lib/sponsor-plan";
import { nextFaces, stageRead } from "@/lib/overlay-incoming";
import { momentIdOf } from "../../moment-queue";
import { fellBackSnapshot, snapshot } from "../../__tests__/_reads";
import { onAirOf } from "../on-air";

const CARD = { id: "c1", sponsorId: "s1", name: "Quay", logoUrl: null, tier: "gold" as const, onStream: true };
/** T4: the card's tier's look, an over_end's (minor) hold. */
const look = { style: SPONSOR_STYLE_BY_TIER[CARD.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor };
const PLAN: SponsorPlan = {
  cards: [CARD],
  airings: [{ momentId: sponsorMomentId(30, "over_end"), seq: 30, cardId: CARD.id, style: look.style, holdMs: look.holdMs, breakKind: "over_end" }],
};
const sponsor = sponsorMoments(PLAN)[0]!;
const innings: OverlayMoment = { seq: 120, kind: "inningsCard", graphic: "inningsCard", tone: "led", headline: "INNINGS", source: "cricket" };
const batter: OverlayMoment = { seq: 1003, kind: "batterCard", graphic: "batterCard", tone: "led", headline: "NEW BATTER", retractBy: "batterCard", source: "cricket" };

describe("onAirOf — T3's kinds", () => {
  it("the innings card and the batter card each air as their own item", () => {
    expect(onAirOf(innings, PLAN)).toEqual({ kind: "innings-card", moment: innings });
    expect(onAirOf(batter, PLAN)).toEqual({ kind: "batter-card", moment: batter });
  });
});

describe("onAirOf — the sponsor is drawn from the faces' plan (round 12, r9-I1)", () => {
  it("a sponsor kept across a read whose plan FELL BACK is drawn from faces.plan, not from that read's null plan", () => {
    const good = snapshot({ lastSeq: 30, sponsorPlan: PLAN });
    const fell = fellBackSnapshot({ ...good, lastSeq: 31 }, ["plan"]);
    const faces = nextFaces(nextFaces(null, good, stageRead(good, "cricket")), fell, stageRead(fell, "cricket"));
    expect(fell.sponsorPlan, "premise: the read's own plan is null").toBeNull();
    expect(onAirOf(sponsor, faces.plan)).toEqual({ kind: "sponsor", momentId: momentIdOf(sponsor), card: CARD, style: look.style });
    // Pair: the read's own plan draws nothing — what the core drew before the faces.
    expect(onAirOf(sponsor, fell.sponsorPlan ?? null)).toBeNull();
  });

  it("a card the faces' plan lacks (a real undo on a KNOWN plan) draws nothing — never a blank box", () => {
    const known = snapshot({ lastSeq: 32, sponsorPlan: { cards: [], airings: [] } });
    const faces = nextFaces(null, known, stageRead(known, "cricket"));
    expect(onAirOf(sponsor, faces.plan)).toBeNull();
  });
});
