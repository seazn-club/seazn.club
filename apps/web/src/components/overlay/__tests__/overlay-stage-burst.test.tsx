// G10 F1 (review M10): the burst, through the REAL stage and hook — not only the reducer. The pure reducer's rule (moment-queue-burst.test.ts)
// is blind to a wiring slip: `useMomentQueue` handing the queue the wrong hold, the stage dropping a batch, the timer re-arming from
// the wrong deadline. Here a football page is mounted, SIX goals land in ONE read (the engine's own ledger through `wireOf`), and the
// design's frame is sampled every 250 ms of page time: what airs is what the queue put on `frame.onAir`.
//   - none is dropped: all six air, in order, each exactly once (live play never skips);
//   - the burst is compressed: the sixth starts when the rule says (5 fold pairs + the five compressed holds), far inside what six
//     full dwells would cost;
//   - the lone goal that follows holds in full: no residual compression.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import en from "@/dictionaries/en/public.json";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { momentIdOf } from "../moment-queue";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS } from "../moment-timing";
import { expandDesigns, frameOf } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";

const live = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("@/components/public-site/live-score-data", async () => {
  const actual = await vi.importActual<typeof import("@/components/public-site/live-score-data")>("@/components/public-site/live-score-data");
  return {
    ...actual,
    fetchOverlayFixture: vi.fn(async () => {
      if (live.snapshot === null) throw new Error("test: no snapshot scripted");
      return live.snapshot;
    }),
  };
});

import { OverlayStage, type OverlayStageProps } from "../overlay-stage";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const dict = en as Record<string, string>;
const F = OVERLAY_MOMENT_FOLD_MS;
const H = OVERLAY_MOMENT_HOLD_MS;
const SAMPLE = 250;
let channel: ManualChannel;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  live.snapshot = null;
  channel = manualChannel();
  vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function props(initial: OverlayLiveData): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey: "football",
    sides: [
      { id: HOME, name: "Home XI" },
      { id: AWAY, name: "Away XI" },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    liveDeps: channel.deps,
  };
}

const started = (): LedgerRig => {
  const rig = newLedger("football");
  rig.add("core.start", {});
  rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  return rig;
};
const goal = (rig: LedgerRig, by: string, at: number) => rig.add("football.goal", { by, scorer: by === HOME ? "H-p4" : "A-p4", at: { period: "H1", elapsed: at } });

/** Each moment's id, the page time it FIRST reached `frame.onAir` and the time it left it, sampled every 250 ms. */
async function airingsOver(island: { tree: () => ReactElement[] }, ms: number) {
  const out: { id: string; from: number; to: number }[] = [];
  for (let t = 0; t <= ms; t += SAMPLE) {
    const onAir = frameOf(island.tree())?.onAir ?? null;
    const id = onAir !== null && onAir.kind === "moment" ? momentIdOf(onAir.moment) : null;
    const open = out.at(-1);
    if (id !== null && open?.id !== id) out.push({ id, from: t, to: t });
    else if (id !== null && open !== undefined) open.to = t;
    await vi.advanceTimersByTimeAsync(SAMPLE);
  }
  return out;
}

describe("a burst of goals through the real stage and hook", () => {
  it("six goals in ONE read: every slab (a football goal is two beats of ONE event) airs once, in order, on the rule's schedule; the next lone goal holds in full", async () => {
    const rig = started();
    const mounted = wireOf(rig);
    live.snapshot = mounted;
    const island = renderIsland<OverlayStageProps>(OverlayStage, props(mounted), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    const seqs: number[] = [];
    for (let i = 0; i < 6; i++) seqs.push(goal(rig, i % 2 === 0 ? HOME : AWAY, 60 + i).seq);
    live.snapshot = wireOf(rig);
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    const aired = await airingsOver(island, 20_000);
    expect(aired.map((a) => a.id), "live play drops nothing: six goals x two beats, once each, in order").toEqual(
      seqs.flatMap((q) => [`${q}:goal`, `${q}:goal.bis`]),
    );
    // The rule's schedule, worked by hand: a slab costs its two folds (500) and its hold. The hold halves per OTHER event with a slab behind,
    // floored at a quarter of the full hold: events 1-4 (5,4,3,2 behind) hold 500; event 5 (1 behind) holds 1000; the last holds 2000; both
    // beats of an event hold the same. So slab starts: 8 slabs at 1000 apiece, then two at 1500 apiece, then the last two at 2500.
    expect(aired.map((a) => a.from), "when each slab's first frame reached the screen").toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9500, 11000, 13500]);
    // Uncompressed, the same twelve slabs would start 2500 ms apart: the last at 27 500, not 13 500.
    expect(aired[11]!.from, "against twelve full dwells").toBeLessThan(11 * (2 * F + H));
    // After the backlog, a lone goal holds the full constant: no residual compression.
    const lone = goal(rig, HOME, 400);
    live.snapshot = wireOf(rig);
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    const after = await airingsOver(island, 8_000);
    expect(after.map((a) => a.id)).toEqual([`${lone.seq}:goal`, `${lone.seq}:goal.bis`]);
    for (const a of after) expect(a.to - a.from, `${a.id}: on screen for its full hold (sampled, one sample of slack)`).toBeGreaterThanOrEqual(H - SAMPLE);
  });
});
