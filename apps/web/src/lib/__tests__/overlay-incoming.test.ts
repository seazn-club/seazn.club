// The overlay stage's ONE incoming list (R4 S15 fix round 1, m1): its two gates (the delay, the match card) and the
// sponsor cards' mount-tip filter, at their boundaries, plus the key the queue hook dispatches on. The composition over
// REAL loader data is the sponsor seam's (server/sponsors/__tests__/seam.test.ts), which calls this same function.
//
// Sport: `generic` declares no moment rules, so every moment below is one this test put there on purpose (a plan's card
// or the toss). One cricket case (final review S15 O2), single sport because the end-of-over card is cricket's alone: a
// REAL over whose last ball is a boundary, folded by the engine, so the six's moment, the over's card and the sponsor card
// all sit at the over's last seq and the ONE list's order is what decides which airs first.
import { describe, expect, it } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, SIM_CONFIGS } from "@seazn/engine/testkit";
import { incomingKey, stageIncoming, type StageIncomingInput } from "@/lib/overlay-incoming";
import { CLOSED_OVER_BASELINE_NONE } from "@/lib/overlay-end-of-over";
import { sponsorMomentId, SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, type SponsorPlan } from "@/lib/sponsor-plan";
import { buildOverlayRecent, overlayCricketBundleIds, replayDerived } from "@/server/overlay/recent";
import { TWO_BEAT_OVER_DESIGN } from "@/components/overlay/__tests__/_two-beat-over-design";
import { readOf } from "@/components/overlay/__tests__/_reads";
import { DESIGN_BY_SPORT } from "@/components/overlay/designs";
import type { SportDesign } from "@/components/overlay/designs/types";
import { CLOCK_GOAL_BREAK_CARDS } from "@/components/overlay/designs/clock-goal/break-cards";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";

const msg = (key: string) => key;
const CARD = { id: "c1", sponsorId: "c1", name: "Quay Fisheries", logoUrl: null, tier: "gold" as const, onStream: true, shortCode: "QUAY" };
/** T4: the card's tier's look, an over_end's (minor) hold. */
const look = { style: SPONSOR_STYLE_BY_TIER[CARD.tier], holdMs: SPONSOR_HOLD_MS_BY_SIZE.minor };
/** A plan airing one break, at ledger seq `seq`. */
const planAt = (seq: number): SponsorPlan => ({
  cards: [CARD],
  airings: [{ momentId: sponsorMomentId(seq, "over_end"), seq, cardId: CARD.id, style: look.style, holdMs: look.holdMs, breakKind: "over_end" }],
});
const base = (over: Partial<StageIncomingInput> = {}): StageIncomingInput => ({
  sportKey: "generic",
  recent: [],
  lastClosedOver: null,
  toss: null,
  scoringStarted: false,
  sponsorPlan: null,
  momentBaseline: 0,
  sponsorsAtMount: new Set<string>(),
  inningsBreaksAtMount: new Set<number>(),
  closedOverBaseline: CLOSED_OVER_BASELINE_NONE,
  cricketLive: null,
  cricketInningsBreak: null,
  batterBaseline: null,
  overCard: TWO_BEAT_OVER_DESIGN.overCard,
  draws: TWO_BEAT_OVER_DESIGN.draws,
  read: readOf(),
  msg,
  sideShorts: ["HAR", "RID"],
  sideNames: ["Harbour XI", "Ridge XI"],
  showMatchCard: false,
  awaitingDelay: false,
  // Groups 1-2 (G3): a design with no break card and no outcome moment (the two-beat double, cricket), nothing decided.
  breakCards: [],
  outcomeMoments: [],
  decision: { outcome: null, decidedSeq: null, decidedType: null },
  departed: false,
  ...over,
});
const sponsorIds = (list: readonly { seq: number; kind: string }[]) => list.filter((m) => m.kind.startsWith("sponsor.")).map((m) => `${m.seq}:${m.kind}`);

describe("stageIncoming", () => {
  it("EMPTY FIRST: nothing in, nothing out — and an awaited delay empties a list that has content", () => {
    expect(stageIncoming(base())).toEqual([]);
    const full = base({ sponsorPlan: planAt(6), toss: { sport: "cricket", toss: { wonBySide: 0, elected: "bat" } } });
    expect(stageIncoming(full).length, "premise: the input carries a card and a toss").toBe(2);
    expect(stageIncoming({ ...full, awaitingDelay: true })).toEqual([]);
  });

  it("a plan's card airs only BEHIND the mount's tip: seq == baseline is the break the page mounted after, never replayed", () => {
    const seq = 6;
    const checked = [seq - 1, seq, seq + 1].map((baseline) => sponsorIds(stageIncoming(base({ sponsorPlan: planAt(seq), momentBaseline: baseline }))));
    expect(checked).toEqual([[sponsorMomentId(seq, "over_end")], [], []]);
  });

  it("the toss joins only while no match card is up, and goes once scoring has started", () => {
    const toss = { sport: "cricket" as const, toss: { wonBySide: 1 as const, elected: "bowl" as const } };
    const graphics = (over: Partial<StageIncomingInput>) => stageIncoming(base({ toss, ...over })).map((m) => m.graphic);
    expect(graphics({})).toEqual(["toss"]);
    expect(graphics({ showMatchCard: true })).toEqual([]);
    expect(graphics({ scoringStarted: true })).toEqual([]);
  });

  it("the cards come LAST, after the toss (the ONE list's order)", () => {
    const list = stageIncoming(base({ sponsorPlan: planAt(6), toss: { sport: "cricket", toss: { wonBySide: 0, elected: "bat" } } }));
    expect(list.map((m) => m.graphic)).toEqual(["toss", "sponsor"]);
  });
});

describe("cricket: a boundary on the over's last ball (final review S15 O2)", () => {
  const T0 = Date.parse("2026-10-31T10:00:00.000Z");
  /** The first over, five dots then `last`, folded by the real engine: the stage's own inputs, read as the loader reads them. */
  const over = (last: Record<string, unknown>) => {
    const mod = builtinModules.find((x) => x.key === "cricket")!;
    const cfg = mod.configSchema.parse(SIM_CONFIGS.cricket ?? {});
    const lineups = defaultLineupPair(mod.positions);
    const ball = (ballInOver: number, extra: Record<string, unknown> = { runs: { bat: 0 } }) =>
      ["cricket.ball", { over: 0, ballInOver, striker: "H-p1", nonStriker: "H-p2", bowler: "A-p11", ...extra }] as const;
    const stream = [["cricket.toss", { wonBy: "H", elected: "bat" }], ["core.start", {}], ...[1, 2, 3, 4, 5].map((n) => ball(n)), ball(6, last)] as const;
    const events: EventEnvelope[] = stream.map(([type, payload], i) => ({
      ...makeEnvelope(i + 1, { type, payload } as never),
      recordedAt: new Date(T0 + i * 20_000).toISOString(),
    }));
    foldMatch(mod as never, cfg as never, lineups, events); // every payload is one the engine accepts
    const { bySeq } = replayDerived({ sportKey: "cricket", module: mod as never, cfg: cfg as never, lineups, active: events, window: 40 });
    const recent = buildOverlayRecent({ active: events, sides: [lineups.home.entrantId, lineups.away.entrantId], personOf: () => undefined, window: 40, derived: bySeq });
    const lastClosedOver = overlayCricketBundleIds({ sportKey: "cricket", module: mod as never, cfg, lineups }, events).lastClosedOver;
    return { seq: events.at(-1)!.seq, recent, lastClosedOver };
  };
  const ids = (list: readonly { seq: number; kind: string }[]) => list.map((m) => `${m.seq}:${m.kind}`);

  it("the six's moment, then the over's card, then the sponsor card - all at the last ball's seq - and a dot ball is the control: no six, the same over card", () => {
    const six = over({ runs: { bat: 6 }, boundary: 6 });
    expect(six.lastClosedOver?.over, "premise: the ledger closed over 1").toBe(1);
    const list = stageIncoming(base({ sportKey: "cricket", recent: six.recent, lastClosedOver: six.lastClosedOver, sponsorPlan: planAt(six.seq), scoringStarted: true }));
    const eoo = list.filter((m) => m.kind.startsWith("endOfOver")).map((m) => `${m.seq}:${m.kind}`);
    expect(eoo.length, "premise: the over's card is in the list").toBeGreaterThan(0);
    expect(ids(list)).toEqual([`${six.seq}:six`, `${six.seq}:six.bis`, ...eoo, sponsorMomentId(six.seq, "over_end")]);

    // The control: the same over ending on a dot. The over's card and the sponsor card stay; there is no six to precede them.
    const dot = over({ runs: { bat: 0 } });
    expect(dot.lastClosedOver?.over, "premise: the dot ball closes the same over").toBe(1);
    const quiet = stageIncoming(base({ sportKey: "cricket", recent: dot.recent, lastClosedOver: dot.lastClosedOver, sponsorPlan: planAt(dot.seq), scoringStarted: true }));
    expect(ids(quiet)).toEqual([...eoo, sponsorMomentId(dot.seq, "over_end")]);
  });
});

describe("incomingKey — what the queue hook dispatches on", () => {
  it("a fresh array of the same moments is the same key (no dispatch); a new id, a dropped id or an empty list is a new one", () => {
    const one = stageIncoming(base({ sponsorPlan: planAt(6) }));
    const again = stageIncoming(base({ sponsorPlan: planAt(6) }));
    expect(again, "premise: a fresh array").not.toBe(one);
    expect(incomingKey(again)).toBe(incomingKey(one));
    expect(incomingKey(stageIncoming(base({ sponsorPlan: planAt(12) })))).not.toBe(incomingKey(one));
    expect(incomingKey([])).toBe("");
    expect(incomingKey(one)).not.toBe("");
  });

  // Final review S15: the hook (`use-moment-queue.ts`) keys its effect on `incomingKey`, so a key that drops part of the
  // identity is a lost dispatch. Two lists of ONE length and ONE seq differing only in kind (a six and its sponsor card
  // share the over's last seq), and two of one kind and one length differing in seq: a count-only key misses both, a
  // seq-only key the first, a kind-only key the second.
  it("the key is the seq AND the kind of every moment: same length + same seq, or same length + same kind, are new keys", () => {
    const card = stageIncoming(base({ sponsorPlan: planAt(6) }));
    const six = [{ ...card[0]!, kind: "six", graphic: "six" as never }];
    expect(card.length, "premise").toBe(1);
    expect(six[0]!.seq, "premise: one seq").toBe(card[0]!.seq);
    expect(incomingKey(six), "same seq, another kind").not.toBe(incomingKey(card));
    const later = stageIncoming(base({ sponsorPlan: planAt(7) }));
    expect(later[0]!.kind, "premise: one kind").toBe(card[0]!.kind);
    expect(incomingKey(later), "same kind, another seq").not.toBe(incomingKey(card));
  });
});

// Groups 1-2 (G3, C14): the break card and MATCH WON are staged only for a design that DRAWS and DECLARES them. The rows run over the
// REAL wire (a ledger → the loader's own pure body, `wireOf`) for EVERY registry sport, each under its own registered design.
describe("groups 1-2 G3 — the break card and MATCH WON, staged through the real stage input (counted per design)", () => {
  const VARIANTS: Record<string, string | undefined> = { cricket: "t20", boardgame: "classical", carrom: "icf", volleyball: "indoor", badminton: "bwf", tabletennis: "bo5", tennis: "tour", hockey: "fih-shootout", icehockey: "iihf" };
  /** A decided-by-play ledger whose outcome the ENGINE reads as a win, or null when no walk in 24 seeds wins. */
  function decidedWin(sportKey: string): LedgerRig | null {
    for (let seed = 1; seed <= 24; seed++) {
      const probe = newLedger(sportKey, { variant: VARIANTS[sportKey] });
      const rig = newLedger(sportKey, { variant: VARIANTS[sportKey] });
      for (const ev of walkToDecision(sportKey, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
      if ((rig.fold().outcome as { kind?: string } | null)?.kind === "win") return rig;
    }
    return null;
  }
  const stageFor = (sportKey: string, design: Pick<SportDesign, "draws" | "breakCards" | "outcomeMoments">, wire: ReturnType<typeof wireOf>, baseline: number) =>
    stageIncoming(
      base({
        sportKey,
        recent: wire.recent,
        momentBaseline: baseline,
        draws: design.draws,
        breakCards: design.breakCards,
        outcomeMoments: design.outcomeMoments,
        decision: wire,
      }),
    );
  const matchWonIn = <T extends { graphic?: string }>(list: readonly T[]): T[] => list.filter((m) => m.graphic === "matchWon");

  it("EVERY registered design: a decided-after-mount win stages MATCH WON iff the design lists `matchWon` (today: none do, so none); a test design that lists it stages ONE", () => {
    let designs = 0;
    let decided = 0;
    let staged = 0;
    for (const [sportKey, design] of Object.entries(DESIGN_BY_SPORT)) {
      const rig = decidedWin(sportKey);
      designs++;
      if (rig === null) continue; // a sport whose walk never wins has no MATCH WON to gate; the count below names how many did
      decided++;
      const wire = wireOf(rig);
      const seq = rig.events.at(-1)!.seq;
      const list = stageFor(sportKey, { ...design, draws: [...design.draws, "moment"] }, wire, seq - 1);
      expect(matchWonIn(list), `${sportKey}: staged iff the design's own outcomeMoments lists it`).toHaveLength(design.outcomeMoments.includes("matchWon") ? 1 : 0);
      // The pair: the SAME decision under a design that lists `matchWon` stages exactly one, on the deciding seq.
      const withIt = stageFor(sportKey, { ...design, draws: [...design.draws, "moment"], outcomeMoments: ["matchWon"] }, wire, seq - 1);
      expect(matchWonIn(withIt), `${sportKey}: the pair`).toHaveLength(1);
      expect(matchWonIn(withIt)[0]!.seq).toBe(seq);
      // Mounted AT the decision: none, whichever design.
      expect(matchWonIn(stageFor(sportKey, { ...design, outcomeMoments: ["matchWon"] }, wire, seq)), `${sportKey}: mounted decided`).toEqual([]);
      staged++;
    }
    expect(designs, "every registry sport was visited").toBe(Object.keys(DESIGN_BY_SPORT).length);
    expect(decided, "anti-vacuity: most sports' walks reach a win").toBeGreaterThanOrEqual(7);
    expect(staged).toBe(decided);
  });

  it("the design's `draws` is the second gate: a design that lists `matchWon` but does not draw `moment` stages none (N6)", () => {
    const rig = decidedWin("football")!;
    const wire = wireOf(rig);
    const seq = rig.events.at(-1)!.seq;
    expect(matchWonIn(stageFor("football", { draws: ["moment"], breakCards: [], outcomeMoments: ["matchWon"] }, wire, seq - 1))).toHaveLength(1);
    expect(matchWonIn(stageFor("football", { draws: ["sponsor"], breakCards: [], outcomeMoments: ["matchWon"] }, wire, seq - 1))).toEqual([]);
  });

  it("a departed side stages no MATCH WON even under a design that lists it (C9)", () => {
    const rig = decidedWin("football")!;
    const wire = wireOf(rig);
    const seq = rig.events.at(-1)!.seq;
    const design = { draws: ["moment" as const], breakCards: [], outcomeMoments: ["matchWon" as const] };
    expect(matchWonIn(stageIncoming(base({ sportKey: "football", recent: wire.recent, momentBaseline: seq - 1, ...design, decision: wire, departed: true })))).toEqual([]);
    expect(matchWonIn(stageIncoming(base({ sportKey: "football", recent: wire.recent, momentBaseline: seq - 1, ...design, decision: wire, departed: false })))).toHaveLength(1);
  });

  it("a half-time whistle's break card is staged only where the design BOTH draws `break-card` and names the kind; the design's breakOrder is not the stage's concern", () => {
    const rig = newLedger("football");
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    const ht = rig.add("football.period", { phase: "HT" });
    const wire = wireOf(rig);
    const cards = CLOCK_GOAL_BREAK_CARDS.football!;
    const drawsIt = [...TWO_BEAT_OVER_DESIGN.draws, "break-card" as const];
    const cardsOf = <T extends { graphic?: string }>(list: readonly T[]): T[] => list.filter((m) => m.graphic === "breakCard");
    let checked = 0;
    // Every registered design, as it is today: since the G4b switch the three clock-and-goal sports draw break cards, so a half-time
    // whistle stages ONE under a design whose declared table (`CLOCK_GOAL_BREAK_CARDS`, held to the engine by `break-mapping.test.ts`)
    // names `half_time` - football's and hockey's - and none under ice hockey's (its breaks are periods) or any design that draws no card.
    let staged = 0;
    for (const [sportKey, design] of Object.entries(DESIGN_BY_SPORT)) {
      const names = CLOCK_GOAL_BREAK_CARDS[sportKey]?.includes("half_time") === true;
      expect(cardsOf(stageFor("football", design, wire, ht.seq - 1)), `${sportKey}'s design`).toHaveLength(names ? 1 : 0);
      if (names) staged++;
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(Object.keys(DESIGN_BY_SPORT).length);
    expect(staged, "anti-vacuity: the designs that name half-time stage a card").toBe(2);
    const row = (draws: readonly SportDesign["draws"][number][], breakCards: readonly string[], baseline = ht.seq - 1) =>
      cardsOf(stageFor("football", { draws, breakCards, outcomeMoments: [] }, wire, baseline));
    expect(row(drawsIt, cards), "draws it and names the kind: ONE").toHaveLength(1);
    expect(row(TWO_BEAT_OVER_DESIGN.draws, cards), "names the kind but does not draw break cards").toEqual([]);
    expect(row(drawsIt, []), "draws break cards but names no kind").toEqual([]);
    expect(row(drawsIt, ["period_end"]), "names another kind").toEqual([]);
    expect(row(drawsIt, cards, ht.seq), "mounted at the whistle").toEqual([]);
  });

  it("the ONE list's order: a goal's slabs, then MATCH WON, then the break card, then the break's sponsor (score moments first)", () => {
    const rig = newLedger("football", { cfg: { shootout: false } });
    rig.add("core.start", {});
    rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    rig.add("football.goal", { by: "H", scorer: "H-p4", at: { period: "H1", elapsed: 100 } });
    const ht = rig.add("football.period", { phase: "HT" });
    const wire = wireOf(rig);
    // A decision the wire does not carry (HT is no decision): MATCH WON is exercised by the rows above; here the order of the rest.
    const list = stageIncoming(
      base({
        sportKey: "football",
        recent: wire.recent,
        momentBaseline: 0,
        draws: [...TWO_BEAT_OVER_DESIGN.draws, "break-card"],
        breakCards: CLOCK_GOAL_BREAK_CARDS.football!,
        outcomeMoments: ["matchWon"],
        decision: { outcome: { kind: "win", winner: "H" }, decidedSeq: ht.seq, decidedType: "football.goal" },
        sponsorPlan: planAt(ht.seq),
        read: readOf({ sponsorPlan: planAt(ht.seq) }, "football"),
      }),
    );
    expect(list.map((m) => m.graphic ?? "slab")).toEqual(["slab", "slab", "matchWon", "breakCard", "sponsor"]);
  });
});
