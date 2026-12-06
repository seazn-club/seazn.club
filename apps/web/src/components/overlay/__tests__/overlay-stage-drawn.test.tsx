// Per-sport overlay group 3, H1 — DRAW through the REAL stage (AGENTS.md class 1: a producer proven only by its own unit test is
// declared, typed and green while nothing in production feeds it).
//
// What this proves, which `overlay-incoming.test.ts` and `outcome-moments.test.ts` cannot: the core hands `stageIncoming` the
// DESIGN's `outcomeMoments`, so a design that lists `"matchDrawn"` gets the DRAW moment staged from the REAL wire (a ledger built
// through the engine's own schemas → the loader's own pure body, `wireOf`), and it travels the REAL queue (`useMomentQueue`) to
// `frame.onAir`. No registered design lists `"matchDrawn"` until group 3's switches (H6-H8), so the football design is injected
// with it through the designs table's one lookup (`overlay-stage-card-region.test.tsx`'s pattern) — and the same wire under the
// UNinjected shipped design is the negative pair: the design's list is the only gate.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import en from "@/dictionaries/en/public.json";
import { HOME, AWAY, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import type * as DesignsModule from "../designs";
import { momentIdOf } from "../moment-queue";
import { expandDesigns, frameOf } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";

const live = vi.hoisted(() => ({ snapshot: null as unknown, injected: false }));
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
vi.mock("../designs", async (importOriginal) => {
  const orig = await importOriginal<typeof DesignsModule>();
  return {
    ...orig,
    designFor: (k: string) => {
      const real = orig.designFor(k);
      return live.injected ? { ...real, outcomeMoments: [...real.outcomeMoments, "matchDrawn" as const] } : real;
    },
  };
});

import { OverlayStage, type OverlayStageProps } from "../overlay-stage";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const dict = en as Record<string, string>;
let channel: ManualChannel;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  live.snapshot = null;
  live.injected = false;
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

const props = (initial: OverlayLiveData, over: Partial<OverlayStageProps> = {}): OverlayStageProps => ({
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
  ...over,
});

/** Each moment the stage put on air over `ms`, once, in order: its queue id, its on-air kind and the moment. */
async function onAirOver(island: { tree: () => ReactElement[] }, ms: number) {
  const seen: { id: string; kind: string; moment: OverlayMoment }[] = [];
  for (let t = 0; t <= ms; t += 250) {
    const onAir = frameOf(island.tree())?.onAir ?? null;
    if (onAir !== null && onAir.kind !== "sponsor") {
      const id = momentIdOf(onAir.moment);
      if (seen[seen.length - 1]?.id !== id) seen.push({ id, kind: onAir.kind, moment: onAir.moment });
    }
    await vi.advanceTimersByTimeAsync(250);
  }
  return seen;
}

/** A page mounted on `mount` that then receives `next`. */
async function mountThenRead(mount: OverlayLiveData, next: OverlayLiveData, over: Partial<OverlayStageProps> = {}) {
  live.snapshot = mount;
  const island = renderIsland<OverlayStageProps>(OverlayStage, props(mount, over), expandDesigns);
  await vi.advanceTimersByTimeAsync(0);
  live.snapshot = next;
  channel.changed();
  await vi.advanceTimersByTimeAsync(0);
  return island;
}

/** A football match level at full time: the wire one event before the whistle and the whistle's. */
function level() {
  const rig = newLedger("football");
  rig.add("core.start", {});
  rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
  rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
  rig.add("football.period", { phase: "HT" });
  const mounted = wireOf(rig);
  const ft = rig.add("football.period", { phase: "FT" });
  return { rig, ft, mounted, decided: wireOf(rig) };
}
const drawnIds = (aired: { id: string }[]) => aired.map((a) => a.id).filter((id) => id.includes(":matchDrawn"));

describe("DRAW: design.outcomeMoments + the presented decision → the real queue → frame.onAir", () => {
  it("a design that lists matchDrawn: a level whistle after the mount airs ONE DRAW, on the deciding seq, as a moment on the frame — and a shipped design (no draw listed) airs none from the SAME wire", async () => {
    const { ft, mounted, decided } = level();
    expect(decided.outcome, "premise: the engine reads a draw").toMatchObject({ kind: "draw" });
    expect(decided.decidedSeq, "premise: the wire's deciding seq is the whistle's").toBe(ft.seq);

    live.injected = true;
    const aired = await onAirOver(await mountThenRead(mounted, decided), 20_000);
    expect(drawnIds(aired), "DRAW aired exactly once, keyed on the deciding seq").toEqual([`${ft.seq}:matchDrawn`]);
    const draw = aired.find((a) => a.id === `${ft.seq}:matchDrawn`)!;
    expect(draw.kind, "an item of the moment kind reached frame.onAir").toBe("moment");
    expect(draw.moment.graphic).toBe("matchDrawn");
    expect(draw.moment.headline, "the dictionary's word").toBe(dict["overlay.moment.draw"]);
    expect(dict["overlay.moment.draw"], "premise: the word exists").toBe("DRAW");

    // The negative pair: the same wire, the shipped football design (it lists only matchWon): the design's list is the gate.
    live.injected = false;
    const shipped = await onAirOver(await mountThenRead(mounted, decided), 20_000);
    expect(drawnIds(shipped)).toEqual([]);
  });

  it("a page mounted on the decided fixture airs nothing, and a departed side (the page's own `sides[].departed`) airs no DRAW", async () => {
    const { mounted, decided } = level();
    live.injected = true;
    expect(drawnIds(await onAirOver(await mountThenRead(decided, decided), 20_000)), "mounted on the decision").toEqual([]);
    const departed = await mountThenRead(mounted, decided, {
      sides: [
        { id: HOME, name: "Home XI" },
        { id: AWAY, name: "Away XI", departed: "withdrawn" },
      ],
    });
    expect(drawnIds(await onAirOver(departed, 20_000)), "a departed side").toEqual([]);
  });

  it("a draw settled into a win (the organiser's settle) airs no DRAW — and with matchWon listed beside it, ONE MATCH WON: one end moment per decision", async () => {
    const { rig, ft, mounted } = level();
    rig.add("core.settle", { winner: HOME, method: "organiser" });
    const settled = wireOf(rig);
    expect(settled.outcome, "premise: a settlement outranks the draw").toMatchObject({ kind: "win", winner: HOME });
    live.injected = true;
    const aired = await onAirOver(await mountThenRead(mounted, settled), 20_000);
    expect(drawnIds(aired), "the kind refuses DRAW").toEqual([]);
    expect(aired.map((a) => a.id).filter((id) => id.includes(":matchWon")), "MATCH WON airs once for the settle").toEqual([`${ft.seq}:matchWon:${HOME}`]);
  });
});
