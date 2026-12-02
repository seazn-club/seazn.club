// Per-sport overlay T4 (R10; round 12, r9-I1) — the frame's title lockup is read from the LAST GOOD plan (`faces.plan`),
// never from the current read's: a read whose plan fell back serves `sponsorPlan: null`, and a lockup read from it would
// vanish for one read while the title sponsor is still on the stream. Each frame's `faces` come from the real
// `nextFaces` over the real `stageRead` of the loader's own snapshot shapes (`_reads`), as the core builds them.
import { describe, expect, it } from "vitest";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { nextFaces, stageRead, type StageFaces } from "@/lib/overlay-incoming";
import type { SponsorCard, SponsorPlan } from "@/lib/sponsor-plan";
import { fellBackSnapshot, snapshot } from "../../__tests__/_reads";
import { BASE_MODEL, keyMsg } from "../../designs/__tests__/_frame";
import { buildFrame, type FrameInputs } from "../build-frame";

const TITLE: SponsorCard = { id: "card-title", sponsorId: "s-title", name: "Title Co", logoUrl: null, tier: "title", onStream: true };
const GOLD: SponsorCard = { id: "card-gold", sponsorId: "s-gold", name: "Gold Co", logoUrl: null, tier: "gold", onStream: true };
const PLAN: SponsorPlan = { cards: [GOLD, TITLE], airings: [] };

const read = (d: OverlayLiveData) => stageRead(d, "cricket");
const frameFor = (data: OverlayLiveData, faces: StageFaces) =>
  buildFrame({
    sportKey: "cricket",
    host: "phone",
    live: data,
    model: BASE_MODEL,
    tick: [false, false],
    decision: { scene: null, card: null },
    showMatchCard: false,
    moment: null,
    phase: "hold",
    faces,
    slateMeta: null,
    sinceMountMs: 0,
    matchElapsed: null,
    clock: { label: null, reading: null },
    reducedMotion: false,
    msg: keyMsg,
  } satisfies FrameInputs);

describe("buildFrame — titleSponsor (T4, round 12)", () => {
  it("the title lockup survives a plan fallback: the same card on the known read and on the read whose plan fell back", () => {
    const known = snapshot({ lastSeq: 10, sponsorPlan: PLAN });
    const f0 = nextFaces(null, known, read(known));
    const first = frameFor(known, f0);
    expect(first.titleSponsor, "the known read: its ticked title card").toEqual(TITLE);

    const fell = fellBackSnapshot(snapshot({ lastSeq: 12, sponsorPlan: PLAN }), ["plan"]);
    expect(fell.sponsorPlan, "premise: the loader's plan fallback serves a null plan").toBeNull();
    const f1 = nextFaces(f0, fell, read(fell));
    expect(frameFor(fell, f1).titleSponsor, "the fallback read: still the last good plan's title").toEqual(TITLE);
  });

  it("pair: a KNOWN null plan (rotation off) → no lockup; a known plan with no ticked title → no lockup", () => {
    const known = snapshot({ lastSeq: 10, sponsorPlan: PLAN });
    const f0 = nextFaces(null, known, read(known));
    const off = snapshot({ lastSeq: 12, sponsorPlan: null });
    expect(frameFor(off, nextFaces(f0, off, read(off))).titleSponsor).toBeNull();
    const noTitle = snapshot({ lastSeq: 14, sponsorPlan: { cards: [GOLD], airings: [] } });
    expect(frameFor(noTitle, nextFaces(f0, noTitle, read(noTitle))).titleSponsor).toBeNull();
  });
});
