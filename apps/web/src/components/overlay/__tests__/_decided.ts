// Per-sport overlay group 3, H1 — the decided ledgers and the stage's outcome moments the group 3 seam tests share (a non-test
// module, the `_ledgers.ts` convention: importing a `.test.ts` would register its suites in the importer).
//
// The ledgers are real: a decision the engine's own walk reached (`walkToDecision`), written through the module's schemas and the
// write path's strict gate (`newLedger`), folded and projected the way the loader does (`wireOf`). The deciding event is the
// walk's last; the winner and the outcome kind are the ENGINE's fold, never typed.
import { stageIncoming, type StageIncomingInput } from "@/lib/overlay-incoming";
import { CLOSED_OVER_BASELINE_NONE } from "@/lib/overlay-end-of-over";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { moduleOf, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { SportDesign } from "../designs/types";
import { readOf } from "./_reads";

const msg = (key: string) => key;

/** The kinds an outcome producer raises. Group 3 widens the producers; the oracle's cells are about THESE kinds only. */
export const END_KINDS: readonly string[] = ["matchWon", "matchDrawn"];

/** Everything `stageIncoming` stages for a design on one wire and mount tip (group 3 H5: the interim end-moment counts read the rule
 *  slabs a decision raises too, which `END_KINDS` leaves out). */
export function stagedAll(sportKey: string, design: Pick<SportDesign, "overCard" | "draws" | "breakCards" | "outcomeMoments">, wire: OverlayLiveData, baseline: number, over: Partial<StageIncomingInput> = {}) {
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
    ...over,
  };
  return stageIncoming(input);
}

/** The outcome moments (by kind) `stageIncoming` stages for a design on one wire and mount tip. */
export function stagedEnd(sportKey: string, design: Pick<SportDesign, "overCard" | "draws" | "breakCards" | "outcomeMoments">, wire: OverlayLiveData, baseline: number, over: Partial<StageIncomingInput> = {}) {
  return stagedAll(sportKey, design, wire, baseline, over).filter((m) => END_KINDS.includes(m.kind));
}

/** Every variant of a sport the engine declares, plus its default config. */
export const variantsOf = (sportKey: string): (string | undefined)[] => [
  undefined,
  ...Object.keys((moduleOf(sportKey).variants ?? {}) as Record<string, unknown>),
];
export const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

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
export function walked(sportKey: string, variant: string | undefined, seed: number): LedgerRig {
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

