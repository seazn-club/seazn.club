import "server-only";
// Per-sport overlay T5b (R18, group 2 data, wire only): WHO SERVES in a set-based match, for the overlay wire.
//
// The answer is the ENGINE's reader, `setBasedServeContext(module, state, events)`: the call the pad makes
// (`skins/badminton.tsx` `serveContextOf`) and Match Day's court makes (`server/engine-db/serving.ts`), here over the
// overlay's own fold: the module's folded state and the void-resolved envelopes it was folded from (`FoldedFixture.state`,
// `.active`; the reader resolves voids itself, so the ledger with or without them answers alike). It is never derived here
// by a rule of our own.
//
// Which sports: every module that declares a serve rotation (`readsServe`, the reader's own source shape), which today is
// badminton, table tennis and volleyball. A sport that starts declaring one joins with no list here. Tennis is not one:
// its server already rides `summary.detail.serving` (F13), and `lib/overlay-serve.ts` reads the two sources as one.
//
// IDS ONLY inside the cache. `serveIdsOf` runs inside `cachedFold` (it replays the ledger, the expensive half), keyed on
// `last_seq`. A name is consent, and consent changes with no event to invalidate on, so `nameServe` resolves it per read,
// outside the cache, through `overlayPersonOf`'s ONE name read, as the cricket crease does.
import type { AnySportModule } from "@seazn/engine/sport";
import { setBasedServeContext, type SetBasedState } from "@seazn/engine/sports/setbased";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import type { FoldedFixture } from "@/server/engine-db/fold";
import { readsServe } from "@/server/engine-db/serving";
import { log } from "@/server/logger";

/** The serve as the fold cache holds it: the side, and the person the engine names, by id. */
export interface OverlayServeIds {
  side: "home" | "away";
  /** The engine's `serverPersonId`. Null for every badminton fixture (F14: BWF Law 11 picks the doubles server by service
   *  court, which the kernel does not fold) and every indoor volleyball one, for singles, and for an undeclared pair order.
   *  A person is named only where the engine names one: table tennis doubles and beach volleyball with a declared order. */
  personId: string | null;
}

/**
 * The serving side and person, as the engine's reader says them, or null.
 *
 * Null unless the module declares a serve rotation AND the reader names a side. Its invariant is
 * `serveOrderKnown === (side !== null)`, so an unknown answer ("undeclared" before anyone said who served, "match-over",
 * the deciding set's toss, a disputed chain) ships no serve, never a guess in its place.
 *
 * BEST EFFORT, like everything on the overlay's read: a reader that throws costs the wire its serve, never the fold it
 * rides in (a throw inside `cachedFold` would cost the overlay its clock, its window and its sponsor plan with it).
 */
export function serveIdsOf(module: AnySportModule, folded: FoldedFixture): OverlayServeIds | null {
  if (!readsServe(module)) return null;
  try {
    const ctx = setBasedServeContext(module, folded.state as SetBasedState, folded.active);
    return ctx.side === null ? null : { side: ctx.side, personId: ctx.serverPersonId };
  } catch (err) {
    log.error({ err, fixtureId: folded.fixtureId }, "overlay: serve reader failed, serving without it");
    return null;
  }
}

/** The person id the serve needs named, for `overlayPersonOf`'s one read (none when the engine names nobody). */
export function servePersonIdsIn(ids: OverlayServeIds | null): string[] {
  return ids?.personId ? [ids.personId] : [];
}

/**
 * The wire's `serve`: the side, and the consent-resolved name of the person the engine names. The name is absent when the
 * engine names nobody (F14) or the public line-up withholds it (no entry, or an empty name), so the side then ships
 * alone. Null when there is no serve.
 */
export function nameServe(
  ids: OverlayServeIds | null,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayLiveData["serve"] {
  if (ids === null) return null;
  const name = ids.personId === null ? undefined : personOf(ids.personId)?.name;
  return name ? { side: ids.side, name } : { side: ids.side };
}
