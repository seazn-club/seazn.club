// Groups 1-2 G5b fix round (review I-4) - R11 on the set design: a break's CARD airs first and that break's SPONSOR after it, whichever the
// queue was handed first. The order under test is `setDesign(sport).breakOrder` (the design's own declaration), driven through the REAL queue
// reducer (`QueueDrive` over `momentQueueReducer`) with the REAL producers' moments: the break card `breakCardMoment` raises over a real
// ledger's window, and the sponsor `sponsorMoments` raises from a plan for the same break. The expected order is the ruling's, never the design's:
// card, then sponsor. Counted over every walk of every set sport, in both arrival orders.
import { describe, expect, it } from "vitest";
import { sponsorMoments, type OverlayMoment } from "@/lib/overlay-moments";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type SponsorCard, type SponsorPlan } from "@/lib/sponsor-plan";
import { INITIAL, momentIdOf } from "../../../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../../../moment-timing";
import { QueueDrive } from "../../../__tests__/_queue-drive";
import { setDesign } from "../set-design";
import { breakCardsOf, setWalks } from "./_set-card-frames";
import { SET_SPORTS, setFrame } from "./_set-frames";

const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title", logoUrl: null, tier: "title", onStream: true };

/** The break's sponsor moment through the real `sponsorMoments`, sized by the engine's own declaration carried on the card. */
function sponsorFor(card: OverlayMoment): OverlayMoment {
  const { kind, size } = card.breakCard!;
  const plan: SponsorPlan = {
    cards: [TITLE],
    airings: [{ momentId: sponsorMomentId(card.seq, kind), seq: card.seq, cardId: TITLE.id, style: SPONSOR_STYLE_BY_TIER[TITLE.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE[size], breakKind: kind }],
  };
  const moment = sponsorMoments(plan)[0];
  if (moment === undefined) throw new Error("premise: the plan raises the break's sponsor");
  return moment;
}

describe("R11 - the set design airs a break's card first and its sponsor after, whichever arrives first (the design's own breakOrder, the real queue)", () => {
  it("every set sport's walks: [card, sponsor] and [sponsor, card] both air card then sponsor (counted)", () => {
    let checked = 0;
    const sports = new Set<string>();
    for (const w of setWalks()) {
      const card = breakCardsOf(setFrame(w.rig)).filter((m) => m.breakCard?.kind === w.kind).at(-1);
      expect(card, `${w.name}: the real producer raises the card`).toBeDefined();
      const sponsor = sponsorFor(card!);
      const { breakOrder } = setDesign(w.sport);
      for (const arrival of [[card!, sponsor], [sponsor, card!]] as const) {
        const d = new QueueDrive(INITIAL, 0);
        d.step({ type: "enqueue", moments: arrival, now: 0, foldMs: OVERLAY_MOMENT_FOLD_MS, holdMs: OVERLAY_MOMENT_HOLD_MS, breakOrder });
        d.runOut(OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS);
        expect(d.airings.map((a) => a.id), `${w.name}: arrival ${arrival.map((m) => m.graphic).join(", ")}`).toEqual([momentIdOf(card!), momentIdOf(sponsor)]);
        checked++;
      }
      sports.add(w.sport);
    }
    expect([...sports].sort(), "every set sport").toEqual([...SET_SPORTS].sort());
    expect(checked, "walks x two arrival orders").toBe(16);
  });
});
