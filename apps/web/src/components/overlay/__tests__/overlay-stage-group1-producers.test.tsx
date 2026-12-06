// Per-sport overlay groups 1-2 G3 — the break card and MATCH WON through the REAL stage (AGENTS.md class 1: a producer proven
// only by its own unit test is declared, typed and green while nothing in production feeds it).
//
// What this proves, which `overlay-incoming.test.ts` cannot: the core hands `stageIncoming` the DESIGN's `breakCards` and
// `outcomeMoments`, the presented snapshot's decision and the departed flag, and the staged moment travels the REAL queue
// (`useMomentQueue`) to `frame.onAir` — the item the design draws. Since G4b's switch football, hockey and ice hockey draw the REAL
// clock-and-goal design (no probe design any more); a sport still on the legacy bug (carrom here; tennis, badminton, table tennis and volleyball left it at G5b's switch) declares neither, so
// it is the negative: the same wire raises nothing under it.
//
// The wire is the REAL one: a ledger built through the engine's own schemas → the loader's own pure body (`wireOf`) → the
// stage's `fetchOverlayFixture` (the network hop, stubbed — the channel is `_live-harness.ts`'s manual one). Expected values
// are the engine's: the break's size is the module's own declaration, the winner is the engine's outcome.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { breakSizeOf } from "@seazn/engine/sport";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import en from "@/dictionaries/en/public.json";
import { momentIdOf } from "../moment-queue";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { HOME, AWAY, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { designFor } from "../designs";
import { designMarkupOf, expandDesigns, frameOf } from "./_design-tree";
import { manualChannel, type ManualChannel } from "./_live-harness";
import { fellBackSnapshot } from "./_reads";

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

import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";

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
/** The period kernel's phases either side of the event at `seq` — the ENGINE's own folds, never typed here. */
function enginePhases(rig: LedgerRig, seq: number) {
  const events = rig.fold().active as EventEnvelope[];
  const i = events.findIndex((e) => e.seq === seq);
  const phase = (n: number) => (foldMatch(rig.module as never, rig.cfg as never, rig.lineups, events.slice(0, n)) as unknown as { phase: string }).phase;
  return { closed: phase(i), next: phase(i + 1) };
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
    const { closed, next } = enginePhases(rig, ht.seq);
    expect(aired[0]!.moment.breakCard).toEqual({ kind: "half_time", size: breakSizeOf(rig.module.naturalBreaks as never, "half_time"), closedPhase: closed, nextPhase: next });
  });

  it("a page mounted AFTER the whistle (the mount snapshot already holds it) airs nothing for it", async () => {
    const rig = started();
    rig.add("football.period", { phase: "HT" });
    const mounted = wireOf(rig);
    const island = await mountThenRead("football", mounted, wireOf(rig));
    expect(await airedIds(island, 12_000)).toEqual([]);
  });

  it("a sport whose design declares no break card raises no card, whatever the wire carries", async () => {
    // Hockey's wire (a real quarter whistle) mounted under chess's design (the other design's chess row: the engine declares chess no natural break, so it cards none): the design's `breakCards` is the gate, not the wire.
    const rig = newLedger("hockey", { variant: "fih-shootout" });
    rig.add("core.start", {});
    rig.add("hockey.clock", { running: true, at: { period: "Q1", elapsed: 0 } });
    const before = wireOf(rig);
    const d = rig.summary().detail as { nextAdvance: string };
    rig.add("hockey.period.advance", { to: d.nextAdvance });
    const after = wireOf(rig);
    expect(after.recent?.some((e) => e.derived?.breaksOpened !== undefined), "premise: the wire carries the break").toBe(true);
    expect(designFor("boardgame").breakCards, "premise: chess's design declares no break card").toEqual([]);
    const island = await mountThenRead("boardgame", before, after);
    expect(await airedIds(island, 12_000)).toEqual([]);
    // The positive pair: the SAME wire under hockey's own design airs the card.
    const own = await mountThenRead("hockey", before, after);
    expect((await airedIds(own, 12_000)).length, "hockey draws the card from the same wire").toBe(1);
  });
});

// Batch A review I-1: the card titles itself from its OWN payload. A design that read the live `intermission` / `periodPlan`
// would lose the title the moment the second half starts (`intermission` → null) or a fold falls back (every group 1 field
// emptied) while the card is still held; the moment carries the phases the whistle closed and opened instead.
/** One host's page: the phone's door (`PhoneOverlayStage`) or the OBS browser source (`OverlayStage`). */
function hostDriver(host: "phone" | "browser", sportKey: string) {
  const Stage = host === "phone" ? PhoneOverlayStage : OverlayStage;
  return {
    async mount(mounted: OverlayLiveData) {
      live.snapshot = mounted;
      const island = renderIsland<OverlayStageProps>(
        Stage,
        props(mounted, { sportKey, overlayKey: "g3-key", ...(host === "phone" ? { host: "phone" as const } : {}) }),
        expandDesigns,
      );
      await vi.advanceTimersByTimeAsync(0);
      return island;
    },
    async readThen(next: OverlayLiveData, ms: number) {
      live.snapshot = next;
      channel.changed();
      await vi.advanceTimersByTimeAsync(ms);
    },
  };
}

describe.each(["phone", "browser"] as const)("the break card keeps its title from its own payload — host=%s", (host) => {
  const { mount, readThen } = hostDriver(host, "football");

  const cardOf = (island: { tree: () => ReactElement[] }) => {
    const onAir = frameOf(island.tree())?.onAir ?? null;
    return onAir !== null && onAir.kind === "break-card" ? onAir.moment : null;
  };
  /** A started match, a goal, the page mounted, then the half-time whistle's wire and the card on air at it. */
  async function halfTime() {
    const rig = started();
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const mounted = wireOf(rig);
    const island = await mount(mounted);
    const whistle = rig.add("football.period", { phase: "HT" });
    const atHt = wireOf(rig);
    await readThen(atHt, 1_000);
    const card = cardOf(island);
    expect(card, "premise: the half-time card is on air").not.toBeNull();
    const { closed, next } = enginePhases(rig, whistle.seq);
    expect(card!.breakCard, "the card carries the ENGINE's phases either side of the whistle").toEqual({
      kind: "half_time",
      size: breakSizeOf(rig.module.naturalBreaks as never, "half_time"),
      closedPhase: closed,
      nextPhase: next,
    });
    expect(closed, "premise: the whistle moved the period").not.toBe(next);
    // The seam's far end (AGENTS.md class 1): the REAL design DRAWS the card from the item the stage handed it — the title is the
    // dictionary's word for the engine's break kind, in the markup a browser receives.
    const markup = designMarkupOf(island.tree());
    expect(markup, `${host}: the clock-and-goal design drew the break card`).toContain('data-testid="ovl-break-card"');
    expect(markup, `${host}: its title`).toContain(`>${dict["overlay.break.half_time"]}<`);
    return { rig, island, atHt, card: card! };
  }

  it("the second half starts (the live `intermission` goes null): the held card keeps its id, its phases and its headline", async () => {
    const { rig, island, atHt, card } = await halfTime();
    expect(atHt.intermission, "premise: the wire's interval is open at the whistle").toMatchObject({ kind: "half_time" });
    rig.add("football.clock", { running: true, at: { period: "H2", elapsed: 2_700 } });
    const resumed = wireOf(rig);
    expect(resumed.intermission ?? null, "premise: the second half's start clears the interval").toBeNull();
    await readThen(resumed, 1_000);
    const held = cardOf(island);
    expect(held, "still on air within its hold").not.toBeNull();
    expect(momentIdOf(held!), "the same card").toBe(momentIdOf(card));
    expect(held!.breakCard).toEqual(card.breakCard);
    expect(held!.headline).toBe(card.headline);
  });

  it.each([["fold"], ["window"]] as const)("a read that falls back (%s): the held card keeps its phases and headline — the group 1 fields are gone, the card's own are not", async (source) => {
    const { island, atHt, card } = await halfTime();
    const fell = fellBackSnapshot(atHt, [source]);
    if (source === "fold") expect(fell.intermission, "premise: a fold fallback empties the interval").toBeUndefined();
    expect(fell.recent, "premise: and the window").toEqual([]);
    await readThen(fell, 1_000);
    const held = cardOf(island);
    expect(held, "still on air through the fallback").not.toBeNull();
    expect(momentIdOf(held!)).toBe(momentIdOf(card));
    expect(held!.breakCard).toEqual(card.breakCard);
    expect(held!.headline).toBe(card.headline);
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

  it.each(["phone", "browser"] as const)("host=%s: the REAL design DRAWS the MATCH WON the stage handed it (the seam's far end), over the winner's side", async (host) => {
    const { before, after, seq, winner } = decided();
    const { mount, readThen } = hostDriver(host, "football");
    const island = await mount(before);
    await readThen(after, 0);
    let drawn = "";
    for (let t = 0; t <= 20_000 && !drawn.includes('data-kind="matchWon"'); t += 250) {
      const onAir = frameOf(island.tree())?.onAir ?? null;
      if (onAir?.kind === "moment" && momentIdOf(onAir.moment) === `${seq}:matchWon:${winner}`) drawn = designMarkupOf(island.tree());
      await vi.advanceTimersByTimeAsync(250);
    }
    expect(drawn, `${host}: MATCH WON is drawn by the design`).toContain('data-kind="matchWon"');
    expect(drawn, `${host}: the word is the dictionary's`).toContain(`>${dict["overlay.moment.matchWon"]}<`);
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

  it("a sport whose design lists no MATCH WON (chess: outcomeMoments is empty) airs none for the same kind of decision", async () => {
    let checked = 0;
    for (let seed = 1; seed <= 24 && checked === 0; seed++) {
      const probe = newLedger("hockey", { variant: "fih-shootout" });
      const rig = newLedger("hockey", { variant: "fih-shootout" });
      for (const ev of walkToDecision("hockey", probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
      if ((rig.fold().outcome as { kind?: string } | null)?.kind !== "win") continue;
      const seq = rig.events.at(-1)!.seq;
      // Hockey's decided wire under boardgame's design (chess lists no outcome producer, H8): the design's `outcomeMoments` is the gate.
      expect(designFor("boardgame").outcomeMoments, "premise: boardgame's design lists no outcome producer").toEqual([]);
      const island = await mountThenRead("boardgame", wireOf(rig, { lastSeq: seq - 1 }), wireOf(rig));
      // The id carries the winner (`<seq>:matchWon:<winner>`), so assert on the KIND's id prefix: no MATCH WON at all.
      expect((await airedIds(island, 20_000)).filter((id) => id.startsWith(`${seq}:matchWon`)), `hockey wire under boardgame, seed ${seed}`).toEqual([]);
      // The positive pair: the SAME wire under hockey's own design airs MATCH WON.
      const own = await mountThenRead("hockey", wireOf(rig, { lastSeq: seq - 1 }), wireOf(rig));
      expect((await airedIds(own, 20_000)).filter((id) => id.startsWith(`${seq}:matchWon`)).length, `hockey seed ${seed}: its own design airs it`).toBe(1);
      checked++;
    }
    expect(checked, "anti-vacuity: a decided hockey win was driven").toBe(1);
  });
});

describe.each(["phone", "browser"] as const)("MATCH WON under a Correct of the deciding event — host=%s (owner ruled 2026-12-02)", (host) => {
  // OWNER RULED 2026-12-02: a winner-flipping Correct re-airs MATCH WON; supersedes plan G5c R58 for MATCH WON (the plan row is
  // amended in G5c). A Correct that keeps the winner keeps the id and the face. The deciding event is ice hockey's sudden-death
  // goal: the engine refuses an append after a decision, so only the deciding event itself can be corrected into a flip.
  const { mount, readThen } = hostDriver(host, "icehockey");
  const wonIds = (ids: string[]) => ids.filter((id) => id.includes(":matchWon"));

  /** Ice hockey to overtime, the page mounted before the sudden-death goal; `decide` is the wire with home's goal. */
  function overtime() {
    const rig = newLedger("icehockey", { variant: "iihf" });
    rig.add("core.start", {});
    rig.add("icehockey.clock", { running: true, at: { period: "P1", elapsed: 0 } });
    for (let i = 0; i < 3; i++) rig.add("icehockey.period.advance", { to: (rig.summary().detail as { nextAdvance: string }).nextAdvance });
    const mounted = wireOf(rig);
    const goal = rig.add("icehockey.goal", { by: HOME, person: "H-p4", at: { period: "OT", elapsed: 60 } });
    return { rig, goal, mounted, decided: wireOf(rig) };
  }
  const correct = (rig: LedgerRig, goal: { id: string }, by: string, person: string) => {
    rig.voidOf(goal as never);
    rig.add("icehockey.goal", { by, person, at: { period: "OT", elapsed: 60 } }, { replaces: goal.id });
    return wireOf(rig);
  };
  const onAirNow = (island: { tree: () => ReactElement[] }) => {
    const a = frameOf(island.tree())?.onAir ?? null;
    return a !== null && a.kind !== "sponsor" ? momentIdOf(a.moment) : null;
  };

  /** Each airing of a MATCH WON over `ms`: a card on air at the first look counts once, and the SAME id returning after a gap counts
   *  again (`onAirOver` folds consecutive repeats, which would hide a re-air behind an idle gap). */
  async function airings(island: { tree: () => ReactElement[] }, ms: number): Promise<{ id: string; atMs: number }[]> {
    const out: { id: string; atMs: number }[] = [];
    let prev: string | null = null;
    for (let t = 0; t <= ms; t += 250) {
      const id = onAirNow(island);
      if (id !== null && id !== prev && id.includes(":matchWon")) out.push({ id, atMs: t });
      prev = id;
      await vi.advanceTimersByTimeAsync(250);
    }
    return out;
  }

  /** The goal's own slab airs first; plays the page until `id` is the card on air (a bounded wait, never a fixed guess). */
  async function untilOnAir(island: { tree: () => ReactElement[] }, id: string): Promise<void> {
    for (let t = 0; t <= 20_000 && onAirNow(island) !== id; t += 250) await vi.advanceTimersByTimeAsync(250);
    expect(onAirNow(island), `premise: ${id} is on air`).toBe(id);
  }

  it("flipped while the first card is ON AIR: the old card is pulled and the new winner's airs (two cards, the second the other side's)", async () => {
    const { rig, goal, mounted, decided } = overtime();
    const island = await mount(mounted);
    await readThen(decided, 0);
    await untilOnAir(island, `${goal.seq}:matchWon:${HOME}`);
    const flipped = correct(rig, goal, AWAY, "A-p4");
    expect(flipped.outcome, "premise: the engine reads away's win").toMatchObject({ kind: "win", winner: AWAY });
    live.snapshot = flipped;
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    const aired = await airings(island, 20_000);
    expect(aired.map((a) => a.id), "home's card was on air, then the corrected winner's: each once").toEqual([`${goal.seq}:matchWon:${HOME}`, `${goal.seq}:matchWon:${AWAY}`]);
    // The old card was PULLED, not played out: the other side's card airs within a beat of the Correct, not after home's full hold.
    expect(aired[1]!.atMs, "the corrected winner is on air within two seconds of the Correct (the old card's remaining hold is seven)").toBeLessThanOrEqual(2_000);
  });

  it("flipped AFTER the first card finished: the new winner's airs ONCE, and a same-winner Correct after that airs nothing", async () => {
    const { rig, goal, mounted, decided } = overtime();
    const island = await mount(mounted);
    await readThen(decided, 0);
    expect(wonIds(await airedIds(island, 20_000)), "the first card aired").toEqual([`${goal.seq}:matchWon:${HOME}`]);
    expect(onAirNow(island), "premise: it has finished").toBeNull();
    live.snapshot = correct(rig, goal, AWAY, "A-p4");
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(wonIds(await airedIds(island, 20_000)), "a second MATCH WON, for the other side").toEqual([`${goal.seq}:matchWon:${AWAY}`]);
    // Same winner, another scorer: the id is the one already aired.
    live.snapshot = correct(rig, rig.events.at(-1)!, AWAY, "A-p5");
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(wonIds(await airedIds(island, 20_000)), "a same-winner Correct re-airs nothing").toEqual([]);
  });

  it("a Correct that keeps the winner while the card is ON AIR: the same id, the same face, ONE airing", async () => {
    const { rig, goal, mounted, decided } = overtime();
    const island = await mount(mounted);
    await readThen(decided, 0);
    const id = `${goal.seq}:matchWon:${HOME}`;
    await untilOnAir(island, id);
    const headlineOn = () => {
      const a = frameOf(island.tree())?.onAir ?? null;
      return a !== null && a.kind !== "sponsor" ? a.moment.headline : null;
    };
    const face = headlineOn();
    expect(face, "premise: the face is the dictionary's MATCH WON word").toBe(dict["overlay.moment.matchWon"]);
    live.snapshot = correct(rig, goal, HOME, "H-p5");
    channel.changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(onAirNow(island), "the same card, not swapped").toBe(id);
    expect(headlineOn(), "the same face").toBe(face);
    const rest = await airings(island, 20_000);
    expect(rest.map((a) => a.id), "no second airing: the one on air keeps playing out, ONCE").toEqual([id]);
  });
});
