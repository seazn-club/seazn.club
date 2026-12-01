// Per-sport overlay T5b (R18): WHO SERVES, as a group 2 design reads it. CLIENT-SAFE: a design is a client component, and
// a client component importing `@/server/**` is a build failure, so this imports nothing of the server but types.
//
// Two sources, never competing: the set-based sports (badminton, table tennis, volleyball) carry the overlay's own `serve`
// (`server/overlay/serve.ts`, off the engine's reader), and tennis carries the engine's `summary.detail.serving` (F13: on
// the wire before T5b). The engine never fills both for one sport, so the order below is a fallback, not a tiebreak. Tennis's
// POINTS stay with `scoreLevels(data.summary)` (`lib/score/levels.ts`).
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { servingSide } from "@/lib/public-site";

export type OverlayServe = NonNullable<OverlayLiveData["serve"]>;

/** `data.serve`, else tennis's `summary.detail.serving` as `{ side }`, else null (nobody known to serve). */
export function serveOf(data: OverlayLiveData): OverlayServe | null {
  if (data.serve) return data.serve;
  const side = servingSide(data.summary);
  return side === null ? null : { side };
}
