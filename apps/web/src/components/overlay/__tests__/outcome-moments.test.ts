// Per-sport overlay group 3, H1 — which outcome slabs (MATCH WON, DRAW) the core stages for a design.
//
// THE CHARACTERISATION ORACLE (H1 Step 1, review m18 — committed BEFORE any H1 change). For every registry sport on the design
// the table hands it (`designFor`), and for the legacy bug on every registry sport (the fallback any sport key can draw), the
// outcome moments `stageIncoming` stages on four cases:
//   win     — a decided win reaching the page AFTER it mounted;
//   atMount — the same decision, the page mounted on it (the mount tip is the deciding seq);
//   draw    — a draw decided after mount, where the sport can draw by play (`null` where it cannot);
//   voided  — the deciding event taken back.
// `TODAY` is what the unmodified code produced, read off a run and committed; H1 must leave every cell as it is (its own
// producer only stages for a design that LISTS it, and no registered design lists it yet — group 3's H6-H8 do).
//
// The ledgers are real: a decision the engine's own walk reached (`walkToDecision`), written through the module's schemas and
// the write path's strict gate (`newLedger`), folded and projected the way the loader does (`wireOf`). The deciding event is the
// walk's last; the winner and the outcome kind are the ENGINE's fold, never typed.
import { describe, expect, it } from "vitest";
import { stageIncoming, type StageIncomingInput } from "@/lib/overlay-incoming";
import { CLOSED_OVER_BASELINE_NONE } from "@/lib/overlay-end-of-over";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { moduleOf, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../designs";
import type { SportDesign, SportKey } from "../designs/types";
import { momentIdOf } from "../moment-queue";
import { readOf } from "./_reads";

const msg = (key: string) => key;

/** The kinds an outcome producer raises. Group 3 widens the producers; the oracle's cells are about THESE kinds only. */
export const END_KINDS: readonly string[] = ["matchWon", "matchDrawn"];

/** The outcome moments (by kind) `stageIncoming` stages for a design on one wire and mount tip. */
function stagedEnd(sportKey: string, design: SportDesign, wire: ReturnType<typeof wireOf>, baseline: number) {
  const input: StageIncomingInput = {
    sportKey,
    recent: wire.recent,
    lastClosedOver: null,
    toss: null,
    scoringStarted: false,
    sponsorPlan: null,
    momentBaseline: baseline,
    sponsorsAtMount: new Set<string>(),
    inningsBreaksAtMount: new Set<number>(),
    closedOverBaseline: CLOSED_OVER_BASELINE_NONE,
    cricketLive: null,
    cricketInningsBreak: null,
    batterBaseline: null,
    overCard: design.overCard,
    draws: design.draws,
    breakCards: design.breakCards,
    outcomeMoments: design.outcomeMoments,
    decision: wire,
    departed: false,
    read: readOf({}, sportKey),
    msg,
    sideShorts: ["HAR", "RID"],
    sideNames: ["Harbour XI", "Ridge XI"],
    showMatchCard: false,
    awaitingDelay: false,
  };
  return stageIncoming(input).filter((m) => END_KINDS.includes(m.kind));
}

/** Every variant of a sport the engine declares, plus its default config. */
const variantsOf = (sportKey: string): (string | undefined)[] => [
  undefined,
  ...Object.keys((moduleOf(sportKey).variants ?? {}) as Record<string, unknown>),
];
const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

/** A ledger the engine's walk decided, with the variant it was built under (so a test can rebuild it fresh). */
export interface Decided {
  rig: LedgerRig;
  variant: string | undefined;
  /** The deciding event: the walk's last, appended through the rig. */
  deciding: LedgerRig["events"][number];
  /** The ENGINE's fold of the outcome. */
  outcome: { kind: string; winner?: string };
}

/** Builds the ledger for (sport, variant, seed) through the real walk. */
function walked(sportKey: string, variant: string | undefined, seed: number): LedgerRig {
  const probe = newLedger(sportKey, { variant });
  const rig = newLedger(sportKey, { variant });
  for (const ev of walkToDecision(sportKey, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
  return rig;
}

const decidedCache = new Map<string, Omit<Decided, "rig"> & { seed: number } | null>();
/** A fresh ledger the engine's own walk decides with the outcome kind the ENGINE's fold reads, or null when no (variant, seed)
 *  reaches it. Fresh on every call: a caller may void or append without touching another's. */
export function decidedLedger(sportKey: string, kind: "win" | "draw"): Decided | null {
  const key = `${sportKey}:${kind}`;
  if (!decidedCache.has(key)) {
    let found: (Omit<Decided, "rig"> & { seed: number }) | null = null;
    search: for (const variant of variantsOf(sportKey)) {
      for (const seed of SEEDS) {
        const rig = walked(sportKey, variant, seed);
        const outcome = rig.fold().outcome as { kind: string; winner?: string } | null;
        if (outcome?.kind === kind) {
          found = { variant, deciding: rig.events.at(-1)!, outcome, seed };
          break search;
        }
      }
    }
    decidedCache.set(key, found);
  }
  const hit = decidedCache.get(key)!;
  if (hit === null) return null;
  const rig = walked(sportKey, hit.variant, hit.seed);
  return { rig, variant: hit.variant, deciding: rig.events.at(-1)!, outcome: hit.outcome };
}

type Cell = readonly string[];
interface Row {
  win: Cell;
  atMount: Cell;
  /** `null` = the sport cannot draw by play (guarded below against the engine's own walk). */
  draw: Cell | null;
  voided: Cell;
}
const NONE: Cell = [];
const WON: Cell = ["matchWon"];

/** What the unmodified staging produced (4abc73bfd9), committed. The clock-and-goal and set designs list `matchWon` (groups C14);
 *  cricket and the legacy bug list none. No design lists a draw, so no cell of the `draw` column holds anything. */
export const TODAY: Readonly<Record<string, Row>> = {
  badminton: { win: WON, atMount: NONE, draw: null, voided: NONE },
  boardgame: { win: NONE, atMount: NONE, draw: NONE, voided: NONE },
  carrom: { win: NONE, atMount: NONE, draw: null, voided: NONE },
  cricket: { win: NONE, atMount: NONE, draw: NONE, voided: NONE },
  football: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  generic: { win: NONE, atMount: NONE, draw: NONE, voided: NONE },
  hockey: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  icehockey: { win: WON, atMount: NONE, draw: NONE, voided: NONE },
  tabletennis: { win: WON, atMount: NONE, draw: null, voided: NONE },
  tennis: { win: WON, atMount: NONE, draw: null, voided: NONE },
  volleyball: { win: WON, atMount: NONE, draw: null, voided: NONE },
};

/** The four cases for one (sport, design): the kinds staged. */
function casesOf(sportKey: string, design: SportDesign): { win: string[]; atMount: string[]; draw: string[] | null; voided: string[] } {
  const won = decidedLedger(sportKey, "win");
  if (won === null) throw new Error(`premise: no walk of ${sportKey} decides a win`);
  const seq = won.deciding.seq;
  const kinds = (list: ReturnType<typeof stagedEnd>) => list.map((m) => m.kind);
  const win = kinds(stagedEnd(sportKey, design, wireOf(won.rig), seq - 1));
  const atMount = kinds(stagedEnd(sportKey, design, wireOf(won.rig), seq));
  // The deciding event taken back: the page mounted before it, so only the undecided wire is left to stage from.
  const undone = decidedLedger(sportKey, "win")!;
  undone.rig.voidOf(undone.deciding);
  const voided = kinds(stagedEnd(sportKey, design, wireOf(undone.rig), seq - 1));
  const drawn = decidedLedger(sportKey, "draw");
  const draw = drawn === null ? null : kinds(stagedEnd(sportKey, design, wireOf(drawn.rig), drawn.deciding.seq - 1));
  return { win, atMount, draw, voided };
}

describe("the characterisation oracle — what staging stages for each registered design TODAY (counted)", () => {
  const SPORTS = Object.keys(DESIGN_BY_SPORT);

  it("the oracle covers exactly the registry's sports, and its `null` draws are the sports the engine's own walk never draws", () => {
    expect(SPORTS.length, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(Object.keys(TODAY).sort(), "one row per registered design").toEqual([...SPORTS].sort());
    let guarded = 0;
    for (const sportKey of SPORTS) {
      const drawable = decidedLedger(sportKey, "draw") !== null;
      expect(TODAY[sportKey]!.draw !== null, `${sportKey}: the oracle's draw column agrees with whether the engine's walk reaches a draw`).toBe(drawable);
      guarded++;
    }
    expect(guarded).toBe(SPORTS.length);
    expect(
      SPORTS.filter((k) => TODAY[k]!.draw !== null).length,
      "anti-vacuity: some sports draw (so the draw column proves something)",
    ).toBeGreaterThan(0);
  });

  it("every registry sport on ITS design: win / atMount / draw / voided stage exactly the committed kinds", () => {
    let cells = 0;
    let stagedAny = 0;
    for (const sportKey of SPORTS) {
      const design = designFor(sportKey as SportKey);
      const got = casesOf(sportKey, design);
      const want = TODAY[sportKey]!;
      expect(got.win, `${sportKey} (${design.id}): a win decided after mount`).toEqual(want.win);
      expect(got.atMount, `${sportKey}: the same decision, mounted on it`).toEqual(want.atMount);
      expect(got.draw, `${sportKey}: a draw decided after mount`).toEqual(want.draw);
      expect(got.voided, `${sportKey}: the deciding event taken back`).toEqual(want.voided);
      cells += 3 + (got.draw === null ? 0 : 1);
      stagedAny += got.win.length;
    }
    expect(cells, "cells compared: 3 per sport, 4 where it can draw").toBeGreaterThan(SPORTS.length * 3 - 1);
    expect(stagedAny, "anti-vacuity: some design stages MATCH WON on a win, so the win column proves something").toBeGreaterThan(0);
  });

  it("the id a staged MATCH WON carries is the deciding seq plus the ENGINE's winner (the oracle's cells are not just kinds)", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const design = designFor(sportKey as SportKey);
      if (TODAY[sportKey]!.win.length === 0) continue;
      const won = decidedLedger(sportKey, "win")!;
      const ids = stagedEnd(sportKey, design, wireOf(won.rig), won.deciding.seq - 1).map(momentIdOf);
      expect(ids, `${sportKey}`).toEqual([`${won.deciding.seq}:matchWon:${won.outcome.winner}`]);
      checked++;
    }
    expect(checked, "designs that list matchWon").toBe(SPORTS.filter((k) => TODAY[k]!.win.length > 0).length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the legacy bug, the fallback any sport key can draw, stages no outcome moment on any case, on every registry sport", () => {
    expect(LEGACY_BUG_DESIGN.outcomeMoments, "premise: it lists none").toEqual([]);
    let cells = 0;
    for (const sportKey of SPORTS) {
      const got = casesOf(sportKey, LEGACY_BUG_DESIGN);
      expect(got.win, `${sportKey} on the legacy bug`).toEqual([]);
      expect(got.atMount).toEqual([]);
      expect(got.draw ?? []).toEqual([]);
      expect(got.voided).toEqual([]);
      cells += 3 + (got.draw === null ? 0 : 1);
    }
    expect(cells, "cells compared").toBeGreaterThan(SPORTS.length * 3 - 1);
  });
});
