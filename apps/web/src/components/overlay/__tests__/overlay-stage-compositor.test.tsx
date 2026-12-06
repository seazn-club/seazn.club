// R2005 — the stage's compositor-host wiring, through the REAL OverlayStage under the effect-running harness:
//
//  - the scene layer: never without the host or an override (an OBS page shows none); with one, the backdrop is the
//    canvas's FIRST child, before the template, and the scene picks the card (`sceneFor`)
//  - moments follow the active scene's `momentsFire` (Final discards, Reconnecting shows) — the stage's own wiring of
//    A3's rule, so a stage that hard-codes `discard: false` (M12) or `true` (M6) goes red here as well as in e2e
//  - the host: ready, the alive beat across a scene change and a reconnect, the relay read access, one read per change
//    and none on a clock (per-sport overlay T2: no poll on any host); and without it (OBS): no console line, no
//    loopback request, the public read
//  - carrom's toss reaches the design's frame (change 11's seam: the stage hands `data.carromToss` on; the toss card is the design's, not the warming card's)
//
// Substitutions: `fetchOverlayFixture` (the overlay route) and `fetch` (the loopback endpoint) are stubbed — the
// network hop — and the realtime channel is `_live-harness.ts`'s manual one (joins, proves life every keepalive, and
// carries a change when the test sends one). Everything between them and the tree is production code.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { expandDesigns, frameOf } from "./_design-tree";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import en from "@/dictionaries/en/public.json";
import { OVERLAY_SCENES, type SceneId } from "../overlay-scenes";
import { manualChannel, type ManualChannel } from "./_live-harness";

const live = vi.hoisted(() => ({ calls: [] as unknown[][], next: null as null | (() => unknown) }));
vi.mock("@/components/public-site/live-score-data", async () => {
  const actual = await vi.importActual<typeof import("@/components/public-site/live-score-data")>(
    "@/components/public-site/live-score-data",
  );
  return {
    ...actual,
    fetchOverlayFixture: vi.fn(async (...args: unknown[]) => {
      live.calls.push(args);
      return live.next ? live.next() : (args[0] as never);
    }),
  };
});

import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { OverlaySceneBackdrop } from "../overlay-scene";

const NOW = 1_700_000_000_000;
const dict = en as Record<string, string>;
let lines: string[] = [];
let loopback: string[] = [];
let phases: Array<{ phase: string; seq: number }> = [];
let channel: ManualChannel;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  lines = [];
  loopback = [];
  phases = [];
  live.calls = [];
  // The overlay route's answer when a test scripts none: the stage's own first paint (lastSeq 1). A read BELOW the
  // server render's lastSeq is dropped (R40), so a junk default would make every heartbeat re-read.
  live.next = () => snap();
  channel = manualChannel();
  vi.spyOn(console, "info").mockImplementation((...a: unknown[]) => void lines.push(String(a[0])));
  vi.stubGlobal("fetch", (url: string, init: { signal: AbortSignal }) => {
    loopback.push(url);
    const next = phases.shift();
    if (next) return Promise.resolve(new Response(JSON.stringify(next), { status: 200 }));
    return new Promise<Response>((_, reject) =>
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
    );
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const snap = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: { perSide: [{ entrantId: "home", line: "1" }, { entrantId: "away", line: "0" }] },
  outcome: null,
  lastSeq: 1,
  venueTz: "UTC",
  recent: [],
  ...over,
});
const SLATES: Record<"warming" | "live" | "ended", Partial<OverlayLiveData>> = {
  warming: { status: "scheduled", summary: null, lastSeq: null },
  live: {},
  ended: { status: "decided", outcome: { kind: "win", winner: "home" } as never },
};

function props(over: Partial<OverlayStageProps> = {}): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: snap(),
    realtime: false,
    sportKey: "football",
    sides: [
      { id: "home", name: "Kings" },
      { id: "away", name: "Royals" },
    ],
    startLabel: null,
    dict,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    liveDeps: channel.deps,
    ...over,
  };
}

const byTestId = (tree: ReactElement[], id: string) => tree.filter((el) => propsOf(el)["data-testid"] === id);
/** The harness never expands a child component, so the backdrop is found by its element type; its scene is its prop
 *  (and its own markup is pinned below by rendering it). */
const scenesOf = (tree: ReactElement[]) => tree.filter((el) => el.type === OverlaySceneBackdrop).map((el) => propsOf(el).scene);
const backdropIndex = (tree: ReactElement[]) => tree.findIndex((el) => el.type === OverlaySceneBackdrop);
/** The sport these tests read the match card on: carrom draws the "other" design's own cards (`designs/other/scenes.tsx`, group 3 H11; the legacy `OverlayMatchCard` is no
 *  longer drawn by any design). Cricket, the clock-and-goal and set sports draw theirs likewise (`scenes.test.tsx` beside each design). */
const LEGACY_SPORT = "carrom";
/** The other design returns its card's plate as a plain element tree (`otherSceneCard`), so the plate is found where the design draws it. */
const cardOf = (tree: ReactElement[]) => tree.find((el) => propsOf(el)["data-testid"] === "ot-sc");
/** The design's own root: the legacy bug's `ovl-template` wrapper, the clock-and-goal design's root (football, hockey, ice hockey) or the other design's (carrom). */
const templateIndex = (tree: ReactElement[]) => tree.findIndex((el) => ["ovl-template", "ovl-design-clock-goal", "ovl-design-other"].includes(propsOf(el)["data-testid"] as string));

describe("the scene layer", () => {
  it("no host and no override: no scene in any slate state — the OBS page's tree carries no backdrop", () => {
    let checked = 0;
    for (const [slate, over] of Object.entries(SLATES)) {
      const tree = renderIsland<OverlayStageProps>(OverlayStage, props({ initial: snap(over), snapshotOnly: true }), expandDesigns).tree();
      expect(scenesOf(tree), slate).toHaveLength(0);
      const card = cardOf(tree);
      if (card) expect(propsOf(card)["data-scene"], `${slate}: the layer's card, no scene named`).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("every declared scene as an override: the backdrop (when not live) comes BEFORE the template; the card is the scene's", () => {
    const EXPECTED_CARD: Record<SceneId, Record<string, string | null>> = {
      live: { warming: "upcoming", live: null, ended: "result" },
      starting: { warming: "upcoming", live: null, ended: "result" },
      // G10 F2: this page is a browser host (no `host`), whose video is live and whose SCORE is stale — the scene draws no centred
      // card there (the stale marker is the line); a decided match keeps its Result card. The compositor's card is pinned below.
      reconnecting: { warming: null, live: null, ended: "result" },
      final: { warming: "ended", live: "ended", ended: "result" },
    };
    let checked = 0;
    for (const def of OVERLAY_SCENES) {
      for (const [slate, over] of Object.entries(SLATES)) {
        const tree = renderIsland<OverlayStageProps>(
          OverlayStage,
          props({ sportKey: LEGACY_SPORT, initial: snap(over), snapshotOnly: true, sceneOverride: def.id }), expandDesigns,
        ).tree();
        const scenes = scenesOf(tree);
        if (def.id === "live") {
          expect(scenes, `live × ${slate}: no scene`).toHaveLength(0);
        } else {
          expect(scenes, `${def.id} × ${slate}`).toEqual([def.id]);
          expect(backdropIndex(tree), "the backdrop precedes the template").toBeGreaterThan(-1);
          expect(backdropIndex(tree), "the backdrop precedes the template").toBeLessThan(templateIndex(tree));
        }
        const card = cardOf(tree);
        const want = EXPECTED_CARD[def.id][slate]!;
        const shown = card ? (propsOf(card)["data-scene-card"] as string) : null;
        expect(shown, `${def.id} × ${slate}: card`).toBe(want);
        checked++;
      }
    }
    console.log(`scene × slate cells checked: ${checked}`);
    expect(checked).toBe(OVERLAY_SCENES.length * 3);
  });

  it("the backdrop's own markup: the testid, the scene, hidden from assistive tech, the house class", () => {
    const html = renderToStaticMarkup(<OverlaySceneBackdrop scene="reconnecting" backdrop="solid" />);
    expect(html).toBe(
      '<div data-testid="ovl-scene" data-scene="reconnecting" data-backdrop="solid" class="ovl-scene" aria-hidden="true"></div>',
    );
  });

  it("the Reconnecting card renders its line and its lamp; the Stream-ended card its title and the score", () => {
    // The compositor's card (Step 8b): it lost the camera or the stream, so it says the stream line (R63).
    const tree = renderIsland<OverlayStageProps>(
      OverlayStage,
      props({ sportKey: LEGACY_SPORT, host: "compositor", snapshotOnly: true, sceneOverride: "reconnecting" }),
      expandDesigns,
    ).tree();
    const html = renderToStaticMarkup(cardOf(tree)!);
    expect(html).toContain(dict["overlay.scene.reconnecting.line"]);
    expect(html, "never the score line a phone or browser host says").not.toContain(dict["overlay.scene.reconnecting.scoreLine"]);
    expect(html).toContain('data-testid="ot-sc-lamp"');
    expect(html).toContain('data-scene-card="reconnecting"');
    const ended = renderToStaticMarkup(
      cardOf(renderIsland<OverlayStageProps>(OverlayStage, props({ sportKey: LEGACY_SPORT, snapshotOnly: true, sceneOverride: "final" }), expandDesigns).tree())!,
    );
    expect(ended).toContain(dict["overlay.scene.ended.title"]);
    expect(ended).toContain('data-scene-card="ended"');
    expect(ended, "the score as it stands: the engine's own line for the home side").toMatch(/data-testid="ot-sc-figure"[^>]*>[^<]*1</);
  });
});

describe("moments follow the active scene (change 7)", () => {
  const goal = { seq: 2, type: "football.goal", at: new Date(NOW).toISOString(), payload: { side: 0 as const } };
  const slabAfterGoal = async (scene: SceneId) => {
    const p = props({ snapshotOnly: true, sceneOverride: scene });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    // A static preview draws the snapshot it is handed (T2: no poll, no fetcher): the re-render carries the goal.
    island.rerender({ ...p, initial: snap({ lastSeq: 2, recent: [goal] }) });
    await vi.advanceTimersByTimeAsync(250);
    const slot = byTestId(island.tree(), "ovl-moment-slot")[0]!;
    return (propsOf(slot).children ?? null) !== null;
  };
  it("a goal shows on the live camera, under Starting soon and under Reconnecting; never under Final", async () => {
    const shown: Record<string, boolean> = {};
    for (const def of OVERLAY_SCENES) shown[def.id] = await slabAfterGoal(def.id);
    expect(shown).toEqual({ live: true, starting: true, reconnecting: true, final: false });
  });
});

describe("Final flushes the queue (owner ruling 4, 2026-10-19)", () => {
  const goalAt = (seq: number) => ({ seq, type: "football.goal", at: new Date(NOW).toISOString(), payload: { side: 0 as const } });
  const onAir = (tree: ReactElement[]) => {
    const child = propsOf(byTestId(tree, "ovl-moment-slot")[0]!).children as ReactElement | null | undefined;
    return child ? (propsOf(child).moment as { seq: number }).seq : null;
  };
  /** Step the fake clock 250 ms at a time (past a poll) until a slab is on air; every seq seen on the way is recorded. */
  const until = async (island: { tree: () => ReactElement[] }, want: number, seen: Set<number>) => {
    for (let t = 0; t < 20_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      const seq = onAir(island.tree());
      if (seq !== null) seen.add(seq);
      if (seq === want) return true;
    }
    return false;
  };
  it("a goal queued behind another never plays once Final arrives; leave Final, undo, a new goal — it plays", async () => {
    const base = props({ snapshotOnly: true, sceneOverride: "live" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, base, expandDesigns);
    // Two goals in one poll: goal 2 airs, goal 3 queues behind it.
    island.rerender({ ...base, initial: snap({ lastSeq: 3, recent: [goalAt(2), goalAt(3)] }) });
    expect(await until(island, 2, new Set()), "premise: goal 2 airs").toBe(true);
    // Final arrives while goal 2 is still on air and goal 3 is queued.
    const final = { ...base, sceneOverride: "final" as const, initial: snap({ lastSeq: 3, recent: [goalAt(2), goalAt(3)] }) };
    island.rerender(final);
    const seen = new Set<number>();
    for (let t = 0; t < 30_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      const seq = onAir(island.tree());
      if (seq !== null) seen.add(seq);
    }
    expect([...seen], "goal 2 ran out its own run; goal 3 never played under Final").toEqual([2]);
    expect(onAir(island.tree())).toBeNull();
    // Leave Final; the scorer's undo strikes goal 3 (the window drops it); then a new goal 4 — it plays.
    island.rerender({ ...base, initial: snap({ lastSeq: 4, recent: [goalAt(2)] }) });
    await vi.advanceTimersByTimeAsync(20_000);
    island.rerender({ ...base, initial: snap({ lastSeq: 5, recent: [goalAt(2), goalAt(4)] }) });
    const after = new Set<number>();
    expect(await until(island, 4, after), "the new goal airs").toBe(true);
    expect([...after], "and only it: goal 2 stays shown-once, goal 3 stays struck").toEqual([4]);
  });
});

describe("the compositor host", () => {
  it("ready once, then the beat every 2 s — through a scene change (reconnecting → live) and back", async () => {
    phases.push({ phase: "live", seq: 0 }, { phase: "reconnecting", seq: 1 });
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor" }), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    expect(lines.filter((l) => l === "seazn:ready")).toHaveLength(1);
    expect(scenesOf(island.tree()), "reconnecting on air").toEqual(["reconnecting"]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(lines.filter((l) => l === "seazn:alive")).toHaveLength(2);
    phases.push({ phase: "live", seq: 2 });
    // The pending long poll is aborted at its hold + grace, a failure, then the next request takes the scripted reply.
    await vi.advanceTimersByTimeAsync(12_000 + 1_000);
    expect(scenesOf(island.tree()), "back on the camera").toHaveLength(0);
    const beats = lines.filter((l) => l === "seazn:alive").length;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(lines.filter((l) => l === "seazn:alive").length - beats, "the beat survived both scene changes").toBe(3);
    expect(lines.filter((l) => l === "seazn:ready"), "still one ready").toHaveLength(1);
    expect(lines).toContain("seazn:phase-channel=loopback");
  });

  it("compositor (dormant path): one read per join and per change by the relay door, none on a clock", async () => {
    renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", relay: { sid: "s1", st: "tok" } }), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    expect(live.calls.length, "the join's read").toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(live.calls.length, "a minute of proof of life: no read on a clock").toBe(1);
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(live.calls.length, "one change, one read").toBe(2);
    expect(live.calls.at(-1)).toEqual(["f1", { sid: "s1", st: "tok" }]);
    expect(channel.targets).toEqual([{ fixtureId: "f1", host: "compositor", relay: { sid: "s1", st: "tok" } }]);
  });

  // Review round 1, item 4: fallback B's phase is the compositor's NOW. A delayed page (`?delay=`, the composed
  // session's own) presents the SCORE `delayMs` late, but must read the phase off the newest RECEIVED snapshot — a
  // stage that read it off the presented (`data`) one would air Reconnecting a whole delay after the camera dropped.
  it("compositor (dormant path) delayMs > 0: the web phase is read off the newest RECEIVED snapshot, not the delayed presented one", async () => {
    const DELAY = 10_000;
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("connection refused")));
    live.next = () => snap({ programmePhase: "live" });
    const island = renderIsland<OverlayStageProps>(
      OverlayStage,
      props({ host: "compositor", delayMs: DELAY, relay: { sid: "s1", st: "tok" }, initial: snap({ programmePhase: "live" }) }), expandDesigns,
    );
    await vi.advanceTimersByTimeAsync(DELAY + 500);
    expect(lines, "premise: three refusals put the page on the web channel").toContain("seazn:phase-channel=web");
    expect(lines, "premise: the delay matured (ready fires on the first drawn snapshot)").toContain("seazn:ready");
    expect(scenesOf(island.tree()), "premise: live, no scene").toEqual([]);
    live.next = () => snap({ lastSeq: 2, programmePhase: "reconnecting" });
    const before = live.calls.length;
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(live.calls.length - before, "premise: one read answered").toBe(1);
    expect(scenesOf(island.tree()), "the phase arrived with the read, not a delay later").toEqual(["reconnecting"]);
  });

  it("OBS (no host): no console line, NO loopback request, and the public read with no relay access, none on a clock", async () => {
    renderIsland<OverlayStageProps>(OverlayStage, props(), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    expect(live.calls.length, "the join's read").toBe(1);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(live.calls.length, "no read on a clock").toBe(1);
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(lines).toEqual([]);
    expect(loopback).toEqual([]);
    expect(live.calls).toHaveLength(2);
    expect(live.calls.every((c) => c.length === 1), "the public read carries no relay access").toBe(true);
    expect(channel.targets).toEqual([{ fixtureId: "f1", host: "browser" }]);
  });

  it("a preview (snapshotOnly) ignores the host: no request of any kind, no signal", async () => {
    renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", snapshotOnly: true }), expandDesigns);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(lines).toEqual([]);
    expect(loopback).toEqual([]);
    expect(live.calls).toEqual([]);
  });
});

describe("carrom's toss reaches the design's frame (change 11's seam)", () => {
  it("the stage hands `data.carromToss` to the design's frame (the toss card the design draws from it is `other-toss` tests')", () => {
    const tree = renderIsland<OverlayStageProps>(
      OverlayStage,
      props({ sportKey: "carrom", snapshotOnly: true, initial: snap({ ...SLATES.live, carromToss: { firstBreakSide: 1 } }) }), expandDesigns,
    ).tree();
    expect(frameOf(tree)!.live.carromToss).toEqual({ firstBreakSide: 1 });
  });
});
