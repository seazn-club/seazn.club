// R4 sponsors on stream, S7 — the sponsor card through the REAL OverlayStage under the effect-running harness. The
// seam this proves: a plan the REAL planner (`planSponsors`) made, carried on the overlay payload, becomes sponsor
// moments in the stage's ONE `incoming` list, airs through the REAL queue (`useMomentQueue` → `momentQueueReducer`),
// draws the card in its design's declared slot, and — at `host=compositor` only — logs the proof-of-play lines the
// hook emits (spec 2026-10-27 §3.6). No fixture on both ends: the lines are what the hook printed to `console.info`.
//
// Where the expected values come from: the slot boxes from the registry entry the stage renders (`sponsorSlots`), the
// looks from `SPONSOR_STYLE_BY_TIER` (per-sport overlay T4: the card's tier) and the holds from `SPONSOR_HOLD_MS_BY_SIZE`
// (spec §3.2, the break's size), the fold from `OVERLAY_MOMENT_FOLD_MS`, the region rule from
// `cardRegionBeside`, the line forms from spec §3.6. Since the per-sport overlay T2 there is no poll on any host: each
// new payload reaches the page by ONE read that a change message on its channel triggers (`push()` below), where the
// steps used to advance the poll interval (gone with the poll).
//
// Substitutions, as in `overlay-stage-compositor.test.tsx`: `fetchOverlayFixture` (the overlay route) and `fetch`
// (the loopback endpoint) are stubbed — the network hop — and the channel is `_live-harness.ts`'s manual one. S5, the server producer of `sponsorPlan`, is not built yet:
// the payload here carries the planner's own output, and the live served-plan seam is owed to S15.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { designMarkupOf, expandDesigns, sceneCardDrawn } from "./_design-tree";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { sponsorMoments } from "@/lib/overlay-moments";
import {
  SPONSOR_HOLD_MS_BY_SIZE,
  SPONSOR_STYLE_BY_TIER,
  planSponsors,
  sponsorMomentId,
  type BreakDecl,
  type SponsorCard,
  type SponsorPlan,
} from "@/lib/sponsor-plan";
import en from "@/dictionaries/en/public.json";
import { OVERLAY_MOMENT_FOLD_MS } from "../moment-timing";
import { cardRegionBeside, cardRegionFor } from "../canvas-geometry";
import { designFor } from "../designs";
import { GALLERY_CAROUSEL_SPORTS } from "../gallery-matrix";
import { manualChannel, type ManualChannel } from "./_live-harness";

/** Per-sport overlay T1: the sweeps that ran per TEMPLATE (bar, bug) run per SPORT — the gallery's carousel pair, one
 *  design each through `designFor` (since T6b's switch: cricket's own design; G5b: badminton's and volleyball's set design; H6: carrom's other design). */
const CAROUSEL_SPORTS: readonly string[] = GALLERY_CAROUSEL_SPORTS;

const live = vi.hoisted(() => ({ calls: [] as unknown[][], snapshot: null as unknown }));
vi.mock("@/components/public-site/live-score-data", async () => {
  const actual = await vi.importActual<typeof import("@/components/public-site/live-score-data")>(
    "@/components/public-site/live-score-data",
  );
  return {
    ...actual,
    fetchOverlayFixture: vi.fn(async (...args: unknown[]) => {
      live.calls.push(args);
      if (live.snapshot === null) throw new Error("test: no snapshot scripted");
      return live.snapshot;
    }),
  };
});

import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import { OVERLAY_SCENES } from "../overlay-scenes";
import { SponsorCarousel } from "../sponsor-card";
import { SPONSOR_STALE_MS } from "@/lib/sponsor-plan";

const NOW = Date.parse("2026-10-31T10:00:00.000Z");
const dict = en as Record<string, string>;
let lines: string[] = [];
let channel: ManualChannel;
/** A change message on the page's channel — the one read it triggers lands — then `ms` more of page time. */
async function push(ms = 0): Promise<void> {
  channel.changed();
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  lines = [];
  live.calls = [];
  live.snapshot = null;
  channel = manualChannel();
  vi.spyOn(console, "info").mockImplementation((...a: unknown[]) => void lines.push(String(a[0])));
  // The loopback phase endpoint never answers: the programme phase stays unknown, so no scene unless overridden.
  vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) =>
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sponsorLines = () => lines.filter((l) => l.startsWith("seazn:sponsor:"));
const parse = (line: string) => {
  const at = line.indexOf(" ");
  return { prefix: line.slice(0, at), body: JSON.parse(line.slice(at + 1)) as Record<string, unknown> };
};

const TITLE: SponsorCard = {
  id: "card-title",
  sponsorId: "sponsor-title",
  name: "Northbridge Athletic Football & Social Club",
  logoUrl: null,
  tier: "title",
  onStream: true,
  shortCode: "NB7K",
};
const GOLD: SponsorCard = { id: "card-gold", sponsorId: "sponsor-gold", name: "Gold Co", logoUrl: null, tier: "gold", onStream: true };
/** Unticked, but assigned to an earlier break of this fixture: the planner carries it in `plan.cards`. */
const UNTICKED: SponsorCard = { id: "card-old", sponsorId: "sponsor-old", name: "Old Co", logoUrl: null, tier: "silver", onStream: false };

/** The real planner's plan for one break opened at `seq` (the engine's `opensAt` is S5's). */
function planAt(seq: number, d: BreakDecl, cards: readonly SponsorCard[] = [TITLE]): SponsorPlan {
  const at = new Date(Date.now()).toISOString();
  const { plan } = planSponsors({
    breaks: [{ seq, at, ...d }],
    windowSeqs: [seq],
    settings: { enabled: true, frequency: "busy" },
    cards,
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: Date.now() + 500,
    complete: true,
  });
  expect(plan?.airings, "premise: the planner gave the break a card").toHaveLength(1);
  return plan;
}
/** A plan with the carousel's cards and no airing (no break in the window). */
function cardsOnly(cards: readonly SponsorCard[], assigned: readonly SponsorCard[] = []): SponsorPlan {
  return planSponsors({
    breaks: [],
    windowSeqs: [],
    settings: { enabled: true, frequency: "busy" },
    cards,
    assignedCards: assigned,
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: Date.now(),
    complete: true,
  }).plan;
}

/** The real planner's plan when this fixture's break at `seq` is FROZEN to the unticked sponsor (assigned before the
 *  untick): `plan.cards` then carries the unticked card beside the ticked ones (S4: "the ticked cards plus any unticked
 *  card an airing still references"). */
function planWithUnticked(seq: number): SponsorPlan {
  const d: BreakDecl = { kind: "over_end", size: "minor" };
  // T4: the stored row's look is its sponsor's tier's, its hold the break's size's.
  const look = { style: SPONSOR_STYLE_BY_TIER[UNTICKED.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size] };
  return planSponsors({
    breaks: [{ seq, at: new Date(Date.now()).toISOString(), ...d }],
    windowSeqs: [seq],
    settings: { enabled: true, frequency: "busy" },
    cards: [TITLE, GOLD],
    assignedCards: [UNTICKED],
    assigned: [
      {
        momentId: sponsorMomentId(seq, d.kind),
        seq,
        sponsorId: UNTICKED.sponsorId,
        sponsorName: UNTICKED.name,
        position: 0,
        source: "rotation",
        breakKind: d.kind,
        style: look.style,
        holdMs: look.holdMs,
        operatorChoiceAt: null,
      },
    ],
    operatorLog: [],
    nextPosition: 1,
    titleCursor: 0,
    now: Date.now() + 500,
    complete: true,
  }).plan;
}

/** A ledger event that raises no score moment in any sport (no `MOMENT_RULES` entry). */
const quiet = (seq: number) => ({ seq, type: "core.start", at: new Date(NOW).toISOString(), payload: {} });
const goal = (seq: number) => ({ seq, type: "football.goal", at: new Date(NOW).toISOString(), payload: { side: 0 as const } });

const snap = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
  status: "in_play",
  summary: { perSide: [{ entrantId: "home", line: "1" }, { entrantId: "away", line: "0" }] },
  outcome: null,
  lastSeq: 1,
  venueTz: "UTC",
  recent: [],
  ...over,
});

function props(over: Partial<OverlayStageProps> = {}): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: snap(),
    realtime: false,
    sportKey: "cricket",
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
/** The break card the DESIGN draws on air, read off its markup (`designMarkupOf`): since the switch (T6b) cricket draws its
 *  own looks, not the core's `SponsorCardView`, and both carry the card testid with its style, phase and tier. The scene
 *  carousel is the core's, drawn beside the design, so it is never read here. */
const cardView = (tree: ReactElement[]) => {
  const html = designMarkupOf(tree);
  const tag = /<[a-z]+ [^>]*data-testid="ovl-sponsor-card"[^>]*>/.exec(html)?.[0];
  if (tag === undefined) return undefined;
  const attr = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return { style: attr("data-style"), phase: attr("data-phase"), tier: attr("data-tier"), html };
};
const escapeHtml = (text: string) => text.replace(/&/g, "&amp;");
const carousel = (tree: ReactElement[]) => tree.find((el) => el.type === SponsorCarousel);

/** `placedBy`: how the design places the card — a card in a break slot has its declared box written onto the slot as custom properties (`vars`);
 *  cricket (since T6b's switch) draws its look's own slot class, the minor break's silver card the lower third; a title sponsor at a major break
 *  is the content-sized title banner of the design's own prefix (`st-tb` the set design, `ot-tb` the other design). */
const SPORTS: readonly { sportKey: string; d: BreakDecl; placedBy: "vars" | { look: string } | { banner: string } }[] = [
  { sportKey: "cricket", d: { kind: "over_end", size: "minor" }, placedBy: { look: "silver" } }, // engine 1.1.0 cricket.ts:4697
  // Group 3 H9: the other design (carrom) draws a title sponsor at its MAJOR break (the game end) as the title banner (`ot-tb`), the same shape as the set design's.
  { sportKey: "carrom", d: { kind: "game_end", size: "major" }, placedBy: { banner: "ot-tb" } },
  // Groups 1-2 G5b: the set design draws a title sponsor at its MAJOR break as the title banner (`st-tb`), and any other card in the break slot
  // with the declared box written on it (`sponsorSlotVars`) - volleyball's timeout is a MINOR break, silver, the lower third.
  { sportKey: "badminton", d: { kind: "game_end", size: "major" }, placedBy: { banner: "st-tb" } },
  { sportKey: "volleyball", d: { kind: "timeout", size: "minor" }, placedBy: "vars" },
];
/** The seam rows' own ticked card (T4: the look follows the tier): cricket's minor airs a SILVER card — the lower third —
 *  and badminton's major the TITLE card's claim — the banner — so the two rows still prove two slots. */
const SEAM_SILVER: SponsorCard = { id: "card-seam-silver", sponsorId: "sponsor-seam-silver", name: "Seam Silver Co", logoUrl: null, tier: "silver", onStream: true };
const SEAM_CARD: Record<string, SponsorCard> = { cricket: SEAM_SILVER, carrom: TITLE, badminton: TITLE, volleyball: SEAM_SILVER };

describe("the seam: planner → payload → stage → queue → card + lines (host=compositor)", () => {
  for (const { sportKey, d, placedBy } of SPORTS) {
    const card = SEAM_CARD[sportKey]!;
    const look = { style: SPONSOR_STYLE_BY_TIER[card.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE[d.size] };
    it(`${sportKey} ${d.kind}: hold → ONE start; a second read → no duplicate; out → ONE end, cutShort false; the card in its ${look.style} slot`, async () => {
      live.snapshot = snap();
      const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", sportKey }), expandDesigns);
      await vi.advanceTimersByTimeAsync(0);
      expect(sponsorLines(), "nothing before the break").toEqual([]);

      const plan = planAt(7, d, [card]);
      live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: plan });
      await push(); // the read lands; the card folds in
      expect(sponsorLines(), "folding in: no line yet").toEqual([]);
      const pollAt = Date.now();
      await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_FOLD_MS);
      const started = sponsorLines();
      expect(started, "hold: exactly one start").toHaveLength(1);
      expect(parse(started[0]!)).toEqual({
        prefix: "seazn:sponsor:start",
        body: {
          momentId: sponsorMomentId(7, d.kind),
          cardId: card.id,
          style: look.style,
          source: "rotation",
          breakKind: d.kind,
          at: new Date(pollAt + OVERLAY_MOMENT_FOLD_MS).toISOString(),
        },
      });

      // The card on air, as the design draws it, in the slot the design places this look in.
      const tree = island.tree();
      const view = cardView(tree);
      expect(view, "the card renders").toBeDefined();
      expect(view).toMatchObject({ style: look.style, phase: "hold", tier: card.tier });
      expect(view!.html, "the card's own name").toContain(`>${escapeHtml(card.name)}<`);
      const slot = /<div [^>]*data-testid="ovl-sponsor-slot"[^>]*>/.exec(view!.html)?.[0] ?? "";
      expect(slot, "the slot names its look").toContain(`data-slot="${look.style}"`);
      if (placedBy === "vars") {
        const box = designFor(sportKey).sponsorSlots[look.style];
        expect(slot).toContain(`--ovl-sponsor-x:${box.x}px;--ovl-sponsor-y:${box.y}px;--ovl-sponsor-w:${box.width}px;--ovl-sponsor-h:${box.height}px`);
      } else if ("banner" in placedBy) {
        // The set design's title banner is content-sized (no declared box): its own class names it, and it is the title look.
        expect(view!.html).toContain('data-look="title"');
        expect(slot).toContain(placedBy.banner);
        expect(slot, "no declared box written on a content-sized banner").not.toContain("--ovl-sponsor-x");
      } else {
        // Cricket's slot is its look's own class; `cricket-sponsor-looks.test.tsx` pins each look's CSS box at the slot
        // the design declares for it.
        expect(slot).toContain(`cx-sp-slot--${placedBy.look}`);
      }
      // A sponsor card is never drawn as a score moment.
      expect(view!.html).not.toMatch(/data-testid="(overlay-moment|cricket-moment)"/);

      // A second read re-sends the same window and plan: no second start.
      await push();
      expect(sponsorLines(), "a second read adds no line").toHaveLength(1);

      await vi.advanceTimersByTimeAsync(look.holdMs + 2 * OVERLAY_MOMENT_FOLD_MS + 1_000);
      const all = sponsorLines();
      expect(all, "one start, one end").toHaveLength(2);
      expect(parse(all[1]!)).toMatchObject({ prefix: "seazn:sponsor:end", body: { momentId: sponsorMomentId(7, d.kind), cutShort: false } });
      expect(Object.keys(parse(all[1]!).body)).toEqual(["momentId", "at", "cutShort"]);
      expect(cardView(island.tree()), "gone after its out fold").toBeUndefined();

      // And the plan staying on later reads never airs it again.
      for (let i = 0; i < 3; i++) await push(5_000);
      expect(sponsorLines()).toHaveLength(2);
    });
  }

  it("no host (an OBS page): the card airs the same, and NO line is ever logged", async () => {
    live.snapshot = snap();
    const island = renderIsland<OverlayStageProps>(OverlayStage, props(), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, SPORTS[0]!.d) });
    await push();
    let aired = false;
    for (let t = 0; t < 40_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      if (cardView(island.tree())) aired = true;
    }
    expect(aired, "premise: the card aired on the OBS page").toBe(true);
    expect(lines).toEqual([]);
  });

  it("a preview (snapshotOnly) ignores the host: the card can air, no line", async () => {
    const p = props({ host: "compositor", snapshotOnly: true });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    island.rerender({ ...p, initial: snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, SPORTS[0]!.d) }) });
    let aired = false;
    for (let t = 0; t < 40_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      if (cardView(island.tree())) aired = true;
    }
    expect(aired, "premise: the preview aired the card").toBe(true);
    expect(sponsorLines()).toEqual([]);
  });
});

describe("the queue's rules reach the lines through the stage", () => {
  it("an undo of the break strikes the card on air: ONE end, cutShort true", async () => {
    live.snapshot = snap();
    renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor" }), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, SPORTS[0]!.d) });
    await push(OVERLAY_MOMENT_FOLD_MS);
    expect(sponsorLines(), "premise: on air").toHaveLength(1);
    // The scorer undoes the over's last ball: the break is gone, so the plan no longer carries the airing. The undo is a
    // NEW ledger event (a void), so its read carries a HIGHER lastSeq — `last_seq` never falls, and a read below the
    // highest applied one is dropped (R40, T2).
    live.snapshot = snap({ lastSeq: 8, recent: [], sponsorPlan: null });
    await push(2 * OVERLAY_MOMENT_FOLD_MS);
    const all = sponsorLines();
    expect(all).toHaveLength(2);
    expect(parse(all[1]!).body).toMatchObject({ momentId: sponsorMomentId(7, "over_end"), cutShort: true });
  });

  it("a goal on the next read cuts the card on air: ONE end, cutShort true — and the goal's slab airs", async () => {
    const d: BreakDecl = { kind: "after_goal", size: "minor" };
    live.snapshot = snap();
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", sportKey: "football" }), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, d) });
    await push(OVERLAY_MOMENT_FOLD_MS);
    expect(sponsorLines(), "premise: on air").toHaveLength(1);
    live.snapshot = snap({ lastSeq: 8, recent: [quiet(7), goal(8)], sponsorPlan: planAt(7, d) });
    await push();
    await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_FOLD_MS);
    const all = sponsorLines();
    expect(all).toHaveLength(2);
    expect(parse(all[1]!).body).toMatchObject({ momentId: sponsorMomentId(7, d.kind), cutShort: true });
    await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_FOLD_MS);
    const slab = propsOf(byTestId(island.tree(), "ovl-moment-slot")[0]!).children as ReactElement | null;
    expect((propsOf(slab!).moment as { seq: number }).seq, "the goal took the air").toBe(8);
  });

  it("the mount filter: a break at or below the mount's tip never airs (OBS opened mid-broadcast)", async () => {
    const plan = planAt(7, SPORTS[0]!.d);
    const initial = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: plan });
    live.snapshot = initial;
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", initial }), expandDesigns);
    for (let t = 0; t < 30_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}`).toBeUndefined();
    }
    expect(sponsorLines()).toEqual([]);
    // Premise: the same plan arriving AFTER mount (break above the tip) would air — the filter, not the plan, held it.
    expect(sponsorMoments(plan).map((m) => m.seq)).toEqual([7]);
  });

  it("the delay gate: under ?delay=, nothing airs and nothing logs while the transport catches up", async () => {
    const DELAY = 10_000;
    const initial = snap({ lastSeq: 7, recent: [], sponsorPlan: planAt(7, SPORTS[0]!.d) });
    live.snapshot = initial;
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor", delayMs: DELAY, initial }), expandDesigns);
    let steps = 0;
    for (let t = 0; t < DELAY - 500; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}: nothing drawn`).toBeUndefined();
      expect(byTestId(island.tree(), "ovl-sponsor-slot"), `t=${t}: no slot`).toEqual([]);
      steps++;
    }
    expect(steps, "anti-vacuity").toBeGreaterThan(0);
    expect(sponsorLines(), "nothing while awaiting the delay").toEqual([]);
  });

  it("Final discards a card ARRIVING under it: it never airs (owner ruling 4)", async () => {
    const p = props({ snapshotOnly: true, sceneOverride: "final" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    island.rerender({ ...p, initial: snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, SPORTS[0]!.d) }) });
    for (let t = 0; t < 30_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}`).toBeUndefined();
    }
  });
});

describe("the scene carousel's mount", () => {
  const render = (over: Partial<OverlayStageProps>) =>
    renderIsland<OverlayStageProps>(OverlayStage, props({ snapshotOnly: true, ...over }), expandDesigns).tree();

  it("on Starting soon and Reconnecting: mounted with the TICKED cards only (never an unticked card plan.cards carries)", () => {
    const plan = planWithUnticked(7);
    expect(plan?.cards.map((c) => c.id), "premise: plan.cards carries the unticked assigned card").toContain(UNTICKED.id);
    let checked = 0;
    for (const scene of ["starting", "reconnecting"] as const) {
      for (const sportKey of CAROUSEL_SPORTS) {
        // The frozen break is at the mount's tip, so it never airs here: nothing is on air, the carousel does not yield.
        const el = carousel(render({ sceneOverride: scene, sportKey, initial: snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: plan }) }));
        expect(el, `${scene} × ${sportKey}`).toBeDefined();
        const p = propsOf(el!);
        expect((p.cards as SponsorCard[]).map((c) => c.id)).toEqual([TITLE.id, GOLD.id]);
        expect(p.scene).toBe(scene);
        expect(p.sink, "a preview has no sink: it logs and reports nothing").toBeNull();
        expect(p.yielding).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two scenes × every carousel sport").toBe(2 * CAROUSEL_SPORTS.length);
  });

  it("the empty case: no plan, or no ticked card, mounts no carousel", () => {
    expect(carousel(render({ sceneOverride: "starting" }))).toBeUndefined();
    expect(carousel(render({ sceneOverride: "starting", initial: snap({ sponsorPlan: cardsOnly([], [UNTICKED]) }) }))).toBeUndefined();
  });

  it("never on the live camera or under Final", () => {
    const plan = cardsOnly([TITLE]);
    for (const scene of ["live", "final"] as const) {
      expect(carousel(render({ sceneOverride: scene, initial: snap({ sponsorPlan: plan }) })), scene).toBeUndefined();
    }
    expect(carousel(render({ initial: snap({ sponsorPlan: plan }) })), "no scene at all (OBS)").toBeUndefined();
  });

  it("at host=compositor the carousel gets a sink (its lines are on)", () => {
    live.snapshot = snap({ sponsorPlan: cardsOnly([TITLE]) });
    const tree = renderIsland<OverlayStageProps>(
      OverlayStage,
      props({ host: "compositor", sceneOverride: "starting", initial: snap({ sponsorPlan: cardsOnly([TITLE]) }) }), expandDesigns,
    ).tree();
    expect(propsOf(carousel(tree)!).sink, "the compositor's sink").not.toBeNull();
  });

  it("a browser source (no host) and the phone's page without its key get no sink; the phone's page with its key gets one", () => {
    live.snapshot = snap({ sponsorPlan: cardsOnly([TITLE]) });
    const sinkOf = (over: Partial<OverlayStageProps>, stage: typeof OverlayStage = OverlayStage) =>
      propsOf(
        carousel(
          renderIsland<OverlayStageProps>(
            stage,
            props({ sceneOverride: "starting", initial: snap({ sponsorPlan: cardsOnly([TITLE]) }), ...over }),
            expandDesigns,
          ).tree(),
        )!,
      ).sink;
    expect(sinkOf({}), "an OBS page reports nothing").toBeNull();
    expect(sinkOf({ host: "phone" }, PhoneOverlayStage), "the phone's page with no key has no door to report through").toBeNull();
    expect(sinkOf({ host: "phone", overlayKey: "PHONE-K" }, PhoneOverlayStage), "the phone's page with its key reports").not.toBeNull();
  });

  it("yields while a moment is on air (one card at a time)", () => {
    const pinned = sponsorMoments(planAt(7, SPORTS[0]!.d))[0]!;
    const tree = render({
      sceneOverride: "starting",
      initial: snap({ sponsorPlan: { ...cardsOnly([TITLE])!, airings: planAt(7, SPORTS[0]!.d)!.airings } }),
      pinnedMoment: pinned,
    });
    expect(propsOf(carousel(tree)!).yielding).toBe(true);
  });

  it("the match card moves clear of the carousel's banner: the canvas carries cardRegionBeside's region", () => {
    let checked = 0;
    for (const sportKey of CAROUSEL_SPORTS) {
      const def = designFor(sportKey);
      const region = cardRegionFor(def.sceneCardSafeArea)!;
      const beside = cardRegionBeside(region, def.sponsorSlots.banner)!;
      const vars = (tree: ReactElement[]) => propsOf(byTestId(tree, "ovl-root")[0]!).style as Record<string, string>;
      const withCarousel = vars(render({ sceneOverride: "starting", sportKey, initial: snap({ status: "scheduled", summary: null, lastSeq: null, sponsorPlan: cardsOnly([TITLE]) }) }));
      const without = vars(render({ sceneOverride: "starting", sportKey, initial: snap({ status: "scheduled", summary: null, lastSeq: null }) }));
      // Owner, 2026-11-17: the slate has no brand mark of its own, so the canvas writes no corner for one.
      expect(Object.keys(withCarousel).filter((k) => k.startsWith("--ovl-brand")), sportKey).toEqual([]);
      expect(Object.keys(without).filter((k) => k.startsWith("--ovl-brand")), sportKey).toEqual([]);
      expect(withCarousel["--ovl-card-x"], sportKey).toBe(`${beside.x}px`);
      expect(withCarousel["--ovl-card-w"], sportKey).toBe(`${beside.width}px`);
      expect(withCarousel["--ovl-card-h"], sportKey).toBe(`${beside.height}px`);
      expect(without["--ovl-card-w"], `${sportKey}: no carousel, the whole region`).toBe(`${region.width}px`);
      checked++;
    }
    expect(checked, "every carousel sport").toBe(CAROUSEL_SPORTS.length);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });
});

// ── fix round 1 ────────────────────────────────────────────────────────────────────────────────────────────────────

const SILVER: SponsorCard = { id: "card-silver", sponsorId: "sponsor-silver", name: "Silver Co", logoUrl: null, tier: "silver", onStream: true };
/** A break card's lines (the queue's: `source: "rotation"` on its start) — never the carousel's `scene:` ids. */
const rotationLines = () => sponsorLines().filter((l) => !String(parse(l).body.momentId).startsWith("scene:"));
const matchCardUp = sceneCardDrawn;
/** A break card drawn by the design — never the carousel's (the core draws that beside the design). */
const breakCardSlot = (tree: ReactElement[]) => (cardView(tree) === undefined ? [] : [cardView(tree)!.html]);

describe("ruling m4 — break cards WAIT while a match card is up; the carousel is the scene's sponsor path", () => {
  const d = SPORTS[0]!.d;

  it("Reconnecting's card is up: the break card waits (nothing drawn, no line); the scene leaves within 20 s → it airs, ONE start", async () => {
    live.snapshot = snap();
    const p = props({ host: "compositor", sceneOverride: "reconnecting" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    expect(matchCardUp(island.tree()), "premise: Reconnecting draws its card").toBe(true);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, d) });
    await push();
    const arrived = Date.now();
    for (let t = 0; t < 10_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}: no break card over the match card`).toBeUndefined();
    }
    expect(rotationLines(), "nothing logged for a card that waits").toEqual([]);
    expect(carousel(island.tree()), "the carousel is the scene's sponsor path").toBeDefined();
    island.rerender({ ...p, sceneOverride: "live" });
    expect(Date.now() - arrived, "premise: inside the stale cut").toBeLessThan(SPONSOR_STALE_MS);
    await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_FOLD_MS);
    expect(cardView(island.tree()), "back on the live camera, the waiting card airs").toBeDefined();
    const starts = rotationLines().filter((l) => l.startsWith("seazn:sponsor:start"));
    expect(starts).toHaveLength(1);
    expect(parse(starts[0]!).body.momentId).toBe(sponsorMomentId(7, d.kind));
  });

  it("…held past SPONSOR_STALE_MS it is dropped: back on the live camera it never airs, and nothing is logged for it", async () => {
    live.snapshot = snap();
    const p = props({ host: "compositor", sceneOverride: "reconnecting" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, d) });
    await push(SPONSOR_STALE_MS + 1_000);
    island.rerender({ ...p, sceneOverride: "live" });
    for (let t = 0; t < 20_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}`).toBeUndefined();
    }
    expect(rotationLines()).toEqual([]);
  });

  it("a card ON AIR when Reconnecting comes up is cut: ONE end, cutShort true, and the card leaves", async () => {
    live.snapshot = snap();
    const p = props({ host: "compositor" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, d) });
    await push(OVERLAY_MOMENT_FOLD_MS);
    expect(rotationLines(), "premise: on air").toHaveLength(1);
    island.rerender({ ...p, sceneOverride: "reconnecting" });
    await vi.advanceTimersByTimeAsync(2 * OVERLAY_MOMENT_FOLD_MS);
    const all = rotationLines();
    expect(all).toHaveLength(2);
    expect(parse(all[1]!)).toMatchObject({ prefix: "seazn:sponsor:end", body: { momentId: sponsorMomentId(7, d.kind), cutShort: true } });
    expect(cardView(island.tree())).toBeUndefined();
  });

  it("witness: every carousel sport × scene × snapshot — whenever the match card is up, no break card is drawn (and off it, one airs)", async () => {
    let underCard = 0;
    let aired = 0;
    let combos = 0;
    const perSport = new Map<string, { underCard: number; aired: number }>();
    for (const sportKey of CAROUSEL_SPORTS) {
      const mine = { underCard: 0, aired: 0 };
      perSport.set(sportKey, mine);
      for (const scene of OVERLAY_SCENES) {
        for (const status of ["in_play", "scheduled", "completed"] as const) {
          // Every host reads on a change whatever the status, so every combo receives the break.
          live.snapshot = snap({ status });
          const island = renderIsland<OverlayStageProps>(
            OverlayStage,
            props({ host: "compositor", sceneOverride: scene.id, sportKey, initial: snap({ status }) }), expandDesigns,
          );
          await vi.advanceTimersByTimeAsync(0);
          live.snapshot = snap({ status, lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, d) });
          await push();
          for (let t = 0; t < 12_000; t += 250) {
            await vi.advanceTimersByTimeAsync(250);
            const tree = island.tree();
            if (matchCardUp(tree)) {
              underCard++;
              mine.underCard++;
              expect(breakCardSlot(tree), `${sportKey} × ${scene.id} × ${status} t=${t}`).toEqual([]);
            } else if (breakCardSlot(tree).length > 0) {
              aired++;
              mine.aired++;
            }
          }
          island.unmount();
          combos++;
        }
      }
    }
    console.log(`m4 witness: ${combos} combos, ${underCard} steps under a match card, ${aired} steps with a break card off it`);
    // Per sport, not just in total: since the switch the two sports draw through two designs, and one design's counts must
    // never stand in for the other's.
    for (const [sportKey, n] of perSport) {
      console.log(`m4 witness ${sportKey}: ${n.underCard} under a match card, ${n.aired} with a break card off it`);
      expect(n.underCard, `anti-vacuity: ${sportKey}'s match card was up`).toBeGreaterThan(0);
      expect(n.aired, `anti-vacuity: ${sportKey}'s break card aired off it`).toBeGreaterThan(0);
    }
    expect(combos).toBe(CAROUSEL_SPORTS.length * OVERLAY_SCENES.length * 3);
    expect(underCard, "anti-vacuity: the match card was up").toBeGreaterThan(0);
    expect(aired, "anti-vacuity: off the match card the same break DOES air").toBeGreaterThan(0);
  });
});

describe("I1 — the carousel's rotation survives a remount (the stage keeps the memory)", () => {
  // The harness renders the stage, not its children: the carousel's own resumption (unmount at 12 s, remount at 15 s ⇒
  // no start before 20 s, then the next card under a new id) is `sponsor-card.test.tsx`'s, run with a memory box. What
  // only the stage can prove is that the box OUTLIVES the mount — the same object on every mount, for the page's life.
  it("every carousel mount — after leaving the scene, after a read with no plan — receives the SAME memory object", async () => {
    const plan = cardsOnly([TITLE, GOLD, SILVER]);
    live.snapshot = snap({ sponsorPlan: plan });
    const p = props({ host: "compositor", sceneOverride: "reconnecting", initial: snap({ sponsorPlan: plan }) });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    const first = propsOf(carousel(island.tree())!).memory as { read: () => { next: number } };
    expect(typeof first.read().next, "premise: a memory store").toBe("number");
    island.rerender({ ...p, sceneOverride: "live" });
    expect(carousel(island.tree()), "premise: the carousel unmounted").toBeUndefined();
    island.rerender({ ...p, sceneOverride: "reconnecting" });
    expect(propsOf(carousel(island.tree())!).memory, "re-entering the scene").toBe(first);
    live.snapshot = snap({ sponsorPlan: null });
    await push();
    expect(carousel(island.tree()), "premise: a read with no plan unmounts it").toBeUndefined();
    live.snapshot = snap({ sponsorPlan: plan });
    await push();
    expect(propsOf(carousel(island.tree())!).memory, "after a null plan").toBe(first);
  });
});

describe("m2 — a refused line is dropped at the emit site: the overlay stays up, one warning", () => {
  it("a break card whose start body is over 512 bytes airs, logs nothing, warns once — and a second read warns no more", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const LONG: SponsorCard = { ...TITLE, id: `card-${"x".repeat(600)}` };
    live.snapshot = snap();
    const island = renderIsland<OverlayStageProps>(OverlayStage, props({ host: "compositor" }), expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 7, recent: [quiet(7)], sponsorPlan: planAt(7, SPORTS[0]!.d, [LONG]) });
    await push(OVERLAY_MOMENT_FOLD_MS);
    expect(cardView(island.tree()), "the card is on air").toBeDefined();
    await push(5_000);
    await push(5_000);
    expect(sponsorLines()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("m5 — Final flushes a card already QUEUED (owner ruling 4), which the hold alone would not", () => {
  it("a card queued behind a goal when Final enters never airs — not even back on the live camera inside the stale cut", async () => {
    const d: BreakDecl = { kind: "after_goal", size: "minor" };
    live.snapshot = snap();
    const p = props({ host: "compositor", sportKey: "football" });
    const island = renderIsland<OverlayStageProps>(OverlayStage, p, expandDesigns);
    await vi.advanceTimersByTimeAsync(0);
    live.snapshot = snap({ lastSeq: 8, recent: [goal(8)], sponsorPlan: planAt(8, d) });
    await push();
    const arrived = Date.now();
    await vi.advanceTimersByTimeAsync(OVERLAY_MOMENT_FOLD_MS);
    const slab = propsOf(byTestId(island.tree(), "ovl-moment-slot")[0]!).children as ReactElement | null;
    expect((propsOf(slab!).moment as { seq: number }).seq, "premise: the goal is on air, the card queued behind it").toBe(8);
    island.rerender({ ...p, sceneOverride: "final" });
    await vi.advanceTimersByTimeAsync(1_000);
    island.rerender({ ...p, sceneOverride: "live" });
    expect(Date.now() - arrived, "premise: back inside the stale cut — only the flush can keep it off").toBeLessThan(SPONSOR_STALE_MS);
    for (let t = 0; t < 30_000; t += 250) {
      await vi.advanceTimersByTimeAsync(250);
      expect(cardView(island.tree()), `t=${t}`).toBeUndefined();
    }
    expect(rotationLines()).toEqual([]);
  });
});
