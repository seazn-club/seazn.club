// Per-sport overlay T3 (R40): the snapshots and reads the reducer tests hand `sync`. A read is ALWAYS `stageRead` over a
// snapshot — never a hand-typed `MomentRead` — so a test's read cannot disagree with the list it came beside. A fallback
// snapshot is built the way the loader builds one: the fallen-back source's fields emptied AND named in `fellBack`.
import type { OverlayLiveData, OverlaySource } from "@/components/public-site/live-score-data";
import { stageRead, type MomentRead } from "@/lib/overlay-incoming";
import { group1WireOf } from "@/server/overlay/clock-sport";
import { projectOverlayLiveData } from "@/server/overlay/project";
import { BREAK_ITEM_KINDS } from "../designs/types";

/** The contract's full break order (every kind, the contract's own order), which every pre-T3 queue test ran under. */
export const LEGACY_BREAK_ORDER = BREAK_ITEM_KINDS;

/** A minimal in-play snapshot: every source known, an empty window, no cricket bundle. */
export function snapshot(over: Partial<OverlayLiveData> = {}): OverlayLiveData {
  return { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC", recent: [], ...over };
}

/** `stageRead` over `snapshot(over)`. Cricket by default: T3's three position arms are cricket's. */
export function readOf(over: Partial<OverlayLiveData> = {}, sportKey = "cricket"): MomentRead {
  return stageRead(snapshot(over), sportKey);
}

/** The loader's shape for a read on which `sources` fell back: each source's fields emptied and the source named. */
/** The keys the loader's REAL unfolded answer carries (`UNFOLDED`: `folded: null`, no serve, `group1: {}` through `group1WireOf`),
 *  read off the real projector over an empty row, never typed: every other key of a wire is a fold's, and a fold fallback has none. */
const UNFOLDED_KEYS: ReadonlySet<string> = new Set(
  Object.keys(
    projectOverlayLiveData({
      row: { status: "in_play", summary: null, outcome: null, last_seq: null },
      folded: null,
      venueTz: "UTC",
      sportKey: null,
      recent: [],
      scoringStarted: false,
      serve: null,
      group1: group1WireOf({ fold: {}, replay: {}, personOf: () => undefined }),
    }),
  ),
);
/** Keys that are not the fold's: the row's own (`scheduledAtMs`), the plan the loader adds after the projection, the fallback marks. */
const NOT_THE_FOLDS = ["scheduledAtMs", "sponsorPlan", "fellBack"] as const;

export function fellBackSnapshot(base: OverlayLiveData, sources: readonly OverlaySource[]): OverlayLiveData {
  const s = new Set(sources);
  let d: OverlayLiveData = { ...base, fellBack: [...sources] };
  if (s.has("fold")) {
    // `{ ...UNFOLDED, fellBack: ["fold"] }`: nothing folded, so every derived field is the empty answer.
    d = { ...d, recent: [], cricketLive: null, cricketToss: null, lastClosedOver: null, highlights: null, scoringStarted: false, cricketInningsBreak: null };
    // Groups 1-2 (G1): tennis's and carrom's tosses are read OFF the fold, so a fold fallback empties them too.
    if (d.tennisToss !== undefined) d = { ...d, tennisToss: null };
    if (d.carromToss !== undefined) d = { ...d, carromToss: null };
    // Groups 1-2 (G3u review m3): and the rest of what a fold carries is gone too — `intermission`, `shootout`, `footballCards`,
    // `penaltyMinutes`, `periodPlan`, `clockAsOf`, `decidedSeq`, `decidedType`, `scorers`, `serve`, `clock`, `matchStartedAtMs`,
    // `cricket`... — each a key the real unfolded answer does not have. (The cricket keys above stay `null`, as before.)
    const kept = (k: string): boolean => UNFOLDED_KEYS.has(k) || (NOT_THE_FOLDS as readonly string[]).includes(k) || k === "tennisToss" || k === "carromToss" || k.startsWith("cricket") || k === "lastClosedOver" || k === "highlights";
    d = Object.fromEntries(Object.entries(d).filter(([k]) => kept(k))) as OverlayLiveData;
  }
  if (s.has("window")) d = { ...d, recent: [] };
  if (s.has("cricket")) d = { ...d, cricketLive: null, cricketToss: null, lastClosedOver: null, highlights: null, scoringStarted: false, cricketInningsBreak: null };
  if (s.has("plan")) d = { ...d, sponsorPlan: null };
  return d;
}
