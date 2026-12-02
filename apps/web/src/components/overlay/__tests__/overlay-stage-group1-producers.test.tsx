// Per-sport overlay groups 1-2 G3 — the break card and MATCH WON through the REAL stage (AGENTS.md class 1: a producer proven
// only by its own unit test is declared, typed and green while nothing in production feeds it).
//
// What this proves, which `overlay-incoming.test.ts` cannot: the core hands `stageIncoming` the DESIGN's `breakCards` and
// `outcomeMoments`, the presented snapshot's decision and the departed flag, and the staged moment travels the REAL queue
// (`useMomentQueue`) to `frame.onAir` — the item the design draws. No design draws either moment until G4b / G5b, so the
// stage is mounted under a PROBE design (the `design-extensibility.test.ts` pattern: mock the designs module, the probe is
// football's row) that declares both and records the frame it is handed.
//
// The wire is the REAL one: a ledger built through the engine's own schemas → the loader's own pure body (`wireOf`) → the
// stage's `fetchOverlayFixture` (the network hop, stubbed — the channel is `_live-harness.ts`'s manual one). Expected values
// are the engine's: the break's size is the module's own declaration, the winner is the engine's outcome.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { breakSizeOf } from "@seazn/engine/sport";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import en from "@/dictionaries/en/public.json";
import type * as DesignsModule from "../designs";
import type { SportDesign } from "../designs/types";
import { momentIdOf } from "../moment-queue";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { HOME, AWAY, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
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

// football's row is the probe: the legacy bug's declarations, plus the break card, MATCH WON and the clock-goal break kinds.
// Its component draws nothing — the test reads the FRAME the stage handed it (`frameOf`), which is what a design draws from.
vi.mock("../designs", async (importOriginal) => {
  const orig = await importOriginal<typeof DesignsModule>();
  const { CLOCK_GOAL_BREAK_CARDS } = await import("../designs/clock-goal/break-cards");
  const probe: SportDesign = {
    ...orig.LEGACY_BUG_DESIGN,
    id: "probe" as SportDesign["id"],
    sports: ["football"],
    Component: () => null,
    draws: [...orig.LEGACY_BUG_DESIGN.draws, "break-card"],
    breakCards: CLOCK_GOAL_BREAK_CARDS.football!,
    outcomeMoments: ["matchWon"],
  };
  const table: Readonly<Record<string, SportDesign>> = { ...orig.DESIGN_BY_SPORT, football: probe };
  return {
    ...orig,
    DESIGN_BY_SPORT: table,
    designFor: (sportKey: string): SportDesign => (Object.hasOwn(table, sportKey) ? table[sportKey]! : orig.LEGACY_BUG_DESIGN),
  };
});

import { OverlayStage, type OverlayStageProps } from "../overlay-stage";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const dict = en as Record<string, string>;
let channel: ManualChannel;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  live.snapshot = null;
  channel = manualChannel();
  // The loopback phase endpoint never answers: the programme phase stays unknown.
  vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function props(initial: OverlayLiveData, over: Partial<OverlayStageProps> = {}): OverlayStageProps {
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
    ...over,
  };
}

/** What the stage put ON AIR over `ms` (one look per 250 ms of page time): each moment's queue id, once, in order, with its
 *  on-air kind and the moment itself. A sponsor is no moment and is skipped. */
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
const airedIds = async (island: { tree: () => ReactElement[] }, ms: number): Promise<string[]> => (await onAirOver(island, ms)).map((a) => a.id);

/** A mounted stage that then receives `next`: the read a change message on its channel triggers. */
async function mountThenRead(sportKey: string, mount: OverlayLiveData, next: OverlayLiveData, over: Partial<OverlayStageProps> = {}) {
  live.snapshot = mount;
  const island = renderIsland<OverlayStageProps>(OverlayStage, props(mount, { sportKey, ...over }), expandDesigns);
  await vi.advanceTimersByTimeAsync(0);
  live.snapshot = next;
  channel.changed();
  await vi.advanceTimersByTimeAsync(0);
  return island;
}
const started = (): LedgerRig => {
  const rig = newLedger("football");
  rig.add("core.start", {});
  rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
  return rig;
};

describe("the break card: design.breakCards → stageIncoming → the queue → frame.onAir", () => {
  it("a half-time whistle after the mount airs ONE break card on the frame, with the ENGINE's break and its declared size", async () => {
    const rig = started();
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const before = wireOf(rig);
    const ht = rig.add("football.period", { phase: "HT" });
    const island = await mountThenRead("football", before, wireOf(rig));
    const aired = await onAirOver(island, 12_000);
    expect(aired.map((a) => a.id), "the break card is the only moment: the goal was before the mount").toEqual([`${ht.seq}:breakCard`]);
    expect(aired[0]!.kind, "an item of the design's break-card kind reached frame.onAir").toBe("break-card");
    expect(aired[0]!.moment.breakCard).toEqual({ kind: "half_time", size: breakSizeOf(rig.module.naturalBreaks as never, "half_time") });
  });

  it("a page mounted AFTER the whistle (the mount snapshot already holds it) airs nothing for it", async () => {
    const rig = started();
    rig.add("football.period", { phase: "HT" });
    const mounted = wireOf(rig);
    const island = await mountThenRead("football", mounted, wireOf(rig));
    expect(await airedIds(island, 12_000)).toEqual([]);
  });

  it("hockey keeps the legacy bug: the SAME kind of whistle raises no card (its design declares no break card), whatever the wire carries", async () => {
    const rig = newLedger("hockey", { variant: "fih-shootout" });
    rig.add("core.start", {});
    rig.add("hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    const before = wireOf(rig);
    const d = rig.summary().detail as { nextAdvance: string };
    rig.add("hockey.period.advance", { to: d.nextAdvance });
    const after = wireOf(rig);
    expect(after.recent?.some((e) => e.derived?.breaksOpened !== undefined), "premise: the wire carries the break").toBe(true);
    const island = await mountThenRead("hockey", before, after);
    expect(await airedIds(island, 12_000)).toEqual([]);
  });
});

describe("MATCH WON: design.outcomeMoments + the presented decision + departed → frame.onAir", () => {
  /** A football walk the ENGINE reads as a win, with the snapshot just before its deciding event and the one that carries it. */
  function decided(): { before: OverlayLiveData; after: OverlayLiveData; seq: number; winner: string } {
    for (let seed = 1; seed <= 24; seed++) {
      const probe = newLedger("football");
      const rig = newLedger("football");
      for (const ev of walkToDecision("football", probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
      if ((rig.fold().outcome as { kind?: string } | null)?.kind !== "win") continue;
      const seq = rig.events.at(-1)!.seq;
      const winner = (rig.fold().outcome as { winner?: string }).winner;
      if (typeof winner !== "string") throw new Error("premise: the engine's win names its winner");
      return { before: wireOf(rig, { lastSeq: seq - 1 }), after: wireOf(rig), seq, winner };
    }
    throw new Error("premise: no football walk in 24 seeds decided a win");
  }

  it("a win decided after the mount airs MATCH WON once, on the deciding seq, as a moment on the frame", async () => {
    const { before, after, seq, winner } = decided();
    expect(after.outcome, "premise: the wire's outcome is the engine's win").toMatchObject({ kind: "win" });
    const island = await mountThenRead("football", before, after);
    const aired = await airedIds(island, 20_000);
    expect(aired.filter((id) => id === `${seq}:matchWon:${winner}`), "MATCH WON aired exactly once").toHaveLength(1);
  });

  it("a departed side (the page's own `sides[].departed`) airs no MATCH WON, with the SAME wire", async () => {
    const { before, after, seq, winner } = decided();
    const island = await mountThenRead("football", before, after, {
      sides: [
        { id: HOME, name: "Home XI" },
        { id: AWAY, name: "Away XI", departed: "withdrawn" },
      ],
    });
    expect(await airedIds(island, 20_000)).not.toContain(`${seq}:matchWon:${winner}`);
  });

  it("a page mounted on the decided fixture airs nothing", async () => {
    const { after } = decided();
    const island = await mountThenRead("football", after, after);
    expect(await airedIds(island, 20_000)).toEqual([]);
  });

  it("a settle undone and redone through the REAL queue: the OTHER winner airs a second MATCH WON; the same winner again does not (review I-4)", async () => {
    const rig = started();
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "H1", elapsed: 200 } });
    rig.add("football.period", { phase: "HT" });
    const mounted = wireOf(rig);
    const ft = rig.add("football.period", { phase: "FT" });
    const wonIds = (ids: string[]) => ids.filter((id) => id.includes(":matchWon"));
    const read = async (island: { tree: () => ReactElement[] }, next: OverlayLiveData) => {
      live.snapshot = next;
      channel.changed();
      await vi.advanceTimersByTimeAsync(0);
      return wonIds(await airedIds(island, 20_000));
    };
    live.snapshot = mounted;
    const island = renderIsland<OverlayStageProps>(OverlayStage, props(mounted), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    expect(await read(island, wireOf(rig)), "the level whistle: a draw airs no MATCH WON").toEqual([]);
    const s1 = rig.add("core.settle", { winner: HOME, method: "organiser" });
    expect(await read(island, wireOf(rig)), "the settle to HOME: one MATCH WON, keyed on the whistle's seq and the winner").toEqual([`${ft.seq}:matchWon:${HOME}`]);
    rig.voidOf(s1);
    expect(await read(island, wireOf(rig)), "undone: the draw again, nothing new").toEqual([]);
    const s2 = rig.add("core.settle", { winner: AWAY, method: "organiser" });
    expect(await read(island, wireOf(rig)), "redone to AWAY: a SECOND MATCH WON (a different id)").toEqual([`${ft.seq}:matchWon:${AWAY}`]);
    rig.voidOf(s2);
    expect(await read(island, wireOf(rig)), "undone again").toEqual([]);
    rig.add("core.settle", { winner: AWAY, method: "organiser" });
    expect(await read(island, wireOf(rig)), "AWAY again: the id already aired, so no third MATCH WON").toEqual([]);
  });

  it("hockey (the legacy bug: outcomeMoments is empty) airs no MATCH WON for the same kind of decision", async () => {
    let checked = 0;
    for (let seed = 1; seed <= 24 && checked === 0; seed++) {
      const probe = newLedger("hockey", { variant: "fih-shootout" });
      const rig = newLedger("hockey", { variant: "fih-shootout" });
      for (const ev of walkToDecision("hockey", probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
      if ((rig.fold().outcome as { kind?: string } | null)?.kind !== "win") continue;
      const seq = rig.events.at(-1)!.seq;
      const island = await mountThenRead("hockey", wireOf(rig, { lastSeq: seq - 1 }), wireOf(rig));
      // The id carries the winner (`<seq>:matchWon:<winner>`), so assert on the KIND's id prefix: no MATCH WON at all.
      expect((await airedIds(island, 20_000)).filter((id) => id.startsWith(`${seq}:matchWon`)), `hockey seed ${seed}`).toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity: a decided hockey win was driven").toBe(1);
  });
});
