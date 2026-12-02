// The knockout draw: who a root knockout's Generate places where. A leaf of the engine-db layer (it needs only lib/swiss-draw),
// so the completion read (engine-db/competition.ts) and Generate (usecases/stages/generate-tx.ts) share ONE rule without an
// import cycle. Re-exported from usecases/stages/generators.ts for the existing importers.
import { isReconcilingBracketKind } from "@/lib/reconciling-bracket-kinds";
import { swissDrawSeed, swissRoundOneOrder } from "@/lib/swiss-draw";
import type { ActiveEntrant } from "@/server/usecases/stages/types";

/**
 * W4 T7 (K5; RB4-D3, RB4-D6, X-SD-6/X-SD-9): whether a drawn root bracket's (`drawsRootField`) Generate DRAWS its field — the unseeded entrants placed
 * at random (`knockoutDrawOrder`), never in registration order. Not when an API `slotOrder` is set (RB4-D6: the slot map
 * overrides the draw, and it indexes into the field as given), nor when the stage draws from `config.qualified` (a fed
 * stage: that order IS the seeding), nor when nobody is unseeded (a wholly seeded field is the fold alone, X-SW-22's rule).
 */
export function knockoutDraws(active: readonly ActiveEntrant[], cfg: Record<string, unknown>): boolean {
  return !Array.isArray(cfg.slotOrder) && !Array.isArray(cfg.qualified) && active.some((e) => e.seed === null);
}

/**
 * W4 T7 (K5; RB4-D3/D4): a drawn root bracket's field in DRAW order — the seeded first, by seed (the engine folds them,
 * RB4-D1/D2), then the unseeded shuffled with the stage's own seed (`swissRoundOneOrder(swissDrawSeed(stageId), …)`, the
 * W3 draw: one PRNG, one seed rule, so the same stage and the same field always draw the same bracket — RB4-D4, and a
 * Rebuild reuses it, RB4-D5). `active` itself (a copy, in its order) when the stage does not draw (`knockoutDraws`).
 */
export function knockoutDrawOrder(stageId: string, active: readonly ActiveEntrant[], cfg: Record<string, unknown>): ActiveEntrant[] {
  if (!knockoutDraws(active, cfg)) return [...active];
  const byId = new Map(active.map((e) => [e.id, e]));
  return swissRoundOneOrder(swissDrawSeed(stageId), active).map((id) => {
    const e = byId.get(id);
    if (e === undefined) throw new Error(`knockoutDrawOrder: the draw returned ${id}, which is not in the field`);
    return e;
  });
}


/** The ROOT bracket kinds whose Generate DRAWS the unseeded (RB4-D3): a knockout and a double elimination, which are exactly the kinds whose root
 *  bracket reconciles (`RECONCILING_BRACKET_KINDS`, "the ONE list" - review m2), so the two cannot drift: a double elimination's winners' bracket
 *  follows the knockout family's draw rules unchanged (RB6-D2, ruling 268): seeds on the fold, byes to the top seeds first, the unseeded drawn with the
 *  stage's own stored seed, and Rebuild reuses it (RB6-P4). A stepladder and a page playoff are placed by their qualification order, never drawn. The
 *  ONE predicate Generate (generate-tx.ts) and the completion read (`rootBracketOrder`) both ask, so the read can never invent a shuffle Generate did
 *  not use. */
export function drawsRootField(kind: string): boolean {
  return isReconcilingBracketKind(kind);
}

/** The order a ROOT bracket stage was laid out in (review M2): Generate draws a knockout and a double elimination (`drawsRootField`); every other
 *  bracket kind (stepladder, page_playoff) is placed in `active` order. The completion read rebuilds its draw seeds with this, so it can never
 *  invent a shuffle Generate did not use. */
export function rootBracketOrder(kind: string, stageId: string, active: readonly ActiveEntrant[], cfg: Record<string, unknown>): string[] {
  return drawsRootField(kind) ? knockoutDrawOrder(stageId, active, cfg).map((e) => e.id) : active.map((e) => e.id);
}
