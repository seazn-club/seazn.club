// Per-sport overlay T3 (R40): the snapshots and reads the reducer tests hand `sync`. A read is ALWAYS `stageRead` over a
// snapshot — never a hand-typed `MomentRead` — so a test's read cannot disagree with the list it came beside. A fallback
// snapshot is built the way the loader builds one: the fallen-back source's fields emptied AND named in `fellBack`.
import type { OverlayLiveData, OverlaySource } from "@/components/public-site/live-score-data";
import { stageRead, type MomentRead } from "@/lib/overlay-incoming";
import { BREAK_ITEM_KINDS } from "../designs/types";

/** The legacy bug's break order (`LEGACY_BUG_DESIGN.breakOrder`), which every pre-T3 queue test ran under. */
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
export function fellBackSnapshot(base: OverlayLiveData, sources: readonly OverlaySource[]): OverlayLiveData {
  const s = new Set(sources);
  let d: OverlayLiveData = { ...base, fellBack: [...sources] };
  if (s.has("fold")) {
    // `{ ...UNFOLDED, fellBack: ["fold"] }`: nothing folded, so every derived field is the empty answer.
    d = { ...d, recent: [], cricketLive: null, cricketToss: null, lastClosedOver: null, highlights: null, scoringStarted: false, cricketInningsBreak: null };
    // Groups 1-2 (G1): tennis's and carrom's tosses are read OFF the fold, so a fold fallback empties them too.
    if (d.tennisToss !== undefined) d = { ...d, tennisToss: null };
    if (d.carromToss !== undefined) d = { ...d, carromToss: null };
  }
  if (s.has("window")) d = { ...d, recent: [] };
  if (s.has("cricket")) d = { ...d, cricketLive: null, cricketToss: null, lastClosedOver: null, highlights: null, scoringStarted: false, cricketInningsBreak: null };
  if (s.has("plan")) d = { ...d, sponsorPlan: null };
  return d;
}
